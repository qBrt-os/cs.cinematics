const fs = require('node:fs/promises');
const { existsSync, readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { parseTicks, parseEvent, parseEvents } = require('@laihoe/demoparser2');
const { ffmpegOptions, cs2LaunchOptions, appearanceCommands } = require('./capture-options');
const inputOverlay = require('../public/input-overlay');
const { activeToolPaths } = require('./app-settings');
const { videoFile, validGraphicsVideo } = require('./graphics-config');
const { prepareWeather, weatherKey, weatherEffect } = require('./weather');

const { ffmpegPath: ffmpeg, hlaePath: hlae, cs2Path: cs2 } = activeToolPaths;
const localHlae = path.join(__dirname, '..', '.tools', 'hlae-2.194.0', 'HLAE.exe');
const povHlae = path.join(__dirname, '..', '.tools', 'hlae-pov-2.194.0', 'HLAE.exe');
const source2Hook = launcher => path.join(path.dirname(launcher), 'x64', 'AfxHookSource2.dll');
const ffprobe = path.join(path.dirname(ffmpeg), 'ffprobe.exe');
const videoCodecs = new Map([
  ['libx264', 'h264'], ['h264_amf', 'h264'], ['av1_amf', 'av1'],
  ['h264_nvenc', 'h264'], ['av1_nvenc', 'av1'],
]);
const povBuild = '27459479';
const povHookHash = 'b84654f847189720acbc436c6ee4d9817024875672835a4ef9fb369e05f56301';

function nativeHudStatus(launcher = povHlae, game = cs2) {
  const unavailable = reason => ({ available: false, reason });
  if (!existsSync(launcher)) return unavailable('Native player HUD needs .tools/hlae-pov-2.194.0/HLAE.exe. See Native player HUD setup in README.md.');
  const manifest = path.resolve(path.dirname(game), '../../../../../appmanifest_730.acf');
  let gameBuild;
  try { gameBuild = readFileSync(manifest, 'utf8').match(/"buildid"\s+"(\d+)"/)?.[1]; } catch {}
  if (!gameBuild) return unavailable('The CS2 Steam build could not be read. Set CINEMATICS_CS2 to cs2.exe in your Steam library.');
  try {
    const sha = createHash('sha256').update(readFileSync(source2Hook(launcher))).digest('hex');
    if (sha !== povHookHash) return unavailable('Run Setup Cinematics.cmd to install the verified Native player HUD hook.');
  } catch { return unavailable('Extract the WangChuDi ZIP into .tools/hlae-pov-2.194.0/x64 to install AfxHookSource2.dll.'); }
  if (gameBuild === povBuild) return { available: true };
  if (Number(gameBuild) > Number(povBuild)) {
    return { available: true, build: gameBuild,
      warning: `Native player HUD was tested on CS2 build ${povBuild}. On your newer build ${gameBuild}, the HUD may display incorrectly or CS2 may crash.` };
  }
  return unavailable(`Update CS2 to build ${povBuild} or newer to use Native player HUD.`);
}

function checkNativeHud(confirmedBuild, status = nativeHudStatus()) {
  if (!status.available) throw new Error(status.reason);
  if (status.warning && status.build !== confirmedBuild) {
    throw new Error(`${status.warning} Refresh cs.cinematics and queue the job again to confirm.`);
  }
  return status.build;
}

function captureLauncher(nativeHud, confirmedBuild) {
  if (!nativeHud) return hlae;
  checkNativeHud(confirmedBuild);
  return povHlae;
}
const hidePlaybackHud = [
  'demo_ui_mode 0',
  'cl_trueview_show_status 0',
  'mirv_panorama panelStyle panelId=trueview_row opacity=0',
  'mirv_panorama panelStyle panelClassName=CSGOHudDemoPlayback opacity=0',
];

const roundRadioEvents = ['CTWin', 'TWin', 'RoundDraw'].map(result => `Announcer.${result}.CS2_Classic`);

function audioCommands({ hudMode, muteMusic, muteVoiceChat, muteGameCallouts }) {
  const commands = [];
  if (muteMusic) commands.push('snd_musicvolume 0');
  if (muteVoiceChat) commands.push('snd_voipvolume 0');
  if (muteGameCallouts) {
    // The voice mixer reads group volume. VO also matches voip, whose default gain is 1.
    commands.push('mirv_cvar_unhide_all', 'snd_setmixer VO vol 0', 'snd_setmixer voip vol 1');
    commands.push('mirv_cvar_unlock_sv_cheats',
      ...roundRadioEvents.map(event => `snd_remove_soundevent ${event}`));
    if (hudMode === 'native') commands.push('mirv_pov_mod_radio_audio 0');
  }
  return commands;
}

const winPanel = 'mirv_panorama panelStyle panelId=HudWinPanel';
const alertsPanel = 'mirv_panorama panelStyle panelId=HudBottomCenter';
const hideWinPanel = clip => clip.hudMode === 'off' || clip.eventType === 'Victim POV';
function hudCommands(sequence) {
  const commands = [`cl_draw_only_deathnotices ${Number(sequence.hudMode === 'notices')}`, ...audioCommands(sequence)];
  if (sequence.hudMode === 'off') commands.push('cl_drawhud 0');
  // Seeking back from a round-winning kill can leave the win and MVP panel on screen.
  if (hideWinPanel(sequence)) commands.push(`${winPanel} opacity=0`);
  if (sequence.hudMode === 'notices') commands.push(`${alertsPanel} opacity=0`);
  if (sequence.hideMatchEnd) commands.push('mirv_endofmatch 0');
  if (sequence.hudMode === 'native' && !sequence.hideRadar) {
    const { radarZoom, radarSize, radarCentered, radarRotate } = sequence;
    if (radarZoom !== undefined) commands.push('cl_radar_scale_dynamic 0', `cl_radar_scale ${radarZoom}`);
    if (radarSize !== undefined) commands.push(`cl_hud_radar_scale ${radarSize}`);
    if (radarCentered !== undefined) commands.push(`cl_radar_always_centered ${Number(radarCentered)}`);
    if (radarRotate !== undefined) commands.push(`cl_radar_rotate ${Number(radarRotate)}`);
  }
  return commands;
}

const radarPanel = 'mirv_panorama panelStyle panelId=HudRadar';
function radarCommands({ hudMode, hideRadar }) {
  if (hudMode !== 'native' || hideRadar === undefined) return [];
  return [`cl_drawhud_force_radar ${hideRadar ? -1 : 0}`, `${radarPanel} opacity=${hideRadar ? 0 : 1}`];
}

function killfeedCommands(playerIds = [], hideAssists = false) {
  const commands = [];
  if (playerIds.length) {
    commands.push('mirv_deathmsg filter add block=1');
    for (const id of [...new Set(playerIds)].sort()) {
      commands.push(`mirv_deathmsg filter add attackerMatch=x${id} block=0`,
        `mirv_deathmsg filter add victimMatch=x${id} block=0`);
    }
  }
  if (hideAssists) commands.push('mirv_deathmsg filter add assisterId=-1 assistedflash=0');
  return commands;
}

function deathNoticeLifetime(sequence) {
  // Keep a finite HUD lifetime long enough to cover any supported demo.
  return sequence.permanentDeathNotices ? 1e9 : sequence.deathNoticeSeconds;
}

const depthOfFieldPresets = new Map([
  ['off', null], ['soft', [480, 2400]], ['universal', [260, 1400]], ['strong', [140, 750]],
]);
function depthOfFieldCommands(preset, nearDof = false) {
  const distances = depthOfFieldPresets.get(preset);
  if (distances === undefined) return [];
  if (!distances) return ['r_dof_override 0'];
  return [
    `r_dof_override_near_blurry ${nearDof ? 6 : -100}`, `r_dof_override_near_crisp ${nearDof ? 42 : 0}`,
    `r_dof_override_far_crisp ${distances[0]}`, `r_dof_override_far_blurry ${distances[1]}`,
    'r_dof_override 1',
  ];
}

function cinematicScene({ hudMode, depthOfField, nearDof, skybox, xray = false, utilityXray = false, utilityTrails = false }) {
  const notices = Number(hudMode === 'notices');
  const hud = [`cl_draw_only_deathnotices ${notices}`, `cl_drawhud ${notices}`];
  if (notices) hud.push(`${alertsPanel} opacity=0`);
  const visuals = [
    ...depthOfFieldCommands(depthOfField, nearDof),
    ...appearanceCommands({ skybox }).commands,
    ...(skybox === 'default' ? ['mirv_sky material default'] : []),
  ];
  return { options: { hudMode, depthOfField, nearDof, skybox, xray, utilityXray: utilityXray || utilityTrails, utilityTrails }, hud, visuals };
}

async function writeReplayScript(file, data, runtime) {
  const [effects, script] = await Promise.all(['spectator-effects.js', runtime]
    .map(name => fs.readFile(path.join(__dirname, name), 'utf8')));
  await fs.writeFile(file, data + effects + '\n' + script);
}

function gamePath(file) {
  if (!path.isAbsolute(file) || /[\x00-\x1f";{}]/.test(file)) throw new Error('Unsupported path for CS2 capture');
  return file.replaceAll('\\', '/');
}

function run(exe, args, { signal, timeout, cwd, env, launcher = false } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let failure;
    child.stdout.on('data', data => { stdout = (stdout + data).slice(-32000); });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-32000); });
    const stop = reason => {
      failure ||= reason;
      child.kill();
    };
    const abort = () => stop(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    const timer = timeout && setTimeout(() => stop(new Error(`${path.basename(exe)} timed out`)), timeout);
    child.on('error', error => { failure ||= error; });
    if (launcher) child.on('exit', () => {
      child.stdout.destroy();
      child.stderr.destroy();
    });
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`${path.basename(exe)} exited with ${code}. ${stderr.trim().slice(-1500)}`));
      else resolve(stdout);
    });
  });
}

