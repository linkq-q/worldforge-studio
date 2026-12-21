import { expect, it } from 'vitest';
import { lintMap } from '../src/shared/mapLint';
import { createMapObject, createEmptyMap, getMapObjectVisualAabbs, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

function model(id: string, tags: string[], parts: number[][]): MapAsset {
  return {
    id, name: id, mode: 'voxel', prompt: id, tags, createdAt: 1, updatedAt: 1,
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: parts.length, candidateCount: parts.length, fallbackUsed: false },
    modelJson: {nodes:parts.map(([x, y, z, width, height, depth], i) => ({
      id: 'part' + i, transform: {pos: [x, y + height / 2, z]}, mesh: {type: 'box', params: {width, height, depth}}
    }))}
  };
}

function shelter(clearance = 4) {
  const legs = [-9,9].flatMap(x => [-7,7].map(z => [x,0,z,1,clearance,1]));
  return model('roof', ['role-anchor','carry-under'], [[0,clearance,0,20,.5,16], ...legs, [-4,0,-1,2,2,3]]);
}
function run(cover: MapAsset, yaw = 0, dress = false) {
  const m = createEmptyMap('集散站', 'spec', [60,16,60], 'voxel','outdoor');
  const swap = yaw !== 0;
  const mapAssets = [cover, model('work', ['role-host','carry-top'], [[0,0,0,3,1,1.65]]), model('lamp', [], [[0,0,0,.3,.34,.3]])];
  m.assets = mapAssets;
  const {operations} = executeMapCodePlan(`function plan(api) {
    api.place({assetId:'roof', position:[-10,.5,0], terrain:false, rotationY:${yaw}, groupId:'a'});
    api.compose([{zone:'a',pattern:'stall',items:['work'],series:true,signature:'work',count:6}]);
    ${dress ? "api.nest([{host:'work',at:'top',items:['lamp']}]);" : ''}
  }`,m,mapAssets,{
    scope:'scene', promptMode:'main', requestMode:'generate', spatialPolicy:'diagnose', legacyApis:false, dressingSeed:14, manduckIntent:'棚下作业',
    levelDesign:JSON.stringify({idea:'作业站',zones:[
      ['a','工位',[-10,0,swap ? 16:20,swap ? 20:16],.5,[12,6,1],25],
      ['b','装卸',[14,0,16,20],.5,[12,6,1],22]
    ],routes:[['rush','fast','b','a'],['back','hide','b','a']],watch:[14,.5,0],clear:[]})
  });
  const map = applyMapOperations(m,operations);
  const ids = new Set(map.objects.filter(o => o.assetId === 'work').map(o => o.id));
  if (dress) {
    const desks = new Set(map.objects.filter(o=>o.assetId==='work' &&
      Math.abs(o.transform.position[0]+10)<(swap?8:10) && Math.abs(o.transform.position[2])<(swap?10:8)).map(o=>o.id));
    expect(map.objects.some(o=>o.assetId==='lamp' && o.dressing?.at==='top' && desks.has(o.parentId!))).toBe(true);
  }
  // Free space outside the roof can still take a desk.
  return getMapObjectVisualAabbs(map).filter(b => ids.has(b.objectId) &&
    Math.abs((b.min[0]+b.max[0])/2 + 10) < (swap ? 8 : 10) && Math.abs((b.min[2]+b.max[2])/2) < (swap ? 10 : 8));
}

it.each([0, Math.PI/2])('uses an open roof at %s while protecting its actual legs and a lower obstruction', yaw => {
  const desks = run(shelter(), yaw, true);
  expect(desks.length).toBeGreaterThanOrEqual(3);
  expect(desks.length).toBeLessThanOrEqual(6);
  for (const b of desks) {
    for (const [u,v,r,d] of [[-4,-1,1,1.5], ...[-9,9].flatMap(x => [-7,7].map(z => [x,z,.5,.5]))]) {
      const [x,z,dx,dz] = yaw ? [-10+v,-u,d,r] : [-10+u,v,r,d];
      expect(b.max[0] <= x-dx || b.min[0] >= x+dx || b.max[2] <= z-dz || b.min[2] >= z+dz).toBe(true);
    }
  }
});

it('keeps a solid model, an untagged roof, a low beam and a blocking collision volume closed', () => {
  expect(run(model('roof',['carry-under'],[[0,0,0,20,4,16]]))).toEqual([]);
  expect(run({...shelter(), tags:['role-anchor']})).toEqual([]);
  expect(run(shelter(1.65))).toEqual([]);
  const blocked = shelter();
  blocked.colliderPlan.boxes = [{min:[-10,0,-8], max:[10,4,8]}];
  expect(run(blocked)).toEqual([]);
});

