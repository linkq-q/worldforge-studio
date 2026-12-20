import {expect,it} from 'vitest';

import {createEmptyMap, type MapAsset} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';

function mock(id:string,width:number,height:number,depth:number):MapAsset {
  return {id,name:id,prompt:id,mode:'voxel',tags:[],createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id,transform:{pos:[0,height/2,0]},mesh:{type:'box',params:{width,height,depth}}}]},
    colliderPlan:{version:1,sourceMeshCount:1,candidateCount:1,boxes:[],fallbackUsed:false}};
}
const models=[mock('desk',3,1.1,1.8),mock('seat',.72,.9,.66),mock('block',22,3,11),mock('pillar',22,7,11)];
const deck=`api.foundation({name:'上层',shape:'polygon',support:'deck',position:[0,4,-6],thickness:.3,posts:'none',
  points:[[-12,-6],[12,-6],[12,6],[1,6],[1,-1],[-1,-1],[-1,6],[-12,6]]});`;
const offer=`api.compose([{zone:'loft',pattern:'aisle',count:7,
  sets:[{host:'desk',companions:['seat']}]}]);`;
function run(code:string, y=4, ceiling=13.5) {
  const size:[number,number,number]=[60,ceiling,28.32];
  const map=createEmptyMap('工坊','workshop',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({idea:'入库和验货',zones:[
      ['a','底层',[0,-6,24,12],0,[6,7,0],24],
      ['loft','验货夹层',[0,-6,24,12],y,[12,7,0],23],
      ['b','门厅',[0,6,24,12],0,[5,4,0],25]],
    routes:[['one','fast','a','b'],['two','hide','loft','b']],watch:[16,0,8]});
  const result=executeMapCodePlan('function plan(api){'+code+'}',map,models,{mode:'final',promptMode:'main',
    scope:'scene',requestMode:'generate',legacyApis:false,spatialPolicy:'diagnose',manduckIntent:'验货夹层',levelDesign});
  const parts=applyMapOperations(map,result.operations).objects.filter(o=>o.assetId==='desk'||o.assetId==='seat');
  return {parts,notes:result.diagnostics};
}
it('keeps workstations and companions on the declared gallery without bridging its concave opening',()=>{
  const {parts}=run(deck+"api.place({assetId:'block',position:[0,0,-6]});"+offer);
  expect(parts.filter(o=>o.assetId==='desk').length).toBeGreaterThanOrEqual(3);
  expect(parts.some(o=>o.assetId==='seat')).toBe(true);
  for(const p of parts){
    const {position:[x,y,z],rotation:[,angle]}=p.transform;
    expect(y).toBe(4);
    expect(p.heightMode).toBe('fixed');
    const [w,d]=p.assetId==='desk'?[3,1.8]:[.72,.66];
    const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
    const dx=(w*c+d*s)/2,dz=(w*s+d*c)/2;
    expect(Math.abs(x)+dx).toBeLessThan(12);
    expect(Math.abs(z+6)+dz).toBeLessThan(6);
    expect(z+dz< -7 || Math.abs(x)-dx>1).toBe(true);
  }
});
it('does not drop upper groups onto the ground or bridge an absent or mismatched deck',()=>{
  const {parts,notes}=run("api.place({assetId:'block',position:[0,0,6]});"+offer);
  expect(parts).toHaveLength(0);
  expect(notes?.some(d=>d.message.includes('验货夹层')&&d.message.includes('楼板'))).toBe(true);
  expect(run(deck+offer,5).parts).toHaveLength(0);
});
it('uses the actual storey of automatic route endpoints, retaining mixed and explicit paths',()=>{
  const onGround=run(deck+"api.connect({id:'one',width:10});"+offer);
  const toLoft=run(deck+"api.connect({id:'two',width:10});"+offer);
  const manual=run(deck+"api.route({id:'one',points:[[0,-6],[0,6]],width:10,surface:'none'});"+offer);
  const centres=(r:ReturnType<typeof run>)=>r.parts.map(o=>o.transform.position);
  expect(centres(onGround)).toEqual(centres(run(deck+offer)));
  expect(centres(toLoft)).not.toEqual(centres(onGround));
  expect(centres(manual)).not.toEqual(centres(onGround));
});
it('checks obstacles extending above the floor and headroom at the actual upper elevation',()=>{
  expect(run(deck+"api.place({assetId:'pillar',position:[0,0,-6]});"+offer).parts).toHaveLength(0);
  expect(run(deck+offer,4,5.4).parts).toHaveLength(0);
});
it('does not project upper workspaces onto ground-floor groups or vice versa',()=>{
  const lower=offer.replace("zone:'loft'","zone:'a'");
  for(const code of [lower+offer,offer+lower]){
    const {parts}=run(deck+code);
    expect(new Set(parts.map(o=>o.transform.position[1]))).toEqual(new Set([0,4]));
  }
});