async function findGame(signal) {
  const data = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process -Name cs2 -ErrorAction SilentlyContinue | ForEach-Object { "{0} {1} {2}" -f $_.Id,$_.StartTime.ToUniversalTime().Ticks,$_.Path }; exit 0'],
  { signal, timeout: 10000 });
  return data.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const [, pid, start, executable] = /^(\d+) (\d+) (.*)$/.exec(line) || [];
    return { pid: Number(pid), start, executable };
  });
}

async function waitForCapture(launcher, args, duration, signal, report, observe, cinematicTakes) {
  if ((await findGame(signal)).length) throw new Error('Close the running CS2 window before starting capture.');
  let game;
  await run(launcher, args, { signal, cwd: path.dirname(launcher), launcher: true, timeout: 20000,
    env: report ? { ...process.env, FFREPORT: `file=${gamePath(report).replaceAll(':', '\\:')}:level=32` } : undefined });
  try {
    const launchDeadline = Date.now() + 15000;
    const finishDeadline = duration === null ? Infinity : Date.now() + 120000 + duration * 12000;
    while (Date.now() < finishDeadline) {
      signal.throwIfAborted();
      const found = await findGame(signal);
      if (!game) {
        game = found.find(item => item.executable?.toLowerCase() === cs2.toLowerCase());
        if (!game && Date.now() > launchDeadline) break;
      } else if (!found.some(item => item.pid === game.pid && item.start === game.start)) return;
      observe(game);
      await wait(650, undefined, { signal });
    }
    if (!game) throw new Error('HLAE did not launch the configured CS2 executable.');
    throw new Error('CS2 did not complete the capture before the timeout.');
  } finally {
    if (game) {
      const stillRunning = async () => (await findGame()).some(item => item.pid === game.pid && item.start === game.start);
      if (await stillRunning()) {
        const action = command => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          `$p = Get-Process -Id ${game.pid} -ErrorAction SilentlyContinue; if ($p -and $p.StartTime.ToUniversalTime().Ticks -eq ${game.start}) { ${command} }`],
        { timeout: 10000 });
        if (cinematicTakes) {
          await action('if ($p.CloseMainWindow()) { $p.WaitForExit(8000) }');
          if (await stillRunning()) {
            if (existsSync(cinematicTakes)) throw new Error('CS2 is still open. Finish recording and close it from the game to keep the take.');
            await action('Stop-Process -InputObject $p -Force; $p.WaitForExit(5000)');
          }
        } else {
          await action('Stop-Process -InputObject $p -Force');
        }
        if (await stillRunning()) throw new Error('The CS2 session is still open.');
      }
    }
  }
}

async function probe(file, signal) {
  return JSON.parse(await run(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file], { signal, timeout: 15000 }));
}

async function waitForVideo(file, signal) {
  // The capture process and encoder can end on different threads.
  const readyUntil = Date.now() + 15000;
  do {
    const video = await probe(file, signal).then(data => data.streams.find(stream => stream.codec_type === 'video'), () => null);
    if (video) return video;
    await wait(500, undefined, { signal });
  } while (Date.now() < readyUntil);
}

