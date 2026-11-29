const fs = require('node:fs');
const { parseHeader, parsePlayerInfo, parseEvents, parseTicks } = require('@laihoe/demoparser2');

const grenadeNames = { hegrenade_detonate: 'HE grenade', flashbang_detonate: 'Flashbang',
  smokegrenade_detonate: 'Smoke', inferno_startburn: 'Molotov / incendiary', decoy_started: 'Decoy' };
const utilityDamage = {
  hegrenade: 'hegrenade_detonate', inferno: 'inferno_startburn',
  molotov: 'inferno_startburn', incgrenade: 'inferno_startburn',
};
// shortcut: four seconds matches the recorded action groups, including Cobble R15. The native generation inputs still need tracing.
const actionGapTicks = 4 * 64;

function attachUtilityTargets(events) {
  const grenades = events.filter(event => grenadeNames[event.event_name])
    .map(event => ({ ...event, weapon: grenadeNames[event.event_name] }));
  const recent = new Map();
  const flashes = new Map();
  for (const grenade of grenades) {
    if (grenade.event_name === 'flashbang_detonate' && grenade.entityid) {
      flashes.set(`${grenade.tick}:${grenade.entityid}`, grenade);
    }
    const key = `${grenade.event_name}:${grenade.user_steamid}`;
    if (!recent.has(key)) recent.set(key, []);
    recent.get(key).push(grenade);
  }
  for (const hit of events) {
    if (hit.event_name !== 'player_blind' && hit.event_name !== 'player_hurt') continue;
    if (!/^\d{17}$/.test(hit.user_steamid || '') || !hit.attacker_team_num || !hit.user_team_num ||
        hit.attacker_team_num === hit.user_team_num) continue;
    const flash = hit.event_name === 'player_blind';
    let grenade;
    if (flash) {
      grenade = flashes.get(`${hit.tick}:${hit.entityid}`);
    } else {
      const type = utilityDamage[hit.weapon];
      if (!type) continue;
      const candidates = recent.get(`${type}:${hit.attacker_steamid}`) || [];
      const window = type === 'inferno_startburn' ? 7 * 64 : 1;
      // shortcut: the event parser exposes no inferno owner entity on damage, use the latest matching burn in the round.
      grenade = candidates.findLast(item => Math.abs(hit.tick - item.tick) <= window && hit.tick >= item.tick - 1);
    }
    if (!grenade || grenade.user_steamid !== hit.attacker_steamid ||
        grenade.total_rounds_played !== hit.total_rounds_played) continue;
    const score = flash ? hit.blind_duration : hit.dmg_health * 1000 + hit.dmg_armor;
    if (!(score > 0)) continue;
    grenade.targets ??= [];
    const target = grenade.targets.find(item => item.steamid === hit.user_steamid);
    if (target) target.score = Math.max(target.score, score);
    else grenade.targets.push({ steamid: hit.user_steamid, name: hit.user_name, score });
  }
  for (const grenade of grenades) grenade.targets?.sort((a, b) => b.score - a.score || a.steamid.localeCompare(b.steamid));
  return grenades;
}

function demoDuration(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header);
    const offset = header.readUInt32LE(8);
    if (offset < 16 || offset + 2 > bytes) return undefined;
    const info = Buffer.alloc(Math.min(10, bytes - offset));
    fs.readSync(fd, info, 0, info.length, offset);
    // The Source 2 demo header points to the file-info command, followed by its tick as a varint.
    if (info[0] !== 2 && info[0] !== 66) return undefined;
    let tick = 0;
    for (let index = 1; index < Math.min(6, info.length); index++) {
      tick += (info[index] & 127) * 2 ** (7 * (index - 1));
      if (info[index] < 128) return tick > 0 && tick <= 2147483647 ? tick : undefined;
    }
  } finally { fs.closeSync(fd); }
}

function analyzeDemo(demo) {
  const bytes = fs.statSync(demo).size;
  const events = parseEvents(demo, ['player_death', 'player_blind', 'player_hurt',
    'round_freeze_end', 'round_end', 'cs_win_panel_match', ...Object.keys(grenadeNames)],
    ['team_num'], ['total_rounds_played']).sort((a, b) => a.tick - b.tick);
  const rounds = events.filter(e => e.event_name === 'round_end');
  const matchEnd = events.findLast(e => e.event_name === 'cs_win_panel_match');
  const players = parsePlayerInfo(demo);
  if (matchEnd) {
    // Later events can change the counters after the final round has ended.
    const lastRound = rounds.findLast(e => e.winner && e.tick <= matchEnd.tick);
    const stats = new Map(parseTicks(demo, ['kills_total', 'deaths_total', 'assists_total'], [lastRound?.tick ?? matchEnd.tick])
      .map(row => [row.steamid, row]));
    for (const player of players) {
      const { kills_total: kills, deaths_total: deaths, assists_total: assists } = stats.get(player.steamid) || {};
      if ([kills, deaths, assists].every(Number.isInteger)) player.stats = { kills, deaths, assists };
    }
  }
  return { demo, bytes, durationTicks: demoDuration(demo, bytes), header: parseHeader(demo), players,
    deaths: events.filter(e => e.event_name === 'player_death'), rounds,
    roundStarts: events.filter(e => e.event_name === 'round_freeze_end'),
    grenades: attachUtilityTargets(events) };
}

