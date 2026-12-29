const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const os = require('node:os');
const { captureCommands, captureSessions, hudCommands, radarCommands, killfeedCommands, deathNoticeLifetime, depthOfFieldCommands, velocitySamples } = require('../src/render');
const path = require('node:path');
const { attachUtilityTargets, planClips } = require('../src/demo');
const clipEvents = require('../public/clip-events');
const { ffmpegOptions, cs2LaunchOptions, appearanceCommands, validAppearance } = require('../src/capture-options');
const { installSkybox, listSkyboxes } = require('../src/skyboxes');
const inputOverlay = require('../public/input-overlay');
const { sizeRenderJobs } = require('../src/render-size');
const { validGraphicsVideo, readGraphicsConfigs, saveGraphicsConfig, deleteGraphicsConfig } = require('../src/graphics-config');
const replayScript = name => ['spectator-effects.js', name].map(file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8')).join('\n');

test('Native HUD confirmation applies only to the current unverified build', () => {
  const { checkNativeHud } = require('../src/render');
  const newer = { available: true, build: '123', warning: 'Untested build' };
  assert.equal(checkNativeHud(undefined, { available: true }), undefined);
  assert.throws(() => checkNativeHud(undefined, newer), /Untested build/);
  assert.throws(() => checkNativeHud('122', newer), /Untested build/);
  assert.equal(checkNativeHud('123', newer), '123');
  assert.throws(() => checkNativeHud('123', { available: false, reason: 'Wrong DLL' }), /Wrong DLL/);
});

test('capture graphics configs save independently and reject invalid replacements', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-graphics-'));
  const file = path.join(folder, 'graphics-configs.data');
  t.after(() => { fs.rmSync(file, { force: true }); fs.rmdirSync(folder); });
  const editing = '"video.cfg"\r\n{ "Version" "16" "setting.r_texturefilteringquality" "5" }\r\n';
  const low = '"video.cfg" { "setting.videocfg_hdr_detail" "-1" "setting.msaa_samples" "0" }';
  assert.equal(readGraphicsConfigs(file).size, 0);
  assert.ok(validGraphicsVideo('\uFEFF' + editing));
  saveGraphicsConfig(file, 'Editing', editing);
  saveGraphicsConfig(file, 'Low quality', low);
  assert.throws(() => saveGraphicsConfig(file, 'Editing', editing + 'exec autoexec.cfg'), /Invalid capture graphics config/);
  assert.deepEqual([...readGraphicsConfigs(file)], [['Editing', editing], ['Low quality', low]]);
  deleteGraphicsConfig(file, 'Editing');
  assert.throws(() => deleteGraphicsConfig(file, 'Editing'), /not found/);
  assert.deepEqual([...readGraphicsConfigs(file)], [['Low quality', low]]);
});

test('saved render sizes count nested files once and skip jobs without exports', t => {
  const renderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-size-'));
  t.after(() => fs.rmSync(renderDir, { recursive: true, force: true }));
  const video = path.join(renderDir, 'complete', 'clip.mp4');
  const frames = path.join(renderDir, 'complete', 'frames');
  const depth = path.join(frames, 'depth');
  fs.mkdirSync(depth, { recursive: true });
  fs.writeFileSync(video, Buffer.alloc(400));
  fs.writeFileSync(path.join(frames, '1.tga'), Buffer.alloc(111));
  fs.writeFileSync(path.join(depth, '1.exr'), Buffer.alloc(222));
  const [complete, queued] = sizeRenderJobs([
    { id: 'complete', status: 'Completed', outputs: [video, depth, frames] },
    { id: 'queued', status: 'Queued' }
  ], renderDir);
  assert.equal(complete.savedBytes, 733);
  assert.equal(queued.savedBytes, 0);
});

test('input overlay keeps mouse buttons beside W and puts extra keys in their own row', () => {
  const labels = row => inputOverlay.keys.filter(key => key.row === row)
    .sort((a, b) => a.column - b.column).map(key => key.label);
  assert.deepEqual(labels(0), ['M1', 'W', 'M2']);
  assert.deepEqual(labels(1), ['A', 'S', 'D']);
  assert.deepEqual(labels(2), ['SHIFT', 'CTRL', 'SPACE']);
  const { left, top, columns, rows } = inputOverlay.bounds(inputOverlay.visibleKeys({ overlayStyle: { mouseIcon: false } }));
  assert.equal(left * 2 + columns, inputOverlay.columns);
  assert.equal(top * 2 + rows, inputOverlay.rows);
});

test('input overlay validates custom positions and crops to all enabled keys', () => {
  const layout = { FORWARD: { column: 6, row: 3 },
    JUMP: { column: 7, row: 4 } };
  assert.ok(inputOverlay.validLayout(layout));
  assert.equal(inputOverlay.validLayout({ FORWARD: { column: 3, row: 2 } }), false);
  assert.equal(inputOverlay.validLayout({ JUMP: { column: 9 } }), false);
  assert.equal(inputOverlay.validLayout({ FIRE: { idleColor: '#334455' } }), false);
  const overlayStyle = { mouseIcon: false, velocityGraph: false };
  const keys = inputOverlay.visibleKeys({ overlayLayout: layout, overlayStyle });
  assert.equal(keys.find(key => key.label === 'W').column, 6);
  assert.equal(keys.find(key => key.label === 'M1').column, 3);
  const { width, height } = inputOverlay.exportGeometry(keys, 1280, 720, overlayStyle);
  assert.deepEqual([width, height], [158, 80]);
  const withSpace = inputOverlay.visibleKeys({ overlayLayout: layout, overlayKeys: ['space'], overlayStyle });
  const expanded = inputOverlay.exportGeometry(withSpace, 1280, 720, overlayStyle);
  assert.deepEqual([expanded.width, expanded.height], [196, 118]);
});

test('mouse combines independent buttons, avoids keys and reserves two rows', () => {
  const overlayStyle = inputOverlay.styleFor({ mouseIcon: true, keyIcons: true, velocityGraph: true, keyWidth: 100 });
  assert.ok(inputOverlay.validStyle(overlayStyle));
  assert.equal(inputOverlay.validStyle({ velocityGraph: 1 }), false);
  assert.equal(inputOverlay.validLayout({ MOUSE: { column: 1, row: 5 } }), false);
  const keys = inputOverlay.visibleKeys({ overlayStyle, overlayLayout: { MOUSE: { column: 4, row: 4 } }, overlayKeys: ['ctrl'] });
  assert.equal(keys.some(k => ['FIRE', 'RIGHTCLICK'].includes(k.field)), false);
  assert.notEqual(keys.find(k => k.field === 'MOUSE').column, 4);
  assert.equal(inputOverlay.bounds(keys).rows, 4);
  const dimensions = inputOverlay.exportGeometry(keys, 1920, 1080, overlayStyle);
  assert.equal(dimensions.height, 574);
  for (const [left, right] of [[true, false], [false, true], [true, true]]) {
    const [, primary, secondary] = inputOverlay.mouseParts(left, right, overlayStyle);
    assert.equal(primary.fill, left ? overlayStyle.pressedColor : overlayStyle.idleColor);
    assert.equal(secondary.fill, right ? overlayStyle.pressedColor : overlayStyle.idleColor);
  }
});

