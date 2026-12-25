import * as THREE from 'three';
import { createIndoorReflection } from './manduckWorkshopLighting';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { applyAuthoredMaterial, authoredMaterialLayers } from './authoredMaterials';
import { applyVoxelFinish } from './voxelFinish';
import {
  AIPrimitiveBatcher,
  RuntimeIndex
} from '@voxel-studio/render-runtime';
import {
  applyMaterialSurfaceBinding,
  compileModelMaterialTags,
  createEffectRuntime
} from '@voxel-studio/render-runtime/effects';
import materialTagVocabulary from '@voxel-studio/render-runtime/model/material-tags-v1.json';
import type { MapAsset } from '../shared/map';
import { calculateModelVisualFrame, type Aabb } from '../shared/modelBounds';
import { enforceReadableFoliageColors } from '../shared/modelColorPolicy';
import { filterMaterialTags, type MapMaterialTagPolicy } from '../shared/materialTagPolicy';
import { buildModelGroup, safeModelScale } from './modelRenderer';
import { MapObjectCulling, type MapObjectCullingStats } from './mapObjectCulling';
import { requiresRuntimeStandaloneMaterialTag } from './mapMaterialTagBatchPolicy';
import { WorldForgeMaterialTagRuntime } from './materialTagRuntimeAdapter';
import { applyMaterialMatcapBinding } from './materialTagMatcapRuntime';

export interface MapPrimitiveBatchInput {
  objectId: string;
  objectGroup: THREE.Group;
  asset: MapAsset;
  assetTags: string[];
  litWindow?: boolean|'roof';
  generatedInterior?: boolean;
  generatedExterior?: boolean;
}

export interface MapPrimitiveBatchOptions {
  indoorDaylight?: boolean;
  scene: THREE.Scene;
  renderer?: THREE.WebGLRenderer;
  modelsRoot: THREE.Group;
  materialTagPolicy: MapMaterialTagPolicy;
  workSliceMs?: number;
  yieldTask?: () => Promise<void>;
}

export interface MapPrimitiveBatchResult {
  root: THREE.Group;
  runtimeIndex: RuntimeIndex;
  handledObjectIds: Set<string>;
  setWindowLight: (intensity:number)=>void;
  pickables: THREE.Object3D[];
  syncObjectTransform: (objectId: string) => void;
  updateCulling: (camera: THREE.Camera, maxDistance: number) => MapObjectCullingStats;
  updateMaterialEffects: (elapsedSeconds: number, camera: THREE.Camera) => void;
  restoreMaterialEffects: () => void;
  syncEnvironment: (
    environmentMap: THREE.Texture | null,
    waterEnvironmentMap: THREE.Texture | null
  ) => void;
  getBatchMeshes: () => THREE.Object3D[];
  getStats: () => MapPrimitiveBatchStats;
  dispose: () => void;
}

export interface MapPrimitiveBatchStats {
  totalParts: number;
  batchableParts: number;
  instancedParts: number;
  batchedMeshParts: number;
  fallbackMeshParts: number;
  fallbackVisualClones: number;
  buildYieldCount: number;
  maxBuildSliceMs: number;
  batchCount: number;
  effectBatchCount: number;
  effectBatchParts: number;
  runtimeIndexPartRefs: number;
  orphanPartRefs: number;
  orphanInstanceRefs: number;
  culled: number;
  tested: number;
}

interface ModelNode {
  id: string;
  parent?: string;
  tags?: unknown[];
  transform?: {
    pos?: [number, number, number];
    quat?: [number, number, number, number];
    scale?: [number, number, number];
  };
  mesh?: {
    type: string;
    params?: Record<string, unknown>;
    color?: number;
    material?: Record<string, unknown>;
  };
}

interface BatchPart {
  id: string;
  parent?: string;
  isGroup: boolean;
  tags: unknown[];
  offset: { x: number; y: number; z: number };
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  scale: { x: number; y: number; z: number };
  mesh?: {
    type: string;
    geometry: Record<string, unknown>;
    material: Record<string, unknown>;
  };
  materialTagBaseRecipe?: Record<string, unknown>;
  materialTagRequiresRuntimeStandalone?: boolean;
  paintedMetal?: boolean;
}

interface PreparedTemplate {
  group: THREE.Group | null;
  modelJson: unknown;
  bounds: Aabb;
  parts: BatchPart[];
  parentChains: Map<string, THREE.Matrix4>;
  usedByFallback: boolean;
}

