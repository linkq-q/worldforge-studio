import { expect, test, vi } from 'vitest';
import { generateModel } from '../src/server/modelApi';
import { createLibraryAsset, libraryAssetBrief, packLibraryModel } from '../src/server/manduckLibraryBuild';
import { normalizeAssetLibraryPack } from '../src/shared/assetLibrary';
import { assetPlacementSize } from '../src/shared/assetPlacementSize';

const spec = {
  name:'创作台', prompt:'蓝绿大色块与白边', size:[5, 2, 2] as [number,number,number],
  use:'workshop', slot:'top' as const
};
const raw = {format:2, name:'fixture', _aiCode:'never publish', _promptSystem:'private',
  nodes:[
    {id:'frame',tags:[{tag:'base',value:'wood'}]},
    {id:'base',parent:'frame',transform:{pos:[0,.5,0]},mesh:{type:'box',params:{width:5,height:1,depth:2},color:0x115577}},
    {id:'stock_1',transform:{pos:[0,0,0]}},
    {id:'detail',parent:'stock_1',transform:{pos:[1.5,1.5,0]},mesh:{type:'box',params:{width:.5,height:1,depth:.5},color:0xde9c47}}
  ]};

test('binds physical finishes to the right library parts without flattening paint or changing player materials',()=>{
  const make=(id:string,base:string,color:number,material={})=>({
    id,tags:[{tag:'base',value:base}],transform:{pos:[0,.3,0]},
    mesh:{type:'box',params:{width:1,height:.55,depth:1},color,material}
  });
  const source={...raw,nodes:[...raw.nodes,make('cloth','fabric',0x5070a0),make('latch','metal',0xd8a039),
    make('manual','wood',0x232323,{materialId:'mandala-alchemy-wood-dark'}),
    make('glass','glass',0x40c6fa,{opacity:.35})]};
  const original=structuredClone(source);
  const result=packLibraryModel(spec,source).assets[0].modelJson as {nodes: Array<{id:string;mesh?:{color:number;material?:Record<string,unknown>}} >};
  const part=(id:string)=>result.nodes.find(n=>n.id===id)!.mesh!;
  expect(part('base').material).toMatchObject({stockFinish:'timber',materialId:'mandala-alchemy-gallery-timber'});
  expect(part('base').color).toBe(0x115577);
  expect(part('cloth').material).toMatchObject({stockFinish:'linen',materialId:'mandala-alchemy-fabric-blue'});
  expect(part('latch').material).toMatchObject({stockFinish:'enamel',materialId:'mandala-alchemy-gold'});
  expect(part('manual').material).toEqual({materialId:'mandala-alchemy-wood-dark'});
  expect(part('glass').material).toEqual({opacity:.35});
  expect(source).toEqual(original);
});
function fake() {
  return vi.fn(async (_url: string|URL|Request, _init?: RequestInit) => new Response(
    'event: result\ndata: '+JSON.stringify({stage:'result',done:true,modelJson:raw})+'\n\n'
  ));
}

test('only offline stock building opts in to Pro with colour-safe finishes, and exports a clean importable pack',async()=>{
  const fetchImpl=fake();
  const pack=await createLibraryAsset(spec,{fetchImpl});
  expect(fetchImpl).toHaveBeenCalledOnce();
  const req=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
  expect(req).toMatchObject({provider:'gpt',mode:'voxel-pro',gameScope:'manduck-library',forceProvider:true,resilient:false});
  expect(req.materialTags.tags.base.values).toContain('metal');
  expect(req.materialTags.tags['catalog-material']).toBeUndefined();
  expect(req.description).toContain(spec.prompt);
  const asset=normalizeAssetLibraryPack(pack).assets[0];
  expect(asset.mode).toEqual('voxel-pro');
  expect(asset.tags).toEqual(expect.arrayContaining(['use-workshop','role-host','carry-top','stocked']));
  expect(assetPlacementSize(asset).dimensions).toEqual([5,2,2]);
  expect(asset.colliderPlan.boxes.length).toBeGreaterThan(0);
  const text=JSON.stringify(pack);
  expect(text).not.toMatch(/_aiCode|_prompt|never publish|private/);
  expect((asset.modelJson as typeof raw).nodes[1].mesh!.color).toBe(0x115577);
  await generateModel('regular prop',{mode:'voxel-pro',providers:['gpt'],fetchImpl});
  const regular=JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
  expect(regular.gameScope).toBeUndefined();
  expect(regular.materialTags.tags['catalog-material']).toBeTruthy();
});

test('does not publish authoring metadata, external links or an empty display label',()=>{
  const nodes=structuredClone(raw.nodes);
  Object.assign(nodes[0],{_obb:{debug:true},_aiCode:'do not copy',private:'privateString'});
  const text=JSON.stringify(packLibraryModel(spec,{nodes}));
  expect(text).not.toMatch(/_obb|do not copy|privateString/);
  expect(packLibraryModel(spec,{nodes:nodes.slice(0,3)}).assets[0].tags).not.toContain('stocked');
  expect(()=>packLibraryModel(spec,{nodes:[...nodes,{id:'ref',name:'https://invalid.invalid'}]})).toThrow();
  expect(()=>packLibraryModel({...spec,size:[2,2,2]},raw)).toThrow();
});

test('checks measurements before generation and only asks suitable carriers for a gap',async()=>{
  const fetchImpl=fake();
  await expect(createLibraryAsset({...spec,size:[0,2,1]},{fetchImpl})).rejects.toThrow();
  await expect(createLibraryAsset({...spec,use:'use,bad'},{fetchImpl})).rejects.toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(libraryAssetBrief({...spec,slot:'inside'})).toContain('空位');
  expect(libraryAssetBrief({...spec,slot:'plain'})).not.toContain('空位');
});
