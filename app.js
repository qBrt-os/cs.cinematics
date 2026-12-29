const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { pipeline } = require('node:stream/promises');
const { randomUUID } = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const { renderClips, renderOverlay, configureGraphicsSession, cinematicSession, cinematicScene, finalizeCinematicTake, concatenateClips,
  depthOfFieldPresets, nativeHudStatus, checkNativeHud, videoCodecs } = require('./src/render');
const { analyzeDemo, demoDuration, planClips, positionsAt, radarReplay } = require('./src/demo');
const { createDemoLibrary } = require('./src/demo-library');
const { recentMatches, steamProfiles, downloadReplay } = require('./src/match-download');
const { createGameReader } = require('./src/maps');
const { ffmpegOptions, cs2LaunchOptions, validAppearance, appearanceKeys } = require('./src/capture-options');
const { listSkyboxes, skyboxPreview, installSkybox } = require('./src/skyboxes');
const { readAppSettings, saveAppSettings, checkTools, toolPaths, activeToolPaths } = require('./src/app-settings');
const { sizeRenderJobs } = require('./src/render-size');
const inputOverlay = require('./public/input-overlay');
const { videoFile, validGraphicsName, validGraphicsVideo, readGraphicsConfigs, saveGraphicsConfig, deleteGraphicsConfig } = require('./src/graphics-config');

const gameDir = path.resolve(path.dirname(activeToolPaths.cs2Path), '..', '..', 'csgo');
const replayDir = path.join(gameDir, 'replays');
const { readMap, readNoticeIcon } = createGameReader(gameDir);
const projectDir = path.join(__dirname, 'projects');
const importDir = path.join(projectDir, 'replays');
const demoLibrary = createDemoLibrary(path.join(projectDir, 'demo-library.data'), importDir, [replayDir, gameDir]);
const presetsFile = path.join(projectDir, 'clip-presets.data');
const graphicsFile = path.join(projectDir, 'graphics-configs.data');
const renderDir = path.join(__dirname, 'renders');
const deletingJobs = new Set();
const jobId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let activeRender;
let queuePaused = false;
let cinematic;
let graphics;
let readingMatches = false;
let valveMatches = new Map();
const downloads = new Set();

const graphicsBusy = () => ['Starting', 'Running'].includes(graphics?.status);

function cinematicState(session) {
  if (!session) return {};
  const { id, status, message, demo, durationTicks, folder, editor, socket, savePath, outputs, takeErrors, queuedTakes } = session;
  return { id, status, message, demo, durationTicks, folder, editor,
    connected: socket?.readyState === WebSocket.OPEN,
    savePath: editor?.saved ? savePath : undefined,
    outputs, takeErrors, finalizing: queuedTakes > outputs.length + takeErrors.length };
}

const simpleCinematicActions = new Set(['play', 'pause', 'next', 'previous', 'free', 'add', 'preview',
  'render', 'togglePath', 'record', 'stop', 'save', 'close', 'undo', 'redo']);

function validCinematicScene(scene) {
  return scene && ['off', 'notices'].includes(scene.hudMode) && depthOfFieldPresets.has(scene.depthOfField) &&
    typeof scene.nearDof === 'boolean' && typeof scene.skybox === 'string' && validAppearance({ skybox: scene.skybox }) &&
    [scene.xray, scene.utilityXray, scene.utilityTrails].every(value => value === undefined || typeof value === 'boolean');
}

function validCinematicAction(session, action, value) {
  const tick = number => Number.isInteger(number) && number >= 0 && number <= session.durationTicks;
  const index = number => Number.isInteger(number) && number >= 0 && number < 1000;
  const within = (number, limit) => Number.isFinite(number) && Math.abs(number) <= limit;
  switch (action) {
    case 'seek': return tick(value);
    case 'moment': return value && tick(value.tick) && session.players.includes(value.pov);
    case 'pov': return session.players.includes(value);
    case 'remove':
    case 'key': return index(value);
    case 'speed': return [0.25, 0.5, 1, 2].includes(value);
    case 'interpolation': return ['linear', 'smooth'].includes(value);
    case 'guides': return typeof value === 'boolean';
    case 'scene': return validCinematicScene(value);
    case 'edit': return value && index(value.index) && tick(value.tick) &&
      [value.x, value.y, value.z].every(number => within(number, 65536)) &&
      [value.pitch, value.yaw, value.roll].every(number => within(number, 360)) &&
      Number.isFinite(value.fov) && value.fov > 0 && value.fov < 180;
    default: return simpleCinematicActions.has(action) && value == null;
  }
}

async function sendCinematicCommand(session, action, value) {
  if (session.status !== 'Running') throw new Error('The Cinematic session is not running.');
  if (session.pending) throw new Error('Wait for the current Cinematic command to finish.');
  if (!validCinematicAction(session, action, value)) throw new Error('Invalid Cinematic command.');
  if (session.socket?.readyState !== WebSocket.OPEN) {
    if (action !== 'close') throw new Error('The Cinematic editor is not connected.');
    Object.assign(session, { status: 'Closing', message: 'Closing the CS2 window.' });
    session.controller.abort(new Error('Close requested. Use CS2’s Quit menu if its window remains open.'));
    return;
  }
  const id = randomUUID();
  const { promise, resolve, reject } = Promise.withResolvers();
  session.pending = { id, resolve, reject };
  const timeout = setTimeout(() => reject(new Error('CS2 did not acknowledge the Cinematic command.')), 3000);
  try {
    session.socket.send(JSON.stringify({ id, action, value: action === 'scene' ? cinematicScene(value) : value }), error => {
      if (error) reject(error);
    });
    await promise;
    if (action === 'save') {
      const saved = path.join(session.folder, `camera-path-${id}.xml`);
      fs.copyFileSync(session.pathFile, saved, fs.constants.COPYFILE_EXCL);
      session.savePath = saved;
    }
    if (action === 'close' && session.status === 'Running') {
      Object.assign(session, { status: 'Closing', message: 'Finishing the Cinematic session.' });
    }
  } finally {
    clearTimeout(timeout);
    session.pending = undefined;
  }
}