/**
 * Shared, scene-level primitive batching for generated map assets.
 *
 * Unlike the former `mapAssetInstancing` shortcut, this uses the same runtime
 * path as Voxel Studio: primitive families from every asset share batches, the
 * batch key includes the material-tag base recipe, and tag effects that need a
 * per-object runtime deliberately stay as regular meshes.
 */
export async function buildMapPrimitiveBatches(
  inputs: MapPrimitiveBatchInput[],
  options: MapPrimitiveBatchOptions
): Promise<MapPrimitiveBatchResult> {
  const root = new THREE.Group();
  root.name = 'mapPrimitiveBatches';
  const runtimeIndex = new RuntimeIndex();
  const objectCulling = new MapObjectCulling(runtimeIndex);
  let cullingStats: MapObjectCullingStats = { tested: 0, culled: 0 };
  const surfaceBindings: Array<{ material: THREE.Material; binding: Record<string, unknown> }> = [];
  const effectRuntime = createEffectRuntime().runtime;
  const panes=new Set<THREE.MeshStandardMaterial>();
  const metals=new Set<THREE.MeshStandardMaterial>();
  let reflection: THREE.DataTexture | undefined;
  const syncReflection = (environment: THREE.Texture | null) => {
    for (const metal of metals) {
      const next = environment ? null : (reflection ??= createIndoorReflection());
      if (metal.envMap===next) continue;
      metal.envMap=next;
      metal.envMapIntensity=environment ? 1 : .72;
      metal.needsUpdate=true;
    }
  };
  const batcher = new AIPrimitiveBatcher({
    runtimeIndex,
    celBatchable: true,
    batchedMeshable: true,
    onBatchMaterialReady: (material, source, baseRecipe, mesh) => {
      applyCoplanarDepthLayer(material, source);
      applyBaseRecipe(material, baseRecipe, mesh, effectRuntime, surfaceBindings);
      if (!baseRecipe?.stockFinish && baseRecipe?.voxelFinish!=='timber') applyAuthoredMaterial(material, baseRecipe?.materialId);
      applyVoxelFinish(material, baseRecipe?.voxelFinish, baseRecipe?.materialId, !!baseRecipe?.stockFinish);
      if (baseRecipe?.windowTrim) material.userData.daylightTrim=true;
      const finish=getMandalaMaterial(baseRecipe?.stockFinish && baseRecipe.voxelFinish==='enamel'
        ? baseRecipe.materialId : baseRecipe?.paintedMetal);
      if (finish && material instanceof THREE.MeshStandardMaterial && !material.envMap) {
        material.metalness=finish.metalness ?? material.metalness;
        material.roughness=finish.roughness ?? material.roughness;
        metals.add(material);
      }
      if (baseRecipe?.roofGlass && material instanceof THREE.MeshStandardMaterial) {
        material.color.setHex(0xb4e2ea);
        material.transparent=true;
        material.opacity=.13;
        material.roughness=.24;
        material.depthWrite=false;
        material.userData.roofGlass=true;
      }
      if (typeof baseRecipe?.windowGlass==='number' && material instanceof THREE.MeshStandardMaterial) {
        material.emissive.setHex(baseRecipe.windowGlass);
        material.emissiveIntensity=.42;
        material.userData.manduckWindow=true;
        panes.add(material);
      }
    }
  });
  batcher.resetScene(root);

  const templates = new Map<string, Promise<PreparedTemplate>>();
  const preparedTemplates = new Set<PreparedTemplate>();
  const handledObjectIds = new Set<string>();
  const objectGroups = new Map<string, THREE.Group>();
  let fallbackVisualClones = 0;
  // Leave enough of a 16.7ms frame for the old scene to keep rendering while a
  // large replacement scene is assembled.  Twelve milliseconds of JS plus the
  // existing render pass routinely missed several consecutive frames.
  const workSliceMs = Math.max(0, options.workSliceMs ?? 6);
  const yieldTask = options.yieldTask ?? yieldMainThread;
  let sliceStartedAt = performance.now();
  let buildYieldCount = 0;
  let maxBuildSliceMs = 0;
  const yieldIfNeeded = async (): Promise<void> => {
    const elapsed = performance.now() - sliceStartedAt;
    maxBuildSliceMs = Math.max(maxBuildSliceMs, elapsed);
    if (!Number.isFinite(workSliceMs) || elapsed < workSliceMs) return;
    await yieldTask();
    buildYieldCount += 1;
    sliceStartedAt = performance.now();
  };

  for (const input of inputs) {
    objectGroups.set(input.objectId, input.objectGroup);
    const template = await takeTemplate(input.asset, templates, options.materialTagPolicy, yieldIfNeeded, input.litWindow===true && options.indoorDaylight ? 'daylight' : input.litWindow, input.generatedInterior || input.generatedExterior || input.asset.tags?.includes('finish-voxel'));
    await yieldIfNeeded();
    preparedTemplates.add(template);
    const batchableNodeIds = new Set<string>();
    batcher.reset();
    let checkedParts = 0;
    for (const part of template.parts) {
      checkedParts += 1;
      if (checkedParts % 32 === 0) await yieldIfNeeded();
      const assessment = batcher.canBatch(part, { modelId: input.objectId });
      if (!assessment.eligible) continue;
      if (batcher.stagePart(part, assessment, input.objectId, template.parentChains.get(part.id))) {
        batchableNodeIds.add(part.id);
      }
    }
    input.objectGroup.updateWorldMatrix(true, false);
    batcher.compile(input.objectId, input.objectGroup);
    const needsFallback = template.parts.some((part) => part.mesh && !batchableNodeIds.has(part.id));
    const templateGroup = needsFallback ? await ensureTemplateGroup(template, yieldIfNeeded) : null;
    const fallback = addFallbackVisual(input, templateGroup, template.bounds, batchableNodeIds, runtimeIndex);
    fallbackVisualClones += fallback.cloned ? 1 : 0;
    template.usedByFallback = fallback.usedByFallback || template.usedByFallback;
    handledObjectIds.add(input.objectId);
    await yieldIfNeeded();
  }

  const materialTagRuntime = new WorldForgeMaterialTagRuntime({
    scene: options.scene,
    renderer: options.renderer,
    runtimeIndex,
    batchParent: root,
    objectGroups,
    materialTagPolicy: options.materialTagPolicy,
    effectBatchMinGroupSize: 8
  });
  materialTagRuntime.apply(options.modelsRoot);
  syncReflection(options.scene.environment);
  await yieldIfNeeded();
  maxBuildSliceMs = Math.max(maxBuildSliceMs, performance.now() - sliceStartedAt);
  const getBatchMeshes = (): THREE.Object3D[] => [
    ...batcher.getInstancedMeshes(),
    ...batcher.getBatchedMeshes(),
    ...materialTagRuntime.getBatchMeshes()
  ];
  const pickables = getBatchMeshes();
  const resolveHit = (hit: THREE.Intersection): string | null => {
    const partId = runtimeIndex.getPartIdFromHit(hit);
    if (typeof partId !== 'string') return null;
    const separator = partId.lastIndexOf(':');
    return separator > 0 ? partId.slice(0, separator) : null;
  };
  for (const mesh of pickables) mesh.userData.resolveMapObjectId = resolveHit;

  return {
    root,
    runtimeIndex,
    handledObjectIds,
    setWindowLight: intensity=>{ for(const material of panes) material.emissiveIntensity=intensity; },
    pickables,
    syncObjectTransform: (objectId) => {
      const changed = objectGroups.get(objectId);
      if (!changed) return;
      for (const [candidateId, group] of objectGroups) {
        if (group !== changed && !isDescendantOf(group, changed)) continue;
        batcher.updateModelInstanceMatrices(candidateId);
        materialTagRuntime.syncObjectTransform(candidateId);
      }
    },
    updateCulling: (camera, maxDistance) => {
      cullingStats = objectCulling.update(camera, maxDistance);
      return cullingStats;
    },
    updateMaterialEffects: (elapsedSeconds, camera) => {
      effectRuntime.updateRuntimeUniforms(root, {
        uTime: elapsedSeconds,
        uChargeLevel: 1
      });
      materialTagRuntime.updateRuntimeUniforms(elapsedSeconds, camera);
    },
    restoreMaterialEffects: () => {
      restoreBaseMaterialEffects(root, effectRuntime);
      materialTagRuntime.restoreShaderEffects();
    },
    syncEnvironment: (environmentMap, waterEnvironmentMap) => {
      materialTagRuntime.syncEnvironment(environmentMap, waterEnvironmentMap);
      syncReflection(environmentMap);
    },
    getBatchMeshes,
    getStats: () => {
      const audit = batcher.getSceneAudit();
      const materialStats = materialTagRuntime.getStats();
      const runtimeAudit = auditRuntimeIndex(runtimeIndex);
      const instancedParts = audit.instancedParts ?? 0;
      const batchedMeshParts = (audit.batchedMeshParts ?? 0) + materialStats.effectBatchParts;
      // RuntimeIndex is the only count whose unit is consistently a live map
      // part. AIPrimitiveBatcher audit fields are source-template counts while
      // EffectBatchCoordinator reports expanded instances, so subtracting one
      // from the other used to hide hundreds of real standalone draws.
      const totalParts = runtimeAudit.partToRenderCount;
      return {
        totalParts,
        batchableParts: totalParts,
        instancedParts,
        batchedMeshParts,
        fallbackMeshParts: Math.max(0, totalParts - instancedParts - batchedMeshParts),
        fallbackVisualClones,
        buildYieldCount,
        maxBuildSliceMs,
        batchCount: (audit.batchCount ?? 0) + materialStats.effectBatchCount,
        ...materialStats,
        runtimeIndexPartRefs: runtimeAudit.partToRenderCount,
        orphanPartRefs: runtimeAudit.orphanPartRefs,
        orphanInstanceRefs: runtimeAudit.orphanInstanceRefs,
        ...cullingStats
      };
    },
    dispose: () => {
      objectCulling.dispose();
      reflection?.dispose();
      metals.clear();
      surfaceBindings.length = 0;
      materialTagRuntime.dispose();
      batcher.dispose();
      runtimeIndex.clear();
      for (const template of preparedTemplates) disposeUnusedTemplateResources(template);
    }
  };
}

