/* global mirv, AdvancedfxCVar */
let initialPlayerXray;

// CS2 creates new Panorama panels for each death. Style them after the event is processed.
let noticeStyle;
let noticesChanged = false;
function styleNotices(style) {
  noticesChanged = false;
  if (!style?.noBlur && !style?.noShadow && !noticeStyle) return;
  const apply = (name, property, disabled) => {
    const action = disabled ? property + '=none' : 'reset=' + property;
    mirv.exec('mirv_panorama panelStyle panelCssClass=' + name + ' ' + action);
  };
  if (style?.noBlur || noticeStyle?.noBlur) apply('DeathNoticeBG', 'world-blur', style?.noBlur);
  if (style?.noShadow || noticeStyle?.noShadow) {
    for (const team of ['T', 'CT', 'Faded']) apply('DeathNotice' + team + 'Color', 'text-shadow', style?.noShadow);
  }
  noticeStyle = style?.noBlur || style?.noShadow ? style : undefined;
}

function watchNotices() {
  mirv.events.gameEvent.on('cinematics-notices', ({ name }) => {
    if (name === 'player_death') noticesChanged = true;
  });
}

function applySpectatorEffects({ xray, utilityXray = false, utilityTrails = false }) {
  if (initialPlayerXray === undefined) {
    try {
      initialPlayerXray = Boolean(new AdvancedfxCVar(AdvancedfxCVar.getIndexFromName('spec_show_xray')).value);
    } catch {
      initialPlayerXray = true;
    }
  }
  const playerXray = xray ?? initialPlayerXray;
  // CS2 only creates spectator trails for projectiles with X-ray enabled.
  const projectileXray = utilityXray || utilityTrails;
  // CS2 gates spectator effects on one switch. HLAE filters the two kinds of outlines.
  mirv.exec('spec_show_xray ' + Number(playerXray || projectileXray));
  const players = new Set();
  for (let slot = 1; slot <= 64; slot++) {
    const entity = mirv.getEntityFromIndex(slot);
    if (entity?.isPlayerController()) players.add(String(entity.getSteamId()));
  }
  for (const id of players) {
    if (/^\d+$/.test(id)) mirv.exec('mirv_glow players set x' + id + ' ' + Number(playerXray));
  }
  for (const kind of ['smokes', 'grenades', 'flashbangs', 'molotovs', 'decoys']) {
    for (const team of ['T', 'CT']) {
      mirv.exec('mirv_glow projectiles ' + kind + ' ' + team + ' ' + Number(projectileXray));
    }
  }
  const trailTime = utilityTrails ? 4 : 0;
  const name = 'sv_grenade_trajectory_time_spectator';
  try {
    const cvar = new AdvancedfxCVar(AdvancedfxCVar.getIndexFromName(name));
    cvar.value = trailTime;
  } catch {
    mirv.exec(name + ' ' + trailTime);
  }
}
