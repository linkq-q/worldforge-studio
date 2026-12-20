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
