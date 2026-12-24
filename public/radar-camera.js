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
  playersAt(frames, tick) {
    const index = Math.max(0, frames.findLastIndex(([at]) => at <= tick));
    const [start, players] = frames[index];
    if (tick <= start || !frames[index + 1]) return players;
    const [end, next] = frames[index + 1];
    const t = (tick - start) / (end - start);
    return players.map(player => {
      const other = next.find(item => item.steamid === player.steamid);
      // Hold the last position across deaths and teleports.
      if (!other || Math.hypot(other.X - player.X, other.Y - player.Y) > 128) return player;
      const turn = ((other.yaw - player.yaw + 540) % 360) - 180;
      return { ...player, X: player.X + t * (other.X - player.X), Y: player.Y + t * (other.Y - player.Y),
        yaw: Number.isFinite(turn) ? player.yaw + t * turn : player.yaw };
    });
  },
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