function queueCinematicTakes(session, count) {
  if (!Number.isInteger(count) || count > 1000) return;
  while (session.queuedTakes < count) {
    const index = session.queuedTakes++;
    session.takeQueue = session.takeQueue.then(async () => {
      try {
        session.outputs.push(await finalizeCinematicTake(session.folder, index, session.captureSettings));
      } catch (error) {
        session.takeErrors.push(`Take ${index + 1}: ${error.message}`);
      }
    });
  }
}

function graphicsVideo(name) {
  if (!name) return undefined;
  const video = readGraphicsConfigs(graphicsFile).get(name);
  if (!validGraphicsVideo(video)) throw new Error(`Capture graphics config “${name}” is missing or invalid.`);
  return video;
}

function validDemo(file) {
  if (typeof file !== 'string' || !file) throw new Error('Choose a CS2 demo');
  const full = path.resolve(file);
  const stat = fs.statSync(full);
  if (!stat.isFile() || stat.size < 16 || stat.size > 2_000_000_000 ||
      path.extname(full).toLowerCase() !== '.dem') throw new Error('Choose a CS2 .dem file under 2 GB');
  const fd = fs.openSync(full, 'r');
  try {
    const magic = Buffer.alloc(8);
    fs.readSync(fd, magic, 0, 8, 0);
    if (!magic.equals(Buffer.from('PBDEMS2\0'))) throw new Error('Not a CS2 demo');
  } finally { fs.closeSync(fd); }
  return full;
}

function openLibraryDemo(file) {
  const demo = analyzeDemo(validDemo(file));
  const assets = readMap(demo.header.map_name);
  const entry = demoLibrary.add(demo.demo);
  return { entry, demo: { ...demo, overview: assets.overview } };
}

function validProject(project) {
  const demo = validDemo(project.demo);
  if (!Array.isArray(project.sequences) || project.sequences.length > 1000 ||
      project.sequences.some(s => !s || !Number.isSafeInteger(s.startTick) || s.startTick < 0 ||
        !Number.isSafeInteger(s.endTick) || s.endTick <= s.startTick || s.endTick > 2147483647 ||
        typeof s.povSteamId !== 'string' || !/^\d{17}$/.test(s.povSteamId) ||
        typeof s.name !== 'string' || s.name.length > 120 ||
        !validClipOptions(s))) {
    throw new Error('Invalid sequences');
  }
  return { version: 1, demo, sequences: project.sequences };
}

const clipOptions = ['recordAudio', 'recordDepth', 'xray', 'utilityXray', 'utilityTrails', 'hudMode', 'hideFlash', 'cameraPath', 'frameSampling', 'fov',
  'depthOfField', 'deathNoticeSeconds', 'permanentDeathNotices', 'hideMatchEnd', 'hideAssists', 'muteMusic', 'muteVoiceChat', 'muteGameCallouts',
  'hideRadar', 'radarZoom', 'radarSize', 'radarCentered', 'radarRotate', 'killfeedPlayerIds', 'povSteamId', ...appearanceKeys];
