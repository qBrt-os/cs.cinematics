/* global mirv, capture, AdvancedfxCVar */
{
  let index = 0;
  let clip = capture.clips[index];
  let phase = 'loading';
  // Warm up the initial playback before its first seek, without running past a nearby clip's preroll.
  const initialSeekTick = Math.min(Math.max(64, capture.warmup + 1), Math.max(1, clip.startTick - capture.warmup));
  let playerIndex;
  let seekTick;
  let seekLeft;
  let seekDeadline;
  let warmupTick;
  let feedStart;
  let clearNotices;
  let deathNoticeLifetime;
  let noticeFilter = '';
  let started;
  let stopped;
  let recordAt;
  let closeAt;
  let resumeAt;
  let failed;
  let nativeHudEnabled = false;
  const changedCvars = new Map();
  const run = commands => { for (const command of commands) mirv.exec(command); };

  const quit = () => {
    phase = 'done';
    mirv.exec('quit');
  };
  const seek = tick => {
    phase = 'seeking';
    warmupTick = Math.max(1, clip.startTick - capture.warmup);
    const filter = clip.killfeedCommands.join('\n');
    const filterChanged = filter !== noticeFilter;
    if (filterChanged) {
      mirv.exec('mirv_deathmsg filter clear');
      run(clip.killfeedCommands);
      noticeFilter = filter;
    }
    const continuingFeed = !filterChanged && clip.permanentDeathNotices && feedStart !== undefined;
    // Continuous playback keeps the existing HUD feed. Rewinding replays it from the first clip's warm-up.
    const rebuildFeed = continuingFeed && tick >= clip.startTick;
    seekTick = rebuildFeed ? Math.min(feedStart, warmupTick) : warmupTick;
    const jumps = continuingFeed ? rebuildFeed :
      seekTick > tick + 1 || (index > 0 ? seekTick < tick - 1 : clip.startTick < tick);
    clearNotices = filterChanged || (feedStart !== undefined && (!continuingFeed || rebuildFeed));
    if (!clip.permanentDeathNotices) feedStart = undefined;
    else if (!continuingFeed || rebuildFeed) feedStart = jumps ? seekTick : Math.max(tick, seekTick);
    if (deathNoticeLifetime !== clip.deathNoticeLifetime) {
      deathNoticeLifetime = clip.deathNoticeLifetime;
      mirv.exec('mirv_deathmsg lifetime ' + (deathNoticeLifetime ?? 'default'));
    }
    seekLeft = jumps ? Math.min(clip.endTick - 1, seekTick + 32) : clip.endTick - 1;
    const prerollTicks = continuingFeed ? Math.max(0, warmupTick - (jumps ? seekTick : tick)) : 0;
    seekDeadline = Date.now() + 20000 + 2000 * prerollTicks / 64;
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
      try { cvar.value = value; } catch {}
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
    if (phase === 'closing') {
      const elapsed = Date.now() - closeAt;
      if (stopped && elapsed >= 1000) next(mirv.getDemoTick());
      else if (elapsed > 10000) {
        mirv.warning('Cinematics: HLAE did not report recording closure.\n');
        quit();
      }
      return;
    }
    if (phase === 'startup-paused') {
      if (Date.now() < resumeAt) return;
      phase = 'armed';
      mirv.exec('demo_resume');
      return;
    }
    if (!mirv.isPlayingDemo()) return;
    const tick = mirv.getDemoTick();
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
      }
      if (tick < warmupTick) return;
      phase = 'selecting';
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
        for (const command of clip.cameraCommands) {
          const name = command.split(' ')[0];
          if (index + 1 < capture.clips.length && /^(cl_|spec_show_xray$|snd_musicvolume$)/.test(name) &&
              typeof AdvancedfxCVar !== 'undefined') {
            try {
              const cvar = new AdvancedfxCVar(AdvancedfxCVar.getIndexFromName(name));
              changedCvars.set(cvar, cvar.value);
            } catch {}
          }
          mirv.exec(command);
        }
        run(capture.hidePlaybackHud);
        if (clip.nativeHud && tick < clip.startTick) return;
        break;
      }
    }
    if (phase === 'ready' && clip.nativeHud && !nativeHudEnabled && tick < clip.endTick) {
      mirv.exec('mirv_pov_voice off');
      mirv.exec('mirv_pov 1');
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
    if (phase === 'settled' && tick >= clip.startTick - 4 && tick < clip.startTick) {
      // Let the game settle before resuming into the clip. The pause is outside the recording.
      phase = 'startup-paused';
      resumeAt = Date.now() + 2000;
      mirv.exec('demo_pause');
      return;
    }
    const readyToRecord = phase === 'ready' || phase === 'settled' || phase === 'armed';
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
