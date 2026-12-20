import { expect, it } from 'vitest';
import { createEmptyMap, createMapObject, placeRoomOpeningObjectInPlace, type MapAsset } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { lintMap } from '../src/shared/mapLint';
import { buildModelColliderPlan } from '../src/shared/modelBounds';

function asset(name:string,width:number,height:number,depth:number):MapAsset {
  const modelJson={nodes:[{id:'body',mesh:{type:'box',params:{width,height,depth}}}]};
  return {id:name,name,prompt:name,tags:[],modelJson,colliderPlan:buildModelColliderPlan(modelJson),
    footprintRadius:width/2,sizeClass:'large',mode:'voxel',createdAt:1,updatedAt:1};
}

function market(){
  const map=createEmptyMap('市场','pad',[40,12,40]);
  const store=asset('铜斗香铺 building',4.2,4.3,3.2);
  const shop=createMapObject(store.name,store.id), base=createMapObject('建筑地基',null);
  map.assets=[store];
  map.objects=[shop,base];
  shop.heightMode=base.heightMode='fixed';
  shop.locked=base.locked=true;
  shop.transform.position=[6,3.5,5];
  base.transform.position=[6,3.5,5];
  base.foundation=normalizeMapFoundation({shape:'rounded-rectangle',support:'solid',width:6,depth:4.5,
    top:'level',thickness:.45,maxThickness:4,linkedObjectIds:[shop.id]});
  const overlaps=()=>lintMap(map,{simulateRepairs:false}).issues.filter(i=>i.code==='object.overlap');
  return {map,shop,base,overlaps};
}

it('treats the top of a solid pad as contact, preserving the ordinary depth threshold',()=>{
  const {shop,overlaps}=market();
  expect(overlaps()).toEqual([]);
  shop.transform.position[1]-=.024;
  expect(overlaps()).toEqual([]);
  shop.transform.position[1]-=.10;
  expect(overlaps()).toHaveLength(1);
});

it('reports an actual overlap with the outer edge of a level pad, including its rotated footprint',()=>{
  const {shop,base,overlaps}=market();
  base.transform.rotation[1]=Math.PI/2;
  shop.transform.position=[6,3,9.25];
  expect(overlaps()).toHaveLength(1);
  shop.transform.position=[10.7,3,5];
  expect(overlaps()).toEqual([]);
});

function mounted(wall:'north'|'south'|'east'|'west',door=false){
  const map=createEmptyMap('古物修复中心','repair',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const room=map.room!;
  room.wallThickness=.16;
  const width=door?4.2:5.2,height=door?4.3:3.4;
  const opening={id:'slot',wall,kind:door?'door' as const:'window' as const,offset:-2,bottom:door?0:7.5,width,height};
  room.openings=[opening];
  const frame=asset(door?'入库门':'高侧窗',width,height,door ? .24 : .20);
  const obj=createMapObject(frame.name,frame.id);
  obj.roomOpeningId=opening.id;
  map.assets=[frame];map.objects=[obj];
  placeRoomOpeningObjectInPlace(map,obj);
  const check=(simulateRepairs=false)=>{
    const {issues,repairOperations}=lintMap(map,{simulateRepairs});
    return {outside:issues.filter(i=>i.code==='object.out-of-bounds'),moves:repairOperations.filter(o=>o.type==='object.update'&&o.objectId===obj.id)};
  };
  return {map,obj,room,frame,check};
}

it('leaves a fitted door or window at the wall centre in both lint modes',()=>{
  for (const wall of ['north','south','east','west'] as const) {
    const {check}=mounted(wall,wall==='west');
    expect(check()).toEqual({outside:[],moves:[]});
    expect(check(true)).toEqual({outside:[],moves:[]});
  }
});

it('accepts symmetric trim up to ten centimetres per side, never a shifted or thicker surround',()=>{
  const {obj,check}=mounted('west',true);
  obj.transform.scale[2]=.36/.24;
  expect(check().outside).toEqual([]);
  obj.transform.position[0]-=.01;
  expect(check().outside).toHaveLength(1);
  obj.transform.position[0]+=.01;
  obj.transform.scale[2]=.37/.24;
  expect(check().outside).toHaveLength(1);
});

it('keeps boundary diagnostics and repair proposals for stale bindings and panels that miss or exceed the opening',()=>{
  for(const change of ['missing','offset','protrudes','wide','high','off-wall','unbound']){
    const {obj,room,check}=mounted('north');
    if(change==='missing')room.openings=[];
    if(change==='offset')obj.transform.position[0]+=.25;
    if(change==='off-wall')obj.transform.position[2]-=.35;
    if(change==='protrudes')obj.transform.scale[2]=4;
    if(change==='wide')obj.transform.scale[0]=1.3;
    if(change==='high')obj.transform.position[1]+=.6;
    if(change==='unbound')obj.roomOpeningId=undefined;
    const result=check();
    expect(result.outside,change).toHaveLength(1);
    expect(result.moves,change).toHaveLength(1);
  }
});

it('still flags openings off the wall segment, even at the expected axis and height',()=>{
  const {obj,room,check}=mounted('north');
  room.openings[0].offset=obj.transform.position[0]=-26;
  room.cuts=[{kind:'notch',corner:'nw',x:9,z:6}];
  expect(check().outside).toHaveLength(1);
});

it('keeps a fitted tall opening at its authored size despite a generic medium-asset label',()=>{
  const {map,obj,room,frame,check}=mounted('east');
  frame.sizeClass='medium';
  obj.transform.scale[1]=6.4/3.4;
  obj.transform.position[1]=room.openings[0].bottom=1.05;
  room.openings[0].height=6.4;
  expect(check()).toEqual({outside:[],moves:[]});
  expect(lintMap(map).issues.some(i=>i.code==='object.scale-mismatch')).toBe(false);
  room.openings[0].height=3.4;
  expect(check().outside).toHaveLength(1);
  expect(lintMap(map).issues.some(i=>i.code==='object.scale-mismatch')).toBe(true);
});
