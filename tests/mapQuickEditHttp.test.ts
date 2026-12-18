import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { handleMapHttp } from '../src/server/mapHttp';
import { MapStore } from '../src/server/mapStore';
import { MODEL_API_BASE } from '../src/shared/protocol';
import { createMapObject } from '../src/shared/map';

it('previews short commands without listing all assets, then applies and undoes one versioned batch', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-quick-edit-'));
  const store = new MapStore({ rootDir });
  const pending: Promise<unknown>[] = [];
  const server = http.createServer((req, res) => { pending.push(handleMapHttp(req, res, store)); });
  const fetchLocal = globalThis.fetch;
  const chat = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    expect(String(input)).toBe(MODEL_API_BASE + '/api/chat');
    const request = JSON.parse(String(init?.body));
    expect(request.messages).toHaveLength(2);
    expect(request.messages[1].content).not.toContain('modelJson');
    return Response.json({ ok: true, content: '{"op":"swap","asset":0}' });
  });
  try {
    const map = await store.createMap({ name: 'quick edit' });
    const modelJson = { format: 2, nodes: [{ id: 'a', mesh: { type: 'box', params: { width: 1, height: 1, depth: 1 } } }] };
    const chair = await store.saveAsset({ name: '椅子', prompt: 'seat', modelJson });
    const crate = await store.saveAsset({ name: '木箱', prompt: 'box', modelJson });
    map.objects = [chair, chair, crate].map((a, i) => {
      const o = createMapObject(a.name, a.id);
      o.transform.position = [-4 + 4 * i, 0, 5];
      return o;
    });
    const saved = await store.saveMap(map);
    const listing = vi.spyOn(store, 'listAssets');
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/editor/maps/' + map.id;
    const post = (route: string, body: unknown) => fetchLocal(base + '/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const request = { quickEdit: true, prompt: '把所有椅子换成木箱', expectedVersion: saved.version };
    expect((await post('refine', { ...request, expectedVersion: saved.version + 1 })).status).toBe(409);
    expect((await post('refine', { ...request, baseOperations: [{ type: 'object.remove' }] })).status).toBe(400);
    expect(chat).not.toHaveBeenCalled();
    const response = await post('refine', request);
    expect(response.status).toBe(200);
    const { suggestion } = await response.json();
    expect(suggestion.operations).toHaveLength(2);
    expect(listing).not.toHaveBeenCalled();
    expect(chat).toHaveBeenCalledTimes(1);
    expect((await store.loadMap(map.id)).version).toBe(saved.version);
    const transaction = { expectedVersion: saved.version, source: 'basic-ai', operations: suggestion.operations };
    expect((await post('transactions', transaction)).status).toBe(200);
    expect((await store.loadMap(map.id)).objects.every(o => o.assetId === crate.id)).toBe(true);
    expect((await post('transactions', transaction)).status).toBe(409);
    expect((await post('transactions/undo', {})).status).toBe(200);
    expect((await store.loadMap(map.id)).objects).toEqual(saved.objects);
  } finally {
    chat.mockRestore();
    await Promise.allSettled(pending);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(rootDir, { recursive: true, force: true });
  }
}, 30_000);