function mergeCloseClips(clips) {
  const groups = new Map();
  const output = [];
  for (const clip of [...clips].sort((a, b) => a.startTick - b.startTick)) {
    const key = `${clip.round}:${clip.povSteamId}`;
    const previous = groups.get(key);
    if (Number.isInteger(clip.round) && previous && clip.startTick <= previous.endTick + actionGapTicks) {
      previous.endTick = Math.max(clip.endTick, previous.endTick);
      previous.sourceTicks = [...(previous.sourceTicks || [previous.sourceTick]), clip.sourceTick];
      previous.name = `R${clip.round} · ${previous.sourceTicks.length} ${clip.eventType.toLowerCase()} events`;
    } else {
      const group = { ...clip };
      groups.set(key, group);
      output.push(group);
    }
  }
  return output;
}

function planClips(demo, { type, players, rounds, weapons, before, after, pov, combine = true }) {
  if (!['kills', 'deaths', 'grenades', 'rounds'].includes(type) || !['player', 'enemy'].includes(pov) ||
      !Array.isArray(players) || !players.length || players.length > 64 || players.some(id => typeof id !== 'string' || !/^\d{17}$/.test(id)) ||
      !Array.isArray(rounds) || !rounds.length || rounds.some(round => !Number.isInteger(round) || round < 1) ||
      !Array.isArray(weapons) || (type !== 'rounds' && !weapons.length) || weapons.some(weapon => typeof weapon !== 'string') ||
      ![before, after].every(ticks => Number.isInteger(ticks) && ticks >= 0 && ticks <= 100000) ||
      (type === 'rounds' && (players.length !== 1 || pov === 'enemy'))) {
    throw new Error('Select players, rounds, and applicable events, and check the clip timing.');
  }
  const ids = new Set(players);
  const inRound = round => rounds.includes(round);
  const eligible = event => inRound(event.total_rounds_played + 1) && weapons.includes(event.weapon || 'Unknown');
  let clips;
  if (type === 'rounds') {
    const [id] = players;
    clips = demo.roundStarts.flatMap(start => {
      const round = start.total_rounds_played + 1;
      if (!inRound(round)) return [];
      const end = demo.rounds.find(event => event.round === round && event.tick > start.tick);
      if (!end) return [];
      const death = demo.deaths.find(event => event.tick >= start.tick && event.tick <= end.tick && event.user_steamid === id);
      return [{ name: `Round ${round} · ${demo.players.find(player => player.steamid === id)?.name || 'Player'}`,
        startTick: start.tick - before, endTick: (death?.tick ?? end.tick) + after, povSteamId: id,
        sourceTick: start.tick, eventType: 'Round', round }];
    });
  } else {
    const events = (type === 'grenades' ? demo.grenades : demo.deaths).filter(event => eligible(event) &&
      ids.has(type === 'kills' ? event.attacker_steamid : event.user_steamid) &&
      (type !== 'kills' || event.attacker_steamid !== event.user_steamid));
    clips = events.flatMap(event => {
      const original = type === 'kills' ? event.attacker_steamid : event.user_steamid;
      const enemy = type === 'kills' ? event.user_steamid : type === 'deaths' ? event.attacker_steamid : event.targets?.[0]?.steamid;
      const povSteamId = pov === 'enemy' ? enemy : original;
      if (!/^\d{17}$/.test(povSteamId || '')) return [];
      const eventType = type === 'kills' ? 'Kill' : type === 'deaths' ? 'Death' : 'Grenade';
      const round = Number.isInteger(event.total_rounds_played) ? event.total_rounds_played + 1 : undefined;
      const subject = type === 'kills' ? event.attacker_name : event.user_name;
      return [{ name: [round && `R${round}`, subject, event.weapon || eventType].filter(Boolean).join(' · '),
        startTick: event.tick - before, endTick: event.tick + after, povSteamId, sourceTick: event.tick,
        eventType, round }];
    });
    if (combine && type !== 'grenades') clips = mergeCloseClips(clips);
  }
  return clips.sort((a, b) => a.startTick - b.startTick).map(clip => ({ ...clip, name: clip.name.slice(0, 120), startTick: Math.max(0, clip.startTick),
    endTick: Math.min(demo.durationTicks ?? Infinity, clip.endTick) })).filter(clip => clip.endTick > clip.startTick);
}

function positionsAt(demo, tick) {
  return parseTicks(demo, ['X', 'Y', 'Z', 'team_num', 'health'], [tick])
    .filter(player => Number.isFinite(player.X) && Number.isFinite(player.Y) && player.health > 0);
}

function radarReplay(demo, tick, start = Math.max(0, tick - 3 * 64), end = Math.min(2147483647, tick + 2 * 64)) {
  end = Math.min(end, demoDuration(demo, fs.statSync(demo).size) ?? end);
  if (end < start) return { frames: [], events: [] };
  const step = Math.max(4, Math.ceil((end - start) / 4800));
  const ticks = Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, index) => start + index * step);
  const samples = [...new Set([...ticks, tick, end])].filter(at => at >= start && at <= end).sort((a, b) => a - b);
  const frames = new Map(samples.map(at => [at, []]));
  for (const player of parseTicks(demo, ['X', 'Y', 'team_num', 'health'], samples)) {
    if (Number.isFinite(player.X) && Number.isFinite(player.Y) && player.health > 0) {
      frames.get(player.tick)?.push(player);
    }
  }
  const events = parseEvents(demo, ['weapon_fire', 'player_hurt'], [], [])
    .filter(event => event.tick >= start && event.tick <= end)
    .map(event => event.event_name === 'weapon_fire' ? { tick: event.tick, shooter: event.user_steamid } :
      { tick: event.tick, shooter: event.attacker_steamid, victim: event.user_steamid, damage: event.dmg_health });
  return { frames: [...frames], events };
}

module.exports = { analyzeDemo, attachUtilityTargets, demoDuration, mergeCloseClips, planClips, positionsAt, radarReplay, actionGapTicks };
