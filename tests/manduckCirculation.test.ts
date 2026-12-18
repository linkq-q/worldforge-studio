import { expect, it } from 'vitest';
import { createEmptyMap, type EditableMap, type MapAsset } from '../src/shared/map';
import { measureManduckPlan, parseManduckPlan } from '../src/shared/manduckPlan';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import type { Vec3 } from '../src/shared/protocol';

function fixture() {
  const map = createEmptyMap('路径取证', 'test', [26, 12, 24]);
  const plan = parseManduckPlan(
    JSON.stringify({
      idea: '两条路线',
      zones: [
        ['a', '入口', -8, 0, 6, 6, 0, 0, 0, 0, 0],
        ['b', '门厅', 8, 0, 6, 6, 0, 0, 0, 0, 0]
      ],
      routes: [
        ['main', 'fast', 'a', 'b'],
        ['back', 'hide', 'a', 'b']
      ],
      watch: [0, 0, -4]
    })
  )!;
  map.guides = [
    {
      id: 'main',
      name: 'main',
      points: [
        [-8, 0],
        [8, 0]
      ],
      width: 2,
      curve: 'polyline',
      closed: false,
      tags: []
    },
    {
      id: 'back',
      name: 'back',
      points: [
        [-8, 0],
        [-8, 5],
        [8, 5],
        [8, 0]
      ],
      width: 2,
      curve: 'polyline',
      closed: false,
      tags: []
    }
  ];
  return { map, plan, read: () => measureManduckPlan(map, plan).circulation! };
}

function slab(map: EditableMap, position: Vec3, size: Vec3, tags: string[] = []) {
  const id = 'part' + map.objects.length;
  const asset: MapAsset = {
    id,
    name: id,
    mode: 'voxel',
    modelJson: {},
    prompt: id,
    tags,
    createdAt: 1,
    updatedAt: 1,
    colliderPlan: {
      version: 1,
      boxes: [{ min: [-size[0] / 2, 0, -size[2] / 2], max: [size[0] / 2, size[1], size[2] / 2] }],
      sourceMeshCount: 1,
      candidateCount: 1,
      fallbackUsed: false
    }
  };
  (map.assets ??= []).push(asset);
  const instance: EditableMap['objects'][number] = {
    id,
    name: id,
    assetId: id,
    visible: true,
    locked: false,
    parentId: null,
    transform: { position, scale: [1, 1, 1], size: [1, 1, 1], rotation: [0, 0, 0] }
  };
  map.objects.push(instance);
  return instance;
}

it('finds a local standing detour without changing the planned endpoints or the map', () => {
  const { map, read } = fixture();
  slab(map, [0, 0, 0], [2, 2, 1.6]);
  const before = JSON.stringify(map);
  const result = read(),
    route = result.routes[0];
  expect(route.state).toBe('candidate');
  expect(route.path.some((p) => Math.abs(p[2]) >= 1.25)).toBe(true);
  expect(route.planned.every((p) => p[2] === 0)).toBe(true);
  expect(route.visible).toHaveLength(route.path.length);
  expect(result.comparisons[0].sameEnds).toBe(true);
  expect(JSON.stringify(map)).toEqual(before);
});

it('keeps exhausted corridor searches unknown, with a local witness, and distinguishes impossible endpoints', () => {
  const { map, read } = fixture();
  slab(map, [0, 0, 0], [0.02, 2, 8]);
  const trace = read().routes[0];
  expect(trace.state).toBe('unknown');
  expect(trace.issue?.objectId).toBe('part0');
  expect(trace.exposed).toBeUndefined();
  map.guides[0].points[0][0] = -13;
  expect(read().routes[0].state).toBe('blocked');
});

it('does not use floating or obstructed observers for a risk comparison', () => {
  const { map, plan, read } = fixture();
  plan.watch[1] = 2;
  expect(read().watch.valid).toBe(false);
  expect(read().routes[0].visible).toEqual([]);
  expect(read().comparisons[0].inverted).toBeUndefined();
  plan.watch[1] = 0;
  slab(map, [0, 1.68, -4], [2, 0.3, 2]);
  expect(read().watch.valid).toBe(false);
});

