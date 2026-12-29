const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { parseHeader } = require('@laihoe/demoparser2');
const snappy = require('snappyjs');

function weatherEffect({ precipitation = 'off', weatherIntensity = 100 }) {
  return weatherIntensity === 0 ? 'off' : precipitation;
}

function weatherKey(options) {
  const effect = weatherEffect(options);
  return (options.surface ?? 'default') + (effect === 'off' ? '' :
    '+' + effect + (options.weatherIntensity ?? 100) + '@' + (options.weatherDistance ?? 500));
}

function varint(n) {
  const bytes = [];
  while (n >= 128) { bytes.push(128 | (n & 127)); n >>>= 7; }
  return Buffer.from([...bytes, n]);
}

// Source 2 nests protobuf strings at arbitrary bit offsets in network packets.
// Match only the length-delimited map fields, leaving prefab and sky names alone.
function renameFields(packet, tag, map, alias, suffix = '') {
  const needle = Buffer.from(String.fromCharCode(tag, map.length) + map + suffix);
  let hits = 0;
  const aligned = Buffer.alloc(packet.length);
  for (let shift = 0; shift < 8; shift++) {
    for (let i = 0; i < packet.length; i++) aligned[i] = packet[i] >> shift | packet[i + 1] << (8 - shift);
    for (let pos = aligned.indexOf(needle); pos !== -1; pos = aligned.indexOf(needle, pos + needle.length)) {
      const mask = (1 << shift) - 1;
      for (let j = 0; j < alias.length; j++) {
        const i = pos + 2 + j;
        const value = alias.charCodeAt(j);
        packet[i] = (packet[i] & mask) | (value << shift);
        if (shift) packet[i + 1] = (packet[i + 1] & ~mask) | (value >> (8 - shift));
      }
      hits++;
    }
  }
  return hits;
}

function weatherHeader(input, map, alias) {
  if (!/^[a-z0-9_]{6,40}$/.test(map) || !/^cc[a-f0-9]+$/.test(alias) || alias.length !== map.length ||
      input.toString('ascii', 0, 8) !== 'PBDEMS2\0') throw new Error('Weather requires a standard CS2 replay and map.');
  let offset = 16;
  const read = bytes => {
    let n = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
      const b = bytes[offset++];
      n |= (b & 127) << shift;
      if (b < 128) return n;
    }
    throw new Error('Invalid weather replay header.');
  };
  const header = Buffer.from(input.subarray(0, 16));
  const parts = [header];
  let server = false, groups = false;
  let budget = 16 * 1024 * 1024;
  for (let count = 0; count < 1024 && offset < input.length && !groups; count++) {
    const start = offset;
    const command = read(input);
    const type = command & 63;
    const tick = read(input);
    const lengthStart = offset;
    const size = read(input);
    if (size < 0 || offset + size > input.length || tick > 32) break;
    let packet = input.subarray(offset, offset + size);
    offset += size;
    if ([1, 7, 8].includes(type)) {
      if (command & 64) {
        const end = offset;
        offset -= size;
        const expanded = read(input);
        offset = end;
        if (expanded < 0 || expanded > budget) throw new Error('Oversized weather replay packet.');
        budget -= expanded;
        packet = snappy.uncompress(packet);
      }
      let changed = 0;
      if (type === 1) changed = renameFields(packet, 42, map, alias);
      if (type === 8) {
        changed = renameFields(packet, 122, map, alias);
        if (changed) server = true;
        changed += renameFields(packet, 10, map, alias);
      }
      if (type === 7) {
        changed = renameFields(packet, 10, map, alias, '\x12\x00\x1a\x07mapload');
        groups = changed > 0;
      }
      if (changed) {
        if (command & 64) packet = snappy.compress(packet);
        parts.push(input.subarray(start, lengthStart), varint(packet.length), packet);
        continue;
      }
    }
    parts.push(input.subarray(start, offset));
  }
  if (!server || !groups) throw new Error('This replay has an unsupported map loading sequence. Disable weather effects to render it.');
  const bytes = Buffer.concat(parts);
  for (const i of [8, 12]) {
    const end = header.readUInt32LE(i);
    if (end) bytes.writeUInt32LE(end + bytes.length - offset, i);
  }
  return { bytes, offset };
}

// Source 2 resource IDs use MurmurHash64B on the uncompiled path.
function particleId(alias) {
  const bytes = Buffer.from('particles/' + alias + '.vpcf');
  const multiply = x => Math.imul(x, 0x5bd1e995);
  let high = 0xedabcdef ^ bytes.length, low = 0, offset = 0;
  for (; offset + 4 <= bytes.length; offset += 4) {
    const word = multiply(bytes.readUInt32LE(offset));
    const mix = multiply(word ^ (word >>> 24));
    if (offset % 8) low = multiply(low) ^ mix;
    else high = multiply(high) ^ mix;
  }
  if (offset < bytes.length) low = multiply(low ^ bytes.readUIntLE(offset, bytes.length - offset));
  high = multiply(high ^ (low >>> 18));
  low = multiply(low ^ (high >>> 22));
  high = multiply(high ^ (low >>> 17));
  low = multiply(low ^ (high >>> 19));
  const id = Buffer.alloc(8);
  id.writeInt32LE(low);
  id.writeInt32LE(high, 4);
  return id;
}

