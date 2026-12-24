const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const repo = 'qBrt-os/cs.cinematics';
const manifest = '.tools/zip-files.json';

function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8', timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  }).trim();
}

function updateGit() {
  let commit;
  try {
    if (git('branch', '--show-current') !== 'main' ||
        !['https://github.com/' + repo, 'git@github.com:' + repo].includes(git('remote', 'get-url', 'origin').replace(/\.git$/, ''))) {
      return 'Skipping updates outside the official main branch.';
    }
    if (git('status', '--porcelain')) return 'Skipping update because the checkout has local changes.';
    git('fetch', '--quiet', '--no-tags', 'origin', 'main');
    commit = git('rev-parse', 'FETCH_HEAD');
    if (git('rev-parse', 'HEAD') === commit) return 'Already up to date.';
    git('merge-base', '--is-ancestor', 'HEAD', commit);
  } catch {
    return 'Cannot fast-forward from GitHub. Continuing with the current checkout.';
  }
  return git('merge', '--ff-only', '--no-overwrite-ignore', commit);
}

function blobId(data) {
  return createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('GitHub returned ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function updateZip() {
  const { tree, truncated } = JSON.parse(await download('https://api.github.com/repos/' + repo + '/git/trees/main?recursive=1'));
  const next = Object.fromEntries(tree.filter(file => file.type === 'blob').map(file => [file.path, file.sha]));
  if (truncated || !next['setup.ps1'] || !next['src/update.js'] || !next['package.json']) {
    throw new Error('Incomplete GitHub file list');
  }
  const previous = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest)) : next;
  const changes = new Map();
  for (const name of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (!/^(?:(?:docs|public|src|test)\/)?[\w .-]+$/.test(name) || /[. ]$/.test(name) || name === '.git' ||
        fs.lstatSync(path.dirname(name), { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Unexpected application path ' + name);
    }
    const stat = fs.lstatSync(name, { throwIfNoEntry: false });
    if ((stat && !stat.isFile()) || (stat ? blobId(fs.readFileSync(name)) : undefined) !== previous[name]) {
      return 'Cannot verify ' + name + '. Keeping local files. See docs/setup.md for ZIP updates.';
    }
    if (previous[name] !== next[name]) changes.set(name, null);
  }
  fs.mkdirSync('.tools', { recursive: true });
  if (!changes.size) {
    if (!fs.existsSync(manifest)) fs.writeFileSync(manifest, JSON.stringify(next));
    return 'Already up to date.';
  }
  for (const name of changes.keys()) {
    if (!next[name]) continue;
    const data = await download('https://raw.githubusercontent.com/' + repo + '/main/' + encodeURI(name));
    if (blobId(data) !== next[name]) throw new Error('GitHub file mismatch for ' + name);
    changes.set(name, data);
  }
  const backup = fs.mkdtempSync('.tools/zip-backup-');
  const applied = [];
  try {
    for (const [name, data] of changes) {
      if (previous[name]) {
        const saved = path.join(backup, name);
        fs.mkdirSync(path.dirname(saved), { recursive: true });
        fs.renameSync(name, saved);
        applied.push(name);
        if (blobId(fs.readFileSync(saved)) !== previous[name]) throw new Error(name + ' changed during update');
      }
      if (data) {
        fs.mkdirSync(path.dirname(name), { recursive: true });
        const fd = fs.openSync(name, 'wx');
        if (!previous[name]) applied.push(name);
        try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
      }
    }
    fs.writeFileSync(manifest + '.tmp', JSON.stringify(next));
    fs.renameSync(manifest + '.tmp', manifest);
    return 'Updated cs.cinematics. Previous files saved in ' + backup;
  } catch (error) {
    process.exitCode = 1;
    for (const name of applied.reverse()) {
      fs.rmSync(name, { force: true });
      if (previous[name]) fs.renameSync(path.join(backup, name), name);
    }
    throw error;
  }
}

if (require.main === module && Number(process.versions.node.split('.')[0]) >= 24) {
  console.log('Checking for cs.cinematics updates...');
  process.chdir(path.join(__dirname, '..'));
  if (fs.existsSync('.git')) console.log(updateGit());
  else updateZip().then(console.log).catch(error => console.warn('Update skipped.', error.message));
}

module.exports = { updateZip };