async function configureHlaeFfmpeg(launcher = hlae) {
  if (launcher !== localHlae && launcher !== povHlae) return;
  // Keep the FFmpeg reference inside the workspace's portable HLAE installation.
  const ini = path.join(path.dirname(launcher), 'ffmpeg', 'ffmpeg.ini');
  await fs.mkdir(path.dirname(ini), { recursive: true });
  const content = '\uFEFF[Ffmpeg]\r\nPath=' + path.resolve(ffmpeg) + '\r\n';
  await fs.writeFile(ini, Buffer.from(content, 'utf16le'));
}

function launchReplay(launcher, profile, script, settings) {
  const extra = cs2LaunchOptions(settings.launchArgs);
  const cli = `-insecure -afxDisableSteamStorage -novid ${extra.includes('-fullscreen') ? '' : '-sw'} -width ${settings.width} -height ${settings.height} ` +
    extra.join(' ') + (script ? ` +mirv_script_load "${gamePath(script)}"` : '');
  return ['-noConfig', '-customLoader', '-noGui', '-autoStart', '-hookDllPath', source2Hook(launcher),
    '-programPath', cs2, '-addEnv', 'USRLOCALCSGO=' + profile, '-cmdLine', cli];
}

async function prepareCs2Profile(profile, video) {
  const cfg = path.join(profile, 'cfg');
  await fs.mkdir(cfg, { recursive: true });
  if (video === undefined) return;
  if (!validGraphicsVideo(video)) throw new Error('Invalid capture graphics config.');
  await fs.writeFile(path.join(cfg, videoFile), video, { flag: 'wx' });
}

async function configureGraphicsSession(video, folder, signal, onRunning) {
  const launcher = captureLauncher(false);
  for (const file of [cs2, launcher, source2Hook(launcher)]) {
    if (!(await fs.stat(file).catch(() => null))?.isFile()) throw new Error(`Missing capture tool: ${file}`);
  }
  const profile = path.join(folder, 'cs2-profile');
  await prepareCs2Profile(profile, video);
  await waitForCapture(launcher, launchReplay(launcher, profile, undefined, { width: 1280, height: 720 }), null, signal,
    undefined, game => { if (game) onRunning(); });
  const saved = await fs.readFile(path.join(profile, 'cfg', videoFile), 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error('CS2 did not save video settings. Open Advanced Video, change a setting, and click Apply before quitting.');
    throw error;
  });
  if (!validGraphicsVideo(saved)) throw new Error('CS2 saved an unsupported video config format.');
  return saved;
}

async function cinematicSession(demo, settings, folder, signal, onRunning) {
  const ticks = weatherEffect(settings) === 'off' ? [] :
    [8, ...parseEvents(demo, ['round_start'], [], []).map(event => event.tick + 4)
      .filter(tick => tick < settings.durationTicks)];
  const weather = await prepareWeather(demo, cs2, folder, settings, signal, run, ticks);
  try { await openCinematic(weather.demo, settings, folder, signal, onRunning); }
  finally { await weather.cleanup?.(); }
}

async function openCinematic(demo, settings, folder, signal, onRunning) {
  const launcher = hlae;
  for (const file of [cs2, launcher, source2Hook(launcher), ffmpeg]) {
    if (!(await fs.stat(file).catch(() => null))?.isFile()) throw new Error(`Missing capture tool: ${file}`);
  }
  await configureHlaeFfmpeg(launcher);
  const profile = path.join(folder, 'cs2-profile');
  const script = path.join(folder, 'cinematic.js');
  const takes = path.join(folder, 'takes');
  await prepareCs2Profile(profile, settings.graphicsVideo);
  const commands = [
    'demo_ui_mode 0',
    'cl_trueview_show_status 0',
    ...(settings.trueView === undefined ? [] : [`cl_demo_predict ${settings.trueView}`]),
    ...(settings.permanentDeathNotices ? [`mirv_deathmsg lifetime ${deathNoticeLifetime(settings)}`] : []),
    ...killfeedCommands(settings.killfeedPlayerIds, settings.hideAssists),
    'mirv_streams add normal cinematic',
    'mirv_streams edit cinematic settings afxFfmpegYuv420p',
    `mirv_streams record fps ${settings.fps}`,
    `mirv_streams record startMovieWav ${Number(settings.audio)}`,
    `mirv_streams record name "${gamePath(takes)}"`,
    'bind F3 "cinematics_editor player"',
    'bind F4 "cinematics_editor toggle"',
    'bind F5 "cinematics_editor add"',
    'bind F6 "cinematics_editor togglePath"',
    'bind F7 "cinematics_editor record"',
    'bind F8 "cinematics_editor stop"',
    'bind F9 "cinematics_editor free"',
    'bind F10 "cinematics_editor previous"',
    'bind F11 "cinematics_editor next"',
    'bind F12 "cinematics_editor status"',
    `playdemo "${gamePath(demo)}"`,
  ];
  const data = `const cinematic = ${JSON.stringify({ tick: settings.tick, commands,
    durationTicks: settings.durationTicks, pathFile: gamePath(settings.pathFile), socketUrl: settings.socketUrl,
    povSteamId: settings.povSteamId, audioCommands: audioCommands(settings),
    scene: cinematicScene(settings.scene), killfeedStyle: settings.killfeedStyle,
    look: appearanceCommands({ ...settings.look, killfeedStyle: settings.killfeedStyle, skybox: undefined }).commands,
    players: settings.players ?? [], moments: settings.moments ?? [],
    hidePlaybackHud })};\n`;
  await writeReplayScript(script, data, 'cinematic-script.js');
  await waitForCapture(launcher, launchReplay(launcher, profile, script, settings), null, signal, null, game => {
    if (game) onRunning();
  }, takes);
}

async function finalizeCinematicTake(folder, index, settings) {
  const number = String(index).padStart(4, '0');
  const take = path.join(folder, 'takes', `take${number}`);
  const video = path.join(take, 'cinematic', 'video.mp4');
  if (!await waitForVideo(video)) throw new Error('HLAE did not produce a readable MP4. Check the raw take folder.');
  const audio = settings.audio ? path.join(take, 'audio.wav') : undefined;
  if (audio && !existsSync(audio)) throw new Error('Game audio was missing. The raw video was kept.');
  return finalizeClip(video, audio, path.join(folder, `take-${number}.mp4`), {
    ...settings, encoder: 'libx264', padAudio: true,
  });
}

