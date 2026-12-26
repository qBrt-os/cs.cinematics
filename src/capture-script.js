/* global mirv, capture, AdvancedfxCVar */
{
  let index = 0;
  let clip = capture.clips[index];
  if (capture.clips.some(c => c.killfeedStyle?.noShadow || c.killfeedStyle?.noBlur)) watchNotices();
  let phase = 'loading';
  // Warm up the initial playback before its first seek, without running past a nearby clip's preroll.
  const initialSeekTick = Math.min(Math.max(64, capture.warmup + 1), Math.max(1, clip.startTick - capture.warmup));
  let playerIndex;
  let seekTick;
  let seekLeft;
  let seekDeadline;
  let warmupTick;
  let fastForwardUntil;
  let fastForwarding = false;
  let feedStart;
  let feedRound;
  let clearNotices;
  let clearPrerollNoticesAt;
  let deathNoticeLifetime;
  let noticeFilter = '';
  let started;
  let stopped;
  let recordAt;
  let closeAt;
  let failed;
  let nativeHudEnabled = false;
  const changedCvars = new Map();
  const run = commands => { for (const command of commands) mirv.exec(command); };

  const quit = () => {
    phase = 'done';
    if (fastForwarding) mirv.exec('demo_timescale 1');
    mirv.exec('quit');
  };
  const seek = (tick, normalSpeedOnly = false) => {
    phase = 'seeking';
    warmupTick = Math.max(1, clip.startTick - capture.warmup);
    const filter = clip.killfeedCommands.join('\n');
    const filterChanged = filter !== noticeFilter;
    if (filterChanged) {
      mirv.exec('mirv_deathmsg filter clear');
      run(clip.killfeedCommands);
      noticeFilter = filter;
    }
    const continuingFeed = !filterChanged && clip.permanentDeathNotices && feedStart !== undefined && feedRound === clip.round;
    feedRound = clip.round;
    // Continuous playback keeps the existing HUD feed. Rewinding replays it from the first clip's warm-up.
    const rebuildFrom = index === 0 ? capture.initialFeedTick :
      continuingFeed && tick >= clip.startTick ? feedStart : undefined;
    const rebuildFeed = rebuildFrom !== undefined;
    seekTick = rebuildFeed ? Math.min(rebuildFrom, warmupTick) : continuingFeed ? tick : warmupTick;
    let jumps = rebuildFeed || (!continuingFeed &&
      (seekTick > tick + 1 || (index > 0 ? seekTick < tick - 1 : clip.startTick < tick)));
    clearNotices = filterChanged || rebuildFeed || (feedStart !== undefined && !continuingFeed);
    if (!clip.permanentDeathNotices) feedStart = undefined;
    else if (!continuingFeed || rebuildFeed) feedStart = jumps ? seekTick : Math.max(tick, seekTick);
    clearPrerollNoticesAt = undefined;
    if (jumps && clip.nativeHud) {
      // A seek reloads the native HUD. Let it update while the demo plays.
      const earlierWarmup = Math.max(1, warmupTick - 2 * 64);
      if (!rebuildFeed && seekTick > tick && earlierWarmup <= tick) {
        jumps = false;
        seekTick = tick;
      } else {
        warmupTick = earlierWarmup;
        seekTick = Math.min(seekTick, warmupTick);
      }
      // Keep the permanent kill feed anchored to its configured start across capture sessions.
      if (feedStart !== undefined && seekTick < feedStart) clearPrerollNoticesAt = feedStart;
    }
    if (deathNoticeLifetime !== clip.deathNoticeLifetime) {
      deathNoticeLifetime = clip.deathNoticeLifetime;
      mirv.exec('mirv_deathmsg lifetime ' + (deathNoticeLifetime ?? 'default'));
    }
    seekLeft = jumps ? Math.min(clip.endTick - 1, seekTick + 32) : clip.endTick - 1;
    const prerollTicks = continuingFeed || rebuildFeed ? Math.max(0, warmupTick - (jumps ? seekTick : tick)) : 0;
    seekDeadline = Date.now() + 20000 + 2000 * prerollTicks / 64;
    // At 8x, leave room for a slow frame and run the whole camera warm-up at normal speed.
    fastForwardUntil = !normalSpeedOnly && (continuingFeed || rebuildFeed)
      ? Math.min(warmupTick, clip.startTick - 64) - 256 : undefined;
    if (jumps) mirv.exec('demo_gototick ' + seekTick);
    if (index > 0) mirv.exec('demo_resume');
  };
  const stop = () => {
    phase = 'closing';
    closeAt = Date.now();
    mirv.exec('mirv_streams record end; demo_pause');
  };
  const next = tick => {
    if (failed || index + 1 === capture.clips.length) {
      quit();
      return;
    }
    run(clip.reset);
    for (const [cvar, value] of changedCvars) {
      try {
        if (cvar.name.startsWith('snd_')) mirv.exec(cvar.name + ' ' + value);
        else cvar.value = value;
      } catch {}
    }
    changedCvars.clear();
    run(clip.cleanup);
    clip = capture.clips[++index];
    started = stopped = false;
    nativeHudEnabled = false;
    run(clip.commands);
    seek(tick);
  };

  mirv.events.recordStart.on('cinematics', () => {
    if (phase !== 'recording') return;
    started = true;
    run(clip.radarCommands);
  });
  mirv.events.recordEnd.on('cinematics', () => { if (phase === 'closing') stopped = true; });
  mirv.events.clientFrameStageNotify.on('cinematics', ({ isBefore }) => {
    if (isBefore || phase === 'done') return;
    if (noticesChanged) styleNotices(clip.killfeedStyle);
    if (phase === 'closing') {
      const elapsed = Date.now() - closeAt;
      if (stopped && elapsed >= 1000) next(mirv.getDemoTick());
      else if (elapsed > 10000) {
        mirv.warning('Cinematics: HLAE did not report recording closure.\n');
        quit();
      }
      return;
    }
    if (!mirv.isPlayingDemo()) return;
    const tick = mirv.getDemoTick();
    if (phase === 'recording' && clip.permanentDeathNotices && tick >= clip.resets?.[0]) {
      mirv.exec('mirv_deathmsg clear');
      clip.resets.shift();
    }
    if (phase === 'loading' && tick >= initialSeekTick) {
      seek(tick);
      return;
    }
    if (phase === 'seeking' || phase === 'preroll') {
      if (Date.now() > seekDeadline) {
        mirv.warning('Cinematics: seek did not reach the requested warm-up ticks.\n');
        quit();
        return;
      }
      if (phase === 'seeking') {
        if (tick < seekTick || tick > seekLeft) return;
        if (clearNotices) mirv.exec('mirv_deathmsg clear');
        phase = 'preroll';
        if (fastForwardUntil !== undefined && tick < fastForwardUntil) {
          mirv.exec('demo_timescale 8');
          fastForwarding = true;
        }
      }
      if (fastForwarding && tick >= fastForwardUntil) {
        mirv.exec('demo_timescale 1');
        fastForwarding = false;
        if (tick >= clip.startTick) seek(tick, true);
        return;
      }
      if (tick < warmupTick) return;
      phase = 'selecting';
    }
    if (clearPrerollNoticesAt !== undefined && tick >= clearPrerollNoticesAt) {
      mirv.exec('mirv_deathmsg clear');
      clearPrerollNoticesAt = undefined;
    }
    if (phase === 'selecting' && tick < clip.endTick) {
      for (let slot = 1; slot <= 64; slot++) {
        const entity = mirv.getEntityFromIndex(slot);
        if (!entity?.isPlayerController() || String(entity.getSteamId()) !== clip.steamId) continue;
        playerIndex = slot;
        phase = 'ready';
        mirv.message('Cinematics: clip ' + (index + 1) + ' POV selected at tick ' + tick + '\n');
        mirv.exec('spec_player ' + playerIndex);
        if (clip.nativeHud) mirv.exec('spec_mode 2');
        applySpectatorEffects(clip.spectatorEffects);
        styleNotices(clip.killfeedStyle);
        for (const command of clip.cameraCommands) {
          const [name, value] = command.split(' ');
          const depthOfField = name.startsWith('r_dof_override');
          if ((depthOfField || (index + 1 < capture.clips.length &&
              /^(cl_|snd_(musicvolume|voipvolume)$)/.test(name))) &&
              typeof AdvancedfxCVar !== 'undefined') {
            try {
              const cvar = new AdvancedfxCVar(AdvancedfxCVar.getIndexFromName(name));
              const previous = cvar.value;
              if (depthOfField) cvar.value = typeof previous === 'boolean' ? value !== '0' : Number(value);
              if (index + 1 < capture.clips.length) changedCvars.set(cvar, previous);
              if (depthOfField) continue;
            } catch {}
          }
          if (depthOfField) mirv.warning('Cinematics: could not set ' + name + ' through HLAE.\n');
          mirv.exec(command);
        }
        run(capture.hidePlaybackHud);
        if (clip.nativeHud && tick < clip.startTick) return;
        break;
      }
    }
    if (phase === 'ready' && clip.nativeHud && !nativeHudEnabled && tick < clip.endTick) {
      mirv.exec('mirv_pov_mod_voice off');
      mirv.exec('mirv_pov_mod 1');
      run(clip.radarCommands);
      run(capture.hidePlaybackHud);
      nativeHudEnabled = true;
    }
    if (phase === 'ready' && tick >= clip.startTick - 32 && tick < clip.startTick) {
      // Give the observer camera and HUD half a second to settle before the encoder starts.
      mirv.exec('spec_player ' + playerIndex);
      run(capture.hidePlaybackHud);
      phase = 'settled';
    }
    const readyToRecord = phase === 'ready' || phase === 'settled';
    if ((phase === 'selecting' || readyToRecord) && tick >= clip.endTick) {
      mirv.warning('Cinematics: clip ended before capture was ready.\n');
      quit();
      return;
    }
    if (readyToRecord && tick >= clip.startTick) {
      phase = 'recording';
      recordAt = Date.now();
      mirv.exec('mirv_streams record start');
      return;
    }
    if (phase === 'recording' && (tick >= clip.endTick || (!started && Date.now() - recordAt > 5000))) {
      failed = !started;
      stop();
    }
  });

  mirv.message('Cinematics: capture script loaded.\n');
  run(clip.commands);
  run(capture.commands);
}
