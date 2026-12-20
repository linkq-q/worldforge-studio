import { expect, it } from 'vitest';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';

import { activityGround } from '../src/server/manduckOutdoor';

it('reserves moving terrain only in sport districts, including curves and rotated footprint margins',()=>{
  const inputs={baseY:3.5,forms:[{kind:'run',width:8,points:[[-20,7,-10],[0,4,-10],[0,1.5,12]]},
    {kind:'bowl',center:[-12,8],size:[16,10],y:.5}]};
  const sport=activityGround(inputs,'山地滑雪')!;
  expect(sport.reserveSurface(-8,-7,.4,1.2)).toBe(true);
  expect(sport.reserveSurface(.1,9,.3,.2)).toBe(true);
  expect(sport.reserveSurface(5,9,1,1)).toBe(false);
  expect(sport.reserveSurface(-12,7,.5,.5)).toBe(true);
  expect(sport.apron({x:-12,z:8,y:.5})).toBe(3.5);
  expect(sport.apron({x:-12,z:8,y:7.5})).toBeUndefined();
  expect(sport.apron({x:12,z:8,y:.5})).toBeUndefined();
  expect(activityGround(inputs,'低洼花园')).toBeUndefined();
});

const zone: ManduckZone = {
  id: 'a', name: '缓台', x: 0, z: 0, width: 26, depth: 18, y: 2, target: [12, 8, 0], cover: .3
};
const host: Furnishing = { assetId: 'cart', dimensions: [2.4, 1.6, 2.4], role: 'host' };
const planned = { explicitCount: true, limitRepeats: true };

function setting(height: (x:number) => number) {
  const map = createEmptyMap('郊野', 'test', [40, 12, 32], 'voxel', 'outdoor');
  map.seed = 19;
  const { heights, resolutionX } = map.terrain;
  for (let i = 0; i < heights.length; i++) {
    heights[i] = height(40 * ((i % resolutionX) / (resolutionX - 1) - .5));
  }
  return map;
}
const narrow = (): FloorBox[] => [{ x: -4, z: 0, dx: 9, dz: 9 }];

it('admits the far shelf of a continuous outdoor incline, without changing its local grade or crossing a zone boundary', () => {
  const map = setting(x => 3 + Math.max(0, Math.min(.9, x * .18)));
  const boxes = narrow();
  const sites = furnishZone(map, zone, [host], boxes, 'yard', 3, 0, [-18, 0], 0, undefined, undefined, planned);
  expect(sites).toHaveLength(3);
  for (const {x,z,dx,dz} of boxes.slice(1)) {
    expect(x - dx).toBeGreaterThan(5);
    expect(x + dx).toBeLessThanOrEqual(13);
    const y = sampleTerrainHeight(map, x, z);
    expect(y).toBeGreaterThan(zone.y + 1.25);
    for (const i of [-dx, dx]) for (const j of [-dz, dz])
      expect(Math.abs(y - sampleTerrainHeight(map, x + i, z + j))).toBeLessThanOrEqual(.32);
  }
  expect(furnishZone(map, zone, [host], narrow(), 'yard', 3, 0)).toEqual([]);
});

it('does not carry a group across a cliff, onto a slope or down from an unbuilt upper level', () => {
  for (const [map,y] of [
    [setting(x => x < 3 ? 2.9 : 4), 2],
    [setting(x => 3 + x * .31), 3.8],
    [setting(() => 2), 4]
  ] as const) {
    expect(furnishZone(map, { ...zone, y }, [host], narrow(), 'yard', 3, 0, [-18,0], 0,
      undefined, undefined, planned)).toEqual([]);
  }
});

it('finds a second-choice real island in a narrow pocket only with the full 1.2 m work side', () => {
  const map = setting(() => 2);
  const spaces = (left:number): FloorBox[] => [
    { x: 0, z: 6.39, dx: 13, dz: 5 }, { x: 0, z: -6.39, dx: 13, dz: 5 },
    { x: 7.39, z: 0, dx: 6, dz: 9 }, { x: -6-left, z: 0, dx: 6, dz: 9 }
  ];
  const options: Furnishing[] = [
    { ...host, assetId: 'display', signature: true, dimensions: [3,2,3] }, host,
    { assetId:'cup', dimensions:[.5,.5,.5], role:'detail' }
  ];
  const work: FloorBox[] = [];
  const run = (left:number) => furnishZone(map, zone, options, spaces(left), 'island', 2, 0, [-18,0], 0,
    b => work.push(b), undefined, planned);
  expect(run(2.59).map(s => s.assetId)).toEqual(['cart']);
  expect(work).toHaveLength(1);
  expect(work[0].dx).toBeCloseTo(.6);
  expect(run(2.39)).toEqual([]);
});

it('pairs planting rows from the supplied set, keeps a clear aisle and respects stock', () => {
  const map = setting(() => 2);
  const rows: Furnishing[] = ['fruit','vine'].map((assetId,i) => ({
    assetId, spacing: 0, planting: true, dimensions: [2,1.1,3.6], signature: i === 0, remaining: 2
  }));
  const sites = furnishZone(map, zone, rows, [], 'aisle', 7, 0, [-18,0], 0, undefined, undefined, planned);
  expect(sites.map(s => s.assetId).sort()).toEqual(['fruit','fruit','vine','vine']);
  for (const s of sites) {
    expect(Math.abs(Math.sin(2*s.rotationY))).toBeLessThan(.001);
    expect(Math.abs(s.position[0])).toBeGreaterThanOrEqual(2);
    expect(sites.some(t => s !== t && Math.abs(s.position[1]-t.position[1]) < .1 &&
      Math.abs(s.position[0]-t.position[0]) < 2.6)).toBe(true);
  }
});

it('tries remaining original medium variants on a half-step stall site before treating the zone as full', () => {
  const map = setting(() => 2);
  const left = 2.25 - 1.39, right = 2.25 + 1.39, top = 3.25 - 1.39, bottom = 3.25 + 1.39;
  const occupied:FloorBox[] = [
    { x:left-8, z:0, dx:8, dz:9 }, { x:right+8, z:0, dx:8, dz:9 },
    { x:0, z:top-6, dx:13, dz:6 }, { x:0, z:bottom+6, dx:13, dz:6 }
  ];
  const options:Furnishing[] = [
    { ...host, assetId:'bar', dimensions:[5,2,3], signature:true },
    { ...host, assetId:'long', dimensions:[4,1.5,1.2] },
    { ...host, assetId:'empty', remaining:0 },
    { ...host, remaining:1 }
  ];
  const sites=furnishZone(map,{ ...zone,width:24 },options,occupied,'stall',4,0,[-18,0],0,undefined,undefined,planned);
  expect(sites.map(s=>s.assetId)).toEqual(['cart']);
  expect(sites[0].position[0]).toBeCloseTo(2.25);
  expect(sites[0].position[1]).toBeCloseTo(3.25);
});
