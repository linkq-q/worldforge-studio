import {expect, it} from 'vitest';
import * as THREE from 'three';
import {buildMapLocalLights} from '../src/client/mapLocalLights';
import {createEmptyMap, createMapObject, normalizeMap} from '../src/shared/map';
import {applyMapOperations, type MapOperation} from '../src/shared/mapOperations';
import {normalizeInteriorArtDirection} from '../src/shared/interiorArtDirection';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';
import {manduckIndoorLighting} from '../src/server/manduckRoomFinish';

function hall(name: string) {
  const map = createEmptyMap(name,'test',[32,8,22],'voxel','indoor',[32,8,22]);
  map.lighting.pointLightBudget = 2;
  return map;
}

it('keeps white equipment legible against the daylight floor and distinguishes the wall from it',()=>{
  const map=hall('诊疗医院');
  const out=applyMapOperations(map,manduckIndoorLighting(map,map.name,[]));
  const {floor,west,ceiling}=out.interiorArtDirection!.surfaces;
  const y=(color:string)=>{const c=new THREE.Color(color);return .2126*c.r+.7152*c.g+.0722*c.b};
  expect(y(floor.palette[0])).toBeLessThan(.38);
  expect(y(west.palette[0])).toBeGreaterThan(y(floor.palette[0])+.09);
  expect(ceiling.recipe).toBe('ceiling.panel');
  expect(floor.recipe).toBe('tile.ceramic');
  expect(out.renderSchemeId).toBeNull();
});

const themes = [
  ['机车检修库','clean-daylight','tile.ceramic',undefined,undefined],
  ['邮票印刷厂','warm-workshop','wood.plank','mandala-alchemy-floorboards-stained','mandala-alchemy-element-paper'],
  ['幕布和排演厅','gallery','wood.plank','mandala-alchemy-floorboards',undefined],
  ['雨夜旧戏院','gallery','wood.plank','mandala-alchemy-floorboards',undefined],
  ['水族馆维修日','clean-daylight','tile.ceramic',undefined,undefined],
  ['酿酒修道院','warm-workshop','wood.plank','mandala-alchemy-floorboards-stained','mandala-alchemy-element-paper'],
  ['小小宠物医院','clean-daylight','tile.ceramic',undefined,'mandala-room-day-clover'],
  ['古物修复中心','gallery','wood.plank','mandala-alchemy-floorboards',undefined]
] as const;

it.each(themes)('persists and renders the %s preset in the common viewer', (name,id,recipe,material,wall) => {
  const map=hall(name);
  map.room!.openings=[{id:'high',kind:'window',wall:'north',offset:0,width:3,height:2,bottom:3}];
  const station=createMapObject('修复展台');
  station.transform.position=[-5,0,4];
  const initial:MapOperation[]=[{type:'object.add',object:station}];
  const result=applyMapOperations(map,[...initial,...manduckIndoorLighting(map,name,initial)]);
  const saved=normalizeMap(JSON.parse(JSON.stringify(result)));
  expect(saved.renderSchemeId).toBeNull();
  expect(saved.lighting).toMatchObject({indoorPreset:id,pointLightBudget:2});
  const surfaces=saved.interiorArtDirection!.surfaces;
  expect(surfaces.floor.recipe).toBe(recipe);
  expect(surfaces.floor.materialId).toBe(material);
  expect(surfaces.north.materialId).toBe(wall);
  expect(surfaces.north.palette).not.toEqual(surfaces.west.palette);
  const lights=buildMapLocalLights(saved,new Map());
  const rig=lights.group.getObjectByName('manduck:'+id)!;
  const points=rig.children.filter(o=>o instanceof THREE.PointLight);
  expect(points.length).toBeGreaterThan(0);
  expect(points.length).toBeLessThanOrEqual(2);
  expect(points.every(p=>p.position.y>0 && p.position.y<8)).toBe(true);
  const probe=lights.group.getObjectByName('mapInteriorLightProbe') as THREE.LightProbe;
  expect(probe.intensity).toBeGreaterThan(.4);
  expect(probe.intensity).toBeLessThan(.85);
  lights.setSoloObjectId('solo');
  expect(rig.visible).toBe(false);
  lights.setSoloObjectId(null);
  expect(rig.visible).toBe(true);
  expect(map.interiorArtDirection).toBeNull();
});

