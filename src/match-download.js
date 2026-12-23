const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { parseHeader } = require('@laihoe/demoparser2');

const helper = path.resolve(__dirname, '../.tools/boiler-writter-1.7.0/boiler-writter.exe');
const maps = ['de_warden', 'de_dust2', 'de_train', 'de_ancient', 'de_inferno', 'de_nuke', 'de_vertigo',
  'de_mirage', 'cs_office', 'de_poseidon', 'de_eldorado', 'de_sanctum', 'de_cache', 'de_stronghold',
  'de_boulder', 'de_anubis', 'de_tuscan', null, 'de_fachwerk', 'cs_shelter', 'de_overpass', 'de_cbble', 'de_canals'];

function valveMatch(match, account) {
  const rounds = match.roundstatsall;
  const final = rounds.at(-1);
  const ids = final?.reservation?.accountIds;
  if (!ids?.length || !match.matchid) return;
  const type = final.reservation.gameType;
  const map = type === (128 << 8) + 10 ? 'de_debris' : maps[Math.log2(type >>> 8)];
  const link = /^https?:\/\/replay(\d+)\.valve\.net\/730\/(\d+_\d+)\.dem\.bz2$/.exec(final.map);
  const players = ids.map((id, i) => {
    const totals = { kills: 0, deaths: 0, mvps: 0 };
    const performance = rounds.map(round => {
      // The coordinator reorders the scoreboard after each round.
      const slot = round.reservation?.accountIds.indexOf(id);
      const changes = {};
      for (const key of Object.keys(totals)) {
        const value = round[key][slot] ?? totals[key];
        changes[key] = value - totals[key];
        totals[key] = value;
      }
      return changes;
    });
    return { id: String(76561197960265728n + BigInt(id)), self: id === account, team: i < ids.length / 2 ? 0 : 1,
      kills: final.kills[i], assists: final.assists[i], deaths: final.deaths[i], mvps: final.mvps[i],
      score: final.scores[i], performance };
  });
  return { id: String(match.matchid), date: match.matchtime * 1000, duration: final.matchDuration,
    map: map || 'Unknown map', scores: final.teamScores, players,
    file: link && ('match730_' + link[2] + '_' + link[1] + '.dem'), url: link && link[0] };
}

async function recentMatches() {
  if (!fs.existsSync(helper)) throw new Error('Run Setup Cinematics.cmd to install the Steam match helper.');
  const { stdout } = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq cs2.exe', '/NH'], { windowsHide: true });
  if (/cs2\.exe/i.test(stdout)) throw new Error('Close CS2 before refreshing Valve matches.');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-matches-'));
  const file = path.join(folder, 'matches.info');
  try {
    await exec(helper, [file], { cwd: path.dirname(helper), windowsHide: true, timeout: 45000 }).catch(() => {
      throw new Error('Steam could not return recent matches. Sign in to Steam, close CS2 and retry.');
    });
    const { fromBinary, toBinary, CMsgGCCStrike15_v2_MatchListSchema, CDataGCCStrike15_v2_MatchInfoSchema } = require('csgo-protobuf');
    const list = fromBinary(CMsgGCCStrike15_v2_MatchListSchema, fs.readFileSync(file));
    const matches = new Map();
    for (const match of list.matches) {
      const details = valveMatch(match, list.accountid);
      if (details) matches.set(details.id, { ...details, info: toBinary(CDataGCCStrike15_v2_MatchInfoSchema, match) });
    }
    return matches;
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(folder);
  }
}

const profiles = new Map();
async function steamProfiles(players) {
  return Promise.all(players.map(async ({ id }) => {
    if (!profiles.has(id)) {
      try {
        const response = await fetch('https://steamcommunity.com/profiles/' + id + '/?xml=1', { signal: AbortSignal.timeout(6000) });
        if (!response.ok) return null;
        const xml = (await response.text()).split('<groups>', 1)[0];
        const name = /<steamID>\s*<!\[CDATA\[(.*?)\]\]>/.exec(xml)?.[1];
        const avatar = /<avatarIcon>\s*<!\[CDATA\[(https:\/\/avatars(?:\.[a-z0-9-]+)?\.steamstatic\.com\/[a-f0-9]{40}\.jpg)\]\]>/.exec(xml)?.[1];
        if (name) profiles.set(id, { name, avatar });
      } catch { return null; }
    }
    return profiles.get(id);
  }));
}

async function downloadReplay(match, folder, signal, progress) {
  if (!match.url || !match.file) throw new Error('Valve has not provided a recording for this match.');
  const target = path.join(folder, match.file);
  if (fs.existsSync(target)) return target;
  const response = await fetch(match.url, { redirect: 'error', signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Valve replay unavailable (' + response.status + '). It may be preparing or expired.');
  }
  await fs.promises.mkdir(folder, { recursive: true });
  const staging = await fs.promises.mkdtemp(path.join(folder, '.download-'));
  const file = path.join(staging, match.file);
  const total = Number(response.headers.get('content-length'));
  let received = 0;
  let expanded = 0;
  const measure = new Transform({
    transform(chunk, encoding, done) {
      received += chunk.length;
      if (received > 2_000_000_000) return done(new Error('Download exceeds 2 GB.'));
      progress(received, total);
      done(null, chunk);
    },
  });
  const limit = new Transform({
    transform(chunk, encoding, done) {
      expanded += chunk.length;
      if (expanded > 2_000_000_000) return done(new Error('Unpacked demo exceeds 2 GB.'));
      done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), measure, require('unbzip2-stream')(), limit,
      fs.createWriteStream(file, { flags: 'wx' }), { signal });
    if (expanded < 16 || !parseHeader(file).map_name) throw new Error('Invalid CS2 recording.');
    signal.throwIfAborted();
    await fs.promises.writeFile(file + '.info', match.info);
    // Publish complete files without overwriting an existing Steam download.
    await fs.promises.link(file, target);
    try {
      await fs.promises.link(file + '.info', target + '.info');
    } catch (error) {
      if (error.code !== 'EEXIST') {
        await fs.promises.unlink(target);
        throw error;
      }
    }
    return target;
  } finally {
    await fs.promises.rm(staging, { recursive: true, force: true, maxRetries: 2 });
  }
}

module.exports = { valveMatch, recentMatches, steamProfiles, downloadReplay };
