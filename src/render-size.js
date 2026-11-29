const fs = require('node:fs');
const path = require('node:path');

const directorySizes = new Map();

const contains = (root, target) => {
  const relative = path.relative(root, target);
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

function outputFiles(job, renderDir) {
  if (!job.outputs?.length) return [];
  const folder = path.join(renderDir, job.id);
  let root;
  try { root = fs.realpathSync(folder); } catch { return []; }
  return job.outputs.flatMap(file => {
    if (typeof file !== 'string') return [];
    try {
      const target = fs.realpathSync(file);
      if (!contains(root, target)) return [];
      const stat = fs.statSync(target);
      return [{ target, stat }];
    } catch { return []; }
  });
}

function directoryBytes(folder, modified) {
  const cached = directorySizes.get(folder);
  const now = Date.now();
  if (cached?.modified === modified && now - cached.at < 30000) return cached.bytes;
  let bytes = 0;
  const stack = [folder];
  while (stack.length) {
    const directory = stack.pop();
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) stack.push(file);
      else if (entry.isFile()) bytes += fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    }
  }
  if (directorySizes.size >= 100) directorySizes.delete(directorySizes.keys().next().value);
  directorySizes.set(folder, { modified, at: now, bytes });
  return bytes;
}

function savedBytes(files) {
  const seen = new Set();
  const directories = [];
  let bytes = 0;
  for (const { target, stat } of [...files].sort((a, b) => a.target.length - b.target.length)) {
    if (seen.has(target) || directories.some(directory => contains(directory, target))) continue;
    seen.add(target);
    if (stat.isFile()) bytes += stat.size;
    else if (stat.isDirectory()) {
      try { bytes += directoryBytes(target, stat.mtimeMs); directories.push(target); }
      catch { /* The user may have moved an export while the queue was open. */ }
    }
  }
  return bytes;
}

function sizeRenderJobs(jobs, renderDir) {
  return jobs.map(job => ({ ...job, savedBytes: savedBytes(outputFiles(job, renderDir)) }));
}

module.exports = { sizeRenderJobs };
