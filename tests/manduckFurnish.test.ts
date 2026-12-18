import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import type { ManduckZone } from '../src/shared/manduckPlan';

const zone: ManduckZone = {
  id: 'a', name: '活动区', x: 0, z: 0, y: 0, width: 40, depth: 26, target: [0, 12, 0], cover: .14
};
const items: Furnishing[] = [
  { assetId: 'booth', dimensions: [3, 2, 2] },
  { assetId: 'screen', dimensions: [4, 1.8, 1.2] },
  { assetId: 'cart', dimensions: [2.4, 1.4, 2] }
];

function setting() {
  const map = createEmptyMap('巷口', 'lane', [60, 12, 40]);
  map.seed = 73;
  map.guides = normalizeMapGuides([{ id: 'lane', width: 3, points: [[-20, 0], [20, 0]] }], map.box.size);
  return map;
}

function gap(a: FloorBox, b: FloorBox) {
  return Math.hypot(Math.max(0, Math.abs(a.x - b.x) - a.dx - b.dx), Math.max(0, Math.abs(a.z - b.z) - a.dz - b.dz));
}

it('can use an interior pocket between four existing obstacles without reducing clearance', () => {
  const map = setting();
  map.guides = [];
  const room = { ...zone, width: 24, depth: 20 };
  const occupied: FloorBox[] = [
    { x: -4, z: 0, dx: 8.15, dz: 10 },
    { x: 10, z: 0, dx: 3.15, dz: 10 },
    { x: 0, z: -10, dx: 12, dz: 4.15 },
    { x: 0, z: 4, dx: 12, dz: 7.15 }
  ];
  const result = furnishZone(map, room, [{ assetId: 'crate', dimensions: [2, 2, 2] }], occupied, 'yard', 1, 0);
  expect(result).toHaveLength(1);
  const added = occupied.at(-1)!;
  for (const other of occupied.slice(0, 4)) expect(gap(added, other)).toBeGreaterThanOrEqual(.18);
});

it('follows a raised terrain floor if the planned lower ground is absent, never drops a high storey onto the ground', () => {
  const map = setting();
  map.terrain.heights.fill(2.5);
  const raised = furnishZone(map, { ...zone, y: .5 }, items, [], 'yard', 8, 0);
  expect(raised).toHaveLength(8);
  expect(furnishZone(map, { ...zone, y: 7 }, items, [], 'yard', 8, 0)).toEqual([]);
});

it('places staggered groups on the active side of a route instead of tracing the zone perimeter', () => {
  const map = setting();
  const placed: FloorBox[] = [];
  const hosts = furnishZone(map, zone, items, placed, 'yard', 12, 0);
  expect(hosts).toHaveLength(12);
  expect(furnishZone(map, zone, items, [], 'yard', 12, 0)).toEqual(hosts);
  const inside = placed.filter(p => Math.abs(p.x) + p.dx < 19 && Math.abs(p.z) + p.dz < 12);
  expect(inside.length).toBeGreaterThanOrEqual(8);
  expect(placed.filter(p => placed.some(q => p !== q && gap(p, q) <= 1.8)).length).toBeGreaterThanOrEqual(8);
  expect(hosts.filter(h => Math.abs(Math.sin(2 * h.rotationY)) > .1).length).toBeGreaterThanOrEqual(6);
  expect(hosts.filter(h => Math.cos(h.rotationY) * h.position[1] < 0).length).toBeGreaterThanOrEqual(8);
  for (const p of placed) {
    expect(Math.abs(p.z) - p.dz).toBeGreaterThanOrEqual(1.5);
    for (const q of placed) if (p !== q) expect(gap(p, q)).toBeGreaterThanOrEqual(.18 - 1e-6);
  }
});

it.each(['aisle', 'stall'] as const)('keeps rotated footprints out of the whole 2m %s, routes and low ceilings', pattern => {
  const map = setting();
  const placed: FloorBox[] = [{ x: -10, z: -7, dx: 10, dz: 7, ceiling: 1.1 }];
  const hosts = furnishZone(map, zone, items, placed, pattern, 12, 0);
  expect(hosts).toHaveLength(12);
  for (const [i, host] of hosts.entries()) {
    const [w, , d] = items.find(item => item.assetId === host.assetId)!.dimensions;
    const c = Math.abs(Math.cos(host.rotationY)), s = Math.abs(Math.sin(host.rotationY));
    const { x, z, dx, dz } = placed[i + 1];
    expect(dx).toBeCloseTo((c * w + s * d) / 2);
    expect(dz).toBeCloseTo((s * w + c * d) / 2);
    expect(Math.abs(z) - dz).toBeGreaterThanOrEqual(1.5);
    if (pattern === 'aisle') expect(Math.abs(x) - dx).toBeGreaterThanOrEqual(1);
    expect(x - dx > 0 || z - dz > 0).toBe(true);
  }
});
