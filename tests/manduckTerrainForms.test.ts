import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { buildEditableMapGroup } from '../src/client/mapRenderer';
import { manduckRelief, manduckTerrainBrief } from '../src/server/manduckTerrain';
import { createEmptyMap, createMapObject, getPlayerSupportHeightForMap, getTerrainCliffAabbs, getMapCollisionBake, movePlayerPositionForMap, sampleTerrainHeight, type EditableMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';

function blank() {
  const map = createEmptyMap('场地', 'test', [60, 16, 60]);
  map.terrain.style = 'terrace';
  return map;
}


// The actual movement sweep can reject individual uphill components even
// when an average incline looks fine. Verify both directions on bare ground.
function expectWalkBothWays(map: EditableMap, path: [number, number][]) {
  map.playerHeight = 1.8;
  map.playerRadius = .45;
  const bake = getMapCollisionBake(map);
  for (const line of [path, path.slice().reverse()]) {
    const [x, z] = line[0];
    let position: [number, number, number] = [x, sampleTerrainHeight(map, x, z), z];
    for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1], [u, v] = line[i];
      const steps = Math.ceil(Math.hypot(u - a, v - b) / .1);
      for (let j = 0; j < steps; j++)
        position = movePlayerPositionForMap(position, [(u - a) / steps, 0, (v - b) / steps], map, bake);
      expect(Math.hypot(position[0] - u, position[2] - v)).toBeLessThan(1e-6);
    }
  }
}