function validClipOptions(options) {
  const { recordAudio, recordDepth, xray, utilityXray, utilityTrails, hudMode, hideFlash, cameraPath, frameSampling, fov,
    depthOfField, deathNoticeSeconds, permanentDeathNotices, hideMatchEnd, hideAssists, muteMusic, muteVoiceChat, muteGameCallouts,
    hideRadar, radarZoom, radarSize, radarCentered, radarRotate, killfeedPlayerIds, povSteamId } = options;
  return validAppearance(options) && [recordAudio, recordDepth, xray, utilityXray, utilityTrails, hideFlash, permanentDeathNotices, hideAssists, muteMusic,
    muteVoiceChat, muteGameCallouts, hideRadar, radarCentered, radarRotate, hideMatchEnd]
    .every(value => value === undefined || typeof value === 'boolean') &&
    (radarZoom === undefined || (Number.isFinite(radarZoom) && radarZoom >= 0.25 && radarZoom <= 1)) &&
    (radarSize === undefined || (Number.isFinite(radarSize) && radarSize >= 0.8 && radarSize <= 1.3)) &&
    (hudMode === undefined || ['demo', 'native', 'notices', 'off'].includes(hudMode)) &&
    (cameraPath === undefined || (typeof cameraPath === 'string' && cameraPath.length <= 4096 && path.isAbsolute(cameraPath) &&
      !/[\x00-\x1f";{}]/.test(cameraPath) && path.extname(cameraPath).toLowerCase() === '.xml')) &&
    (frameSampling === undefined || (Number.isInteger(frameSampling) && frameSampling >= 0 && frameSampling <= 2400)) &&
    (fov === undefined || (Number.isFinite(fov) && fov >= 1 && fov <= 179)) &&
    (depthOfField === undefined || depthOfFieldPresets.has(depthOfField)) &&
    (deathNoticeSeconds === undefined || (Number.isFinite(deathNoticeSeconds) && deathNoticeSeconds >= 0 && deathNoticeSeconds <= 999999)) &&
    (killfeedPlayerIds === undefined || (Array.isArray(killfeedPlayerIds) && killfeedPlayerIds.length <= 64 &&
      killfeedPlayerIds.every(id => typeof id === 'string' && /^\d{17}$/.test(id)))) &&
    (povSteamId === undefined || (typeof povSteamId === 'string' && /^\d{17}$/.test(povSteamId)));
}

async function bodyJson(req, limit = 1_000_000) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('Request too large');
  }
  return JSON.parse(body);
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function validRenderSettings(settings) {
  const { width, height, fps, quality, audio, overlay = false, overlayOnly = false, embedOverlay = false, warmup = 192,
    encoder = 'libx264', audioCodec = 'aac', output = 'video',
    overlayExtra = 'dynamic', overlayKeys = [], overlayLayout = {}, overlayStyle = {}, concatenate = false, keepIntermediate = false, force16x9 = false,
    trueView, ffmpegArgs = '', launchArgs = '', audioBitrate = 256, graphicsProfile = '' } = settings || {};
  if (![width, height, fps, quality, warmup].every(Number.isInteger) || width % 2 || height % 2 ||
      width < 640 || width > 7680 || height < 360 || height > 4320 || fps < 24 || fps > 240 ||
      quality < 0 || quality > (videoCodecs.get(encoder) === 'av1' ? 255 : 51) || warmup < 0 || warmup > 8192 ||
      !videoCodecs.has(encoder) || !['aac', 'libmp3lame'].includes(audioCodec) ||
      !['video', 'frames'].includes(output) ||
      (trueView !== undefined && ![0, 1, 2].includes(trueView)) ||
      !Number.isInteger(audioBitrate) || audioBitrate < 64 || audioBitrate > 320 ||
      !['dynamic', 'always'].includes(overlayExtra) ||
      !Array.isArray(overlayKeys) || overlayKeys.some(key => !['shift', 'ctrl', 'space'].includes(key)) ||
      !inputOverlay.validLayout(overlayLayout) || !inputOverlay.validStyle(overlayStyle) ||
      (graphicsProfile !== '' && !validGraphicsName(graphicsProfile)) ||
      [audio, overlay, overlayOnly, embedOverlay, concatenate, keepIntermediate, force16x9].some(value => typeof value !== 'boolean')) {
    throw new Error('Invalid capture settings');
  }
  ffmpegOptions(ffmpegArgs);
  cs2LaunchOptions(launchArgs);
  if (embedOverlay && !overlayOnly && output !== 'video') throw new Error('Embedding the input overlay requires MP4 output.');
  return { width, height, fps, quality, audio, overlay, overlayOnly, warmup, encoder, audioCodec, output,
    embedOverlay: embedOverlay && !overlayOnly, overlayExtra, overlayKeys, overlayLayout, overlayStyle, concatenate, keepIntermediate, force16x9, trueView, ffmpegArgs, launchArgs, audioBitrate, graphicsProfile };
}

function checkConcatenation(sequences, settings) {
  if (!settings.concatenate || settings.overlayOnly) return;
  if (settings.output !== 'video') throw new Error('Clip concatenation requires MP4 output.');
  if (new Set(sequences.map(clip => clip.recordAudio ?? settings.audio)).size > 1) {
    throw new Error('Use the same game-audio setting for every clip before concatenating.');
  }
}

function queueRender(input) {
  const project = validProject(input);
  const settings = validRenderSettings(input.settings);
  if (!project.sequences.length) throw new Error('Add a sequence before rendering');
  const confirmedHudBuild = !settings.overlayOnly && project.sequences.some(clip => clip.hudMode === 'native')
    ? checkNativeHud(input.confirmedHudBuild) : undefined;
  checkConcatenation(project.sequences, settings);
  const video = settings.overlayOnly ? undefined : graphicsVideo(settings.graphicsProfile);
  const id = randomUUID();
  const dir = path.join(renderDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const job = { id, createdAt: Date.now(), ...project, settings, confirmedHudBuild, graphicsVideo: video, outputs: [], status: 'Queued' };
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(job, null, 2), { flag: 'wx' });
  return job;
}

function getRenderJobs() {
  if (!fs.existsSync(renderDir)) return [];
  return fs.readdirSync(renderDir).filter(id => jobId.test(id) && !deletingJobs.has(id)).flatMap(id => {
    const file = path.join(renderDir, id, 'job.json');
    if (!fs.existsSync(file)) return [];
    const job = readJson(file);
    return job.id === id && !job.removed && Number.isFinite(job.createdAt) ? [job] : [];
  }).sort((a, b) => a.createdAt - b.createdAt);
}

function writeRenderJob(job) {
  const dir = path.join(renderDir, job.id);
  const temp = path.join(dir, 'job.tmp');
  fs.writeFileSync(temp, JSON.stringify(job, null, 2));
  fs.renameSync(temp, path.join(dir, 'job.json'));
}

async function deleteRenderFiles(job) {
  const folder = path.join(renderDir, job.id);
  if (path.relative(folder, fs.realpathSync(folder))) throw new Error('The render folder redirects to another location.');
  if (job.demo && fs.existsSync(job.demo)) {
    const relative = path.relative(folder, fs.realpathSync(job.demo));
    if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) {
      throw new Error('Move the source demo out of the render folder before deleting this job.');
    }
  }
  deletingJobs.add(job.id);
  try {
    // Delete metadata last so a locked file leaves the job available for retry.
    const files = fs.readdirSync(folder).filter(name => name !== 'job.json').map(name => path.join(folder, name));
    await removeRenderFiles(folder, files);
    fs.unlinkSync(path.join(folder, 'job.json'));
    try { fs.rmdirSync(folder); }
    catch (error) {
      writeRenderJob(job);
      throw error;
    }
  } finally {
    deletingJobs.delete(job.id);
  }
}

async function removeRenderFiles(folder, files) {
  const root = await fs.promises.realpath(folder);
  if (path.relative(path.resolve(folder), root)) throw new Error('The render folder redirects to another location.');
  for (const file of files) {
    let target;
    try { target = await fs.promises.realpath(file); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const relative = path.relative(root, target);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('A file points outside the render folder.');
    }
    await fs.promises.rm(file, { recursive: true, force: true, maxRetries: 2 });
  }
}

async function runRender(job, signal) {
  const dir = path.join(renderDir, job.id);
  const update = (status, message = '') => {
    Object.assign(job, { status, message });
    writeRenderJob(job);
  };
  job.clipResults = job.sequences.map(() => ({ status: 'Waiting', outputs: [] }));
  let currentClip;
  try {
    const clips = [];
    const overlays = [];
    const intermediateFiles = [];
    const attempts = job.sequences.map((sequence, index) => ({
      sequence, folder: path.join(dir, `sequence-${index + 1}-${randomUUID()}`)
    }));
    const progress = (index, message) => {
      currentClip = job.clipResults[index];
      Object.assign(currentClip, { status: 'Running', message });
      update('Running', `${index + 1}/${job.sequences.length} · ${message}`);
    };
    const resultFor = (index, files, status) => {
      const result = job.clipResults[index];
      result.outputs.push(...files);
      job.outputs.push(...files);
      Object.assign(result, { status, message: '' });
      update('Running', job.message);
    };
    if (job.settings.overlay || job.settings.overlayOnly || job.settings.embedOverlay) {
      for (const [index, attempt] of attempts.entries()) {
        signal.throwIfAborted();
        progress(index, 'Preparing input overlay');
        const file = await renderOverlay(job.demo, attempt.sequence, job.settings, attempt.folder, signal);
        if (file) {
          overlays.push(file);
          intermediateFiles.push(path.join(attempt.folder, 'overlay.ass'));
        }
        if (job.settings.embedOverlay) intermediateFiles.push(path.join(attempt.folder, 'embedded.ass'), path.join(attempt.folder, 'embedded.filter'));
        resultFor(index, file ? [file] : [], job.settings.overlayOnly ? 'Completed' : 'Overlay ready');
      }
    }
    if (!job.settings.overlayOnly) {
      const session = path.join(dir, `capture-${randomUUID()}`);
      intermediateFiles.push(session);
      const settings = { ...job.settings, graphicsVideo: job.graphicsVideo, confirmedHudBuild: job.confirmedHudBuild };
      for await (const { index, file, depth, intermediates = [] } of renderClips(job.demo, attempts, settings, session, signal, progress)) {
        clips.push(file);
        resultFor(index, depth ? [file, depth] : [file], 'Completed');
        intermediateFiles.push(...intermediates);
      }
    }
    if (job.settings.concatenate && job.sequences.length > 1) {
      update('Running', 'Joining clips');
      const joined = path.join(dir, 'joined-' + randomUUID());
      await fs.promises.mkdir(joined);
      for (const [files, name] of [[clips, 'joined-video'], [overlays, 'joined-input-overlay']]) {
        if (!files.length) continue;
        job.outputs.push(await concatenateClips(files, joined, name, signal));
        intermediateFiles.push(path.join(joined, name + '.ffconcat'));
      }
    }
    signal.throwIfAborted();
    let cleanupMessage = '';
    if (!job.settings.keepIntermediate && intermediateFiles.length) {
      update('Running', 'Removing intermediate files');
      try { await removeRenderFiles(dir, intermediateFiles); }
      catch (error) { cleanupMessage = `Some intermediate files were kept. ${error.message}`; }
    }
    update('Completed', cleanupMessage);
  } catch (error) {
    const status = signal.aborted ? 'Stopped' : 'Failed';
    if (currentClip?.status === 'Running') Object.assign(currentClip, { status, message: error.message });
    update(status, error.message);
  }
}

function startJobs(jobs, batch = false) {
  if (readingMatches) throw new Error('Wait for Steam match history to finish loading.');
  if (activeRender) throw new Error('A capture is already running');
  if (cinematic?.controller) throw new Error('Close the Cinematic session before starting the render queue.');
  if (graphicsBusy()) throw new Error('Close CS2’s graphics editor before starting the render queue.');
  if (!jobs.length) throw new Error('No render jobs are queued');
  const controller = new AbortController();
  for (const job of jobs) {
    Object.assign(job, validProject(job), { settings: validRenderSettings(job.settings) });
    checkConcatenation(job.sequences, job.settings);
    if (!job.settings.overlayOnly && job.settings.graphicsProfile && !validGraphicsVideo(job.graphicsVideo)) {
      throw new Error('This job is missing its saved graphics config. Add it to the queue again.');
    }
  }
  if (batch) queuePaused = false;
  activeRender = { id: jobs[0].id, controller, batch, pauseRequested: false };
  (async () => {
    try {
      for (const job of jobs) {
        if (controller.signal.aborted) break;
        const file = path.join(renderDir, job.id, 'job.json');
        if (deletingJobs.has(job.id) || !fs.existsSync(file) || readJson(file).removed) continue;
        activeRender.id = job.id;
        job.outputs = [];
        await runRender(job, controller.signal);
        if (activeRender.pauseRequested) queuePaused = true;
        if (job.status !== 'Completed' || activeRender.pauseRequested) break;
      }
    } finally { activeRender = undefined; }
  })().catch(console.error);
}

async function openInExplorer(target) {
  const entry = fs.statSync(target, { throwIfNoEntry: false });
  if (!entry) throw new Error('File or folder no longer exists. Refresh the list and try again.');
  // Keep /select, outside the quotes Node adds to paths containing spaces.
  const args = entry.isDirectory() ? [target] : ['/select,', target];
  await once(execFile('explorer.exe', args), 'spawn');
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

async function request(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.headers.host !== `127.0.0.1:${server.address().port}`)
      return json(res, 403, { error: 'Invalid host' });
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)
      return json(res, 403, { error: 'Invalid origin' });
    if (req.method === 'GET' && url.pathname === '/') {
      const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length });
      return res.end(html);
    }
    if (req.method === 'GET' && ['/clip-events.js', '/input-overlay.js', '/radar-camera.js', '/downloads.js', '/cinematics.svg'].includes(url.pathname)) {
      const asset = fs.readFileSync(path.join(__dirname, 'public', path.basename(url.pathname)));
      const type = url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript; charset=utf-8';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': asset.length });
      return res.end(asset);
    }
    if (req.method === 'GET' && url.pathname === '/api/demos') {
      return json(res, 200, { ...demoLibrary.list(), nativeHud: nativeHudStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/matches/valve') {
      await bodyJson(req, 1024);
      if (readingMatches || activeRender || cinematic?.controller || graphicsBusy()) throw new Error('A CS2 session is already in use.');
      readingMatches = true;
      try {
        valveMatches = await recentMatches();
        const matches = [...valveMatches.values()].map(({ info, url, ...match }) => {
          const file = match.file && path.join(replayDir, match.file);
          return { ...match, path: file && fs.existsSync(file) ? file : null };
        });
        return json(res, 200, { matches });
      } finally { readingMatches = false; }
    }
    if (req.method === 'POST' && url.pathname === '/api/matches/folder') {
      const { id } = await bodyJson(req, 1024);
      const file = valveMatches.get(id)?.file;
      if (id && !file) throw new Error('Refresh match history first.');
      if (!file) fs.mkdirSync(replayDir, { recursive: true });
      await openInExplorer(file ? path.join(replayDir, file) : replayDir);
      return json(res, 200, {});
    }
    if (req.method === 'POST' && ['/api/matches/profiles', '/api/matches/download'].includes(url.pathname)) {
      const { id } = await bodyJson(req, 1024);
      const match = valveMatches.get(id);
      if (!match) throw new Error('Refresh Valve matches and select a match.');
      if (url.pathname === '/api/matches/profiles') return json(res, 200, await steamProfiles(match.players));
      if (downloads.has(id)) throw new Error('This download is already running.');
      downloads.add(id);
      const controller = new AbortController();
      res.on('close', () => controller.abort());
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      const send = data => res.write(JSON.stringify(data) + '\n');
      let nextUpdate = 0;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]);
        const file = await downloadReplay(match, replayDir, signal, (bytes, total) => {
          if (Date.now() < nextUpdate) return;
          nextUpdate = Date.now() + 200;
          send({ bytes, total });
        });
        send({ path: file });
      } catch (error) {
        if (!res.destroyed) send({ error: error.message });
      } finally {
        downloads.delete(id);
        res.end();
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/demos') {
      const { path: file } = await bodyJson(req, 16_384);
      return json(res, 200, openLibraryDemo(file));
    }
    if (req.method === 'POST' && url.pathname === '/api/demos/remove') {
      const { path: file } = await bodyJson(req, 16_384);
      if (typeof file !== 'string' || !file) throw new Error('Choose a loaded demo.');
      demoLibrary.remove(file);
      return json(res, 200, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/import-demo') {
      const name = url.searchParams.get('name') || '';
      const bytes = Number(req.headers['content-length']);
      if (req.headers['content-type'] !== 'application/octet-stream' || !Number.isInteger(bytes) || bytes < 16 ||
          bytes > 2_000_000_000 || !/^[^<>:"/\\|?*{};\x00-\x1f]{1,150}\.dem$/i.test(name) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) throw new Error('Choose a CS2 .dem file under 2 GB.');
      const dir = path.join(importDir, randomUUID());
      await fs.promises.mkdir(dir, { recursive: true });
      const temporary = path.join(dir, 'upload.partial');
      const target = path.join(dir, name);
      try {
        await pipeline(req, fs.createWriteStream(temporary, { flags: 'wx' }));
        await fs.promises.rename(temporary, target);
        return json(res, 201, openLibraryDemo(target));
      } catch (error) {
        for (const file of [temporary, target]) await fs.promises.unlink(file).catch(() => {});
        await fs.promises.rmdir(dir).catch(() => {});
        throw error;
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/notice-icon') {
      const icon = readNoticeIcon(url.searchParams.get('name'));
      if (!icon) return json(res, 404, { error: 'Kill feed icon unavailable' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'private, max-age=3600' });
      return res.end(icon);
    }
    if (req.method === 'GET' && url.pathname === '/api/map-image') {
      const type = url.searchParams.get('type');
      const assets = readMap(url.searchParams.get('map'));
      const image = type === 'preview' ? assets.thumbnail || assets.radar :
        type === 'radar' ? assets.radar : type === 'thumbnail' ? assets.thumbnail : undefined;
      if (!image) return json(res, 404, { error: 'Map image unavailable' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'private, max-age=3600' });
      return res.end(image);
    }
    if (req.method === 'GET' && url.pathname === '/api/skyboxes') {
      return json(res, 200, { skyboxes: listSkyboxes(gameDir) });
    }
    if (url.pathname === '/api/settings' && ['GET', 'POST'].includes(req.method)) {
      const settings = req.method === 'GET' ? readAppSettings() : saveAppSettings(await bodyJson(req));
      const paths = toolPaths(settings);
      return json(res, 200, { settings, paths, checks: checkTools(paths),
        restartRequired: Object.keys(paths).some(key => paths[key].toLowerCase() !== activeToolPaths[key].toLowerCase()) });
    }
    if (req.method === 'GET' && url.pathname === '/api/skybox-preview') {
      const image = skyboxPreview(gameDir, url.searchParams.get('material'));
      if (!image) return json(res, 404, { error: 'Skybox preview unavailable.' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length });
      return res.end(image);
    }
    if (req.method === 'POST' && url.pathname === '/api/skyboxes/install') {
      installSkybox(gameDir, await bodyJson(req, 65_000_000));
      return json(res, 201, { skyboxes: listSkyboxes(gameDir) });
    }
    if (req.method === 'GET' && ['/api/positions', '/api/radar-replay'].includes(url.pathname)) {
      const tick = Number(url.searchParams.get('tick'));
      if (!Number.isInteger(tick) || tick < 0 || tick > 2147483647) throw new Error('Invalid event tick');
      const demo = validDemo(url.searchParams.get('path') || '');
      if (url.pathname === '/api/positions') return json(res, 200, positionsAt(demo, tick));
      const start = Number(url.searchParams.get('start') ?? Math.max(0, tick - 3 * 64));
      const end = Number(url.searchParams.get('end') ?? Math.min(2147483647, tick + 2 * 64));
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > tick || end < tick || end > 2147483647) {
        throw new Error('Invalid radar replay range');
      }
      return json(res, 200, radarReplay(demo, tick, start, end));
    }
    if (req.method === 'POST' && url.pathname === '/api/clips') {
      const input = await bodyJson(req);
      const demo = analyzeDemo(validDemo(input.demo));
      return json(res, 200, { sequences: planClips(demo, input) });
    }
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return json(res, 200, { projects: fs.existsSync(projectDir) ?
        fs.readdirSync(projectDir).filter(name => name.endsWith('.json')) : [] });
    }
    if (url.pathname === '/api/clip-presets' && ['GET', 'POST'].includes(req.method)) {
      const saved = fs.existsSync(presetsFile) ? readJson(presetsFile) : [];
      const presets = new Map(saved);
      if (req.method === 'GET') return json(res, 200, { presets: [...presets] });
      const { name, settings } = await bodyJson(req);
      if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Error('Enter a preset name of up to 40 characters.');
      if (settings === null) presets.delete(name);
      else {
        if (!settings || !Object.keys(settings).length || Object.keys(settings).some(key => !clipOptions.includes(key)) ||
            !validClipOptions(settings)) throw new Error('Invalid clip preset settings.');
        if (!presets.has(name) && presets.size >= 100) throw new Error('The workspace can store up to 100 clip presets.');
        presets.set(name, settings);
      }
      fs.mkdirSync(projectDir, { recursive: true });
      const temp = presetsFile + '.tmp';
      fs.writeFileSync(temp, JSON.stringify([...presets], null, 2));
      fs.renameSync(temp, presetsFile);
      return json(res, 200, { presets: [...presets] });
    }
    if (req.method === 'GET' && url.pathname === '/api/renders') {
      const session = cinematic && { id: cinematic.id, demo: cinematic.demo, status: cinematic.status,
        message: cinematic.message, folder: cinematic.folder };
      const jobs = sizeRenderJobs(getRenderJobs(), renderDir).map(({ graphicsVideo, ...job }) => job);
      const disk = fs.statfsSync(fs.existsSync(renderDir) ? renderDir : __dirname);
      return json(res, 200, { jobs, active: activeRender?.id, runningQueue: activeRender?.batch,
        pauseRequested: activeRender?.pauseRequested, queuePaused, freeBytes: disk.bavail * disk.bsize, cinematic: session,
        graphics, graphicsConfigs: [...readGraphicsConfigs(graphicsFile).keys()].sort((a, b) => a.localeCompare(b)) });
    }
    if (req.method === 'POST' && url.pathname === '/api/graphics-configure') {
      const { name, edit = false } = await bodyJson(req);
      if (readingMatches || activeRender || cinematic?.controller || graphicsBusy()) throw new Error('A CS2 session is already in use.');
      if (!validGraphicsName(name) || typeof edit !== 'boolean') throw new Error('Enter a config name of up to 40 characters.');
      const configs = readGraphicsConfigs(graphicsFile);
      if (edit && !configs.has(name)) throw new Error('Capture graphics config not found.');
      if (!edit && configs.has(name)) throw new Error('Select the existing config to edit it.');
      const video = edit ? graphicsVideo(name) : undefined;
      fs.mkdirSync(renderDir, { recursive: true });
      const folder = fs.mkdtempSync(path.join(renderDir, 'graphics-'));
      const sessionVideo = path.join(folder, 'cs2-profile', 'cfg', videoFile);
      const session = { name, status: 'Starting', message: 'Opening CS2.' };
      graphics = session;
      configureGraphicsSession(video, folder, new AbortController().signal, () => {
        if (session.status === 'Starting') Object.assign(session, { status: 'Running',
          message: 'In CS2, open Settings → Video → Advanced Video. Apply your changes, then quit CS2 to save the config.' });
      }).then(saved => {
        saveGraphicsConfig(graphicsFile, name, saved);
        Object.assign(session, { status: 'Saved', message: `Saved “${name}”.` });
      }).catch(error => {
        Object.assign(session, { status: 'Failed', message: error.message });
        if (fs.existsSync(sessionVideo)) session.message += ` Session files: ${folder}`;
      }).finally(() => {
        if (session.status === 'Saved' || !fs.existsSync(sessionVideo)) return removeRenderFiles(renderDir, [folder]).catch(console.error);
      });
      return json(res, 202, { name });
    }
    if (req.method === 'POST' && url.pathname === '/api/graphics-delete') {
      const { name } = await bodyJson(req);
      if (graphicsBusy()) throw new Error('Close CS2’s graphics editor before deleting a config.');
      deleteGraphicsConfig(graphicsFile, name);
      graphics = { name, status: 'Deleted', message: `Deleted “${name}”.` };
      return json(res, 200, { name });
    }
    if (req.method === 'POST' && url.pathname === '/api/cinematic-start') {
      const input = await bodyJson(req);
      if (readingMatches || activeRender || cinematic?.controller || graphicsBusy()) throw new Error('A CS2 session is already in use.');
      const demo = validDemo(input.demo);
      const durationTicks = demoDuration(demo, fs.statSync(demo).size) ?? 2147483647;
      const settings = validRenderSettings({ ...input, quality: 18 });
      if (!Number.isInteger(input.tick) || input.tick < 0 || input.tick > durationTicks) throw new Error('Invalid Cinematic start tick.');
      const { moments = [], players = [], visualPreset = '',
        scene = { hudMode: 'off', depthOfField: 'off', nearDof: false, skybox: 'default' } } = input;
      if (!Array.isArray(moments) || moments.length > 10000 || moments.some(tick => !Number.isInteger(tick) || tick < 0 || tick > 2147483647) ||
          !Array.isArray(players) || players.length > 64 || players.some(id => typeof id !== 'string' || !/^\d{17}$/.test(id)) ||
          typeof visualPreset !== 'string' || visualPreset.length > 40 || !validCinematicScene(scene)) {
        throw new Error('Invalid Cinematic controls.');
      }
      const look = visualPreset && fs.existsSync(presetsFile) ? new Map(readJson(presetsFile)).get(visualPreset) : undefined;
      if (visualPreset && (!look || !validAppearance(look))) throw new Error('Saved visuals are unavailable.');
      const { povSteamId, permanentDeathNotices, hideAssists, muteMusic, muteVoiceChat, muteGameCallouts, killfeedPlayerIds } = input;
      const clip = { povSteamId, permanentDeathNotices, hideAssists, muteMusic, muteVoiceChat, muteGameCallouts, killfeedPlayerIds,
        surface: input.surface, precipitation: input.precipitation, weatherIntensity: input.weatherIntensity,
        weatherDistance: input.weatherDistance,
        killfeedStyle: input.killfeedStyle };
      if (!validClipOptions(clip)) throw new Error('Invalid Cinematic capture options.');
      const video = graphicsVideo(settings.graphicsProfile);
      const id = randomUUID();
      const folder = path.join(renderDir, 'cinematic-' + id);
      const pathFile = path.join(folder, 'camera-path.xml');
      const socketPath = '/cinematic/' + randomUUID();
      const socketUrl = `ws://127.0.0.1:${server.address().port}${socketPath}`;
      const controller = new AbortController();
      const session = { id, demo, durationTicks, status: 'Starting', message: 'Launching CS2 and HLAE.', folder,
        controller, pathFile, socketPath, players, captureSettings: settings, queuedTakes: 0,
        takeQueue: Promise.resolve(), outputs: [], takeErrors: [] };
      cinematic = session;
      cinematicSession(demo, { ...settings, ...clip, graphicsVideo: video, tick: input.tick,
        durationTicks, pathFile, socketUrl, scene, look,
        players, moments: [...new Set(moments)].sort((a, b) => a - b) },
        folder, controller.signal, () => {
        if (session.status === 'Starting') Object.assign(session, { status: 'Running', message: 'CS2 is open.' });
      }).then(async () => {
        Object.assign(session, { status: 'Closed', message: 'Session ended.' });
        const takes = await fs.promises.readdir(path.join(folder, 'takes'), { withFileTypes: true }).catch(() => []);
        queueCinematicTakes(session, takes.filter(entry => entry.isDirectory() && /^take\d{4}$/.test(entry.name)).length);
      }, error => {
        const closed = controller.signal.aborted && (error === controller.signal.reason || error.cause === controller.signal.reason);
        Object.assign(session, { status: closed ? 'Closed' : 'Failed', message: closed ? 'Session ended.' : error.message });
      }).finally(() => {
        session.controller = undefined;
        session.socket?.terminate();
      });
      return json(res, 202, cinematicState(session));
    }
    if (req.method === 'GET' && url.pathname === '/api/cinematic-state') {
      return json(res, 200, cinematicState(cinematic));
    }
    if (req.method === 'POST' && url.pathname === '/api/cinematic-command') {
      const { id, action, value } = await bodyJson(req, 4096);
      if (!cinematic || cinematic.id !== id) throw new Error('The Cinematic session has changed.');
      const session = cinematic;
      await sendCinematicCommand(session, action, value);
      return json(res, 200, cinematicState(session));
    }
    if (req.method === 'POST' && url.pathname === '/api/open-output') {
      const { id, output } = await bodyJson(req);
      const folder = id === 'cinematic' ? cinematic?.folder :
        typeof id === 'string' && jobId.test(id) ? path.join(renderDir, id) : undefined;
      if (!folder || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Output folder not found.');
      if (output === undefined) await openInExplorer(folder);
      else {
        const job = getRenderJobs().find(job => job.id === id);
        const file = Number.isInteger(output) && job?.outputs[output];
        if (typeof file !== 'string') throw new Error('Output not found.');
        const target = fs.realpathSync(file);
        const relative = path.relative(fs.realpathSync(folder), target);
        if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
          throw new Error('Output is outside the render folder.');
        }
        await openInExplorer(target);
      }
      return json(res, 200, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/renders') {
      return json(res, 201, queueRender(await bodyJson(req)));
    }
    if (req.method === 'POST' && url.pathname === '/api/render-start') {
      const { id } = await bodyJson(req);
      if (activeRender) throw new Error('A capture is already running');
      const job = getRenderJobs().find(item => item.id === id);
      if (!job) throw new Error('Capture job not found');
      startJobs([job]);
      return json(res, 202, { id });
    }
    if (req.method === 'POST' && url.pathname === '/api/queue-start') {
      await bodyJson(req);
      startJobs(getRenderJobs().filter(job => job.status === 'Queued'), true);
      return json(res, 202, { id: activeRender?.id });
    }
    if (req.method === 'POST' && url.pathname === '/api/queue-pause') {
      const { pause } = await bodyJson(req);
      if (!activeRender?.batch || typeof pause !== 'boolean') throw new Error('The render queue is not running.');
      activeRender.pauseRequested = pause;
      return json(res, 200, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/render-remove') {
      const { id, deleteFiles = false } = await bodyJson(req);
      if (typeof deleteFiles !== 'boolean') throw new Error('Invalid file removal option.');
      if (id === activeRender?.id) throw new Error('Stop the job before removing it.');
      const job = getRenderJobs().find(job => job.id === id);
      if (!job) throw new Error('Capture job not found.');
      if (deleteFiles) await deleteRenderFiles(job);
      else writeRenderJob({ ...job, removed: true });
      return json(res, 200, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/render-stop') {
      const { id } = await bodyJson(req);
      if (!activeRender || activeRender.id !== id) throw new Error('Capture job is not running');
      activeRender.controller.abort(new Error('Stopped by user'));
      return json(res, 202, { id });
    }
    if (req.method === 'GET' && url.pathname === '/api/project') {
      const name = url.searchParams.get('name') || '';
      if (!/^[\w.-]+\.json$/.test(name)) throw new Error('Invalid project name');
      return json(res, 200, readJson(path.join(projectDir, name)));
    }
    if (req.method === 'POST' && url.pathname === '/api/project') {
      const input = await bodyJson(req);
      const project = validProject(input);
      if (input.settings) project.settings = validRenderSettings(input.settings);
      fs.mkdirSync(projectDir, { recursive: true });
      const output = path.join(projectDir, `${randomUUID()}.json`);
      fs.writeFileSync(output, JSON.stringify(project, null, 2), { flag: 'wx' });
      return json(res, 200, { saved: output });
    }
    json(res, 404, { error: 'Not found' });
  } catch (error) {
    json(res, 400, { error: error.message });
  }
}

const server = http.createServer(request);
const cinematicSockets = new WebSocketServer({ noServer: true, clientTracking: false, maxPayload: 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const session = cinematic;
  const host = `127.0.0.1:${server.address().port}`;
  if (!session?.controller || req.headers.host !== host || req.headers.origin ||
      req.url !== session.socketPath || session.socket) {
    socket.destroy();
    return;
  }
  cinematicSockets.handleUpgrade(req, socket, head, connection => {
    session.socket = connection;
    connection.on('close', () => {
      session.socket = undefined;
      session.pending?.reject(new Error('The Cinematic editor disconnected.'));
    });
    connection.on('error', () => connection.terminate());
    connection.on('message', (data, binary) => {
      if (binary) return;
      let state;
      try { state = JSON.parse(data.toString('utf8')); } catch { return; }
      if (!Number.isInteger(state?.tick) || state.tick < 0 || typeof state.paused !== 'boolean' ||
          typeof state.phase !== 'string' || !Array.isArray(state.keys) || state.keys.length > 1000) return;
      session.editor = state;
      queueCinematicTakes(session, state.takes);
      if (session.status === 'Closing' && !session.controller.signal.aborted && state.phase !== 'closing') {
        Object.assign(session, { status: 'Running', message: state.message || 'CS2 is open.' });
      }
      const pending = session.pending;
      if (!pending || state.ack?.id !== pending.id) return;
      if (state.ack.error) pending.reject(new Error(state.ack.error));
      else pending.resolve();
    });
  });
});
if (require.main === module) server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Open ${url}`);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    execFile('cmd.exe', ['/d', '/c', 'start', '', url], { windowsHide: true }, error => {
      if (error) console.error(`Could not open the browser. Open ${url} manually.`);
    });
  }
});

module.exports = { server };