// CDemoPacket.data contains a 10-bit UBitVar for UM_ParticleManager (145), then size and payload.
function particlePacket(tick, message) {
  const data = Buffer.alloc(message.length + 3);
  data.writeUInt16LE(0x251);
  [message.length, ...message].forEach((byte, i) => {
    data[i + 1] |= byte << 2;
    data[i + 2] = byte >>> 6;
  });
  return Buffer.from([7, ...varint(tick), data.length + 2, 26, data.length, ...data]);
}

// CS2 clears map emitters on round restart. Start one world effect during each preroll.
async function* weatherPackets(source, alias, ticks, distance = 500) {
  const pending = [...new Set(ticks)].sort((a, b) => b - a);
  const ids = [particleId(alias)];
  if (distance > 175) ids.push(particleId(alias + '_far'));
  let carry = Buffer.alloc(0), next = 0;
  for await (const chunk of source) {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let offset = next, start = 0;
    const read = () => {
      let value = 0;
      for (let shift = 0; shift <= 28; shift += 7) {
        const byte = data[offset++];
        value |= (byte & 127) << shift;
        if (byte < 128) return value;
      }
      throw new Error('Invalid weather replay packet.');
    };
    while (pending.length && offset + 15 <= data.length) {
      const pos = offset;
      read();
      const tick = read();
      const size = read();
      if (size < 0) throw new Error('Invalid weather packet length.');
      if (tick >= pending.at(-1)) {
        while (tick >= pending.at(-1)) pending.pop();
        yield data.subarray(start, pos);
        // Reuse indices 16382 and 16381 so continuous playback cannot accumulate emitters.
        for (const [layer, id] of ids.entries()) {
          const index = varint(16382 - layer);
          yield particlePacket(tick, [8, 7, 16, ...index, 42, 2, 8, 1]);
          yield particlePacket(tick, [8, 0, 16, ...index, 34, 11, 9, ...id, 16, 5]);
        }
        start = pos;
      }
      offset += size;
    }
    const end = pending.length ? Math.min(offset, data.length) : data.length;
    yield data.subarray(start, end);
    carry = data.subarray(end);
    next = Math.max(0, offset - data.length);
  }
  if (pending.length) throw new Error('Replay ended before weather could start.');
}

async function prepareWeather(demo, game, folder, options, signal, run, ticks) {
  if (weatherKey(options) === 'default') return { demo };
  const map = parseHeader(demo).map_name ?? '';
  const alias = 'cc' + randomBytes(20).toString('hex').slice(0, map.length - 2);
  const file = await fs.open(demo, 'r');
  let prefix;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4 * 1024 * 1024));
    prefix = weatherHeader(buffer.subarray(0, bytesRead), map, alias);
  } finally { await file.close(); }
  const root = path.resolve(game, '../../../csgo');
  await fs.mkdir(folder, { recursive: true });
  const temporary = await fs.mkdtemp(path.join(folder, 'weather-'));
  const replay = path.join(temporary, alias + '.dem');
  const archive = path.join(temporary, alias + '.vpk');
  const target = path.join(root, 'maps', alias + '.vpk');
  let installed = false;
  const cleanup = async () => {
    if (installed) await fs.rm(target, { force: true });
    await fs.rm(temporary, { recursive: true, force: true });
  };
  try {
    await run('dotnet', ['run', '--file', path.join(__dirname, 'Weather.cs'), '--', root, map, archive,
      options.surface || 'default', weatherEffect(options), String(options.weatherIntensity ?? 100),
      String(options.weatherDistance ?? 500)], { signal, timeout: 180000 })
      .catch(error => {
        signal.throwIfAborted();
        throw new Error('Weather preparation failed. Install the .NET 10 or newer SDK and check the map is installed. ' + error.message);
      });
    await fs.writeFile(replay, prefix.bytes);
    const tail = createReadStream(demo, { start: prefix.offset });
    const output = createWriteStream(replay, { flags: 'a' });
    if (weatherEffect(options) === 'off') await pipeline(tail, output, { signal });
    else {
      await pipeline(tail, source => weatherPackets(source, alias, ticks, options.weatherDistance ?? 500), output, { signal });
      const added = output.bytesWritten - tail.bytesRead;
      const file = await fs.open(replay, 'r+');
      try {
        for (const i of [8, 12]) {
          const end = prefix.bytes.readUInt32LE(i);
          if (end) prefix.bytes.writeUInt32LE(end + added, i);
        }
        await file.write(prefix.bytes, 0, 16, 0);
      } finally { await file.close(); }
    }
    await fs.copyFile(archive, target, fs.constants.COPYFILE_EXCL);
    installed = true;
    return { demo: replay, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

module.exports = { weatherEffect, weatherKey, weatherHeader, weatherPackets, prepareWeather };
