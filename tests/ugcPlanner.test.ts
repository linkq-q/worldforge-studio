import { expect, it, vi } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { buildMapCodePlannerSystemPrompt, executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';
import { buildFoundationGeometry } from '../src/client/foundationGeometry';

const map = createEmptyMap('海港', 'test', [60, 16, 60]);
function box(id: string, name: string, size: number): MapAsset {
  return { id, name, prompt: name, tags: ['crate'], mode: 'voxel', createdAt: 1, updatedAt: 1,
    modelJson: {nodes:[{id:'box',mesh:{type:'box',params:{width:size,height:size,depth:size}}}]},
    colliderPlan: {version:1,boxes:[],sourceMeshCount:0,candidateCount:0,fallbackUsed:true} };
}
const assets = [box('asset-12345678-5678-1234','药柜',2), box('asset-56781234-5678-1234','玻璃瓶',0.25)];
const code = `function plan(api) {
  const desk = api.place({assetId:'@12345678',position:[2,2]});
  api.dress({hostId:desk,items:[{assetId:'@56781234'}],count:2});
}`;

it.each(['main','minimal','standard'] as const)('exposes a compact reusable catalog to %s', mode => {
  const prompt = buildMapCodePlannerSystemPrompt(map,assets,0,0,'scene','generate','',[],mode);
  expect(prompt).toContain('@56781234');
  expect(prompt).toContain('玻璃瓶');
  expect(prompt).not.toContain(assets[1].id);
});
it('replays library handles in a different order and measures omitted dress sizes', () => {
  const r = executeMapCodePlan(code,map,[...assets].reverse(),{scope:'scene',spatialPolicy:'diagnose'});
  expect(r.operations.flatMap(o=>o.type==='object.add'?[o.object.assetId]:[])).toEqual([assets[0].id,assets[1].id,assets[1].id]);
  expect(()=>executeMapCodePlan(code.replace('@56781234\'',"@56781234',dimensions:[-1,1,1]"),map,assets)).toThrow('dress_item_dimensions');
});
it('keeps the host and siblings if a prop failed even with no structured design', () => {
  const snippet = `function plan(api) {
    api.requireAsset({key:'lost',name:'手套',prompt:'单只绒布手套',dimensions:[.45,.2,.25],role:'decor'});
    const desk=api.place({assetId:'@12345678',position:[3,3]});
    api.dress({hostId:desk,items:[{assetId:api.asset('lost')},{assetId:'@56781234'}]});
  }`;
  const reply=executeMapCodePlan(snippet,map,assets,{scope:'scene',promptMode:'main',manduckIntent:'失物招领',
    maxNewAssets:1,legacyApis:false,levelDesign:'室内摆放失物',assetBindings:new Map()});
  const added=reply.operations.flatMap(op=>op.type==='object.add'?[op.object.assetId]:[]);
  expect(added).toContain(assets[0].id);
  expect(added).toContain(assets[1].id);
  expect(reply.diagnostics?.some(d=>d.message.includes('保留主体'))).toBe(true);
});

it('skips only the incomplete cluster on a model failure and suppresses attachments to its empty references', () => {
  const snippet = `function plan(api) {
    api.requireAsset({key:'lost',name:'手套',prompt:'单只绒布手套',dimensions:[.45,.2,.25],role:'decor'});
    const desk=api.place({assetId:'@12345678',position:[3,3]});
    const refs=api.cluster({center:[-12,0],radius:4,passage:.65,formation:'cluster',items:[{assetId:'@56781234'},{assetId:api.asset('lost')}]});
    api.dress({hostId:refs[0],items:[{assetId:'@56781234'}]});
  }`;
  const reply=executeMapCodePlan(snippet,map,assets,{scope:'scene',promptMode:'main',manduckIntent:'失物招领',
    maxNewAssets:1,legacyApis:false,levelDesign:'室内摆放失物',assetBindings:new Map()});
  const added=reply.operations.flatMap(op=>op.type==='object.add'?[op.object.assetId]:[]);
  expect(added).toContain(assets[0].id);
  expect(added).not.toContain(assets[1].id);
  expect(reply.diagnostics?.some(d=>d.message.includes('整组'))).toBe(true);
});

it('uses explicit quantities instead of the ocean bounding box for both requests', async () => {
  const prompts:string[] = [];
  const fetchImpl = vi.fn(async (_url:unknown, init?:RequestInit) => {
    const {messages}=JSON.parse(String(init?.body));
    prompts.push(messages[1].content);
    return Response.json({ok:true,content:prompts.length===1?'规划一个甲板':code});
  });
  const result = await generateMapCodeSuggestion('邮轮，约 2–3 件。',map,assets,{
    gameplayProfile:'manduck', promptMode:'main', scope:'scene', revisionMode:'first-pass',
    spatialPolicy:'diagnose', maxNewAssets:0, objectsPer100m2:7, reuseExistingAssets:true,fetchImpl
  });
  expect(prompts).toHaveLength(2);
  expect(prompts.join('')).not.toContain('252');
  expect(result.codePlan?.levelDesign).toBe('规划一个甲板');
});
it('keeps the deck and excludes flooded ground from the density calculation', () => {
  const r=executeMapCodePlan(`function plan(api){
    api.water('sea',{type:'ocean',level:1,depth:1,points:[[-30,-30],[30,-30],[30,30],[-30,30]]});
    api.foundation({shape:'rounded-rectangle',support:'deck',position:[0,4,0],width:12,depth:10,cornerRadius:0});
  }`,map,[],{scope:'scene',objectsPer100m2:7,spatialPolicy:'diagnose'});
  expect(r.codePlan?.density?.area).toBe(120);
  const m=applyMapOperations(map,r.operations);
  const deck=m.objects.find(o=>o.foundation)!;
  expect(deck.foundation?.posts).toBe('none');
  for(const collision of [false,true]){
    const open=buildFoundationGeometry(m,deck,collision)!;
    const legacy=buildFoundationGeometry(m,{...deck,foundation:{...deck.foundation!,posts:undefined}},collision)!;
    expect(open.attributes.position.count).toBeLessThan(legacy.attributes.position.count);
    open.dispose();legacy.dispose();
  }
});
