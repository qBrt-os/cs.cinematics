const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { randomUUID } = require('node:crypto');
const { parseEvent } = require('@laihoe/demoparser2');
const { renderClips, renderOverlay, cinematicSession, concatenateClips, depthOfFieldPresets, nativeHudStatus, videoCodecs } = require('./render');
const { analyzeDemo, planClips, positionsAt, actionGapTicks } = require('./demo');
const { createMapReader } = require('./maps');

const gameDir = process.env.CINEMATICS_CS2 ? path.resolve(path.dirname(process.env.CINEMATICS_CS2), '..', '..', 'csgo') :
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
    'Steam', 'steamapps', 'common', 'Counter-Strike Global Offensive', 'game', 'csgo');
const replayDir = path.join(gameDir, 'replays');
const readMap = createMapReader(gameDir);
const projectDir = path.join(__dirname, 'projects');
const importDir = path.join(projectDir, 'replays');
const presetsFile = path.join(projectDir, 'clip-presets.data');
const renderDir = path.join(__dirname, 'renders');
const referenceDir = path.join(process.env.APPDATA || '', 'CS.CHRONO', 'jobs');
const jobId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let activeRender;
let cinematic;

function planKills(events, steamid, before, after, group = false) {
  if (!/^\d{17}$/.test(steamid) || !Number.isInteger(before) || before < 0 ||
      !Number.isInteger(after) || after < 0 || before + after < 1 || before > 100000 || after > 100000) {
    throw new Error('Invalid player or tick range');
  }
  const kills = events.filter(event => event.attacker_steamid === steamid &&
      event.user_steamid !== steamid && Number.isInteger(event.tick)).sort((a, b) => a.tick - b.tick);
  if (!group) return kills.map((event, index) => ({
      name: `Kill ${index + 1}: ${event.user_name || 'unknown'}`.slice(0, 120),
      startTick: Math.max(0, event.tick - before),
      endTick: event.tick + after,
      povSteamId: steamid,
      sourceTick: event.tick
    }));
  const groups = [];
  for (const event of kills) {
    const previous = groups.at(-1)?.at(-1);
    if (previous && Number.isInteger(event.total_rounds_played) &&
        event.total_rounds_played === previous.total_rounds_played && event.tick - before <= previous.tick + after + actionGapTicks) {
      groups.at(-1).push(event);
    } else groups.push([event]);
  }
  return groups.map(batch => {
    const [first] = batch;
    const round = Number.isInteger(first.total_rounds_played) ? `R${first.total_rounds_played + 1} · ` : '';
    return { name: `${round}${first.attacker_name || 'Player'} · ${batch.length} kill${batch.length === 1 ? '' : 's'}`.slice(0, 120),
      startTick: Math.max(0, first.tick - before), endTick: batch.at(-1).tick + after,
      povSteamId: steamid, sourceTick: first.tick, sourceTicks: batch.map(event => event.tick),
      round: Number.isInteger(first.total_rounds_played) ? first.total_rounds_played + 1 : undefined };
  });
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
  return { version: 1, demo, sequences: project.sequences.map(normalizeClipSettings) };
}

function normalizeClipSettings({ mutePlayerVoices, ...settings }) {
  if (settings.hudMode === 'player') settings.hudMode = 'demo';
  if (mutePlayerVoices !== undefined) {
    settings.muteVoiceChat ??= mutePlayerVoices;
    settings.muteGameCallouts ??= mutePlayerVoices;
  }
  return settings;
}

const clipOptions = ['recordAudio', 'recordDepth', 'xray', 'hudMode', 'deathNoticesOnly', 'hideFlash', 'cameraPath', 'frameSampling', 'fov',
  'depthOfField', 'deathNoticeSeconds', 'permanentDeathNotices', 'hideAssists', 'muteMusic', 'mutePlayerVoices', 'muteVoiceChat', 'muteGameCallouts',
  'hideRadar', 'killfeedPlayerIds', 'povSteamId'];