test('velocity uses horizontal displacement, discards teleports and marks POV burst starts', () => {
  const values = new Map([[98, { X: 0, Y: 0 }], [100, { X: 3, Y: 4 }], [102, { X: 900, Y: 4 }], [104, { X: 900, Y: 4 }]]);
  for (const sample of values.values()) sample.m_iItemDefinitionIndex = 7;
  const shots = [80, 100, 103].map(tick => ({ tick, user_steamid: '1', weapon: 'weapon_ak47' }));
  shots.splice(1, 0, { tick: 96, user_steamid: '2', weapon: 'weapon_ak47' }, { tick: 98, user_steamid: '1', weapon: 'weapon_knife' });
  const samples = velocitySamples(values, 100, 106, shots, '1');
  assert.equal(samples.length, 51);
  assert.deepEqual(samples.slice(-3), [{ speed: 160, shot: true, limit: 73.1 },
    { speed: 160, shot: false, limit: 73.1 }, { speed: 0, shot: false, limit: 73.1 }]);
});

test('switching to equipment hides the guide but keeps the Zeus shot and speed trace', () => {
  const ids = [31, 31, 42, 508, 43, 44, 45, 46, 47, 48, 49, 57, undefined, 7];
  const values = new Map(ids.map((id, i) => [100 + 2 * i, { X: i, Y: 0, m_iItemDefinitionIndex: id }]));
  const shots = [{ tick: 102, user_steamid: '1', weapon: 'weapon_taser' }];
  const trail = velocitySamples(values, 100, 128, shots, '1').slice(-ids.length);
  assert.deepEqual(trail[1], { speed: 32, limit: 78.2, shot: true });
  assert.ok(trail.slice(2, -1).every(sample => sample.limit === undefined && sample.speed === 32));
  const draw = samples => inputOverlay.velocityParts(400, samples, inputOverlay.styleFor({}));
  const hidden = draw(trail.slice(0, -1));
  assert.equal(hidden.length, 4);
  assert.equal(hidden[2].fill, '#56caff');
  assert.equal(draw(trail).length, 5);
});

test('velocity tracks weapon switches and uses the scoped limit on an AWP auto-unscope shot', () => {
  const sample = (id, mode = '0') => ({ m_iItemDefinitionIndex: id, weapon_mode: mode, X: 0, Y: 0 });
  const values = new Map([[100, sample(7)], [102, sample(60)], [104, sample(9)], [106, sample(9, '1')],
    [107, sample(9)], [108, sample(9)], [110, sample(9)], [112, sample(39, '1')], [114, sample(40, '1')]]);
  const shots = [{ tick: 107, user_steamid: '1', weapon: 'weapon_awp' }];
  const trail = velocitySamples(values, 100, 116, shots, '1').slice(-8);
  assert.deepEqual(trail.map(s => s.limit), [73.1, 76.5, 68, 34, 34, 68, 51, 78.2]);
  assert.ok(trail[4].shot);
});

test('dashed velocity guide and shot colours retain each sample’s weapon threshold', () => {
  const trail = [{ speed: 75, shot: true, limit: 76.5 }, { speed: 75, shot: true, limit: 73.1 }, { speed: 10, limit: 34 }];
  for (const [shape, radius] of [['square', 0], ['rounded', 18], ['circle', 50]]) {
    const style = inputOverlay.styleFor({ shape });
    const parts = inputOverlay.velocityParts(400, trail, style);
    assert.ok(parts[0].path.startsWith(`M ${radius} 0 L ${400-radius} 0 `));
    assert.ok(parts[1].path.split('M ').length > 3);
    assert.match(parts[1].path, /M \d+ 75 L .*M \d+ 64 L /);
    assert.deepEqual(parts.slice(-3).map(part => part.fill), ['#56caff', '#ff655c', '#ffffff']);
  }
});

test('embedded placement uses playback proportions and fits the entire overlay', () => {
  const settings = { width: 1440, height: 1080, overlayStyle: { embedX: 100, embedY: 50, embedScale: 100 } };
  const size = { width: 240, height: 140 };
  assert.deepEqual(inputOverlay.placement(settings, size), { width: 1440, height: 1080, x: 1200, y: 470 });
  settings.force16x9 = true;
  assert.deepEqual(inputOverlay.placement(settings, size), { width: 1920, height: 1080, x: 1680, y: 470 });
  settings.overlayStyle.embedScale = 200;
  assert.deepEqual(inputOverlay.placement(settings, size), { width: 960, height: 540, x: 720, y: 200 });
  assert.equal(inputOverlay.placement(settings, { ...size, width: 1920 }).x, 0);
  assert.ok(inputOverlay.validStyle(settings.overlayStyle));
  for (const bad of [{ embedX: -1 }, { embedY: 101 }, { embedScale: 0 }, { embedScale: 301 }]) {
    assert.equal(inputOverlay.validStyle(bad), false);
  }
});

test('overlay appearance and export resolution apply across all keys', () => {
  const overlayStyle = { idleColor: 'transparent', pressedColor: '#dd9900', idleBorderColor: '#aabbcc',
    idleTextColor: '#112233', pressedBorderColor: '#aabbcc', pressedTextColor: '#112233', font: 'Georgia',
    borderWidth: 8, keyWidth: 128, quality: 14, mouseIcon: false, velocityGraph: false };
  assert.ok(inputOverlay.validStyle(overlayStyle));
  assert.equal(inputOverlay.validStyle({ font: 'Georgia,other' }), false);
  assert.equal(inputOverlay.validStyle({ borderWidth: -1 }), false);
  assert.equal(inputOverlay.validStyle({ keyWidth: 513 }), false);
  const style = inputOverlay.styleFor(overlayStyle);
  assert.deepEqual(inputOverlay.appearance(style, false), { fill: 'transparent', border: '#aabbcc', text: '#112233' });
  assert.deepEqual(inputOverlay.appearance(style, true), { fill: '#dd9900', border: '#aabbcc', text: '#112233' });
  const keys = inputOverlay.visibleKeys({ overlayStyle });
  const { width, height } = inputOverlay.exportGeometry(keys, 1280, 720, style);
  assert.deepEqual([width, height], [444, 296]);
});

test('overlay defaults show square WASD keys, mouse and velocity with customizable colors', () => {
  const defaults = inputOverlay.styleFor();
  assert.deepEqual(inputOverlay.appearance(defaults, false), { fill: 'transparent', border: '#ffffff', text: '#ffffff' });
  assert.deepEqual(inputOverlay.appearance(defaults, true), { fill: '#ca0000', border: '#ffffff', text: '#ffffff' });
  assert.equal(defaults.shape, 'square');
  assert.equal(defaults.velocityGraph, true);
  assert.equal(defaults.keyIcons, false);
  assert.deepEqual(inputOverlay.visibleKeys({}).map(key => key.label), ['W', 'A', 'S', 'D', 'Mouse']);
  assert.ok(inputOverlay.validStyle({ shape: 'square' }) && inputOverlay.validStyle({ shape: 'circle' }));
  assert.equal(inputOverlay.validStyle({ shape: 'triangle' }), false);
  const overlayStyle = { idleBorderColor: '#aabbcc', idleTextColor: '#aa2233', pressedBorderColor: '#123456', pressedTextColor: '#ffffff' };
  assert.ok(inputOverlay.validStyle(overlayStyle));
  assert.equal(inputOverlay.validStyle({ idleBorderColor: 'auto' }), false);
  const style = inputOverlay.styleFor(overlayStyle);
  assert.deepEqual(inputOverlay.appearance(style, false), { fill: 'transparent', border: '#aabbcc', text: '#aa2233' });
  assert.deepEqual(inputOverlay.appearance(style, true), { fill: '#ca0000', border: '#123456', text: '#ffffff' });
});

