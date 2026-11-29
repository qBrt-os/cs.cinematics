const fs = require('node:fs');
const path = require('node:path');

const workspace = path.join(__dirname, '..');
const settingsFile = path.join(workspace, 'projects', 'app-settings.data');
const defaults = { theme: 'dark', background: 'solid', scale: 100, language: 'en',
  cs2Path: '', ffmpegPath: '', hlaePath: '' };
const toolNames = { cs2Path: 'cs2.exe', ffmpegPath: 'ffmpeg.exe', hlaePath: 'HLAE.exe' };

function readAppSettings() {
  if (!fs.existsSync(settingsFile)) return { ...defaults };
  let settings;
  try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; }
  catch (error) {
    if (error instanceof SyntaxError) return { ...defaults };
    throw error;
  }
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, settings[key] ?? value]));
}

function toolPaths(settings) {
  const portable = path.join(workspace, '.tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
  const legacy = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'cs.chrono', 'ffmpeg', 'bin', 'ffmpeg.exe');
  const defaultGame = path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
    'Steam', 'steamapps', 'common', 'Counter-Strike Global Offensive', 'game', 'bin', 'win64', 'cs2.exe');
  return {
    cs2Path: process.env.CINEMATICS_CS2 || settings.cs2Path || defaultGame,
    ffmpegPath: process.env.CINEMATICS_FFMPEG || settings.ffmpegPath ||
      (!fs.existsSync(portable) && fs.existsSync(legacy) ? legacy : portable),
    hlaePath: process.env.CINEMATICS_HLAE || settings.hlaePath || path.join(workspace, '.tools', 'hlae-2.193.2', 'HLAE.exe'),
  };
}

function checkTools(paths) {
  const file = name => Boolean(fs.statSync(name, { throwIfNoEntry: false })?.isFile());
  return {
    cs2Path: file(paths.cs2Path),
    ffmpegPath: file(paths.ffmpegPath) && file(path.join(path.dirname(paths.ffmpegPath), 'ffprobe.exe')),
    hlaePath: file(paths.hlaePath) && file(path.join(path.dirname(paths.hlaePath), 'x64', 'AfxHookSource2.dll')),
  };
}

function saveAppSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid workspace settings.');
  const settings = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, input[key] ?? value]));
  if (!['dark', 'light', 'blue'].includes(settings.theme) || !['solid', 'gradient', 'grid'].includes(settings.background) ||
      ![85, 100, 115, 130].includes(settings.scale) || !['en', 'es'].includes(settings.language)) {
    throw new Error('Invalid workspace appearance settings.');
  }
  for (const [key, name] of Object.entries(toolNames)) {
    const value = settings[key];
    if (value === '') continue;
    if (typeof value !== 'string' || value.length > 4096 || !path.isAbsolute(value) ||
        /[\x00-\x1f"\;{}]/.test(value) || path.basename(value).toLowerCase() !== name.toLowerCase()) {
      throw new Error(`Choose the full local path to ${name}.`);
    }
    settings[key] = path.resolve(value);
  }
  const checks = checkTools(toolPaths(settings));
  for (const [key, name] of Object.entries(toolNames)) {
    if (settings[key] && !checks[key]) throw new Error(`Could not find ${name} and its required companion files.`);
  }
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const temporary = settingsFile + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(settings, null, 2));
  fs.renameSync(temporary, settingsFile);
  return settings;
}

const activeToolPaths = toolPaths(readAppSettings());
module.exports = { readAppSettings, saveAppSettings, checkTools, toolPaths, activeToolPaths };
