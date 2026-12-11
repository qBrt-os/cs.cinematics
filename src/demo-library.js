const fs = require('node:fs');
const path = require('node:path');
const { parseHeader } = require('@laihoe/demoparser2');

function directoryEntries(folder) {
  try { return fs.readdirSync(folder, { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function demoFiles(folder) {
  return directoryEntries(folder)
    .filter(entry => entry.isFile() && path.extname(entry.name).toLowerCase() === '.dem')
    .map(entry => path.join(folder, entry.name));
}

function demoEntry(file) {
  let stat;
  try { stat = fs.statSync(file, { throwIfNoEntry: false }); }
  catch (error) {
    if (!['EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) throw error;
  }
  const entry = { path: file, name: path.basename(file) };
  if (stat?.isFile()) {
    entry.bytes = stat.size;
    entry.modifiedAt = stat.mtimeMs;
    if (stat.size >= 16 && stat.size <= 2_000_000_000) {
      try { entry.map = parseHeader(file).map_name; }
      catch { /* A replay with an unreadable header can still be listed by filename. */ }
    }
  }
  return entry;
}

function createDemoLibrary(indexFile, importDir, localDirs) {
  function read() {
    try { return JSON.parse(fs.readFileSync(indexFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return directoryEntries(importDir)
        .filter(entry => entry.isDirectory())
        .flatMap(entry => demoFiles(path.join(importDir, entry.name)));
    }
  }
  function write(files) {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    const temporary = indexFile + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(files, null, 2));
    fs.renameSync(temporary, indexFile);
  }
  return {
    list() {
      const local = localDirs.flatMap(demoFiles).map(demoEntry).filter(entry => entry.bytes !== undefined);
      local.sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
      return { loaded: read().map(demoEntry), local };
    },
    add(file) {
      const files = read();
      if (!files.includes(file) || !fs.existsSync(indexFile)) write([file, ...files.filter(item => item !== file)]);
      return demoEntry(file);
    },
    remove(file) {
      const files = read();
      if (files.includes(file)) write(files.filter(item => item !== file));
    },
  };
}

module.exports = { createDemoLibrary };