test('accepts encoding and launch options without handing control of input or output paths to them', () => {
  assert.deepEqual(ffmpegOptions('-g 120 -bf 2 -profile:v high'), ['-g', '120', '-bf', '2', '-profile:v', 'high']);
  assert.deepEqual(cs2LaunchOptions('-nojoy -refresh 144'), ['-nojoy', '-refresh', '144']);
  assert.throws(() => ffmpegOptions('-vf movie=another-file.mp4'), /Unsupported FFmpeg/);
  assert.deepEqual(cs2LaunchOptions('-NOJOY +exec My-Radar.cfg -freq 144'), ['-nojoy', '+exec', 'My-Radar.cfg', '-freq', '144']);
  for (const invalid of ['+exec', '+exec ../a.cfg', '+exec C:\\a.cfg', '+exec a.cfg;quit', '+exec a.txt', '+exec a.cfg +quit']) {
    assert.throws(() => cs2LaunchOptions(invalid), /CS2|\+exec/);
  }
});

test('only a visible Native player HUD applies clip radar overrides', () => {
  const radar = { radarZoom: 0.3, radarSize: 1.3, radarCentered: false, radarRotate: true };
  assert.deepEqual(hudCommands({ ...radar, hudMode: 'native' }), [
    'cl_draw_only_deathnotices 0', 'cl_radar_scale_dynamic 0', 'cl_radar_scale 0.3',
    'cl_hud_radar_scale 1.3', 'cl_radar_always_centered 0', 'cl_radar_rotate 1',
  ]);
  for (const mode of [{ hudMode: 'demo' }, { hudMode: 'notices' }, { hudMode: 'native', hideRadar: true }]) {
    assert.deepEqual(hudCommands({ ...mode, ...radar }), hudCommands(mode));
  }
});

const noticeStyle = { t: '#eabe54', ct: '#6f9ce6', background: '#01020300', backgroundLocal: '#000000e7',
  border: '#ff000080', noBlur: true, noShadow: true };

test('kill feed appearance accepts only colours and switches, with a reset for every channel', () => {
  const settings = { killfeedStyle: noticeStyle };
  assert.ok(validAppearance(settings));
  assert.ok(validAppearance({ killfeedStyle: null }));
  for (const invalid of [[], false, {}, { ...noticeStyle, t: '#123456;quit' }, { ...noticeStyle, border: '#123456' },
    { ...noticeStyle, noBlur: 1 }, { ...noticeStyle, command: 'quit' }]) {
    assert.ok(!validAppearance({ killfeedStyle: invalid }));
  }
  const { commands, reset } = appearanceCommands(settings);
  assert.deepEqual(commands, ['mirv_deathmsg colors t 234 190 84 255', 'mirv_deathmsg colors ct 111 156 230 255',
    'mirv_deathmsg colors background 1 2 3 0', 'mirv_deathmsg colors backgroundLocal 0 0 0 231',
    'mirv_deathmsg colors border 255 0 0 128']);
  assert.deepEqual(reset, commands.map(command => command.split(' ').slice(0, 3).join(' ') + ' default'));
  assert.deepEqual(appearanceCommands({ killfeedStyle: null }).commands, []);
});

test('appearance settings produce scoped game commands', () => {
  const options = { skybox: 'materials/skybox/sky_de_mirage.vmat_c', skyColor: '#112233',
    ctSmokeColor: '#44ff66', tXrayColor: '#445566', nearDof: true };
  assert(validAppearance(options));
  assert(!validAppearance({ skybox: 'materials/skybox/../escape.vmat_c' }));
  const visual = appearanceCommands(options);
  assert(visual.commands.includes('mirv_sky color 17 34 51 255'));
  assert(visual.commands.includes('mirv_colors smokes ct 68 255 102'));
  assert(visual.commands.includes('mirv_colors glow t 68 85 102 255'));
  assert(visual.reset.includes('mirv_sky material default'));
  assert(depthOfFieldCommands('soft', true).includes('r_dof_override_near_crisp 42'));
});

test('skybox install lists the new pack and refuses replacement or traversal', t => {
  const game = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-skybox-'));
  t.after(() => fs.rmSync(game, { recursive: true, force: true }));
  fs.writeFileSync(path.join(game, 'pak01_dir.vpk'), 'fixture');
  const files = [{ name: 'test.vmat_c', data: Buffer.from('material fixture').toString('base64') }];
  installSkybox(game, { name: 'night', files });
  assert.equal(listSkyboxes(game)[0].material, 'materials/skybox/cinematics/night/test.vmat_c');
  assert.throws(() => installSkybox(game, { name: 'night', files }), /already exists/);
  assert.throws(() => installSkybox(game, { name: '..', files }), /Choose a named pack/);
});

test('Cinematic console controls seek, switch POV and report recording', () => {
  const commands = [], messages = [], handlers = {};
  const player = '76561199236203064';
  let action, tick = 16, paused = true;
  class AdvancedfxConCommand {
    constructor(callback) { action = name => callback({ argC: () => 2, argV: () => name }); }
    register(name) { assert.equal(name, 'cinematics_editor'); }
  }
  const mirv = {
    events: Object.fromEntries(['clientFrameStageNotify', 'recordStart', 'recordEnd'].map(key => [key,
      { on(_id, handler) { handlers[key] = handler; } }])),
    isPlayingDemo: () => true, isDemoPaused: () => paused, getDemoTick: () => tick,
    getEntityFromIndex: slot => slot === 2 ? { isPlayerController: () => true, getSteamId: () => player,
      getSanitizedPlayerName: () => 'Example Player' } : null,
    message: line => messages.push(line),
    exec(command) {
      commands.push(command);
      if (command === 'demo_pause') paused = true;
      if (command === 'demo_resume') paused = false;
    },
  };
  const cinematic = { tick, commands: [], audioCommands: [], look: [], hidePlaybackHud: ['demo_ui_mode 0'],
    scene: { options: { xray: false }, hud: ['cl_drawhud 0'], visuals: [] }, players: [player], moments: [300, 500] };
  vm.runInNewContext(replayScript('cinematic-script.js'),
    { AdvancedfxConCommand, mirv, cinematic });
  const frame = () => handlers.clientFrameStageNotify({ isBefore: false });
  frame();
  assert.ok(commands.includes('cl_drawhud 0'));
  action('player');
  assert.equal(commands.at(-1), 'spec_player "Example Player"');
  action('toggle');
  assert.equal(commands.at(-1), 'demo_resume');
  action('next');
  assert.deepEqual(commands.slice(-2), ['demo_gototick 236', 'demo_resume']);
  tick = 236;
  frame();
  frame();
  tick = 300;
  frame();
  assert.equal(commands.at(-1), 'demo_pause');
  action('record');
  assert.deepEqual(commands.slice(-2), ['demo_ui_mode 0', 'demo_resume']);
  tick = 304;
  frame();
  assert.equal(commands.at(-1), 'mirv_streams record start');
  handlers.recordStart();
  action('status');
  assert.match(messages.at(-1), /recording/);
  handlers.recordEnd();
  assert.equal(commands.at(-1), 'demo_ui_mode 0');
});