it('uses the shared daylight-capable rig for new unnamed rooms, keeps old lighting, and does not override user scenes',()=>{
  const map=hall('仓库');
  expect(manduckIndoorLighting(map,'',[])).toEqual([{type:'map.update',lighting:{indoorPreset:'gallery'}}]);
  const old=applyMapOperations(map,[{type:'map.update',lighting:{indoorPreset:'workshop'}}]);
  expect(buildMapLocalLights(old,new Map()).group.getObjectByName('manduckWorkshop')).toBeTruthy();
  expect(manduckIndoorLighting(old,'医院',[])).toEqual([]);
  expect(manduckIndoorLighting({...map,renderSchemeId:'mine'},'医院',[])).toEqual([]);
  expect(manduckIndoorLighting({...map,objects:[createMapObject('old')]},'医院',[])).toEqual([]);
  expect(manduckIndoorLighting({...map,interiorArtDirection:normalizeInteriorArtDirection({})},'医院',[])).toEqual([]);
  expect(manduckIndoorLighting(hall('医院'),'保留原有地板和灯光',[])).toEqual([]);
  expect(manduckIndoorLighting(createEmptyMap('医院'),'医院',[])).toEqual([]);
});

it('keeps generated rugs and skylights, and replaces a generic wall choice without changing the raw operations',()=>{
  const map=hall('皮影戏工房');
  const original=normalizeInteriorArtDirection({surfaces:{ceiling:{recipe:'glass.panel'},north:{materialId:'mandala-room-day-clover'}}})!;
  original.rugs.push({id:'mat',center:[0,0],size:[.2,.2],shape:'rectangle',pattern:'border',rotation:0,palette:['#112233','#556677'],seed:1});
  const ops:MapOperation[]=[{type:'interior.art-direction.set',artDirection:original}];
  const next=applyMapOperations(map,[...ops,...manduckIndoorLighting(map,'',ops)]);
  expect(next.interiorArtDirection!.surfaces.ceiling.recipe).toBe('glass.panel');
  expect(next.interiorArtDirection!.surfaces.north.materialId).toBe('mandala-alchemy-element-paper');
  expect(next.interiorArtDirection!.rugs).toEqual(original.rugs);
  expect(original.surfaces.north.materialId).toBe('mandala-room-day-clover');
});

it('applies the selected look in the real first-pass scene planner, without requiring a finish command',()=>{
  const map=hall('医院');
  const run=(preserveFinishes:boolean)=>executeMapCodePlan(
    'function plan(api){api.foundation({position:[-9,0],width:2,depth:3,height:1})}', map, [], {
      mode:'final',promptMode:'main',scope:'scene',requestMode:'generate',legacyApis:false,
      levelDesign:'室内设计',manduckIntent:'新医院',preserveFinishes
    });
  expect(applyMapOperations(map,run(false).operations).lighting.indoorPreset).toBe('clean-daylight');
  expect(applyMapOperations(map,run(true).operations).lighting.indoorPreset).toBeUndefined();
});

