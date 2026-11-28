const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { planKills } = require('./app');
const { captureCommands, hudCommands, radarCommands, killfeedCommands } = require('./render');
const path = require('node:path');
const { attachUtilityTargets, planClips } = require('./demo');

test('plans only real kills for the selected player and clamps the first tick', () => {
  const player = '76561199236203064';
  const other = '76561198343814128';
  const events = [
    { tick: 30, attacker_steamid: player, user_steamid: other, user_name: 'Target' },
    { tick: 40, attacker_steamid: other, user_steamid: player },
    { tick: 50, attacker_steamid: player, user_steamid: player }
  ];
  assert.deepEqual(planKills(events, player, 64, 32), [{
    name: 'Kill 1: Target', startTick: 0, endTick: 62,
    povSteamId: player, sourceTick: 30
  }]);
  assert.throws(() => planKills(events, player, -1, 32));
});

test('groups nearby kills within one round and keeps its full padded tick range', () => {
  const player = '76561199236203064';
  const events = [71378, 71709, 71840, 72038, 72039].map((tick, index) => ({
    tick, attacker_steamid: player, total_rounds_played: index < 4 ? 12 : 13,
  }));
  const sequences = planKills(events, player, 128, 128, true);
  assert.deepEqual(sequences.map(s => [s.startTick, s.endTick]), [[71250, 72166], [71911, 72167]]);
});

test('uses the configured FFmpeg path and keeps sampling distinct from output FPS', () => {
  const args = [path.resolve('demo.dem'), path.resolve('take'), path.resolve('capture.mp4'),
    { frameSampling: 900, recordAudio: false }];
  const settings = { fps: 60, quality: 18, encoder: 'libx264', audio: true };
  const video = captureCommands(...args, settings);
  assert(video.some(command => command.includes('{QUOTE}{FFMPEG_PATH}{QUOTE}')));
  assert(video.includes('mirv_streams record fps 900'));
  assert(video.includes('mirv_streams settings edit cinemasampling fps 60'));
  assert(video.includes('mirv_streams record startMovieWav 0'));
  const av1 = captureCommands(...args, { ...settings, encoder: 'av1_amf', quality: 14 });
  assert(av1.some(command => command.includes('-c:v av1_amf -usage transcoding -quality quality -rc cqp -qp_i 14 -qp_p 14')));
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

test('handles HUD modes and reads booleans from older jobs', () => {
  assert.deepEqual(hudCommands({ deathNoticesOnly: true }), ['cl_draw_only_deathnotices 1']);
  assert.deepEqual(hudCommands({ deathNoticesOnly: false }), ['cl_draw_only_deathnotices 0']);
  assert.deepEqual(hudCommands({ hudMode: 'demo', deathNoticesOnly: true }), ['cl_draw_only_deathnotices 0']);
  assert(hudCommands({ hudMode: 'player' }).includes('cl_radar_show_all_players_when_spectating 0'));
  assert.deepEqual(hudCommands({ hudMode: 'native', deathNoticesOnly: true }), ['cl_draw_only_deathnotices 0']);
  assert.deepEqual(hudCommands({ hudMode: 'native', muteMusic: true }), ['cl_draw_only_deathnotices 0', 'snd_musicvolume 0']);
  assert.deepEqual(radarCommands({ hudMode: 'demo', hideRadar: true }), []);
  assert(radarCommands({ hudMode: 'native', hideRadar: false }).includes('cl_drawhud_force_radar 0'));
});

function captureHarness(capture) {
  const commands = [];
  const handlers = {};
  const events = Object.fromEntries(['recordStart', 'recordEnd', 'clientFrameStageNotify'].map(name => [name,
    { on(_id, callback) { handlers[name] = callback; } }]));
  let now = 0;
  let tick = 64;
  const cvars = { cl_drawhud_force_radar: 0, snd_musicvolume: 0.7 };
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
      if (command === 'mirv_pov 1') {
        savedRadar = cvars.cl_drawhud_force_radar;
        cvars.cl_drawhud_force_radar = 1;
      } else if (command === 'mirv_pov 0') cvars.cl_drawhud_force_radar = savedRadar;
      const [name, value] = command.split(' ');
      if (name in cvars) cvars[name] = Number(value);
    } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'capture-script.js'), 'utf8'),
    { capture, mirv, AdvancedfxCVar, Date: { now: () => now } });
  return { commands, cvars, frame(nextTick = tick, elapsed = 0) {
    tick = nextTick;
    now += elapsed;
    handlers.clientFrameStageNotify({ isBefore: false });
  }, onStart: handlers.recordStart, onEnd: handlers.recordEnd };
}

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
    cameraCommands: ['cl_draw_only_deathnotices 0'], commands: ['setup 1'], reset: ['mirv_pov 0'],
    cleanup: ['remove 1'] };
  const second = { ...first, startTick: 96, endTick: 160, nativeHud: false, commands: ['setup 2'], reset: [] };
  const capture = { warmup: 64, commands: ['playdemo "test.dem"'], hidePlaybackHud: hidden, clips: [first, second] };
  const { commands, frame, onStart, onEnd } = captureHarness(capture);
  frame();
  frame();
  assert.deepEqual(commands.slice(-3), ['cl_draw_only_deathnotices 0', ...hidden]);
  assert(commands.includes('spec_mode 2'));
  assert(!commands.includes('mirv_pov 1'));
  frame(80);
  assert(commands.includes('mirv_pov 1'));
  frame(96);
  assert.deepEqual(commands.slice(-3), ['spec_player 1', ...hidden]);
  frame(124);
  assert.equal(commands.at(-1), 'demo_pause');
  const paused = commands.length;
  frame(124, 1999);
  assert.equal(commands.length, paused);
  frame(124, 1);
  assert.deepEqual(commands.slice(paused), ['demo_resume']);
  const firstStart = commands.length;
  frame(128);
  assert.deepEqual(commands.slice(firstStart), ['mirv_streams record start']);
  onStart();
  frame(192);
  assert.equal(commands.at(-1), 'mirv_streams record end; demo_pause');
  frame(192, 1500);
  assert(!commands.includes('setup 2'));
  onEnd();
  frame();
  assert.deepEqual(commands.slice(-5), ['mirv_pov 0', 'remove 1', 'setup 2', 'demo_gototick 32', 'demo_resume']);
  frame();
  assert.equal(commands.at(-1), 'demo_resume');
  frame(32);
  frame(64);
  frame(92);
  assert.equal(commands.at(-1), 'demo_pause');
  frame(92, 2000);
  assert.equal(commands.at(-1), 'demo_resume');
  const secondStart = commands.length;
  frame(96);
  assert.deepEqual(commands.slice(secondStart), ['mirv_streams record start']);
  onStart();
  frame(160);
  onEnd();
  frame(160, 1500);
  assert.equal(commands.filter(cmd => cmd.startsWith('playdemo')).length, 1);
  assert.equal(commands.filter(cmd => cmd === 'mirv_streams record start').length, 2);
  assert.equal(commands.filter(cmd => cmd === 'mirv_pov 1').length, 1);
  assert.equal(commands.filter(cmd => cmd === 'quit').length, 1);
});

