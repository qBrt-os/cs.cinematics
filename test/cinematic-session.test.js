const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const render = require('../src/render');

test('the local Cinematic bridge validates commands, waits for acknowledgments and preserves saved paths', async t => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-bridge-'));
  const demo = path.join(fixture, 'demo.dem');
  const header = Buffer.alloc(20);
  header.write('PBDEMS2\0');
  header.writeUInt32LE(16, 8);
  header.set([2, 200, 1], 16);
  fs.writeFileSync(demo, header);

  const finished = Promise.withResolvers();
  const firstTake = Promise.withResolvers();
  const secondTake = Promise.withResolvers();
  const releaseMux = Promise.withResolvers();
  let options;
  let folder;
  let runtime;
  const outputFiles = [];
  t.mock.method(render, 'cinematicSession', (_demo, config, output, _signal, onRunning) => {
    options = config;
    folder = output;
    fs.mkdirSync(output, { recursive: true });
    onRunning();
    return finished.promise;
  });
  const mux = t.mock.method(render, 'finalizeCinematicTake', async (output, index, capture) => {
    assert.equal(output, folder);
    assert.equal(capture.audio, true);
    assert.equal(capture.force16x9, true);
    if (index === 0) {
      firstTake.resolve();
      await releaseMux.promise;
      return path.join(output, 'take-0000.mp4');
    }
    secondTake.resolve();
    throw new Error('Missing game audio');
  });
  const { server } = require('../app');
  t.after(() => {
    finished.resolve();
    releaseMux.resolve();
    runtime?.terminate();
    server.close();
    fs.unlinkSync(demo);
    fs.rmdirSync(fixture);
    for (const file of outputFiles) fs.rmSync(file, { force: true });
    if (options) fs.rmSync(options.pathFile, { force: true });
    if (folder) fs.rmdirSync(folder);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = async (route, data) => {
    const response = await fetch(origin + '/api/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    return { status: response.status, body: await response.json() };
  };

  const player = '76561198000000000';
  const killfeedStyle = { t: '#ff0000', ct: '#0000ff', background: '#00000000', backgroundLocal: '#00000080',
    border: '#ff00ffff', noBlur: true, noShadow: false };
  const { status, body: session } = await post('cinematic-start', {
    demo, tick: 0, width: 1280, height: 720, fps: 60, audio: true, force16x9: true, players: [player], killfeedStyle,
  });
  assert.equal(status, 202, JSON.stringify(session));
  assert.equal(session.durationTicks, 200);
  assert.equal(session.connected, false);
  assert.equal(options.scene.hudMode, 'off');
  assert.deepEqual(options.killfeedStyle, killfeedStyle);
  assert.ok(!JSON.stringify(session).includes(options.socketUrl));
  const foreign = new WebSocket(options.socketUrl, { origin: 'https://example.test' });
  await assert.rejects(once(foreign, 'open'));

  runtime = new WebSocket(options.socketUrl);
  await once(runtime, 'open');
  const sendState = (tick, ack, saved = false, takes = 0) =>
    runtime.send(JSON.stringify({ tick, paused: true, phase: 'ready', keys: [], ack, saved, takes }));
  sendState(0);
  const command = (action, value) => post('cinematic-command', { id: session.id, action, value });
  assert.match((await command('seek', 201)).body.error, /Invalid Cinematic command/);
  assert.match((await command('moment', { tick: 100, pov: '76561198000000001' })).body.error, /Invalid Cinematic command/);
  assert.match((await command('exec', 'quit')).body.error, /Invalid Cinematic command/);
  const scene = { hudMode: 'notices', depthOfField: 'off', nearDof: false, skybox: 'default',
    xray: false, utilityXray: true, utilityTrails: true };
  assert.match((await command('scene', { ...scene, hudMode: 'native' })).body.error, /Invalid Cinematic command/);
  assert.match((await command('scene', { ...scene, utilityTrails: '1' })).body.error, /Invalid Cinematic command/);
  assert.match((await command('scene', { ...scene, skybox: 'materials/skybox/a";quit.vmat_c' })).body.error, /Invalid Cinematic command/);
  assert.match((await post('cinematic-command', { id: 'another session', action: 'pause' })).body.error, /session has changed/);

  let next = once(runtime, 'message');
  let reply = command('moment', { tick: 100, pov: player });
  const [incoming] = await next;
  const message = JSON.parse(incoming.toString());
  assert.deepEqual({ action: message.action, value: message.value }, { action: 'moment', value: { tick: 100, pov: player } });
  assert.match((await command('pause')).body.error, /Wait for the current/);
  sendState(100, { id: message.id });
  let result = await reply;
  assert.equal(result.status, 200);
  assert.equal(result.body.editor.tick, 100);
  next = once(runtime, 'message');
  reply = command('scene', { ...scene, hud: ['quit'] });
  const [sceneRequest] = await next;
  const change = JSON.parse(sceneRequest.toString());
  assert.deepEqual(change.value.options, scene);
  assert.deepEqual(change.value.hud, ['cl_draw_only_deathnotices 1', 'cl_drawhud 1',
    'mirv_panorama panelStyle panelId=HudBottomCenter opacity=0']);
  sendState(100, { id: change.id });
  assert.equal((await reply).status, 200);
  for (const contents of ['first path', 'second path']) {
    next = once(runtime, 'message');
    reply = command('save');
    const [request] = await next;
    fs.writeFileSync(options.pathFile, contents);
    sendState(100, { id: JSON.parse(request.toString()).id }, true);
    result = await reply;
    assert.equal(result.status, 200);
    outputFiles.push(result.body.savePath);
    assert.equal(fs.readFileSync(result.body.savePath, 'utf8'), contents);
  }
  assert.notEqual(outputFiles[0], outputFiles[1]);
  assert.equal(fs.readFileSync(outputFiles[0], 'utf8'), 'first path');

  const getState = async () => (await fetch(origin + '/api/cinematic-state')).json();
  sendState(100, undefined, true, 2);
  await firstTake.promise;
  assert.equal((await getState()).finalizing, true);
  assert.equal(mux.mock.callCount(), 1);
  releaseMux.resolve();
  await secondTake.promise;
  const finalized = await getState();
  assert.equal(finalized.finalizing, false);
  assert.deepEqual(finalized.outputs, [path.join(folder, 'take-0000.mp4')]);
  assert.deepEqual(finalized.takeErrors, ['Take 2: Missing game audio']);

  next = once(runtime, 'message');
  reply = command('close');
  const [close] = await next;
  sendState(100, { id: JSON.parse(close.toString()).id }, true, 2);
  assert.equal((await reply).body.status, 'Closing');
  const disconnected = once(runtime, 'close');
  finished.resolve();
  await disconnected;
  const closed = await getState();
  assert.equal(closed.status, 'Closed');
  assert.equal(closed.connected, false);
  assert.equal(closed.savePath, outputFiles[1]);
});
