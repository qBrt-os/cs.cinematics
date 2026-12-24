const test = require('node:test');
const assert = require('node:assert/strict');
const radarCamera = require('../public/radar-camera');

test('radar interpolates facing across 180 degrees without sliding dead or teleported players', () => {
  const point = (steamid, X, yaw) => ({ steamid, X, Y: 2 * X, yaw });
  const start = [point('turn', 10, 175), point('dead', 5, 0), point('jump', 0, 0)];
  const end = [point('jump', 500, 30), point('turn', 20, -175)];
  const frames = [[60, start], [64, end]];
  assert.deepEqual(radarCamera.playersAt(frames, 62), [point('turn', 15, 180), start[1], start[2]]);
  assert.equal(radarCamera.playersAt(frames, 64), end);
});

test('frames the selected player, a victim missing at the death tick, and utility locations', () => {
  const point = (steamid, X, Y) => ({ steamid, X, Y });
  const frames = [
    [60, [point('focus', 20, 20), point('victim', 220, 100), point('teammate', 1200, 950)]],
    [64, [point('focus', 90, 40), point('teammate', 1300, 950)]],
    [128, [point('focus', 110, 50), point('target', 280, 80)]],
    [136, [point('focus', 140, 70), point('target', 900, 900)]],
  ];
  const moments = [
    { tick: 64, attacker_steamid: 'focus', user_steamid: 'victim' },
    { tick: 128, user_steamid: 'focus', x: 320, y: -35, targets: [{ steamid: 'target' }] },
  ];
  const { world, focus } = radarCamera.bounds(frames, moments, 'focus');
  assert.deepEqual(focus, { left: 20, right: 320, bottom: -35, top: 100 });
  assert.equal(world.right, 1300);
  assert.deepEqual(radarCamera.center(focus), { X: 170, Y: 32.5 });
  assert.ok(radarCamera.fitScale(focus, 640, 640) > radarCamera.fitScale(world, 640, 640));
});
