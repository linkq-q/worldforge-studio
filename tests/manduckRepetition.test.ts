import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { runMapAgent } from '../src/server/mapAi';
import { applyMapOperations } from '../src/shared/mapOperations';
import { furnishZone, type Furnishing } from '../src/server/manduckFurnish';
import { furnishingSets } from '../src/server/manduckSets';
import type { ManduckZone } from '../src/shared/manduckPlan';

const market=createEmptyMap('夜市','market',[60,16,60]);
const area:ManduckZone={id:'a',name:'称香码头',x:0,z:0,width:60,depth:14,y:0,target:[24,16,2],cover:.29};
const sacks:Furnishing={assetId:'sacks',role:'screen',dimensions:[3.5,2,2.65],spacing:7.2};
const table:Furnishing={assetId:'front',role:'host',dimensions:[2.8,1,1.32],spacing:5};
const chair:Furnishing={assetId:'seat',role:'seat',dimensions:[.7,1,.7],companion:true};
it('keeps activity-specific companions beyond the first eight, without lending them to unrelated hosts',()=>{
  const sets=Array.from({length:11},(_,i)=>({host:'counter'+i,companions:['bench'+i]}));
  const input={zone:'a',sets};
  const grouped=furnishingSets(input,x=>x,true);
  expect(grouped.companions).toHaveLength(11);
  expect(grouped.partners.get('bench10')).toEqual(['counter10']);
  expect(furnishingSets(input,x=>x).companions).toHaveLength(8);
});

it('uses the other offered worktop and keeps repeated distinctive equipment apart, including existing placements',()=>{
  const fixtures=furnishZone(market,area,[{...sacks,neighbors:[[9,3]]},table,chair],[],'stall',12,0,[0,0],0,undefined,undefined,{explicitCount:true,limitRepeats:true});
  const crates=fixtures.filter(s=>s.assetId==='sacks').map(s=>s.position);
  expect(crates.length).toBeGreaterThan(0);
  for(const [i,[x,z]] of crates.entries()){
    expect(Math.hypot(x-9,z-3)).toBeGreaterThanOrEqual(7.2);
    for(const [u,v] of crates.slice(i+1))expect(Math.hypot(x-u,z-v)).toBeGreaterThanOrEqual(7.2);
  }
  expect(fixtures.some(s=>s.assetId==='front')).toBe(true);
  expect(fixtures.some(s=>s.assetId==='seat')).toBe(true);
});
it('preserves deliberate runs such as crops and does not relabel displays as medium props',()=>{
  const sites=furnishZone(market,area,[{...sacks,spacing:0}],[],'yard',12,0,[0,0],0,undefined,undefined,{explicitCount:true,limitRepeats:true});
  expect(sites).toHaveLength(12);
  const none=furnishZone(market,{...area,target:[0,16,2]},[sacks,table],[],'stall',12,0,[0,0],0,undefined,undefined,{explicitCount:true,limitRepeats:true});
  expect(none.some(s=>s.assetId==='front')).toBe(false);
});
it('binds each goods list to its own resolved host and accepts different alias forms',()=>{
  const sets=furnishingSets({zone:'a',sets:[{host:'@counter',goods:['cup','@plate']},{host:'bench',goods:['clamp']}]},s=>s.replace('@',''));
  expect(sets.goods.get('counter')).toEqual(['cup','plate']);
  expect(sets.goods.get('bench')).toEqual(['clamp']);
});
it('propagates optional per-map uniqueness into both prompts, discovery and final execution',async()=>{
  const asset:MapAsset={id:'asset-11223344-7890',name:'彩色板车',mode:'voxel',prompt:'彩色板车',tags:[],createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'unit',mesh:{type:'box',params:{width:2,height:1,depth:2}}}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
  const prompts:string[]=[];
  const result=await runMapAgent('夜市',market,[asset],{sceneAgent:true,codePromptMode:'main',gameplayProfile:'manduck',codeRevisionMode:'first-pass',
    createAsset:async()=>{throw Error('unexpected model generation')},
    maxNewAssets:0,reuseExistingAssets:true,uniqueObjects:['彩色板车'],fetchImpl:async(_url,init)=>{
      const {messages}=JSON.parse(String(init?.body));
      prompts.push(JSON.stringify(messages));
      return Response.json({ok:true,content:prompts.length===1?'保持集市气氛':"function plan(api){api.place({assetId:'@11223344',position:[9,9]});api.place({assetId:'@11223344',position:[-7,8]});}"});
    }});
  expect(prompts).toHaveLength(2);
  for(const prompt of prompts)expect(prompt).toContain('每类全图最多出现一件');
  expect(applyMapOperations(market,result.operations).objects.filter(o=>o.assetId===asset.id)).toHaveLength(1);
  expect(result.diagnostics?.some(d=>d.message.includes('彩色板车')&&d.repaired)).toBe(true);
});
