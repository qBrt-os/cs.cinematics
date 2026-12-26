const fs = require('node:fs');
const path = require('node:path');
const { crc32, deflateSync, zstdDecompressSync } = require('node:zlib');

const noticeIcons = new Map([
  ['awp', 'panorama/images/icons/equipment/awp.vsvg_c'],
  ['ak47', 'panorama/images/icons/equipment/ak47.vsvg_c'],
  ['icon_headshot', 'panorama/images/hud/deathnotice/icon_headshot.vsvg_c'],
]);

function readRange(file, offset, size) {
  if (size > 32 * 1024 * 1024) throw new Error('Map resource exceeds the read limit.');
  const fd = fs.openSync(file, 'r');
  try {
    const data = Buffer.alloc(size);
    if (fs.readSync(fd, data, 0, size, offset) !== size) throw new Error('Truncated map resource.');
    return data;
  } finally { fs.closeSync(fd); }
}

function mapEntries(folder) {
  const index = path.join(folder, 'pak01_dir.vpk');
  const head = readRange(index, 0, 12);
  const version = head.readUInt32LE(4);
  if (head.readUInt32LE() !== 0x55aa1234 || ![1, 2].includes(version)) throw new Error('Unsupported CS2 map archive.');
  const start = version === 2 ? 28 : 12;
  const tree = readRange(index, start, head.readUInt32LE(8));
  const files = new Map();
  let cursor = 0;
  const string = () => {
    const end = tree.indexOf(0, cursor);
    if (end === -1) throw new Error('Invalid CS2 map archive index.');
    const value = tree.toString('utf8', cursor, end);
    cursor = end + 1;
    return value;
  };
  for (let ext; (ext = string());) {
    for (let dir; (dir = string());) {
      for (let name; (name = string());) {
        const preload = tree.readUInt16LE(cursor + 4);
        const part = tree.readUInt16LE(cursor + 6);
        const offset = tree.readUInt32LE(cursor + 8);
        const size = tree.readUInt32LE(cursor + 12);
        cursor += 18;
        if ((dir === 'resource/overviews' && ext === 'txt') ||
            (ext === 'vsvg_c' && noticeIcons.get(name) === `${dir}/${name}.${ext}`) ||
            (dir === 'materials/skybox' && ext === 'vmat_c') ||
            (ext === 'vtex_c' && ['panorama/images/overheadmaps', 'panorama/images/map_icons/screenshots/360p'].includes(dir))) {
          files.set(`${dir}/${name}.${ext}`, { part, offset, size, preload: tree.subarray(cursor, cursor + preload) });
        }
        cursor += preload;
      }
    }
  }
  const read = name => {
    const asset = files.get(name);
    if (!asset) return;
    const inline = asset.part === 0x7fff;
    const file = inline ? index : path.join(folder, `pak01_${String(asset.part).padStart(3, '0')}.vpk`);
    return Buffer.concat([asset.preload, readRange(file, asset.offset + (inline ? start + tree.length : 0), asset.size)]);
  };
  read.names = [...files.keys()];
  return read;
}

