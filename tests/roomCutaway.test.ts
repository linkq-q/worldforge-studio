import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import * as THREE from 'three';
import {createEmptyMap,type MapAsset,type MapObject} from '../src/shared/map';
import type {Vec3} from '../src/shared/protocol';
import {buildEditableMapGroup,type RenderedMap} from '../src/client/mapRenderer';

beforeEach(()=>{vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>null})})});
afterEach(()=>{vi.unstubAllGlobals()});

function fixture(){
  const map=createEmptyMap('Clinic','clinic',[16,9,12],'voxel','indoor',[16,9,12]);
  map.room!.wallThickness=.16;
  map.room!.openings=[
    {id:'near',kind:'window',wall:'south',offset:0,bottom:2,width:4,height:2},
    {id:'opposite',kind:'window',wall:'north',offset:0,bottom:2,width:4,height:2},
    {id:'exit',kind:'door',wall:'east',offset:0,bottom:0,width:3,height:3}
  ];
  const one:MapAsset={
    id:'solid',name:'model',prompt:'',mode:'voxel',createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'panel',mesh:{type:'box',params:{width:1,height:1,depth:1},color:0x996633}}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
  };
  map.assets=[one,{...one,id:'lit',light:{kind:'point',color:'#ffd59a',intensity:9,range:17,offset:[0,.55,0]}}];
  const at=(id:string,name:string,position:Vec3,size:Vec3,yaw:number,roomOpeningId?:string):MapObject=>({
    id,name,parentId:null,assetId:'solid',heightMode:'fixed',visible:true,locked:false,
    roomOpeningId,transform:{position,scale:[1,1,1],size,rotation:[0,yaw,0]}
  });
  map.objects=[
    at('A','same window',[0,2,5.92],[4,2,.2],Math.PI,'near'),
    at('B','same window',[0,2,-5.92],[4,2,.2],0,'opposite'),
    at('door','entry',[7.92,0,0],[3,3,.3],-Math.PI/2,'exit'),
    at('plate','科室灯牌',[3,4.25,5.8],[2.55,1.35,.18],Math.PI),
    at('ring','救生圈',[7.8,1.45,3],[.86,.86,.17],-Math.PI/2),
    at('banner','葡萄挂旗',[-2,5,5.76],[1.3,2.5,.2],Math.PI),
    at('clock','总站大钟',[7.72,5,-3],[3.1,3.1,.38],-Math.PI/2),
    at('lamp','吊灯',[0,7,1],[1.3,1.84,1.3],0),
    at('beam','墨绿通梁',[0,8,-1],[14,.8,.4],0),
    {...at('bar','绿梁灯架',[0,6.79,-3],[11.2,2.05,.68],0),assetId:'lit'},
    {...at('loose','绿梁灯架',[0,6.14,-4],[11.2,2.05,.68],0),assetId:'lit'},
    at('prop','展示货架',[3,6.79,-1],[1,2.05,.68],0),
    at('low','吊灯展品',[2,2,-2],[1.3,1.84,1.3],0),
    at('free','挂旗',[0,5,2],[1.3,2.5,.2],Math.PI),
    at('cabinet','药柜',[5,0,5.5],[2,3,.67],Math.PI),
    at('thick','招牌柜',[5,3.8,5.48],[2,2,.72],Math.PI),
    at('freestanding','灯牌',[1,0,5.8],[2,1,.18],Math.PI),
    at('away','标本挂画',[-4,2.5,4.1],[1,.6,.16],Math.PI),
    at('side','标签牌',[-6,3,5.8],[1,.6,.16],Math.PI/2)
  ];
  return map;
}
function picks(r:RenderedMap){
  r.group.updateMatrixWorld(true);
  const ray=new THREE.Raycaster(new THREE.Vector3(0,3,9),new THREE.Vector3(0,0,-1));
  return ray.intersectObjects(r.pickables,true).map(hit=>hit.object.userData.resolveMapObjectId?.(hit)??hit.object.userData.mapObjectId);
}

it('cuts only the attachments of near walls, including instances sharing one batch, and restores selection in full view',async()=>{
  const map=fixture(),before=JSON.stringify(map);
  const r=await buildEditableMapGroup(map,{editorHelpers:true});
  const visible=(id:string)=>r.objectGroups.get(id)?.visible;
  const camera=new THREE.PerspectiveCamera();
  try {
    expect(r.getRuntimeBatchMeshes().length).toBeGreaterThan(0);
    expect(picks(r)).toContain('A');
    camera.position.set(12,10,10);
    r.setRoomWallDisplayMode('cutaway',camera);
    expect(visible('__room__:south')).toBe(false);
    for(const id of ['A','door','plate','ring','banner','clock','lamp','beam','bar'])expect(visible(id),id).toBe(false);
    for(const id of ['B','cabinet','thick','freestanding','away','side','free','low','loose','prop'])expect(visible(id),id).toBe(true);
    r.update(.016,camera,100);
    expect(picks(r)).not.toContain('A');
    expect(picks(r)).toContain('B');
    camera.position.set(-12,10,-10);
    r.setRoomWallDisplayMode('cutaway',camera);
    expect(visible('A')).toBe(true);
    expect(visible('B')).toBe(false);
    expect(visible('door')).toBe(true);
    expect(visible('clock')).toBe(true);
    expect(visible('lamp')).toBe(false);
    expect(picks(r)).toContain('A');
    expect(picks(r)).not.toContain('B');
    for(const mode of ['half','hidden','full'] as const){
      r.setRoomWallDisplayMode('cutaway',camera);
      r.setRoomWallDisplayMode(mode,camera);
      expect(visible('B')).toBe(true);
      expect(visible('lamp')).toBe(true);
      expect(visible('beam')).toBe(true);
      expect(visible('bar')).toBe(true);
      expect(picks(r)).toContain('B');
    }
    expect(JSON.stringify(map)).toBe(before);
  }finally{r.dispose()}
});

it('respects corner cuts, handles stale opening IDs conservatively and restores the live transform',async()=>{
  const map=fixture();
  map.room!.cuts=[{kind:'chamfer',corner:'se',x:3,z:3}];
  const plate=map.objects.find(o=>o.id==='plate')!;
  map.objects.push({...plate,id:'missing',roomOpeningId:'lost',name:'cabinet',transform:{...plate.transform,position:[0,1.5,1]}},
    {...plate,id:'outside',transform:{...plate.transform,position:[6.5,3,5.8]}});
  const r=await buildEditableMapGroup(map);
  const camera=new THREE.PerspectiveCamera();
  camera.position.set(12,10,10);
  try{
    r.setRoomWallDisplayMode('cutaway',camera);
    expect(r.objectGroups.get('outside')!.visible).toBe(true);
    expect(r.objectGroups.get('missing')!.visible).toBe(true);
    const a=r.objectGroups.get('A')!;
    a.position.x=.3;
    r.syncObjectTransform('A');
    r.setRoomWallDisplayMode('cutaway',camera);
    expect(picks(r)).not.toContain('A');
    r.setRoomWallDisplayMode('full',camera);
    expect(a.position.x).toBe(.3);
    expect(a.scale.toArray()).toEqual([4,2,.2]);
    expect(picks(r)).toContain('A');
  }finally{r.dispose()}
});