function videoEncoderArgs(encoder, quality) {
  const codec = ['-c:v', encoder];
  if (encoder === 'libx264') return [...codec, '-preset', 'ultrafast', '-crf', String(quality)];
  if (encoder === 'h264_nvenc' || encoder === 'av1_nvenc') {
    return [...codec, '-preset', 'p5', '-rc', 'constqp', '-qp', String(quality)];
  }
  if (encoder === 'h264_amf') return [...codec, '-usage', 'transcoding', '-rc', 'cqp',
    '-qp_i', String(quality), '-qp_p', String(quality), '-qp_b', String(quality)];
  // On the tested AMF driver, zero behaves like an automatic setting. Use one for maximum quality.
  const qp = String(Math.max(1, quality));
  return [...codec, '-usage', 'transcoding', '-quality', 'quality', '-rc', 'cqp', '-qp_i', qp, '-qp_p', qp];
}

function captureCommands(demo, raw, rawVideo, sequence, settings) {
  const { fps, quality, encoder = 'libx264', audio } = settings;
  const rate = Math.max(sequence.frameSampling || 0, fps);
  const videoArgs = videoEncoderArgs(encoder, quality);
  if (settings.embedOverlay) videoArgs.push('-/filter:v', '{QUOTE}{AFX_STREAM_PATH}/embedded.filter{QUOTE}');
  const videoOptions = [...videoArgs, ...ffmpegOptions(settings.ffmpegArgs)].join(' ');
  // Keep absolute paths out of the size-limited CS2 encoder command.
  const options = `{QUOTE}{FFMPEG_PATH}{QUOTE} -hide_banner -report -n -f rawvideo -pixel_format {PIXEL_FORMAT} -framerate {FRAMERATE} -video_size {WIDTH}x{HEIGHT} -i pipe:0 ${videoOptions} -pix_fmt yuv420p {QUOTE}{AFX_OUTPUT_FILE}{QUOTE}`;
  const preset = settings.output === 'frames' ? 'afxClassic' : 'cinematics';
  const commands = [
    // Use the normal stream capture path rather than the separate screen grabber.
    'mirv_streams record screen enabled 0',
    ...(preset === 'cinematics' ? [`mirv_streams settings add ffmpegEx cinematics "${options}"`,
      `mirv_streams settings edit cinematics path "${gamePath(rawVideo)}"`] : []),
    'mirv_streams add normal cinematics',
    'mirv_streams edit cinematics capture beforePresent',
    `mirv_streams edit cinematics settings ${preset}`,
    `mirv_streams record startMovieWav ${(sequence.recordAudio ?? audio) ? 1 : 0}`,
    `mirv_streams record fps ${rate}`,
    `mirv_streams record name "${gamePath(raw)}"`,
  ];
  if (rate > fps) commands.push('mirv_streams settings add sampler cinemasampling',
    `mirv_streams settings edit cinemasampling settings ${preset}`,
    `mirv_streams settings edit cinemasampling fps ${fps}`,
    'mirv_streams edit cinematics settings cinemasampling');
  if (sequence.recordDepth) {
    commands.push('mirv_streams add depth cinematicsdepth',
      'mirv_streams edit cinematicsdepth capture beforeUi',
      'mirv_streams edit cinematicsdepth depthMode linear',
      'mirv_streams edit cinematicsdepth depthVal 0',
      'mirv_streams edit cinematicsdepth depthValMax 0',
      'mirv_streams edit cinematicsdepth depthChannels gray',
      'mirv_streams edit cinematicsdepth captureType depthF',
      'mirv_streams edit cinematicsdepth settings afxClassic');
    if (rate > fps) commands.push('mirv_streams settings add sampler cinematicsdepthsampling',
      'mirv_streams settings edit cinematicsdepthsampling settings afxClassic',
      `mirv_streams settings edit cinematicsdepthsampling fps ${fps}`,
      'mirv_streams edit cinematicsdepth settings cinematicsdepthsampling');
  }
  if (demo) commands.push(hidePlaybackHud[0], hidePlaybackHud[1], `playdemo "${gamePath(demo)}"`);
  return commands;
}

function captureSessions(attempts, warmup, finalRoundTick = Infinity) {
  const sessions = [];
  let first = 0;
  let initialFeedTick;
  let feedTick;
  let previousFilter;
  for (const [index, { sequence }] of attempts.entries()) {
    const filter = sequence.permanentDeathNotices
      ? killfeedCommands(sequence.killfeedPlayerIds, sequence.hideAssists).join('\n') : undefined;
    const previous = attempts[index - 1]?.sequence;
    const carryFeed = filter !== undefined && filter === previousFilter && previous.round === sequence.round;
    // Rewinding CS2 doesn't clear the match lineup or restore removed sound events.
    if (previous && (weatherKey(previous) !== weatherKey(sequence) ||
        previous.endTick >= finalRoundTick || (previous.muteGameCallouts && !sequence.muteGameCallouts))) {
      sessions.push({ first, end: index, initialFeedTick });
      first = index;
      initialFeedTick = carryFeed ? feedTick : undefined;
    }
    const warmupTick = Math.max(1, sequence.startTick - warmup);
    feedTick = filter === undefined ? undefined : carryFeed ? Math.min(feedTick, warmupTick) : warmupTick;
    previousFilter = filter;
  }
  if (attempts.length) sessions.push({ first, end: attempts.length, initialFeedTick });
  return sessions;
}