function yieldMainThread(): Promise<void> {
  if (typeof requestAnimationFrame === 'function') {
    // Promise continuations run in the microtask checkpoint before paint when
    // resolved directly inside rAF. Resume in the following task instead.
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function takeTemplate(
  asset: MapAsset,
  templates: Map<string, Promise<PreparedTemplate>>,
  materialTagPolicy: MapMaterialTagPolicy,
  yieldIfNeeded: () => Promise<void>,
  litWindow:boolean|'daylight'|'roof'=false,
  generatedProp=false
): Promise<PreparedTemplate> {
  const key=asset.id+(litWindow==='roof' ? ':roof' : litWindow ? ':window' : '')+(generatedProp ? ':voxel' : '');
  let template = templates.get(key);
  if (!template) {
    template = prepareTemplate(asset, materialTagPolicy, yieldIfNeeded, litWindow, generatedProp);
    templates.set(key, template);
  }
  return template;
}

// A generated finish tag may cover both the body and ornament. Only borrow
// its reflectance when the model actually painted more than one metal tone.
const finishKeys = new Set(['materialId','coplanarDepthLayer','polygonOffset','polygonOffsetFactor','polygonOffsetUnits']);
function paintedMetalParts(nodes: ModelNode[]) {
  const byFinish = new Map<string,{colors:Set<number>; parts:ModelNode[]}>();
  for (const node of nodes) {
    const color=node.mesh?.color, mat=node.mesh?.material;
    if (typeof color!=='number' || !mat || Object.keys(mat).some(key=>!finishKeys.has(key))) continue;
    const finish=getMandalaMaterial(mat.materialId);
    if (!finish?.metalness || finish.category!=='金属' || finish.method!=='原模型基色') continue;
    const tags=node.tags as {tag?:string; value?:string}[] | undefined;
    if (!Array.isArray(tags) || !tags.some(t=>t?.tag==='base' && t.value==='metal') ||
      !tags.some(t=>t?.tag==='catalog-material' && t.value===finish.id)) continue;
    const group=byFinish.get(finish.id) ?? {colors:new Set<number>(),parts:[] as ModelNode[]};
    group.colors.add(color);
    group.parts.push(node);
    byFinish.set(finish.id,group);
  }
  return new Set([...byFinish.values()].flatMap(group=>group.colors.size>1 ? group.parts : []));
}

type RecipeEffects = { materialLayers?: Array<{ type: string; params?: Record<string, unknown> }> };

// Replace only the generic base. Keep explicit variants, material IDs and
// edited channels, including window glass and multicolour catalogue trim.
function useVoxelFinish(part: BatchPart, inherited?: unknown[]) {
  if (part.mesh?.type !== 'box' || part.materialTagRequiresRuntimeStandalone) return;
  const recipe:Record<string,unknown> = part.materialTagBaseRecipe ?? {key:'bare'};
  const tags = (inherited ?? part.tags) as {tag?:string; value?:string; variant?:string}[];
  const base = tags.find(t => t?.tag === 'base');
  if (base?.variant || tags.some(t => t?.tag === 'catalog-material')) return;
  if (!base) {
    if (!tags.length && !part.materialTagBaseRecipe) part.materialTagBaseRecipe={key:'bare:voxel-paint',voxelFinish:'paint'};
    return;
  }
  const name = base.value === 'wood' ? 'timber' : base.value === 'metal' ? 'enamel' :
    base.value === 'fabric' ? 'linen' : undefined;
  if (!name) return;
  const effects = recipe.effectPackage as RecipeEffects | undefined;
  const materialLayers = effects?.materialLayers?.filter(layer => layer.type !== 'Triplanar');
  const bindings = recipe.materialBindings as Record<string, unknown> | undefined;
  part.materialTagBaseRecipe = {
    ...recipe, key: `${recipe.key}:voxel-${name}`, voxelFinish: name,
    ...(effects && materialLayers ? { effectPackage: { ...effects, materialLayers } } : {}),
    ...(name === 'enamel' && bindings ? { materialBindings: { ...bindings, matcap: undefined } } : {})
  };
}

async function prepareTemplate(
  asset: MapAsset,
  materialTagPolicy: MapMaterialTagPolicy,
  yieldIfNeeded: () => Promise<void>,
  litWindow:boolean|'daylight'|'roof',
  generatedProp:boolean
): Promise<PreparedTemplate> {
  const modelJson = enforceReadableFoliageColors(asset.modelJson);
  const nodes = readNodes(modelJson);
  const painted=generatedProp ? paintedMetalParts(nodes) : undefined;
  const parts: BatchPart[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const part=toBatchPart(nodes[index], materialTagPolicy);
    if (painted?.has(nodes[index])) part.paintedMetal=true;
    parts.push(part);
    if ((index + 1) % 32 === 0) await yieldIfNeeded();
  }
  const compilerModel = { name: asset.name, parts };
  const compiled = compileModelMaterialTags(compilerModel, materialTagVocabulary);
  for (const entry of compiled.byPartId.values()) {
    const part = entry.part as BatchPart | undefined;
    if (!part) continue;
    if (entry.baseRecipe) part.materialTagBaseRecipe = entry.baseRecipe as Record<string, unknown>;
    if (requiresRuntimeStandaloneMaterialTag(entry)) part.materialTagRequiresRuntimeStandalone = true;
    else delete part.materialTagRequiresRuntimeStandalone;
  }
  for (const [index, part] of parts.entries()) {
    // Keep the frame, untagged panes and all standalone glass on their normal
    // recipes. Tint stained glass by the model's own colour, even when the
    // catalogue finish normally reads as a dark reflective object.
    const mat=part.mesh?.material;
    if (litWindow && mat && typeof mat.materialId==='string' && /^mandala-[\w-]+-glass(?:-|$)/.test(mat.materialId)) {
      if(litWindow==='roof') {
        delete mat.materialId;
        part.tags=[];
        delete part.materialTagRequiresRuntimeStandalone;
        part.materialTagBaseRecipe={key:'manduck:skylight',roofGlass:true};
        continue;
      }
      const tint=mat.materialId==='mandala-room-glass' ? 0xb7dff2 : typeof mat.color==='number' ? mat.color : 0xf1dcb7;
      mat.color=new THREE.Color(tint).multiplyScalar(.3).getHex();
      delete mat.materialId;
      part.tags=[];
      delete part.materialTagRequiresRuntimeStandalone;
      part.materialTagBaseRecipe={key:'manduck:window:'+tint,windowGlass:tint};
      continue;
    }
    if (litWindow==='daylight' && mat?.materialId==='mandala-alchemy-wood-walnut') {
      const recipe = part.materialTagBaseRecipe ?? {};
      part.materialTagBaseRecipe = { ...recipe, key: `${recipe.key ?? 'default'}:window-trim`, windowTrim:true };
    }
    const finish = getMandalaMaterial(part.mesh?.material.materialId);
    const stock=mat?.stockFinish;
    if (!litWindow && part.mesh?.type==='box' && !part.materialTagRequiresRuntimeStandalone &&
        (stock==='paint'||stock==='timber'||stock==='linen'||stock==='enamel'||stock==='tile')) {
      const recipe=part.materialTagBaseRecipe ?? {};
      const base=stock==='timber'?'wood':stock==='linen'?'fabric':'metal';
      part.materialTagBaseRecipe={...recipe,stockFinish:true,materialId:finish?.id,
        key:`${recipe.key??'default'}:stock-${stock}:${finish?.id??''}`};
      if (stock==='paint'||stock==='tile') part.materialTagBaseRecipe.voxelFinish=stock;
      else useVoxelFinish(part,[{tag:'base',value:base}]);
      continue;
    }
    if (finish) {
      const recipe = part.materialTagBaseRecipe ?? {};
      part.materialTagBaseRecipe = part.paintedMetal
        ? { ...recipe, paintedMetal: finish.id, key: `${recipe.key ?? 'default'}:paint=${finish.id}` }
        : { ...recipe, materialId: finish.id, key: `${recipe.key ?? 'default'}:finish=${finish.id}` };
    }
    // The generator writes both a base tag and the resolved catalogue ID.
    // Keep that swatch but light its boards in the same way as plain timber.
    // An ID alone can be a manual assignment and must keep its own shader.
    if (generatedProp && !litWindow && finish?.category==='木纹' && finish.method!=='原模型基色' &&
        !/-(?:bark|cork)$/.test(finish.id) && part.mesh?.type==='box' && !part.materialTagRequiresRuntimeStandalone &&
        Object.keys(nodes[index].mesh?.material ?? {}).every(k => finishKeys.has(k))) {
      const tags=nodes[index].tags as {tag?:string;value?:string}[] | undefined;
      if (Array.isArray(tags) && tags.some(t=>t.tag==='base' && t.value==='wood') &&
        tags.some(t=>t.tag==='catalog-material' && t.value===finish.id)) {
        useVoxelFinish(part,[{tag:'base',value:'wood'}]);
      }
    }
    if (generatedProp && !mat?.materialId && part.mesh &&
        Object.keys(nodes[index].mesh?.material ?? {}).every(k => finishKeys.has(k))) {
      // Library artists usually assign one base to a group. Respect the
      // compiler's resolved inheritance, including explicit child overrides.
      const inherited = compiled.byPartId.get(part.id)?.effectiveTags;
      useVoxelFinish(part, inherited);
    }
    const layer = part.mesh?.material.coplanarDepthLayer;
    if (typeof layer !== 'number' || layer <= 0) continue;
    const recipe = part.materialTagBaseRecipe ?? {};
    const key = typeof recipe.key === 'string' ? recipe.key : 'default';
    part.materialTagBaseRecipe = { ...recipe, key: `${key}:coplanar-depth=${layer}` };
  }

  const { bounds, rootOffset: [rootX, rootY, rootZ] } = calculateModelVisualFrame(modelJson);
  const rootOffset = new THREE.Matrix4().makeTranslation(
    rootX,
    rootY,
    rootZ
  );
  const byId = new Map(parts.map((part) => [part.id, part]));
  const parentChains = new Map<string, THREE.Matrix4>();
  const chainFor = (part: BatchPart, visited = new Set<string>()): THREE.Matrix4 => {
    const cached = parentChains.get(part.id);
    if (cached) return cached;
    const chain = rootOffset.clone();
    const parent = part.parent ? byId.get(part.parent) : undefined;
    if (parent && !visited.has(parent.id)) {
      const parentChain = chainFor(parent, new Set([...visited, part.id]));
      chain.copy(parentChain).multiply(matrixForPart(parent));
    }
    parentChains.set(part.id, chain);
    return chain;
  };
  for (let index = 0; index < parts.length; index += 1) {
    chainFor(parts[index]);
    if ((index + 1) % 32 === 0) await yieldIfNeeded();
  }
  return { group: null, modelJson, bounds, parts, parentChains, usedByFallback: false };
}

async function ensureTemplateGroup(
  template: PreparedTemplate,
  yieldIfNeeded: () => Promise<void>
): Promise<THREE.Group> {
  if (!template.group) {
    template.group = await buildModelGroup(template.modelJson);
    await yieldIfNeeded();
  }
  return template.group;
}

function readNodes(modelJson: unknown): ModelNode[] {
  const nodes = (modelJson as { nodes?: unknown[] })?.nodes;
  return Array.isArray(nodes) ? nodes.filter((node): node is ModelNode => Boolean(node && typeof node === 'object' && typeof (node as ModelNode).id === 'string')) : [];
}

function toBatchPart(node: ModelNode, materialTagPolicy: MapMaterialTagPolicy): BatchPart {
  const position = node.transform?.pos ?? [0, 0, 0];
  const quaternion = node.transform?.quat ?? [0, 0, 0, 1];
  const scale = safeModelScale(node.transform?.scale ?? [1, 1, 1]);
  const material = { ...(node.mesh?.material ?? {}) };
  if (material.color === undefined && node.mesh?.color !== undefined) material.color = node.mesh.color;
  return {
    id: node.id,
    ...(node.parent ? { parent: node.parent } : {}),
    isGroup: !node.mesh,
    tags: filterMaterialTags(node.tags, materialTagPolicy),
    offset: { x: position[0], y: position[1], z: position[2] },
    position: { x: position[0], y: position[1], z: position[2] },
    quaternion: { x: quaternion[0], y: quaternion[1], z: quaternion[2], w: quaternion[3] },
    scale: { x: scale[0], y: scale[1], z: scale[2] },
    ...(node.mesh ? { mesh: { type: node.mesh.type, geometry: node.mesh.params ?? {}, material } } : {})
  };
}

function matrixForPart(part: BatchPart): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(part.offset.x, part.offset.y, part.offset.z),
    new THREE.Quaternion(part.quaternion.x, part.quaternion.y, part.quaternion.z, part.quaternion.w),
    new THREE.Vector3(part.scale.x, part.scale.y, part.scale.z)
  );
}

