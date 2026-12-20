import { expect, it } from 'vitest';
import { furnishZone, type FloorBox } from '../src/server/manduckFurnish';
import { compileManduckSpace } from '../src/server/manduckSpace';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

function unit(id: string, name: string, w: number, h: number, d: number, tags: string[]): MapAsset {
  return {
    id,
    name,
    prompt: name,
    tags,
    createdAt: 1,
    updatedAt: 1,
    mode: 'voxel',
    modelJson: { nodes: [{ id: 'unit', mesh: { type: 'box', params: { width: w, height: h, depth: d } } }] },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
  };
}
const stock = [
  unit('pew', '旁听排椅', 4, 1.3, 1.6, ['role-host']),
  unit('sign', '独立灯牌', 3, 1.6, 1.6, ['role-screen']),
  unit('bar', '工作台', 3, 1, 1.8, ['role-host']),
  unit('chair', '红椅', 0.65, 0.9, 0.58, ['role-seat']),
  unit('show', '休息区', 3.2, 1, 1.8, ['role-host']),
  unit('car', '厢式卡车', 4.1, 2, 2.2, ['role-host', 'repeatable']),
  unit('big', '开放工棚', 7.6, 3.5, 5.2, ['role-screen']),
  unit('rare', '旧印刷机', 3.1, 1.9, 1.8, ['role-host', 'rare']),
  unit('bank', '举旗看台', 4.3, 3.2, 2.3, ['role-screen'])
];
type Group = Record<string, unknown>;
function run(group: Group, outdoor = false, budget = [20, 13, 1], options: Record<string, unknown> = {}) {
  const size: [number, number, number] = outdoor ? [60, 16, 60] : [60, 13.5, 28.32];
  const map = createEmptyMap('场馆', 'spec', size, 'voxel', outdoor ? 'outdoor' : 'indoor', outdoor ? undefined : size);
  map.seed = 12;
  const levelDesign = JSON.stringify({
    idea: '面向焦点',
    zones: [
      ['z', '活动区', [-9, 0, 32, 22], 0, budget, 22],
      ['v', '主舞台', [18, 0, 16, 22], 0, [6, 4, 0], 18]
    ],
    clear: ['v'],
    watch: [24, 0, 8],
    routes: [
      ['rush', 'fast', 'z', 'v'],
      ['back', 'hide', 'z', 'v']
    ]
  });
  const src =
    'function plan(api){api.compose(' + JSON.stringify([{ zone: 'z', pattern: 'aisle', count: 12, ...group }]) + ')}';
  const result = executeMapCodePlan(src, map, stock, {
    scope: 'scene',
    promptMode: 'main',
    legacyApis: false,
    requestMode: 'generate',
    manduckIntent: '展会',
    levelDesign,
    spatialPolicy: 'diagnose',
    ...options
  });
  const placed = applyMapOperations({ ...map, assets: stock }, result.operations).objects.filter((o) =>
    stock.some((a) => a.id === o.assetId)
  );
  return (id: string) => placed.filter((o) => o.assetId === id);
}
it.each(['pew', 'bank'])('recognizes a repeated viewing front %s even among unrelated alternatives', (id) => {
  const result = run({ face: 'v', signature: id, items: [id, 'sign', 'bar', 'show'] });
  const seats = result(id);
  expect(seats.length).toBeGreaterThanOrEqual(6);
  expect(seats.length).toBeGreaterThan(result('sign').length + result('bar').length + result('show').length);
  for (const s of seats) expect(s.transform.rotation[1]).toBeCloseTo(Math.PI / 2);
  const axis = seats.map((s) => s.transform.position[0].toFixed(1));
  const rows = new Set(axis);
  const columns = new Set(seats.map((s) => s.transform.position[2].toFixed(1)));
  expect(rows.size).toBeGreaterThanOrEqual(2);
  expect(columns.size).toBeGreaterThanOrEqual(2);
  expect(rows.size * columns.size).toBe(seats.length);
});
it('reserves multi-column seating around an offset through aisle before scattering accessories', () => {
  const size: [number, number, number] = [60, 13.5, 28.32];
  const map = createEmptyMap('听讲厅', 'spec', size, 'voxel', 'indoor', size);
  const zone: ManduckZone = {
    id: 'a',
    name: '坐席',
    x: -2,
    z: 5.16,
    width: 28,
    depth: 18,
    y: 0,
    target: [20, 8, 0],
    cover: 0.13
  };
  map.guides = [
    {
      id: 'axis',
      name: '过厅',
      curve: 'polyline',
      tags: [],
      closed: false,
      width: 2.4,
      points: [
        [-21, 4.5],
        [18, 4.5]
      ]
    }
  ];
  const space = compileManduckSpace(
    { idea: '活动', zones: [zone], routes: [], ignoredRoutes: [], watch: [-21, 0, 4.5] },
    'indoor'
  );
  const work: FloorBox[] = [];
  const seats = furnishZone(
    map,
    zone,
    [{ assetId: 'seat', role: 'host', signature: true, series: true, spacing: 0, dimensions: [4.15, 1.3, 1.68] }],
    [],
    'island',
    9,
    0,
    [-21, 4.5],
    0,
    (b) => work.push(b),
    undefined,
    { explicitCount: true, physical: [], space, face: [26, 0], limitRepeats: true }
  );
  expect(seats.length).toBeGreaterThanOrEqual(6);
  const rows = new Set(seats.map((s) => s.position[0]));
  const columns = new Set(seats.map((s) => s.position[1]));
  expect(columns.size).toBeGreaterThanOrEqual(2);
  expect(rows.size).toBeGreaterThanOrEqual(2);
  expect(rows.size * columns.size).toBe(seats.length);
  expect(seats.every((s) => Math.abs(s.position[1] - 4.5) > 3.27)).toBe(true);
  expect(work.length).toBeGreaterThanOrEqual(seats.length);
});
it.each([true, false])('makes the selected workstation repeat with matching seats, outdoor=%s', (outdoor) => {
  const result = run({ series: true, signature: 'bar', sets: [{ host: 'bar', companions: ['chair'] }] }, outdoor);
  expect(result('bar').length).toBeGreaterThanOrEqual(6);
  expect(result('chair').length).toBeGreaterThanOrEqual(result('bar').length);
  for (const desk of result('bar')) {
    const [x, , z] = desk.transform.position;
    expect(
      result('chair').some((s) => Math.hypot(x - s.transform.position[0], z - s.transform.position[2]) < 2.5)
    ).toBe(true);
  }
  for (const seat of result('chair')) {
    const [x, , z] = seat.transform.position;
    expect(result('bar').some((s) => Math.hypot(x - s.transform.position[0], z - s.transform.position[2]) < 2.5)).toBe(
      true
    );
  }
});
it('keeps distinctive equipment, vehicles and the explicit uniqueness list protected', () => {
  const repeated = (id: string, options = {}) =>
    run({ series: true, signature: id, items: [id] }, true, undefined, options)(id);
  expect(repeated('car').length).toBeLessThanOrEqual(1);
  expect(repeated('rare').length).toBeLessThanOrEqual(2);
  expect(repeated('bar', { uniqueObjects: ['工作台'] })).toHaveLength(1);
  expect(run({ signature: 'sign', items: ['sign'], face: 'v' })('sign').length).toBeLessThanOrEqual(2);
});
it('uses a real wide shell as a secondary outdoor mass when budgeted, never scales the counter', () => {
  const result = run({ signature: 'bar', items: ['bar', 'big', 'show'] }, true);
  expect(result('big')).toHaveLength(1);
  expect(result('bar').length).toBeGreaterThan(0);
  for (const s of result('bar')) expect(s.transform.scale).toEqual([1, 1, 1]);
  expect(run({ signature: 'bar', items: ['bar', 'big'] }, true, [10, 8, 0])('big')).toHaveLength(0);
});
