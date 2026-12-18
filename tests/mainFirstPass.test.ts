import { expect, it, vi } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { runMapAgent } from '../src/server/mapAi';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { renderMapCodePlanApproval } from '../src/client/mapCompositionPanel';

function model(id: string, name: string, width: number, height: number, depth: number): MapAsset {
  return {id,name,prompt:name,tags:[],mode:'voxel',createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'unit',mesh:{type:'box',params:{width,height,depth}}}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
}
const models = [model('asset-11223344-7890','货棚',7,3,4),model('asset-22334455-7890','货垛',2,1,2),model('asset-33445566-7890','提灯',0.2,0.6,0.2)];
const source = "function plan(api){api.terrain('plain');api.place({assetId:'@11223344',position:[9,9]});api.place({assetId:'@22334455',position:[-7,8]});}";
function capture(){
  const map = createEmptyMap('集市','test',[60,16,60]);
  map.terrain.style='terrace';
  const calls:string[][]=[];
  const fetchImpl: typeof fetch=async (_url,init)=>{
    const {messages}=JSON.parse(String(init?.body));
    calls.push(messages.map((m:{content:string})=>m.content));
    return Response.json({ok:true,content:messages[0].content.includes('关卡策划。只写')?'从南口绕到高坡，北侧退路有遮蔽。':source});
  };
  const options={sceneAgent:true,codePromptMode:'main' as const,gameplayProfile:'manduck' as const,
    createAsset:vi.fn(),maxNewAssets:0,reuseExistingAssets:true,objectsPer100m2:7,fetchImpl};
  return {map,calls,options};
}

it('keeps spatial guidance and measures sizes without reintroducing a numeric floor or a repair request',async()=>{
  const {map,calls,options}=capture();
  const before = map.playerHeight;
  const result=await runMapAgent('集市，全图 200–240 件',map,models,options);
  expect(calls).toHaveLength(2);
  const brief=JSON.parse(calls[0][1]);
  expect(brief).toMatchObject({minimumInstances:200,maximumInstances:240,player:{height:1.8,radius:0.45,eyeHeight:1.55}});
  expect(brief).not.toHaveProperty('outdoorDensityPer100UsableM2');
  expect(brief.terrain).toContain('terrace');
  expect(brief.furnishing).toContainEqual(['货棚',7,3,4]);
  expect(brief.furnishing).toContainEqual(['货垛',2,1,2]);
  expect(brief.availableModels).toContain('提灯');
  expect(calls[1][0]).not.toMatch(/Keep most ground level|Only ponds and lakes/);
  expect(calls[1][1]).toContain('one fifth to one quarter');
  expect(calls[1][1]).toContain('one third model footprint');
  expect(calls[1][1]).not.toMatch(/252|Aim for 7 individually/);
  expect(calls[1][1]).toContain('200..240');
  expect(calls[1][1]).toContain('1.55');
  expect(result.codePlan?.density).toBeUndefined();
  expect(result.codePlan?.footprintMix).toMatchObject({small:0,medium:1,large:1});
  expect(result.codePlan?.repairAttempts).toBe(0);
  expect(result.diagnostics?.some(d=>d.code==='scene.object-budget')).toBe(true);
  expect(renderMapCodePlanApproval(result,'outdoor','ready',true)).toContain('中件');
  expect(map.playerHeight).toBe(before);
});

it('uses the editor body for generic main and keeps spatial guidance with no density selected',async()=>{
  const {map,calls,options}=capture();
  map.playerHeight=1.42; map.playerRadius=.33;
  await runMapAgent('开阔的平地集市',map,models,{...options,gameplayProfile:'generic',objectsPer100m2:undefined});
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toContain('1.42');
  expect(calls[0][1]).toContain('one third model footprint');
});

it('shows actual final-size mix and explicit budget shortfall after new model replay',async()=>{
  const {map,options}=capture();
  const createAsset=vi.fn(async (_request:{prompt:string})=>models[1]);
  const result=await generateMapCodeSuggestion('全图 10–20 件',map,[],{
    ...options, maxNewAssets:1, promptMode:'main', scope:'scene',revisionMode:'first-pass',createAsset,
    approvedCode:"function plan(api){const k=api.requireAsset({key:'jar',name:'罐',prompt:'jar',role:'environment',dimensions:[1,1,1]});for(let i=0;i<4;i++)api.place({assetId:api.asset(k),position:[i*4,4]});}"
  });
  expect(createAsset.mock.calls[0][0].prompt).toContain('appears 4 times');
  expect(result.diagnostics?.filter(d=>d.code==='scene.object-budget')).toHaveLength(1);
  expect(result.codePlan?.footprintMix?.medium).toBe(4);
});