function addFallbackVisual(
  input: MapPrimitiveBatchInput,
  template: THREE.Group | null,
  bounds: Aabb,
  batchableNodeIds: Set<string>,
  runtimeIndex: RuntimeIndex
): { usedByFallback: boolean; cloned: boolean } {
  if (!template) {
    addSelectionProxyFromAabb(input.objectGroup, bounds);
    return { usedByFallback: false, cloned: false };
  }
  const visual = cloneAssetVisual(template);
  if (hasAuthoredWater(template.userData.materialTagSource)) {
    // Batching removes the static basin/rim meshes from the visible fallback tree.
    // Keep one detached, geometry-sharing analysis tree so model-water masking can
    // still see the complete authored container instead of only the water placeholders.
    Object.defineProperty(visual.userData, 'materialTagClipSource', {
      value: template.clone(true),
      enumerable: false
    });
  }
  const batchedMeshes: THREE.Object3D[] = [];
  visual.traverse((child) => {
    if ((child as THREE.Mesh).isMesh && batchableNodeIds.has(String(child.userData.nodeId ?? ''))) {
      batchedMeshes.push(child);
    }
  });
  for (const mesh of batchedMeshes) {
    mesh.removeFromParent();
    const batchedMesh = mesh as THREE.Mesh;
    const materials: THREE.Material[] = Array.isArray(batchedMesh.material)
      ? batchedMesh.material
      : [batchedMesh.material];
    materials.forEach((material) => material.dispose());
  }
  if (!hasVisibleMesh(visual)) {
    addSelectionProxy(input.objectGroup, template);
    return { usedByFallback: false, cloned: true };
  }
  visual.traverse((child) => {
    child.userData.mapObjectId = input.objectId;
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      const rawPartId = String(child.userData.nodeId ?? '');
      if (rawPartId) {
        runtimeIndex.registerMesh(`${input.objectId}:${rawPartId}`, child, {
          modelId: input.objectId,
          rawPartId,
          source: 'worldforge-map-fallback',
          mode: 'fallback'
        });
      }
    }
  });
  input.objectGroup.add(visual);
  return { usedByFallback: true, cloned: true };
}