async function verifySurface(map: EditableMap, points: [number, number][]) {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
  try {
    const rendered = await buildEditableMapGroup(map, {
      terrainOnly: true, terrainTextureSize: 32, terrainBorderSides: false, oceanCoast: false
    });
    try {
      const terrain = rendered.group.getObjectByName('terrain') as THREE.Mesh;
      for (const [x, z] of points) {
        const ray = new THREE.Raycaster(new THREE.Vector3(x, 20, z), new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObject(terrain)[0];
        expect(Math.abs(hit.point.y - getPlayerSupportHeightForMap([x, 0, z], map))).toBeLessThan(.04);
      }
    } finally { rendered.dispose(); }
  } finally { vi.unstubAllGlobals(); }
}

it('原生连续地形的渲染三角面、玩家支撑与落地对象共用同一高度场', async () => {
  const map = blank();
  const { resolutionX, resolutionZ } = map.terrain;
  const heights = map.terrain.heights.map((_, i) => 1.5 + 9 * Math.max(0, 1 - Math.floor(i / resolutionX) / 30));
  const house = createMapObject('站房', 'house');
  house.transform.position = [3, 0, 0];
  map.objects = [house];
  const next = applyMapOperations(map, [{ type: 'terrain.set', terrain: { resolutionX, resolutionZ, heights } }]);
  expect(next.terrain.style).toBeUndefined();
  expect(next.objects[0].transform.position[1]).toBeCloseTo(4.5);
  await verifySurface(next, [[0, 0], [-2.17, 5.63], [11.1, -11.21]]);
});

const mountain = {
  baseY: 1.5, forms: [
    { kind: 'ridge', points: [[-22, 10.5, -21], [0, 10.5, -22], [20, 9, -18]], width: 32 },
    { kind: 'run', points: [[0, 10.5, -22], [12, 5.5, -4], [21, 1.5, 18]], width: 8 }
  ]
};
const bowl = { baseY: 2.5, forms: [{ kind: 'bowl', center: [1, 0], size: [28, 24], y: .5 }] };

it('按绝对标高生成连续山脊和转弯雪道，宽顶站房四角落位，纵坡不反爬', async () => {
  const map = blank();
  const original = structuredClone(map);
  const op = manduckRelief(map, mountain, '高山滑雪场');
  const next = applyMapOperations(map, [op]);
  expect(map).toEqual(original);
  expect(next.terrain.style).toBeUndefined();
  for (const x of [-26, -18]) for (const z of [-24, -18])
    expect(sampleTerrainHeight(next, x, z)).toBeCloseTo(10.5);
  const stations: [number, number][] = [[-22,-21]];
  const points = mountain.forms[1].points;
  for (let j = 1; j < points.length; j++) {
    const [x, y, z] = points[j - 1], [u, h, v] = points[j];
    let last = y;
    for (let i = 0; i <= 40; i++) {
      const a = x + (u - x) * i / 40, b = z + (v - z) * i / 40;
      const current = sampleTerrainHeight(next, a, b);
      expect(current - last).toBeLessThan(.05);
      expect(last - current).toBeLessThan(Math.hypot(u - x, v - z) / 40 * .58);
      if (i % 5 === 0) stations.push([a, b]);
      last = current;
    }
    expect(Math.abs(last - h)).toBeLessThan(.15);
  }
  await verifySurface(next, stations);
});

it('连续碗池保留平底、弧壁和未触及的边缘，层高没有量化为三档', async () => {
  const map = applyMapOperations(blank(), [manduckRelief(blank(), bowl, '滑板碗池')]);
  expectWalkBothWays(map, [[1, 22], [1, 0], [0, -22]]);
  const profile = Array.from({ length: 18 }, (_, i) => sampleTerrainHeight(map, 1 + i, 0));
  expect(profile[0]).toBeCloseTo(.5);
  expect(profile[2]).toBeCloseTo(.5);
  expect(profile[16]).toBeCloseTo(2.5);
  expect(new Set(profile.map(h => h.toFixed(2))).size).toBeGreaterThan(8);
  expect(profile.every((v, i) => !i || (v >= profile[i - 1] && v - profile[i - 1] < .45))).toBe(true);
  await verifySurface(map, [[1, 0], [6.22, 2.31], [8.55, -3.21], [12.6, -1.83]]);
});

it('只接受首次空白室外场地上的显式造型，保护既有地形、水岸和用户约束', () => {
  expect(() => manduckRelief(blank(), bowl)).toThrow();
  for (const intent of ['地面必须全平', '保留原地形', '只用台阶地形'])
    expect(() => manduckRelief(blank(), bowl, intent)).toThrow();
  for (const change of ['height', 'water', 'object', 'room']) {
    const map = blank();
    if (change === 'height') map.terrain.heights[50] = 1;
    if (change === 'water') map.waterBodies.push({
      id: 'river', type: 'river', name: '河', level: 1, width: 10, depth: 2, points: [[-25, 8], [25, 9]]
    });
    if (change === 'object') map.objects.push(createMapObject('站房'));
    if (change === 'room') map.sceneMode = 'indoor';
    const before = structuredClone(map);
    expect(() => manduckRelief(map, bowl, '')).toThrow();
    expect(map).toEqual(before);
  }
  for (const form of [{ ...bowl.forms[0], y: 18 }, { ...mountain.forms[0], width: -3 },
    { kind: 'run', points: [[0, 1, 0], [0, 4, 0]], width: 4 }])
    expect(() => manduckRelief(blank(), { forms: [form] }, '')).toThrow();
});

it('策划可表达空间意图，具体工具示例仅传给布局', () => {
  expect(manduckTerrainBrief(blank(), '高山雪道', 'plan')).not.toContain('api.');
  expect(manduckTerrainBrief(blank(), '高山雪道')).toContain('forms');
  expect(manduckTerrainBrief(blank(), '滑板公园')).toContain('bowl');
  expect(manduckTerrainBrief(blank(), '明确要求平地')).not.toContain('forms');
});

it('新稿台地抵地图边缘时不留一排零高度悬崖，历史脚本与已画水岸不变', () => {
  const map = blank();
  const input = { baseY: .5, shelves: [
    { y: 10.5, region: { kind: 'polygon', points: [[-30,-30],[30,-30],[30,-10],[-30,-10]] } }
  ] };
  const prior = manduckRelief(map, input).terrain;
  const next = manduckRelief(map, input, '高地').terrain;
  expect(next.heights.slice(0, next.resolutionX).every(h => h === 10)).toBe(true);
  expect(next.heights[next.resolutionX * 4]).toBe(10);
  expect(next.heights[next.resolutionX * 17]).toBe(0);
  expect(prior.heights[0]).toBe(0);
  map.waterBodies.push({ id:'lake', name:'湖面', type:'lake', width:1, depth:2, level:.5,
    points:[[-30,-30],[-20,-30],[-20,-20],[-30,-20]] });
  expect(manduckRelief(map, input, '高地').terrain).toEqual(prior);
});

it('有足够坡长时，出发门两侧站脚保留缓顶，不把出发线直接切成斜坡', () => {
  const map = blank();
  const input = { baseY: 1.5, forms: [
    { kind: 'ridge', points: [[-22, 10.5, -21], [0, 10.5, -22], [20, 9, -18]], width: 40 },
    { kind: 'ridge', points: [[-18, 6.5, -3], [-9, 6.5, -2]], width: 22 },
    { kind: 'run', points: [[3, 10.5, -18.1], [12, 5.5, -4], [21, 1.5, 18]], width: 8 }
  ] };
  const next = applyMapOperations(map, [manduckRelief(map, input, '山顶赛道')]);
  expectWalkBothWays(next, [[0, -22], [12, -4], [21, 18]]);
  expect(getTerrainCliffAabbs(next)).toHaveLength(0);
  // The maximum difference between triangle interpolation and a bilinear
  // height cell is one quarter of the difference between its two diagonals.
  const { heights: h, resolutionX: n } = next.terrain;
  let worst = 0;
  for (let i = 0; i < h.length - n; i++) if (i % n !== n - 1)
    worst = Math.max(worst, Math.abs(h[i] + h[i + n + 1] - h[i + 1] - h[i + n]) / 4);
  expect(worst).toBeLessThan(.04);
  const top = sampleTerrainHeight(next, 3, -18.1);
  for (const x of [-1, 7]) for (const z of [-21, -15.1])
    expect(Math.abs(sampleTerrainHeight(next, x, z) - top)).toBeLessThan(.08);
});

it('同一场地的 13 点与 14 点长赛道不应导致整片山脊回退，也不能截断终点', () => {
  const map = blank();
  const race = Array.from({length:13}, (_,i) => [-24 + i * 4, 8.5 - i * .5, 0]);
  const forest = Array.from({length:14}, (_,i) => [-24 + i * 3.6, 1.5 + i * .5, 18]);
  const forms = [
    {kind:'ridge', points:[[-24,10.5,-18],[24,10.5,-18]], width:14},
    {kind:'run', points:race, width:5},
    {kind:'run', points:forest, width:4}
  ];
  const next = applyMapOperations(map, [manduckRelief(map, {baseY:.5, forms}, '山地自行车赛')]);
  expect(next.terrain.style).toBeUndefined();
  expect(sampleTerrainHeight(next, 0, -18)).toBeCloseTo(10.5, 2);
  expect(sampleTerrainHeight(next, 24, 0)).toBeCloseTo(2.5, 2);
  expect(sampleTerrainHeight(next, 22.8, 18)).toBeCloseTo(8, 2);
  forest[13] = [31, 8, 18];
  expect(() => manduckRelief(map, {forms}, '山地自行车赛')).toThrow('relief_invalid_axis_point');
});

it('连续地形共享原有 132 段预算，过长输入仍在采样前拒绝', () => {
  const forms = Array.from({length:12}, () => ({
    kind:'run', width:4, points:Array.from({length:12}, (_,i)=>[-18+i*3, 5.5, 0])
  }));
  expect(() => manduckRelief(blank(), {forms}, '山地赛道')).not.toThrow();
  forms[0].points.push([18,5.5,0]);
  expect(() => manduckRelief(blank(), {forms}, '山地赛道')).toThrow('relief_too_many_axis_segments');
});

it('后续谷底宽赛道的过渡坡不能抹平已有高区净宽和观察位', () => {
  const map = blank();
  const upper = {kind:'run', width:8, points:[[-22,8.5,-8],[22,8.5,-8]]};
  const lower = {kind:'run', width:13, points:[[-22,.5,12],[22,.5,12]]};
  const next = applyMapOperations(map, [manduckRelief(map, {forms:[upper,lower]}, '山地自行车赛')]);
  for (const z of [-11.4,-8,-4.2]) expect(sampleTerrainHeight(next,0,z)).toBeCloseTo(8.5, 2);
  expect(sampleTerrainHeight(next,0,12)).toBeCloseTo(.5, 2);
  const profile = Array.from({length:34}, (_,j)=>sampleTerrainHeight(next,0,-7.8+j*.6));
  for(let i=1;i<profile.length;i++) expect(Math.abs(profile[i]-profile[i-1])).toBeLessThan(.76);
});

it('两条坡道真实交汇时保留后画的中线，接入宽度内平滑过渡', () => {
  const map = blank();
  const forms = [
    {kind:'run', width:8, points:[[-20,7.5,0],[20,7.5,0]]},
    {kind:'run', width:12, points:[[0,6.5,-20],[0,6.5,20]]}
  ];
  const crossed = applyMapOperations(map, [manduckRelief(map,{forms},'交叉坡道')]);
  expect(sampleTerrainHeight(crossed,0,0)).toBeCloseTo(6.5, 3);
  expect(sampleTerrainHeight(crossed,6,0)).toBeCloseTo(7.5, 3);
  const values=Array.from({length:11},(_,i)=>sampleTerrainHeight(crossed,i*.6,0));
  for(let i=1;i<values.length;i++) expect(Math.abs(values[i]-values[i-1])).toBeLessThan(.16);
});

it('共用缓坡的厘米级标高差仍按原地形柔和过渡，避免牵动邻接建筑选址', () => {
  const map = blank();
  const forms = [
    { kind: 'run', width: 10, points: [[-18,2.5,0],[18,2.5,0]] },
    { kind: 'run', width: 10, points: [[-18,2.46,10],[18,2.46,10]] }
  ];
  const next = applyMapOperations(map, [manduckRelief(map, { forms }, '丘陵农场')]);
  // At z=0 the second run's shoulder has 20/27 influence.
  expect(sampleTerrainHeight(next, 0, 0)).toBeCloseTo(2.5 - .04 * 20 / 27, 2);
});

it('sizes the bank from the short span while respecting explicit bowl bottom levels',()=>{
  function make(size:number[],y?:number){
    const op=manduckRelief(blank(),{baseY:.5,forms:[{kind:'bowl',profile:'bank',center:[0,0],size,y}]},'滑板公园');
    return applyMapOperations(blank(),[op]);
  }
  const s=make([30,20]);
  expectWalkBothWays(s,[[-17,0],[0,0],[17,0]]);
  expect(sampleTerrainHeight(s,0,0)).toBeCloseTo(-3.5);
  expect(sampleTerrainHeight(s,4,0)).toBeCloseTo(-3.5,1);
  expect(sampleTerrainHeight(s,0,9)).toBeGreaterThan(-1.4);
  expect(sampleTerrainHeight(s,0,11)).toBeCloseTo(.5);
  expect(sampleTerrainHeight(make([14,10]),0,0)).toBeCloseTo(-1.5);
  expect(sampleTerrainHeight(make([20,18],-2),0,0)).toBeCloseTo(-2);
});