test('plans only real kills for the selected player and clamps the first tick', () => {
  const player = '76561199236203064';
  const other = '76561198343814128';
  const events = [
    { tick: 30, attacker_steamid: player, user_steamid: other, user_name: 'Target' },
    { tick: 40, attacker_steamid: other, user_steamid: player },
    { tick: 50, attacker_steamid: player, user_steamid: player }
  ];
  const demo = { deaths: events.map(event => ({ ...event, weapon: 'ak47', total_rounds_played: 0 })) };
  const options = { type: 'kills', players: [player], rounds: [1], weapons: ['ak47'], before: 64, after: 32, pov: 'player' };
  assert.deepEqual(planClips(demo, options), [{
    name: 'R1 · ak47', startTick: 0, endTick: 62,
    povSteamId: player, sourceTick: 30, eventType: 'Kill', round: 1
  }]);
  assert.throws(() => planClips(demo, { ...options, before: -1 }));
});

test('groups nearby kills within one round and keeps its full padded tick range', () => {
  const player = '76561199236203064';
  const events = [71378, 71709, 71840, 72038, 72039].map((tick, index) => ({
    tick, attacker_steamid: player, weapon: 'ak47', total_rounds_played: index < 4 ? 12 : 13,
  }));
  const sequences = planClips({ deaths: events }, { type: 'kills', players: [player], rounds: [13, 14], weapons: ['ak47'],
    before: 128, after: 128, pov: 'player' });
  assert.deepEqual(sequences.map(s => [s.startTick, s.endTick]), [[71250, 72166], [71911, 72167]]);
});

test('uses the configured FFmpeg path and keeps sampling distinct from output FPS', () => {
  const args = [path.resolve('demo.dem'), path.resolve('take'), path.resolve('capture.mp4'),
    { frameSampling: 900, recordAudio: false }];
  const settings = { fps: 60, quality: 18, encoder: 'libx264', audio: true };
  const video = captureCommands(...args, settings);
  assert.ok(!video.some(command => command.includes('embedded.filter')));
  assert(video.some(command => command.includes('{QUOTE}{FFMPEG_PATH}{QUOTE}')));
  assert(video.includes('mirv_streams record fps 900'));
  assert(video.includes('mirv_streams settings edit cinemasampling fps 60'));
  assert(video.includes('mirv_streams record startMovieWav 0'));
  const av1 = captureCommands(...args, { ...settings, encoder: 'av1_amf', quality: 14 });
  assert(av1.some(command => command.includes('-c:v av1_amf -usage transcoding -quality quality -rc cqp -qp_i 14 -qp_p 14')));
  const custom = captureCommands(...args, { ...settings, encoder: 'av1_amf', quality: 80 });
  assert(custom.some(command => command.includes('-qp_i 80 -qp_p 80')));
  const highest = captureCommands(...args, { ...settings, encoder: 'av1_amf', quality: 0 });
  assert(highest.some(command => command.includes('-rc cqp -qp_i 1 -qp_p 1 ')));
  const frames = captureCommands(...args, { ...settings, output: 'frames' });
  assert(frames.includes('mirv_streams settings edit cinemasampling settings afxClassic'));
  assert(!frames.some(command => command.includes('ffmpegEx')));
  const withDepth = captureCommands(...args.slice(0, 3), { ...args[3], recordDepth: true }, settings);
  assert(withDepth.includes('mirv_streams edit cinematicsdepth captureType depthF'));
  assert(withDepth.includes('mirv_streams settings edit cinematicsdepthsampling settings afxClassic'));
  assert(withDepth.includes('mirv_streams settings edit cinematicsdepthsampling fps 60'));
});

test('NVIDIA capture passes preset and custom quality directly to NVENC', () => {
  for (const [encoder, quality] of [['h264_nvenc', 14], ['av1_nvenc', 80]]) {
    const commands = captureCommands(null, path.resolve('take'), path.resolve('capture.mp4'), {},
      { fps: 60, encoder, quality, embedOverlay: true });
    const command = commands.find(item => item.includes('add ffmpegEx'));
    assert.ok(command.includes(`-c:v ${encoder} -preset p5 -rc constqp -qp ${quality} `));
    assert.ok(command.includes('embedded.filter'));
    assert.ok(!command.includes('-qp_i'));
  }
});

test('AV1 overlay capture keeps full render paths out of the CS2 encoder command', () => {
  const folder = path.resolve('renders', 'a'.repeat(36), 'sequence-1-' + 'b'.repeat(36));
  const output = path.join(folder, 'capture.mp4');
  const commands = captureCommands(null, path.join(folder, 'take'), output, { frameSampling: 900 },
    { fps: 60, quality: 14, encoder: 'av1_amf', embedOverlay: true });
  const encoder = commands.find(command => command.includes('add ffmpegEx'));
  assert.ok(encoder.includes('{AFX_STREAM_PATH}/embedded.filter'));
  assert.ok(encoder.includes('{AFX_OUTPUT_FILE}'));
  assert.ok(Buffer.byteLength(encoder) < 512);
  assert.ok(commands.includes(`mirv_streams settings edit cinematics path "${output.replaceAll('\\', '/')}"`));
});

test('hiding the end-of-match scene is independent of the clip HUD', () => {
  for (const hudMode of ['demo', 'native', 'notices', 'off']) {
    const normal = hudCommands({ hudMode });
    assert.ok(!normal.includes('mirv_endofmatch 0'));
    assert.deepEqual(hudCommands({ hudMode, hideMatchEnd: true }), [...normal, 'mirv_endofmatch 0']);
  }
});