function applyBaseRecipe(
  material: THREE.Material,
  recipe: Record<string, unknown> | null,
  mesh: THREE.Object3D | null,
  effectRuntime: ReturnType<typeof createEffectRuntime>['runtime'],
  surfaceBindings?: Array<{ material: THREE.Material; binding: Record<string, unknown> }>
): void {
  if (!recipe) return;
  material.userData.worldforgeBaseMaterialTagRecipe = recipe;
  const effectPackage = recipe.effectPackage as RecipeEffects | undefined;
  const layers = authoredMaterialLayers(effectPackage?.materialLayers ?? [], recipe.materialId, material);
  if (layers.length) {
    effectRuntime.applyToMaterial(material, {
      schemaVersion: '1.0',
      materialLayers: layers.map((layer) => layer.type),
      layerParams: Object.fromEntries(layers.map((layer) => [layer.type, layer.params ?? {}]))
    });
  }
  const bindings = recipe.materialBindings as {
    surface?: Record<string, unknown>;
    matcap?: Record<string, unknown>;
  } | undefined;
  if (bindings?.surface) {
    applyMaterialSurfaceBinding(material, bindings.surface, null);
    material.userData.worldforgeMaterialSurfaceBinding = bindings.surface;
    if (mesh) mesh.userData.materialTags = mesh.userData.materialTags ?? [];
    surfaceBindings?.push({ material, binding: bindings.surface });
  }
  if (bindings?.matcap) applyMaterialMatcapBinding(material, bindings.matcap);
}

