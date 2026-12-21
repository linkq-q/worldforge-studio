import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { islandFocus } from '../src/server/manduckIsland';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { crossesFloorBox, furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import { compileManduckSpace } from '../src/server/manduckSpace';

const zone: ManduckZone = {
  id:'hall', name:'围绕主机的体验区', x:2,z:0,y:0,width:32,depth:24,target:[20,14,1],cover:.35
};
const center:FloorBox = {x:-1,z:2,dx:3,dz:2};
const table:Furnishing = {assetId:'workbench',dimensions:[3,1.2,1.7],role:'host'};
const stool:Furnishing = {assetId:'stool',dimensions:[.8,.8,.6],role:'seat',companion:true,hosts:['workbench']};

function arrange(boxes:FloorBox[] = [], fronts=[table,stool], count=8) {
  const size:[number,number,number]=[60,13.5,28.32];
  const map=createEmptyMap('实验馆','fixture',size,'voxel','indoor',size);
  const space=compileManduckSpace({idea:'围绕主机',zones:[zone],routes:[],watch:[-20,0,0],ignoredRoutes:[]},'indoor');
  const occupied=[center,...boxes],work:FloorBox[]=[],notes:string[]=[];
  const result=furnishZone(map,zone,fronts,occupied,'island',count,0,[-20,0],0,
    b=>work.push(b),s=>notes.push(s),{space,physical:[...occupied],explicitCount:true,limitRepeats:true,around:center});
  return {hosts:result.filter(s=>!s.companion),occupied,work,notes,result};
}

it('faces the actual offset landmark from four sides while keeping an open work edge',()=>{
  const a=arrange();
  expect(a).toEqual(arrange());
  expect(a.hosts).toHaveLength(8);
  expect(new Set(a.hosts.map(h=>h.rotationY)).size).toBe(4);
  expect(a.work).toHaveLength(a.hosts.length);
  expect(a.result.some(s=>s.companion)).toBe(true);
  for(const {position:[x,z],rotationY:yaw} of a.hosts) {
    const dx=center.x-x, dz=center.z-z;
    expect((dx*Math.sin(yaw)+dz*Math.cos(yaw))/Math.hypot(dx,dz)).toBeGreaterThan(.69);
  }
  for(const b of a.occupied) for(const w of a.work) {
    expect(Math.abs(b.x-w.x)>=b.dx+w.dx-1e-6 || Math.abs(b.z-w.z)>=b.dz+w.dz-1e-6).toBe(true);
  }
});

it('respects a blocked side and a fixed front, reporting an incomplete surround',()=>{
  const wall={x:12,z:0,dx:6.2,dz:12};
  const a=arrange([wall],[{...table,fixed:true}],6);
  expect(a.hosts.length).toBeGreaterThan(0);
  expect(a.hosts.every(h=>h.rotationY===0 && h.position[1]<center.z && h.position[0]+1.5<5.8)).toBe(true);
  expect(a.notes.join('')).toContain('围合');
});

it('does not infer a surround from a round prop, a negation or an ambiguous center',()=>{
  const one=new Map([['exhibit',center]]);
  const two=new Map([...one,['second', {...center,x:10}] as const]);
  expect(islandFocus('围绕机组',one)).toEqual(center);
  expect(islandFocus('环形扫描舱',one)).toBeUndefined();
  expect(islandFocus('不要围绕主机',one)).toBeUndefined();
  expect(islandFocus('围绕主机',two)).toBeUndefined();
  expect(islandFocus('围绕主机',one,undefined,'stage')).toBeUndefined();
  expect(islandFocus('双岛',two,'exhibit')).toBe(center);
  expect(islandFocus('双岛',two,'exhibit','second')).toBeUndefined();
});

it('uses the returned point of interest ID in real compose calls, keeping the landmark and protected void fixed',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const map=createEmptyMap('陈列厅','compose',size,'voxel','indoor',size);
  const assets=[table,{...table,assetId:'machine',role:'anchor',dimensions:[6,4,4]}].map(
    ({assetId:id,role,dimensions:[width,height,depth]}):MapAsset=>({
      id,name:id,prompt:id,mode:'voxel',createdAt:1,updatedAt:1,tags:['role-'+role],
      modelJson:{nodes:[{id:'node',mesh:{type:'box',params:{width,height,depth}}}]},
      colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
    }));
  const design={
    idea:'活动大厅', zones:[
      ['hall','体验工位',[2,0,32,24],0,[15,12,1],26],
      ['in','入口',[-22,0,12,20],0,[2,2,0],12],
      ['space','展示空地',[12,5,5,5],0,[0,0,0],0]
    ],
    routes:[['f','fast','in','hall'],['h','hide','in','hall']],watch:[-18,0,2],clear:['space']
  };
  const result=executeMapCodePlan(`function plan(api){
    const landmark=api.place({assetId:'machine',position:api.roomPoint(-1,2,0),role:'functional'});
    api.compose([{zone:'hall',pattern:'island',around:landmark,items:['workbench'],count:8}]);
  }`,map,assets,{requestMode:'generate',legacyApis:false,promptMode:'main',scope:'scene',
    manduckIntent:'陈列厅',levelDesign:JSON.stringify(design)});
  const added=result.operations.flatMap(o=>o.type==='object.add'?[o.object]:[]);
  expect(added.find(o=>o.assetId==='machine')?.transform?.position).toEqual([-1,0,2]);
  const stations=added.filter(o=>o.assetId==='workbench');
  expect(new Set(stations.map(h=>h.transform!.rotation![1])).size).toBe(4);
  for(const s of stations) {
    const [x,,z]=s.transform!.position!;
    const yaw=s.transform!.rotation![1];
    const dx=-1-x,dz=2-z;
    expect((dx*Math.sin(yaw)+dz*Math.cos(yaw))/Math.hypot(dx,dz)).toBeGreaterThan(.69);
    expect(Math.abs(x-12)>3.3||Math.abs(z-5)>3.3).toBe(true);
  }
});

