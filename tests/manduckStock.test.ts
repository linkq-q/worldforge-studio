import {expect,it} from 'vitest';
import {furnishingSets} from '../src/server/manduckSets';
import {createEmptyMap, type MapAsset} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {executeMapCodePlan,buildMapCodePlannerSystemPrompt} from '../src/server/mapCodePlanner';

function mock(id:string,width:number,height:number,depth:number):MapAsset {
  return {id,name:id,prompt:id,mode:'voxel',tags:[],createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id,transform:{pos:[0,height/2,0]},mesh:{type:'box',params:{width,height,depth}}}]},
    colliderPlan:{version:1,sourceMeshCount:1,candidateCount:1,boxes:[],fallbackUsed:false}};
}
function table(id:string,name:string,extra:string[]=[]) {
  return {...mock(id,3,1,1.8),libraryId:'food',name,tags:['use-food','role-host',...extra]};
}
const tables=[table('asset-ba119001-a','茶台'),table('asset-ca119002-a','饮料吧台'),table('asset-aa119003-a','配料柜')];
const hidden=table('asset-aa000000-a','已下架茶台');
hidden.libraryMetadata={enabled:false} as MapAsset['libraryMetadata'];
const map=createEmptyMap('试饮','test',[60,16,60]);
const stock=[...tables,table('asset-1f119006-a','地标茶塔',['rare']),hidden,
  table('asset-1f119007-a','茶柜隔断',['kit-loft'])];
const prompt=(air:boolean)=>buildMapCodePlannerSystemPrompt(map,tables,0,0,'scene','generate','茶园',[],'main',air);
function run(suffix:string,assets=stock,manduck=true){
  const result=executeMapCodePlan(`function plan(api){
    api.place({assetId:'asset-aa119003-a',position:[0,19]});
    const ids=api.stock(${suffix});
    ids.forEach((assetId,i)=>api.place({assetId,position:[i*6-12,0]}));
  }`,map,assets,{mode:'final',promptMode:'main',scope:'scene',legacyApis:false,requestMode:'generate',
    spatialPolicy:'diagnose',manduckIntent:manduck?'茶园':undefined});
  return {ids:applyMapOperations(map,result.operations).objects.slice(1).map(o=>o.assetId),notes:result.diagnostics};
}
it('allows an explicit purpose, physical footprint and role selection, never an undisclosed landmark or kit',()=>{
  const ids=tables.map(a=>a.id).sort();
  expect(run('"food.Mhost"').ids).toEqual(ids);
  expect(run('"food.Mhost"',[...stock].reverse()).ids).toEqual(ids);
  expect(run('"food.Mhost","茶 饮"').ids).toEqual(ids.slice(1));
  expect(run('"food.Mhost","[.*]"').ids).toEqual([]);
});
it('keeps existing work and reports an unknown pool instead of expanding the query to a nearby purpose',()=>{
  const {ids,notes}=run('"food.Mhosts"');
  expect(ids).toEqual([]);
  expect(notes?.some(n=>!n.repaired && n.message.includes('food.Mhosts'))).toBe(true);
});
it('exposes the same catalogue on both sides of the first-pass interface only',()=>{
  expect(prompt(true)).toContain('api.stock(');
  expect(prompt(true)).toContain('food.Mhost');
  expect(prompt(true)).toContain('@ba119001');
  expect(prompt(false)).not.toContain('api.stock(');
  expect(()=>run('"food.Mhost"',tables,false)).toThrow();
});

it('does not drop the later candidates of a stock group or lose the selected set binding',()=>{
  const ids=Array.from({length:16},(_,i)=>'item-'+i);
  const input={zone:'z',sets:[{host:'desk',companions:ids}],backs:ids,companions:ids};
  const grouped=furnishingSets(input,x=>x,true);
  expect(grouped.companions).toEqual(ids);
  expect(grouped.partners.get('item-15')).toEqual(['desk']);
  expect(furnishingSets({...input,sets:[]},x=>x,true).companions).toEqual(ids);
  expect(furnishingSets(input,x=>x).companions).toHaveLength(8);
});
it('an explicitly empty name filter selects no inventory',()=>{
  expect(run('"food.Mhost"," 、 ,"').ids).toEqual([]);
});