test('handles current HUD modes and independent audio controls', () => {
  const demoHud = ['cl_draw_only_deathnotices 0'];
  assert.deepEqual(hudCommands({}), demoHud);
  assert.deepEqual(hudCommands({ hudMode: 'demo' }), demoHud);
  const hideAlerts = 'mirv_panorama panelStyle panelId=HudBottomCenter opacity=0';
  assert.deepEqual(hudCommands({ hudMode: 'notices' }), ['cl_draw_only_deathnotices 1', hideAlerts]);
  assert.deepEqual(hudCommands({ hudMode: 'native', muteMusic: true }), ['cl_draw_only_deathnotices 0', 'snd_musicvolume 0']);
  const muteCallouts = ['mirv_cvar_unhide_all', 'snd_setmixer VO vol 0', 'snd_setmixer voip vol 1',
    'mirv_cvar_unlock_sv_cheats', 'snd_remove_soundevent Announcer.CTWin.CS2_Classic',
    'snd_remove_soundevent Announcer.TWin.CS2_Classic', 'snd_remove_soundevent Announcer.RoundDraw.CS2_Classic'];
  assert.deepEqual(hudCommands({ hudMode: 'native', muteVoiceChat: true, muteGameCallouts: true }),
    ['cl_draw_only_deathnotices 0', 'snd_voipvolume 0', ...muteCallouts, 'mirv_pov_mod_radio_audio 0']);
  assert.deepEqual(hudCommands({ hudMode: 'native', muteVoiceChat: true }),
    ['cl_draw_only_deathnotices 0', 'snd_voipvolume 0']);
  assert.deepEqual(hudCommands({ hudMode: 'notices', muteGameCallouts: true }),
    ['cl_draw_only_deathnotices 1', ...muteCallouts, hideAlerts]);
  assert.deepEqual(hudCommands({ hudMode: 'native', muteGameCallouts: true }),
    ['cl_draw_only_deathnotices 0', ...muteCallouts, 'mirv_pov_mod_radio_audio 0']);
  assert.deepEqual(radarCommands({ hudMode: 'demo', hideRadar: true }), []);
  assert(radarCommands({ hudMode: 'native', hideRadar: false }).includes('cl_drawhud_force_radar 0'));
});

function captureHarness(capture) {
  const commands = [];
  const handlers = {};
  const events = Object.fromEntries(['recordStart', 'recordEnd', 'clientFrameStageNotify', 'gameEvent'].map(name => [name,
    { on(_id, callback) { handlers[name] = callback; } }]));
  let now = 0;
  let tick = 64;
  const cvars = { cl_drawhud_force_radar: 0, snd_musicvolume: 0.7, snd_voipvolume: 0.8, r_dof_override: false,
    spec_show_xray: false, sv_grenade_trajectory_time_spectator: 0,
    r_dof_override_near_blurry: -25, r_dof_override_near_crisp: 0, r_dof_override_far_crisp: 180,
    r_dof_override_far_blurry: 2000 };
  let savedRadar;
  class AdvancedfxCVar {
    static getIndexFromName(name) { return name in cvars ? name : undefined; }
    constructor(name) {
      if (name === undefined) throw new Error('Unknown cvar');
      this.name = name;
    }
    get value() { return cvars[this.name]; }
    set value(value) { cvars[this.name] = value; }
  }
  const mirv = { events, isPlayingDemo: () => true, getDemoTick: () => tick, message() {}, warning() {},
    getEntityFromIndex: () => ({ isPlayerController: () => true, getSteamId: () => capture.clips[0].steamId }),
    exec(command) {
      commands.push(command);
      if (command === 'mirv_pov_mod 1') {
        savedRadar = cvars.cl_drawhud_force_radar;
        cvars.cl_drawhud_force_radar = 1;
      } else if (command === 'mirv_pov_mod 0') cvars.cl_drawhud_force_radar = savedRadar;
      const [name, value] = command.split(' ');
      if (name in cvars) cvars[name] = typeof cvars[name] === 'boolean' ? value !== '0' : Number(value);
    } };
  vm.runInNewContext(replayScript('capture-script.js'),
    { capture: { ...capture, clips: capture.clips.map(clip => ({ spectatorEffects: {}, ...clip })) },
      mirv, AdvancedfxCVar, Date: { now: () => now } });
  return { commands, cvars, frame(nextTick = tick, elapsed = 0) {
    tick = nextTick;
    now += elapsed;
    handlers.clientFrameStageNotify({ isBefore: false });
  }, onStart: handlers.recordStart, onEnd: handlers.recordEnd, gameEvent: handlers.gameEvent };
}

test('kill feed effects apply to new notices and reset for the next clip', () => {
  const base = { steamId: '76561199236203064', commands: [], cameraCommands: [], reset: [], cleanup: [],
    killfeedCommands: [], radarCommands: [] };
  const { commands, frame, gameEvent, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [],
    clips: [{ ...base, startTick: 128, endTick: 192, killfeedStyle: noticeStyle },
      { ...base, startTick: 256, endTick: 320 }] });
  frame(64);
  frame(64);
  frame(128);
  onStart();
  commands.length = 0;
  gameEvent({ name: 'player_death' });
  frame(140);
  assert.ok(commands.includes('mirv_panorama panelStyle panelCssClass=DeathNoticeBG world-blur=none'));
  assert.ok(commands.includes('mirv_panorama panelStyle panelCssClass=DeathNoticeCTColor text-shadow=none'));
  frame(192);
  onEnd();
  frame(192, 1500);
  frame(192);
  assert.ok(commands.includes('mirv_panorama panelStyle panelCssClass=DeathNoticeBG reset=world-blur'));
  assert.ok(commands.includes('mirv_panorama panelStyle panelCssClass=DeathNoticeTColor reset=text-shadow'));
});

test('warms up the first playback before its first seek without waiting past nearby clips', () => {
  const clip = { startTick: 512, endTick: 576, steamId: '76561199236203064', commands: [], cameraCommands: [],
    killfeedCommands: [], radarCommands: [] };
  const capture = { warmup: 192, commands: [], hidePlaybackHud: [], clips: [clip] };
  const { commands, frame } = captureHarness(capture);
  frame(64);
  frame(192);
  assert.deepEqual(commands, []);
  frame(193);
  assert.deepEqual(commands, ['demo_gototick 320']);

  const nearby = captureHarness({ ...capture, clips: [{ ...clip, startTick: 2, endTick: 32 }] });
  nearby.frame(1);
  nearby.frame(2);
  assert.equal(nearby.commands.at(-1), 'mirv_streams record start');
});