function applyCoplanarDepthLayer(material: THREE.Material, source: unknown): void {
  if (!source || typeof source !== 'object') return;
  const values = source as Record<string, unknown>;
  const layer = values.coplanarDepthLayer;
  if (typeof layer !== 'number' || layer <= 0) return;
  material.polygonOffset = true;
  material.polygonOffsetFactor = typeof values.polygonOffsetFactor === 'number' ? values.polygonOffsetFactor : 0;
  material.polygonOffsetUnits = typeof values.polygonOffsetUnits === 'number' ? values.polygonOffsetUnits : -layer;
  material.userData.coplanarDepthLayer = layer;
}

function hasAuthoredWater(modelJson: unknown): boolean {
  return readNodes(modelJson).some((node) => Array.isArray(node.tags) && node.tags.some((entry) => (
    entry !== null
    && typeof entry === 'object'
    && (entry as { tag?: unknown }).tag === 'water'
  )));
}

/** Reinstall base tag patches after a render-scheme reset removes shared material patches. */
function restoreBaseMaterialEffects(
  root: THREE.Object3D,
  effectRuntime: ReturnType<typeof createEffectRuntime>['runtime']
): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const recipe = material.userData?.worldforgeBaseMaterialTagRecipe;
      if (!recipe || typeof recipe !== 'object') continue;
      applyBaseRecipe(material, recipe as Record<string, unknown>, mesh, effectRuntime);
    }
  });
}