function unpackLz4(input, size) {
  const output = Buffer.alloc(size);
  let src = 0;
  let dst = 0;
  const length = value => {
    if (value === 15) {
      let extra;
      do {
        if (src >= input.length) throw new Error('Invalid LZ4 map texture.');
        extra = input[src++];
        value += extra;
      } while (extra === 255);
    }
    return value;
  };
  while (src < input.length) {
    const token = input[src++];
    const literal = length(token >> 4);
    if (src + literal > input.length || dst + literal > size) throw new Error('Truncated map texture.');
    input.copy(output, dst, src, src + literal);
    src += literal;
    dst += literal;
    if (src === input.length) break;
    const distance = input.readUInt16LE(src);
    src += 2;
    const match = length(token & 15) + 4;
    if (!distance || distance > dst || dst + match > size) throw new Error('Invalid map texture back reference.');
    for (let end = dst + match; dst < end; dst++) output[dst] = output[dst - distance];
  }
  if (dst !== size) throw new Error('Map texture decoded to the wrong size.');
  return output;
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function texturePng(texture) {
  const offset = texture.readUInt32LE();
  if (texture.subarray(offset, offset + 8).equals(pngSignature)) return texture.subarray(offset);
  for (let index = 0; index < texture.readUInt32LE(12); index++) {
    const block = 8 + texture.readUInt32LE(8) + index * 12;
    if (texture.toString('ascii', block, block + 4) !== 'DATA') continue;
    const start = block + 4 + texture.readUInt32LE(block + 4);
    const width = texture.readUInt16LE(start + 20);
    const height = texture.readUInt16LE(start + 22);
    const format = texture[start + 26];
    // shortcut: shipped overview textures use one BGRA mip or an embedded PNG, other formats fall back to coordinates.
    if (texture.readUInt16LE(start) !== 1 || ![4, 28].includes(format) || texture[start + 27] !== 1 ||
        !width || !height || width > 2048 || height > 2048) break;
    const size = width * height * 4;
    let pixels = texture.subarray(offset);
    const extras = start + 32 + texture.readUInt32LE(start + 32);
    for (let k = 0; k < texture.readUInt32LE(start + 36); k++) {
      const item = extras + k * 12;
      if (texture.readUInt32LE(item) !== 4) continue;
      const data = item + 4 + texture.readUInt32LE(item + 4);
      const method = texture.readUInt32LE(data);
      const length = texture.readUInt32LE(data + 4 + texture.readUInt32LE(data + 4));
      pixels = texture.subarray(offset, offset + length);
      if (method === 1 && length < size) pixels = unpackLz4(pixels, size);
      if (method === 2 && length < size) pixels = zstdDecompressSync(pixels, { maxOutputLength: size });
      break;
    }
    if (pixels.length !== size) break;
    const scanlines = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) {
      const row = y * (width * 4 + 1) + 1;
      pixels.copy(scanlines, row, y * width * 4, (y + 1) * width * 4);
      if (format === 28) {
        for (let x = row; x < row + width * 4; x += 4) {
          const blue = scanlines[x];
          scanlines[x] = scanlines[x + 2];
          scanlines[x + 2] = blue;
        }
      }
    }
    const chunk = (type, content) => {
      const result = Buffer.alloc(content.length + 12);
      result.writeUInt32BE(content.length);
      result.write(type, 4);
      content.copy(result, 8);
      result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)), result.length - 4);
      return result;
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 6;
    return Buffer.concat([pngSignature, chunk('IHDR', header), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))]);
  }
}

function createGameReader(folder) {
  let readEntry;
  const cache = new Map();
  function readNoticeIcon(name) {
    const file = noticeIcons.get(name);
    if (!file) return;
    try {
      readEntry ??= mapEntries(folder);
      const data = readEntry(file);
      if (!data) return;
      const start = data.indexOf('<svg');
      const end = data.indexOf('</svg>', start);
      if (start >= 0 && end > start) return data.subarray(start, end + 6);
    } catch { /* The editor also works without CS2 installed. */ }
  }
  function readMap(map) {
    if (typeof map !== 'string' || !/^[a-z0-9_]{1,64}$/.test(map)) return {};
    if (cache.has(map)) return cache.get(map);
    const assets = {};
    try {
      readEntry ??= mapEntries(folder);
      const overview = readEntry(`resource/overviews/${map}.txt`)?.toString('utf8');
      const flag = key => Number(overview?.match(new RegExp(`"${key}"\\s+"([^"]+)"`))?.[1]);
      const [x, y, scale] = ['pos_x', 'pos_y', 'scale'].map(flag);
      if ([x, y, scale].every(Number.isFinite) && scale > 0) {
        const texture = readEntry(`panorama/images/overheadmaps/${map}_radar_psd.vtex_c`);
        if (texture) {
          assets.radar = texturePng(texture);
          if (assets.radar) assets.overview = { x, y, scale };
        }
      }
    } catch { /* Radar is optional when the installed game has no supported overview. */ }
    try {
      const texture = readEntry?.(`panorama/images/map_icons/screenshots/360p/${map}_png.vtex_c`);
      if (texture) assets.thumbnail = texturePng(texture);
    } catch { /* The demo is usable without a map thumbnail. */ }
    if (cache.size === 16) cache.delete(cache.keys().next().value);
    cache.set(map, assets);
    return assets;
  }
  return { readMap, readNoticeIcon };
}

module.exports = { createGameReader, mapEntries };
