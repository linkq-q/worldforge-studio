import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createManduckPistes } from '../src/server/manduckTerrainSki';
import { crossesFloorBox } from '../src/server/manduckFurnish';
import { grovePlant } from '../src/server/manduckGrove';

it('reads a generated family key when the name and role alone cannot identify a tree',()=>{
  expect(grovePlant('庭院常青', ['role-anchor'], 'garden_tree')).toBe('tree');
  expect(grovePlant('室外遮荫', ['role-anchor'], 'shade-tree')).toBe('tree');
  expect(grovePlant('室外长椅', ['role-anchor'], 'tree-bench')).toBeUndefined();
  expect(grovePlant('林荫指引', [], 'tree-sign')).toBeUndefined();
});

const levelDesign = JSON.stringify({
  idea: '两坡夹松带',
  watch: [5, 6, 18],
  zones: [
    ['pine', '雪松岭', [0, 0, 42, 50], 4, [12, 18, 1], 24],
    ['lobby', '雪具所', [24, 0, 10, 40], 0.5, [8, 6, 1], 18]
  ],
  routes: [
    ['fast', 'fast', 'lobby', 'pine'],
    ['cove', 'hide', 'lobby', 'pine']
  ]
});
const forms = [
  {
    kind: 'run',
    id: 'main',
    ski: 'cruise',
    points: [
      [-5, 8, -20],
      [-4, 4, 1],
      [-5, 0.5, 21]
    ],
    width: 10
  },
  {
    kind: 'run',
    id: 'spur',
    ski: 'sport',
    points: [
      [10, 8, -20],
      [9, 4, 1],
      [11, 0.5, 21]
    ],
    width: 7
  }
];
const box = (id: string, y: number, width: number, height: number, depth: number) => ({
  id,
  transform: { pos: [0, y, 0] },
  mesh: { type: 'box', params: { width, height, depth } }
});
const trees: MapAsset[] = ['单干覆雪松', '高山云杉', '矮雪松', '厨房操作台'].map((name, i) => ({
  id: 'pine' + i,
  name,
  tags: [i === 3 ? 'host' : 'tree', 'repeatable'],
  mode: 'voxel',
  createdAt: 0,
  updatedAt: 0,
  prompt: name,
  modelJson: { nodes: [box('foot', 0.7, 0.38, 1.4, 0.38), box('leaves', 2.4, 2.5, 2.1, 2.5)] },
  colliderPlan: { version: 1, boxes: [], sourceMeshCount: 2, candidateCount: 2, fallbackUsed: false }
}));
it('accepts a single activity during first generation and diagnoses incomplete groups without losing earlier objects',()=>{
  const base=createEmptyMap('营地','camp',[60,16,60]);
  const one="{zone:'pine',pattern:'grove',items:['pine0'],count:4}";
  const run=(groups:string)=>executeMapCodePlan(`function plan(api){
    api.place({assetId:'pine3',position:[23,1]});
    api.compose(${groups});
    api.grass('unbounded',{preset:'meadow'});
  }`,base,trees,{requestMode:'generate',scope:'scene',legacyApis:false,promptMode:'main',levelDesign,manduckIntent:'营地'});
  const result=run(one);
  expect(result.diagnostics?.some(d=>d.message.includes('unbounded'))).toBe(true);
  expect(result.codePlan?.placementCount).toBeGreaterThan(1);
  expect(result.codePlan?.placementCount).toBe(run('['+one+']').codePlan?.placementCount);
  expect(run("{pattern:'grove',share:1}").codePlan?.placementCount).toBe(1);
  expect(()=>run('null')).toThrow('invalid_map_code_groups');
});
function draft(along: string | undefined, override?: string) {
  const base = createEmptyMap('雪场', 'ski', [60, 16, 60]);
  const code = `function plan(api){
    api.relief({baseY:.5,forms:${JSON.stringify(forms)}});
    ${override ?? ''}
    api.compose([{zone:'pine',pattern:'grove',along:${JSON.stringify(along)},count:10,items:['pine0','pine1','pine2','pine3']}]);
  }`;
  const s = executeMapCodePlan(code, base, trees, {
    requestMode: 'generate',
    scope: 'scene',
    legacyApis: false,
    promptMode: 'main',
    levelDesign,
    manduckIntent: '滑雪场',
    spatialPolicy: 'diagnose'
  });
  const map = applyMapOperations(base, s.operations);
  return { s, map, placed: map.objects.filter((o) => o.assetId?.startsWith('pine')) };
}
it('can scatter compatible foliage through a district without inventing a route',()=>{
  const {placed}=draft(undefined);
  expect(placed.length).toBeGreaterThanOrEqual(3);
  expect(placed.every(o=>o.assetId!=='pine3')).toBe(true);
  for (const axis of [0,2]) expect(new Set(placed.map(o=>o.transform.position[axis].toFixed(1))).size).toBeGreaterThan(2);
});
it('uses the named piste, checks both shoulders and never substitutes a worktable for foliage', () => {
  const { placed } = draft('main');
  expect(placed.length).toBeGreaterThanOrEqual(3);
  const runs = createManduckPistes();
  runs.capture(forms);
  for (const o of placed) {
    const [x, , z] = o.transform.position;
    expect(o.assetId).not.toBe('pine3');
    expect(Math.abs(x + 4.5)).toBeLessThanOrEqual(14);
    const yaw = o.transform.rotation[1],
      extent = 1.25 * (Math.abs(Math.sin(yaw)) + Math.abs(Math.cos(yaw)));
    for (const { width, points } of runs.reservations())
      for (let i = 1; i < points.length; i++) {
        expect(crossesFloorBox(x, z, extent + width / 2, extent + width / 2, points[i - 1], points[i])).toBe(false);
      }
  }
});
it('follows an explicitly painted path and leaves its width free, rejecting ambiguous references', () => {
  const trail = "api.surface({id:'trail',surface:'soil',region:{kind:'path',points:[[-17,-19],[-17,19]],width:3}});";
  const { placed } = draft('trail', trail);
  expect(placed.length).toBeGreaterThan(0);
  for (const tree of placed) {
    const offset = Math.abs(tree.transform.position[0] + 17);
    expect(offset).toBeGreaterThan(1.5);
    expect(offset).toBeLessThan(12);
  }
  expect(draft('trail', trail + "api.route({id:'trail',points:[[-24,2],[24,2]],width:2,surface:'none'})").placed).toEqual([]);
  expect(draft('trail', "api.surface({id:'trail',surface:'soil',region:{kind:'circle',x:0,z:0,radius:6}})").placed).toEqual([]);
});
it('does not scatter a grove after an unknown reference, or pick a similarly named existing axis', () => {
  const bad = draft('main2');
  expect(bad.placed).toEqual([]);
  expect(bad.s.diagnostics?.some((d) => d.message.includes('林带'))).toBe(true);
  expect(draft('main', "api.route({id:'main',points:[[-24,2],[24,2]],width:2,surface:'none'})").placed).toEqual([]);
});
