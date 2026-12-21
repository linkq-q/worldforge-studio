import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { createRenderScheme, MANDUCK_FARM } from '../src/shared/renderScheme';
import {
  decodeWorldForgeTransfer,
  encodeMapTransfer,
  encodeRenderSchemeTransfer,
  encodeScenePackage,
  renderSchemeHdriFile
} from '../src/shared/scenePackage';
import { MapStore } from '../src/server/mapStore';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('portable WorldForge scene packages', () => {
  it('round-trips map and render scheme JSON envelopes', () => {
    const map = createEmptyMap('测试地图');
    const scheme = renderScheme();

    expect(decodeWorldForgeTransfer(encodeMapTransfer(map))).toMatchObject({ kind: 'map', map: { name: '测试地图' } });
    expect(decodeWorldForgeTransfer(encodeRenderSchemeTransfer(scheme))).toMatchObject({
      kind: 'render-scheme',
      renderScheme: { name: '黄昏方案' }
    });
  });

  it('packs the confirmed map, scheme and referenced EXR into one ZIP', () => {
    const map = createEmptyMap('完整场景');
    map.confirmedAt = 123;
    const scheme = renderScheme();
    const bytes = encodeScenePackage({
      map,
      renderScheme: scheme,
      hdri: { file: 'sunset.exr', bytes: new Uint8Array([1, 2, 3, 4]) }
    });

    const decoded = decodeWorldForgeTransfer(bytes);
    expect(decoded.kind).toBe('scene');
    if (decoded.kind !== 'scene') return;
    expect(decoded.map.confirmedAt).toBe(123);
    expect(renderSchemeHdriFile(decoded.renderScheme)).toBe('sunset.exr');
    expect([...decoded.hdri!.bytes]).toEqual([1, 2, 3, 4]);
  });

  it('keeps an HDR panorama referenced by a render scheme portable', () => {
    const map = createEmptyMap('HDR scene');
    map.confirmedAt = 123;
    const scheme = createRenderScheme({
      name: 'HDR scheme',
      renderPlan: {
        version: 2,
        baseSchemeId: 'render-natural',
        modules: [{ id: 'environment.hdri', params: { texture: 'sunset.hdr' } }]
      }
    });
    const bytes = encodeScenePackage({ map, renderScheme: scheme, hdri: { file: 'sunset.hdr', bytes: new Uint8Array([5, 6]) } });
    const decoded = decodeWorldForgeTransfer(bytes);
    expect(decoded.kind).toBe('scene');
    if (decoded.kind !== 'scene') return;
    expect(renderSchemeHdriFile(decoded.renderScheme)).toBe('sunset.hdr');
    expect(decoded.hdri?.file).toBe('sunset.hdr');
  });

  it('imports as a new project, remaps assets, and avoids overwriting a different EXR', async () => {
    const store = await createStore();
    const asset = await store.saveAsset({
      name: '树',
      prompt: '树',
      mode: 'standard',
      modelJson: { nodes: [] }
    });
    const source = createEmptyMap('森林', undefined, undefined, 'standard');
    const object = createMapObject('树', asset.id);
    source.objects.push(object);
    source.assets = [asset];

    const imported = await store.importMap(source, 'render-imported');
    expect(imported.id).toBe(source.id);
    expect(imported.name).toBe('森林（导入）');
    expect(imported.renderSchemeId).toBe('render-imported');
    expect(imported.objects[0].assetId).not.toBe(asset.id);
    expect(imported.assets?.[0].id).toBe(imported.objects[0].assetId);
    expect(imported.assetGenerationMode).toBe('standard');

    expect(await store.importHdri('sky.exr', new Uint8Array([1, 2]))).toBe('sky.exr');
    expect(await store.importHdri('sky.exr', new Uint8Array([1, 2]))).toBe('sky.exr');
    const renamed = await store.importHdri('sky.exr', new Uint8Array([3, 4]));
    expect(renamed).toMatch(/^sky-import-\d+\.exr$/);
    expect([...await readFile(path.join(store.rootDir, 'hdri', renamed))]).toEqual([3, 4]);
    expect(await store.importHdri('dusk.hdr', new Uint8Array([5, 6]))).toBe('dusk.hdr');
  });

  it('round-trips builtin daylight with a portable map, leaving local-only settings unbound', async () => {
    const store = await createStore();
    const source = createEmptyMap('田庄', 'map-portable-light');
    source.renderSchemeId = MANDUCK_FARM.id;
    const transfer = decodeWorldForgeTransfer(encodeMapTransfer(source));
    if (transfer.kind !== 'map') throw new Error('expected_map');
    expect((await store.importMap(transfer.map)).renderSchemeId).toBe(MANDUCK_FARM.id);
    expect((await store.importMap(transfer.map, null)).renderSchemeId).toBeNull();
    expect((await store.importMap(transfer.map, 'render-imported')).renderSchemeId).toBe('render-imported');
    expect((await store.importMap({...transfer.map,renderSchemeId:'render-private'})).renderSchemeId).toBeNull();
  });

  it('allocates a new ID when an imported map ID already exists', async () => {
    const store = await createStore();
    const first = await store.importMap(createEmptyMap('First', 'map-demo'));
    const second = await store.importMap(createEmptyMap('Second', 'map-demo'));

    expect(first.id).toBe('map-demo');
    expect(second.id).not.toBe('map-demo');
    expect((await store.loadMap('map-demo')).name).toBe('First（导入）');
  });

  it('does not let sanitization collisions overwrite an existing map', async () => {
    const store = await createStore();
    await store.importMap(createEmptyMap('First', 'map-demo'));
    const imported = await store.importMap(createEmptyMap('Second', 'map-demo?'));

    expect(imported.id).toMatch(/^map-[a-z0-9-]+$/);
    expect(imported.id).not.toBe('map-demo');
    expect((await store.loadMap('map-demo')).name).toBe('First（导入）');
  });

  it('replaces an invalid imported map ID with a canonical one', async () => {
    const store = await createStore();
    const imported = await store.importMap(createEmptyMap('Invalid ID', '../../map-demo'));

    expect(imported.id).toMatch(/^map-[a-z0-9-]+$/);
    expect(imported.id).not.toBe('../../map-demo');
  });

  it('reads a shared HDRI library and keeps imported overrides local', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-shared-hdri-data-'));
    const sharedHdriDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-shared-hdri-library-'));
    tempDirs.push(rootDir, sharedHdriDir);
    await mkdir(sharedHdriDir, { recursive: true });
    await writeFile(path.join(sharedHdriDir, 'shared.exr'), new Uint8Array([1, 2]));
    const store = new MapStore({ rootDir, sharedHdriDir });

    expect((await store.listHdriTextures()).map((texture) => texture.file)).toContain('shared.exr');
    expect(await store.resolveHdriFile('shared.exr')).toBe(path.join(sharedHdriDir, 'shared.exr'));
    expect(await store.importHdri('shared.exr', new Uint8Array([1, 2]))).toBe('shared.exr');
    expect(await store.resolveHdriFile('shared.exr')).toBe(path.join(sharedHdriDir, 'shared.exr'));

    const renamed = await store.importHdri('shared.exr', new Uint8Array([3, 4]));
    expect(renamed).toMatch(/^shared-import-\d+\.exr$/);
    expect(await store.resolveHdriFile(renamed)).toBe(path.join(rootDir, 'hdri', renamed));
  });

  it('seeds golden starter data exactly once for a new data directory', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-starter-data-'));
    const starterDataDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-starter-source-'));
    tempDirs.push(rootDir, starterDataDir);
    await Promise.all(['maps', 'assets', 'render-schemes'].map((directory) => mkdir(path.join(starterDataDir, directory), { recursive: true })));

    const map = createEmptyMap('Starter meadow');
    const scheme = renderScheme();
    map.renderSchemeId = scheme.id;
    await Promise.all([
      writeFile(path.join(starterDataDir, 'maps', `${map.id}.json`), JSON.stringify(map)),
      writeFile(path.join(starterDataDir, 'render-schemes', `${scheme.id}.json`), JSON.stringify(scheme)),
      writeFile(path.join(starterDataDir, 'manifest.json'), JSON.stringify({ kind: 'worldforge-starter-data' }))
    ]);

    const store = new MapStore({ rootDir, starterDataDir });
    expect((await store.listMapSummaries()).map((summary) => summary.name)).toEqual(['Starter meadow']);
    await store.deleteMap(map.id);
    await store.ensureReady();
    expect(await store.listMapSummaries()).toEqual([]);
    expect(JSON.parse(await readFile(path.join(rootDir, '.starter-seed.json'), 'utf8'))).toMatchObject({ status: 'seeded' });
  });

  it('adds newly shipped shared schemes and palettes to existing data without overwriting local files', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-existing-data-'));
    const starterDataDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-updated-starter-'));
    tempDirs.push(rootDir, starterDataDir);
    await Promise.all([
      mkdir(path.join(rootDir, 'color-palettes'), { recursive: true }),
      mkdir(path.join(starterDataDir, 'render-schemes'), { recursive: true }),
      mkdir(path.join(starterDataDir, 'color-palettes'), { recursive: true })
    ]);
    await Promise.all([
      writeFile(path.join(rootDir, '.starter-seed.json'), JSON.stringify({ status: 'existing-data', createdAt: 1 })),
      writeFile(path.join(rootDir, 'color-palettes', 'palette-local.json'), JSON.stringify({
        id: 'palette-local',
        name: 'Local palette',
        colors: ['#123456', '#654321']
      })),
      writeFile(path.join(starterDataDir, 'manifest.json'), JSON.stringify({ kind: 'worldforge-starter-data' })),
      writeFile(path.join(starterDataDir, 'render-schemes', 'render-shared.json'), JSON.stringify({
        id: 'render-shared',
        name: 'Shared scheme'
      })),
      writeFile(path.join(starterDataDir, 'color-palettes', 'palette-shared.json'), JSON.stringify({
        id: 'palette-shared',
        name: 'Shared palette',
        colors: ['#ABCDEF', '#FEDCBA']
      })),
      writeFile(path.join(starterDataDir, 'color-palettes', 'palette-local.json'), JSON.stringify({
        id: 'palette-local',
        name: 'Starter replacement',
        colors: ['#FFFFFF', '#000000']
      }))
    ]);

    const store = new MapStore({ rootDir, starterDataDir });
    await store.ensureReady();

    expect((await store.loadRenderScheme('render-shared')).name).toBe('Shared scheme');
    expect((await store.loadColorPalette('palette-shared')).name).toBe('Shared palette');
    expect((await store.loadColorPalette('palette-local')).name).toBe('Local palette');

    await Promise.all([
      rm(path.join(rootDir, 'render-schemes', 'render-shared.json')),
      rm(path.join(rootDir, 'color-palettes', 'palette-shared.json')),
      writeFile(path.join(starterDataDir, 'color-palettes', 'palette-later.json'), JSON.stringify({
        id: 'palette-later',
        name: 'Later palette',
        colors: ['#112233', '#445566']
      }))
    ]);
    await store.ensureReady();
    expect((await store.loadColorPalette('palette-later')).name).toBe('Later palette');
    await expect(store.loadRenderScheme('render-shared')).rejects.toThrow();
    await expect(store.loadColorPalette('palette-shared')).rejects.toThrow();
  });

  it('rejects a map whose referenced assets are not embedded', async () => {
    const store = await createStore();
    const source = createEmptyMap('坏包');
    source.objects.push(createMapObject('缺失资产', 'asset-missing'));
    await expect(store.importMap(source)).rejects.toThrow('import_missing_embedded_asset');
  });
});

function renderScheme() {
  return createRenderScheme({
    name: '黄昏方案',
    renderPlan: {
      version: 2,
      baseSchemeId: 'render-natural',
      modules: [{
        id: 'environment.hdri',
        params: { texture: 'sunset.exr', exposure: 1.1, tint: '#ffc090' }
      }]
    }
  });
}

async function createStore(): Promise<MapStore> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'worldforge-scene-package-'));
  tempDirs.push(rootDir);
  const store = new MapStore({ rootDir });
  await store.ensureReady();
  return store;
}
