const test = require('node:test');
const assert = require('node:assert/strict');
const { weatherHeader, weatherPackets, prepareWeather } = require('../src/weather');
const { validAppearance } = require('../src/capture-options');
const { captureSessions } = require('../src/render');
const snappy = require('snappyjs');

test('weather distance defaults to medium and only splits active precipitation', () => {
  const rain = { precipitation: 'rain' };
  const options = [{}, { weatherDistance: 1000 }, { ...rain, weatherIntensity: 0, weatherDistance: 175 },
    rain, { ...rain, weatherDistance: 500 }, { ...rain, weatherDistance: 175 }, { ...rain, weatherDistance: 1000 }];
  assert(options.every(validAppearance));
  for (const weatherDistance of [174, 1001, 500.5, '500', null]) assert(!validAppearance({ weatherDistance }));
  const attempts = options.map(sequence => ({ sequence: { ...sequence, startTick: 400, endTick: 500 } }));
  assert.deepEqual(captureSessions(attempts, 64).map(s => s.first), [0, 3, 5, 6]);
});

test('weather restarts once per preroll without altering original packets across stream boundaries', async () => {
  const packet = tick => Buffer.from([7, tick, 20, ...Buffer.alloc(20, tick)]);
  const input = Buffer.concat([packet(4), packet(5), packet(6), packet(7)]);
  const chunks = Array.from(input, byte => Buffer.from([byte]));
  const output = [];
  for await (const bytes of weatherPackets(chunks, 'cc1234567', [7, 5, 5], 175)) output.push(bytes);
  const reset = tick => Buffer.from([7, tick, 14, 26, 12, 81, 38, 32, 28, 64, 248, 255, 169, 8, 32, 4, 0]);
  const create = tick => Buffer.from([7, tick, 23, 26, 21, 81, 74, 32, 0, 64, 248, 255, 137, 44,
    36, 8, 154, 243, 227, 110, 244, 200, 75, 64, 20, 0]);
  assert.deepEqual(Buffer.concat(output), Buffer.concat([
    packet(4), reset(5), create(5), packet(5), packet(6), reset(7), create(7), packet(7),
  ]));
  const wide = await Array.fromAsync(weatherPackets(chunks, 'cc1234567', [5], 1000));
  const messages = wide.filter(bytes => bytes.length === create(5).length);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], create(5));
  assert.notDeepEqual(messages[0], messages[1]);
  await assert.rejects(Array.fromAsync(weatherPackets([input], 'cc1234567', [8])), /ended before weather/);
});

test('weather intensity defaults to 100%, ignores inactive sliders and preserves surface effects', async () => {
  const options = [{}, { weatherIntensity: 150 }, { precipitation: 'rain', weatherIntensity: 0 },
    { surface: 'wet', precipitation: 'rain', weatherIntensity: 0 }, { surface: 'wet' },
    { precipitation: 'rain' }, { precipitation: 'rain', weatherIntensity: 100 },
    { precipitation: 'rain', weatherIntensity: 200 }];
  assert(options.every(validAppearance));
  for (const weatherIntensity of [-1, 201, 50.5, '100', null]) assert(!validAppearance({ weatherIntensity }));
  const attempts = options.map(sequence => ({ sequence: { ...sequence, startTick: 400, endTick: 500 } }));
  assert.deepEqual(captureSessions(attempts, 64).map(s => s.first), [0, 3, 5, 7]);
  assert.deepEqual(await prepareWeather('demo', null, null, options[2]), { demo: 'demo' });
});

test('weather changes split capture sessions only when the map must change', async () => {
  const options = [{}, { surface: 'default', precipitation: 'off' }, { precipitation: 'snow' },
    { surface: 'frost', precipitation: 'snow' }, { surface: 'wet' }, { precipitation: 'rain' }];
  const attempts = options.map(sequence => ({ sequence: { ...sequence, startTick: 400, endTick: 500 } }));
  assert.deepEqual(captureSessions(attempts, 64).map(s => s.first), [0, 2, 3, 4, 5]);
  assert(options.every(validAppearance));
  assert(!validAppearance({ surface: 'invalid' }));
  assert(!validAppearance({ precipitation: 'invalid' }));
  assert.deepEqual(await prepareWeather('demo', null, null, options[1]), { demo: 'demo' });
});

test('weather rewrites compressed map references at bit offsets and preserves trailing packets', () => {
  const header = Buffer.alloc(16);
  header.write('PBDEMS2');
  header.writeUInt32LE(9000, 8);
  header.writeUInt32LE(8995, 12);
  function packet(kind, text) {
    const raw = Buffer.from(text + '\0');
    const shifted = raw.map((byte, i) => byte << 4 | raw[i - 1] >> 4);
    const bytes = snappy.compress(shifted);
    return Buffer.concat([Buffer.from([64 + kind, 1, bytes.length]), bytes]);
  }
  const input = Buffer.concat([header, packet(8, '\x7a\x09de_mirage'), packet(7,
    '\x0a\x09de_mirage\x12\x00\x1a\x07mapload sky_de_mirage'), Buffer.from('rest')]);
  const { bytes, offset } = weatherHeader(input, 'de_mirage', 'cc1234567');
  assert.equal(input.subarray(offset).toString(), 'rest');
  assert.equal(bytes.readUInt32LE(8), 9000 + bytes.length - offset);
  assert.equal(bytes.readUInt32LE(12), 8995 + bytes.length - offset);
  const group = snappy.uncompress(bytes.subarray(22 + bytes[18]));
  assert.equal(group.map((byte, i) => byte >> 4 | group[i + 1] << 4).toString(),
    '\x0a\x09cc1234567\x12\x00\x1a\x07mapload sky_de_mirage\0');
  assert.throws(() => weatherHeader(header, 'de_mirage', 'cc1234567'), /unsupported/);
  assert.throws(() => weatherHeader(header, '../escape', 'cc1234567'), /standard/);
});