it('uses only spare slots, keeping an explicitly authored lamp ahead of preset fill',()=>{
  const map=hall('展厅');
  map.lighting.pointLightBudget=1;
  const lamp=createMapObject('灯');
  lamp.light={kind:'point',color:'#ffaa99',intensity:3,range:9,offset:[0,2,0],enabled:true,role:'practical',
    castShadow:false,shadowMapSize:512,shadowBias:0,shadowNormalBias:0,shadowRadius:1};
  const ops:MapOperation[]=[{type:'object.add',object:lamp}];
  const result=applyMapOperations(map,[...ops,...manduckIndoorLighting(map,'',ops)]);
  const lights=buildMapLocalLights(result,new Map([[lamp.id,new THREE.Group()]]));
  const rig=lights.group.getObjectByName('manduck:gallery')!;
  expect(rig.children.some(o=>o instanceof THREE.PointLight)).toBe(false);
  expect(lights.group.children.filter(o=>o instanceof THREE.PointLight)).toHaveLength(1);
  expect(rig.children.filter(o=>o instanceof THREE.SpotLight)).toHaveLength(1);
});

it('respects a clear user preference even if a known venue is mentioned',()=>{
  const map=hall('展厅');
  for(const prompt of ['白墙木地面','医院墙面漆成淡蓝色','dark blue walls and oak floor']){
    const changes=manduckIndoorLighting(map,prompt,[]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual({type:'map.update',lighting:{indoorPreset:'gallery'}});
  }
  for(const prompt of ['不要开灯','冷白光，墙面不要花纹','保留用户灯位']){
    expect(manduckIndoorLighting(map,prompt,[])).toEqual([]);
  }
});

it('keeps daylight engineering work bays distinct from a clinic and avoids white hotspots against walls',()=>{
  const map=hall('深海勘探舱');
  const station=createMapObject('器械柜');
  station.transform.position=[15.4,0,0];
  const ops:MapOperation[]=[{type:'object.add',object:station}];
  const result=applyMapOperations(map,[...ops,...manduckIndoorLighting(map,'',ops)]);
  const rig=buildMapLocalLights(result,new Map()).group.getObjectByName('manduck:clean-daylight')!;
  const source=rig.children.find(o=>o instanceof THREE.PointLight)!;
  expect(source.position.x).toBeLessThanOrEqual(13.5);
  const surfaces=result.interiorArtDirection!.surfaces;
  expect(surfaces.north.materialId).toBeUndefined();
  expect(surfaces.ceiling.recipe).toBe('ceiling.panel');
  expect(surfaces.floor.palette[0]).not.toBe('#eee9d9');
});

it('contrasts a pale automatic wall with repeated pale furniture while preserving the floor and all manual choices',()=>{
  const map=hall('入口大厅');
  const build=(paint:number,count=12,manual?:{look?:string;floor?:string;wall?:string},brief='展示厅')=>{
    const a={id:'bench',name:'display',tags:['role-host'],prompt:'display',createdAt:1,updatedAt:1,mode:'voxel',
      modelJson:{nodes:[{id:'body',mesh:{type:'box',params:{width:2,height:1,depth:1},color:paint}},
        ...Array.from({length:20},(_,i)=>({id:'stud'+i, mesh:{type:'box',params:{width:.05,height:.05,depth:.05},color:0x000000}}))]},
      colliderPlan:{version:1 as const,boxes:[],sourceMeshCount:21,candidateCount:21,fallbackUsed:false}};
    const cases:MapOperation[]=Array.from({length:count},(_,i)=>{
      const object=createMapObject('display',a.id);
      object.transform.position=[i*2.25-14,0,2];
      // The layout compiler omits visible. The normalizer defaults it to true.
      return {type:'object.add',object:{...object,visible:undefined}};
    });
    const changes=manduckIndoorLighting(map,brief,cases,{look:'porcelain',floor:'lagoon'},manual,new Map([[a.id,a]]));
    return changes.length ? applyMapOperations(map,changes) : map;
  };
  const result=build(0xf8faf6);
  const finishes=result.interiorArtDirection!.surfaces;
  expect(finishes.north.materialId).toBe('room-wall-bay');
  expect(finishes.north).toMatchObject({materialId:finishes.east.materialId});
  expect(finishes.floor.materialId).toBe('room-floor-lagoon');
  expect(result.lighting.indoorPreset).toBe('clean-daylight');
  const wall=(...args:Parameters<typeof build>)=>build(...args).interiorArtDirection?.surfaces.east.materialId;
  expect(wall(0x241910)).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,1)).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,12,{look:'porcelain'})).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,12,undefined,'全白展馆')).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,12,{floor:'lagoon'})).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,12,{wall:'porcelain'})).toBe('room-wall-porcelain');
  expect(wall(0xf8faf6,12,undefined,'展厅要白墙')).toBeUndefined();
});

