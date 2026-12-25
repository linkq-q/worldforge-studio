import {expect,it,vi} from 'vitest';
import {createEmptyMap,createMapObject} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {buildMapLocalLights} from '../src/client/mapLocalLights';
import {generateMapCodeSuggestion,executeMapCodePlan} from '../src/server/mapCodePlanner';

const opts={gameplayProfile:'manduck',scope:'scene',promptMode:'main',revisionMode:'first-pass',maxNewAssets:0} as const;
const room=()=>createEmptyMap('小小宠物医院','clinic',[26,6,18],'voxel','indoor',[26,6,18]);

it('lights new Manduck rooms, respects room offsets, existing budgets and old scenes',()=>{
  const m=room();
  const raw=buildMapLocalLights(m,new Map());
  expect(raw.group.getObjectByName('manduckWorkshop')).toBeUndefined();
  const s=executeMapCodePlan('function plan(api){api.foundation({position:[-9,0],width:2,depth:3,height:1})}',m,[],{...opts,levelDesign:'室内设计'});
  const next=applyMapOperations(m,s.operations);
  expect(next.lighting.indoorPreset).toBe('workshop');
  next.room!.position=[40,1,-22];
  const desk=createMapObject('修复工作台');
  desk.transform.position=[37,1,-19];
  next.objects=[desk];
  next.lighting.pointLightBudget=1;
  const lights=buildMapLocalLights(next,new Map());
  const rig=lights.group.getObjectByName('manduckWorkshop')!;
  expect(rig.children.filter(c=>c.type==='PointLight')).toHaveLength(1);
  expect(rig.children.find(c=>c.type==='PointLight')?.position.x).toBe(37);
  lights.setSoloObjectId('only');
  expect(rig.visible).toBe(false);
  lights.setSoloObjectId(null);
  expect(rig.visible).toBe(true);
});

const sse=(data:unknown[])=>new Response(data.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const good='function plan(api){api.foundation({position:[-9,0],width:2,depth:3,height:1})}';
const success=()=>Response.json({ok:true,content:good});
const partial={choices:[{delta:{content:'function plan(api){BROKEN'}}]};
it('repeats exactly the broken layout, never the approved brief, for a reset or interrupted stream',async()=>{
  for(const broken of [
    async()=>sse([partial,{error:{message:'Upstream response stream was interrupted'}}]),
    async()=>sse([partial]),
    async()=>{throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}})},
    async()=>new Response(new ReadableStream({pull(c){c.error(new TypeError('terminated',{cause:{code:'UND_ERR_SOCKET'}}))}}),
      {headers:{'content-type':'text/event-stream'}})
  ]) {
    const fetchImpl=vi.fn().mockResolvedValueOnce(Response.json({ok:true,content:'展厅'}))
      .mockImplementationOnce(broken).mockResolvedValueOnce(success());
    const result=await generateMapCodeSuggestion('展厅',room(),[],{...opts,fetchImpl});
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[1][1].body).toBe(fetchImpl.mock.calls[2][1].body);
    expect(result.codePlan?.code).toBe(good);
  }
},20000);
it('stops after one retry on repeated interruptions and does not turn a failure into a map',async()=>{
  const map=room();
  const createAsset=vi.fn();
  const fetchImpl=vi.fn(async()=>sse([partial,{error:{message:'Upstream response stream was interrupted'}}]));
  await expect(generateMapCodeSuggestion('展厅',map,[],{...opts,fetchImpl,createAsset})).rejects.toThrow(/interrupted/);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(createAsset).not.toHaveBeenCalled();
  expect(map.objects).toHaveLength(0);
});
it('keeps cancellation, empty replies, authorization and script errors visible without buying another draft',async()=>{
  for(const send of [
    async()=>Response.json({ok:false,error:'no access'},{status:403}),
    async()=>Response.json({ok:true,content:''}),
    async()=>{throw new DOMException('停止','AbortError')}
  ]){
    const fetchImpl=vi.fn(send);
    await expect(generateMapCodeSuggestion('展厅',room(),[],{...opts,fetchImpl})).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  }
  const fetchImpl=vi.fn().mockResolvedValueOnce(Response.json({ok:true,content:'展厅'}))
    .mockResolvedValueOnce(Response.json({ok:true,content:'function plan(api){api.unknown()}' }));
  await expect(generateMapCodeSuggestion('展厅',room(),[],{...opts,fetchImpl})).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
