import {expect,it} from 'vitest';
import {createEmptyMap,createMapObject,getMapObjectVisualAabbs,type MapAsset} from '../src/shared/map';
import {buildModelColliderPlan} from '../src/shared/modelBounds';
import type {ManduckPlan} from '../src/shared/manduckPlan';
import type {Vec3} from '../src/shared/protocol';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';
import {applyMapOperations} from '../src/shared/mapOperations';
import {resolveManduckIntersections, type IntersectionOrigin} from '../src/server/manduckIntersections';

const block=(x:number,w:number,d:number,h=1,id='solid')=>({
  id,transform:{pos:[x,h/2,0]},mesh:{type:'box',params:{width:w,height:h,depth:d}}
});
function scene(medium=false) {
  const map=createEmptyMap('hall','test',[24,8,20],'voxel','indoor',[24,8,20]);
  map.spawnPoints=[[-10,0,7]];
  const plan:ManduckPlan={idea:'test',ignoredRoutes:[],watch:[8,0,7],routes:[],
    zones:[{id:'bay',name:'bay',x:0,z:0,width:20,depth:16,cover:.3,y:0,target:[10,10,0]}]};
  const origins=new Map<string,IntersectionOrigin>();
  const add=(id:string,position:Vec3,nodes:ReturnType<typeof block>[])=>{
    const modelJson={nodes};
    const asset:MapAsset={id,name:id,mode:'voxel',modelJson,prompt:id,createdAt:1,updatedAt:1,
      colliderPlan:buildModelColliderPlan(modelJson)};
    const object=createMapObject(id,id);
    object.id=id;
    object.transform.position=position;
    object.designGroupId='bay';
    (map.assets??=[]).push(asset);
    map.objects.push(object);
    origins.set(id,{source:'place'});
    return object;
  };
  const anchor=add('counter',[0,0,0],[block(0,3,2)]);
  const loose=add('other',[1.45,0,0],[block(0,medium?3:.8,medium?1.5:.8)]);
  origins.set(anchor.id,{source:'place',protected:true});
  return {map,plan,origins,anchor,loose,add,run:()=>resolveManduckIntersections(map,plan,origins)};
}

it('moves only the loose solid in a hand-placed pair, keeping the authored position and part evidence',()=>{
  const {run,map,loose}=scene();
  const snapshot=JSON.stringify(map);
  const {moves,issues}=run();
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({objectId:loose.id,against:'counter',from:[1.45,0,0],parts:['solid','solid'],rotationY:0});
  expect(moves[0].position[0]).toBeGreaterThanOrEqual(2.08);
  expect(moves[0].position[0]).toBeLessThanOrEqual(2.21);
  expect(issues[0].repaired).toBe(true);
  expect(JSON.stringify(map)).toBe(snapshot);
});

it('keeps a clear doorway, including an oblique one, even if its enclosing box hits a sign',()=>{
  const {map,anchor,loose,run}=scene();
  map.assets![0].modelJson={nodes:[block(-2,.5,2,3,'left'),block(2,.5,2,3,'right')]};
  loose.transform.position=[0,0,0];
  anchor.transform.rotation=[0,.43,0];
  expect(getMapObjectVisualAabbs(map)[0].max[0]).toBeGreaterThan(2);
  expect(run()).toEqual({moves:[],issues:[]});
  loose.transform.position=[1.8,0,-.8];
  expect(run().moves).toHaveLength(1);
});

it('keeps a real overlap on a mezzanine or sloping patch read-only',()=>{
  const {map,anchor,loose,run}=scene();
  anchor.transform.position[1]=loose.transform.position[1]=3.45;
  expect(run()).toMatchObject({moves:[],issues:[{repaired:false,message:expect.stringContaining('地面')}]});
  anchor.transform.position[1]=loose.transform.position[1]=0;
  map.sceneMode='outdoor';
  map.room=null;
  const n=map.terrain.resolutionX;
  map.terrain.heights=map.terrain.heights.map((_,i)=>(i%n-(n-1)/2)*.1);
  expect(run()).toMatchObject({moves:[],issues:[{repaired:false}]});
});

