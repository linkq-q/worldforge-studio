import { expect, it } from 'vitest';
import { groveGround, groveSites, groveTrunk, type GroveLine } from '../src/server/manduckGrove';

const zone = { x: 0, z: 0, width: 56, depth: 42 };
const path: GroveLine = {
  points: [
    [-24, 0],
    [0, 0],
    [24, 0]
  ],
  width: 8
};

it('orders distinct pockets alongside one line, with a fixed upper bound and no paired rails', () => {
  const sites = groveSites(zone, path, 33);
  expect(sites.length).toBeGreaterThan(20);
  expect(sites.length).toBeLessThanOrEqual(512);
  expect(groveSites(zone, path, 33)).toEqual(sites);
  expect(groveSites(zone, path, 121)[0]).not.toEqual(sites[0]);
  for (const { x, z, rotationY } of sites) {
    expect(Math.abs(x)).toBeLessThan(zone.width / 2);
    expect(Math.abs(z)).toBeLessThan(zone.depth / 2);
    expect(Math.hypot(Math.max(0, Math.abs(x) - 24), z)).toBeGreaterThan(4);
    expect(Math.abs(z)).toBeLessThan(16);
    expect(Number.isFinite(rotationY)).toBe(true);
  }
  // Approximate an existing 2.5 m-wide tree reservation with a 3 m gap test.
  const picks: typeof sites = [];
  for (const p of sites) {
    if (!picks.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3)) picks.push(p);
    if (picks.length >= 12) break;
  }
  expect(picks.some((p) => p.z < 0) && picks.some((p) => p.z > 0)).toBe(true);
  expect(new Set(picks.map((p) => Math.round(Math.abs(p.z)))).size).toBeGreaterThan(2);
  expect(
    picks.filter((p) => picks.some((q) => p !== q && Math.hypot(p.x - q.x, p.z - q.z) < 5.6)).length
  ).toBeGreaterThanOrEqual(6);
});

it('does not invent a line in another district or fill an invalid one', () => {
  expect(groveSites({ ...zone, x: 100 }, path, 4)).toEqual([]);
  expect(
    groveSites(
      zone,
      {
        width: 2,
        points: [
          [1, 1],
          [1, 1]
        ]
      },
      4
    )
  ).toEqual([]);
  expect(groveSites(zone, { ...path, width: -1 }, 4)).toEqual([]);
  expect(
    groveSites(
      zone,
      {
        width: 4,
        points: [
          [0, 0],
          [NaN, 2]
        ]
      },
      4
    )
  ).toEqual([]);
  const elbow = groveSites(
    zone,
    {
      width: 6,
      points: [
        [-23, 0],
        [0, 0],
        [0, 17]
      ]
    },
    4
  );
  expect(elbow.length).toBeGreaterThan(0);
  expect(
    elbow.every(
      (p) => Math.hypot(Math.max(0, -23 - p.x, p.x), p.z) > 3 && Math.hypot(p.x, Math.max(0, -p.z, p.z - 17)) > 3
    )
  ).toBe(true);
});

const block = (id: string, width: number, height: number, depth: number, x: number, y: number) => ({
  id,
  mesh: { type: 'box', params: { width, height, depth } },
  transform: { pos: [x, y, 0] }
});
const stem = block('trunk', 0.4, 2, 0.32, 0, 1);
const branches = block('crown', 4, 2, 2, 0, 2.5);
const pine = { nodes: [stem, branches] };

it('accepts a grounded single trunk on a grade but rejects a floating foot or buried branches', () => {
  const trunk = groveTrunk(pine, [4, 3.5, 2])!;
  expect(trunk).toBeDefined();
  expect(groveGround(trunk, 0, 0, 0, (x) => 5 + 0.29 * x)).toBe(true);
  expect(groveGround(trunk, 0, 0, 0, (x) => (x < 0 ? -0.5 : 0))).toBe(false);
  const ledge = (x: number) => (x > 1.45 ? 1.6 : 0);
  expect(groveGround(trunk, 0, 0, 0, ledge)).toBe(false);
  expect(groveGround(trunk, 0, 0, Math.PI / 2, ledge)).toBe(true);
  expect(groveGround(trunk, 0, 0, 0, () => NaN)).toBe(false);
  const short = groveTrunk(pine, [4, 2.1, 2])!;
  expect(groveGround(short, 0, 0, 0, (x) => (x > 1.45 ? 0.95 : 0))).toBe(false);
});

it('leaves test blocks, multiple roots, wide bases and uncertain support on normal terrain checks', () => {
  const bad = [
    { nodes: [stem] },
    { nodes: [stem, branches, block('rock', 0.1, 0.6, 0.3, 1, 0.3)] },
    { nodes: [block('double', 1.2, 1.7, 0.45, 0, 0.85), branches] },
    { nodes: [block('side', 0.42, 2, 0.36, 1, 1), branches] },
    { nodes: [block('short', 0.4, 1, 0.32, 0, 0.5), branches] },
    { nodes: [block('plinth', 0.4, 0.1, 0.32, 0, 0.05), branches] },
    undefined
  ];
  for (const model of bad) expect(groveTrunk(model, [4, 3.5, 2])).toBeUndefined();
  expect(groveTrunk(pine, [0, 1, 1])).toBeUndefined();
});
