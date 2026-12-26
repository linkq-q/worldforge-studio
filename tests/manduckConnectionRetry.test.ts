import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { createMapAssetGenerator } from '../src/server/mapAssetGenerator';
import { isConnectionFailure, llmChat } from '../src/server/modelApi';
import type { MapStore } from '../src/server/mapStore';

const refused = () => new TypeError('fetch failed', {cause:{code:'ECONNREFUSED'}});
const chat = (fetchImpl:typeof fetch, signal?:AbortSignal) => llmChat([{role:'user',content:'测试'}], {
  fetchImpl, signal, retryConnectionOnly:true, maxAttempts:2, reasoningLogPath:false
});
const stream = (text:string) => new Response('data: '+text+'\n\n',{headers:{'content-type':'text/event-stream'}});
const interrupted = () => new Response(new ReadableStream({
  start(c){ c.enqueue(new TextEncoder().encode('data: {"stage":"token","content":"part"}\n\n')); },
  pull(c){ c.error(refused()); }
}),{headers:{'content-type':'text/event-stream'}});

afterEach(()=>vi.unstubAllGlobals());
it('allows a retry only for an explicit reset before the TLS handshake',async()=>{
  const failure = new TypeError('fetch failed',{cause:Object.assign(
    new Error('Client network socket disconnected before secure TLS connection was established'),
    {code:'ECONNRESET'})});
  expect(isConnectionFailure(failure)).toBe(true);
  expect(isConnectionFailure(new TypeError('fetch failed',{cause:Object.assign(new Error('socket hang up'),{code:'ECONNRESET'})}))).toBe(false);
  const send=vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(Response.json({ok:true,content:'ok'}));
  await expect(chat(send)).resolves.toBe('ok');
  expect(send).toHaveBeenCalledTimes(2);
});
it('recognizes connect errors, never an unknown reset, response stream, cancellation or HTTP message',()=>{
  expect(isConnectionFailure(refused())).toBe(true);
  expect(isConnectionFailure(Object.assign(new Error('DNS'),{code:'EAI_AGAIN'}))).toBe(true);
  expect(isConnectionFailure(new TypeError('fetch failed'))).toBe(false);
  expect(isConnectionFailure(new TypeError('fetch failed',{cause:{code:'ECONNRESET'}}))).toBe(false);
  expect(isConnectionFailure(new DOMException('cancel','AbortError'))).toBe(false);
  expect(isConnectionFailure(new Error('HTTP 500 ECONNREFUSED'))).toBe(false);
});
it('retries a chat once before headers only, even if a higher default budget exists',async()=>{
  const success=vi.fn().mockRejectedValueOnce(refused()).mockResolvedValueOnce(Response.json({ok:true,content:'ok'}));
  await expect(chat(success)).resolves.toBe('ok');
  expect(success).toHaveBeenCalledTimes(2);
  const failing=vi.fn().mockRejectedValue(refused());
  await expect(llmChat([],{fetchImpl:failing,retryConnectionOnly:true,reasoningLogPath:false})).rejects.toThrow();
  expect(failing).toHaveBeenCalledTimes(2);
});
it('does not repeat an accepted, partial, aborted or refused HTTP chat request',async()=>{
  for(const response of [401,429,500].map(status=>Response.json({error:'network error'},{status})).concat([
    Response.json({ok:false,error:'Empty AI response'}),stream('{"stage":"error","error":"network error"}'),interrupted()
  ])){
    const fetchImpl=vi.fn().mockResolvedValue(response);
    await expect(chat(fetchImpl)).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  }
  const abort=new AbortController();
  const fetchImpl=vi.fn().mockImplementation(async()=>{abort.abort();throw refused()});
  await expect(chat(fetchImpl,abort.signal)).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

function generate(fetchImpl:typeof fetch,signal=new AbortController().signal) {
  vi.stubGlobal('fetch',fetchImpl);
  const store={saveAsset:vi.fn(async()=>({id:'model'}))} as unknown as MapStore;
  const create=createMapAssetGenerator(store,createEmptyMap('test'),[],'gpt',null,signal,true);
  return create({name:'木桶',prompt:'barrel',mode:'voxel',tags:[]},()=>{});
}
it('does not multiply the single authorized model connection retry by the outer asset retry count',async()=>{
  const ok=stream('{"stage":"result","modelJson":{"nodes":[{"id":"body"}]}}');
  const fetchImpl=vi.fn().mockRejectedValueOnce(refused()).mockResolvedValueOnce(ok);
  await expect(generate(fetchImpl)).resolves.toMatchObject({id:'model'});
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  const down=vi.fn().mockRejectedValue(refused());
  await expect(generate(down)).rejects.toThrow('map_asset_generation_failed');
  expect(down).toHaveBeenCalledTimes(2);
});
it('never restarts an asset after a backend error, an unclear failure or a partially sent stream',async()=>{
  for(const failure of [Response.json({error:'network error'},{status:500}),stream('{"stage":"error","error":"fetch failed"}'),interrupted(),new TypeError('fetch failed')]){
    const fetchImpl=failure instanceof Error ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(failure);
    await expect(generate(fetchImpl)).rejects.toThrow('map_asset_generation_failed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  }
  const signal=new AbortController();
  const cancelling=vi.fn().mockImplementation(async()=>{signal.abort();throw refused()});
  await expect(generate(cancelling,signal.signal)).rejects.toThrow();
  expect(cancelling).toHaveBeenCalledTimes(1);
});

it('keeps multicolour props in new manduck drafts when a swatch would flatten every part',async()=>{
  const part=(id:string,color:number,catalog='mandala-farm-fabric',finish={})=>({
    id,mesh:{type:'box',color,params:{width:1,height:.5,depth:1},material:{materialId:catalog,...finish}},
    tags:[{tag:'base',value:'fabric'},{tag:'catalog-material',value:catalog}]
  });
  const nodes=[part('field',0x174293),part('stripe',0xfff3cf),
    part('tint',0x112233,undefined,{color:0xf3ce81}),part('trim',0x339955,'mandala-room-fabric'),
    ...['mandala-farm-wood-birch','mandala-room-glass','mandala-alchemy-gold'].flatMap(id=>[part(id+'a',0x113355,id),part(id+'b',0x009988,id)])];
  const saved=vi.fn(async(input)=>input.modelJson);
  vi.stubGlobal('fetch',async()=>stream(JSON.stringify({stage:'result',modelJson:{nodes}})));
  const create=createMapAssetGenerator({saveAsset:saved} as unknown as MapStore,createEmptyMap('test'),[],'gpt',null,new AbortController().signal,true);
  const request={name:'篷布',prompt:'stripe',mode:'voxel' as const,tags:[]};
  await create(request,()=>{});
  await create({...request,plannedDimensions:[1,.5,1]},()=>{});
  expect(saved.mock.calls[0][0].modelJson.nodes).toEqual(nodes);
  const result=saved.mock.calls[1][0].modelJson.nodes;
  for (const i of [0,1]){
    expect(result[i].mesh.material?.materialId).toBeUndefined();
    expect(result[i].mesh.color).toBe(nodes[i].mesh.color);
    expect(result[i].tags).toEqual(nodes[i].tags);
  }
  expect(result.slice(2)).toEqual(nodes.slice(2));
});

it('keeps rounded edges smaller than a centimetre before saving a planned asset, with no second request', async () => {
  const nodes = [
    {id:'body',mesh:{type:'box',params:{width:.32,height:.27,depth:.16}}},
    {id:'detail',mesh:{type:'box',params:{width:0,height:.002,depth:.01}}}
  ];
  const saved = vi.fn(async input=>input.modelJson);
  const fetcher = vi.fn(async()=>stream(JSON.stringify({stage:'result',modelJson:{nodes}})));
  vi.stubGlobal('fetch',fetcher);
  const create = createMapAssetGenerator({saveAsset:saved} as unknown as MapStore,createEmptyMap('test'),[],'gpt',null,new AbortController().signal,true);
  const request = {name:'摆件',prompt:'engraved edge',mode:'voxel' as const,tags:[]};
  await create({...request,plannedDimensions:[.32,.27,.16]},()=>{});
  expect(fetcher).toHaveBeenCalledTimes(1);
  const visibleWidth = saved.mock.calls[0][0].modelJson.nodes[1].mesh.params.width || 1;
  expect(visibleWidth).toBeGreaterThan(0);
  expect(visibleWidth).toBeLessThan(.005);
  await create(request,()=>{});
  expect(saved.mock.calls[1][0].modelJson.nodes).toEqual(nodes);
});

it('preserves stripes inherited through a model group on the planned first model and its seeded variants', async () => {
  const id = 'mandala-farm-fabric';
  const box = (id:string, color:number) => ({id, parent:'panel', mesh:{type:'box', color, params:{width:1,height:.5,depth:1}}});
  const nodes = [
    {id:'roof', tags:[{tag:'catalog-material',value:id},{tag:'base',value:'fabric'}]},
    {id:'panel', parent:'roof'},
    box('base',0x164185), box('border',0xfaf3c4),
    {...box('leg',0x113355),tags:[{tag:'base',value:'metal'}]},
    {id:'own',parent:'roof',mesh:{type:'box',color:0x112233,material:{materialId:id}}},
    {id:'paint',parent:'roof',mesh:{type:'box',color:0x224466,material:{color:0xddeeff}}}
  ];
  const before = structuredClone(nodes);
  const saved = vi.fn(async input => input);
  const fetcher = vi.fn(async (url:string) => url.endsWith('/replay')
    ? Response.json({ok:true,modelJson:{nodes}})
    : stream(JSON.stringify({stage:'result',modelJson:{nodes}})));
  vi.stubGlobal('fetch',fetcher);
  const generate = createMapAssetGenerator({saveAsset:saved} as unknown as MapStore,createEmptyMap('test'),[],'gpt',null,new AbortController().signal,true);
  const req = {name:'条纹棚',prompt:'canvas',mode:'voxel' as const,tags:[]};
  const planned = {...req,seedFamilyKey:'shade',variantCount:2,plannedDimensions:[1,.5,1] as [number,number,number]};
  await generate(req,()=>{});
  await generate({...planned,variantIndex:0},()=>{});
  await generate({...planned,variantIndex:1},()=>{});
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(saved.mock.calls[0][0].modelJson.nodes[2].mesh.material.materialId).toBe(id);
  for (const [item] of saved.mock.calls.slice(1)) {
    const result = item.modelJson.nodes;
    expect(result[2].mesh.material?.materialId).toBeUndefined();
    expect(result[3].mesh.material?.materialId).toBeUndefined();
    expect(result[0]).toEqual(nodes[0]);
    expect(result[4].mesh.material?.materialId).toBeUndefined();
    expect(result[5].mesh.material.materialId).toBe(id);
    expect(result[6].mesh.material.color).toBe(0xddeeff);
  }
  expect(nodes).toEqual(before);
});

it('retries a temporary gateway failure only once for the interrupted scene step with the same inputs',async()=>{
  for(const status of [502,503,504]){
    const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('Bad gateway',{status}))
      .mockResolvedValueOnce(Response.json({ok:true,content:'done'}));
    await expect(llmChat([],{fetchImpl,retryConnectionOnly:true,retryInterruptedStream:true,reasoningLogPath:false})).resolves.toBe('done');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1]?.body).toBe(fetchImpl.mock.calls[0][1]?.body);
  }
  for(const status of [401,429,500,502]){
    const fetchImpl=vi.fn(async()=>new Response('unavailable',{status}));
    await expect(llmChat([],{fetchImpl,retryConnectionOnly:true,retryInterruptedStream:true,reasoningLogPath:false})).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(status===502?2:1);
  }
});