async function* renderClips(demo, attempts, settings, folder, signal, progress) {
  if (!attempts.length) return;
  const frames = settings.output === 'frames';
  const launcher = captureLauncher(attempts.some(({ sequence }) => sequence.hudMode === 'native'), settings.confirmedHudBuild);
  for (const file of [cs2, launcher, source2Hook(launcher), ...(frames ? [] : [ffmpeg, ffprobe])]) {
    if (!(await fs.stat(file).catch(() => null))?.isFile()) throw new Error(`Missing capture tool: ${file}`);
  }
  const nvidia = settings.encoder?.endsWith('_nvenc');
  if (!frames && (nvidia || settings.encoder === 'av1_amf')) {
    const name = (nvidia ? 'NVIDIA ' : 'AMD ') + (videoCodecs.get(settings.encoder) === 'av1' ? 'AV1' : 'H.264');
    progress(0, `Checking ${name} encoder`);
    try {
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
        `testsrc2=size=${settings.width}x${settings.height}:rate=${settings.fps}`, '-frames:v', '1',
        ...videoEncoderArgs(settings.encoder, settings.quality), '-pix_fmt', 'yuv420p', '-f', 'null', '-'],
        { signal, timeout: 15000 });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`${name} could not initialize. Check GPU support, drivers and FFmpeg, or select H.264 · CPU. ${error.message}`);
    }
  }
  if (!frames) await configureHlaeFfmpeg(launcher);
  const permanent = attempts.some(({ sequence }) => sequence.permanentDeathNotices);
  const particles = attempts.some(({ sequence }) => weatherEffect(sequence) !== 'off');
  const events = permanent || particles || attempts.length > 1 ? parseEvents(demo, ['round_start', 'round_end'], [], []) : [];
  const starts = events.filter(event => event.event_name === 'round_start').map(event => event.tick);
  const finalRoundTick = events.findLast(event => event.event_name === 'round_end' && event.winner)?.tick;
  if (permanent) {
    // Manual and retimed clips may have no round label or a stale one.
    attempts = attempts.map(attempt => {
      const { sequence } = attempt;
      const round = starts.findLast(tick => tick <= sequence.startTick) ?? sequence.round;
      const resets = starts.filter(tick => tick > sequence.startTick && tick < sequence.endTick);
      return { ...attempt, sequence: { ...sequence, round, resets } };
    });
  }
  const sessions = captureSessions(attempts, settings.warmup ?? 192, finalRoundTick);
  for (const { first, end, initialFeedTick } of sessions) {
    const sessionFolder = sessions.length === 1 ? folder : path.join(folder, `session-${first + 1}`);
    const options = attempts[first].sequence;
    if (weatherKey(options) !== 'default') progress(first, 'Preparing weather effects');
    const clips = attempts.slice(first, end);
    const ticks = clips.flatMap(({ sequence }) => {
      const start = Math.max(1, sequence.startTick - (settings.warmup ?? 192));
      return [start, ...starts.filter(tick => tick > start && tick < sequence.endTick)]
        .map(tick => Math.min(sequence.endTick - 1, tick + 4));
    });
    const weather = await prepareWeather(demo, cs2, folder, options, signal, run, ticks);
    try {
      for await (const result of renderClipSession(weather.demo, clips, settings, sessionFolder, signal,
        (index, message) => progress(first + index, message), launcher, initialFeedTick)) {
        yield { ...result, index: first + result.index };
      }
    } finally { await weather.cleanup?.(); }
  }
}

async function* renderClipSession(demo, attempts, settings, folder, signal, progress, launcher, initialFeedTick) {
  const frames = settings.output === 'frames';
  const script = path.join(folder, 'capture.js');
  const profile = path.join(folder, 'cs2-profile');
  await prepareCs2Profile(profile, settings.graphicsVideo);
  const captures = [];
  const warmup = settings.warmup ?? 192;
  let totalDuration = 0;
  let bytesNeeded = 0;
  let feedStart = initialFeedTick;
  let previousEnd;
  for (const attempt of attempts) {
    signal.throwIfAborted();
    const { sequence } = attempt;
    if (sequence.cameraPath && !(await fs.stat(sequence.cameraPath).catch(() => null))?.isFile()) {
      throw new Error(`Camera path file not found: ${sequence.cameraPath}`);
    }
    await fs.mkdir(attempt.folder, { recursive: true });
    const raw = path.join(attempt.folder, 'take');
    const rawVideo = path.join(attempt.folder, 'capture.mp4');
    const duration = (sequence.endTick - sequence.startTick) / 64;
    totalDuration += duration;
    if (sequence.permanentDeathNotices) {
      if (captures.length && captures.at(-1).sequence.round !== sequence.round) feedStart = undefined;
      const warmupTick = Math.max(1, sequence.startTick - warmup);
      if (feedStart !== undefined) {
        const resumeTick = previousEnd < sequence.startTick ? previousEnd : feedStart;
        totalDuration += Math.max(0, warmupTick - resumeTick) / 64;
      }
      feedStart = Math.min(feedStart ?? warmupTick, warmupTick);
    } else feedStart = undefined;
    previousEnd = sequence.endTick;
    bytesNeeded += Math.ceil(duration * settings.fps) * (settings.width * settings.height * 4 + 1024) *
      (Number(frames) + Number(Boolean(sequence.recordDepth)));
    captures.push({ ...attempt, raw, rawVideo, duration });
  }
  if (bytesNeeded) {
    const disk = await fs.statfs(folder);
    if (disk.bavail * disk.bsize < bytesNeeded) throw new Error('Insufficient disk space for the requested image layers.');
  }
  const capture = { warmup, hidePlaybackHud, initialFeedTick,
    commands: [hidePlaybackHud[0], hidePlaybackHud[1],
      ...(settings.trueView === undefined ? [] : [`cl_demo_predict ${settings.trueView}`]), `playdemo "${gamePath(demo)}"`],
    clips: captures.map(({ sequence, raw, rawVideo }) => {
      const appearance = appearanceCommands(sequence);
      const cameraCommands = [...hudCommands(sequence), ...depthOfFieldCommands(sequence.depthOfField, sequence.nearDof), ...appearance.commands];
      if (sequence.fov !== undefined) cameraCommands.push(`mirv_fov ${sequence.fov}`);
      if (sequence.hideFlash !== undefined) cameraCommands.push(`mirv_noflash ${Number(sequence.hideFlash)}`);
      if (sequence.cameraPath) cameraCommands.push(`mirv_campath load "${gamePath(sequence.cameraPath)}"`, 'mirv_campath enabled 1');
      const reset = [...appearance.reset];
      if (hideWinPanel(sequence)) reset.push(`${winPanel} opacity=1`);
      if (sequence.hudMode === 'notices') reset.push(`${alertsPanel} opacity=1`);
      if (sequence.hideMatchEnd) reset.push('mirv_endofmatch 1');
      if (sequence.hudMode === 'native') {
        reset.push('mirv_pov_mod 0');
        if (sequence.hideRadar) reset.push(`${radarPanel} opacity=1`);
      }
      if (sequence.fov !== undefined) reset.push('mirv_fov default');
      if (sequence.hideFlash !== undefined) reset.push('mirv_noflash 0');
      if (sequence.cameraPath) reset.push('mirv_campath enabled 0');
      const commands = captureCommands(null, raw, rawVideo, sequence, settings);
      const cleanup = [];
      for (const command of commands) {
        const stream = /^mirv_streams add (?:normal|depth) (\w+)$/.exec(command);
        if (stream) cleanup.push(`mirv_streams remove ${stream[1]}`);
      }
      for (const command of [...commands].reverse()) {
        const setting = /^mirv_streams settings add (?:ffmpegEx|sampler) (\w+)/.exec(command);
        if (setting) cleanup.push(`mirv_streams settings remove ${setting[1]}`);
      }
      return { startTick: sequence.startTick, endTick: sequence.endTick, steamId: sequence.povSteamId,
        round: sequence.round, resets: sequence.resets,
        killfeedStyle: sequence.killfeedStyle,
        nativeHud: sequence.hudMode === 'native',
        permanentDeathNotices: sequence.permanentDeathNotices,
        deathNoticeLifetime: deathNoticeLifetime(sequence), radarCommands: radarCommands(sequence),
        killfeedCommands: killfeedCommands(sequence.killfeedPlayerIds, sequence.hideAssists),
        spectatorEffects: { xray: sequence.xray, utilityXray: sequence.utilityXray, utilityTrails: sequence.utilityTrails },
        commands, cameraCommands, reset, cleanup };
    }) };
  await writeReplayScript(script, `const capture = ${JSON.stringify(capture)};\n`, 'capture-script.js');
  const report = path.join(folder, captures.length === 1 ? 'ffmpeg-capture.log' : 'ffmpeg-%t.log');
  let announced = -1;
  progress(0, 'Launching CS2 and loading replay');
  await waitForCapture(launcher, launchReplay(launcher, profile, script, settings),
    totalDuration + captures.length * 2, signal, report, () => {
    const index = captures.findLastIndex(clip => existsSync(clip.raw));
    if (index > announced) {
      announced = index;
      progress(index, frames ? 'Capturing image sequence in CS2' : 'Recording in CS2');
    }
  });
  for (const [index, clip] of captures.entries()) {
    const result = await finalizeCapturedClip(clip, settings, signal, message => progress(index, message), folder);
    yield { index, ...result };
  }
}