function validClipOptions(options) {
  const { recordAudio, recordDepth, xray, hudMode, deathNoticesOnly, hideFlash, cameraPath, frameSampling, fov,
    depthOfField, deathNoticeSeconds, permanentDeathNotices, hideAssists, muteMusic, mutePlayerVoices, muteVoiceChat, muteGameCallouts,
    hideRadar, killfeedPlayerIds, povSteamId } = options;
  return [recordAudio, recordDepth, xray, deathNoticesOnly, hideFlash, permanentDeathNotices, hideAssists, muteMusic, mutePlayerVoices,
    muteVoiceChat, muteGameCallouts, hideRadar]
    .every(value => value === undefined || typeof value === 'boolean') &&
    (hudMode === undefined || ['demo', 'player', 'native', 'notices'].includes(hudMode)) &&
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

async function bodyJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('Request too large');
  }
  return JSON.parse(body);
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function importReference(id) {
  if (!jobId.test(id)) throw new Error('Invalid cs.chrono job ID');
  const dir = path.join(referenceDir, id);
  const demo = readJson(path.join(dir, 'demo.json')).filePath;
  const config = readJson(path.join(dir, 'video-config.json'));
  const original = readJson(path.join(dir, 'sequences.json'));
  if (original.some(s => s.pov !== 'Player')) throw new Error('This import supports player POV sequences.');
  const nativeHud = config.hudLikePov && nativeHudStatus().available;
  const captureByNumber = new Map(config.sequences?.map(s => [s.number, s]));
  const project = validProject({ demo, sequences: original.map(s => {
    const video = captureByNumber.get(s.number);
    const options = s.settings || {};
    const depthOfField = video?.dofPreset ?? options.dofPreset;
    const showAssists = video?.showAssists ?? options.showAssists;
    const playerVoices = video?.playerVoicesEnabled ?? options.playerVoices;
    const lifetime = options.overrideDeathNoticesDuration ? options.deathNoticesDuration : undefined;
    const permanentDeathNotices = lifetime >= 999999;
    const ticks = (s.sourceEvents || []).map(event => event.tick).filter(Number.isInteger);
    return { name: s.name, startTick: s.startTick, endTick: s.endTick, povSteamId: s.playerSteamId,
      sourceTick: ticks[0], sourceTicks: ticks.length > 1 ? ticks : undefined, round: s.roundNumber,
      frameSampling: video?.motionBlurCaptureFramerate || 0, recordAudio: options.recordAudio, recordDepth: options.recordDepth,
      xray: options.showXRay, deathNoticesOnly: options.showOnlyDeathNotices,
      hudMode: nativeHud && options.showOnlyDeathNotices !== true ? 'native' : undefined,
      depthOfField: depthOfFieldPresets.has(depthOfField) ? depthOfField : undefined,
      hideAssists: typeof showAssists === 'boolean' ? !showAssists : undefined,
      muteVoiceChat: typeof playerVoices === 'boolean' ? !playerVoices : undefined,
      permanentDeathNotices: permanentDeathNotices || undefined,
      deathNoticeSeconds: permanentDeathNotices ? undefined : lifetime,
      fov: options.fovEnabled ? options.fov : undefined };
  }) });
  const encoder = config.ffmpegSettings?.encoder;
  const audioCodec = config.ffmpegSettings?.audioCodec;
  return { ...project, settings: { width: config.width, height: config.height, fps: config.framerate,
    quality: config.ffmpegSettings?.constantRateFactor, audio: config.sequences?.some(s => s.recordAudio) ?? true,
    warmup: config.renderWarmupTicks, encoder: videoCodecs.has(encoder) ? encoder : 'libx264',
    audioCodec: audioCodec === 'libmp3lame' ? audioCodec : 'aac', overlay: config.inputOverlay?.enabled === true,
    overlayColor: config.inputOverlay?.accentColor || '#ff0000', overlayExtra: config.inputOverlay?.extraKeyMode || 'dynamic',
    overlayKeys: (config.inputOverlay?.extraKeys || []).filter(key => ['shift', 'ctrl', 'space'].includes(key)),
    concatenate: config.concatenateSequences === true },
  unsupported: [encoder && !videoCodecs.has(encoder) && `Encoder ${encoder}`,
    audioCodec && !['aac', 'libmp3lame'].includes(audioCodec) && `Audio codec ${audioCodec}`,
    config.trueView && 'TrueView', config.hudLikePov && !nativeHud && 'Native player HUD', config.workshopMap && 'Workshop map',
    ...original.flatMap(s => {
      const options = s.settings || {};
      return [options.separateViewmodel && 'Viewmodel layer',
        options.reshadePresetId && 'ReShade preset', options.overrideCfg && 'Custom game commands',
        options.playerVoices && options.separatePlayerVoices && 'Separate player voice track',
        options.dofNearBlurEnabled && 'Near depth-of-field blur', options.killfeedSettings?.enabled && 'Custom killfeed styling'];
    })].filter(Boolean).filter((value, index, all) => all.indexOf(value) === index) };
}

