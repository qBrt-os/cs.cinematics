const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cinematicScene } = require('../src/render');

test('Cinematic camera edits use rendered poses and preview and capture stop at their range', async () => {
  const commands = [], states = [], events = {};
  let tick = 100, paused = false, now = 0, receive;
  const camera = {
    offset: 0, points: new Map(),
    get canEval() { return this.points.size >= (this.positionInterp === 1 ? 2 : 4); },
    add(time, value) { this.points.set(time, value); },
    remove(time) { this.points.delete(time); },
    clear() { this.points.clear(); },
    selectNone() {},
    save(file) { assert.equal(file, 'C:/camera.xml'); return true; },
  };
  class Iterator {
    constructor() {
      this.points = [...camera.points].sort(([a], [b]) => a - b);
      this.index = 0;
    }
    get valid() { return this.index < this.points.length; }
    get time() { return this.points[this.index][0]; }
    get value() { return this.points[this.index][1]; }
    next() { this.index++; }
  }
  class Vector3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
  class Euler { constructor(pitch, yaw, roll) { Object.assign(this, { pitch, yaw, roll }); } }
  class CampathValue { constructor(pos, rot, fov) { Object.assign(this, { pos, rot, fov }); } }
  const mirv = {
    exec(command) {
      commands.push(command);
      if (command === 'demo_pause') paused = true;
      if (command === 'demo_resume') paused = false;
    },
    getMainCampath: () => camera,
    getDemoTick: () => tick,
    getEntityFromIndex: slot => slot === 1 ? { isPlayerController: () => true, getSteamId: () => '76561198000000000' } : undefined,
    getDemoTime: () => tick / 64,
    getCurTime: () => 20 + tick / 64,
    isPlayingDemo: () => true,
    isDemoPaused: () => paused,
    message() {},
    events: Object.fromEntries(['clientFrameStageNotify', 'cViewRenderSetupView', 'recordStart', 'recordEnd']
      .map(name => [name, { on(_id, handler) { events[name] = handler; } }])),
    connect_async: async () => ({
      in: { next: () => new Promise(resolve => { receive = resolve; }) },
      out: { send: async text => { states.push(JSON.parse(text)); } },
    }),
  };
  const cinematic = { tick, socketUrl: 'ws://127.0.0.1/session', pathFile: 'C:/camera.xml', durationTicks: 500,
    commands: [], audioCommands: [], look: [], hidePlaybackHud: [], players: [], moments: [],
    scene: cinematicScene({ hudMode: 'off', depthOfField: 'off', nearDof: false, skybox: 'default' }) };
  const script = ['spectator-effects.js', 'cinematic-script.js']
    .map(file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8')).join('\n');
  vm.runInNewContext(script, {
    mirv, cinematic, Date: { now: () => now }, AdvancedfxConCommand: class { register() {} },
    AdvancedfxCampathIterator: Iterator, AdvancedfxCampathValue: CampathValue,
    AdvancedfxMathVector3: Vector3, AdvancedfxMathQEulerAngles: Euler,
    AdvancedfxMathQREulerAngles: { fromQEulerAngles: angles => angles },
    AdvancedfxMathQuaternion: { fromQREulerAngles: angles => ({
      toQREulerAngles: () => ({ toQEulerAngles: () => angles }),
    }) },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function frame(at = tick, x = 12) {
    tick = at;
    now += 160;
    events.cViewRenderSetupView({ curTime: mirv.getCurTime(), currentView: { x, y: 3, z: 4, rX: 1, rY: 2, rZ: 3, fov: 90 } });
    events.clientFrameStageNotify({ isBefore: false });
    await flush();
  }
  let id = 0;
  async function action(action, value) {
    const next = String(++id);
    receive(JSON.stringify({ id: next, action, value }));
    await flush();
    await frame();
    assert.deepEqual(states.at(-1).ack, { id: next });
    return states.at(-1);
  }
  await frame();
  await frame();
  assert.equal(paused, true);
  assert.equal(states.at(-1).scene.hudMode, 'off');
  assert.ok(commands.includes('cl_drawhud 0'));
  const scene = { hudMode: 'notices', depthOfField: 'soft', nearDof: true, skybox: 'materials/skybox/sky_dust.vmat_c',
    xray: false, utilityXray: true, utilityTrails: false };
  assert.deepEqual((await action('scene', cinematicScene(scene))).scene, scene);
  assert.ok(commands.includes('cl_drawhud 1'));
  assert.ok(commands.includes('cl_draw_only_deathnotices 1'));
  assert.ok(commands.includes('r_dof_override_near_crisp 42'));
  assert.ok(commands.includes('mirv_sky material "materials/skybox/sky_dust.vmat_c"'));
  assert.ok(commands.includes('spec_show_xray 1'));
  assert.ok(commands.includes('mirv_glow players set x76561198000000000 0'));
  assert.ok(commands.includes('mirv_glow projectiles smokes CT 1'));
  const trailsOnly = { ...scene, utilityXray: false, utilityTrails: true };
  const before = commands.length;
  assert.deepEqual((await action('scene', cinematicScene(trailsOnly))).scene, { ...trailsOnly, utilityXray: true });
  assert.ok(commands.slice(before).includes('mirv_glow projectiles smokes CT 1'));
  assert.ok(commands.slice(before).includes('mirv_glow players set x76561198000000000 0'));
  assert.ok(commands.slice(before).includes('sv_grenade_trajectory_time_spectator 4'));
  assert.equal((await action('add')).keys[0].x, 12);
  const beforeSeek = commands.length;
  await action('seek', 160);
  await frame(160, 52);
  assert.ok(commands.slice(beforeSeek).includes('mirv_sky material "materials/skybox/sky_dust.vmat_c"'));
  assert.ok(commands.slice(beforeSeek).includes('sv_grenade_trajectory_time_spectator 4'));
  const second = (await action('add')).keys[1];
  assert.equal(second.tick, 160);
  assert.equal((await action('save')).saved, true);
  assert.equal((await action('edit', { ...second, index: 1, tick: 180, fov: 85 })).saved, false);
  assert.equal((await action('undo')).keys[1].tick, 160);
  assert.equal((await action('redo')).keys[1].fov, 85);
  await action('key', 1);
  await frame(180);
  assert.equal(commands.at(-1), 'mirv_input fov 85');

  const preview = await action('preview');
  assert.equal(preview.playback, 'preview');
  assert.equal(camera.enabled, true);
  assert.ok(commands.includes('demo_gototick 36'));
  await frame(36);
  await frame(100);
  assert.equal(paused, false);
  await frame(180);
  assert.equal(paused, true);
  assert.equal(states.at(-1).playback, undefined);
  assert.ok(!commands.includes('mirv_streams record start'));

  await action('guides', true);
  await action('render');
  await frame(36);
  await frame(99);
  assert.ok(!commands.includes('mirv_streams record start'));
  await frame(100);
  assert.deepEqual(commands.slice(-2), ['mirv_campath draw enabled 0', 'mirv_streams record start']);
  assert.equal(paused, false);
  events.recordStart();
  await frame(180);
  assert.ok(commands.includes('mirv_streams record end'));
  assert.equal(paused, true);
  assert.equal(states.at(-1).takes, 0);
  await action('close');
  assert.ok(!commands.includes('quit'));
  events.recordEnd();
  await frame();
  await frame();
  assert.equal(states.at(-1).takes, 1);
  assert.equal(commands.at(-1), 'quit');
});
