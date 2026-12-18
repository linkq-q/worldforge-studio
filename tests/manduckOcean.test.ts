import { isSpawnPositionSafe, findSafeSpawnPosition } from '../src/shared/mapSpawnSafety';
import { expect, it } from 'vitest';
import { furnishZone } from '../src/server/manduckFurnish';
import { findLooseSite } from '../src/server/manduckLoose';
import { createEmptyMap } from '../src/shared/map';
import { measureManduckPlan, type ManduckPlan, type ManduckZone } from '../src/shared/manduckPlan';
import { normalizeMapGuides } from '../src/shared/mapGuide';

function sample(y: number) {
  const map = createEmptyMap('海岛', 'shore', [28, 12, 24]);
  map.terrain.heights.fill(y);
  map.waterBodies = [{ id: 'sea', name: '海', type: 'ocean', level: 0, depth: 1, width: 1,
    points: [[-14, -12], [14, -12], [14, 12], [-14, 12]] }];
  map.spawnPoints = [[-12, y, -10]];
  const zone: ManduckZone = {
    id: 'a', name: '装卸', x: -6, z: 0, y, width: 12, depth: 18, target: [0, 4, 0], cover: .1
  };
  const plan: ManduckPlan = {
    idea: '海岸', watch: [-6,y,-3], ignoredRoutes: [], zones: [zone, { ...zone, x: 6, id: 'b', name: '码头' }],
    routes: [{ id: 'main', kind: 'fast', from: 'a', to: 'b' }]
  };
  map.guides = normalizeMapGuides([{ id: 'main', points: [[-6,0],[6,0]] }], map.box.size);
  return {
    map, report: () => measureManduckPlan(map,plan),
    furnish: () => furnishZone(map,zone,[{assetId:'box',dimensions:[2,1,2]}],[],'yard',4,0),
    loose: () => findLooseSite(map,{x:0,z:5,dx:.5,dz:.5},1,[])
  };
}

it('keeps dry island samples, route, observer and furniture inside a full-map ocean rectangle', () => {
  const { report, furnish, loose } = sample(.5);
  const r = report();
  expect(r.zones[0].dry).toBe(12*18);
  expect(r.circulation.watch.valid).toBe(true);
  expect(r.circulation.routes[0].state).toBe('candidate');
  expect(r.routes[0].blocked).toBe(0);
  expect(furnish().length).toBeGreaterThan(0);
  expect(loose()).toEqual([0,5]);
});

it('uses the ocean level tolerance even with no ocean outline, without creating a path or props on the sea', () => {
  const { map, report, furnish, loose } = sample(.015);
  map.waterBodies[0].points=[];
  const r = report();
  expect(r.zones[0].dry).toBe(0);
  expect(r.circulation.watch.valid).toBe(false);
  expect(r.circulation.routes[0].issue?.reason).toContain('水面');
  expect(furnish()).toHaveLength(0);
  expect(loose()).toBeUndefined();
});

it('tests footprint edges against a shallow sloping shoreline, not only the centre of a loose prop', () => {
  const {map, loose} = sample(.03);
  map.waterBodies[0].points=[];
  const n = map.terrain.resolutionX;
  map.terrain.heights=map.terrain.heights.map((_,i)=>.03 + .1*(i%n/(n-1)-.5)*28);
  expect(loose()![0]).toBeGreaterThan(.4);
});

it('keeps a local lake polygon active on otherwise dry ocean terrain', () => {
  const { map, report, loose } = sample(.5);
  map.waterBodies.push({id:'pond',name:'池',type:'lake',level:.7,depth:1,width:1,
    points:[[-2,-10],[2,-10],[2,10],[-2,10]]});
  expect(report().circulation.routes[0].issue?.reason).toContain('水面');
  expect(Math.abs(loose()![0])).toBeGreaterThanOrEqual(2.5);
});

it('keeps spawn on a low dry island but not on a flooded or eroded landing', () => {
  const { map } = sample(.5);
  expect(isSpawnPositionSafe(map, 0, 4)).toBe(true);
  expect(findSafeSpawnPosition(map, 0, 4)).toEqual([0,4]);
  expect(isSpawnPositionSafe(sample(.01).map, 0, 4)).toBe(false);
  const edge = sample(.08).map;
  edge.terrain.resolutionX = 57;
  edge.terrain.resolutionZ = 49;
  edge.terrain.heights = Array.from({length:57*49}, (_, i) => i%57 >= 29 ? 0 : .08);
  expect(isSpawnPositionSafe(edge, 0, 0)).toBe(false);
  expect(isSpawnPositionSafe(edge, -4, 0)).toBe(true);
});
