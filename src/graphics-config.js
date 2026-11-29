const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const videoFile = 'cs2_video.txt';

function validGraphicsName(name) {
  return typeof name === 'string' && name === name.trim() && name.length >= 1 && name.length <= 40 && !/[\x00-\x1f\x7f]/.test(name);
}

function validGraphicsVideo(video) {
  return typeof video === 'string' && Buffer.byteLength(video) <= 16384 &&
    /^\s*"video\.cfg"\s*\{\s*(?:"[a-z0-9_.]+"\s*"[+-]?\d+(?:\.\d+)?"\s*)+\}\s*$/i.test(video);
}

function readGraphicsConfigs(file) {
  try { return new Map(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return new Map(); }
}

function saveGraphicsConfig(file, name, video) {
  if (!validGraphicsName(name) || !validGraphicsVideo(video)) throw new Error('Invalid capture graphics config.');
  const configs = readGraphicsConfigs(file);
  configs.set(name, video);
  writeGraphicsConfigs(file, configs);
}

function deleteGraphicsConfig(file, name) {
  if (!validGraphicsName(name)) throw new Error('Choose a saved graphics config.');
  const configs = readGraphicsConfigs(file);
  if (!configs.delete(name)) throw new Error('Capture graphics config not found.');
  writeGraphicsConfigs(file, configs);
}

function writeGraphicsConfigs(file, configs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify([...configs], null, 2), { flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

module.exports = { videoFile, validGraphicsName, validGraphicsVideo, readGraphicsConfigs, saveGraphicsConfig, deleteGraphicsConfig };
