const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { valveMatch, downloadReplay, steamProfiles } = require('../src/match-download');

test('Steam profiles use the player avatar and ignore unrelated image hosts', async t => {
  const avatar = 'https://avatars.akamai.steamstatic.com/' + 'a'.repeat(40) + '.jpg';
  t.mock.method(globalThis, 'fetch', async url => {
    const icon = url.includes('/1/') ? avatar : avatar.replace('steamstatic.com', 'example.org');
    return new Response('<steamID><![CDATA[Player]]></steamID><avatarIcon><![CDATA[' + icon + ']]></avatarIcon>');
  });
  const profiles = await steamProfiles([{ id: '1' }, { id: '2' }]);
  assert.deepEqual(profiles[0], { name: 'Player', avatar });
  assert.equal(profiles[1].avatar, undefined);
});

test('Valve rounds follow a player through scoreboard reordering and restrict replay URLs', () => {
  const first = { reservation: { accountIds: [7, 8] }, kills: [2, 1], deaths: [1, 0], mvps: [1, 0] };
  const last = { reservation: { accountIds: [8, 7], gameType: (16 << 8) + 8 }, kills: [1, 3],
    deaths: [1, 1], mvps: [0, 2], assists: [0, 1], scores: [2, 6], teamScores: [0, 2],
    map: 'http://replay123.valve.net/730/001_22.dem.bz2' };
  const data = { matchid: 1234567890123456789n, roundstatsall: [first, last] };
  const match = valveMatch(data, 7);
  assert.equal(match.id, '1234567890123456789');
  assert.equal(match.file, 'match730_001_22_123.dem');
  assert.equal(match.map, 'de_inferno');
  assert.deepEqual(match.players.find(p => p.self).performance, [
    { kills: 2, deaths: 1, mvps: 1 }, { kills: 1, deaths: 0, mvps: 1 },
  ]);
  last.map = 'http://replay123.valve.net.example.org/730/001_22.dem.bz2';
  assert.equal(valveMatch(data, 7).url, null);
});

test('invalid downloads leave no files and existing replays are never replaced', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematics-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('bad archive'));
  const match = { file: 'test.dem', url: 'http://replay1.valve.net/730/1_2.dem.bz2' };
  const download = () => downloadReplay(match, dir, new AbortController().signal, () => {});
  await assert.rejects(download());
  assert.deepEqual(fs.readdirSync(dir), []);
  const file = path.join(dir, match.file);
  fs.writeFileSync(file, 'existing');
  assert.equal(await download(), file);
  assert.equal(fs.readFileSync(file, 'utf8'), 'existing');
  assert.equal(fetch.mock.callCount(), 1);
});