function validRenderSettings(settings) {
  const { width, height, fps, quality, audio, overlay = false, overlayOnly = false, warmup = 192,
    encoder = 'libx264', audioCodec = 'aac', output = 'video', overlayColor = '#ff0000',
    overlayExtra = 'dynamic', overlayKeys = [], concatenate = false, keepIntermediate = false } = settings || {};
  if (![width, height, fps, quality, warmup].every(Number.isInteger) || width % 2 || height % 2 ||
      width < 640 || width > 7680 || height < 360 || height > 4320 || fps < 24 || fps > 240 ||
      quality < 0 || quality > 51 || warmup < 0 || warmup > 8192 ||
      !videoCodecs.has(encoder) || !['aac', 'libmp3lame'].includes(audioCodec) ||
      !['video', 'frames'].includes(output) ||
      !/^#[0-9a-f]{6}$/i.test(overlayColor) || !['dynamic', 'always'].includes(overlayExtra) ||
      !Array.isArray(overlayKeys) || overlayKeys.some(key => !['shift', 'ctrl', 'space'].includes(key)) ||
      [audio, overlay, overlayOnly, concatenate, keepIntermediate].some(value => typeof value !== 'boolean')) {
    throw new Error('Invalid capture settings');
  }
  return { width, height, fps, quality, audio, overlay, overlayOnly, warmup, encoder, audioCodec, output,
    overlayColor, overlayExtra, overlayKeys, concatenate, keepIntermediate };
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
  if (!settings.overlayOnly && project.sequences.some(clip => clip.hudMode === 'native')) {
    const nativeHud = nativeHudStatus();
    if (!nativeHud.available) throw new Error(nativeHud.reason);
  }
  checkConcatenation(project.sequences, settings);
  const id = randomUUID();
  const dir = path.join(renderDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const job = { id, createdAt: Date.now(), ...project, settings, outputs: [], status: 'Queued' };
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(job, null, 2), { flag: 'wx' });
  return job;
}

function getRenderJobs() {
  if (!fs.existsSync(renderDir)) return [];
  return fs.readdirSync(renderDir).filter(id => jobId.test(id)).flatMap(id => {
    const file = path.join(renderDir, id, 'job.json');
    if (!fs.existsSync(file)) return [];
    const job = readJson(file);
    return job.id === id ? [{ ...job, createdAt: job.createdAt ?? fs.statSync(file).birthtimeMs }] : [];
  }).sort((a, b) => a.createdAt - b.createdAt);
}

async function removeRenderIntermediates(folder, intermediates) {
  const root = await fs.promises.realpath(folder);
  if (path.relative(path.resolve(folder), root)) throw new Error('The render folder redirects to another location.');
  for (const file of intermediates) {
    let target;
    try { target = await fs.promises.realpath(file); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const relative = path.relative(root, target);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('An intermediate path points outside the render folder.');
    }
    await fs.promises.rm(file, { recursive: true, force: true, maxRetries: 2 });
  }
}