async function finalizeCapturedClip({ sequence, folder, raw, rawVideo, duration }, settings, signal, progress, reportsFolder) {
  const frames = settings.output === 'frames';
  const audioEnabled = sequence.recordAudio ?? settings.audio;
  const files = frames || audioEnabled || sequence.recordDepth ? await fs.readdir(raw, { recursive: true }).catch(() => []) : [];
  const depthFrames = sequence.recordDepth ? files.filter(name => /\.exr$/i.test(name) &&
    name.split(path.sep).includes('cinematicsdepth')) : [];
  if (sequence.recordDepth && (!depthFrames.length ||
      Math.abs(depthFrames.length / settings.fps - duration) > Math.max(0.15, 3 / settings.fps))) {
    throw new Error(`HLAE wrote ${depthFrames.length} depth frames. Expected about ${Math.round(duration * settings.fps)}. Attempt folder: ${folder}`);
  }
  const depth = depthFrames.length ? path.join(raw, path.dirname(depthFrames[0])) : undefined;
  if (frames) {
    const count = files.filter(name => /\.(?:tga|bmp)$/i.test(name)).length;
    if (!count || Math.abs(count / settings.fps - duration) > Math.max(0.15, 3 / settings.fps)) {
      throw new Error(`HLAE captured ${count} image frames. Expected about ${Math.round(duration * settings.fps)}. Attempt folder: ${folder}`);
    }
    if (audioEnabled && !files.some(name => path.basename(name).toLowerCase() === 'audio.wav')) {
      throw new Error(`HLAE did not record audio. Image frames are in ${raw}`);
    }
    return { file: raw, depth };
  }
  const video = await waitForVideo(rawVideo, signal);
  if (!video) {
    const names = await fs.readdir(reportsFolder);
    let log = '';
    for (const name of names.filter(name => /^ffmpeg-.*\.log$/i.test(name)).reverse()) {
      const text = await fs.readFile(path.join(reportsFolder, name), 'utf8').catch(() => '');
      if (text.replace(/\\+/g, '/').includes(gamePath(rawVideo))) { log = text; break; }
    }
    const details = log.trim().split(/\r?\n/).filter(line => /error|failed|invalid|no device/i.test(line)).slice(-3).join(' ');
    const diagnosis = existsSync(rawVideo) || log ? 'FFmpeg started but did not create a readable video.' :
      existsSync(raw) ? 'HLAE started recording but its video encoder did not start.' :
        'CS2 exited before HLAE started recording.';
    throw new Error([diagnosis, details, `Attempt folder: ${folder}`].filter(Boolean).join(' '));
  }
  if (Math.abs(Number(video.duration) - duration) > Math.max(0.15, 3 / settings.fps)) {
    throw new Error(`Captured ${video.duration} seconds, expected ${duration.toFixed(3)}. Raw capture was kept.`);
  }
  let audioFile;
  if (audioEnabled) {
    const audio = files.find(name => path.basename(name).toLowerCase() === 'audio.wav');
    if (!audio) throw new Error('The capture did not produce game audio. Raw video was kept.');
    audioFile = path.join(raw, audio);
  }
  const target = path.join(folder, `tick-${sequence.startTick}-to-${sequence.endTick}.mp4`);
  progress('Finalizing MP4 and game audio');
  const file = await finalizeClip(rawVideo, audioFile, target, { ...settings, audio: audioEnabled }, signal);
  const intermediates = [rawVideo];
  if (!depth) intermediates.push(raw);
  else if (audioFile) intermediates.push(audioFile);
  return { file, depth, intermediates };
}

async function finalizeClip(rawVideo, audioFile, target, settings, signal) {
  const temp = target.replace(/\.mp4$/i, '.partial.mp4');
  const input = ['-i', rawVideo];
  const output = ['-map', '0:v:0', '-c:v', 'copy'];
  if (settings.force16x9) output.push('-aspect', '16:9');
  if (audioFile) {
    input.push('-i', audioFile);
    output.push('-map', '1:a:0', '-c:a', settings.audioCodec || 'aac', '-b:a', `${settings.audioBitrate ?? 256}k`,
      ...(settings.padAudio ? ['-af', 'apad'] : []), '-shortest');
  }
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', ...input, ...output,
    '-movflags', '+faststart', temp], { signal, timeout: 120000 });
  const final = await probe(temp, signal);
  const stream = final.streams.find(item => item.codec_type === 'video');
  if (!stream || stream.codec_name !== videoCodecs.get(settings.encoder ?? 'libx264') ||
      stream.width !== settings.width || stream.height !== settings.height ||
      (settings.force16x9 && stream.display_aspect_ratio !== '16:9') ||
      stream.avg_frame_rate !== `${settings.fps}/1` ||
      (settings.audio && !final.streams.some(item => item.codec_type === 'audio'))) {
    throw new Error('Encoded file does not match the requested capture settings. Raw capture was kept.');
  }
  await fs.rename(temp, target);
  return target;
}