it('gives every open bay a useful work station before packing one end of the block', () => {
  const m = createEmptyMap('作业站', 'spec', [60,16,60], 'voxel','outdoor');
  const roof = model('roof', ['role-anchor','carry-under'], [[0,4,0,17,.5,8.4],
    ...[-8,8].flatMap(x=>[-3.8,3.8].map(z=>[x,0,z,.5,4,.45]))]);
  const work = model('work', ['role-host','carry-top'], [[0,0,0,3.65,.94,1.55]]);
  m.assets = [roof,work];
  const centres = [-8.4,0,8.4];
  const {operations} = executeMapCodePlan(`function plan(api) {
    for (const z of [-8.4,0,8.4]) api.place({assetId:'roof',position:[-17.8,.5,z],terrain:false,groupId:'a'});
    api.compose([{zone:'a',pattern:'stall',series:true,signature:'work',items:['work'],count:7}]);
  }`,m,m.assets,{
    scope:'scene', promptMode:'main', requestMode:'generate', spatialPolicy:'diagnose', legacyApis:false, manduckIntent:'成排作业站',
    levelDesign:JSON.stringify({idea:'作业站',zones:[
      ['a','工位',[-18,1,24,30],.5,[43,13,3],28],
      ['b','装卸',[12,0,23,24],.5,[12,6,1],22]
    ],routes:[['rush','fast','b','a'],['back','hide','b','a']],watch:[14,.5,0],clear:[]})
  });
  const map = applyMapOperations(m,operations);
  const ids = new Set(map.objects.filter(o=>o.assetId==='work').map(o=>o.id));
  const desks = getMapObjectVisualAabbs(map).filter(b=>ids.has(b.objectId));
  for (const z of centres) expect(desks.some(b=>b.min[2] >= z-4.2 && b.max[2] <= z+4.2 &&
    b.min[0]>=-26.3 && b.max[0]<=-9.3)).toBe(true);
  expect(desks.length).toBeLessThanOrEqual(7);
});

it('checks the parts and collision volumes where a tall overhang crosses the open corner of a shelter', () => {
  const map=createEmptyMap('市集','spec',[60,16,60],'voxel','outdoor');
  const roof={...shelter(),name:'workshop'};
  const sign={...model('sign',[],[[0,0,0,.4,5,.4],[0,5,0,4,.3,4]]),name:'shop'};
  sign.colliderPlan.boxes = [{min:[-.2,0,-.2],max:[.2,5,.2]},{min:[-2,5,-2],max:[2,5.3,2]}];
  map.assets=[roof,sign];
  const [a,b] = map.objects = [createMapObject(roof.name,roof.id),createMapObject(sign.name,sign.id)];
  a.transform.position=[0,.5,0];
  a.heightMode=b.heightMode='fixed';
  b.transform.rotation[1]=-.8;
  const conflicts=(x:number)=>{
    b.transform.position=[x,.5,0];
    return lintMap(map,{simulateRepairs:false}).issues.filter(i=>i.code==='object.overlap');
  };
  expect(conflicts(11)).toHaveLength(0);
  expect(conflicts(9)).toHaveLength(1);
  sign.colliderPlan.boxes.push({min:[-1,3,-1],max:[1,5,1]});
  expect(conflicts(11)).toHaveLength(1);
  sign.colliderPlan.boxes.pop();
  sign.modelJson=model('braced',[],[[0,0,0,.4,5,.4],[0,5,0,4,.3,4],[-1,3.5,1,1,1,1]]).modelJson;
  expect(conflicts(11)).toHaveLength(1);
});

it('distinguishes the space below a canopy from an actual post or roof hit in the first-pass lint', () => {
  const map = createEmptyMap('作业场','spec',[60,16,60],'voxel','outdoor');
  const roof = { ...shelter(), name: 'workshop' };
  const station = { ...model('work',['carry-top'],[[0,0,0,2,1,1.4]]), name: 'shop' };
  map.assets = [roof,station];
  const [a,b] = map.objects = [createMapObject(roof.name,roof.id), createMapObject(station.name,station.id)];
  a.transform.position = [0,.5,0];
  a.heightMode = b.heightMode = 'fixed';
  const conflicts = (x: number, y: number, z: number) => {
    b.transform.position = [x,y,z];
    return lintMap(map,{simulateRepairs:false}).issues.filter(i => i.code === 'object.overlap');
  };
  expect(conflicts(0,.5,0)).toHaveLength(0);
  expect(conflicts(-4,.5,-1)).toHaveLength(1);
  expect(conflicts(-9,.5,-7)).toHaveLength(1);
  expect(conflicts(0,4,0)).toHaveLength(1);
  roof.tags = [];
  expect(conflicts(0,.5,0)).toHaveLength(1);
});