test('records two clips in one playback, waiting for closure before seeking backwards', () => {
  const steamId = '76561199236203064';
  const hidden = ['demo_ui_mode 0', 'cl_trueview_show_status 0'];
  const first = { steamId, startTick: 128, endTick: 192, nativeHud: true, radarCommands: [], killfeedCommands: [],
    cameraCommands: ['cl_draw_only_deathnotices 0'], commands: ['setup 1'], reset: ['mirv_pov_mod 0'],
    cleanup: ['remove 1'], spectatorEffects: { xray: false, utilityXray: true, utilityTrails: true } };
  const second = { ...first, startTick: 96, endTick: 160, nativeHud: false, commands: ['setup 2'], reset: [],
    spectatorEffects: {} };
  const capture = { warmup: 64, commands: ['playdemo "test.dem"'], hidePlaybackHud: hidden, clips: [first, second] };
  const { commands, cvars, frame, onStart, onEnd } = captureHarness(capture);
  frame();
  frame();
  assert.deepEqual(commands.slice(-3), ['cl_draw_only_deathnotices 0', ...hidden]);
  assert(commands.includes('spec_mode 2'));
  assert.equal(cvars.spec_show_xray, true);
  assert.equal(cvars.sv_grenade_trajectory_time_spectator, 4);
  assert(commands.includes('mirv_glow projectiles flashbangs T 1'));
  assert(!commands.includes('mirv_pov_mod 1'));
  frame(80);
  assert(commands.includes('mirv_pov_mod 1'));
  frame(96);
  assert.deepEqual(commands.slice(-3), ['spec_player 1', ...hidden]);
  const firstStart = commands.length;
  frame(124);
  frame(128);
  assert.deepEqual(commands.slice(firstStart), ['mirv_streams record start']);
  onStart();
  frame(192);
  assert.equal(commands.at(-1), 'mirv_streams record end; demo_pause');
  frame(192, 1500);
  assert(!commands.includes('setup 2'));
  onEnd();
  frame();
  assert.deepEqual(commands.slice(-5), ['mirv_pov_mod 0', 'remove 1', 'setup 2', 'demo_gototick 32', 'demo_resume']);
  frame();
  assert.equal(commands.at(-1), 'demo_resume');
  frame(32);
  frame(64);
  assert.equal(cvars.spec_show_xray, false);
  assert.equal(cvars.sv_grenade_trajectory_time_spectator, 0);
  assert(commands.includes('mirv_glow projectiles flashbangs T 0'));
  const secondStart = commands.length;
  frame(92);
  frame(96);
  assert.deepEqual(commands.slice(secondStart), ['mirv_streams record start']);
  onStart();
  frame(160);
  onEnd();
  frame(160, 1500);
  assert.equal(commands.filter(cmd => cmd.startsWith('playdemo')).length, 1);
  assert.equal(commands.filter(cmd => cmd === 'mirv_streams record start').length, 2);
  assert.equal(commands.filter(cmd => cmd === 'mirv_pov_mod 1').length, 1);
  assert.equal(commands.filter(cmd => cmd === 'quit').length, 1);
});

test('weather particles seek early and respect the configured warm-up', () => {
  const clip = { startTick: 1600, endTick: 1664, killfeedCommands: [], commands: [] };
  const { commands, frame } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips: [clip] });
  frame(65);
  assert.equal(commands.at(-1), 'demo_gototick 1536');
  assert(!commands.includes('demo_pause'));
});

test('adds native HUD preroll for each actual seek and leaves continuous playback alone', () => {
  const first = { steamId: '76561199236203064', startTick: 600, endTick: 664, nativeHud: true, commands: [],
    cameraCommands: [], radarCommands: [], killfeedCommands: [], reset: ['mirv_pov_mod 0'], cleanup: [] };
  const second = { ...first, startTick: 1000, endTick: 1064, permanentDeathNotices: true };
  const third = { ...first, startTick: 1128, endTick: 1192, permanentDeathNotices: true };
  const fourth = { ...first, startTick: 1320, endTick: 1384 };
  const { commands, frame, onStart, onEnd } = captureHarness({
    warmup: 64, commands: [], hidePlaybackHud: [], clips: [first, second, third, fourth]
  });
  const record = (clip, preroll) => {
    const setup = commands.length;
    frame(preroll);
    frame(preroll + 1);
    assert(commands.slice(setup).includes('mirv_pov_mod 1'));
    if (clip === second) {
      frame(935);
      assert(!commands.slice(setup).includes('mirv_deathmsg clear'));
      frame(936);
      assert(commands.slice(setup).includes('mirv_deathmsg clear'));
    }
    frame(clip.startTick - 1);
    assert(!commands.slice(setup).includes('demo_pause'));
    assert(!commands.slice(setup).includes('mirv_streams record start'));
    frame(clip.startTick);
    assert.equal(commands.at(-1), 'mirv_streams record start');
    onStart();
    frame(clip.endTick);
    onEnd();
    frame(clip.endTick, 1000);
  };
  frame(65);
  assert.equal(commands.at(-1), 'demo_gototick 408');
  record(first, 408);
  assert.deepEqual(commands.slice(-2), ['demo_gototick 808', 'demo_resume']);
  record(second, 808);
  assert.deepEqual(commands.slice(-2), ['mirv_pov_mod 0', 'demo_resume']);
  record(third, 1064);
  assert.deepEqual(commands.filter(command => command.startsWith('demo_gototick')), ['demo_gototick 408', 'demo_gototick 808']);
  record(fourth, 1256);
  assert.equal(commands.at(-1), 'quit');
});

test('starts a fresh session after capturing the final round win', () => {
  const attempts = [
    { startTick: 10, endTick: 99 },
    { startTick: 80, endTick: 120 },
    { startTick: 80, endTick: 120, hideMatchEnd: true },
  ].map(sequence => ({ sequence }));
  assert.deepEqual(captureSessions(attempts, 64, 100).map(({ first, end }) => [first, end]), [[0, 2], [2, 3]]);
});

test('restores radio in a new session and rebuilds a continuing permanent kill feed', () => {
  const attempts = [
    { startTick: 128, muteGameCallouts: false },
    { startTick: 256, muteGameCallouts: true },
    { startTick: 384, muteGameCallouts: true },
    { startTick: 8192, muteGameCallouts: false },
    { startTick: 8320, muteGameCallouts: true },
    { startTick: 8448, muteGameCallouts: false, hideAssists: true },
  ].map(sequence => ({ sequence: { permanentDeathNotices: true, ...sequence } }));
  const sessions = captureSessions(attempts, 64);
  assert.deepEqual(sessions, [
    { first: 0, end: 3, initialFeedTick: undefined },
    { first: 3, end: 5, initialFeedTick: 64 },
    { first: 5, end: 6, initialFeedTick: undefined },
  ]);

  const { commands, frame } = captureHarness({ warmup: 64, initialFeedTick: sessions[1].initialFeedTick,
    commands: [], hidePlaybackHud: [], clips: [{ ...attempts[3].sequence, endTick: 8320,
      steamId: '76561199236203064', deathNoticeLifetime: 1e9, killfeedCommands: [], commands: [],
      cameraCommands: [], radarCommands: [] }] });
  frame(65);
  assert(commands.includes('demo_gototick 64'));
  assert(!commands.includes('demo_timescale 8'));
  frame(64);
  assert(commands.includes('mirv_deathmsg clear'));
  assert.equal(commands.at(-1), 'demo_timescale 8');
  frame(7872);
  assert.equal(commands.at(-1), 'demo_timescale 1');
  frame(8128, 21000);
  frame(8192);
  assert.equal(commands.at(-1), 'mirv_streams record start');
});

