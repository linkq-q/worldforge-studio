import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MapStore } from '../src/server/mapStore';
import { analyzeAssetForLibrary, pendingAssetLibraryMetadata } from '../src/server/assetLibraryAi';
import { assetSlots, normalizeAssetTags } from '../src/shared/mapAssetMetadata';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('map asset metadata', () => {
  it('retains only supported structural namespaces and recognizes legacy spellings', () => {
    expect(normalizeAssetTags([' Slot:Stairs ', 'slot:ramp', 'slot:deck', 'slot:platform', 'slot:unknown', 'slot:sta:irs']))
      .toEqual(['slot:stairs', 'slot:ramp', 'slot:deck', 'slot:platform']);
    expect(assetSlots({ name: '旧模型', tags: ['slotstairs', 'slot:ramp', 'slotstairs', 'slotdeck', 'slotplatform'] }))
      .toEqual(['stairs', 'ramp', 'deck', 'platform']);
    expect(assetSlots({ name: '木梯', tags: ['slot:stairs'], libraryMetadata: { tags: ['slot:ramp'] } }))
      .toEqual(['ramp']);
  });

  it('recognizes only known unlabelled library pieces when name hints are allowed', () => {
    expect(assetSlots({ name: '木梯' })).toEqual(['stairs']);
    expect(assetSlots({ name: '木质夹层', tags: ['indoor', 'wood-floor'] })).toEqual(['deck']);
    expect(assetSlots({ name: '木梯', tags: ['indoor'] }, false)).toEqual([]);
    expect(assetSlots({ name: '木梯雕塑', tags: ['wood'] })).toEqual([]);
  });

  it('keeps curated slot tags across library reload and pack import', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-slot-labels-'));
    tempDirs.push(rootDir);
    const store = new MapStore({ rootDir });
    const library = await store.createAssetLibrary({ name: '楼梯套件' });
    const source = await store.saveAsset({ name: '弧形', prompt: 'steps', tags: ['slot:stairs'], modelJson: { nodes: [] } });
    expect((await store.loadAsset(source.id)).tags).toEqual(['slot:stairs']);
    const { asset } = await store.addAssetLibrarySnapshot(library.id, source, {});
    await store.updateAssetLibraryEntry(library.id, asset.id, { metadata: { tags: ['slot:ramp'] } });
    const imported = await store.importAssetLibrary(await store.exportAssetLibrary(library.id));
    expect(assetSlots(imported.assets[0])).toEqual(['ramp']);
    const analyzed = await analyzeAssetForLibrary(imported.assets[0], {
      fetchImpl: async () => Response.json({ ok: true, content: JSON.stringify({ tags: ['arch', 'slot:deck'] }) })
    });
    expect(analyzed.tags).toEqual(['slot:ramp', 'arch']);
    expect(pendingAssetLibraryMetadata(imported.assets[0]).tags).toEqual(['slot:ramp']);
  });

  it('normalizes semantic asset tags without mixing arbitrary text', () => {
    expect(normalizeAssetTags([' Tree ', 'vegetation', 'TREE', '树', 'rock!'])).toEqual([
      'tree', 'vegetation', 'rock'
    ]);
  });

  it('persists tags and derives footprint metadata from the generated model', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-asset-metadata-'));
    tempDirs.push(rootDir);
    const store = new MapStore({ rootDir });
    const asset = await store.saveAsset({
      name: 'Tagged tree',
      prompt: 'tree',
      tags: ['tree', 'vegetation'],
      light: { kind: 'spot', color: '#80c8ff', intensity: 6, range: 14, offset: [0, 0.5, 0], direction: [0, -1, 0], coneAngleDegrees: 42, penumbra: 0.3 },
      modelJson: {
        format: 2,
        nodes: [{
          id: 'trunk',
          transform: { pos: [0, 1, 0] },
          mesh: { type: 'box', params: { width: 2, height: 2, depth: 2 } }
        }]
      }
    });

    expect(asset.tags).toEqual(['tree', 'vegetation']);
    expect(asset.footprintRadius).toBeGreaterThanOrEqual(1);
    expect(asset.sizeClass).toBe('medium');
    expect(asset.light).toEqual({
      kind: 'spot', color: '#80c8ff', intensity: 6, range: 14,
      offset: [0, 0.5, 0], direction: [0, -1, 0], coneAngleDegrees: 42, penumbra: 0.3
    });
    expect((await store.loadAsset(asset.id)).tags).toEqual(['tree', 'vegetation']);
    expect((await store.loadAsset(asset.id)).light?.kind).toBe('spot');
  });
});
