const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { updateZip } = require('../src/update');

test('ZIP updates verify downloads, preserve local edits and back up changed files', async t => {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-update-'));
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  fs.mkdirSync('src');
  const files = { 'setup.ps1': 'old', 'src/update.js': 'updater', 'package.json': '{}', 'obsolete.js': 'old' };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(name, data);
  let corrupt = false;
  t.mock.method(global, 'fetch', async url => {
    if (!url.includes('/git/trees/')) return new Response(corrupt ? 'bad' : files[url.split('/main/')[1]]);
    return Response.json({ tree: Object.entries(files).map(([path, data]) => ({
      type: 'blob', path, sha: createHash('sha1').update('blob ' + data.length + '\0' + data).digest('hex')
    })) });
  });
  assert.match(await updateZip(), /up to date/);
  files['setup.ps1'] = 'new';
  files['src/new.js'] = 'added';
  delete files['obsolete.js'];
  fs.writeFileSync('setup.ps1', 'local');
  assert.match(await updateZip(), /Keeping local/);
  assert.equal(fs.readFileSync('setup.ps1', 'utf8'), 'local');
  fs.writeFileSync('setup.ps1', 'old');
  corrupt = true;
  await assert.rejects(updateZip(), /mismatch/);
  assert.equal(fs.readFileSync('setup.ps1', 'utf8'), 'old');
  corrupt = false;
  fs.mkdirSync('.tools/zip-files.json.tmp');
  const exitCode = process.exitCode;
  await assert.rejects(updateZip());
  assert.equal(process.exitCode, 1);
  process.exitCode = exitCode;
  assert.equal(fs.readFileSync('setup.ps1', 'utf8'), 'old');
  assert.ok(!fs.existsSync('src/new.js'));
  assert.ok(fs.existsSync('obsolete.js'));
  fs.rmdirSync('.tools/zip-files.json.tmp');
  await updateZip();
  assert.equal(fs.readFileSync('setup.ps1', 'utf8'), 'new');
  assert.equal(fs.readFileSync('src/new.js', 'utf8'), 'added');
  assert.ok(!fs.existsSync('obsolete.js'));
  const backup = fs.readdirSync('.tools').find(name => fs.existsSync(path.join('.tools', name, 'obsolete.js')));
  assert.equal(fs.readFileSync(path.join('.tools', backup, 'obsolete.js'), 'utf8'), 'old');
  assert.match(await updateZip(), /up to date/);
});
