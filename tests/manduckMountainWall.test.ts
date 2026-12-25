import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createEmptyMap, normalizeMap, sampleTerrainHeight } from '../src/shared/map';
import { isPerimeterId } from '../src/shared/manduckPerimeter';
import { applyMapOperations } from '../src/shared/mapOperations';
import { MapStore } from '../src/server/mapStore';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import * as model from '../src/server/modelApi';

const first = {
  gameplayProfile: 'manduck',
  scope: 'scene',
  promptMode: 'main',
  revisionMode: 'first-pass',
  maxNewAssets: 0,
  approvedCode: 'function plan(api){api.foundation({position:[-9,0],width:2,depth:3,height:1})}',
  levelDesign: '从东口到正厅'
} as const;

it('encloses a first-pass outdoor draft offline, including after undo, redo and reimport', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'manduck-mountain-'));
  const store = new MapStore({ rootDir });
  try {
    const base = await store.createMap({ name: '雪峰', size: [60, 16, 60] });
    const createAsset = vi.fn();
    const answer = await generateMapCodeSuggestion('雪峰滑雪场', base, [], { ...first, createAsset });
    expect(answer.codePlan?.code).toBeTruthy();
    expect(createAsset).not.toHaveBeenCalled();
    expect(answer.operations.filter((op) => op.type === 'perimeter.set')).toHaveLength(1);
    const { map } = await store.commitTransaction(base.id, {
      source: 'agent',
      label: '首稿',
      operations: answer.operations
    });
    expect(map.perimeter?.followGrade).toBe(true);
    expect(map.objects.filter((o) => isPerimeterId(o.id))).toHaveLength(40);
    expect((await store.undoTransaction(base.id)).map.perimeter).toBeUndefined();
    const restored = await store.hydrateMap((await store.redoTransaction(base.id)).map);
    const asset = restored.assets!.find((a) => a.id === restored.perimeter?.assetId)!;
    expect(asset.name).toContain('积雪');
    expect(asset.colliderPlan.boxes.length).toBeGreaterThan(0);
    expect(await store.listAssets()).toHaveLength(0);
    const imported = await store.hydrateMap(await store.importMap(restored));
    const id = imported.perimeter!.assetId;
    expect(id).not.toBe(asset.id);
    expect(imported.assets!.some((a) => a.id === id && a.name === asset.name)).toBe(true);
    expect(imported.objects.filter((o) => o.assetId === id)).toHaveLength(40);
    expect(imported.perimeter?.followGrade).toBe(true);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

it('steps with the slope on all four sides, covers the inside face and leaves flat stretches long', async () => {
  const base = createEmptyMap('高山', 'test', [60, 16, 60]);
  const suggestion = await generateMapCodeSuggestion('高山', base, [], first);
  const map = applyMapOperations(base, suggestion.operations);
  map.terrain.heights = map.terrain.heights.map((_, i) => {
    const { resolutionX: w, resolutionZ: d } = map.terrain;
    return Math.max(0, Math.min(5, ((i % w) / (w - 1) + Math.floor(i / w) / (d - 1) - 0.7) * 20));
  });
  const next = normalizeMap(map);
  const panels = next.objects.filter((o) => isPerimeterId(o.id));
  expect(panels.length).toBeGreaterThan(40);
  expect(panels.filter((o) => o.transform.size[0] === 6).length).toBeGreaterThan(12);
  for (let side = 0; side < 4; side++) {
    const xAxis = side % 2 === 0;
    const pieces = panels.filter((o) => o.id.startsWith('manduck-perimeter-' + side + '-'));
    let edge = -30;
    for (const {
      transform: { position, size }
    } of pieces) {
      const along = position[xAxis ? 0 : 2];
      expect(along - size[0] / 2).toBeCloseTo(edge);
      const inside = (side < 2 ? -1 : 1) * (30 - size[2] / 2);
      edge = along + size[0] / 2;
      for (let j = 0; j <= 20; j++) {
        const t = edge - (size[0] * j) / 20;
        const ground = sampleTerrainHeight(next, xAxis ? t : inside, xAxis ? inside : t);
        if (position[1] > ground || position[1] + size[1] < ground + 2.399) throw Error('uncovered ' + side + ' ' + t);
      }
    }
    expect(edge).toBeCloseTo(30);
  }
  expect(normalizeMap(next).objects).toEqual(next.objects);
});

it('does not insert a ring into a failed request, preview, authored ring or indoor room', async () => {
  const chat = vi.spyOn(model, 'llmChat').mockResolvedValue('');
  try {
    const field = createEmptyMap('农场', 'farm', [60, 16, 60]);
    await expect(generateMapCodeSuggestion('农场',field,[],{...first,approvedCode:undefined,levelDesign:undefined})).rejects.toThrow();
    expect(field.perimeter).toBeFalsy();
    const valid = await generateMapCodeSuggestion('农场',field,[],first);
    const ring = applyMapOperations(field, valid.operations);
    expect(ring.perimeter).toBeDefined();
    const room = createEmptyMap('厅', 'hall', [60, 13, 28], 'voxel', 'indoor', [60, 13, 28]);
    for (const base of [field, ring, room]) {
      const s = await generateMapCodeSuggestion('大厅', base, [], { ...first, discoveryOnly: base === field });
      expect(s.operations.some((op) => op.type === 'perimeter.set')).toBe(false);
    }
  } finally {
    chat.mockRestore();
  }
});