it('separates upper and lower routes on a tagged standalone slab and permits descent only', () => {
  const { map, plan, read } = fixture();
  map.sceneMode = 'indoor';
  map.room = { position: [0, 0, 0], size: [24, 9, 22], wallThickness: 0.16, openings: [] };
  slab(map, [-5, 2.75, 0], [10, 0.25, 4], ['slot:deck']);
  plan.watch = [-8, 3, 1];
  expect(read().watch.valid).toBe(true);
  expect(read().routes[0].path.every((p) => p[1] === 0)).toBe(true);
  plan.zones[0].y = 3;
  const trace = read().routes[0];
  expect(trace.state).toBe('candidate');
  expect(trace.path[0][1]).toBe(3);
  expect(trace.path.at(-1)?.[1]).toBe(0);
  map.guides[0].points.reverse();
  plan.routes[0] = { ...plan.routes[0], from: 'b', to: 'a' };
  expect(read().routes[0].state).toBe('unknown');
});

it('preserves continuous flight and upper landing between the two layers', () => {
  const { map, plan, read } = fixture();
  const flight = slab(map, [0, 0, 0], [8, 3, 3]);
  flight.foundation = normalizeMapFoundation({
    shape: 'rounded-rectangle',
    top: 'steps',
    walkSurface: 'continuous',
    width: 8,
    depth: 3,
    stepCount: 11,
    stepHeight: 0.3,
    slopeDirection: Math.PI / 2,
    cornerRadius: 0
  });
  const deck = slab(map, [7, 3, 0], [6, 0.25, 4]);
  deck.foundation = normalizeMapFoundation({
    shape: 'rounded-rectangle',
    support: 'deck',
    width: 6,
    depth: 4,
    posts: 'none',
    cornerRadius: 0
  });
  plan.zones[1].y = 3;
  expect(read().routes[0].state).toBe('candidate');
  expect(read().routes[0].path.at(-1)?.[1]).toBeCloseTo(3);
});

it('requires ordered via zones including their level even when endpoints are correct', () => {
  const { plan, read } = fixture();
  const [a, b] = plan.zones;
  plan.zones.push({ ...a, id: 'c', x: -3, width: 2 }, { ...b, id: 'd', x: 3, width: 2 });
  plan.routes[0].via = ['c', 'd'];
  expect(read().routes[0].state).toBe('candidate');
  plan.routes[0].via.reverse();
  expect(read().routes[0].issue?.reason).toContain('必经');
  plan.routes[0].via.reverse();
  plan.zones[3].y = 3;
  expect(read().routes[0].state).toBe('unknown');
  expect(read().routes[0].exposed).toBeUndefined();
});

it('does not infer an exposure trade-off from shifted starts or regard equal visibility as more exposed', () => {
  const { map, read } = fixture();
  expect(read().comparisons[0]).toMatchObject({ sameEnds: true, inverted: false });
  map.guides[1].points[0][0] += 2;
  expect(read().comparisons[0].sameEnds).toBe(false);
  expect(read().comparisons[0].inverted).toBeUndefined();
});

it('marks a cut route starting far from the observer without turning it into a hard blockage', () => {
  const { map, plan } = fixture();
  plan.routes[1].kind = 'cut';
  const result = measureManduckPlan(map, plan);
  expect(result.findings.join('')).toContain('拦截起点');
  expect(result.circulation.routes[1].state).toBe('candidate');
});

it('measures indoor furnishing and eye obstruction at each planned floor separately', () => {
  const map = createEmptyMap('夹层', 'test', [26,12,24], 'voxel', 'indoor', [26,12,24]);
  const { plan } = fixture();
  plan.zones[1] = {...plan.zones[0], id:'b', name:'楼上', y:3};
  slab(map, [-8,3,0], [4,2.4,4]);
  const [lower, upper] = measureManduckPlan(map,plan).zones;
  expect(lower.coverage).toBe(0);
  expect(lower.eyeCoverage).toBe(0);
  expect(upper.coverage).toBeGreaterThan(0);
  expect(upper.eyeCoverage).toBeGreaterThan(0);
});