function cloneAssetVisual(template: THREE.Group): THREE.Group {
  const clone = template.clone(true);
  clone.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((entry) => entry.clone()) : mesh.material.clone();
  });
  return clone;
}

function hasVisibleMesh(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((child) => { if ((child as THREE.Mesh).isMesh) found = true; });
  return found;
}

function addSelectionProxy(objectGroup: THREE.Group, template: THREE.Object3D): void {
  const bounds = new THREE.Box3().setFromObject(template);
  if (bounds.isEmpty()) return;
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const geometry = new THREE.BoxGeometry(Math.max(0.001, size.x), Math.max(0.001, size.y), Math.max(0.001, size.z));
  geometry.translate(center.x, center.y, center.z);
  const proxy = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  proxy.name = 'selectionBounds';
  proxy.visible = false;
  proxy.userData.editorHelper = true;
  proxy.userData.skipShaderApply = true;
  objectGroup.add(proxy);
}

function addSelectionProxyFromAabb(objectGroup: THREE.Group, bounds: Aabb): void {
  const size = new THREE.Vector3(
    Math.max(0.001, bounds.max[0] - bounds.min[0]),
    Math.max(0.001, bounds.max[1] - bounds.min[1]),
    Math.max(0.001, bounds.max[2] - bounds.min[2])
  );
  const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
  geometry.translate(0, size.y * 0.5, 0);
  const proxy = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  proxy.name = 'selectionBounds';
  proxy.visible = false;
  proxy.userData.editorHelper = true;
  proxy.userData.skipShaderApply = true;
  objectGroup.add(proxy);
}