async function runRender(job, signal) {
  const dir = path.join(renderDir, job.id);
  const update = (status, message = '') => {
    Object.assign(job, { status, message });
    const temp = path.join(dir, 'job.tmp');
    fs.writeFileSync(temp, JSON.stringify(job, null, 2));
    fs.renameSync(temp, path.join(dir, 'job.json'));
  };
  try {
    const clips = [];
    const overlays = [];
    const intermediateFiles = [];
    const attempts = job.sequences.map((sequence, index) => ({
      sequence, folder: path.join(dir, `sequence-${index + 1}-${randomUUID()}`)
    }));
    const progress = (index, message) => update('Running', `${index + 1}/${job.sequences.length} · ${message}`);
    if (job.settings.overlay || job.settings.overlayOnly) {
      for (const [index, attempt] of attempts.entries()) {
        signal.throwIfAborted();
        progress(index, 'Encoding input overlay');
        const file = await renderOverlay(job.demo, attempt.sequence, job.settings, attempt.folder, signal);
        overlays.push(file);
        job.outputs.push(file);
        intermediateFiles.push(path.join(attempt.folder, 'overlay.ass'));
      }
    }
    if (!job.settings.overlayOnly) {
      const session = path.join(dir, `capture-${randomUUID()}`);
      intermediateFiles.push(session);
      for await (const { file, depth, intermediates = [] } of renderClips(job.demo, attempts, job.settings, session, signal, progress)) {
        clips.push(file);
        job.outputs.push(file);
        if (depth) job.outputs.push(depth);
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
      try { await removeRenderIntermediates(dir, intermediateFiles); }
      catch (error) { cleanupMessage = `Some intermediate files were kept. ${error.message}`; }
    }
    update('Completed', cleanupMessage);
  } catch (error) { update(signal.aborted ? 'Stopped' : 'Failed', error.message); }
}

function startJobs(jobs) {
  if (activeRender) throw new Error('A capture is already running');
  if (cinematic?.controller) throw new Error('Close the Cinematic session before starting the render queue.');
  if (!jobs.length) throw new Error('No render jobs are queued');
  const controller = new AbortController();
  for (const job of jobs) {
    Object.assign(job, validProject(job), { settings: validRenderSettings(job.settings) });
    checkConcatenation(job.sequences, job.settings);
  }
  activeRender = { id: jobs[0].id, controller };
  (async () => {
    try {
      for (const job of jobs) {
        if (controller.signal.aborted) break;
        activeRender.id = job.id;
        job.outputs = [];
        await runRender(job, controller.signal);
        if (job.status !== 'Completed') break;
      }
    } finally { activeRender = undefined; }
  })().catch(console.error);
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
      const html = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/demos') {
      const demos = fs.existsSync(replayDir) ? fs.readdirSync(replayDir)
        .filter(name => name.toLowerCase().endsWith('.dem'))
        .map(name => path.join(replayDir, name)) : [];
      if (fs.existsSync(importDir)) {
        for (const folder of fs.readdirSync(importDir, { withFileTypes: true })) {
          if (!folder.isDirectory() || !jobId.test(folder.name)) continue;
          const dir = path.join(importDir, folder.name);
          for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
            if (file.isFile() && file.name.toLowerCase().endsWith('.dem')) demos.push(path.join(dir, file.name));
          }
        }
      }
      return json(res, 200, { replayDir, demos, nativeHud: nativeHudStatus() });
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
        return json(res, 201, { path: validDemo(target) });
      } catch (error) {
        for (const file of [temporary, target]) await fs.promises.unlink(file).catch(() => {});
        await fs.promises.rmdir(dir).catch(() => {});
        throw error;
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/analyze') {
      const demo = analyzeDemo(validDemo(url.searchParams.get('path') || ''));
      const assets = readMap(demo.header.map_name);
      return json(res, 200, { ...demo, overview: assets.overview, hasThumbnail: Boolean(assets.thumbnail) });
    }
    if (req.method === 'GET' && url.pathname === '/api/map-image') {
      const type = url.searchParams.get('type');
      const assets = readMap(url.searchParams.get('map'));
      const image = type === 'radar' ? assets.radar : type === 'thumbnail' ? assets.thumbnail : undefined;
      if (!image) return json(res, 404, { error: 'Map image unavailable' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'private, max-age=3600' });
      return res.end(image);
    }
    if (req.method === 'GET' && url.pathname === '/api/positions') {
      const tick = Number(url.searchParams.get('tick'));
      if (!Number.isInteger(tick) || tick < 0 || tick > 2147483647) throw new Error('Invalid event tick');
      return json(res, 200, positionsAt(validDemo(url.searchParams.get('path') || ''), tick));
    }
    if (req.method === 'POST' && url.pathname === '/api/clips') {
      const input = await bodyJson(req);
      const demo = analyzeDemo(validDemo(input.demo));
      return json(res, 200, { sequences: planClips(demo, input) });
    }
    if (req.method === 'GET' && url.pathname === '/api/plan') {
      const demo = validDemo(url.searchParams.get('path') || '');
      return json(res, 200, { sequences: planKills(parseEvent(demo, 'player_death', [], ['total_rounds_played']),
        url.searchParams.get('steamid') || '', Number(url.searchParams.get('before')),
        Number(url.searchParams.get('after')), url.searchParams.get('group') === 'true') });
    }
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return json(res, 200, { projects: fs.existsSync(projectDir) ?
        fs.readdirSync(projectDir).filter(name => name.endsWith('.json')) : [] });
    }
    if (url.pathname === '/api/clip-presets' && ['GET', 'POST'].includes(req.method)) {
      const saved = fs.existsSync(presetsFile) ? readJson(presetsFile) : [];
      const presets = new Map(saved.map(([name, settings]) => [name, normalizeClipSettings(settings)]));
      if (req.method === 'GET') return json(res, 200, { presets: [...presets] });
      const { name, settings } = await bodyJson(req);
      if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Error('Enter a preset name of up to 40 characters.');
      if (settings === null) presets.delete(name);
      else {
        if (!settings || !Object.keys(settings).length || Object.keys(settings).some(key => !clipOptions.includes(key)) ||
            !validClipOptions(settings)) throw new Error('Invalid clip preset settings.');
        if (!presets.has(name) && presets.size >= 100) throw new Error('The workspace can store up to 100 clip presets.');
        presets.set(name, normalizeClipSettings(settings));
      }
      fs.mkdirSync(projectDir, { recursive: true });
      const temp = presetsFile + '.tmp';
      fs.writeFileSync(temp, JSON.stringify([...presets], null, 2));
      fs.renameSync(temp, presetsFile);
      return json(res, 200, { presets: [...presets] });
    }
    if (req.method === 'GET' && url.pathname === '/api/chrono-jobs') {
      const ids = fs.existsSync(referenceDir) ? fs.readdirSync(referenceDir)
        .filter(id => jobId.test(id) && fs.existsSync(path.join(referenceDir, id, 'sequences.json'))) : [];
      return json(res, 200, { ids });
    }
    if (req.method === 'GET' && url.pathname === '/api/chrono-job') {
      return json(res, 200, importReference(url.searchParams.get('id') || ''));
    }
    if (req.method === 'GET' && url.pathname === '/api/renders') {
      const session = cinematic && { status: cinematic.status, message: cinematic.message, folder: cinematic.folder };
      return json(res, 200, { jobs: getRenderJobs(), active: activeRender?.id, cinematic: session });
    }
    if (req.method === 'POST' && url.pathname === '/api/cinematic-start') {
      const input = await bodyJson(req);
      if (activeRender || cinematic?.controller) throw new Error('A CS2 session is already in use.');
      const demo = validDemo(input.demo);
      const settings = validRenderSettings({ ...input, quality: 18 });
      if (!Number.isInteger(input.tick) || input.tick < 0 || input.tick > 2147483647) throw new Error('Invalid Cinematic start tick.');
      const { hudMode, povSteamId, permanentDeathNotices, hideAssists, muteMusic, mutePlayerVoices, muteVoiceChat, muteGameCallouts,
        hideRadar, killfeedPlayerIds } = input;
      const clip = { hudMode, povSteamId, permanentDeathNotices, hideAssists, muteMusic, mutePlayerVoices, muteVoiceChat, muteGameCallouts,
        hideRadar, killfeedPlayerIds };
      if (!validClipOptions(clip)) throw new Error('Invalid Cinematic capture options.');
      if (hudMode === 'native') {
        if (!povSteamId) throw new Error('Select a POV player before opening the editor.');
        const nativeHud = nativeHudStatus();
        if (!nativeHud.available) throw new Error(nativeHud.reason);
      }
      const folder = path.join(renderDir, 'cinematic-' + randomUUID());
      const controller = new AbortController();
      const session = { status: 'Starting', message: 'Launching CS2 and HLAE.', folder, controller };
      cinematic = session;
      cinematicSession(demo, { ...settings, ...normalizeClipSettings(clip), tick: input.tick },
        folder, controller.signal, () => {
        if (session.status === 'Starting') Object.assign(session, { status: 'Running', message: 'Camera and recording controls are in CS2.' });
      }).then(() => {
        Object.assign(session, { status: 'Closed', message: 'Session ended.' });
      }, error => {
        const closed = controller.signal.aborted && (error === controller.signal.reason || error.cause === controller.signal.reason);
        Object.assign(session, { status: closed ? 'Closed' : 'Failed', message: closed ? 'Session ended.' : error.message });
      }).finally(() => { session.controller = undefined; });
      return json(res, 202, { folder });
    }
    if (req.method === 'POST' && url.pathname === '/api/cinematic-stop') {
      await bodyJson(req);
      if (cinematic?.status !== 'Running') throw new Error('The Cinematic session is not running.');
      cinematic.status = 'Closing';
      cinematic.message = 'Closing the CS2 window.';
      cinematic.controller.abort(new Error('Close requested. Use CS2’s Quit menu if its window remains open.'));
      return json(res, 202, {});
    }
    if (req.method === 'POST' && url.pathname === '/api/open-output') {
      const { id } = await bodyJson(req);
      const folder = id === 'cinematic' ? cinematic?.folder :
        typeof id === 'string' && jobId.test(id) ? path.join(renderDir, id) : undefined;
      if (!folder || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Output folder not found.');
      execFile('explorer.exe', [folder], () => {});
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
      startJobs(getRenderJobs().filter(job => job.status === 'Queued'));
      return json(res, 202, { id: activeRender?.id });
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
      const project = readJson(path.join(projectDir, name));
      if (Array.isArray(project.sequences)) project.sequences = project.sequences.map(normalizeClipSettings);
      return json(res, 200, project);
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
if (require.main === module) server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Open ${url}`);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    execFile('cmd.exe', ['/d', '/c', 'start', '', url], { windowsHide: true }, error => {
      if (error) console.error(`Could not open the browser. Open ${url} manually.`);
    });
  }
});

module.exports = { planKills, validDemo, server };