test('preserves the kill feed through forward clips and rebuilds it after rewinding', () => {
  const base = { steamId: '76561199236203064', nativeHud: false, commands: [], reset: [], cleanup: [], cameraCommands: [],
    radarCommands: [], killfeedCommands: [] };
  const permanent = { ...base, permanentDeathNotices: true, deathNoticeLifetime: 86400 };
  const clips = [
    { ...permanent, startTick: 128, endTick: 192, nativeHud: true, reset: ['mirv_pov 0'],
      radarCommands: radarCommands({ hudMode: 'native', hideRadar: true }),
      cameraCommands: hudCommands({ hudMode: 'native', muteMusic: true }) },
    { ...permanent, startTick: 448, endTick: 512 },
    { ...permanent, startTick: 384, endTick: 448 },
    { ...base, startTick: 512, endTick: 576 },
  ];
  const { commands, cvars, frame, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  const finish = tick => { onStart(); frame(tick); onEnd(); frame(tick, 1500); };
  const starts = () => commands.filter(command => command === 'mirv_streams record start').length;
  const clears = () => commands.filter(command => command === 'mirv_deathmsg clear').length;
  frame();
  frame();
  frame(128);
  assert.equal(starts(), 1);
  assert.deepEqual(cvars, { cl_drawhud_force_radar: -1, snd_musicvolume: 0 });
  assert(commands.indexOf('mirv_pov 1') < commands.indexOf('cl_drawhud_force_radar -1'));
  cvars.cl_drawhud_force_radar = 1;
  onStart();
  assert.equal(cvars.cl_drawhud_force_radar, -1);
  assert.equal(commands.at(-1), 'mirv_panorama panelStyle panelId=HudRadar opacity=0');
  finish(192);
  assert.deepEqual(cvars, { cl_drawhud_force_radar: 0, snd_musicvolume: 0.7 });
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
  assert.deepEqual(commands.filter(command => command.startsWith('mirv_deathmsg lifetime')), ['mirv_deathmsg lifetime 86400']);
  finish(448);
  frame(448);
  frame(512);
  assert.equal(clears(), 2);
  assert.equal(starts(), 4);
  assert(commands.includes('mirv_deathmsg lifetime default'));
});

test('only selected attackers and victims appear in the kill feed and rules reset for the next clip', () => {
  const player = '76561199236203064';
  const other = '76561198343814128';
  const filters = killfeedCommands([player, other, player]);
  assert.deepEqual(filters, [
    'mirv_deathmsg filter add block=1',
    `mirv_deathmsg filter add attackerMatch=x${other} block=0`, `mirv_deathmsg filter add victimMatch=x${other} block=0`,
    `mirv_deathmsg filter add attackerMatch=x${player} block=0`, `mirv_deathmsg filter add victimMatch=x${player} block=0`,
  ]);
  const base = { steamId: player, nativeHud: false, commands: [], reset: [], cleanup: [], cameraCommands: [], radarCommands: [],
    permanentDeathNotices: true, deathNoticeLifetime: 86400 };
  const clips = [{ ...base, startTick: 128, endTick: 192, killfeedCommands: filters },
    { ...base, startTick: 288, endTick: 352, killfeedCommands: [] }];
  const { frame, commands, onStart, onEnd } = captureHarness({ warmup: 64, commands: [], hidePlaybackHud: [], clips });
  frame();
  assert.deepEqual(commands.slice(0, 6), ['mirv_deathmsg filter clear', ...filters]);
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