it('positions stable practical light in front of tall cabinets and covers work beyond a single preferred object',()=>{
  const map=hall('无窗活动室');
  map.lighting.indoorPreset='warm-workshop';
  const g=createMapObject('手作工台','asset-11111111-22222222');
  const b=createMapObject('展柜','asset-11111111-22222222');
  map.assets=[{id:g.assetId!,name:'开放展示架',tags:['stocked','carry-inside'],modelJson:{nodes:[
    {id:'volume',mesh:{type:'box',params:{width:4,height:4.3,depth:1.8}}}
  ]},colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false},mode:'voxel',prompt:'',createdAt:1,updatedAt:1}];
  g.transform.position=[-6,0,0];b.transform.position=[6,0,0];b.transform.rotation[1]=Math.PI;
  map.objects.push(g,b);
  const group=buildMapLocalLights(map,new Map()).group.getObjectByName('manduck:warm-workshop')!;
  const lamps=group.children.filter(x=>x instanceof THREE.PointLight).sort((a,b)=>a.position.x-b.position.x);
  expect(lamps).toHaveLength(2);
  expect(lamps[0].position.z).toBeGreaterThan(1.7);
  expect(lamps[1].position.z).toBeLessThan(-1.7);
  expect(lamps.every(l=>l.position.y>=2.8 && l.position.y<6)).toBe(true);
});


it('lights unfamiliar subjects and custom wallpaper without rewriting their surfaces or a user sun',()=>{
  const map=hall('失重区');
  expect(manduckIndoorLighting(map,'保留白墙',[])).toEqual([
    {type:'map.update',lighting:{indoorPreset:'gallery'}}
  ]);
  map.lighting.sunPosition=[-3,6,1];
  expect(manduckIndoorLighting(map,'自助站',[])).toEqual([]);
});

it('uses the strongest opening to shape indirect light without introducing another light or changing a legacy room',()=>{
  const map=hall('未知用途');
  map.lighting.indoorPreset='gallery';
  map.lighting.indoorDaylight=true;
  const bounce=(wall:'west'|'east')=>{
    map.room!.openings=[{id:'day',kind:'window',wall,offset:0,bottom:3,width:4,height:3}];
    const lights=buildMapLocalLights(map,new Map());
    const probe=lights.group.getObjectByName('mapInteriorLightProbe') as THREE.LightProbe;
    const get=(x:number)=>probe.sh.getIrradianceAt(new THREE.Vector3(x,0,0),new THREE.Vector3()).length();
    return get(1)-get(-1);
  };
  expect(bounce('west')).toBeLessThan(-.5);
  expect(bounce('east')).toBeGreaterThan(.5);
  map.lighting.indoorPreset='workshop';
  expect(bounce('east')).toBeCloseTo(0);
});

it('keeps a light rig for a description of visible lighting, respecting actual lighting controls',()=>{
  for(const brief of ['能看见不同高度的灯光','灯光从走廊照进来','借照明引路']){
    expect(manduckIndoorLighting(hall('展厅'),brief,[])).toContainEqual(
      expect.objectContaining({type:'map.update',lighting:expect.objectContaining({indoorPreset:'gallery'})}));
  }
  for(const brief of ['保持原有灯光','不调整照明','灯光要昏暗','不要自动布光','无灯','暖光']){
    expect(manduckIndoorLighting(hall('展厅'),brief,[])).toEqual([]);
  }
});
