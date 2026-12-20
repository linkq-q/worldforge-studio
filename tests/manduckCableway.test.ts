import {expect,it} from 'vitest';
import {Euler, Vector3} from 'three';
import {createEmptyMap, type MapAsset} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';

function mock(id:string,width:number,height:number,depth:number):MapAsset {
  return {id,name:id,prompt:id,mode:'voxel',tags:[],createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id,transform:{pos:[0,height/2,0]},mesh:{type:'box',params:{width,height,depth}}}]},
    colliderPlan:{version:1,sourceMeshCount:1,candidateCount:1,boxes:[],fallbackUsed:false}};
}
const models=[mock('station',6,6,5),mock('wire',10,.1,.1),mock('cab',2,2,1.5)];
function run(upper=7,block=false) {
  const map=createEmptyMap('山谷','mountain',[60,16,60]);
  const code=`function plan(api){
    const a=api.place({assetId:'station',position:[-15,0,14]});
    const b=api.place({assetId:'station',position:[13,${upper},-15]});
    api.cableway({from:a,to:b,line:'wire',cabin:'cab',count:2});
    ${block?"api.place({assetId:'station',position:[-1,7,-.5]});":""}
  }`;
  const result=executeMapCodePlan(code,map,models,{mode:'final',promptMode:'main',scope:'scene',legacyApis:false,spatialPolicy:'diagnose',manduckIntent:'缆车上山'});
  return {parts:applyMapOperations(map,result.operations).objects,notes:result.diagnostics};
}
it('runs the cable through both station tops and hangs the requested cars above the slope',()=>{
  const {parts}=run();
  const rope=parts.find(p=>p.assetId==='wire')!.transform;
  const cars=parts.filter(p=>p.assetId==='cab');
  expect(cars).toHaveLength(2);
  expect(parts.filter(p=>p.assetId==='station')).toHaveLength(2);
  const span=new Vector3(28,7,-29);
  expect(rope.scale[0]*rope.size[0]*10).toBeCloseTo(span.length(),2);
  for (const order of ['XYZ','ZYX'] as const) {
    const axis=new Vector3(1,0,0).applyEuler(new Euler(...rope.rotation,order));
    expect(axis.distanceTo(span.clone().normalize())).toBeLessThan(.002);
  }
  for(const car of cars){
    const [x,y,z]=car.transform.position;
    const t=(x+15)/28;
    expect(z).toBeCloseTo(14-29*t,2);
    expect(y+2).toBeCloseTo(rope.position[1]+7*(t-.5),1);
    expect(y).toBeGreaterThan(1.8);
    expect(car.heightMode).toBe('fixed');
  }
});
it('reserves overhead clearance before composing a mountain district and still admits low objects',()=>{
  const map=createEmptyMap('索站','postal',[60,16,60]);
  const layout=JSON.stringify({idea:'沿坡邮递',zones:[
    ['c','山腰',[0,0,5,19],0,[3,3,0],25],
    ['d','下站',[0,20,15,12],0,[4,5,1],22]],
    routes:[['a','fast','c','d'],['b','hide','c','d']],watch:[-15,0,8]});
  const result=executeMapCodePlan(`function plan(api){
    const a=api.place({assetId:'station',position:[0,0,20]});
    const b=api.place({assetId:'station',position:[0,4,-20]});
    api.cableway({from:a,to:b,line:'wire',cabin:'cab',count:2});
    api.compose([{zone:'c',items:['mast','low'],count:3}]);
  }`,map,[...models,mock('mast',3,11,2.8),mock('low',3,1,2.8)],{mode:'final',promptMode:'main',
    scope:'scene',requestMode:'generate',legacyApis:false,spatialPolicy:'diagnose',manduckIntent:'山地邮路',levelDesign:layout});
  const next=applyMapOperations(map,result.operations);
  const ids=next.objects.map(o=>o.assetId);
  expect(next.designSemantics.assemblies).toContainEqual(expect.objectContaining({id:'cableway-0',groupId:'d'}));
  expect(next.objects.filter(o=>o.assemblyId==='cableway-0')).toHaveLength(3);
  expect(result.diagnostics?.filter(d=>d.message.includes('未声明的复合建筑')) ?? []).toEqual([]);
  expect(ids).toContain('wire');
  expect(ids).toContain('low');
  expect(ids).not.toContain('mast');
});

it('distinguishes an intersecting facility from a terrain or asset failure',()=>{
  const {notes}=run(7,true);
  expect(notes?.some(n=>n.message.includes('索道')&&n.message.includes('station')&&!n.repaired)).toBe(true);
});
it.each([[0,false],[7,true]] as const)('rejects a flat or obstructed line while preserving the stations', (rise,blocked)=>{
  const {parts,notes}=run(rise,blocked);
  expect(parts.some(p=>p.assetId==='wire'||p.assetId==='cab')).toBe(false);
  expect(parts.some(p=>p.assetId==='station')).toBe(true);
  expect(notes?.some(n=>n.message.includes('索道')&&!n.repaired)).toBe(true);
});
