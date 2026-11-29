/* global mirv, cinematic, AdvancedfxConCommand, AdvancedfxCVar, AdvancedfxCampathValue, AdvancedfxCampathIterator,
  AdvancedfxMathVector3, AdvancedfxMathQEulerAngles, AdvancedfxMathQREulerAngles, AdvancedfxMathQuaternion */
{
  const path = mirv.getMainCampath?.();
  const duration = cinematic.durationTicks ?? 2147483647;
  const input = [];
  const undo = [], redo = [];
  let channel, connecting, retryAt = 0, sending, lastState, nextStateAt = 0, sentAck;
  let ack, message, closeRequested = false;
  let phase = 'loading';
  let desiredTick = cinematic.tick;
  let seekStart, seekDeadline, afterSeek;
  let pov = cinematic.povSteamId;
  let mode = pov ? 'pov' : 'free';
  let preset = cinematic.preset;
  let recording = false;
  let takes = 0;
  let recordAfter, recordRequest, stopRequest, playback;
  let speed = 1, interpolation = 'linear', guides = false, saved = false;
  let keys = [], view, pathDirty = Boolean(path);
  const keyTicks = new Map();
  const run = commands => { for (const command of commands) mirv.exec(command); };
  const tickNow = () => Math.max(0, mirv.getDemoTick() ?? 0);
  const setSpeed = value => mirv.exec('demo_timescale ' + value);

  function setInterpolation(value) {
    interpolation = value;
    path.positionInterp = path.rotationInterp = path.fovInterp = value === 'linear' ? 1 : 2;
  }

  if (path) {
    setInterpolation(interpolation);
    path.hold = true;
    path.events?.changed.on('cinematics-editor', () => { pathDirty = true; saved = false; });
  }
  mirv.events.cViewRenderSetupView?.on('cinematics-editor', ({ currentView, curTime }) => {
    if (mirv.isPlayingDemo()) view = { tick: tickNow(), time: curTime, ...currentView };
  });

  function syncKeys() {
    if (!pathDirty) return;
    const rows = [];
    const time = mirv.getCurTime(), demoTime = mirv.getDemoTime();
    for (const point = new AdvancedfxCampathIterator(path); point.valid && rows.length < 1000; point.next()) {
      const value = point.value;
      const { x, y, z } = value.pos;
      const { pitch, yaw, roll } = value.rot.toQREulerAngles().toQEulerAngles();
      const tick = keyTicks.get(point.time) ?? Math.max(0, Math.min(duration,
        Math.round((point.time + path.offset - time + demoTime) * 64) || 0));
      rows.push({ tick, time: point.time, x, y, z, pitch, yaw, roll, fov: value.fov, value });
    }
    keys = rows;
    pathDirty = false;
  }

  function remember() {
    undo.push({ keys, interpolation });
    if (undo.length > 20) undo.shift();
    redo.length = 0;
  }

  function restore(from, to) {
    if (!from.length) return;
    to.push({ keys, interpolation });
    const previous = from.pop();
    path.selectNone();
    path.clear();
    keyTicks.clear();
    for (const key of previous.keys) {
      path.add(key.time, key.value);
      keyTicks.set(key.time, key.tick);
    }
    setInterpolation(previous.interpolation);
    pathChanged();
  }

  function pathChanged() {
    saved = false;
    pathDirty = true;
    if (mode === 'path' && !path.canEval) setMode('free');
  }

  function storeKey(key, previous) {
    if (keys.some(item => item !== previous && (item.tick === key.tick || item.time === key.time))) {
      throw new Error('A key already exists at that tick.');
    }
    const angles = new AdvancedfxMathQEulerAngles(key.pitch, key.yaw, key.roll);
    const rotation = AdvancedfxMathQuaternion.fromQREulerAngles(AdvancedfxMathQREulerAngles.fromQEulerAngles(angles));
    const value = new AdvancedfxCampathValue(new AdvancedfxMathVector3(key.x, key.y, key.z), rotation, key.fov, false);
    remember();
    if (previous) {
      path.remove(previous.time);
      keyTicks.delete(previous.time);
    }
    path.add(key.time, value);
    keyTicks.set(key.time, key.tick);
    pathChanged();
  }

  function runAppearance(commands) {
    for (const command of commands) {
      const [name, value] = command.split(' ');
      if (name.startsWith('r_dof_override')) {
        try {
          const cvar = new AdvancedfxCVar(AdvancedfxCVar.getIndexFromName(name));
          cvar.value = typeof cvar.value === 'boolean' ? value !== '0' : Number(value);
          continue;
        } catch {}
      }
      mirv.exec(command);
    }
  }
  function applyPreset() {
    const appearance = cinematic.appearances[preset];
    runAppearance(appearance.commands);
    mirv.message('Cinematics: appearance preset ' + appearance.name + '\n');
  }

  function selectPov(leaveCamera = false) {
    for (let slot = 1; slot <= 64; slot++) {
      const player = mirv.getEntityFromIndex(slot);
      if (!player?.isPlayerController() || String(player.getSteamId()) !== pov) continue;
      const name = player.getSanitizedPlayerName();
      const selector = name && !/[";\\\x00-\x1f]/.test(name) ? '"' + name + '"' : slot;
      if (leaveCamera) {
        if (path) path.enabled = false;
        mirv.exec('mirv_input end');
      }
      mirv.exec('spec_player ' + selector);
      if (cinematic.nativeHud) mirv.exec('spec_mode 2');
      return true;
    }
    return false;
  }

  function setMode(next) {
    if (next === 'pov') {
      if (!pov || !selectPov(true)) throw new Error('The selected POV player is unavailable.');
    } else {
      if (path) path.enabled = next === 'path';
      mirv.exec(next === 'free' ? 'mirv_input camera' : 'mirv_input end');
    }
    mode = next;
  }

  function goToTick(tick, arrived) {
    desiredTick = tick;
    seekStart = Math.max(1, tick - (cinematic.nativeHud ? 128 : pov || playback ? 64 : 0));
    seekDeadline = Date.now() + 12000;
    afterSeek = arrived;
    phase = 'seeking';
    if (speed !== 1) setSpeed(1);
    mirv.exec('demo_gototick ' + seekStart);
    mirv.exec('demo_resume');
  }

  function finishRecording() {
    if (stopRequest !== undefined) return;
    stopRequest = Date.now();
    mirv.exec('mirv_streams record end');
  }

  function stop() {
    recordAfter = afterSeek = undefined;
    playback = undefined;
    if (recording || recordRequest !== undefined) finishRecording();
    if (phase !== 'loading') {
      phase = 'ready';
      mirv.exec('demo_pause');
      setSpeed(speed);
    }
  }

  function restoreView(key) {
    setMode('free');
    mirv.exec('mirv_input position ' + [key.x, key.y, key.z].join(' '));
    mirv.exec('mirv_input angles ' + [key.pitch, key.yaw, key.roll].join(' '));
    mirv.exec('mirv_input fov ' + key.fov);
  }

  function perform(action, value) {
    if (closeRequested) throw new Error('The editor is closing.');
    if (action === 'close') { closeRequested = true; stop(); return; }
    if (action === 'stop') { stop(); return; }
    if (action === 'status') {
      mirv.message('Cinematics: tick ' + tickNow() + ', ' + (mirv.isDemoPaused() ? 'paused' : 'playing') +
        ', ' + (recording ? 'recording' : phase) + ', appearance ' + cinematic.appearances[preset].name + '\n');
      return;
    }
    if (phase !== 'ready' || playback || recording || recordAfter !== undefined || recordRequest !== undefined || stopRequest !== undefined) {
      throw new Error('Wait for the editor to finish or stop playback or recording.');
    }
    syncKeys();
    switch (action) {
      case 'record':
        run(cinematic.hidePlaybackHud);
        recordAfter = tickNow() + 4;
        mirv.exec('demo_resume');
        break;
      case 'toggle':
      case 'play':
      case 'pause':
        mirv.exec(action === 'play' || (action === 'toggle' && mirv.isDemoPaused()) ? 'demo_resume' : 'demo_pause');
        break;
      case 'next':
      case 'previous': {
        const tick = tickNow();
        const target = action === 'next' ? cinematic.moments.find(at => at > tick + 2) :
          cinematic.moments.findLast(at => at < tick - 2);
        if (target !== undefined) goToTick(target);
        break;
      }
      case 'seek':
        goToTick(value);
        break;
      case 'moment':
        pov = value.pov;
        if (path) path.enabled = false;
        mirv.exec('mirv_input end');
        mode = 'pov';
        goToTick(value.tick);
        break;
      case 'player':
      case 'pov': {
        if (!cinematic.players.length) break;
        const previous = pov;
        pov = action === 'pov' ? value : cinematic.players[(cinematic.players.indexOf(pov) + 1) % cinematic.players.length];
        try { setMode('pov'); } catch (error) { pov = previous; throw error; }
        mirv.message('Cinematics: POV ' + pov + '\n');
        break;
      }
      case 'appearance':
        runAppearance(cinematic.appearances[preset].reset);
        preset = (preset + 1) % cinematic.appearances.length;
        applyPreset();
        break;
      case 'free':
        setMode('free');
        break;
      case 'speed':
        speed = value;
        setSpeed(speed);
        break;
      case 'guides':
        guides = value;
        mirv.exec('mirv_campath draw enabled ' + Number(guides));
        break;
      case 'add': {
        if (!path) { mirv.exec('mirv_campath add'); break; }
        if (!mirv.isDemoPaused() || !view || view.tick !== tickNow()) throw new Error('Pause on a rendered frame before adding a key.');
        const previous = keys.find(key => key.tick === view.tick);
        if (!previous && keys.length >= 1000) throw new Error('The path is limited to 1000 keys.');
        storeKey({ tick: view.tick, time: previous?.time ?? view.time - path.offset, x: view.x, y: view.y, z: view.z,
          pitch: view.rX, yaw: view.rY, roll: view.rZ, fov: view.fov }, previous);
        break;
      }
      case 'edit': {
        const key = keys[value.index];
        if (!key) throw new Error('Camera key not found.');
        storeKey({ ...value, time: key.time + (value.tick - key.tick) / 64 }, key);
        break;
      }
      case 'remove':
      case 'key': {
        const key = keys[value];
        if (!key) throw new Error('Camera key not found.');
        if (action === 'key') goToTick(key.tick, () => restoreView(key));
        else {
          remember();
          path.remove(key.time);
          keyTicks.delete(key.time);
          pathChanged();
        }
        break;
      }
      case 'interpolation':
        if (value !== interpolation) { remember(); setInterpolation(value); pathChanged(); }
        break;
      case 'undo':
        restore(undo, redo);
        break;
      case 'redo':
        restore(redo, undo);
        break;
      case 'togglePath':
        if (mode === 'path') { setMode('free'); break; }
        if (!path?.canEval) throw new Error(interpolation === 'linear' ? 'Add at least two keys.' : 'Smooth paths need at least four keys.');
        setMode('path');
        break;
      case 'preview':
      case 'render': {
        if (!path?.canEval) throw new Error(interpolation === 'linear' ? 'Add at least two keys.' : 'Smooth paths need at least four keys.');
        const from = keys[0], to = keys.at(-1);
        if (to.tick <= from.tick || (action === 'render' && to.tick - from.tick < 4)) throw new Error('The camera path is too short.');
        setMode('path');
        playback = { type: action, endTick: to.tick };
        goToTick(from.tick);
        break;
      }
      case 'save':
        if (!path?.canEval || !cinematic.pathFile) throw new Error('Complete the camera path before saving.');
        if (!path.save(cinematic.pathFile)) throw new Error('The camera path could not be written.');
        saved = true;
        break;
      default:
        throw new Error('Unknown Cinematic control.');
    }
  }

  const controls = new AdvancedfxConCommand(args => {
    if (args.argC() < 2) {
      mirv.message('Cinematics: use toggle, next, previous, player, appearance, add, togglePath, free, preview, render, record, stop, save or status.\n');
      return;
    }
    try { perform(args.argV(1)); }
    catch (error) { mirv.warning('Cinematics: ' + error.message + '\n'); }
  });
  // HLAE unregisters a command when its JavaScript object is collected.
  globalThis.cinematicsEditorControl?.unregister();
  globalThis.cinematicsEditorControl = controls;
  controls.register('cinematics_editor', 'Cinematics replay and camera controls');

  mirv.events.recordStart.on('cinematics-editor', () => {
    recordRequest = undefined;
    recording = true;
    run(cinematic.radarCommands);
    run(cinematic.hidePlaybackHud);
    mirv.message('Cinematics: recording started\n');
  });
  mirv.events.recordEnd.on('cinematics-editor', () => {
    recordRequest = stopRequest = undefined;
    if (recording) takes++;
    recording = false;
    if (guides) mirv.exec('mirv_campath draw enabled 1');
    mirv.message('Cinematics: recording finished\n');
  });

  function startRecording() {
    recordAfter = undefined;
    recordRequest = Date.now();
    if (guides) mirv.exec('mirv_campath draw enabled 0');
    mirv.exec('mirv_streams record start');
  }

  function advance() {
    if (phase !== 'ready' && seekDeadline !== undefined && Date.now() >= seekDeadline) {
      seekDeadline = undefined;
      stop();
      message = 'The replay did not reach the requested tick or POV.';
      return;
    }
    if (!mirv.isPlayingDemo()) {
      if (stopRequest === undefined && (recording || recordRequest !== undefined || recordAfter !== undefined ||
          (playback && phase === 'ready'))) stop();
      return;
    }
    const tick = tickNow();
    if (phase === 'ready') {
      if (playback && tick >= playback.endTick) { stop(); return; }
      if (recordAfter !== undefined && tick >= recordAfter && !mirv.isDemoPaused()) {
        startRecording();
      }
      return;
    }
    if (phase === 'loading' && tick >= 16 && desiredTick > tick) {
      goToTick(desiredTick);
      return;
    }
    if ((phase === 'loading' && tick < 16) || (phase === 'seeking' && (tick < seekStart || tick > seekStart + 24))) return;
    if (phase === 'loading' || phase === 'seeking') phase = 'selecting';
    if (pov && mode === 'pov' && phase === 'selecting') {
      if (selectPov()) phase = 'pov-selected';
      else if (tick >= desiredTick && !cinematic.nativeHud) mode = 'free';
      return;
    }
    if (phase !== 'parking') {
      phase = 'parking';
      if (cinematic.nativeHud) {
        mirv.exec('mirv_pov_voice off');
        mirv.exec('mirv_pov 1');
        run(cinematic.radarCommands);
      }
      run(cinematic.hud);
      applyPreset();
      run(cinematic.hidePlaybackHud);
    }
    if (tick < desiredTick) return;
    seekDeadline = undefined;
    if (pov && mode === 'pov') selectPov();
    phase = 'ready';
    if (playback) {
      if (tick >= playback.endTick) { stop(); message = 'The replay skipped past the camera path.'; }
      else if (playback.type === 'render') {
        run(cinematic.hidePlaybackHud);
        startRecording();
      } else if (speed !== 1) setSpeed(speed);
    } else {
      if (speed !== 1) setSpeed(speed);
      mirv.exec('demo_pause');
      const arrived = afterSeek;
      afterSeek = undefined;
      if (arrived) arrived();
      else if (mode === 'free' && path) setMode('free');
    }
  }

  async function connect() {
    connecting = true;
    try {
      const socket = await mirv.connect_async(cinematic.socketUrl);
      channel = socket;
      lastState = undefined;
      while (channel === socket) {
        const data = await socket.in.next();
        if (data === null) break;
        if (typeof data === 'string' && input.length < 4) input.push(data);
      }
      try { socket.in.drop(); } catch {}
      try { socket.out.drop(); } catch {}
    } catch {}
    finally {
      channel = undefined;
      connecting = false;
      retryAt = Date.now() + 1000;
    }
  }

  function publish() {
    if (!channel || sending || Date.now() < nextStateAt) return;
    syncKeys();
    const status = closeRequested ? 'closing' : recordRequest !== undefined || recordAfter !== undefined ? 'preparing' : phase;
    const state = JSON.stringify({ tick: tickNow(), paused: mirv.isDemoPaused(), phase: status,
      recording, takes, mode, pov, speed, interpolation, guides, saved, keys: keys.map(({ value, ...key }) => key),
      canUndo: undo.length > 0, canRedo: redo.length > 0, playback: playback?.type, message, ack });
    nextStateAt = Date.now() + 150;
    if (state === lastState) return;
    const socket = channel;
    const id = ack?.id;
    sending = true;
    socket.out.send(state).then(() => { lastState = state; sentAck = id; }, () => {
      // The reader will drop the streams once the connection closes.
      channel = undefined;
    }).finally(() => { sending = false; });
  }

  mirv.events.clientFrameStageNotify.on('cinematics-editor', ({ isBefore }) => {
    if (isBefore) return;
    if (cinematic.socketUrl && !connecting && !closeRequested && Date.now() >= retryAt) connect();
    for (const data of input.splice(0)) {
      let command;
      try { command = JSON.parse(data); } catch { continue; }
      if (typeof command?.id !== 'string' || ack?.id === command.id) continue;
      ack = { id: command.id };
      message = undefined;
      try { perform(command.action, command.value); }
      catch (error) { ack.error = error.message; }
      nextStateAt = 0;
    }
    const now = Date.now();
    if (recordRequest !== undefined && now - recordRequest > 5000) {
      stop();
      recordRequest = undefined;
      message = 'HLAE did not start recording.';
    }
    if (stopRequest !== undefined && now - stopRequest > 10000) {
      stopRequest = undefined;
      closeRequested = false;
      message = 'HLAE has not finished the take. Check the in-game console before closing.';
    }
    if (!closeRequested) advance();
    publish();
    if (closeRequested && !recording && recordRequest === undefined && stopRequest === undefined &&
        (!channel || (!sending && sentAck === ack?.id))) {
      closeRequested = false;
      phase = 'closed';
      mirv.exec('quit');
    }
  });
  run(cinematic.commands);
}