it('never separates a joint, moves a support beneath a child, or assigns a new position to an automatic set',()=>{
  const {origins,loose,anchor,run,add}=scene();
  origins.set(loose.id,{source:'auto'});
  expect(run().moves).toHaveLength(0);
  origins.set(loose.id,{source:'place',connected:true});
  expect(run().moves).toHaveLength(0);
  origins.set(loose.id,{source:'place'});
  loose.parentId=anchor.id;
  expect(run().moves).toHaveLength(0);
  loose.parentId=null;
  add('label',[0,1,0],[block(0,.1,.1)]).parentId=loose.id;
  expect(run().moves).toHaveLength(0);
});

it('tries the same heading first and rotates a medium unit only when the zone is otherwise too narrow',()=>{
  const {plan,run,origins,loose}=scene(true);
  expect(run().moves[0].rotationY).toBe(0);
  plan.zones[0].width=8.6;
  plan.zones[0].depth=3.3;
  expect(run().moves[0].rotationY).toBeCloseTo(Math.PI/2);
  origins.set(loose.id,{source:'place',preserveHeading:true});
  expect(run()).toMatchObject({moves:[],issues:[{repaired:false}]});
});

it('will not spend the spawn, route or reserved work area on a replacement',()=>{
  const {plan,map,origins,run}=scene();
  plan.zones[0].depth=2.2;
  map.spawnPoints=[[2.15,0,0],[-9,0,0]];
  expect(run().moves[0].position[0]).toBeGreaterThanOrEqual(3.55);
  const reserve={x:3.8,z:0,dx:1,dz:1};
  expect(resolveManduckIntersections(map,plan,origins,[reserve]).moves).toHaveLength(0);
  map.guides=[{id:'lane',name:'path',points:[[3,-4],[3,4]],width:2.4,curve:'polyline',closed:false,tags:[]}];
  expect(run()).toMatchObject({moves:[],issues:[{repaired:false}]});
});

it('reports a possible structural connection without detaching an unlabelled chimney',()=>{
  const {loose,run}=scene();
  loose.name='立式排烟烟囱';
  expect(run()).toMatchObject({moves:[],issues:[{repaired:false,message:expect.stringContaining('连接')}]});
});

it('does not infer solid contact from the bounding box of a curved part or from a face touching a face',()=>{
  const {map,loose,run}=scene();
  loose.transform.position=[1.9,0,0];
  expect(run()).toEqual({moves:[],issues:[]});
  loose.transform.position=[1.45,0,0];
  map.assets![1].modelJson={nodes:[{id:'arc',mesh:{type:'sphere',params:{radius:.5}}}]};
  expect(run()).toEqual({moves:[],issues:[]});
});

it('leaves unselected objects untouched and protects the actual hand-authored zone of a move',()=>{
  const {map,loose,origins,run}=scene();
  loose.designGroupId='elsewhere';
  expect(run().moves).toHaveLength(0);
  origins.clear();
  expect(run()).toEqual({moves:[],issues:[]});
  delete map.assets;
  expect(run()).toEqual({moves:[],issues:[]});
});

it('新主模式整图处理纯手摆重叠，保留明确指定的设施和朝向',()=>{
  function first(intent:string|undefined) {
    const {map} = scene();
    map.objects=[];
    map.assets![0].tags=['role-anchor'];
    const levelDesign=JSON.stringify({idea:'厅内展览',zones:[
      ['bay','接待',[0,0,20,10],0,[4,3,1],25],['store','库房',[0,-7,18,4],0,[4,2,0],25]],
      routes:[['fast','fast','bay','store',[]],['back','hide','bay','store',[]]],watch:[8,0,7]});
    const result=executeMapCodePlan(`function plan(api){
      api.place({assetId:'counter',position:[0,0,0],groupId:'bay'});
      api.place({assetId:'other',position:[1.45,0,0],groupId:'bay'});
    }`,map,map.assets,{mode:'final',scope:'scene',legacyApis:false,requestMode:'generate',levelDesign,
      promptMode:'main',manduckIntent:intent,spatialPolicy:'diagnose'});
    const next=applyMapOperations(map,result.operations);
    expect(next.objects.find(o=>o.assetId==='counter')?.transform.position).toEqual([0,0,0]);
    return {pos:next.objects.find(o=>o.assetId==='other')?.transform.position,notes:result.diagnostics};
  }
  const next=first('接待展厅');
  expect(next.pos).not.toEqual([1.45,0,0]);
  expect(next.notes?.some(i=>i.repaired&&i.message.includes('相交'))).toBe(true);
  expect(first('固定 other 的位置').pos).toEqual([1.45,0,0]);
  expect(first(undefined).pos).toEqual([1.45,0,0]);
});
