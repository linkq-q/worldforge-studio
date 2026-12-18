import http from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { handleMapHttp } from '../src/server/mapHttp';
import { MapStore } from '../src/server/mapStore';
import { MODEL_API_BASE } from '../src/shared/protocol';

it.each(['generic', 'manduck'])('links a %s suggestion, its visual review and saved transaction to local trace files', async profile => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-trace-http-'));
  const store = new MapStore({ rootDir });
  const pending: Array<Promise<unknown>> = [];
  const server = http.createServer((req, res) => { pending.push(handleMapHttp(req, res, store)); });
  const nativeFetch = globalThis.fetch;
  const manduck = profile === 'manduck';
  const settings = manduck ? { gameplayProfile: profile, codePromptMode: 'main', codeRevisionMode: 'repair' } : {};
  const design = '草地中心留出追逐通路，两侧保留伪装物组。';
  const code = manduck ? "function plan(api) { api.terrain('plain',{amplitude:0}); }"
    : "function plan(api) { api.sceneIntent({kind:'natural'}); api.terrain({preset:'plain',amplitude:0}); }";
  const responses = [...(manduck ? [design] : []), code, JSON.stringify({ imageVerified: true, summary: '检查完成', findings: [] })];
  const upstream = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true, content: responses.shift() }), {
    headers: { 'Content-Type': 'application/json' }
  })));
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(input);
    if (manduck && url === `${MODEL_API_BASE}/api/generate/model`) {
      const modelJson = { format: 2, nodes: [{ id: 'wall', mesh: { type:'box', params:{ width:6, height:2, depth:0.4 } } }] };
      return Promise.resolve(new Response('data: ' + JSON.stringify({ done:true, modelJson }) + '\n\n'));
    }
    if (url === `${MODEL_API_BASE}/api/chat`) return upstream();
    if (url.startsWith('http://127.0.0.1:')) return nativeFetch(input, init);
    throw new Error(`unexpected external request: ${url}`);
  });
  try {
    const map = await store.createMap({ name: '完整记录测试' });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}/api/editor/maps/${map.id}`;
    const post = (route: string, body: unknown) => fetch(`${base}/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const draft = await post('generate', { ...settings, prompt: '简单草地', sceneAgent: true, planOnly: true, maxNewAssets: 0 });
    expect(draft.status).toBe(200);
    const planned = await draft.json();
    expect(planned.plan).toBeUndefined();
    expect(planned.suggestion.codePlan.code).toBe(code);
    expect(planned.suggestion.codePlan.levelDesign).toBe(manduck ? design : undefined);
    expect(planned.suggestion.generatedAssets).toEqual([]);
    const generated = await post('generate', {
      ...settings, levelDesign: planned.suggestion.codePlan.levelDesign,
      prompt: '简单草地', sceneAgent: true, approvedCode: planned.suggestion.codePlan.code, maxNewAssets: 0
    });
    expect(generated.status).toBe(200);
    const { suggestion } = await generated.json();
    expect(suggestion.operations.filter((op: {type:string})=>op.type==='perimeter.set')).toHaveLength(manduck ? 1 : 0);
    expect(suggestion.codePlan.levelDesign).toBe(manduck ? design : undefined);
    const generationId = suggestion.generationTraceId;
    expect(generationId).toBe(generated.headers.get('X-WorldForge-Trace-Id'));
    const reviewed = await post('visual-review', {
      parentTraceId: generationId, baseOperations: suggestion.operations,
      imageDataUrl: 'data:image/png;base64,aGVsbG8='
    });
    expect(reviewed.status).toBe(200);
    const review = await reviewed.json();
    expect(review.generationTraceId).not.toBe(generationId);
    const saved = await post('transactions', {
      source: 'agent', label: suggestion.summary, operations: suggestion.operations,
      ai: { prompt: '简单草地', generationTraceId: generationId, codePlan: suggestion.codePlan }
    });
    expect(saved.status).toBe(200);
    const receipt = await saved.json();
    const savedAi = receipt.transaction.ai;
    expect(savedAi.generationTraceId).toBe(generationId);
    if (manduck) {
      expect(receipt.map.perimeter.assetId).toBe(suggestion.generatedAssets[0].id);
      expect(receipt.map.objects.filter((o: {locked:boolean})=>o.locked).length).toBeGreaterThan(0);
      expect(savedAi.codePlan.levelDesign).toBe(design);
      expect(savedAi.codePlan.gameplayReview).toContain('眼高');
      const loaded = await store.loadMap(map.id);
      expect(loaded.objects).toEqual(receipt.map.objects);
      const resized = await store.commitTransaction(map.id, {source:'manual',label:'换高度',
        operations:[{type:'perimeter.set',style:{...loaded.perimeter!,height:1.2}}]});
      expect(resized.map.perimeter?.height).toBe(1.2);
      expect((await store.undoTransaction(map.id)).map.perimeter?.height).toBe(2.4);
      expect((await store.redoTransaction(map.id)).map.perimeter?.height).toBe(1.2);
      const fresh = await store.loadMap(map.id);
      const direct = await store.replaceMap(map.id, {...fresh, perimeter: undefined, objects: []});
      expect(direct.perimeter).toEqual(fresh.perimeter);
      expect(direct.objects.length).toBeGreaterThan(0);
      await expect(store.addObject(map.id, { parentId: direct.objects[0].id })).rejects.toThrow('perimeter_locked');
    }
    await Promise.all(pending);
    expect(upstream).toHaveBeenCalledTimes(manduck ? 3 : 2);
    const day = (await readdir(path.join(rootDir, 'logs'))).find((name) => name.startsWith('generation-'))!;
    const read = async (id: string) => (await readFile(path.join(rootDir, 'logs', day, `${id}.jsonl`), 'utf8'))
      .trim().split('\n').map((line) => JSON.parse(line));
    const generation = await read(generationId);
    expect(generation[0].data).toMatchObject({ mapId: map.id, operation: 'generate' });
    const discovery = await read(planned.suggestion.generationTraceId);
    expect(discovery.filter(r => r.type === 'chat.request').map(r => r.data.stage))
      .toEqual(manduck ? ['map.level-design', 'map.initial-plan'] : ['map.initial-plan']);
    expect(generation.some((r) => r.type === 'chat.request')).toBe(false);
    expect(generation.find((r) => r.type === 'generation.result').data.suggestion.codePlan.code).toBe(code);
    expect(generation.at(-1).data.status).toBe('completed');
    const inspection = await read(review.generationTraceId);
    expect(inspection.find((r) => r.type === 'request.input').data.parentTraceId).toBe(generationId);
    expect(inspection.find((r) => r.type === 'request.input').data.imageDataUrl.localImage).toBeTruthy();
    expect(inspection.find((r) => r.type === 'review.result').data.review.summary).toBe('检查完成');
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.all(pending);
    fetchMock.mockRestore();
    await rm(rootDir, { recursive: true, force: true });
  }
});

it('routes preserved planning stages through dedicated URLs that cannot become fresh GPT requests', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-resume-layout-http-'));
  const store = new MapStore({ rootDir });
  const pending: Array<Promise<unknown>> = [];
  const server = http.createServer((req, res) => { pending.push(handleMapHttp(req, res, store)); });
  try {
    await store.ensureReady();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = (server.address() as { port: number }).port;
    for (const [mode, body, error] of [
      ['resume-intent', { prompt: 'A fjord', seed: 1, size: 500, generateAssets: false }, 'invalid_world_resume_intent'],
      ['resume-layout', { prompt: 'A fjord', seed: 1, size: 500, generateAssets: false, rawIntent: {} }, 'invalid_world_resume_layout']
    ] as const) {
      const response = await fetch(`http://127.0.0.1:${port}/api/editor/worlds/${mode}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe(error);
    }
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.all(pending);
    await rm(rootDir, { recursive: true, force: true });
  }
});
