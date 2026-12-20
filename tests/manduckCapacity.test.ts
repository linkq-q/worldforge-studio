import { expect, it } from 'vitest';
import { createEmptyMap, type MapObjectAabb } from '../src/shared/map';
import { measureCoverReserve, targetPlayers } from '../src/shared/manduckCapacity';

const cover = (objectId: string, x: number, h = 1.3): MapObjectAabb => ({
  objectId,
  min: [x - 1, 0, -0.5],
  max: [x + 1, h, 0.5]
});
const map = createEmptyMap('assets', 'c', [30, 7, 24], 'voxel', 'indoor', [30, 7, 24]);
map.spawnPoints = [[0, 0, 8]];

it('defaults to an eight-player brief without silently accepting invalid room sizes', () => {
  expect([undefined, -2, 1, 17, 6.1, '8', 2, 5, 16].map(targetPlayers)).toEqual([8, 8, 8, 8, 8, 8, 2, 5, 16]);
});
it.each([4, 8, 16])('measures a %i-player party against the same physical room', (players) => {
  const boxes = [cover('one', -6), cover('one', -6), cover('two', 5), cover('low', 0, 0.4)];
  const estimate = measureCoverReserve(
    map,
    boxes,
    new Set(boxes.map((b) => b.objectId)),
    () => false,
    (p) => (p[0] < 0 ? 'a' : 'b'),
    players
  );
  expect(estimate).toEqual({ players, hiders: players - 1, spaces: 2, zones: 2, margin: 2 - (players - 1) });
});
it('rejects occluders with no head clearance and candidates outside the playable floor', () => {
  const roof: MapObjectAabb = { objectId: 'roof', min: [-5, 1.47, -5], max: [5, 1.9, 5] };
  const boxes = [cover('one', 0), roof, cover('outside', 40)];
  expect(
    measureCoverReserve(
      map,
      boxes,
      new Set(['one', 'outside']),
      () => false,
      () => 'z'
    ).spaces
  ).toBe(0);
});
