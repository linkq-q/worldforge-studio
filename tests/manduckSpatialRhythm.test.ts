import { expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { furnishZone, type Furnishing, type FloorBox } from '../src/server/manduckFurnish';
import { stationBudget } from '../src/server/manduckActivity';

const site: ManduckZone = {
  id: 'z',
  name: '实验场',
  x: 0,
  z: 0,
  y: 0,
  width: 32,
  depth: 24,
  target: [24, 12, 1],
  cover: 0.21
};
const base = () => createEmptyMap('场地', 'id', [60, 16, 60]);
const counter: Furnishing = { assetId: 'desk', dimensions: [3, 1.45, 2], role: 'host' };
const rules = { cadence: true, explicitCount: true, limitRepeats: true };
it('charges a fitted base once but preserves two independent ground footprints', () => {
  const m = base();
  const tile = { x: 0, z: 0, dx: 1.9, dz: 1.7 };
  const floor = { ...site, width: 20, depth: 18 };
  const run = (items: FloorBox[]) => stationBudget(m, floor, [counter], items, 20, 1, 0);
  expect(run([tile, { ...tile, dx: 1.8 }])).toBe(run([tile]));
  expect(run([tile, { ...tile, x: 6 }])).toBeLessThan(run([tile]));
});
it('accounts for different physical sizes rather than denying every later series by district name', () => {
  const m = base();
  const ground = Array.from({ length: 8 }, (_, i) => ({ x: -10 + 3 * i, z: 0, dx: 0.45, dz: 0.45 }));
  const small = { ...counter, dimensions: [0.8, 1, 0.9] as [number, number, number] };
  const run = (name: string, items: FloorBox[]) =>
    stationBudget(m, { ...site, name }, [small], items, 15, 0, 8, undefined, 'field');
  expect(run('果园', ground)).toBe(run('展品陈列', ground));
  expect(run('展品陈列', ground)).toBeGreaterThan(8);
  expect(run('展品陈列', ground)).toBeLessThanOrEqual(15);
  const full = Array.from({ length: 12 }, (_, i) => ({
    x: -12 + (i % 4) * 8,
    z: -8 + Math.floor(i / 4) * 8,
    dx: 3.4,
    dz: 3.4
  }));
  expect(run('展品陈列', full)).toBe(0);
});
it('makes a whole counter face the declared concourse instead of the transverse walk through it', () => {
  const m = base();
  m.guides = [
    {
      id: 'walk',
      name: '穿越',
      width: 3,
      closed: false,
      curve: 'polyline',
      points: [
        [0, -12],
        [0, 12]
      ],
      tags: []
    }
  ];
  m.visualSemantics.zones = [
    {
      id: 'code:apron',
      tags: ['paving'],
      intensity: 1,
      radius: 14,
      center: [0, 1],
      region: {
        kind: 'polygon',
        points: [
          [-14, -1],
          [2, -1],
          [14, -1],
          [14, 3],
          [8, 3],
          [-14, 3]
        ]
      }
    }
  ];
  const side: Furnishing = { assetId: 'bin', dimensions: [0.5, 0.9, 0.5], companion: true, hosts: ['desk'] };
  const run = (along: string) =>
    furnishZone(m, site, [counter, side], [], 'street', 4, 0, [22, 22], 0, undefined, undefined, { ...rules, along });
  const result = run('apron'),
    hosts = result.filter((s) => !s.companion);
  expect(hosts.length).toBeGreaterThanOrEqual(2);
  expect(result.filter((s) => s.companion)).toHaveLength(hosts.length);
  for (const {
    position: [x, z],
    rotationY
  } of hosts) {
    expect(Math.abs(x)).toBeGreaterThanOrEqual(3);
    expect(Math.cos(rotationY)).toBeCloseTo(Math.sign(1 - z));
  }
  expect(run('unrelated')).toEqual([]);
  m.visualSemantics.zones[0].region = {
    kind: 'polygon',
    points: [
      [-3, -3],
      [3, -3],
      [3, 3],
      [-3, 3]
    ]
  };
  expect(run('apron')).toEqual([]);
  m.visualSemantics.zones[0].region = {
    kind: 'polygon',
    points: [
      [-14, 0],
      [14, 0],
      [14, 5],
      [10, 5],
      [10, 1],
      [-10, 1],
      [-10, 5],
      [-14, 5]
    ]
  };
  expect(run('apron')).toEqual([]);
});
it('keeps independent units in ordered series, reserves the inter-row gap and respects fixed stock', () => {
  const m = base(),
    slots: FloorBox[] = [];
  const goods = ['a', 'b', 'c'].map(
    (id): Furnishing => ({ assetId: id, dimensions: [0.8, 0.7, 0.7], planting: true, spacing: 0 })
  );
  goods[2].remaining = 1;
  const result = furnishZone(m, site, goods, [], 'field', 12, 0, [18, 18], 0, (b) => slots.push(b), undefined, rules);
  expect(result.length).toBeGreaterThanOrEqual(9);
  expect(result.some((v) => v.assetId === 'c')).toBe(false);
  expect(slots.length).toBeGreaterThan(0);
  const aligned = new Set(result.map((r) => r.rotationY));
  expect(aligned.size).toBe(1);
  const axis = result[0].rotationY ? 1 : 0;
  const rows = Array.from(new Set(result.map((s) => s.position[axis]))).sort((a, b) => a - b);
  expect(rows).toHaveLength(2);
  expect(rows[1] - rows[0] - 0.8).toBeGreaterThanOrEqual(1.0);
});
it('budgets mixed-size rows by measured class, keeping the available smaller rows when medium stock is spent', () => {
  const small = ['a', 'b'].map(
    (assetId): Furnishing => ({ assetId, dimensions: [1.2, 1, 0.8], planting: true, spacing: 0 })
  );
  const wide: Furnishing = { assetId: 'wide', dimensions: [3.2, 1, 1.5], planting: true, spacing: 0 };
  const run = (existing: number) => furnishZone(base(), { ...site, target: [8, 3, 0] },
    [wide, ...small], [], 'field', 18, existing, [18, 18], 0, undefined, undefined, rules);
  const full = run(3);
  expect(full).toHaveLength(8);
  expect(full.every(s => s.assetId !== 'wide')).toBe(true);
  const mixed = run(0);
  expect(mixed.filter(s => s.assetId === 'wide')).toHaveLength(3);
  expect(mixed.filter(s => s.assetId !== 'wide')).toHaveLength(8);
});

it('ships ordered families through the scene tool without relying on any crop or district labels', () => {
  const map = base();
  const items = ['蓝色候车长椅', '赤色候车长椅', '售票点'].map(
    (name, i): MapAsset => ({
      id: 's' + i,
      name,
      prompt: name,
      tags: i < 2 ? ['role-seat', 'repeatable'] : ['role-host'],
      mode: 'voxel',
      createdAt: 1,
      updatedAt: 1,
      modelJson: { nodes: [{ id: 'block', mesh: { type: 'box', params: { width: 2, depth: 1.15, height: 1 } } }] },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
    })
  );
  const levelDesign = JSON.stringify({
    idea: '到发',
    zones: [
      ['hall', '一号站台', [7, 4, 22, 18], 0, [15, 12, 1], 21],
      ['open', '乘降口', [-17, 4, 18, 18], 0, [3, 8, 0], 18]
    ],
    clear: ['open'],
    watch: [0, 5, 7],
    routes: [
      ['main', 'fast', 'hall', 'open'],
      ['side', 'hide', 'hall', 'open']
    ]
  });
  const src =
    "function plan(api){for(const zone of ['hall','open'])api.compose([{zone,items:['s0','s1','s2'],pattern:'field',count:12}])}";
  const result = executeMapCodePlan(src, map, items, {
    scope: 'scene',
    promptMode: 'main',
    legacyApis: false,
    requestMode: 'generate',
    manduckIntent: '露天车站',
    levelDesign,
    spatialPolicy: 'diagnose'
  });
  const seats = applyMapOperations(map, result.operations).objects.filter((o) => /^s[0-2]$/.test(o.assetId ?? ''));
  expect(seats.length).toBeGreaterThanOrEqual(4);
  expect(seats.every((o) => o.transform.position[0] > -4)).toBe(true);
  expect(new Set(seats.map((o) => o.assetId))).toEqual(new Set(['s0', 's1']));
  for (const id of ['s0', 's1']) {
    const group = seats.filter((o) => o.assetId === id);
    expect(group.length).toBeGreaterThanOrEqual(2);
    expect([0, 2].some((axis) => new Set(group.map((o) => o.transform.position[axis])).size === 1)).toBe(true);
  }
});
