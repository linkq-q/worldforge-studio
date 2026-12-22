import { describe, expect, it } from 'vitest';
import { createEmptyMap, createMapObject, type EditableMap } from '../src/shared/map';
import { reviewManduckArrival } from '../src/server/manduckArrival';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';

function scene() {
  const map = createEmptyMap('入口', 'entry', [40, 16, 40]);
  map.spawnPoints = [[0, 0, 0]];
  return map;
}

function wall(map: EditableMap, x: number, z: number, width: number, height = 4, depth = .4) {
  const object = createMapObject('隔断');
  object.transform.position = [x, 0, z];
  object.transform.size = [width, height, depth];
  map.objects.push(object);
  return object;
}

it('只提议原地转向，保留取证，朝向修好后再次检查不再转', () => {
  const map = scene();
  wall(map, 0, -2, 8);
  const before = JSON.stringify(map);
  const review = reviewManduckArrival(map)!;
  expect(review.changed).toBe(true);
  expect(review.originalYaw).toBe(0);
  expect(Math.abs(review.yaw)).toBeLessThanOrEqual(Math.PI / 2);
  expect(review.original.blocked).toBeGreaterThan(.7);
  expect(review.selected.blocked).toBeLessThan(.4);
  expect(review.selected.walk).toBeGreaterThanOrEqual(3);
  expect(review.message).toContain('遮挡');
  expect(JSON.stringify(map)).toBe(before);
  expect(reviewManduckArrival({ ...map, spawnYaw: review.yaw })?.changed).toBe(false);
});

it('窄柱、低柜、悬空挑檐和自然朝向不应触发调整', () => {
  const map = scene();
  map.spawnYaw = .123;
  wall(map, -.26, -2, .18);
  wall(map, 0, -3, 12, 1.25);
  wall(map, 0, -2, 12).transform.position[1] = 2.2;
  expect(reviewManduckArrival(map)).toMatchObject({ changed: false, yaw: map.spawnYaw });
});

it('护栏和带篷柜分开挡住视线时，不能因眼高窄缝保留对柜出生',()=>{
  const map=scene();
  wall(map,0,-1.65,3.2,1,.12);
  wall(map,.16,-2.7,4.9,1.7,.5);
  wall(map,.16,-2.7,4.9,.75,.5).transform.position[1]=2.06;
  const review=reviewManduckArrival(map)!;
  expect(review.original.blocked).toBeLessThan(2/7);
  expect(review.original.middle).toBeGreaterThan(.6);
  expect(review.changed).toBe(true);
  expect(review.selected.middle).toBeLessThan(.25);
  expect(review.selected.walk).toBeGreaterThanOrEqual(3);
});

it('不选看似开阔却会被矮柜拦住的方向，正偏航向左', () => {
  const map = scene();
  wall(map, 0, -2, 8);
  wall(map, 1.5, 0, .4, .95, 12);
  expect(reviewManduckArrival(map)!.yaw).toBeGreaterThan(0);
});

it('仅在眼高可见的地标能让左右同样开阔的构图分出优先级', () => {
  const map = scene();
  wall(map, 0, -2, 8);
  const tower = wall(map, 9, 0, 1, 5, 4);
  map.designSemantics.focuses.push({ id:'tower', name:'钟楼', kind:'primary', rank:1, groupId:'g', objectId:tower.id, reveal:'visible' });
  expect(reviewManduckArrival(map)!.yaw).toBeLessThan(0);
});

it('识别中景横跨视野的台地陡坎，正常缓坡不影响原朝向', () => {
  const map = scene();
  const terrain = map.terrain;
  terrain.style = 'terrace';
  terrain.resolutionX = terrain.resolutionZ = 41;
  terrain.heights = Array.from({ length: 41 * 41 }, (_, i) => Math.floor(i / 41) <= 11 ? 4 : 0);
  const review = reviewManduckArrival(map)!;
  expect(review.changed).toBe(true);
  expect(review.message).toContain('地形');
  expect(review.selected.depth).toBeGreaterThan(review.original.depth);
  delete terrain.style;
  terrain.heights = terrain.heights.map((_, i) => Math.max(0, 20 - Math.floor(i / 41)) * .2);
  expect(reviewManduckArrival(map)!.changed).toBe(false);
});

it('室外出生视线直指边界或室内墙时转向可走空间，四周都封死则只报告', () => {
  const map = scene();
  map.spawnPoints = [[0, 0, -19]];
  const review = reviewManduckArrival(map)!;
  expect(review.changed).toBe(true);
  expect(Math.cos(review.yaw)).toBeLessThan(0);
  const room = createEmptyMap('房间', 'entry', [32, 12, 32], 'voxel', 'indoor', [16, 6, 16]);
  room.spawnPoints = [[0, 0, -6.5]];
  expect(reviewManduckArrival(room)!.changed).toBe(true);
  const boxed = scene();
  for (const i of [-2, 2]) {
    wall(boxed, 0, i, 5);
    wall(boxed, i, 0, .4, 4, 5);
  }
  expect(reviewManduckArrival(boxed)).toMatchObject({ changed: false, yaw: 0, message: expect.stringContaining('保留') });
});

