import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';

const levelDesign=JSON.stringify({
  idea:'山顶山庄与林间岔道', watch:[-8,8,-15],
  zones:[['peak','山顶',[0,-18,46,14],8,[4,3,1],15],['valley','山谷',[0,16,44,15],.5,[8,6,1],20],
    ['pine','松林',[17,0,13,15],3,[7,5,0],19]],routes:[['fast','fast','peak','valley']]
});
const map=()=>createEmptyMap('test','滑雪场',[60,16,60]);
const rod={id:'rod',name:'蓝旗杆',modelJson:{nodes:[
  {id:'line',transform:{pos:[-.18,1.1,0]},mesh:{type:'box',params:{width:.14,height:2.2,depth:.14}}},
  {id:'flag',transform:{pos:[.1,1.88,0]},mesh:{type:'box',params:{width:.44,height:.45,depth:.08}}}
]}} as MapAsset;
const relief=`api.relief({baseY:.5,forms:[
 {kind:'run',id:'main',ski:'cruise',points:[[-8,8,-18],[-10,4,0],[-8,.5,19]],width:10},
 {kind:'run',id:'spur',ski:'sport',points:[[9,8,-15],[6,4,0],[5,.5,16]],width:6},
 {kind:'run',id:'aux',points:[[21,7,-15],[20,.5,16]],width:7}
]});`;
const options={mode:'final',requestMode:'generate',scope:'scene',legacyApis:false,promptMode:'main',
  levelDesign,manduckIntent:'滑雪场',spatialPolicy:'diagnose'} as const;

it('binds separate flag pairs to actual activity runs, never an auxiliary terrain axis',()=>{
  const m=map();
  const draft=executeMapCodePlan(`function plan(api){
    ${relief}
    for(const run of ['main','spur','aux']) api.gates({run,pole:'rod'});
  }`,m,[rod],options);
  const out=applyMapOperations(m,draft.operations);
  const flags=out.objects.filter(o=>o.assetId==='rod');
  expect(flags.filter(o=>o.transform.position[0]<0).length).toBeGreaterThanOrEqual(2);
  expect(flags.filter(o=>o.transform.position[0]>0).length).toBeGreaterThanOrEqual(2);
  expect(flags.every(o=>o.transform.position[0]<15)).toBe(true);
  expect(draft.diagnostics?.some(d=>d.message.includes('aux'))).toBe(true);
});

it('discovers poles used only by api.gates once and skips an unbound spare model',async()=>{
  const calls:string[]=[];
  const m=map();
  const result=await generateMapCodeSuggestion('滑雪场',m,[],{
    mode:'generate',scope:'scene',promptMode:'main',levelDesign,gameplayProfile:'manduck',
    legacyApis:false,revisionMode:'first-pass',spatialPolicy:'diagnose',
    approvedCode:`function plan(api){
      ${relief}
      for(const key of ['blue','spare']){
        api.requireAsset({key,name:key,prompt:'one slim pole, planted foot and small blue pennant',dimensions:[.6,2.2,.19]});
        api.gates({run:key==='blue'?'main':'bad',pole:api.asset(key)});
      }
    }`,createAsset:async task=>{calls.push(task.name);return {...rod,name:task.name,id:task.name};}
  });
  expect(calls.filter(n=>n!=='外围栏单体')).toEqual(['blue']);
  expect(result.operations.filter(op=>op.type==='object.add' && op.object.assetId==='blue').length).toBeGreaterThanOrEqual(2);
});
