function includeRadarPoint(bounds, X, Y) {
  if (!Number.isFinite(X) || !Number.isFinite(Y)) return bounds;
  if (!bounds) return { left: X, right: X, bottom: Y, top: Y };
  bounds.left = Math.min(bounds.left, X);
  bounds.right = Math.max(bounds.right, X);
  bounds.bottom = Math.min(bounds.bottom, Y);
  bounds.top = Math.max(bounds.top, Y);
  return bounds;
}

const radarCamera = {
  bounds(frames, moments, playerId) {
    let world, focus;
    for (const [, players] of frames) {
      for (const { steamid, X, Y } of players) {
        world = includeRadarPoint(world, X, Y);
        if (steamid === playerId) focus = includeRadarPoint(focus, X, Y);
      }
    }
    let sample = 0;
    for (const event of moments) {
      world = includeRadarPoint(world, event.x, event.y);
      focus = includeRadarPoint(focus, event.x, event.y);
      while (sample + 1 < frames.length && frames[sample + 1][0] <= event.tick) sample++;
      const participants = new Set([event.user_steamid, event.attacker_steamid, ...(event.targets || []).map(target => target.steamid)]);
      participants.delete(playerId);
      participants.delete(undefined);
      for (const id of participants) {
        // A player killed on the event tick can be absent from that sample.
        for (let at = sample; at >= 0 && frames[at]?.[0] >= event.tick - 16; at--) {
          const player = frames[at][1].find(player => player.steamid === id);
          if (!player) continue;
          focus = includeRadarPoint(focus, player.X, player.Y);
          break;
        }
      }
    }
    return { world, focus };
  },
  center(bounds) {
    return { X: (bounds.left + bounds.right) / 2, Y: (bounds.bottom + bounds.top) / 2 };
  },
  fitScale(bounds, width, height) {
    const padding = 72;
    return Math.min((width - 2 * padding) / Math.max(1, bounds.right - bounds.left),
      (height - 2 * padding) / Math.max(1, bounds.top - bounds.bottom));
  },
};

if (typeof module !== 'undefined') module.exports = radarCamera;
