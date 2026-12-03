import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import materialTagVocabulary from '@voxel-studio/render-runtime/model/material-tags-v1.json';
import { RuntimeIndex } from '@voxel-studio/render-runtime';
import { compileModelMaterialTags } from '@voxel-studio/render-runtime/effects';
import { WorldForgeMaterialTagRuntime } from '../src/client/materialTagRuntimeAdapter';
import { applyAuthoredMaterial, authoredMaterialLayers } from '../src/client/authoredMaterials';
import { buildMapPrimitiveBatches } from '../src/client/mapPrimitiveBatching';
import { normalizeMaterialTagPolicy, type MapMaterialTagPolicy } from '../src/shared/materialTagPolicy';
import type { MapAsset } from '../src/shared/map';

describe('WorldForge material tag runtime', () => {
  it.each([undefined, 'red-white-vertical', 'red-white-horizontal', 'blue-white-vertical', 'red-white-checker'])(
    'renders %s fabric without forcing red stripes over model colors', variant => {
      const model = {name: 'canvas', parts: [{id: 'cloth', isGroup: false, mesh: {type: 'box'},
        tags: [{tag: 'base', value: 'fabric', variant}]}]};
      const layers = compileModelMaterialTags(model, materialTagVocabulary).byPartId.get('cloth')!.effectPackage!.materialLayers!;
      const material = new THREE.MeshStandardMaterial({color: 0x84997d});
      applyAuthoredMaterial(material, 'mandala-farm-fabric');
      const keep = variant === 'blue-white-vertical' || variant === 'red-white-checker';
      const filtered = authoredMaterialLayers(layers, 'mandala-farm-fabric', material);
      expect(filtered).toHaveLength(keep ? 1 : 0);
      expect(material.customProgramCacheKey().includes('wf-canvas')).toBe(!keep);
      expect(material.color.getHex()).toBe(0x84997d);
      material.dispose();
    }
  );

  it('uses hybrid glass for small voxel containers and physical transmission for large panes', () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.userData.mapObjectId = 'glass-object';
    modelRoot.userData.materialTagSource = {
      name: 'glass-asset',
      nodes: [{ id: 'glass', mesh: { type: 'box' }, tags: [{ tag: 'base', value: 'glass' }] }]
    };
    const small = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial());
    small.userData.nodeId = 'glass';
    modelRoot.add(small);
    modelsRoot.add(modelRoot);
    scene.add(modelsRoot);
    const runtime = createRuntime(scene, modelsRoot, new Map([['glass-object', modelRoot]]));
    runtime.apply(modelsRoot);
    const smallMaterial = small.material as THREE.Material & { userData: { glassParams?: Record<string, unknown> } };
    expect(smallMaterial.userData.glassParams).toMatchObject({ renderMode: 'hybrid', transmission: 0 });

    runtime.dispose();
    small.geometry.dispose();
    smallMaterial.dispose();

    const pane = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 0.08), new THREE.MeshStandardMaterial());
    const paneRoot = new THREE.Group();
    paneRoot.userData.mapObjectId = 'pane-object';
    paneRoot.userData.materialTagSource = modelRoot.userData.materialTagSource;
    pane.userData.nodeId = 'glass';
    paneRoot.add(pane);
    modelsRoot.add(paneRoot);
    const paneRuntime = createRuntime(scene, modelsRoot, new Map([['pane-object', paneRoot]]));
    paneRuntime.apply(modelsRoot);
    const paneMaterial = pane.material as THREE.Material & { userData: { glassParams?: Record<string, unknown> } };
    expect(paneMaterial.userData.glassParams).toMatchObject({ renderMode: 'physical', transmission: 0.95 });
    paneRuntime.dispose();
    pane.geometry.dispose();
    paneMaterial.dispose();
  });

  it('compiles striped and checked plastic fabric into fixed batchable recipes', () => {
    const model = {
      name: 'market-awning',
      parts: [
        { id: 'vertical', isGroup: false, mesh: { type: 'box' }, tags: [{ tag: 'base', value: 'fabric', variant: 'red-white-vertical' }] },
        { id: 'checker', isGroup: false, mesh: { type: 'box' }, tags: [{ tag: 'base', value: 'fabric', variant: 'blue-white-checker' }] }
      ]
    };
    const compiled = compileModelMaterialTags(model, materialTagVocabulary);

    expect(compiled.byPartId.get('vertical')?.baseRecipe).toMatchObject({
      effectPackage: { materialLayers: [expect.objectContaining({ type: 'Triplanar', params: expect.objectContaining({ pattern: 7, plankScale: 0.34 }) })] },
      materialBindings: { surface: expect.objectContaining({ roughness: 0.58 }) }
    });
    expect(compiled.byPartId.get('checker')?.baseRecipe).toMatchObject({
      effectPackage: { materialLayers: [expect.objectContaining({ type: 'Triplanar', params: expect.objectContaining({ pattern: 9, colorLo: [0.08, 0.24, 0.72] }) })] }
    });
  });

  it('compiles inherited Voxel Studio tags onto the matching model mesh', () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.userData.mapObjectId = 'rock-object';
    modelRoot.userData.materialTagSource = {
      name: 'tagged-rock',
      nodes: [
        { id: 'root', tags: [{ tag: 'base', value: 'stone' }] },
        {
          id: 'rock',
          parent: 'root',
          mesh: { type: 'box' },
          tags: []
        }
      ]
    };
    const group = new THREE.Group();
    group.userData.nodeId = 'root';
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x888888 })
    );
    mesh.userData.nodeId = 'rock';
    group.add(mesh);
    modelRoot.add(group);
    modelsRoot.add(modelRoot);
    scene.add(modelsRoot);

    const runtime = createRuntime(scene, modelsRoot, new Map([['rock-object', modelRoot]]));
    const result = runtime.apply(modelsRoot);

    expect(result.taggedParts).toBe(1);
    expect(result.appliedParts).toBe(1);
    expect(mesh.userData.effectSlots?.length).toBeGreaterThan(0);

    runtime.dispose();
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  it('rebinds tag-authored reflective surfaces when the HDRI environment changes', () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.userData.mapObjectId = 'marble-object';
    modelRoot.userData.materialTagSource = {
      name: 'marble',
      nodes: [{
        id: 'marble',
        mesh: { type: 'box' },
        tags: [{ tag: 'base', value: 'stone', variant: 'marble' }]
      }]
    };
    const material = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    mesh.userData.nodeId = 'marble';
    modelRoot.add(mesh);
    modelsRoot.add(modelRoot);
    scene.add(modelsRoot);

    const runtime = createRuntime(scene, modelsRoot, new Map([['marble-object', modelRoot]]));
    runtime.apply(modelsRoot);
    const environment = new THREE.Texture();

    expect(runtime.syncEnvironment(environment)).toBeGreaterThan(0);
    expect(material.envMap).toBe(environment);
    expect(runtime.syncEnvironment(null)).toBeGreaterThan(0);
    expect(material.envMap).toBeNull();

    runtime.dispose();
    environment.dispose();
    mesh.geometry.dispose();
    material.dispose();
  });

  it('keeps the PMREM material environment separate from the water panorama', () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const runtime = createRuntime(scene, modelsRoot, new Map());
    const syncEnvironment = vi.fn(() => 1);
    (runtime as unknown as { waterRuntime: {
      syncEnvironment: typeof syncEnvironment;
      clear: () => void;
      dispose: () => void;
    } }).waterRuntime = {
      syncEnvironment,
      clear: vi.fn(),
      dispose: vi.fn()
    };
    const materialEnvironment = new THREE.Texture();
    const waterPanorama = new THREE.Texture();

    expect(runtime.syncEnvironment(materialEnvironment, waterPanorama)).toBe(1);
    expect(syncEnvironment).toHaveBeenCalledWith(waterPanorama);

    runtime.dispose();
    materialEnvironment.dispose();
    waterPanorama.dispose();
  });

  it('filters disabled tag values before compiling runtime effects', () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.userData.mapObjectId = 'deer-object';
    modelRoot.userData.materialTagSource = {
      name: 'deer',
      nodes: [{ id: 'body', mesh: { type: 'box' }, tags: [{ tag: 'base', value: 'fur' }] }]
    };
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    mesh.userData.nodeId = 'body';
    modelRoot.add(mesh);
    modelsRoot.add(modelRoot);
    scene.add(modelsRoot);

    const runtime = createRuntime(
      scene,
      modelsRoot,
      new Map([['deer-object', modelRoot]]),
      normalizeMaterialTagPolicy(undefined)
    );
    const result = runtime.apply(modelsRoot);

    expect(result.taggedParts).toBe(0);
    expect(mesh.userData.effectSlots).toBeUndefined();
    runtime.dispose();
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  it.each([
    ['gold', 'lerp'],
    ['silver', 'lerp'],
    ['metal', 'tint']
  ])('applies the %s MatCap binding to standalone meshes', (tagValue, mode) => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.userData.mapObjectId = `${tagValue}-object`;
    modelRoot.userData.materialTagSource = {
      name: `${tagValue}-asset`,
      nodes: [{ id: 'part', mesh: { type: 'box' }, tags: [{ tag: 'base', value: tagValue }] }]
    };
    const material = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    mesh.userData.nodeId = 'part';
    modelRoot.add(mesh);
    modelsRoot.add(modelRoot);
    scene.add(modelsRoot);

    const runtime = createRuntime(scene, modelsRoot, new Map([[`${tagValue}-object`, modelRoot]]));
    const result = runtime.apply(modelsRoot);

    expect(result.skippedMatcaps).toBe(0);
    expect(result.appliedParts).toBe(1);
    expect(material.userData.worldforgeMaterialMatcapBinding).toMatchObject({
      enabled: true,
      textureName: tagValue,
      mode
    });
    expect(material.userData.shaderPatchChain).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'material-tag:matcap' })
    ]));

    runtime.dispose();
    mesh.geometry.dispose();
    material.dispose();
  });

  it('applies MatCap bindings to instanced batch materials', async () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const objectGroup = new THREE.Group();
    modelsRoot.add(objectGroup);
    scene.add(modelsRoot);
    const now = Date.now();
    const asset: MapAsset = {
      id: 'gold-asset',
      name: 'gold asset',
      prompt: 'gold cube',
      tags: [],
      modelJson: {
        nodes: [{ id: 'part', tags: [{ tag: 'base', value: 'gold' }], mesh: { type: 'box' } }]
      },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false },
      mode: 'voxel',
      createdAt: now,
      updatedAt: now
    };

    const result = await buildMapPrimitiveBatches(
      [{ objectId: 'gold-object', objectGroup, asset, assetTags: [] }],
      { scene, modelsRoot, materialTagPolicy: { disabled: [] } }
    );
    const batch = result.getBatchMeshes().find((object): object is THREE.InstancedMesh => (
      (object as THREE.InstancedMesh).isInstancedMesh
    ));
    const material = Array.isArray(batch?.material) ? batch.material[0] : batch?.material;

    expect(batch).toBeDefined();
    expect(material?.userData.worldforgeMaterialMatcapBinding).toMatchObject({
      enabled: true,
      textureName: 'gold',
      mode: 'lerp'
    });
    expect(material?.userData.shaderPatchChain).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'material-tag:matcap' })
    ]));

    result.dispose();
  });

  it('yields between primitive batch work slices without losing runtime references', async () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const objectGroup = new THREE.Group();
    modelsRoot.add(objectGroup);
    scene.add(modelsRoot);
    const yieldTask = vi.fn(async () => {});
    const now = Date.now();
    const asset: MapAsset = {
      id: 'sliced-asset',
      name: 'sliced asset',
      prompt: 'two cubes',
      tags: [],
      modelJson: {
        nodes: [
          { id: 'left', mesh: { type: 'box' } },
          { id: 'right', mesh: { type: 'box' }, transform: { pos: [2, 0, 0] } }
        ]
      },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 2, candidateCount: 2, fallbackUsed: false },
      mode: 'voxel',
      createdAt: now,
      updatedAt: now
    };

    const result = await buildMapPrimitiveBatches(
      [{ objectId: 'sliced-object', objectGroup, asset, assetTags: [] }],
      {
        scene,
        modelsRoot,
        materialTagPolicy: { disabled: [] },
        workSliceMs: 0,
        yieldTask
      }
    );
    const stats = result.getStats();

    expect(yieldTask).toHaveBeenCalled();
    expect(stats.buildYieldCount).toBeGreaterThan(0);
    expect(stats.maxBuildSliceMs).toBeGreaterThanOrEqual(0);
    expect(stats.runtimeIndexPartRefs).toBe(2);

    result.dispose();
  });

  it('gives the browser a render frame between large-map build slices', async () => {
    const scene = new THREE.Scene();
    const modelsRoot = new THREE.Group();
    const objectGroup = new THREE.Group();
    modelsRoot.add(objectGroup);
    scene.add(modelsRoot);
    vi.useFakeTimers();
    const renderFrames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      renderFrames.push(callback);
      return renderFrames.length;
    }));
    const now = Date.now();
    const asset: MapAsset = {
      id: 'frame-sliced-asset', name: 'frame sliced asset', prompt: 'cube', tags: [],
      modelJson: { nodes: [{ id: 'part', mesh: { type: 'box' } }] },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false },
      mode: 'voxel', createdAt: now, updatedAt: now
    };

    let completed = false;
    const building = buildMapPrimitiveBatches(
      [{ objectId: 'frame-sliced-object', objectGroup, asset, assetTags: [] }],
      { scene, modelsRoot, materialTagPolicy: { disabled: [] }, workSliceMs: 0 }
    ).then((result) => { completed = true; return result; });

    while (!renderFrames.length) await Promise.resolve();
    renderFrames.shift()!(performance.now());
    await Promise.resolve();
    expect(completed).toBe(false);
    await vi.runAllTimersAsync();
    while (!completed) {
      while (!renderFrames.length) await Promise.resolve();
      renderFrames.shift()!(performance.now());
      await vi.runAllTimersAsync();
    }
    const result = await building;

    expect(requestAnimationFrame).toHaveBeenCalled();
    expect(result.getStats().buildYieldCount).toBeGreaterThan(0);
    result.dispose();
  });
});

function createRuntime(
  scene: THREE.Scene,
  modelsRoot: THREE.Group,
  objectGroups: Map<string, THREE.Group>,
  materialTagPolicy: MapMaterialTagPolicy = { disabled: [] }
): WorldForgeMaterialTagRuntime {
  const batchParent = new THREE.Group();
  modelsRoot.add(batchParent);
  return new WorldForgeMaterialTagRuntime({
    scene,
    runtimeIndex: new RuntimeIndex(),
    batchParent,
    objectGroups,
    materialTagPolicy,
    effectBatchMinGroupSize: 8
  });
}