function isDescendantOf(object: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let current = object.parent;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

function disposeUnusedTemplateResources(template: PreparedTemplate): void {
  template.group?.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!template.usedByFallback) mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material) => material.dispose());
  });
}

function auditRuntimeIndex(runtimeIndex: RuntimeIndex): {
  partToRenderCount: number;
  orphanPartRefs: number;
  orphanInstanceRefs: number;
} {
  let orphanPartRefs = 0;
  let orphanInstanceRefs = 0;
  for (const [batchId, partIds] of runtimeIndex.batchToParts) {
    for (const partId of partIds) {
      const ref = runtimeIndex.partToRender.get(partId);
      if (!ref || ref.batchId !== batchId) orphanPartRefs += 1;
    }
  }
  for (const [partId, ref] of runtimeIndex.partToRender) {
    if (ref.mode !== 'instanced') continue;
    if (!ref.batchId || !runtimeIndex.batchToParts.get(ref.batchId)?.has(partId)) orphanPartRefs += 1;
    if (!ref.object?.isInstancedMesh || typeof ref.instanceId !== 'number' || !Number.isInteger(ref.instanceId) || ref.instanceId < 0) {
      orphanInstanceRefs += 1;
    }
  }
  return {
    partToRenderCount: runtimeIndex.partToRender.size,
    orphanPartRefs,
    orphanInstanceRefs
  };
}
