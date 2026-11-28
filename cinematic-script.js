/* global mirv, cinematic, AdvancedfxConCommand, AdvancedfxCVar */
{
  let phase = 'loading';
  let desiredTick = cinematic.tick;
  let seekStart;
  let pov = cinematic.povSteamId;
  let preset = cinematic.preset;
  let recording = false;
  let recordAfter;
  const run = commands => { for (const command of commands) mirv.exec(command); };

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

  function selectPov() {
    for (let slot = 1; slot <= 64; slot++) {
      const player = mirv.getEntityFromIndex(slot);
      if (!player?.isPlayerController() || String(player.getSteamId()) !== pov) continue;
      const name = player.getSanitizedPlayerName();
      const selector = name && !/[";\\\x00-\x1f]/.test(name) ? '"' + name + '"' : slot;
      mirv.exec('spec_player ' + selector);
      if (cinematic.nativeHud) mirv.exec('spec_mode 2');
      return true;
    }
    return false;
  }

  function goToTick(tick) {
    desiredTick = tick;
    seekStart = Math.max(1, tick - (pov ? 64 : 0));
    phase = 'seeking';
    mirv.exec('demo_gototick ' + seekStart);
    mirv.exec('demo_resume');
  }

  const controls = new AdvancedfxConCommand(args => {
    if (args.argC() < 2) {
      mirv.message('Cinematics: use toggle, next, previous, player, appearance, record, stop or status.\n');
      return;
    }
    const action = args.argV(1);
    if (action === 'status') {
      mirv.message('Cinematics: tick ' + (mirv.getDemoTick() ?? 0) + ', ' +
        (mirv.isDemoPaused() ? 'paused' : 'playing') + ', ' + (recording ? 'recording' : recordAfter === undefined ? 'ready' : 'preparing') +
        ', appearance ' + cinematic.appearances[preset].name + '\n');
      return;
    }
    if (action === 'stop') {
      recordAfter = undefined;
      mirv.exec('mirv_streams record end');
      return;
    }
    if (phase !== 'ready' || recording || recordAfter !== undefined) return;
    if (action === 'record') {
      run(cinematic.hidePlaybackHud);
      recordAfter = mirv.getDemoTick() + 4;
      mirv.exec('demo_resume');
    } else if (action === 'toggle') {
      mirv.exec(mirv.isDemoPaused() ? 'demo_resume' : 'demo_pause');
    } else if (action === 'next' || action === 'previous') {
      const tick = mirv.getDemoTick();
      const target = action === 'next' ? cinematic.moments.find(at => at > tick + 2) :
        [...cinematic.moments].reverse().find(at => at < tick - 2);
      if (target !== undefined) goToTick(target);
    } else if (action === 'player' && cinematic.players.length) {
      const next = (cinematic.players.indexOf(pov) + 1) % cinematic.players.length;
      pov = cinematic.players[next];
      if (selectPov()) mirv.message('Cinematics: POV ' + pov + '\n');
    } else if (action === 'appearance') {
      runAppearance(cinematic.appearances[preset].reset);
      preset = (preset + 1) % cinematic.appearances.length;
      applyPreset();
    }
  });
  // HLAE unregisters a command when its JavaScript object is collected.
  globalThis.cinematicsEditorControl?.unregister();
  globalThis.cinematicsEditorControl = controls;
  controls.register('cinematics_editor', 'Replay controls: toggle, next, previous, player, appearance, record, stop, status');

  mirv.events.recordStart.on('cinematics-editor', () => {
    recording = true;
    run(cinematic.radarCommands);
    run(cinematic.hidePlaybackHud);
    mirv.message('Cinematics: recording started\n');
  });
  mirv.events.recordEnd.on('cinematics-editor', () => {
    recording = false;
    mirv.message('Cinematics: recording finished\n');
  });
  mirv.events.clientFrameStageNotify.on('cinematics-editor', ({ isBefore }) => {
    if (isBefore || !mirv.isPlayingDemo()) return;
    const tick = mirv.getDemoTick();
    if (phase === 'ready') {
      if (recordAfter !== undefined && tick >= recordAfter && !mirv.isDemoPaused()) {
        recordAfter = undefined;
        mirv.exec('mirv_streams record start');
      }
      return;
    }
    if (phase === 'loading' && tick >= 16 && desiredTick > tick) {
      goToTick(desiredTick);
      return;
    }
    if ((phase === 'loading' && tick < 16) || (phase === 'seeking' && (tick < seekStart || tick > seekStart + 48))) return;
    if (phase === 'loading' || phase === 'seeking') phase = 'selecting';
    if (pov && phase === 'selecting') {
      if (selectPov()) phase = 'pov-selected';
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
    if (pov) selectPov();
    phase = 'ready';
    mirv.exec('demo_pause');
  });
  run(cinematic.commands);
}
