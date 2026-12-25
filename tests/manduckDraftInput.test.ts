import { expect, it, vi } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { isPerimeterId } from '../src/shared/manduckPerimeter';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';

const stock:MapAsset={id:'asset-aabb2211-dcba',name:'花箱',mode:'voxel',prompt:'box',createdAt:1,updatedAt:1,
  modelJson:{nodes:[{id:'box',mesh:{type:'box',params:{width:2,height:1,depth:2}}}]},
  colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
const plan=`function plan(api){
  function model(key,name,size,prompt,tag,extra){ return '@aabb2211'; }
  const rack = model("frames","蜜脾周转架",[3.2,2.55,1.85],
    "A standing rack.",
    "role-screen"]);
  const other = model("press","蜂蜜操作台",[3.5,2.35,2.5],
    "A pressing table.",
    "role-host"]);
  api.place({assetId:rack,position:[3,4]});
  api.place({assetId:other,position:[-6,-2]});
}`;
const levelDesign=JSON.stringify({idea:'花园',zones:[['a','塔园',[-15,0,30,60],.5,[3,4,0],17],
  ['b','田地',[15,0,30,60],.5,[5,4,0],22]],routes:[['a','fast','a','b'],['b','hide','a','b']],watch:[15,.5,12]});
const map=createEmptyMap('山地花园','test',[60,16,60]);
map.terrain.style='terrace';
const setup={scope:'scene' as const,promptMode:'main' as const,gameplayProfile:'manduck' as const,legacyApis:false,
  revisionMode:'first-pass' as const,maxNewAssets:0,reuseExistingAssets:true};
it('fixes one surplus quote at a proven asset reference only at the compiler error, without revising the script',async()=>{
  const code=`function plan(api){
  const catalog={box:'@aabb2211'};
  function put(id,x,z) { api.place({assetId:id,position:[x,z]}); }
  put(catalog.box", 2, -4);
  put(catalog.box, -3, 4);
}`;
  const validateCode=vi.fn();
  const request=async(source:string)=>{
    let calls=0;
    const fetchImpl:typeof fetch=async()=>Response.json({ok:true,content:++calls===1?levelDesign:source});
    const reply=await generateMapCodeSuggestion('庭院',map,[stock],{...setup,validateCode,fetchImpl});
    expect(calls).toBe(2);
    return reply;
  };
  const good=code.replace('box"','box');
  const result=await request(code);
  expect(validateCode).toHaveBeenLastCalledWith(good);
  expect(result.codePlan?.code).toBeTruthy();
  expect(result.diagnostics?.some(d=>d.message.includes('引号')&&d.message.includes('4'))).toBe(true);
  for (const intact of [good,code.replace('box"','unknown"'),code.replace('box"','box""'),code.replace('box"','box" +name')]) {
    if (intact===good) await request(intact);
    else await expect(request(intact)).rejects.toThrow();
    expect(validateCode).toHaveBeenLastCalledWith(intact);
  }
});

it('accepts only clearly surplus closing brackets on generated role arguments before validation without another request',async()=>{
  let calls=0;
  const fetchImpl:typeof fetch=async()=>Response.json({ok:true,content:++calls===1?levelDesign:plan});
  const validateCode=vi.fn();
  const reply=await generateMapCodeSuggestion('蜜蜂花园',map,[stock],{...setup,validateCode,fetchImpl});
  expect(reply.codePlan?.code).toBeTruthy();
  expect(calls).toBe(2);
  const {objects}=applyMapOperations(map,reply.operations);
  expect(objects.filter(o=>!isPerimeterId(o.id)).map(o=>o.assetId)).toEqual([stock.id,stock.id]);
  expect(objects.filter(o=>isPerimeterId(o.id))).toHaveLength(40);
  expect(validateCode).toHaveBeenCalledWith(plan.replaceAll('"]);','");'));
  expect(reply.diagnostics?.some(d=>d.message.includes('2 处')&&d.message.includes('方括号'))).toBe(true);
  await expect(generateMapCodeSuggestion('手填',map,[stock],{...setup,approvedCode:plan})).rejects.toThrow();
});
it('never rewrites a legal argument array or guesses a broken expression',async()=>{
  for(const code of [plan.replaceAll('"role-','["role-'),plan.replace('api.place','function)')]){
    let calls=0;
    const fetchImpl:typeof fetch=async()=>Response.json({ok:true,content:++calls===1?levelDesign:code});
    const validateCode=vi.fn();
    const request=generateMapCodeSuggestion('蜜蜂花园',map,[stock],{...setup,validateCode,fetchImpl});
    if(code.includes('function)')) await expect(request).rejects.toThrow();
    else await request;
    expect(validateCode).toHaveBeenCalledWith(code);
    expect(calls).toBe(2);
  }
});
it('limits an unassigned outer cliff to standing clearance without merging an active elevation',()=>{
  function run(x=27, prompt='岩峡马戏团', other=-30) {
    const code=`function plan(api){
      api.relief({baseY:.5,shelves:[
        {y:13.5,region:{kind:"polygon",points:[[${other},-30],[${other+2},-30],[${other+2},-14],[${other},-14]]}},
        {y:14.5,region:{kind:"polygon",points:[[${x},-30],[30,-30],[30,-12],[${x},-12]]}}
      ]});
      api.place({assetId:"@aabb2211",position:[20,15]});
    }`;
    return executeMapCodePlan(code,map,[stock],{...setup,manduckIntent:prompt,levelDesign});
  }
  const result=run();
  const terrain=applyMapOperations(map,result.operations).terrain;
  expect(Math.max(...terrain.heights)).toBe(13);
  expect(terrain.heights[terrain.resolutionX-1]).toBe(13);
  expect(result.diagnostics?.some(d=>d.message.includes('14.5→13.5'))).toBe(true);
  expect(()=>run(4)).toThrow('relief_requires_half');
  expect(()=>run(27,'山体标高14.5米')).toThrow('relief_requires_half');
  expect(()=>run(27,'岩峡',26)).toThrow('relief_requires_half');
});
it('quantizes only unpinned integral shelf heights in empty new terrain, preserving order and clearance',()=>{
  const run=(intent?:string,y=2)=>executeMapCodePlan(`function plan(api){
    api.relief({baseY:.5,shelves:[{y:${y},region:{kind:"circle",center:[0,0],radius:12}},
      {y:3.5,region:{kind:"circle",center:[0,0],radius:5}}]});
    api.place({assetId:'@aabb2211',position:[20,15]});
  }`,map,[stock],{...setup,manduckIntent:intent,levelDesign});
  const a=run('夜航热气球营地');
  expect(a.diagnostics?.some(d=>d.message.includes('2→1.5'))).toBe(true);
  expect(new Set(applyMapOperations(map,a.operations).terrain.heights)).toEqual(new Set([0,1,3]));
  expect(()=>run()).toThrow('relief_requires_half');
  expect(()=>run('指定台面标高2米')).toThrow('relief_requires_half');
  expect(()=>run('营地',2.3)).toThrow('relief_requires_half');
  expect(()=>run('营地',20)).toThrow('relief_requires_half');
});