test('preserves the kill feed through forward clips and rebuilds it after rewinding', () => {
  const base = { steamId: '76561199236203064', nativeHud: false, commands: [], reset: [], cleanup: [], cameraCommands: [],
    radarCommands: [], killfeedCommands: [] };
  const options = { permanentDeathNotices: true, deathNoticeSeconds: 6 };
  const permanent = { ...base, ...options, deathNoticeLifetime: deathNoticeLifetime(options) };
  assert.equal(deathNoticeLifetime({ ...options, permanentDeathNotices: false }), 6);
  const clips = [
    { ...permanent, startTick: 128, endTick: 192, nativeHud: true, reset: ['mirv_pov_mod 0'],
      radarCommands: radarCommands({ hudMode: 'native', hideRadar: true }),
      cameraCommands: [...hudCommands({ hudMode: 'native', muteMusic: true, muteVoiceChat: true, muteGameCallouts: true }),
        ...depthOfFieldCommands('strong')] },
    { ...permanent, startTick: 448, endTick: 512 },
    { ...permanent, startTick: 384, endTick: 448 },
    { ...base, startTick: 512, endTick: 576 },
  ];
  const { commands, cvars, frame, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  const defaults = { ...cvars };
  const finish = tick => { onStart(); frame(tick); onEnd(); frame(tick, 1500); };
  const starts = () => commands.filter(command => command === 'mirv_streams record start').length;
  const clears = () => commands.filter(command => command === 'mirv_deathmsg clear').length;
  frame();
  frame();
  frame(128);
  assert.equal(starts(), 1);
  assert.equal(cvars.cl_drawhud_force_radar, -1);
  assert.equal(cvars.snd_musicvolume, 0);
  assert.equal(cvars.snd_voipvolume, 0);
  assert(commands.includes('snd_setmixer VO vol 0'));
  assert.equal(cvars.r_dof_override, true);
  assert.equal(cvars.r_dof_override_far_crisp, 140);
  assert.equal(cvars.r_dof_override_far_blurry, 750);
  assert(commands.indexOf('mirv_pov_mod 1') < commands.indexOf('cl_drawhud_force_radar -1'));
  cvars.cl_drawhud_force_radar = 1;
  onStart();
  assert.equal(cvars.cl_drawhud_force_radar, -1);
  assert.equal(commands.at(-1), 'mirv_panorama panelStyle panelId=HudRadar opacity=0');
  finish(192);
  assert.deepEqual(cvars, defaults);
  assert(!commands.some(command => command.startsWith('demo_gototick')));
  frame(384);
  frame(448);
  assert.equal(starts(), 2);
  assert.equal(clears(), 0);
  finish(512);
  assert(commands.includes('demo_gototick 64'));
  frame(64);
  assert.equal(clears(), 1);
  frame(320);
  frame(384);
  assert.equal(starts(), 3);
  assert.deepEqual(commands.filter(command => command.startsWith('mirv_deathmsg lifetime')), ['mirv_deathmsg lifetime 1000000000']);
  finish(448);
  frame(448);
  frame(512);
  assert.equal(clears(), 2);
  assert.equal(starts(), 4);
  assert(commands.includes('mirv_deathmsg lifetime default'));
  assert(!commands.some(command => command.startsWith('demo_timescale')));
});

test('fast-forwards long kill feed gaps and retries an overshot start at normal speed', () => {
  const base = { steamId: '76561199236203064', permanentDeathNotices: true, deathNoticeLifetime: 1e9,
    commands: [], reset: [], cleanup: [], cameraCommands: [], radarCommands: [], killfeedCommands: [] };
  const clips = [{ ...base, startTick: 128, endTick: 192 }, { ...base, startTick: 1536, endTick: 1600 },
    { ...base, startTick: 1280, endTick: 1344 }];
  const { commands, frame, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  const starts = () => commands.filter(command => command === 'mirv_streams record start').length;
  const finish = tick => { onStart(); frame(tick); onEnd(); frame(tick, 1500); };
  frame(64);
  frame(64);
  frame(128);
  finish(192);
  frame(193);
  assert.equal(commands.at(-1), 'demo_timescale 8');
  assert(!commands.some(command => command.startsWith('demo_gototick')));
  frame(1216);
  assert.equal(commands.at(-1), 'demo_timescale 1');
  assert.equal(starts(), 1);
  frame(1472);
  frame(1536);
  assert.equal(starts(), 2);
  finish(1600);
  frame(64);
  assert.equal(commands.at(-1), 'demo_timescale 8');
  frame(1280);
  assert.deepEqual(commands.slice(-3), ['demo_timescale 1', 'demo_gototick 64', 'demo_resume']);
  assert.equal(starts(), 2);
  frame(64);
  frame(1216);
  frame(1280);
  assert.equal(starts(), 3);
  assert.deepEqual(commands.filter(command => command.startsWith('demo_timescale')), [
    'demo_timescale 8', 'demo_timescale 1', 'demo_timescale 8', 'demo_timescale 1',
  ]);
});

test('permanent notices jump between rounds and reset even during a long clip', () => {
  const base = { steamId: '76561199236203064', permanentDeathNotices: true, deathNoticeLifetime: 1e9,
    commands: [], reset: [], cleanup: [], cameraCommands: [], radarCommands: [], killfeedCommands: [] };
  const clips = [{ ...base, round: 1, startTick: 128, endTick: 192 },
    { ...base, round: 4, startTick: 8192, endTick: 8448, resets: [8320] }];
  const { commands, frame, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  frame(64);
  frame(128);
  onStart();
  frame(192);
  onEnd();
  frame(192, 1500);
  assert.ok(commands.includes('demo_gototick 8128'));
  frame(8128);
  assert.equal(commands.filter(command => command === 'mirv_deathmsg clear').length, 1);
  frame(8192);
  onStart();
  frame(8321);
  frame(8322);
  assert.equal(commands.filter(command => command === 'mirv_deathmsg clear').length, 2);
  assert.ok(!commands.includes('demo_timescale 8'));
  clips[0].muteGameCallouts = true;
  assert.equal(captureSessions(clips.map(sequence => ({ sequence })), 64)[1].initialFeedTick, undefined);
});

test('only selected attackers and victims appear in the kill feed and rules reset for the next clip', () => {
  const player = '76561199236203064';
  const other = '76561198343814128';
  const hideAssists = 'mirv_deathmsg filter add assisterId=-1 assistedflash=0';
  assert.deepEqual(killfeedCommands([], true), [hideAssists]);
  const filters = killfeedCommands([player, other, player], true);
  assert.deepEqual(filters, [
    'mirv_deathmsg filter add block=1',
    `mirv_deathmsg filter add attackerMatch=x${other} block=0`, `mirv_deathmsg filter add victimMatch=x${other} block=0`,
    `mirv_deathmsg filter add attackerMatch=x${player} block=0`, `mirv_deathmsg filter add victimMatch=x${player} block=0`,
    hideAssists,
  ]);
  const base = { steamId: player, nativeHud: false, commands: [], reset: [], cleanup: [], cameraCommands: [], radarCommands: [],
    permanentDeathNotices: true, deathNoticeLifetime: 86400 };
  const clips = [{ ...base, startTick: 128, endTick: 192, killfeedCommands: filters },
    { ...base, startTick: 288, endTick: 352, killfeedCommands: [] }];
  const { frame, commands, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  frame();
  assert.deepEqual(commands.slice(0, filters.length + 1), ['mirv_deathmsg filter clear', ...filters]);
  frame();
  frame(128);
  onStart();
  frame(192);
  onEnd();
  frame(192, 1500);
  assert.deepEqual(commands.slice(-3), ['mirv_deathmsg filter clear', 'demo_gototick 224', 'demo_resume']);
  frame(224);
  assert(commands.slice(commands.lastIndexOf('demo_resume')).includes('mirv_deathmsg clear'));
});

test('clip creation uses enemy POV for kills and ends full rounds when the selected player dies', () => {
  const player = '76561199236203064';
  const enemy = '76561198343814128';
  const demo = {
    durationTicks: 500,
    players: [{ steamid: player, name: 'Player' }],
    deaths: [
      { tick: 200, attacker_steamid: player, user_steamid: enemy, total_rounds_played: 0, weapon: 'awp' },
      { tick: 300, attacker_steamid: enemy, user_steamid: player, total_rounds_played: 0, weapon: 'ak47' },
    ],
    roundStarts: [{ tick: 100, total_rounds_played: 0 }],
    rounds: [{ tick: 400, round: 1 }],
  };
  const options = { players: [player], rounds: [1], weapons: ['awp'], before: 120, after: 20 };
  const [kill] = planClips(demo, { ...options, type: 'kills', pov: 'enemy' });
  assert.equal(kill.povSteamId, enemy);
  assert.throws(() => planClips(demo, { ...options, type: 'kills', pov: 'player', rounds: [] }));
  assert.throws(() => planClips(demo, { ...options, type: 'kills', pov: 'player', weapons: [] }));
  const [round] = planClips(demo, { ...options, type: 'rounds', pov: 'player' });
  assert.deepEqual([round.startTick, round.endTick, round.povSteamId], [0, 320, player]);
});

test('victim POV follows each kill group in order, including simultaneous kills and missing POVs', () => {
  const attacker = '76561199236203064', a = '76561199236203065', b = '76561199236203066';
  const demo = { durationTicks: 950, deaths: [[60, a], [60, b], [100, '0'], [930, b]].map(([tick, id]) =>
    ({ tick, attacker_steamid: attacker, user_steamid: id, total_rounds_played: 1, weapon: 'hegrenade' })) };
  const input = { type: 'kills', players: [attacker], pov: 'player', rounds: [2], weapons: ['hegrenade'],
    before: 32, after: 16, victimPov: true };
  const clips = planClips(demo, input);
  assert.deepEqual(clips.map(c => [c.povSteamId, c.startTick, c.endTick]), [
    [attacker, 28, 116], [a, 0, 108], [b, 0, 108], [attacker, 898, 946], [b, 853, 950],
  ]);
  assert.deepEqual(hudCommands(clips[1]), ['cl_draw_only_deathnotices 0', 'snd_voipvolume 0', 'cl_drawhud 0',
    'mirv_panorama panelStyle panelId=HudWinPanel opacity=0']);
  assert.equal(clips[1].xray, false);
  for (const hudMode of ['demo', 'native', 'notices', 'off']) {
    const commands = hudCommands({ ...clips[1], hudMode });
    assert.ok(commands.includes('mirv_panorama panelStyle panelId=HudWinPanel opacity=0'));
    assert.equal(commands.includes('cl_drawhud 0'), hudMode === 'off');
    assert.equal(commands.includes('cl_draw_only_deathnotices 1'), hudMode === 'notices');
  }
  assert.deepEqual(planClips(demo, { ...input, combine: false }).map(c => c.povSteamId),
    [attacker, a, attacker, b, attacker, attacker, b]);
  assert.throws(() => planClips(demo, { ...input, pov: 'enemy' }));
  assert.throws(() => planClips(demo, { ...input, type: 'deaths' }));
  assert.deepEqual(planClips(demo, { ...input, combine: false, before: 0, after: 0 }), []);
});

test('round picker counts individual events across players and excludes unavailable POVs', () => {
  const a = '76561199236203064', b = '76561199236203065', c = '76561199236203066';
  const demo = { deaths: [
    { total_rounds_played: 2, attacker_steamid: a, user_steamid: c, weapon: 'ak47' },
    { total_rounds_played: 2, attacker_steamid: b, user_steamid: a, weapon: 'awp' },
    { total_rounds_played: 3, attacker_steamid: a, user_steamid: a },
    { total_rounds_played: 4, user_steamid: b },
  ] };
  const rounds = (type, players, pov) => clipEvents(demo, type, players, pov).map(item => item.round);
  assert.deepEqual(rounds('kills', [a, b], 'player'), [3, 3]);
  assert.deepEqual(rounds('kills', [c], 'player'), []);
  assert.deepEqual(rounds('deaths', [b], 'player'), [5]);
  assert.deepEqual(rounds('deaths', [b], 'enemy'), []);
  assert.deepEqual(rounds('kills', [], 'player'), []);
});

test('action grouping uses the padded gap, with the same round and POV', () => {
  const player = '76561199236203064';
  const enemy = '76561198343814128';
  const demo = { deaths: [[500, 0], [776, 0], [1053, 0], [1066, 1]].map(([tick, total_rounds_played]) => ({
    tick, total_rounds_played, weapon: 'ak47', attacker_steamid: enemy, user_steamid: player,
  })) };
  const input = { type: 'deaths', players: [player], rounds: [1, 2], weapons: ['ak47'], before: 10, after: 10, pov: 'enemy' };
  assert.deepEqual(planClips(demo, input).map(clip => [clip.startTick, clip.endTick, clip.povSteamId]),
    [[490, 786, enemy], [1043, 1063, enemy], [1056, 1076, enemy]]);
  assert.equal(planClips(demo, { ...input, combine: false }).length, 4);
});

test('Cobble round 15 matches the saved Deagle clip boundaries and includes all four kills', () => {
  const player = '76561199236203064';
  const demo = { deaths: [66164, 67245, 67427, 67929].map(tick => ({
    tick, total_rounds_played: 14, weapon: 'deagle', attacker_steamid: player,
  })) };
  const clips = planClips(demo, { type: 'kills', players: [player], rounds: [15], weapons: ['deagle'],
    before: 128, after: 128, pov: 'player' });
  assert.deepEqual(clips.map(clip => [clip.startTick, clip.endTick, clip.sourceTicks || [clip.sourceTick]]),
    [[66036, 66292, [66164]], [67117, 68057, [67245, 67427, 67929]]]);
});

test('utility enemy POV uses the strongest recorded enemy effect and rejects teammates', () => {
  const player = '76561199236203064';
  const enemy = '76561198343814128';
  const other = '76561198343814129';
  const base = { tick: 500, total_rounds_played: 0, entityid: 42 };
  const flash = { ...base, event_name: 'flashbang_detonate', user_steamid: player, user_team_num: 2 };
  const blind = { ...base, event_name: 'player_blind', attacker_steamid: player, attacker_team_num: 2 };
  const grenades = attachUtilityTargets([
    flash, { ...blind, user_steamid: player, user_team_num: 2, blind_duration: 4 },
    { ...blind, user_steamid: other, user_team_num: 3, blind_duration: 1 },
    { ...blind, user_steamid: enemy, user_team_num: 3, blind_duration: 2 },
    { ...blind, user_steamid: player, user_team_num: 3, blind_duration: 6, entityid: 43 },
  ]);
  const input = { type: 'grenades', players: [player], rounds: [1], weapons: ['Flashbang'], before: 10, after: 10, pov: 'enemy' };
  assert.equal(planClips({ grenades }, input)[0].povSteamId, enemy);
  assert.deepEqual(planClips({ grenades: [{ ...flash, weapon: 'Flashbang' }] }, input), []);
});