// CS2 weapons.vdata m_flMaxSpeed by item definition. The demo's max_speed is the player cap.
const weaponSpeeds = {
  1: 230, 2: 240, 3: 240, 4: 240, 7: 215, 8: 220, 9: 200, 10: 220, 11: 215, 13: 215,
  14: 195, 16: 225, 17: 240, 19: 230, 23: 235, 24: 230, 25: 215, 26: 240, 27: 225,
  28: 150, 29: 210, 30: 240, 31: 230, 32: 240, 33: 220, 34: 240, 35: 220, 36: 240,
  38: 215, 39: 210, 40: 230,
  60: 225, 61: 240, 63: 240, 64: 180,
};
const alternateSpeeds = { 8: 150, 9: 100, 11: 120, 23: 220, 38: 120, 39: 150, 64: 220 };

function movementLimit(sample) {
  const id = sample?.m_iItemDefinitionIndex;
  const alternate = Number(sample?.weapon_mode) === 1;
  const speed = alternate ? alternateSpeeds[id] ?? weaponSpeeds[id] : weaponSpeeds[id];
  if (speed !== undefined) return speed * 34 / 100;
}

function velocitySamples(values, start, end, fires, povSteamId) {
  const shots = new Map();
  let last = -Infinity;
  for (const event of fires) {
    if (event.user_steamid !== povSteamId || /knife|bayonet|grenade|flashbang|smoke|molotov|decoy|c4|healthshot|melee/i.test(event.weapon)) continue;
    if (event.tick - last > 16 && values.has(event.tick)) {
      // A scoped AWP switches back to primary mode on the firing tick.
      const before = values.get(event.tick - 1);
      const firing = values.get(event.tick);
      const sameWeapon = before && before.m_iItemDefinitionIndex === firing.m_iItemDefinitionIndex;
      shots.set(event.tick, movementLimit(sameWeapon ? before : firing));
    }
    last = event.tick;
  }
  const trail = [];
  let speed = 0;
  for (let tick = start - 96; tick < end; tick += 2) {
    const a = values.get(tick - 2);
    const b = values.get(tick);
    // Position deltas give horizontal speed. Ignore jumps across spawns.
    const delta = a && b ? Math.hypot(b.X - a.X, b.Y - a.Y) * 32 : 0;
    if (delta <= 400) speed = Math.round(delta);
    const shotLimit = shots.get(tick) ?? shots.get(tick - 1);
    trail.push({ speed, shot: shotLimit !== undefined, limit: shotLimit ?? movementLimit(b) });
  }
  return trail;
}

