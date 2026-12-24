function clipEvents(demo, type, players, pov) {
  if (!players.length) return [];
  if (type === 'rounds') {
    return demo.roundStarts.flatMap(event => {
      const round = event.total_rounds_played + 1;
      const end = demo.rounds.find(item => item.round === round && item.tick > event.tick);
      return end ? [{ event, round, end }] : [];
    });
  }
  const ids = new Set(players);
  const source = type === 'grenades' ? demo.grenades : demo.deaths;
  return source.flatMap(event => {
    const original = type === 'kills' ? event.attacker_steamid : event.user_steamid;
    if (!ids.has(original) || (type === 'kills' && original === event.user_steamid)) return [];
    const enemy = type === 'kills' ? event.user_steamid : type === 'deaths' ? event.attacker_steamid : event.targets?.[0]?.steamid;
    const povSteamId = pov === 'enemy' ? enemy : original;
    const round = event.total_rounds_played + 1;
    if (!/^\d{17}$/.test(povSteamId || '') || !Number.isInteger(round) || round < 1) return [];
    return [{ event, round, povSteamId, weapon: event.weapon || 'Unknown' }];
  });
}

if (typeof module !== 'undefined') module.exports = clipEvents;
