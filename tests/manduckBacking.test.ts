import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import type { ManduckZone } from '../src/shared/manduckPlan';

const zone: ManduckZone = {
  id: 'row', name: '工坊', x: 0, z: 0, y: 0, width: 40, depth: 28, target: [0, 10, 0], cover: .15
};
const tables: Furnishing[] = [
  { assetId: 'busy', dimensions: [3, 2, 2], detail: .9 },
  { assetId: 'plain', dimensions: [3, 1, 2], detail: .2 },
  { assetId: 'desk', dimensions: [3, 1.5, 2], detail: .6 }
];
const shelf: Furnishing = { assetId: 'books', dimensions: [3, 2.5, .65], backing: true };

function setting() {
  const m = createEmptyMap('书市', 'market', [52, 16, 42]);
  m.seed = 211;
  m.guides = normalizeMapGuides([{ id: 'through', width: 3, points: [[-20, 0], [20, 0]] }], m.box.size);
  return m;
}

it.each(['stall', 'aisle'] as const)('pairs aligned %s fronts with low-footprint shelves off the walkways', pattern => {
  const map = setting();
  const occupied: FloorBox[] = [];
  const output = furnishZone(map, zone, [...tables, shelf], occupied, pattern, 10, 0, [0, 0], 6);
  const hosts = output.filter(o => !o.backing);
  const backs = output.filter(o => o.backing);
  expect(hosts).toHaveLength(10);
  expect(backs).toHaveLength(6);
  expect(output.slice(10)).toEqual(backs);
  expect(occupied).toHaveLength(output.length);
  for (const { x, z, dx, dz } of occupied) {
    expect(Math.abs(z) - dz).toBeGreaterThanOrEqual(1.5);
    if (pattern === 'aisle') expect(Math.abs(x) - dx).toBeGreaterThanOrEqual(1);
  }
  for (const back of backs) {
    expect(back.assetId).toBe('books');
    expect(hosts.some(host => {
      const x = host.position[0] - back.position[0], z = host.position[1] - back.position[1];
      return host.rotationY === back.rotationY && Math.abs(x * Math.cos(back.rotationY) - z * Math.sin(back.rotationY)) < .01
        && (x * Math.sin(back.rotationY) + z * Math.cos(back.rotationY)) - 1 - .325 >= 1.2;
    })).toBe(true);
  }
  const aligned = hosts.filter(o => hosts.some(t => t !== o && t.rotationY === o.rotationY &&
    Math.abs(t.position[pattern === 'stall' ? 1 : 0] - o.position[pattern === 'stall' ? 1 : 0]) < .01 &&
    Math.hypot(t.position[0] - o.position[0], t.position[1] - o.position[1]) < 5));
  expect(aligned.length).toBeGreaterThanOrEqual(4);
});

it('ignores unsolicited backing candidates and still allows standalone tables when a shelf cannot fit', () => {
  const map = setting();
  const broad = { ...shelf, dimensions: [4, 3, 1.5] as [number, number, number] };
  expect(furnishZone(map, zone, [broad], [], 'aisle', 8, 0)).toEqual([]);
  const occupied = [{ x: 0, z: 0, dx: 24, dz: 18, ceiling: 2.4 }];
  const result = furnishZone(map, zone, [...tables, broad], occupied, 'stall', 6, 0, undefined, 5);
  expect(result).toHaveLength(6);
  expect(result.some(o => o.assetId === 'books')).toBe(false);
});

it('avoids repeating the same detailed model at adjacent sites when simpler variants fit', () => {
  const output = furnishZone(setting(), zone, [...Array(12).fill(tables[0]), ...tables], [], 'stall', 10, 0);
  const busy = output.filter(o => o.assetId === 'busy');
  expect(output.length).toBe(10);
  expect(busy.length).toBeLessThanOrEqual(5);
  for (const o of busy) for (const t of busy) if (t !== o)
    expect(Math.hypot(t.position[0]-o.position[0], t.position[1]-o.position[1])).toBeGreaterThanOrEqual(5.4);
});

it('alternates compatible shelf variants in a paired row and exposes the reserved work areas', () => {
  const output = furnishZone(setting(), zone, [...tables, shelf, { ...shelf, assetId: 'herbs' }], [], 'stall', 6, 0, undefined, 4);
  const backs = output.filter(o => o.backing);
  expect(backs).toHaveLength(4);
  expect(backs[0].assetId).not.toBe(backs[1].assetId);
  const work: FloorBox[] = [];
  furnishZone(setting(), zone, [...tables, shelf], [], 'stall', 6, 0, undefined, 4, b => work.push(b));
  expect(work).toHaveLength(4);
  for (const box of work) expect(box.dz * 2).toBeGreaterThanOrEqual(1.2);
});

it('reserves an interior shelf position when the only aligned fit is a small offset window', () => {
  const map = setting();
  map.guides = [];
  const room = { ...zone, width: 24, depth: 20 };
  const walls = [
    { x: -3, z: 0, dx: 8.7, dz: 10 },
    { x: 11, z: 0, dx: 1.7, dz: 10 },
    { x: 0, z: -3, dx: 12, dz: 6.2 },
    { x: 0, z: 10, dx: 12, dz: 2.2 }
  ];
  const output = furnishZone(map, room, [tables[0], shelf], walls, 'stall', 1, 0, [0, 0], 1);
  expect(output.filter(o => o.backing)).toHaveLength(1);
});

it('separates repeated workbench details at the observed 0.4 density range', () => {
  const items = tables.map(t => ({ ...t, detail: .4 }));
  const output = furnishZone(setting(), zone, items, [], 'stall', 10, 0);
  expect(output).toHaveLength(10);
  for (const a of output) for (const b of output) if (a !== b && a.assetId === b.assetId)
    expect(Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1])).toBeGreaterThanOrEqual(5.4);
});