async function renderOverlay(demo, sequence, settings, folder, signal) {
  const length = sequence.endTick - sequence.startTick;
  if (length > 230400) throw new Error('Input overlays are limited to one hour per sequence.');
  const keys = inputOverlay.visibleKeys(settings);
  const style = inputOverlay.styleFor(settings.overlayStyle);
  const from = Math.max(0, sequence.startTick - (style.velocityGraph ? 98 : 0));
  const ticks = Array.from({ length: sequence.endTick - from }, (_, index) => from + index);
  const fields = keys.flatMap(({ field }) => field === 'MOUSE' ? ['FIRE', 'RIGHTCLICK'] : [field]);
  if (style.velocityGraph) fields.push('X', 'Y', 'm_iItemDefinitionIndex', 'weapon_mode');
  const samples = parseTicks(demo, fields, ticks, [sequence.povSteamId]);
  if (!samples.some(sample => sample.tick >= sequence.startTick && fields.some(field => typeof sample[field] === 'boolean'))) {
    throw new Error('No input samples for the selected POV and tick range.');
  }
  const values = new Map(samples.map(sample => [sample.tick, sample]));
  const { fps } = settings;
  const frameCount = Math.floor(length * fps / 64);
  if (frameCount < 1) throw new Error('Sequence is too short for this frame rate.');
  const geometry = inputOverlay.exportGeometry(keys, settings.width, settings.height, style);
  const { width, height, left, top, keyWidth, gap, outline, padding, contentWidth, graphTop } = geometry;
  const radius = Math.floor(keyWidth * inputOverlay.cornerRadius[style.shape]);
  const half = Math.round(radius * 0.45);
  const shape = `m ${radius} 0 l ${keyWidth - radius} 0 b ${keyWidth - half} 0 ${keyWidth} ${half} ${keyWidth} ${radius} ` +
    `l ${keyWidth} ${keyWidth - radius} b ${keyWidth} ${keyWidth - half} ${keyWidth - half} ${keyWidth} ${keyWidth - radius} ${keyWidth} ` +
    `l ${radius} ${keyWidth} b ${half} ${keyWidth} 0 ${keyWidth - half} 0 ${keyWidth - radius} ` +
    `l 0 ${radius} b 0 ${half} ${half} 0 ${radius} 0`;
  const assColor = hex => '&H' + hex.slice(1).match(/../g).reverse().join('') + '&';
  const lines = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${width}`, `PlayResY: ${height}`, 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    `Style: Key,${style.font},20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`,
    '', '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
  ];
  const time = tick => {
    const value = Math.round(tick * 100 / 64);
    const pad = number => String(number).padStart(2, '0');
    return `${Math.floor(value / 360000)}:${pad(Math.floor(value / 6000) % 60)}:${pad(Math.floor(value / 100) % 60)}.${pad(value % 100)}`;
  };
  const draw = (timing, x, y, parts) => {
    for (const { path, fill, border } of parts) {
      const paint = fill === 'transparent' ? '\\1a&HFF&' : `\\1c${assColor(fill)}`;
      const stroke = border ? `\\bord${outline}\\3c${assColor(border)}` : '';
      const vector = path.replace(/M|L|C|[-\d.]+/g, token => {
        if (token === 'M') return 'm';
        if (token === 'L') return 'l';
        if (token === 'C') return 'b';
        return Math.round(Number(token) * keyWidth * 8 / 100);
      });
      lines.push(`Dialogue: 1,${timing}{\\an7\\pos(${x},${y})${paint}${stroke}\\p4}${vector}`);
    }
  };
  for (const { field, label, column, row, option } of keys) {
    const isPressed = tick => {
      const sample = values.get(tick);
      if (field === 'MOUSE') return (sample?.FIRE ? 1 : 0) | (sample?.RIGHTCLICK ? 2 : 0);
      const value = sample?.[field];
      return field === 'usercmd_buttonstate_1' ? (Number(value) & 0x10000) !== 0 : value === true;
    };
    const dynamic = settings.overlayExtra !== 'always' && option;
    let start = 0;
    let pressed = isPressed(sequence.startTick);
    const x = padding + (column - left) * (keyWidth + gap);
    const y = padding + (row - top) * (keyWidth + gap);
    const size = Math.round(keyWidth * (option ? 0.29 : 0.44));
    for (let index = 1; index <= length; index++) {
      const value = isPressed(sequence.startTick + index);
      if (value === pressed && index < length) continue;
      if ((!dynamic || pressed) && time(start) !== time(index)) {
        const timing = `${time(start)},${time(index)},Key,,0,0,0,,`;
        const { fill, border, text } = inputOverlay.appearance(style, pressed);
        if (field === 'MOUSE') {
          draw(timing, x, y + Math.round(keyWidth * 0.2 + gap / 2), inputOverlay.mouseParts(pressed & 1, pressed & 2, style));
        } else if (fill !== 'transparent' || outline) {
          const paint = fill === 'transparent' ? '\\1a&HFF&' : `\\1c${assColor(fill)}`;
          lines.push(`Dialogue: 0,${timing}{\\an7\\pos(${x},${y})\\bord${outline}${paint}\\3c${assColor(border)}\\p1}${shape}`);
        }
        if (option && style.keyIcons) draw(timing, x, y, [{ path: inputOverlay.symbols[option], fill: text }]);
        else if (field !== 'MOUSE') lines.push(`Dialogue: 1,${timing}{\\an5\\pos(${x + keyWidth / 2},${y + keyWidth / 2})\\fs${size}\\1c${assColor(text)}}${label}`);
      }
      start = index;
      pressed = value;
    }
  }
  await fs.mkdir(folder, { recursive: true });
  const placement = settings.embedOverlay && !settings.overlayOnly && inputOverlay.placement(settings, geometry);
  const separate = !placement || settings.overlay;
  if (placement) {
    const file = gamePath(path.join(folder, 'embedded.ass'));
    const escaped = file.replaceAll(':', '\\:').replaceAll("'", "'\\\\\\''");
    await fs.writeFile(path.join(folder, 'embedded.filter'), "ass=filename='" + escaped + "'");
  }
  // libass scales vector drawings with PlayResX, but sizes text from PlayResY alone.
  const textScale = placement && 100 * settings.width * placement.height / (settings.height * placement.width);
  async function flush(flag) {
    signal?.throwIfAborted();
    const script = lines.join('\n') + '\n';
    lines.length = 0;
    if (separate) await fs.writeFile(path.join(folder, 'overlay.ass'), script, { flag });
    if (placement) {
      const positioned = script.replace(/PlayResX: \d+/, 'PlayResX: ' + placement.width)
        .replace(/PlayResY: \d+/, 'PlayResY: ' + placement.height)
        .replace(/\\fs\d+/g, '$&\\fscx' + textScale.toFixed(3))
        .replace(/\\pos\(([\d.]+),([\d.]+)\)/g, (_, x, y) => '\\pos(' + (+x + placement.x) + ',' + (+y + placement.y) + ')');
      await fs.writeFile(path.join(folder, 'embedded.ass'), positioned, { flag });
    }
  }
  await flush('w');
  if (style.velocityGraph) {
    const history = velocitySamples(values, sequence.startTick, sequence.endTick,
      parseEvent(demo, 'weapon_fire'), sequence.povSteamId);
    const graphWidth = Math.round(100 * contentWidth / keyWidth);
    for (let tick = 0; tick < length; tick += 2) {
      const timing = `${time(tick)},${time(Math.min(tick + 2, length))},Key,,0,0,0,,`;
      const trail = history.slice(tick / 2, tick / 2 + 49);
      draw(timing, padding, graphTop, inputOverlay.velocityParts(graphWidth, trail, style));
      const speed = trail.at(-1).speed;
      const x = Math.round(padding + contentWidth - keyWidth * 0.55);
      for (const [label, offset, size] of [[speed, 0.39, 0.52], ['u/s', 0.74, 0.29]]) {
        const y = Math.round(graphTop + offset * keyWidth);
        lines.push(`Dialogue: 2,${timing}{\\an5\\pos(${x},${y})\\fs${Math.round(size * keyWidth)}\\1c${assColor(style.idleTextColor)}}${label}`);
      }
      // Long recordings can produce hundreds of megabytes of vector drawings.
      if (lines.length >= 2048 || tick + 2 >= length) await flush('a');
    }
  }
  const target = path.join(folder, `input-overlay-tick-${sequence.startTick}-to-${sequence.endTick}.mp4`);
  if (!separate) return;
  const temp = path.join(folder, 'input-overlay.partial.mp4');
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i',
    `color=c=0x00ff00:s=${width}x${height}:r=${fps}`, '-vf', 'ass=overlay.ass', '-frames:v', String(frameCount),
    '-c:v', 'libx264', '-preset', 'fast', '-crf', String(style.quality ?? (settings.quality > 51 ? 18 : settings.quality)), '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', temp], { signal, cwd: folder, timeout: 120000 + length * 30 });
  await fs.rename(temp, target);
  return target;
}

async function concatenateClips(files, folder, name, signal) {
  const list = path.join(folder, name + '.ffconcat');
  const target = path.join(folder, name + '.mp4');
  const manifest = ['ffconcat version 1.0', ...files.map(file =>
    `file '${path.relative(folder, file).replaceAll('\\', '/').replaceAll("'", "'\\''")}'`)];
  await fs.writeFile(list, manifest.join('\n') + '\n', { flag: 'wx' });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-f', 'concat',
    '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', target], { signal, timeout: 120000 });
  if (!(await probe(target, signal)).streams.some(stream => stream.codec_type === 'video')) throw new Error('Joined output has no video.');
  return target;
}

module.exports = { renderClips, finalizeClip, renderOverlay, velocitySamples, probe, captureCommands, captureSessions, configureHlaeFfmpeg, configureGraphicsSession, cinematicSession, cinematicScene, finalizeCinematicTake, concatenateClips, hudCommands, radarCommands, killfeedCommands, deathNoticeLifetime, depthOfFieldCommands, depthOfFieldPresets, nativeHudStatus, checkNativeHud, videoCodecs };