it('自动入口面朝场外时优先看见场内，不能只转到能沿围墙走', () => {
  const map = scene();
  map.spawnPoints = [[0, 0, 17]];
  map.spawnYaw = Math.PI;
  const r = reviewManduckArrival(map)!;
  expect(r.changed).toBe(true);
  expect(Math.cos(r.yaw)).toBeGreaterThan(.7);
  expect(r.selected.walk).toBeGreaterThanOrEqual(3);
  expect(r.selected.blocked).toBe(0);
  expect(reviewManduckArrival({...map, spawnYaw: r.yaw})!.changed).toBe(false);
});

it.each([-1,1])('自动入场被侧柜堵住时，两个安全方向中优先看向厅内，门侧 %i',side=>{
  const room=createEmptyMap('仓库','door',[54,12,28],'voxel','indoor',[54,12,28]);
  room.spawnPoints=[[-20,0,side*7]];
  room.spawnYaw=-Math.PI/2;
  wall(room,-17.2,side*5.5,1.9,3.6,5.2);
  wall(room,-20,0,4,3,1.4);
  wall(room,-24,-side,2,1.5,2);
  const turn=reviewManduckArrival(room,undefined,true)!;
  expect(turn.severe).toBe(true);
  expect(turn.selected.walk).toBeGreaterThanOrEqual(3);
  expect(side*Math.cos(turn.yaw)).toBeGreaterThan(.45);
});

it('两侧都开阔时优先沿入口动线，矮柜挡住后换另一侧', () => {
  const map = scene();
  wall(map, 0, -2, 8);
  map.guides.push({
    id: 'exit', name: '入口', points: [[0, 0], [7, 0]], curve: 'polyline',
    closed: false, width: 2, tags: ['route']
  });
  const right = reviewManduckArrival(map)!;
  expect(right.yaw).toBeLessThan(0);
  expect(right.selected.route).toBe(true);
  wall(map, 1.5, 0, .4, .8, 12);
  expect(reviewManduckArrival(map)!.yaw).toBeGreaterThan(0);
});

