const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDemoLibrary } = require('../src/demo-library');

test('tracks loaded demos separately from CS2 files and persists removal without deleting replays', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-library-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const imported = path.join(root, 'imports');
  const storedDir = path.join(imported, 'existing-import');
  const local = path.join(root, 'cs2');
  const stored = path.join(storedDir, 'stored.dem');
  const replay = path.join(local, 'match.DEM');
  const missing = path.join(root, 'moved.dem');
  fs.mkdirSync(storedDir, { recursive: true });
  fs.mkdirSync(local);
  for (const file of [stored, replay, missing, path.join(local, 'match.dem.info')]) fs.writeFileSync(file, 'demo');

  const open = () => createDemoLibrary(path.join(root, 'demo-library.data'), imported, [local, path.join(root, 'absent')]);
  const library = open();
  const paths = entries => entries.map(entry => entry.path);
  assert.deepEqual(paths(library.list().loaded), [stored]);
  assert.deepEqual(paths(library.list().local), [replay]);
  library.add(replay);
  library.add(replay);
  assert.deepEqual(paths(open().list().loaded), [replay, stored]);

  library.remove(stored);
  library.remove(replay);
  assert.deepEqual(open().list().loaded, []);
  assert.deepEqual(paths(open().list().local), [replay]);
  assert.equal(fs.readFileSync(stored, 'utf8'), 'demo');
  assert.equal(fs.readFileSync(replay, 'utf8'), 'demo');

  library.add(missing);
  fs.unlinkSync(missing);
  assert.deepEqual(open().list().loaded, [{ path: missing, name: 'moved.dem' }]);
  library.remove(missing);
  assert.deepEqual(open().list().loaded, []);
});
