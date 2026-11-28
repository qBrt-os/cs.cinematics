const fs = require('node:fs');
const path = require('node:path');
const { mapEntries } = require('./maps');

const packName = /^(?!con$|prn$|aux$|nul$|com[1-9]$|lpt[1-9]$)[a-z0-9][a-z0-9_-]{0,63}$/;
const assetName = /^(?!con\.|prn\.|aux\.|nul\.|com[1-9]\.|lpt[1-9]\.)(?:[a-z0-9][a-z0-9_-]{0,95}\.(?:vmat_c|vtex_c)|preview\.png)$/;
const prefix = 'materials/skybox/cinematics/';

function listSkyboxes(gameDir) {
  let stock = [];
  try {
    stock = mapEntries(gameDir).names.filter(name => name.startsWith('materials/skybox/'));
  } catch { /* Local demo planning can run without a CS2 install. */ }
  const root = path.join(gameDir, prefix);
  const local = [];
  if (fs.existsSync(root)) for (const pack of fs.readdirSync(root, { withFileTypes: true })) {
    if (!pack.isDirectory() || !packName.test(pack.name)) continue;
    for (const asset of fs.readdirSync(path.join(root, pack.name), { withFileTypes: true })) {
      if (asset.isFile() && assetName.test(asset.name) && asset.name.endsWith('.vmat_c')) {
        local.push({ material: prefix + pack.name + '/' + asset.name, label: pack.name + ' · ' + asset.name.slice(0, -7),
          preview: fs.existsSync(path.join(root, pack.name, 'preview.png')) });
      }
    }
  }
  return [...stock.map(material => {
    const label = path.basename(material, '.vmat_c');
    let map = label.match(/(?:de|cs|ar)_[a-z0-9]+/)?.[0];
    if (map === 'de_annubis') map = 'de_anubis';
    return { material, label: label.replaceAll('_', ' '), map };
  }), ...local].sort((a, b) => a.label.localeCompare(b.label));
}

function skyboxPreview(gameDir, material) {
  if (typeof material !== 'string' || !material.startsWith(prefix)) return;
  const [name, asset, extra] = material.slice(prefix.length).split('/');
  if (!packName.test(name) || !assetName.test(asset ?? '') || extra !== undefined) return;
  const root = path.resolve(gameDir, prefix, name);
  const file = path.join(root, 'preview.png');
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile() || fs.statSync(file).size > 2_000_000 ||
      path.relative(root, fs.realpathSync(file)) !== 'preview.png') return;
  return fs.readFileSync(file);
}

function installSkybox(gameDir, { name, files }) {
  if (typeof name !== 'string' || !packName.test(name) || !Array.isArray(files) || !files.length || files.length > 32 ||
      !files.some(file => file?.name?.endsWith?.('.vmat_c'))) throw new Error('Choose a named pack with a compiled skybox material.');
  if (!fs.statSync(path.join(gameDir, 'pak01_dir.vpk'), { throwIfNoEntry: false })?.isFile()) throw new Error('CS2 installation not found.');
  const names = new Set();
  let bytes = 0;
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !assetName.test(file.name) || names.has(file.name) ||
        typeof file.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data) || file.data.length % 4) {
      throw new Error('Use unique compiled .vmat_c/.vtex_c files and an optional preview.png.');
    }
    names.add(file.name);
    bytes += file.data.length;
    if (bytes > 64_000_000 || (file.name === 'preview.png' && file.data.length > 2_660_000)) throw new Error('Skybox pack is too large.');
  }
  let directory = fs.realpathSync(gameDir);
  for (const segment of ['materials', 'skybox', 'cinematics']) {
    directory = path.join(directory, segment);
    try { fs.mkdirSync(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!fs.lstatSync(directory).isDirectory()) throw new Error('The skybox folder must be a regular directory.');
  }
  const target = path.join(directory, name);
  if (fs.existsSync(target)) throw new Error('This skybox pack already exists.');
  const staged = fs.mkdtempSync(path.join(directory, '.install-'));
  try {
    for (const { name, data } of files) {
      const contents = Buffer.from(data, 'base64');
      if (name === 'preview.png' && contents.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        throw new Error('Skybox preview must be a PNG.');
      }
      fs.writeFileSync(path.join(staged, name), contents, { flag: 'wx' });
    }
    fs.renameSync(staged, target);
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { listSkyboxes, skyboxPreview, installSkybox };
