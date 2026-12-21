import { expect, it } from 'vitest';
import { buildModelColliderPlan } from '../src/shared/modelBounds';
import { createEmptyMap, createMapObject, getMapObjectAabbs, type MapObjectAabb } from '../src/shared/map';
import { measureCoverReserve, targetPlayers } from '../src/shared/manduckCapacity';

const cover = (objectId: string, x: number, h = 1.3): MapObjectAabb => ({
  objectId,
  min: [x - 1, 0, -0.5],
  max: [x + 1, h, 0.5]
});
const map = createEmptyMap('assets', 'c', [30, 7, 24], 'voxel', 'indoor', [30, 7, 24]);
map.spawnPoints = [[0, 0, 8]];

it('defaults to an eight-player brief without silently accepting invalid room sizes', () => {
  expect([undefined, -2, 1, 17, 6.1, '8', 2, 5, 16].map(targetPlayers)).toEqual([8, 8, 8, 8, 8, 8, 2, 5, 16]);
});
it.each([4, 8, 16])('measures a %i-player party against the same physical room', (players) => {
  const boxes = [cover('one', -6), cover('one', -6), cover('two', 5), cover('low', 0, 0.4)];
  const estimate = measureCoverReserve(
    map,
    boxes,
    new Set(boxes.map((b) => b.objectId)),
    () => false,
    (p) => (p[0] < 0 ? 'a' : 'b'),
    players
  );
  expect(estimate).toEqual({ players, hiders: players - 1, spaces: 2, zones: 2, margin: 2 - (players - 1) });
});
it('rejects occluders with no head clearance and candidates outside the playable floor', () => {
  const roof: MapObjectAabb = { objectId: 'roof', min: [-5, 1.47, -5], max: [5, 1.9, 5] };
  const boxes = [cover('one', 0), roof, cover('outside', 40)];
  expect(
    measureCoverReserve(
      map,
      boxes,
      new Set(['one', 'outside']),
      () => false,
      () => 'z'
    ).spaces
  ).toBe(0);
});

function reserveFor(panel: 'wood'|'glass'|'empty'|'slot', yaw = 0, singleHull = false, blockCenter = false) {
  const scene = createEmptyMap('shelf', 'showroom', [30, 7, 24], 'voxel', 'indoor', [30, 7, 24]);
  scene.spawnPoints = [[0, 0, 8]];
  const board = (id:string, width:number, height:number, depth:number, x:number,y:number,z:number) => ({
    id, transform:{ pos:[x,y,z] }, mesh:{ type:'box', params:{ width,height,depth } }
  });
  const modelJson = { nodes: [
    board('left', .08, 2, .48, -1.56, 1, 0), board('right', .08, 2, .48, 1.56, 1, 0),
    board('top', 3.2, .12, .48, 0, 1.94, 0),
    ...(panel === 'empty' ? [] : [-1, 0, 1].map(x => ({
      ...board('b'+x, panel === 'slot' ? .77 : 1, 1.9, .04, x, .95, -.22),
      ...(panel === 'glass' ? { tags:[{ tag:'base',value:'glass' }] } : {})
    })))
  ] };
  const colliderPlan=buildModelColliderPlan(modelJson);
  const item=createMapObject('柜子','asset-shelf');
  item.transform.rotation[1]=yaw;
  scene.objects=[item];
  scene.assets=[{id:item.assetId!,name:item.name,prompt:'',createdAt:1,updatedAt:1,mode:'voxel',modelJson,colliderPlan}];
  const bodies: MapObjectAabb[]=singleHull
    ? [{objectId:item.id,min:[-1.6,0,-.24],max:[1.6,2,.24]}]
    : getMapObjectAabbs(scene).filter(b => b.max[2]-b.min[2]>.05 || yaw!==0);
  if (blockCenter) bodies.push({objectId:'cross',min:[-.18,0,-2],max:[.18,1.2,2]});
  return measureCoverReserve(scene,bodies,new Set([item.id]),()=>false,()=>'room').spaces;
}

it('counts joined thin backs even when omitted from the collision budget, once per cabinet', () => {
  expect(reserveFor('wood')).toBe(1);
  expect(reserveFor('wood', Math.PI/2)).toBe(1);
  expect(reserveFor('wood', Math.PI/4)).toBe(1);
});
it('does not count open, slotted or glazed shelves just because the movement hull is solid', () => {
  for(const kind of ['empty','glass','slot'] as const) expect(reserveFor(kind, 0, true),kind).toBe(0);
});
it('finds free side space when the middle of a broad face is occupied', () => {
  expect(reserveFor('wood',0,true,true)).toBe(1);
});

it('does not stand inside a neighbour omitted from its coarse collision profile', () => {
  const scene=createEmptyMap('trim','entry',[30,7,24],'voxel','indoor',[30,7,24]);
  const modelJson={nodes:[{id:'trim',mesh:{type:'box',params:{width:3,height:1.6,depth:.25}}}]};
  const colliderPlan=buildModelColliderPlan(modelJson);
  scene.assets=[{id:'panel',name:'薄面板',prompt:'',mode:'voxel',createdAt:1,updatedAt:1,modelJson,colliderPlan}];
  const left=createMapObject('外沿','panel'), right=createMapObject('外沿','panel');
  left.transform.position=[0,0,-1.41];
  right.transform.position=[0,0,1.41];
  scene.objects=[left,right];
  scene.spawnPoints=[[0,0,8]];
  const boxes:MapObjectAabb[]=[{objectId:'opaque',min:[-1,0,-.35],max:[1,1.5,.35]},
    ...[left,right].map((piece,i):MapObjectAabb=>({
      objectId:piece.id,min:[-1.5,0,i?1.51:-1.54],max:[1.5,1.6,i?1.54:-1.51]
    }))];
  const measure=()=>measureCoverReserve(scene,boxes,new Set(['opaque']),()=>false,()=>'z').spaces;
  expect(measure()).toBe(0);
  right.transform.position[2]=4;
  boxes[2].min[2]=4.1;
  boxes[2].max[2]=4.13;
  expect(measure()).toBe(1);
});