it('does not spend a ground furniture slot on a sign above the players',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const room=createEmptyMap('前厅','hall',size,'voxel','indoor',size);
  const assets=[table,{...table,assetId:'display',role:'anchor',dimensions:[6,3,2]},
    {...table,assetId:'sign',role:'detail',dimensions:[12,2,.4]}].map(
    ({assetId:id,role,dimensions:[width,height,depth]}):MapAsset=>({
      id,name:id,prompt:id,mode:'voxel',createdAt:1,updatedAt:1,tags:['role-'+role],
      modelJson:{nodes:[{id:'front',mesh:{type:'box',params:{width,height,depth}}}]},
      colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
    }));
  const design={idea:'主展台',zones:[['hall','前厅',[0,-8,26,12],0,[10,2,1],12],
    ['entry','入口',[0,6,24,12],0,[3,3,0],15]],watch:[0,0,8],routes:[['r','fast','entry','hall'],['h','hide','entry','hall']]};
  const execute=(height:number)=>executeMapCodePlan(`function plan(api){
    const center=api.place({assetId:'display',position:api.roomPoint(0,-10,0),role:'functional'});
    api.place({assetId:'sign',position:api.roomPoint(0,-13,${height}),role:'decor'});
    api.compose([{zone:'hall',pattern:'island',around:center,items:['workbench']}]);
  }`,room,assets,{requestMode:'generate',legacyApis:false,promptMode:'main',scope:'scene',
    manduckIntent:'前厅',levelDesign:JSON.stringify(design)}).operations.flatMap(o=>o.type==='object.add'?[o.object]:[]);
  expect(execute(0).filter(o=>o.assetId==='workbench')).toHaveLength(0);
  const elevated=execute(8);
  expect(elevated.filter(o=>o.assetId==='workbench')).toHaveLength(1);
  expect(elevated.find(o=>o.assetId==='sign')?.transform?.position?.[1]).toBe(8);
});

it('keeps the radial view open to later tall cabinets without forbidding low tables',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const map=createEmptyMap('观影厅','view',size,'voxel','indoor',size);
  const space=compileManduckSpace({idea:'观影',zones:[zone],routes:[],watch:[-20,0,0],ignoredRoutes:[]},'indoor');
  const row=(height:number,views?:[[number,number],[number,number]][])=>{
    const boxes:FloorBox[]=[];
    furnishZone(map,zone,[{...table,dimensions:[3,height,1.7]}],boxes,'island',1,0,[-20,0],0,
      undefined,undefined,{space,explicitCount:true,limitRepeats:true,views});
    return boxes[0];
  };
  const x=row(2).x;
  const views:[[number,number],[number,number]][]=[[[x,-13],[x,13]]];
  const cabinet=row(2,views);
  expect(Math.abs(cabinet.x-x)).toBeGreaterThanOrEqual(cabinet.dx);
  expect(row(1,views)).toEqual(row(1));
});

it('protects an earlier workstation when the next piece within its own batch is tall',()=>{
  const cabinet:Furnishing={assetId:'showcase',role:'screen',dimensions:[3,2.8,1.7]};
  const a=arrange([],[{...table,signature:true,remaining:2},cabinet],12);
  const cases=a.hosts.filter(h=>h.assetId==='showcase');
  expect(cases.length).toBeGreaterThan(0);
  for(const c of cases) {
    const [x,z]=c.position;
    const [dx,dz]=Math.sin(c.rotationY)**2>.5?[.85,1.5]:[1.5,.85];
    for(const h of a.hosts) if(h!==c) {
      expect(crossesFloorBox(x,z,dx,dz,h.position,[center.x,center.z])).toBe(false);
    }
  }
});