it('室内快线沿侧墙起步时能预见拐点后的活动，保留原地标视角和指定朝向', () => {
  const room=createEmptyMap('大厅','entry',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  room.spawnPoints=[[-24,0,0]];
  room.spawnYaw=Math.PI;
  room.guides.push({id:'rush',name:'入口',points:[[-24,0],[-24,8],[2,8]],curve:'polyline',closed:false,width:1.6,tags:['route']});
  const before=JSON.stringify(room);
  expect(reviewManduckArrival(room)!.changed).toBe(false);
  const turn=reviewManduckArrival(room,undefined,true)!;
  expect(turn.changed).toBe(true);
  expect(-Math.sin(turn.yaw)).toBeGreaterThan(.6);
  expect(turn.selected.walk).toBeGreaterThanOrEqual(3);
  expect(JSON.stringify(room)).toBe(before);
  expect(reviewManduckArrival({...room,spawnYaw:turn.yaw},undefined,true)!.changed).toBe(false);
  const exhibit=wall(room,-24,9,4);
  room.designSemantics.focuses.push({id:'show',name:'展示',kind:'primary',rank:1,groupId:'g',objectId:exhibit.id,reveal:'visible'});
  expect(reviewManduckArrival(room,undefined,true)!.changed).toBe(false);
});

it('入口两侧都有柜子时仍可沿着中间空隙看向内场',()=>{
  const room=createEmptyMap('门厅','entry',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  room.spawnPoints=[[-24,0,0]];
  room.spawnYaw=Math.PI;
  room.guides.push({id:'rush',name:'入口',points:[[-24,0],[-24,7],[-6,7]],curve:'polyline',closed:false,width:1.6,tags:['route']});
  for (const x of [-25.7,-22.3]) for (const z of [-3.2,3.2]) wall(room,x,z,1,3.2,4);
  const turn=reviewManduckArrival(room,undefined,true)!;
  expect(turn.changed).toBe(true);
  expect(-Math.sin(turn.yaw)).toBeGreaterThan(.9);
  expect(turn.selected.middle).toBeLessThan(.21);
  expect(turn.selected.depth).toBeGreaterThan(turn.original.depth);
  expect(turn.selected.walk).toBeGreaterThanOrEqual(3);
});

it('实墙后的地标不能让朝墙方向获得地标加分', () => {
  const map = scene();
  wall(map, 0, -6, 10);
  const tower = wall(map, 0, -10, 5);
  map.designSemantics.focuses.push({ id:'tower', name:'塔', kind:'primary', rank:1, groupId:'g', objectId:tower.id, reveal:'visible' });
  expect(reviewManduckArrival(map)!.original.landmark).toBe(false);
  map.objects[0].visible = false;
  expect(reviewManduckArrival(map)!.original.landmark).toBe(true);
});

it('没有有效出生点不自动添加或移动', () => {
  const map = scene();
  map.spawnPoints = [];
  expect(reviewManduckArrival(map)).toBeUndefined();
  expect(map.spawnPoints).toEqual([]);
});

it('新主模式只修正自动入口的遮挡视角，不覆盖玩家点位与朝向', () => {
  function use(automaticEndpoints=true, preserveHeading=false, manduckIntent:string|undefined='仓库') {
    const map = scene();
    wall(map, 0, -2, 8);
    const result=executeMapCodePlan('function plan(api){api.foundation({position:[9,3,9],support:"deck",width:3,depth:3,top:"level"});api.spawn([0,0],0)}', map, [], {
      mode:'final', promptMode:'main', scope:'scene', requestMode:'generate', legacyApis:false,
      manduckIntent, automaticEndpoints, preserveHeading, spatialPolicy:'diagnose'
    });
    const out=applyMapOperations(map,result.operations);
    expect(out.spawnPoints[0]).toEqual(map.spawnPoints[0]);
    return {yaw:out.spawnYaw, notes:JSON.stringify(result.diagnostics)};
  }
  const auto=use();
  expect(auto.yaw).not.toBe(0);
  expect(auto.notes).toContain('遮挡');
  expect(use(false).yaw).toBe(0);
  expect(use(true,true).yaw).toBe(0);
});

it('眼前薄台面挡住起步时只换朝向，保留原位、路线和近处模型', () => {
  const map = scene();
  const table = wall(map, 1.3, -2, 3.5, .12, 2.2);
  table.transform.position[1] = .96;
  const before = JSON.stringify(map);
  const review = reviewManduckArrival(map)!;
  expect(review.original.walk).toBeLessThan(.7);
  expect(review.original.blocked).toBe(0);
  expect(review.changed).toBe(true);
  expect(review.selected.walk).toBeGreaterThanOrEqual(3);
  expect(review.message).toContain('台面');
  expect(JSON.stringify(map)).toBe(before);
  expect(reviewManduckArrival({ ...map, spawnYaw: review.yaw })?.changed).toBe(false);
});

it('近景留有通道、窄栏杆、薄地毯和高台下方的物体不应触发转向', () => {
  const side = scene();
  wall(side, 2, -1, 2.6, 1, 1);
  expect(reviewManduckArrival(side)).toMatchObject({ changed: false, severe: false });
  const rail = scene();
  wall(rail, 0, -1, 4, .08, .09).transform.position[1] = 1;
  expect(reviewManduckArrival(rail)?.severe).toBe(false);
  const mat = scene();
  wall(mat, 0, -1.4, 4, .05, 1.4);
  expect(reviewManduckArrival(mat)?.severe).toBe(false);
  const high = scene();
  wall(high, 0, 0, 5, 4, 1.2);
  high.spawnPoints = [[0, 4, 0]];
  wall(high, 0, -1.3, 4, 1, 1.3);
  expect(reviewManduckArrival(high)?.severe).toBe(false);
});

it('四周都是低柜时记录起步受阻，不强转到同样狭窄的方向', () => {
  const map = scene();
  for (const sign of [-1, 1]) {
    wall(map, 0, sign * 1.15, 3, 1.1, .7);
    wall(map, sign * 1.15, 0, .7, 1.1, 3);
  }
  expect(reviewManduckArrival(map)).toMatchObject({ severe: true, changed: false, yaw: 0 });
});

it('吊架立柱只挡少数眼高射线，但占据画面中央并压缩起步时应转向', () => {
  const map = scene();
  wall(map, -.5, -2.7, 1.45, 4, .6);
  const review = reviewManduckArrival(map)!;
  expect(review.original.blocked).toBeLessThan(5 / 7);
  expect(review.changed).toBe(true);
  expect(review.selected.walk).toBeGreaterThanOrEqual(3);
  expect(review.selected.depth).toBeGreaterThan(review.original.depth);
  expect(reviewManduckArrival({ ...map, spawnYaw:review.yaw })!.changed).toBe(false);
});

it('前方遮住中央而不跨满整屏的连续两级台地，也要寻找可步行的开阔方向', () => {
  const map = scene();
  const t = map.terrain;
  t.resolutionX = t.resolutionZ = 41;
  t.style = 'terrace';
  t.heights = Array.from({ length:41 * 41 }, (_, i) => {
    const row = Math.floor(i / 41);
    return Math.abs(i % 41 - 20) <= 3 && row <= 12 ? row <= 10 ? 2 : 1 : 0;
  });
  const r = reviewManduckArrival(map)!;
  expect(r.original.blocked).toBeLessThan(5 / 7);
  expect(r.changed).toBe(true);
  expect(r.selected.center).toBeUndefined();
  expect(r.message).toContain('地形');
});

it('起步方向夹在两柜间时保留更能走的方向，同时报告两侧遮挡仍在', () => {
  const map = scene();
  map.spawnPoints = [[0, 0, 18.5]];
  wall(map, 1.33, 16.49, 3.5, 1.08, 2.2);
  wall(map, -2.52, 16.07, 3.47, 2.35, 2.29);
  wall(map, 1.335, 19.295, 1.35, 2.07, .65);
  wall(map, -2.52, 17.885, 2.04, .64, .77);
  const r = reviewManduckArrival(map)!;
  expect(r.changed).toBe(true);
  expect(r.selected.walk).toBeGreaterThanOrEqual(3);
  expect(r.partial).toBe(true);
  expect(r.message).toContain('仍有');
  expect(reviewManduckArrival({ ...map, spawnYaw:r.yaw })?.changed).toBe(false);
});

it('视线刚好从货垛侧边穿过，但中央大面积受阻且走不开时也要检查', () => {
  const map = scene();
  wall(map, -1.65, -2, 3, 3, 1);
  const r = reviewManduckArrival(map)!;
  expect(r.original.center).toBeUndefined();
  expect(r.original.walk).toBeLessThan(1.5);
  expect(r.changed).toBe(true);
  expect(r.selected.foreground).toBeLessThan(r.original.foreground);
  expect(r.selected.walk).toBeGreaterThanOrEqual(3);
});

// A repaired plan can describe the entrance even if its original layout
// script never received the zone tools. It must not invent a walkable guide.
describe('有入口和门，布局缺少连线', () => {
  function build({enabled=true,pin=false,spawn=false,old=false,blocked=false,wall='south',floor=0,manual=false}={}) {
    const room=createEmptyMap('换乘厅','ticket',[36,10,24],'voxel','indoor',[36,10,24]);
    if(old) room.spawnPoints=[[5,0,3]];
    const levelDesign=JSON.stringify({idea:'从寄存经过候车去检票',zones:[
      ['a','寄存',[-6,8,10,8],floor,[0,0,0],12],
      ['b','候车',[8,8,12,8],0,[0,0,0],14],
      ['c','检票',[8,-7,12,8],0,[0,0,0],14]
    ],routes:[['r','fast','a','c',['b']],['h','hide','a','c',[]]],watch:[6,0,-7]});
    const script=`function plan(api){
      api.opening({id:"entry",kind:"door",wall:"${wall}",offset:-6,width:3,height:3});
      api.foundation({support:"deck",position:[-6,1,${blocked?8:-7}],width:6,depth:5,top:"level"});
      ${spawn?'api.spawn([4,0],90);':''}
      ${manual?'api.route({id:"h",points:[[-3,5],[7,5],[7,2]]});':''}
    }`;
    const result=executeMapCodePlan(script,room,[],{mode:'final',promptMode:'main',scope:'scene',requestMode:'generate',
      legacyApis:false,manduckIntent:'车站',automaticEndpoints:enabled,preserveHeading:pin,levelDesign,spatialPolicy:'diagnose'});
    return {map:applyMapOperations(room,result.operations),notes:JSON.stringify(result.diagnostics)};
  }

  it('采用快线实际入口区，朝向第一个途经区并如实保留缺线提示',()=>{
    const {map,notes}=build();
    expect(map.spawnPoints[0]).toEqual([-6,0,8]);
    expect(map.spawnYaw).toBeCloseTo(-Math.PI/2);
    expect(map.guides).toHaveLength(0);
    expect(notes).toContain('未画快线');
  });
  it('保留自选点、已有地图、朝向限制和显式导线',()=>{
    expect(build({enabled:false}).map.spawnPoints[0]).toEqual([0,0,0]);
    expect(build({pin:true}).map.spawnPoints[0]).toEqual([0,0,0]);
    expect(build({spawn:true}).map.spawnPoints[0]).toEqual([4,0,0]);
    expect(build({old:true}).map.spawnPoints[0]).toEqual([5,0,3]);
    expect(build({manual:true}).map.spawnPoints[0]).toEqual([0,0,0]);
  });
  it('不借用别区的门，不在高处或被占用的入口落脚',()=>{
    expect(build({wall:'north'}).map.spawnPoints[0]).toEqual([0,0,0]);
    expect(build({floor:4}).map.spawnPoints[0]).toEqual([0,0,0]);
    expect(build({blocked:true}).map.spawnPoints[0]).toEqual([0,0,0]);
  });
});
