import { paintGuideBands } from './guideBands';
import * as THREE from 'three';
import { structureMesh, structureTile } from './structureSurface';
import { loadAuthoredImage, authoredPattern, applyAuthoredMaterial } from './authoredMaterials';
import { rugDimensions } from '../shared/rugDesign';
import { loomTexture } from './rugLoom';
import { playingCourts } from '../shared/playingCourts';
import { playingCourtPaint } from './playingCourtPaint';
import { ornamentedRugTexture } from './ornamentedRug';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { ISLAND_SAND, isSiteMaterial } from '../shared/manduckGround';
import { sitePattern, streetMask } from './siteSurface';
import { MANDUCK_SCENE_LIBRARY } from '../shared/manduckLibrary';
import { MANDUCK_FARM } from '../shared/renderScheme';
import { createRoomCutaway } from './roomCutaway';
import { buildIndoorBounce } from './indoorBounce';
import { buildIndoorSkylights, indoorDaylight, indoorKey, indoorWindowPanes, indoorWindowSky } from './manduckIndoorDaylight';
import { createGlassQualityControl } from './mapGlassQuality';
import { mapOceanCoast, sampleCoastGrid, type CoastGrid, type OceanCoastField } from '../shared/oceanCoast';
import {
  getMapPlayerMetrics,
  PLAYER_SPAWN_OBJECT_ID,
  ROOM_SURFACES,
  SUN_OBJECT_ID,
  buildRoomShellSegments,
  getMapBounds,
  getPlayerSpawnYaw,
  getSpawnPoints,
  getSunPosition,
  normalizeMap,
  sampleTerrainHeight,
  terrainIndex,
  terrainPointAt,
  type EditableMap,
  type MapAsset,
  type MapObject,
  type MapPaintStroke,
  type MapSurface,
  type MapWaterBody,
  type RoomShellSegment,
  type RoomSurface,
  type RoomWallDisplayMode
} from '../shared/map';
import { buildModelGroup } from './modelRenderer';
import { buildMapPrimitiveBatches } from './mapPrimitiveBatching';
import { buildTerrainSnowLayer, createTerrainSnowTexture } from './terrainSnow';
import {
  createTerrainColorSampler,
  terrainSemanticSurfaceWeight,
  type TerrainPaletteColors,
  type TerrainSurfaceWeightSampler
} from './terrainAppearance';
import { buildMapGrassField, deriveContactAwareGrassMap, grassSurfaceCoverage } from './mapGrassRenderer';
import { combinedGrassDensity } from '../shared/mapGrass';
import { assetKit } from '../shared/mapAssetMetadata';
import { applyStructurePigments, structurePigments } from './structureFinish';
import { galleryFloor } from './galleryFloor';
import { trimDeckPanel } from './deckPanelGeometry';
import { fitBoundsToBox, foundationDeckPanels, foundationVisualSkinBox, type MapFoundation } from '../shared/mapFoundation';
import { calculateModelVisualBounds, type Aabb } from '../shared/modelBounds';
import { buildFoundationGeometry } from './foundationGeometry';
import {
  DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE,
  DEFAULT_RUNTIME_ROAD_COLORS,
  DEFAULT_RUNTIME_GRASS_STYLE,
  type RuntimeTerrainMaterialStyle,
  type RuntimeGrassStyle,
} from '../shared/renderPlan';
import {
  addMaterialShaderPatch,
  hasMaterialShaderPatch
} from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';
import type { RuntimeIndex } from '@voxel-studio/render-runtime';
import type { MapPrimitiveBatchStats } from './mapPrimitiveBatching';
import type { MeshCollisionWorld } from './mapMeshCollision';
import type { Vec3 } from '../shared/protocol';
import { finishRecipe, roomFinish } from '../shared/roomFinishLibrary';
import { drawRoomPattern, roomPatternCell } from './roomFinishPatterns';
import { roomRelief, type RoomReliefCache } from './roomFinishRelief';
import { buildIndoorContactShadows, drawIndoorEdgeShade, rugOffset } from './manduckContact';
import { buildMapLocalLights, resolvedMapObjectLight } from './mapLocalLights';
import { isPointInsidePlayableArea } from '../shared/mapLayout';
import { isStonePaving } from '../shared/visualDirection';
import { createStonePaving } from './manduckPaving';
import { isPointInsideWaterBody, riverEdgePairs, riverPathSamples, sampleRiverProfile, waterBoundaryPoints, waterSurfaceLevelAt } from '../shared/mapWater';
import { mapGuidePolyline } from '../shared/mapGuide';
import type {
  SceneVisualZone,
  TerrainSurfaceRecipe,
  VisualTimeOfDay,
  VisualZoneTag,
  VisualZoneRegion
} from '../shared/visualDirection';
import {
  activeInteriorRugs,
  activeInteriorSurfaceFinish,
  type ProceduralRug,
  type SurfaceFinishRecipe
} from '../shared/interiorArtDirection';
import { createPaletteColorMatcher, inferPaletteRole, normalizePaletteRole, type ColorPalette } from '../shared/colorPalette';
import { paletteTerrainColors } from './colorPaletteRuntime';
import { propRenderer } from '../shared/manduckPropLook';
import { PaletteMaterialRuntime, type PaletteCoverageReport } from './paletteMaterialRuntime';
import { resolveMapModelZFighting } from './modelZFighting';
import { SceneArtRuntime, validateSceneArtTargets } from './sceneArtRuntime';
import type { SceneArtPlan } from '../shared/sceneArt';
import { createMapObjectLight } from '../shared/map';
import { buildTerraceMesh, isTerraceTerrain, terraceVertexLevel, terraceLevelHeight } from '../shared/terrainTerrace';

export interface RenderedMapDebugStats extends MapPrimitiveBatchStats {
  grassLayers: number;
  grassBlades: number;
  grassFlowers: number;
  grassDrawCalls: number;
  streaming?: {
    terrainTiles: number;
    contentChunks: number;
    buildings: number;
    ecologyInstances: number;
    texturePixels: number;
    collisionTriangles: number;
    collisionMeshes: number;
    pendingTiles: number;
    unloadedTiles: number;
    finestTerrainSpacing: number;
    lastTerrainBuildMs: number;
    maxTerrainBuildMs: number;
    lastTerrainSampleMs: number;
    lastTerrainRenderMs: number;
    lastTerrainCollisionMs: number;
  };
}

export interface MapBuildProfile {
  setupMs: number;
  primitiveBatchMs: number;
  objectVisualMs: number;
  finalizeMs: number;
  totalMs: number;
}

export interface RenderedMap {
  group: THREE.Group;
  modelsRoot: THREE.Group;
  runtimeIndex: RuntimeIndex;
  objectGroups: Map<string, THREE.Group>;
  pickables: THREE.Object3D[];
  buildProfile: MapBuildProfile;
  syncObjectTransform: (objectId: string) => void;
  update: (deltaTime: number, camera: THREE.Camera, maxDistance: number) => void;
  restoreMaterialEffects: () => void;
  syncMaterialEnvironment: (
    environmentMap: THREE.Texture | null,
    waterEnvironmentMap: THREE.Texture | null
  ) => void;
  getRuntimeBatchMeshes: () => THREE.Object3D[];
  setGrassStyle: (style: RuntimeGrassStyle) => void;
  setSceneArt: (plan: SceneArtPlan | null, palette?: ColorPalette) => void;
  setTerrainMaterialStyle: (style: RuntimeTerrainMaterialStyle) => void;
  setColorPalette: (palette: ColorPalette | null) => PaletteCoverageReport;
  getColorPaletteCoverage: () => PaletteCoverageReport;
  setWeatherSurface: (wetness: number, snowCover: number) => void;
  setSandFlowStrength: (strength: number) => void;
  setRoomWallDisplayMode: (mode: RoomWallDisplayMode, camera: THREE.Camera) => void;
  setLightingTimeOfDay: (timeOfDay: VisualTimeOfDay) => void;
  setIndoorDaylight?: (enabled: boolean) => void;
  setLightingQuality: (quality: number) => void;
  setLightingSoloObjectId: (objectId: string | null) => void;
  setLightingHelpersVisible: (visible: boolean) => void;
  interactGrass: (position: Vec3, elapsedSeconds: number) => void;
  clearGrassInteraction: () => void;
  getDebugStats: () => RenderedMapDebugStats;
  /** Present only for derived streaming worlds; play mode reads the live nearby BVHs. */
  getCollisionWorld?: () => MeshCollisionWorld | null;
  /** Render runtimes use this to rebind scoped water/material capabilities after a chunk swap. */
  subscribeContentChanges?: (listener: () => void) => () => void;
  /** Keeps directional-shadow coverage on the resident play area instead of the full world box. */
  getActiveLightingBounds?: () => { center: Vec3; size: Vec3 } | null;
  /**
   * Rebuilds only the grass field and the terrain tint that follows it. Grass
   * edits touch nothing else, so they must not pay for a whole scene rebuild.
   */
  refreshGrass: (map: EditableMap) => void;
  /**
   * Rebuilds only the terrain mesh — geometry, vertex colours and the painted
   * surface texture — plus the grass that rides on it. Paint and terrain
   * strokes touch nothing else, so they must not pay for asset re-batching.
   */
  refreshTerrain: (map: EditableMap) => void;
  dispose: () => void;
}

export interface MapRenderOptions {
  editorHelpers?: boolean;
  scene?: THREE.Scene;
  renderer?: THREE.WebGLRenderer;
  motionAdapter?: MapMotionAdapter;
  /** Derived world chunks use smaller bounded textures; ordinary maps keep the 1536 default. */
  terrainTextureSize?: number;
  /** Streamed interior chunks omit the closed-map vertical border skirt. */
  terrainBorderSides?: boolean | readonly TerrainBorderSide[];
  /** Optional shallow streamed-tile skirt depth; ordinary maps retain their authored base. */
  terrainBorderDepth?: number;
  /** Content-only chunks keep the original object/road renderer without drawing duplicate terrain. */
  terrainVisible?: boolean;
  /** Streamed tiles do not apply a whole-map ocean apron to each local tile. */
  oceanCoast?: boolean;
  /** Streamed ocean owners can retain the existing water coast binding without expanding their terrain mesh. */
  waterOceanCoast?: boolean;
  /** Render-only continuous semantic weights, expressed in this map's local XZ coordinates. */
  terrainSurfaceWeight?: TerrainSurfaceWeightSampler;
  /** Supplies terrain below water that extends beyond a streamed tile's local height field. */
  waterTerrainHeight?: (x: number, z: number) => number;
  /** Camera-derived world focus used before the first streamed renderer frame. */
  worldInitialView?: { x: number; z: number; distance: number };
  /** Derived object-free terrain chunks skip object, light, grass, and culling updates. */
  terrainOnly?: boolean;
}

export type TerrainBorderSide = 'north' | 'south' | 'west' | 'east';

export interface MapMotionController {
  update(deltaTime: number, elapsedSeconds: number): void;
  dispose(): void;
}

/**
 * Optional bridge for external animation systems, including 3d-generate.
 * WorldForge owns semantic intent; the adapter owns clips, rigs, and playback.
 */
export interface MapMotionAdapter {
  attach(context: {
    object: MapObject;
    asset: MapAsset;
    group: THREE.Group;
  }): MapMotionController | void | Promise<MapMotionController | void>;
}

export async function buildEditableMapGroup(input: EditableMap, options: MapRenderOptions = {}): Promise<RenderedMap> {
  if (input.world) {
    const { buildStreamedWorldMapGroup } = await import('./worldMapRenderer');
    return buildStreamedWorldMapGroup(input, options);
  }
  // The editor catalogue can contain thousands of assets. A scene build only
  // needs models referenced by objects in this map.
  const usedAssetIds = new Set(input.objects.flatMap((object) => object.assetId ? [object.assetId] : []));
  const normalizedMap = normalizeMap({
    ...input,
    assets: input.assets?.filter((asset) => usedAssetIds.has(asset.id))
  });
  return buildNormalizedEditableMapGroupCore(normalizedMap, options);
}

/** Render-only entry for already validated derived maps. */
export async function buildNormalizedEditableMapGroupCore(mapInput: EditableMap, options: MapRenderOptions = {}): Promise<RenderedMap> {
  const buildStartedAt = performance.now();
  // Keep the persisted map/collider data untouched; only the render snapshot gets micro-offsets.
  const zFighting = resolveMapModelZFighting(mapInput);
  const map = zFighting.map;
  let currentMap = map;
  const root = new THREE.Group();
  root.name = `map:${map.id}`;
  const modelsRoot = new THREE.Group();
  modelsRoot.name = 'modelsRoot';
  modelsRoot.userData.isModelRoot = true;
  modelsRoot.userData.zFightingStats = zFighting.stats;
  root.add(modelsRoot);
  const pickables: THREE.Object3D[] = [];
  const assets = new Map((map.assets ?? []).map((asset) => [asset.id, asset]));
  const finishIds = new Set([
    ...map.visualSemantics.zones.map(zone => zone.materialId),
    ...ROOM_SURFACES.map(side => activeInteriorSurfaceFinish(map.interiorArtDirection, side)?.materialId),
    ...activeInteriorRugs(map.interiorArtDirection).map(rug => rug.materialId),
    ...map.objects.flatMap(object => object.visible ? [structureTile(object)] : [])
  ].filter((id): id is string => Boolean(id)));
  for (const assetId of new Set(map.objects.filter(o => o.visible && o.assetId).map(o => o.assetId!))) {
    const model = assets.get(assetId)?.modelJson as {nodes?: Array<{mesh?: {material?: {materialId?: string}}}>} | undefined;
    if (Array.isArray(model?.nodes)) for (const node of model.nodes) {
      const id = node?.mesh?.material?.materialId;
      if (id) finishIds.add(id);
    }
  }
  if (finishIds.size) await Promise.all([...finishIds].map(id => loadAuthoredImage(id)?.catch(error => console.warn('表面纹理加载失败', id, error))));
  const roomShell = buildRoomShell(map);
  if (roomShell) modelsRoot.add(roomShell.group);
  for (const court of playingCourts(map)) modelsRoot.add(playingCourtPaint(court));
  const proceduralRugs = buildProceduralRugs(map);
  if (proceduralRugs) modelsRoot.add(proceduralRugs);

  let grassMap = deriveContactAwareGrassMap(map);
  const coast = options.oceanCoast === false ? null : mapOceanCoast(map);
  const terrainTextureSize = resolveTerrainTextureSize(options.terrainTextureSize);
  const terrainBorderSides = options.terrainBorderSides ?? true;
  const terrainBorderDepth = options.terrainBorderDepth;
  const terrainSurfaceWeight = options.terrainSurfaceWeight;
  const waterTerrainHeight = options.waterTerrainHeight;
  const terrain = buildTerrain(map, coast, terrainTextureSize, terrainBorderSides, terrainBorderDepth, terrainSurfaceWeight);
  terrain.visible = map.sceneMode !== 'indoor' && options.terrainVisible !== false;
  const sandFlow = terrain.userData.sandFlow as TerrainSandFlowState;
  applyTerrainGrassTint(terrain, grassMap, DEFAULT_RUNTIME_GRASS_STYLE, undefined, terrainSurfaceWeight);
  root.add(terrain);
  pickables.push(terrain);
  let snowLayer = buildTerrainSnowLayer(map, sandFlow.snowSurface, terrain.material as THREE.MeshStandardMaterial,
    terrain.geometry.getAttribute('position').array, terrain.geometry.getIndex()?.array);
  if (snowLayer) root.add(snowLayer);
  const disposeSnowLayer = (): void => {
    snowLayer?.removeFromParent();
    snowLayer?.geometry.dispose();
    snowLayer?.material.dispose();
  };
  const paving = createStonePaving(terrain.material as THREE.MeshStandardMaterial);
  paving.update(map, DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE, sandFlow.snowSurface, snowLayer?.material);
  let roadBodies = buildRoadMaterialBodies(map);
  modelsRoot.add(roadBodies);
  let roadSurfaceOverlays = buildRoadSurfaceOverlays(map, DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE, terrain.geometry);
  modelsRoot.add(roadSurfaceOverlays);

  // Grass is rebuilt on its own, so it keeps its own map snapshot and style.
  let grassStyle = DEFAULT_RUNTIME_GRASS_STYLE;
  let terrainMaterialStyle = DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE;
  const rebuildRoadMaterials = (next: EditableMap): void => {
    paving.update(next, terrainMaterialStyle, sandFlow.snowSurface, snowLayer?.material);
    roadBodies.removeFromParent();
    disposeObject(roadBodies);
    roadBodies = buildRoadMaterialBodies(next, terrainMaterialStyle);
    modelsRoot.add(roadBodies);
    roadSurfaceOverlays.removeFromParent();
    disposeObject(roadSurfaceOverlays);
    roadSurfaceOverlays = buildRoadSurfaceOverlays(next, terrainMaterialStyle, terrain.geometry);
    modelsRoot.add(roadSurfaceOverlays);
  };
  let colorPalette: ColorPalette | null = null;
  let terrainPalette: TerrainPaletteColors | undefined;
  const modelSnowUniforms = new Set<{ value: number }>();
  let materialElapsedSeconds = 0;
  const motionControllers: MapMotionController[] = [];
  let grass = map.sceneMode === 'indoor' ? null : buildMapGrassField(grassMap);
  const sceneArt = new SceneArtRuntime();
  let artPlan: SceneArtPlan | null = null;
  let artPalette: ColorPalette | undefined;
  let artTimeOfDay: VisualTimeOfDay = 'noon';
  let artQuality = 1;
  if (grass) root.add(grass.group);

  const rebuildGrass = (next: EditableMap): void => {
    sceneArt.clear();
    grassMap = deriveContactAwareGrassMap(next);
    grass?.dispose();
    grass = buildMapGrassField(grassMap, grassStyle);
    if (grass) root.add(grass.group);
    applyTerrainGrassTint(terrain, grassMap, grassStyle, terrainPalette, terrainSurfaceWeight);
    applySceneArt();
  };

  const waterRoot = buildStructuredWaterGroup(
    map,
    options.waterOceanCoast ? mapOceanCoast(map) : coast,
    waterTerrainHeight
  );
  waterRoot.visible = map.sceneMode !== 'indoor';
  modelsRoot.add(waterRoot);
  const objectGroups = createObjectGroups(map);
  if (roomShell) {
    for (const [surface, group] of roomShell.surfaceGroups) {
      objectGroups.set(`__room__:${surface}`, group);
      group.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) pickables.push(child);
      });
    }
  }
  if (options.editorHelpers) {
    const playerSpawnGroup = buildPlayerSpawnGroup(map);
    const sunGroup = buildSunGroup(map);
    const roadGuides = buildRoadGuideHelpers(map);
    root.add(playerSpawnGroup, sunGroup, roadGuides.group);
    pickables.push(...roadGuides.pickables);
    objectGroups.set(PLAYER_SPAWN_OBJECT_ID, playerSpawnGroup);
    objectGroups.set(SUN_OBJECT_ID, sunGroup);
  }
  for (const object of map.objects) {
    const group = objectGroups.get(object.id);
    if (!group) continue;
    const parent = object.parentId ? objectGroups.get(object.parentId) : null;
    if (parent && parent !== group) parent.add(group);
    else modelsRoot.add(group);
  }
  modelsRoot.updateMatrixWorld(true);
  const primitiveBatchStartedAt = performance.now();
  // An isolated room has no exterior for the original refractive glass to sample.
  // Only the new room presets opt into luminous glazing on actual window objects.
  const presetRoom = map.sceneMode==='indoor' && !!map.lighting.indoorPreset &&
    map.lighting.indoorPreset!=='workshop' && !map.renderSchemeId;
  const daylight = indoorDaylight(map);
  const litWindows = new Set(presetRoom
    ? map.room?.openings.filter(o=>o.kind==='window').map(o=>o.id) : []);
  const displayAsset = propRenderer();
  const instancing = await buildMapPrimitiveBatches(map.objects.flatMap((object) => {
    const asset = object.visible && object.assetId ? assets.get(object.assetId) : undefined;
    const objectGroup = objectGroups.get(object.id);
    const keepOriginal = asset?.tags?.includes('everyday14') && !asset.tags.includes('finish-voxel');
    const automatic = asset && !object.locked && !keepOriginal && (asset.libraryId===MANDUCK_SCENE_LIBRARY ||
      (asset.provider==='gpt' && !asset.libraryId));
    // Foundation skins are stretched to their slot in populateObjectVisuals, not batched at the raw asset size.
    return asset && objectGroup && !object.behavior?.animation && !object.foundation
      ? [{ objectId: object.id, objectGroup, asset: displayAsset(asset,object.propLook), assetTags: deriveAssetTags(asset),
        generatedInterior: presetRoom && !!automatic,
        generatedExterior: map.sceneMode==='outdoor' && map.renderSchemeId===MANDUCK_FARM.id &&
          !!automatic,
        litWindow: map.room?.roof?.[0]?.full==='open' && asset.tags?.includes('place-ceiling') &&
          /拱顶|穹顶|玻璃屋顶|玻璃顶|采光顶|vault|glazed roof/i.test(asset.name)
          ? 'roof' as const : !!object.roomOpeningId && litWindows.has(object.roomOpeningId) }]
      : [];
  }), {
    scene: options.scene ?? new THREE.Scene(),
    renderer: options.renderer,
    modelsRoot,
    materialTagPolicy: map.materialTagPolicy,
    indoorDaylight: !!daylight
  });
  const dayPanes = daylight && indoorWindowPanes(daylight, instancing.getBatchMeshes());
  const windowSky = daylight && roomShell && indoorWindowSky(map,roomShell.surfaceGroups,daylight);
  let wallMode:RoomWallDisplayMode = 'full';
  let useDaylight = !!daylight, windowIntensity = .42;
  function updateDaylight() {
    dayPanes?.update(useDaylight, windowIntensity);
    windowSky?.(useDaylight,windowIntensity,wallMode);
    roomShell?.skylights?.(useDaylight, windowIntensity);
  }
  updateDaylight();
  const primitiveBatchFinishedAt = performance.now();
  const paletteMaterials = new PaletteMaterialRuntime(
    instancing.runtimeIndex,
    createPalettePartResolver(map, assets)
  );
  modelsRoot.add(instancing.root);
  await populateObjectVisuals(map, assets, objectGroups, instancing.handledObjectIds, displayAsset);
  const contacts=buildIndoorContactShadows(map,assets,objectGroups);
  if(contacts) modelsRoot.add(contacts);
  const bounce=buildIndoorBounce(map,modelsRoot,objectGroups);
  let automaticLights=true, soloLamp=false;
  const syncBounce=()=>bounce?.enable(automaticLights && !soloLamp && !artPlan?.lights.length);
  const setGlassQuality = createGlassQualityControl(modelsRoot);
  const objectVisualFinishedAt = performance.now();
  if (options.motionAdapter) {
    for (const object of map.objects) {
      if (!object.visible || !object.behavior?.animation || !object.assetId) continue;
      const asset = assets.get(object.assetId);
      const group = objectGroups.get(object.id);
      if (!asset || !group) continue;
      const controller = await options.motionAdapter.attach({ object, asset, group });
      if (controller) motionControllers.push(controller);
    }
  }
  let localLights = buildMapLocalLights(map, objectGroups, { preserveLocalLights: options.editorHelpers });
  root.add(localLights.group);
  const lightHelpers = options.editorHelpers
    ? buildMapLightEditorHelpers(map, assets, objectGroups)
    : { group: new THREE.Group(), pickables: [] as THREE.Object3D[] };
  if (options.editorHelpers) root.add(lightHelpers.group);
  for (const group of objectGroups.values()) {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && child.userData.editorHelper !== true) pickables.push(child);
    });
  }
  pickables.push(...instancing.pickables);
  pickables.push(...lightHelpers.pickables);
  const cutaway = roomShell && map.room
    ? createRoomCutaway(map.room, map.objects, assets, objectGroups, roomShell.surfaceGroups, instancing.syncObjectTransform)
    : undefined;
  const syncObjectTransform = cutaway?.sync ?? instancing.syncObjectTransform;

  const applySceneArt = (): void => {
    if (artPlan) sceneArt.apply(artPlan, { map: currentMap, modelsRoot, terrain, grassRoot: grass?.group ?? null, runtimeIndex: instancing.runtimeIndex, renderer: options.renderer }, artPalette);
  };
  const setArtLights = (): void => {
    const previous = localLights.group;
    previous.removeFromParent();
    previous.traverse(object => { const light = object as THREE.Light; if (light.isLight) light.dispose(); });
    const overrides = new Map((artPlan?.lights ?? []).map(light => [light.objectId, light]));
    const litMap = { ...currentMap, objects: currentMap.objects.map(object => {
      const override = overrides.get(object.id);
      if (!override) return object;
      const targetGroup = override.targetId ? objectGroups.get(override.targetId) : undefined;
      const target = targetGroup?.getWorldPosition(new THREE.Vector3()).toArray() as Vec3 | undefined;
      return { ...object, light: { ...createMapObjectLight(override.kind, target), ...override, direction: [0, -1, 0] as Vec3 } };
    }) };
    localLights = buildMapLocalLights(litMap, objectGroups, { preserveLocalLights: options.editorHelpers });
    localLights.setTimeOfDay(artTimeOfDay);
    localLights.setQuality(artQuality);
    root.add(localLights.group);
  };

  const buildFinishedAt = performance.now();
  const buildProfile: MapBuildProfile = {
    setupMs: primitiveBatchStartedAt - buildStartedAt,
    primitiveBatchMs: primitiveBatchFinishedAt - primitiveBatchStartedAt,
    objectVisualMs: objectVisualFinishedAt - primitiveBatchFinishedAt,
    finalizeMs: buildFinishedAt - objectVisualFinishedAt,
    totalMs: buildFinishedAt - buildStartedAt
  };

  return {
    group: root,
    modelsRoot,
    runtimeIndex: instancing.runtimeIndex,
    objectGroups,
    pickables,
    buildProfile,
    syncObjectTransform: (id) => { syncObjectTransform(id); bounce?.changed(id); if (artPlan?.lights.length) setArtLights(); },
    update: (deltaTime, camera, maxDistance) => {
      if (options.terrainOnly) {
        if (sandFlow.strength > 0) {
          sandFlow.time += deltaTime;
          syncTerrainSandShader(sandFlow);
        }
        return;
      }
      materialElapsedSeconds += deltaTime;
      sceneArt.update(materialElapsedSeconds);
      sandFlow.time += deltaTime;
      syncTerrainSandShader(sandFlow);
      grass?.update(deltaTime);
      motionControllers.forEach((controller) => controller.update(deltaTime, materialElapsedSeconds));
      instancing.updateCulling(camera, maxDistance);
      instancing.updateMaterialEffects(materialElapsedSeconds, camera);
      bounce?.update();
      localLights.update(camera);
    },
    restoreMaterialEffects: instancing.restoreMaterialEffects,
    syncMaterialEnvironment: instancing.syncEnvironment,
    getRuntimeBatchMeshes: instancing.getBatchMeshes,
    setGrassStyle: (style) => {
      sceneArt.clear();
      grassStyle = style;
      grass?.setStyle(style);
      applyTerrainGrassTint(terrain, grassMap, style, terrainPalette, terrainSurfaceWeight);
      applySceneArt();
    },
    setSceneArt: (plan, palette) => {
      if (plan) validateSceneArtTargets(plan, currentMap);
      const previousPlan = artPlan, previousPalette = artPalette;
      sceneArt.clear();
      const lightsChanged = JSON.stringify(artPlan?.lights ?? []) !== JSON.stringify(plan?.lights ?? []);
      artPlan = plan;
      artPalette = palette;
      try { applySceneArt(); } catch (error) {
        artPlan = previousPlan;
        artPalette = previousPalette;
        applySceneArt();
        throw error;
      }
      if (lightsChanged) { setArtLights(); syncBounce(); }
    },
    setTerrainMaterialStyle: (style) => {
      sceneArt.clear();
      terrainMaterialStyle = style;
      sandFlow.detailStrength = style.detailStrength;
      sandFlow.soilMoist = style.soilRecipe === 'moist' ? 1 : 0;
      sandFlow.sandBeach = style.sandRecipe === 'beach' ? 1 : 0;
      const material = terrain.material as THREE.MeshStandardMaterial;
      replaceTerrainTextures(material, currentMap, style, colorPalette ?? undefined, terrainTextureSize, terrainSurfaceWeight);
      rebuildRoadMaterials(currentMap);
      snowLayer?.material.copy(material);
      terrain.userData.terrainMaterialStyle = { ...style };
      syncTerrainSandShader(sandFlow);
      applySceneArt();
    },
    setColorPalette: (palette) => {
      sceneArt.clear();
      colorPalette = palette;
      terrainPalette = paletteTerrainColors(palette ?? undefined);
      const report = palette ? paletteMaterials.apply(palette) : (paletteMaterials.clear(), paletteMaterials.report());
      const material = terrain.material as THREE.MeshStandardMaterial;
      replaceTerrainTextures(material, currentMap, terrainMaterialStyle, palette ?? undefined, terrainTextureSize, terrainSurfaceWeight);
      snowLayer?.material.copy(material);
      if (roomShell) applyRoomShellPalette(roomShell, currentMap, palette);
      applyTerrainGrassTint(terrain, grassMap, grassStyle, terrainPalette, terrainSurfaceWeight);
      applySceneArt();
      return report;
    },
    getColorPaletteCoverage: () => paletteMaterials.report(),
    setWeatherSurface: (wetness, snowCover) => {
      sandFlow.wetness = THREE.MathUtils.clamp(wetness, 0, 1);
      sandFlow.snowCover = THREE.MathUtils.clamp(snowCover, 0, 1);
      terrain.userData.weatherSurface = { wetness: sandFlow.wetness, snowCover: sandFlow.snowCover };
      syncTerrainSandShader(sandFlow);
      applyModelSnow(modelsRoot, sandFlow.snowCover, modelSnowUniforms);
    },
    setSandFlowStrength: (strength) => {
      sandFlow.strength = THREE.MathUtils.clamp(strength, 0, 1);
      syncTerrainSandShader(sandFlow);
    },
    setRoomWallDisplayMode: (mode, camera) => {
      roomShell?.setDisplayMode(mode, camera);
      cutaway?.update(mode === 'cutaway');
      wallMode = mode;
      windowSky?.(useDaylight,windowIntensity,mode);
      roomShell?.skylights?.(useDaylight, windowIntensity);
    },
    setIndoorDaylight: enabled => {
      automaticLights=enabled;
      syncBounce();
      useDaylight = enabled && !!daylight;
      if (roomShell) roomShell.shadowShell.visible = !enabled || !indoorKey(map);
      updateDaylight();
    },
    setLightingTimeOfDay: (value) => {
      artTimeOfDay = value;
      localLights.setTimeOfDay(value);
      windowIntensity = value==='night' ? .06 : value==='evening' ? .22 : value==='morning' ? .34 : .42;
      instancing.setWindowLight(windowIntensity);
      updateDaylight();
    },
    setLightingQuality: (value) => {
      artQuality = value;
      localLights.setQuality(value);
      setGlassQuality(value);
    },
    setLightingSoloObjectId: (value) => { soloLamp=!!value; syncBounce(); localLights.setSoloObjectId(value); },
    setLightingHelpersVisible: (visible) => { lightHelpers.group.visible = visible; },
    interactGrass: (position, elapsedSeconds) => grass?.interact(position, elapsedSeconds),
    clearGrassInteraction: () => grass?.clearInteraction(),
    getDebugStats: () => {
      const grassStats = grass?.getStats() ?? { layerCount: 0, bladeCount: 0, flowerCount: 0, drawCalls: 0 };
      return {
        ...instancing.getStats(),
        grassLayers: grassStats.layerCount,
        grassBlades: grassStats.bladeCount,
        grassFlowers: grassStats.flowerCount,
        grassDrawCalls: grassStats.drawCalls
      };
    },
    refreshGrass: rebuildGrass,
    refreshTerrain: (next) => {
      sceneArt.clear();
      currentMap = next;
      terrain.geometry.dispose();
      const nextCoast = mapOceanCoast(next);
      terrain.geometry = buildTerrainGeometry(next, nextCoast, terrainSurfaceWeight);
      replaceTerrainSkirt(terrain, next, terrainBorderSides, terrainBorderDepth, terrainSurfaceWeight);
      refreshStructuredWaterTerrain(waterRoot, next, nextCoast, waterTerrainHeight);
      // Keep the live material so an applied render scheme survives the swap.
      const material = terrain.material as THREE.MeshStandardMaterial;
      replaceTerrainTextures(material, next, terrainMaterialStyle, colorPalette ?? undefined, terrainTextureSize, terrainSurfaceWeight);
      sandFlow.snowSurface.dispose();
      sandFlow.snowSurface = createTerrainSnowTexture(next);
      sandFlow.sandSurface.dispose();
      sandFlow.sandSurface = createTerrainSandSurface(next, Math.min(512, terrainTextureSize), terrainSurfaceWeight);
      sandFlow.mapSize.set(next.box.size[0], next.box.size[2]);
      updateTerrainSandZones(sandFlow, next);
      disposeSnowLayer();
      snowLayer = buildTerrainSnowLayer(next, sandFlow.snowSurface, material,
        terrain.geometry.getAttribute('position').array, terrain.geometry.getIndex()?.array);
      if (snowLayer) root.add(snowLayer);
      rebuildRoadMaterials(next);
      // Blades sample terrain height, so they have to follow the new surface.
      rebuildGrass(next);
    },
    dispose: () => {
      sceneArt.clear();
      motionControllers.forEach((controller) => controller.dispose());
      paletteMaterials.clear();
      grass?.dispose();
      bounce?.dispose();
      contacts?.dispose();
      dayPanes?.dispose();
      instancing.dispose();
      sandFlow.snowSurface.dispose();
      sandFlow.sandSurface.dispose();
      sandFlow.colorSurface.dispose();
      paving.dispose();
      disposeSnowLayer();
      disposeObject(root);
    }
  };
}

interface RoomShellRender {
  shadowShell: THREE.Group;
  skylights?: ReturnType<typeof buildIndoorSkylights>;
  group: THREE.Group;
  surfaceGroups: Map<RoomSurface, THREE.Group>;
  setDisplayMode(mode: RoomWallDisplayMode, camera: THREE.Camera): void;
}

function buildRoomShell(map: EditableMap): RoomShellRender | null {
  if (!map.room) return null;
  const group = new THREE.Group();
  group.name = 'room';
  group.userData.isRoomShell = true;
  const surfaceGroups = new Map<RoomSurface, THREE.Group>();
  const shadowShell = new THREE.Group();
  shadowShell.name = 'roomShadowShell';
  group.add(shadowShell);
  for (const surface of ROOM_SURFACES) {
    const surfaceGroup = new THREE.Group();
    surfaceGroup.name = `room:${surface}`;
    surfaceGroup.userData.surface = surface;
    surfaceGroup.userData.mapObjectId = `__room__:${surface}`;
    surfaceGroups.set(surface, surfaceGroup);
    group.add(surfaceGroup);
  }

  const swatches = new Map<RoomSurface, THREE.CanvasTexture>();
  const reliefs: RoomReliefCache = new Map();
  let skylights: ReturnType<typeof buildIndoorSkylights>;
  for (const segment of buildRoomShellSegments(map)) {
    const finish = activeInteriorSurfaceFinish(map.interiorArtDirection, segment.surface);
    const glass = finish?.recipe === 'glass.panel' && !(segment.surface==='ceiling' && map.room.roof?.length);
    const diffuse = roomTexture(map, segment.surface, swatches, segment);
    const parameters = {
      color: finish?.materialId ? '#ffffff' : map.box.colors[segment.surface], map: diffuse,
      roughness: finish?.roughness ?? 0.82, metalness: 0, side: THREE.DoubleSide,
      ...roomRelief(finish, surfaceDimensions(map,segment.surface), diffuse, reliefs),
      // Keep dark indoor shells readable without flattening the authored light pools.
      emissive: segment.surface === 'floor' ? '#2b211d' : '#101519',
      emissiveIntensity: segment.surface === 'floor' ? 0.16 : 0.08
    };
    const material = glass
      ? new THREE.MeshPhysicalMaterial({
          ...parameters, transparent: true, opacity: 0.42, transmission: 0.62,
          thickness: Math.max(0.02, Math.min(...segment.size)), depthWrite: false
        })
      : new THREE.MeshStandardMaterial(parameters);
    const mesh = new THREE.Mesh(segment.outline ? roomSlabGeometry(segment) : new THREE.BoxGeometry(1, 1, 1), material);
    mesh.position.set(...segment.center);
    mesh.scale.set(...segment.size);
    mesh.rotation.y = segment.rotationY ?? 0;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.surface = segment.surface;
    mesh.userData.mapObjectId = `__room__:${segment.surface}`;
    mesh.userData.roomFullCenterY = segment.center[1];
    mesh.userData.roomFullHeight = segment.size[1];
    mesh.userData.roomYMin = segment.yMin;
    mesh.userData.roomYMax = segment.yMax;
    surfaceGroups.get(segment.surface)?.add(mesh);
    if (segment.surface !== 'floor' && !glass) {
      const shadowMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      shadowMaterial.colorWrite = false;
      shadowMaterial.depthWrite = false;
      const shadowMesh = new THREE.Mesh(segment.outline ? roomSlabGeometry(segment) : new THREE.BoxGeometry(1, 1, 1), shadowMaterial);
      shadowMesh.position.set(...segment.center);
      shadowMesh.scale.set(...segment.size);
      shadowMesh.rotation.y = segment.rotationY ?? 0;
      shadowMesh.castShadow = true;
      shadowMesh.receiveShadow = false;
      shadowShell.add(shadowMesh);
      const daylight = segment.surface==='ceiling' && indoorDaylight(map);
      if (daylight || (segment.surface==='ceiling' && map.room.roof?.length)) skylights = buildIndoorSkylights(map,daylight || 'gallery',surfaceGroups.get('ceiling')!,shadowMesh);
    }
  }

  const setDisplayMode = (mode: RoomWallDisplayMode, camera: THREE.Camera): void => {
    const room = map.room!;
    const cameraX = camera.position.x - room.position[0];
    const cameraZ = camera.position.z - room.position[2];
    const hiddenCutaway = new Set<RoomSurface>();
    if (mode === 'cutaway') {
      if (activeInteriorSurfaceFinish(map.interiorArtDirection, 'ceiling')?.recipe !== 'glass.panel') hiddenCutaway.add('ceiling');
      if (Math.abs(cameraX) > 0.05) hiddenCutaway.add(cameraX > 0 ? 'east' : 'west');
      if (Math.abs(cameraZ) > 0.05) hiddenCutaway.add(cameraZ > 0 ? 'south' : 'north');
    }
    for (const [surface, surfaceGroup] of surfaceGroups) {
      const isWall = surface !== 'floor' && surface !== 'ceiling';
      surfaceGroup.visible = surface === 'floor'
        || (mode === 'full')
        || (mode === 'cutaway' && !hiddenCutaway.has(surface))
        || (mode === 'half' && isWall);
      surfaceGroup.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const fullHeight = Number(mesh.userData.roomFullHeight);
        const fullCenterY = Number(mesh.userData.roomFullCenterY);
        mesh.scale.y = fullHeight;
        mesh.position.y = fullCenterY;
        mesh.visible = true;
        if (mode !== 'half' || !isWall) return;
        const yMin = Number(mesh.userData.roomYMin);
        const yMax = Math.min(Number(mesh.userData.roomYMax), room.size[1] / 2);
        const visibleHeight = yMax - yMin;
        if (visibleHeight <= 0.001) {
          mesh.visible = false;
          return;
        }
        mesh.scale.y = visibleHeight;
        mesh.position.y = room.position[1] + (yMin + yMax) / 2;
      });
    }
  };
  setDisplayMode('full', new THREE.PerspectiveCamera());
  return { group, surfaceGroups, setDisplayMode, skylights, shadowShell };
}

// Unit-height slab in the segment's normalised space, so the shared scale/half-height logic still applies.
function roomSlabGeometry(segment: RoomShellSegment): THREE.BufferGeometry {
  const shape = new THREE.Shape(segment.outline!.map(([x, z]) => new THREE.Vector2(
    (x - segment.center[0]) / segment.size[0],
    (z - segment.center[2]) / segment.size[2]
  )));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0.5, 0);
  const positions = geometry.getAttribute('position');
  const uvs = geometry.getAttribute('uv');
  for (let index = 0; index < positions.count; index += 1) {
    uvs.setXY(index, positions.getX(index) + 0.5, 0.5 - positions.getZ(index));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function applyTerrainGrassTint(
  mesh: THREE.Mesh,
  map: EditableMap,
  style: RuntimeGrassStyle,
  palette?: TerrainPaletteColors,
  surfaceWeight?: TerrainSurfaceWeightSampler
): void {
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position');
  const colors = geometry.getAttribute('color') as THREE.BufferAttribute;
  const grassColor = new THREE.Color(style.groundColor);
  const rootColor = new THREE.Color(style.rootColor);
  grassColor.lerp(rootColor, 0.58);
  const color = new THREE.Color();
  const terrainColor = createTerrainColorSampler(map, palette, Boolean(surfaceWeight), surfaceWeight);
  const coverage = authoredTerrainCoverage.get((mesh.material as THREE.MeshStandardMaterial).map?.image);
  const white = new THREE.Color(0xffffff);
  const sampleColor = (x: number, y: number, z: number): THREE.Color => {
    const base = terrainColor(x, y, z, geometry.userData.oceanCoast || isTerraceTerrain(map) ? y : undefined);
    color.setRGB(base[0], base[1], base[2]);
    if (style.groundTint && (!geometry.userData.oceanCoast || y >= sampleTerrainHeight(map, x, z) - 0.05)) {
      const grassDensity = combinedGrassDensity(map, x, z);
      const density = grassDensity > 0 ? grassDensity * grassSurfaceCoverage(map, x, z) : 0;
      const transition = density * density * (3 - 2 * density);
      color.lerp(grassColor, transition * style.groundTintStrength);
    }
    if (coverage) {
      const u = Math.round((x / map.box.size[0] + 0.5) * (coverage.width-1));
      const v = Math.round((0.5 - z / map.box.size[2]) * (coverage.height-1));
      if (u >= 0 && u < coverage.width && v >= 0 && v < coverage.height) {
        const sample=(i:number,j:number)=>coverage.data[(j*coverage.width+i)*4+3];
        const alpha=sample(u,v);
        // Keep the transition just inside the hardscape instead of a pale
        // grass halo where the material filter still sees the white atlas.
        const inner = alpha && u>0 && v>0 && u+1<coverage.width && v+1<coverage.height
          ? Math.min(alpha,sample(u-1,v),sample(u+1,v),sample(u,v-1),sample(u,v+1)) : alpha;
        color.lerp(white,(inner*.72+alpha*.28)/255);
      }
    }
    return color;
  };
  // Keep vertex colors for the skirt and consumers of the geometry. The top
  // surface samples its color independently of the terrain's triangle grid.
  for (let index = 0; index < positions.count; index += 1) {
    sampleColor(positions.getX(index), positions.getY(index), positions.getZ(index));
    colors.setXYZ(index, color.r, color.g, color.b);
  }
  colors.needsUpdate = true;
  const state = mesh.userData.sandFlow as TerrainSandFlowState;
  const coast = geometry.userData.oceanCoast as OceanCoastField | null;
  const minX = coast?.minX ?? -map.box.size[0] / 2;
  const minZ = coast?.minZ ?? -map.box.size[2] / 2;
  const width = coast ? (coast.width - 1) * coast.stepX : map.box.size[0];
  const depth = coast ? (coast.depth - 1) * coast.stepZ : map.box.size[2];
  const size = state.colorSurface.image.width;
  const stepX = width / Math.max(1, size - 1);
  const stepZ = depth / Math.max(1, size - 1);
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    const z = minZ + (size === 1 ? depth / 2 : row * stepZ);
    for (let col = 0; col < size; col += 1) {
      const x = minX + (size === 1 ? width / 2 : col * stepX);
      const y = coast ? sampleCoastGrid(coast, x, z) : sampleTerrainHeight(map, x, z);
      sampleColor(x, y, z);
      const offset = (row * size + col) * 4;
      pixels[offset] = Math.round(color.r * 255);
      pixels[offset + 1] = Math.round(color.g * 255);
      pixels[offset + 2] = Math.round(color.b * 255);
      pixels[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.name = 'terrain-surface-color';
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  state.colorSurface.dispose();
  state.colorSurface = texture;
  // Put shared world edges on texel centers, so adjacent tiles agree exactly.
  state.colorBounds.set(minX - stepX / 2, minZ - stepZ / 2, width + stepX, depth + stepZ);
  syncTerrainSandShader(state);
}

function roadRecipeColor(recipe: Exclude<TerrainSurfaceRecipe, 'default'>, style: RuntimeTerrainMaterialStyle): string {
  const keys = {
    'compacted-earth': 'compactedEarthColor', 'garden-stone': 'gardenStoneColor', asphalt: 'asphaltColor',
    concrete: 'concreteColor', 'brick-paver': 'brickPaverColor', cobblestone: 'cobblestoneColor',
    gravel: 'gravelColor', mud: 'mudColor'
  } as const;
  return style[keys[recipe]] ?? DEFAULT_RUNTIME_ROAD_COLORS[recipe];
}

function roadDetailStrength(style: RuntimeTerrainMaterialStyle): number {
  return style.roadDetailStrength ?? 0.45;
}

// The slab is extruded along local +Z. Lay its XY face on the actual
// terrain triangles and turn the long axis within that plane.
function roadSlabPlacement(map: EditableMap) {
  const { resolutionX: width, resolutionZ: depth, heights } = map.terrain;
  const grid = { width, depth, heights, minX: -map.box.size[0] / 2, minZ: -map.box.size[2] / 2,
    stepX: map.box.size[0] / (width - 1), stepZ: map.box.size[2] / (depth - 1) };
  const terrace = isTerraceTerrain(map);
  const ground = (x: number, z: number) => terrace ? sampleTerrainHeight(map, x, z) : sampleRenderedTerrainHeight(grid, x, z);
  return (x: number, z: number, angle: number, scale: number, relief: number, slab: { spacing: number; width: number; height: number }) => {
    const half = slab.spacing * .36 * scale, side = slab.width * .5 * scale;
    const gx = terrace ? 0 : (ground(x + half, z) - ground(x - half, z)) / (2 * half);
    const gz = terrace ? 0 : (ground(x, z + half) - ground(x, z - half)) / (2 * half);
    const normal = new THREE.Vector3(-gx, 1, -gz).normalize();
    const c = Math.cos(angle), s = Math.sin(angle);
    const along = new THREE.Vector3(c, gx * c + gz * s, s).normalize();
    const across = new THREE.Vector3().crossVectors(normal, along);
    // Set the bottom at the lowest support, leaving the bevel slightly
    // embedded. Omit decorative slabs that would span a step or a sharp fold.
    let low = Infinity, high = -Infinity;
    for (const u of [-half, 0, half]) for (const v of [-side, 0, side]) {
      const y = ground(x + u * along.x + v * across.x, z + u * along.z + v * across.z) - u * along.y - v * across.y;
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    if (high - low > slab.height * scale * relief * .85) return;
    return new THREE.Matrix4().makeBasis(along, across, normal)
      .scale(new THREE.Vector3(scale, scale, scale * relief)).setPosition(x, low, z);
  };
}

function buildRoadMaterialBodies(map: EditableMap, style = DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE): THREE.Group {
  const group = new THREE.Group();
  group.name = 'road-material-bodies';
  if (roadDetailStrength(style) <= 0) return group;
  const detail: Record<string, { spacing: number; width: number; height: number; kind: string }> = {
    'garden-stone': { spacing: 1.0, width: 0.82, height: 0.12, kind: 'slab' },
    cobblestone: { spacing: 0.52, width: 0.34, height: 0.12, kind: 'cobble' },
    gravel: { spacing: 0.72, width: 0.16, height: 0.08, kind: 'gravel' }
  };
  let placed = 0;
  const instances = new Map<string, THREE.Matrix4[]>();
  const transform = new THREE.Object3D();
  const placeSlab = roadSlabPlacement(map);
  for (const zone of map.visualSemantics.zones) {
    if (zone.materialId || zone.region?.kind !== 'path' || !zone.material || placed > 4500) continue;
    if (map.sceneMode === 'outdoor' && !map.world && isStonePaving(zone)) continue;
    const recipe = detail[zone.material];
    if (!recipe) continue;
    const matrices = instances.get(zone.material) ?? [];
    instances.set(zone.material, matrices);
    const random = seededRandom(map.seed ^ stringSeed(`${zone.id}:bodies`));
    const points = zone.region.points;
    for (let i = 0; i < points.length - 1 && placed <= 4500; i += 1) {
      const [ax, az] = points[i]; const [bx, bz] = points[i + 1];
      const dx = bx - ax; const dz = bz - az; const length = Math.hypot(dx, dz); if (length < 0.01) continue;
      const tangent = Math.atan2(dz, dx); const count = Math.max(1, Math.floor(length / recipe.spacing));
      for (let j = 0; j < count && placed <= 4500; j += 1) {
        const t = (j + 0.5) / count; const across = (random() - 0.5) * zone.region.width * (recipe.kind === 'dirt' || recipe.kind === 'mud' ? 0.72 : 0.82);
        const x = ax + dx * t - Math.sin(tangent) * across; const z = az + dz * t + Math.cos(tangent) * across;
        if ((zone as RuntimeRoadZone).clipRoadToTerrain && (x < -map.box.size[0] / 2 || x >= map.box.size[0] / 2
          || z < -map.box.size[2] / 2 || z >= map.box.size[2] / 2)) continue;
        const scale = 0.78 + random() * 0.42;
        const angle = tangent + (random() - 0.5) * (recipe.kind === 'brick' ? 0.12 : 0.45);
        if (recipe.kind === 'slab') {
          const matrix = placeSlab(x, z, angle, scale, roadDetailStrength(style), recipe);
          if (matrix) matrices.push(matrix);
          placed += 1;
          continue;
        }
        const terrainY = sampleTerrainHeight(map, x, z);
        transform.position.set(x, terrainY + recipe.height * scale * 0.18, z);
        transform.rotation.set(0, angle, 0);
        if (recipe.kind === 'cobble' || recipe.kind === 'gravel') { transform.rotation.x = random() * 0.45; transform.rotation.z = random() * 0.45; }
        transform.scale.set(scale, scale * roadDetailStrength(style), scale);
        transform.updateMatrix();
        matrices.push(transform.matrix.clone());
        placed += 1;
      }
    }
  }
  for (const [materialId, matrices] of instances) {
    if (matrices.length === 0) continue;
    const recipe = detail[materialId];
    const geometry = recipe.kind === 'cobble'
      ? new THREE.DodecahedronGeometry(recipe.width / 2, 0).scale(1, recipe.height / recipe.width, 1)
      : recipe.kind === 'gravel'
        ? new THREE.DodecahedronGeometry(recipe.width, 0)
        : roadSlabGeometry(recipe);
    const material = new THREE.MeshStandardMaterial({
      color: roadRecipeColor(materialId as Exclude<TerrainSurfaceRecipe, 'default'>, style),
      roughness: materialId === 'asphalt' ? 0.9 : 0.82,
      flatShading: materialId === 'cobblestone'
    });
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    mesh.name = `road-bodies:${materialId}`;
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

function roadSlabGeometry(recipe: { spacing: number; width: number; height: number }): THREE.ExtrudeGeometry {
  const length = recipe.spacing * 0.72;
  const cut = Math.min(length, recipe.width) * 0.2;
  const shape = new THREE.Shape();
  shape.moveTo(-length / 2 + cut, -recipe.width / 2);
  shape.lineTo(length / 2 - cut, -recipe.width / 2);
  shape.lineTo(length / 2, -recipe.width / 2 + cut);
  shape.lineTo(length / 2, recipe.width / 2 - cut);
  shape.lineTo(length / 2 - cut, recipe.width / 2);
  shape.lineTo(-length / 2 + cut, recipe.width / 2);
  shape.lineTo(-length / 2, recipe.width / 2 - cut);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: recipe.height,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: recipe.height * 0.18,
    bevelThickness: recipe.height * 0.12
  });
}

type RuntimeRoadZone = SceneVisualZone & {
  roadDistanceOffset?: number;
  roadContinuesBefore?: boolean;
  roadContinuesAfter?: boolean;
  forceRoadOverlay?: boolean;
  clipRoadToTerrain?: boolean;
};

function buildRoadSurfaceOverlays(
  map: EditableMap,
  style = DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE,
  terrainGeometry?: THREE.BufferGeometry
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'road-surface-overlays';
  let textures: ReturnType<typeof createBrickRoadOverlayTextures> | undefined;
  const coast = terrainGeometry?.userData.oceanCoast as OceanCoastField | undefined;
  const terrainGrid = coast ?? {
    // shortcut: on terraces roads follow per-vertex levels, so they slope across a riser; fine on flat tops.
    heights: isTerraceTerrain(map)
      ? map.terrain.heights.map((_, index) => terraceLevelHeight(terraceVertexLevel(map.terrain, index % map.terrain.resolutionX, Math.floor(index / map.terrain.resolutionX))))
      : map.terrain.heights,
    width: map.terrain.resolutionX,
    depth: map.terrain.resolutionZ,
    minX: -map.box.size[0] / 2,
    minZ: -map.box.size[2] / 2,
    stepX: map.box.size[0] / (map.terrain.resolutionX - 1),
    stepZ: map.box.size[2] / (map.terrain.resolutionZ - 1)
  };
  const terrainStep = Math.min(terrainGrid.stepX, terrainGrid.stepZ);
  for (const zone of map.visualSemantics.zones) {
    const runtime = zone as RuntimeRoadZone;
    const isBrick = zone.material === 'brick-paver';
    if (zone.materialId || (!isBrick && !runtime.forceRoadOverlay) || !zone.material || zone.material === 'default'
      || zone.region?.kind !== 'path' || zone.region.points.length < 2) continue;
    if (isBrick) textures ??= createBrickRoadOverlayTextures(style);
    const points = zone.region.points;
    const samples = roadOverlaySamples(points, Math.min(Math.max(0.85, zone.region.width * 0.24), terrainStep * 0.5));
    if (samples.length < 2) continue;
    const connected = roadConnectedEnds(map, zone as SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> });
    const capRadius = zone.region.width * 0.5;
    const capSegments = 4;
    const overlaySamples: RoadOverlaySample[] = [];
    const start = samples[0];
    const end = samples[samples.length - 1];
    if (!connected[0]) {
      for (let step = capSegments; step >= 1; step -= 1) {
        const offset = -capRadius * step / capSegments;
        overlaySamples.push({
          ...start,
          x: start.x + start.tangentX * offset,
          z: start.z + start.tangentZ * offset,
          distance: offset,
          widthScale: Math.sqrt(Math.max(0, 1 - (offset / capRadius) ** 2))
        });
      }
    }
    overlaySamples.push(...samples);
    if (!connected[1]) {
      for (let step = 1; step <= capSegments; step += 1) {
        const offset = capRadius * step / capSegments;
        overlaySamples.push({
          ...end,
          x: end.x + end.tangentX * offset,
          z: end.z + end.tangentZ * offset,
          distance: end.total + offset,
          widthScale: Math.sqrt(Math.max(0, 1 - (offset / capRadius) ** 2))
        });
      }
    }
    let vertices: number[] = [];
    let uvs: number[] = [];
    let indices: number[] = [];
    const crossSegments = Math.min(32, Math.max(4,
      Math.ceil(zone.region.width / Math.max(0.5, terrainStep * 0.5) / 2) * 2));
    for (let index = 0; index < overlaySamples.length; index += 1) {
      const sample = overlaySamples[index];
      for (let acrossIndex = 0; acrossIndex <= crossSegments; acrossIndex += 1) {
        const acrossRatio = acrossIndex / crossSegments - 0.5;
        const across = acrossRatio * zone.region.width * sample.widthScale;
        const x = sample.x - sample.tangentZ * across;
        const z = sample.z + sample.tangentX * across;
        // Sample every cross-section vertex so the overlay follows sloped terrain
        // instead of floating from a single center-line height.
        vertices.push(x, sampleRenderedTerrainHeight(terrainGrid, x, z) + 0.025, z);
        // World-space repeats keep pavers at 60 x 35 cm regardless of road width.
        const textureScale = style.roadTextureScale ?? 1;
        uvs.push((sample.distance + (runtime.roadDistanceOffset ?? 0)) / (2.4 * textureScale), across / (1.05 * textureScale));
      }
      if (index > 0) {
        const previousRow = (index - 1) * (crossSegments + 1);
        const currentRow = index * (crossSegments + 1);
        for (let acrossIndex = 0; acrossIndex < crossSegments; acrossIndex += 1) {
          const a = previousRow + acrossIndex;
          const b = previousRow + acrossIndex + 1;
          const c = currentRow + acrossIndex;
          const d = currentRow + acrossIndex + 1;
          indices.push(a, b, c, b, d, c);
        }
      }
    }
    if (runtime.clipRoadToTerrain) {
      ({ vertices, uvs, indices } = clipRoadSurfaceToTerrain(vertices, uvs, indices, terrainGrid));
    }
    liftRoadTrianglesAboveTerrain(vertices, indices, terrainGrid);
    const geometry = new THREE.BufferGeometry();
    if (!runtime.clipRoadToTerrain) geometry.userData.roadCrossSectionSize = crossSegments + 1;
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      map: isBrick ? textures!.map : null,
      bumpMap: isBrick ? textures!.bumpMap : null,
      bumpScale: 0.035 * roadDetailStrength(style),
      normalMap: isBrick ? textures!.normalMap : null,
      normalMapType: THREE.TangentSpaceNormalMap,
      normalScale: new THREE.Vector2(0.5, 0.5).multiplyScalar(roadDetailStrength(style)),
      color: roadRecipeColor(zone.material, style),
      roughness: zone.material === 'compacted-earth' ? 1 : 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${isBrick ? 'brick-road-surface' : 'road-surface'}:${zone.id}`;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

function clipRoadSurfaceToTerrain(
  sourceVertices: number[], sourceUvs: number[], sourceIndices: number[], grid: CoastGrid
): { vertices: number[]; uvs: number[]; indices: number[] } {
  // Clip XZ and texture coordinates before sampling height: an outside vertex's
  // clamped height must never be interpolated back into the visible tile.
  type Vertex = [number, number, number, number];
  const planes: [0 | 1, number, boolean][] = [
    [0, grid.minX, true], [0, grid.minX + (grid.width - 1) * grid.stepX, false],
    [1, grid.minZ, true], [1, grid.minZ + (grid.depth - 1) * grid.stepZ, false]
  ];
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
  const sharedVertices = new Map<string, number>();
  const vertexIndex = (vertex: Vertex): number => {
    const key = vertex.map(value => value.toFixed(7)).join(':');
    const existing = sharedVertices.get(key);
    if (existing !== undefined) return existing;
    const index = vertices.length / 3;
    sharedVertices.set(key, index);
    vertices.push(vertex[0], sampleRenderedTerrainHeight(grid, vertex[0], vertex[1]) + 0.025, vertex[1]);
    uvs.push(vertex[2], vertex[3]);
    return index;
  };
  for (let triangle = 0; triangle < sourceIndices.length; triangle += 3) {
    let polygon = sourceIndices.slice(triangle, triangle + 3).map((index): Vertex =>
      [sourceVertices[index * 3], sourceVertices[index * 3 + 2], sourceUvs[index * 2], sourceUvs[index * 2 + 1]]);
    for (const [axis, limit, keepGreater] of planes) {
      const clipped: Vertex[] = [];
      for (let index = 0; index < polygon.length; index += 1) {
        const a = polygon[index], b = polygon[(index + 1) % polygon.length];
        const aInside = keepGreater ? a[axis] >= limit : a[axis] <= limit;
        const bInside = keepGreater ? b[axis] >= limit : b[axis] <= limit;
        if (aInside) clipped.push(a);
        if (aInside !== bInside) {
          const t = (limit - a[axis]) / (b[axis] - a[axis]);
          const intersection = a.map((value, component) => value + (b[component] - value) * t) as Vertex;
          intersection[axis] = limit;
          clipped.push(intersection);
        }
      }
      polygon = clipped;
    }
    if (polygon.length < 3) continue;
    const first = vertexIndex(polygon[0]);
    for (let index = 1; index < polygon.length - 1; index += 1) {
      const b = vertexIndex(polygon[index]), c = vertexIndex(polygon[index + 1]);
      if (first !== b && b !== c && c !== first) indices.push(first, b, c);
    }
  }
  return { vertices, uvs, indices };
}

function sampleRenderedTerrainHeight(grid: CoastGrid, x: number, z: number): number {
  const gx = THREE.MathUtils.clamp((x - grid.minX) / grid.stepX, 0, grid.width - 1);
  const gz = THREE.MathUtils.clamp((z - grid.minZ) / grid.stepZ, 0, grid.depth - 1);
  const ix = Math.min(grid.width - 2, Math.floor(gx));
  const iz = Math.min(grid.depth - 2, Math.floor(gz));
  const u = gx - ix;
  const v = gz - iz;
  const a = grid.heights[iz * grid.width + ix];
  const b = grid.heights[iz * grid.width + ix + 1];
  const c = grid.heights[(iz + 1) * grid.width + ix];
  const d = grid.heights[(iz + 1) * grid.width + ix + 1];
  // Match buildTerrainGeometry's alternating diagonals. Bilinear sampling
  // can put the road below the visible triangle on an otherwise valid map.
  if ((ix + iz) % 2 === 0) return u + v <= 1
    ? a * (1 - u - v) + b * u + c * v
    : b * (1 - v) + c * (1 - u) + d * (u + v - 1);
  return u <= v
    ? a * (1 - v) + c * (v - u) + d * u
    : a * (1 - u) + b * (u - v) + d * v;
}

function liftRoadTrianglesAboveTerrain(vertices: number[], indices: number[], grid: CoastGrid): void {
  const lifts = new Float32Array(vertices.length / 3);
  const probes = [[0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5], [1 / 3, 1 / 3, 1 / 3]];
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index], b = indices[index + 1], c = indices[index + 2];
    let lift = 0;
    for (const [wa, wb, wc] of probes) {
      const x = vertices[a * 3] * wa + vertices[b * 3] * wb + vertices[c * 3] * wc;
      const z = vertices[a * 3 + 2] * wa + vertices[b * 3 + 2] * wb + vertices[c * 3 + 2] * wc;
      const roadY = vertices[a * 3 + 1] * wa + vertices[b * 3 + 1] * wb + vertices[c * 3 + 1] * wc;
      lift = Math.max(lift, sampleRenderedTerrainHeight(grid, x, z) + 0.025 - roadY);
    }
    if (lift > 0) {
      lifts[a] = Math.max(lifts[a], lift);
      lifts[b] = Math.max(lifts[b], lift);
      lifts[c] = Math.max(lifts[c], lift);
    }
  }
  for (let index = 0; index < lifts.length; index += 1) vertices[index * 3 + 1] += lifts[index];
}

function createBrickRoadOverlayTextures(style: RuntimeTerrainMaterialStyle): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const createCanvas = (bump: boolean): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const shade = (value: number) => {
      const channel = Math.round(255 - (255 - value) * roadDetailStrength(style));
      return `rgb(${channel}, ${channel}, ${channel})`;
    };
    ctx.fillStyle = bump ? '#787878' : shade(165);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const rows = 3;
    const rowHeight = canvas.height / rows;
    const brickWidth = 128;
    for (let row = 0; row < rows; row += 1) {
      const offset = row % 2 === 0 ? 0 : brickWidth * 0.5;
      for (let x = -brickWidth; x < canvas.width + brickWidth; x += brickWidth) {
        const left = x + offset + 2;
        const top = row * rowHeight + 2;
        ctx.fillStyle = bump ? '#989898' : shade([237, 229, 245][row % 3]);
        ctx.fillRect(left, top, brickWidth - 4, rowHeight - 4);
        ctx.fillStyle = bump ? '#9e9e9e' : `rgba(255, 255, 255, ${0.08 * roadDetailStrength(style)})`;
        ctx.fillRect(left + 3, top + 3, brickWidth - 10, 2);
      }
    }
    return canvas;
  };
  const mapTexture = new THREE.CanvasTexture(createCanvas(false));
  mapTexture.colorSpace = THREE.SRGBColorSpace;
  const bumpTexture = new THREE.CanvasTexture(createCanvas(true));
  bumpTexture.colorSpace = THREE.NoColorSpace;
  const normalTexture = createTerrainNormalTexture(bumpTexture, DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE);
  for (const texture of [mapTexture, bumpTexture, normalTexture]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = 16;
    texture.needsUpdate = true;
  }
  return { map: mapTexture, bumpMap: bumpTexture, normalMap: normalTexture };
}

function buildTerrain(
  map: EditableMap,
  coast: OceanCoastField | null,
  textureSize: number,
  borderSides: boolean | readonly TerrainBorderSide[],
  borderDepth: number | undefined,
  surfaceWeight?: TerrainSurfaceWeightSampler
): THREE.Mesh {
  const geometry = buildTerrainGeometry(map, coast, surfaceWeight);
  const textures = createTerrainTextureSet(map, DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE, undefined, textureSize, surfaceWeight);
  const material = new THREE.MeshStandardMaterial({
    map: textures.map,
    roughnessMap: textures.roughnessMap,
    bumpMap: textures.bumpMap,
    bumpScale: terrainBumpScale(DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE),
    normalMap: textures.normalMap,
    normalMapType: THREE.TangentSpaceNormalMap,
    normalScale: terrainNormalScale(DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE),
    color: 0xffffff,
    roughness: 1,
    vertexColors: true,
    side: THREE.DoubleSide,
    // A heightfield (and its cloned snow cover) should only cast from the
    // far slope. Writing its lit front into the shadow atlas causes striping.
    shadowSide: map.sceneMode === 'outdoor' && !map.world ? THREE.BackSide : null
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'terrain';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.surface = 'terrain';
  mesh.userData.terrainTextureChannels = ['color', 'roughness', 'bump', 'normal'];
  mesh.userData.sandFlow = installTerrainSandShader(material, map, textureSize, surfaceWeight);
  replaceTerrainSkirt(mesh, map, borderSides, borderDepth, surfaceWeight);
  return mesh;
}

function replaceTerrainSkirt(
  terrain: THREE.Mesh,
  map: EditableMap,
  borderSides: boolean | readonly TerrainBorderSide[],
  borderDepth: number | undefined,
  surfaceWeight?: TerrainSurfaceWeightSampler
): void {
  const previous = terrain.getObjectByName('terrain-skirt') as THREE.Mesh | undefined;
  if (previous) {
    previous.removeFromParent();
    previous.geometry.dispose();
    if (previous.material instanceof THREE.Material && previous.material !== terrain.material) previous.material.dispose();
  }
  const geometry = buildTerrainSkirtGeometry(map, borderSides, borderDepth, surfaceWeight);
  if (!geometry) return;
  const material = borderDepth === undefined ? terrain.material : new THREE.MeshStandardMaterial({
    color: 0x8d8573, roughness: 1, side: THREE.DoubleSide
  });
  const skirt = new THREE.Mesh(geometry, material);
  skirt.name = 'terrain-skirt';
  skirt.castShadow = false;
  skirt.receiveShadow = borderDepth === undefined;
  skirt.raycast = () => {};
  terrain.add(skirt);
}

interface TerrainSandFlowState {
  time: number;
  strength: number;
  zones: THREE.Vector4[];
  detailStrength: number;
  soilMoist: number;
  sandBeach: number;
  wetness: number;
  snowCover: number;
  snowSurface: THREE.DataTexture;
  sandSurface: THREE.DataTexture;
  colorSurface: THREE.DataTexture;
  colorBounds: THREE.Vector4;
  mapSize: THREE.Vector2;
  oceanLevel: number;
  shader: THREE.WebGLProgramParametersWithUniforms | null;
}

function installTerrainSandShader(
  material: THREE.MeshStandardMaterial,
  map: EditableMap,
  textureSize: number,
  surfaceWeight?: TerrainSurfaceWeightSampler
): TerrainSandFlowState {
  const state: TerrainSandFlowState = {
    time: 0,
    strength: 0,
    zones: [],
    detailStrength: DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE.detailStrength,
    soilMoist: 0,
    sandBeach: 0,
    wetness: 0,
    snowCover: 0,
    snowSurface: createTerrainSnowTexture(map),
    sandSurface: createTerrainSandSurface(map, Math.min(512, textureSize), surfaceWeight),
    colorSurface: new THREE.DataTexture(null, map.sceneMode === 'indoor' ? 1 : Math.min(512, textureSize),
      map.sceneMode === 'indoor' ? 1 : Math.min(512, textureSize)),
    colorBounds: new THREE.Vector4(),
    mapSize: new THREE.Vector2(map.box.size[0], map.box.size[2]),
    oceanLevel: -100000,
    shader: null
  };
  updateTerrainSandZones(state, map);
  material.onBeforeCompile = (shader) => {
    state.shader = shader;
    shader.uniforms.uTerrainSandTime = { value: state.time };
    shader.uniforms.uTerrainSandStrength = { value: state.strength };
    shader.uniforms.uTerrainSandZoneCount = { value: state.zones.length };
    shader.uniforms.uTerrainSandZones = { value: paddedSandZones(state.zones) };
    shader.uniforms.uTerrainDetailStrength = { value: state.detailStrength };
    shader.uniforms.uTerrainSoilMoist = { value: state.soilMoist };
    shader.uniforms.uTerrainSandBeach = { value: state.sandBeach };
    shader.uniforms.uTerrainWetness = { value: state.wetness };
    shader.uniforms.uTerrainSnowCover = { value: state.snowCover };
    shader.uniforms.uTerrainSnowSurface = { value: state.snowSurface };
    shader.uniforms.uTerrainSandSurface = { value: state.sandSurface };
    shader.uniforms.uIslandSandColor = { value: new THREE.Color('#d8c291') };
    shader.uniforms.uTerrainColorSurface = { value: state.colorSurface };
    shader.uniforms.uTerrainColorBounds = { value: state.colorBounds };
    shader.uniforms.uTerrainMapSize = { value: state.mapSize };
    shader.uniforms.uTerrainOceanLevel = { value: state.oceanLevel };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainSandPosition;\nvarying vec3 vTerrainSandWorldPosition;\nvarying vec3 vTerrainWorldNormal;\nattribute float terrainSurface;\nvarying float vTerrainSurface;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainSandPosition = position;\nvTerrainSandWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTerrainSurface = terrainSurface;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\nvTerrainWorldNormal = inverseTransformDirection(transformedNormal, viewMatrix);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTerrainSandPosition;
        varying float vTerrainSurface;
        uniform sampler2D uTerrainColorSurface;
        uniform vec4 uTerrainColorBounds;
        varying vec3 vTerrainSandWorldPosition;
        uniform float uTerrainSandTime;
        uniform float uTerrainSandStrength;
        uniform int uTerrainSandZoneCount;
        uniform vec4 uTerrainSandZones[8];
        uniform float uTerrainDetailStrength;
        uniform float uTerrainSoilMoist;
        uniform float uTerrainSandBeach;
        uniform float uTerrainWetness;
        uniform float uTerrainSnowCover;
        uniform sampler2D uTerrainSnowSurface;
        uniform sampler2D uTerrainSandSurface;
        uniform vec3 uIslandSandColor;
        uniform vec2 uTerrainMapSize;
        uniform float uTerrainOceanLevel;
        varying vec3 vTerrainWorldNormal;
        float terrainRockHash(vec2 point) {
          vec3 value = fract(vec3(point.xyx) * 0.1031);
          value += dot(value, value.yzx + 33.33);
          return fract((value.x + value.y) * value.z);
        }
        float terrainRockNoise(vec2 point) {
          vec2 cell = floor(point);
          vec2 local = fract(point);
          vec2 blend = local * local * (3.0 - 2.0 * local);
          return mix(mix(terrainRockHash(cell), terrainRockHash(cell + vec2(1.0, 0.0)), blend.x),
            mix(terrainRockHash(cell + vec2(0.0, 1.0)), terrainRockHash(cell + vec2(1.0)), blend.x), blend.y);
        }
        float terrainTriplanarNoise(vec3 worldPosition, vec3 worldNormal, float scale) {
          vec3 weights = pow(abs(normalize(worldNormal)), vec3(4.0));
          weights /= weights.x + weights.y + weights.z + 0.00001;
          return terrainRockNoise(worldPosition.zy * scale) * weights.x
            + terrainRockNoise(worldPosition.xz * scale) * weights.y
            + terrainRockNoise(worldPosition.xy * scale) * weights.z;
        }
      `)
      .replace('#include <color_fragment>', `
        #ifdef USE_COLOR
          vec3 terrainSurfaceColor = texture2D(uTerrainColorSurface,
            (vTerrainSandPosition.xz - uTerrainColorBounds.xy) / uTerrainColorBounds.zw).rgb;
          diffuseColor.rgb *= mix(vColor, terrainSurfaceColor, vTerrainSurface);
        #endif
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 nativeSnow = texture2D(uTerrainSnowSurface, vTerrainSandPosition.xz / uTerrainMapSize + 0.5).rgb;
        float nativeSnowMask = nativeSnow.r * smoothstep(0.05, 0.25, normalize(vTerrainWorldNormal).y);
        vec2 terrainSandChannels = texture2D(uTerrainSandSurface, vTerrainSandPosition.xz / uTerrainMapSize + 0.5).rg;
        float terrainSandMask = terrainSandChannels.r;
        float islandMask = terrainSandChannels.g;
        vec3 terrainRockNormal = normalize(vTerrainWorldNormal);
        float terrainRockSlope = smoothstep(0.28, 0.62, 1.0 - abs(terrainRockNormal.y));
        float terrainRockMask = terrainRockSlope * (1.0 - terrainSandMask) * (1.0 - nativeSnow.r);
        float terrainRockMacro = terrainTriplanarNoise(vTerrainSandWorldPosition, terrainRockNormal, 0.055);
        float terrainRockFine = terrainTriplanarNoise(vTerrainSandWorldPosition + terrainRockMacro * 3.0,
          terrainRockNormal, 0.22);
        float terrainRockFissure = smoothstep(0.68, 0.9, abs(terrainRockFine - terrainRockMacro));
        float terrainRockRelief = terrainRockFine * 0.7 + terrainRockMacro * 0.3 - terrainRockFissure * 0.45;
        diffuseColor.rgb *= 1.0 + terrainRockMask * ((terrainRockRelief - 0.42) * 0.16);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.88, 0.91, 0.93),
          terrainRockMask * terrainRockFissure * 0.28);
        float terrainFlowWave = sin(dot(vTerrainSandWorldPosition.xz, vec2(0.72, 0.38)) * 3.2 - uTerrainSandTime * 1.7) * 0.58;
        terrainFlowWave += sin(dot(vTerrainSandWorldPosition.xz, vec2(-0.31, 0.95)) * 5.1 - uTerrainSandTime * 1.15) * 0.42;
        float terrainSandFlow = smoothstep(0.08, 0.82, terrainFlowWave) * terrainSandMask * uTerrainSandStrength;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.78, 0.34), terrainSandFlow * 0.42);
        diffuseColor.rgb *= 1.0 - smoothstep(0.52, 0.92, terrainFlowWave) * terrainSandMask * uTerrainSandStrength * 0.12;
        float terrainDetail = sin(vTerrainSandPosition.x * 9.1) * sin(vTerrainSandPosition.z * 7.7);
        diffuseColor.rgb *= 1.0 + terrainDetail * uTerrainDetailStrength * 0.018;
        // The vertex height is the same derived surface consumed by ocean water.
        float terrainCoastWet = (1.0 - smoothstep(-0.1, 0.35, vTerrainSandPosition.y - uTerrainOceanLevel)) * terrainSandMask;
        float terrainWetMask = max(terrainCoastWet * 0.7, uTerrainWetness * (0.45 + terrainSandMask * 0.35));
        float terrainWetSandMask = terrainSandMask * max(terrainCoastWet, uTerrainWetness * 0.65);
        vec2 sandP = vec2(dot(vTerrainSandWorldPosition.xz, vec2(0.97, 0.243)),
          dot(vTerrainSandWorldPosition.xz, vec2(-0.243, 0.97)));
        float sandSpacingWarp = sin(sandP.y * 0.51 + sin(sandP.x * 0.21) * 1.1) * 1.18
          + sin(sandP.y * 0.17 + sandP.x * 0.37) * 0.72;
        float sandPhase = sandP.y * 4.85 + sandSpacingWarp
          + sin(sandP.x * 1.2) * 0.72 + sin(sandP.x * 0.29 + sandP.y * 0.13) * 0.58;
        float terrainSandAntialias = 1.0 - smoothstep(0.4, 2.2, fwidth(sandPhase));
        float sandShape = sin(sandPhase);
        float sandWidthVariation = sin(sandP.x * 0.34 + sandP.y * 0.2) * 0.5 + 0.5;
        float sandCrest = smoothstep(0.3 + sandWidthVariation * 0.18, 0.91, sandShape);
        float sandTrough = smoothstep(0.25, 0.86 - sandWidthVariation * 0.12, sin(sandPhase - 0.48));
        float sandStrengthVariation = 0.55 + 0.45 * (sin(sandP.x * 0.27 - sandP.y * 0.16) * 0.5 + 0.5);
        float sandRippleFade = 0.38 + 0.62 * smoothstep(0.08, 0.86,
          sin(sandP.x * 0.18 + sin(sandP.y * 0.11)) * 0.5 + 0.5);
        float terrainSandRipple = (sandCrest * 0.055 - sandTrough * 0.06) * sandStrengthVariation
          * sandRippleFade * terrainSandAntialias * (1.0 - terrainWetSandMask * 0.48)
          * (0.35 + uTerrainDetailStrength * 0.65);
        diffuseColor.rgb *= 1.0 + terrainSandMask * terrainSandRipple;
        float wetSandLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 wetSandColor = mix(vec3(wetSandLuma), diffuseColor.rgb, 0.38) * 0.78;
        diffuseColor.rgb = mix(diffuseColor.rgb, wetSandColor, terrainWetSandMask * 0.72);
        diffuseColor.rgb *= 1.0 - terrainWetMask * 0.12;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.88, 0.91, 0.94), uTerrainSoilMoist * uTerrainWetness * 0.12);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.86, 0.68), terrainSandMask * uTerrainSandBeach * 0.08);
        float terrainSnowSlope = smoothstep(0.42, 0.78, normalize(vTerrainWorldNormal).y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.91, 0.95, 0.98), terrainSnowSlope * uTerrainSnowCover);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef USE_BUMPMAP
          vec3 terrainRockBumpedNormal = perturbNormalArb(-vViewPosition, normal,
            vec2(dFdx(terrainRockRelief), dFdy(terrainRockRelief)) * 0.28, faceDirection);
          normal = normalize(mix(normal, terrainRockBumpedNormal, terrainRockMask * uTerrainDetailStrength));
          // The island's small dunes alter lighting, never the playable height.
          float islandDune = sin(sandP.y*.64 + sin(sandP.x*.43)*1.3)*.010
            + sin(sandP.x*.48 - sandP.y*.31 + .8)*.006;
          float islandHeight = (islandDune + sandShape*.0025*sandRippleFade*terrainSandAntialias)
            * (1.0-islandWet);
          // Ignore the generic scratch normal so the sand only has wind ripples.
          vec3 islandNormal = perturbNormalArb(-vViewPosition, nonPerturbedNormal,
            vec2(dFdx(islandHeight), dFdy(islandHeight)), faceDirection);
          if (islandMask > 0.0) normal = normalize(mix(normal, islandNormal, islandMask));
        #endif
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 snowAlbedo = mix(vec3(0.76, 0.84, 0.92), vec3(0.93, 0.96, 0.99), nativeSnow.g);
        #ifdef USE_MAP
          snowAlbedo *= sampledDiffuseColor.rgb;
        #endif
        diffuseColor.rgb = mix(diffuseColor.rgb, snowAlbedo, nativeSnowMask);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef USE_BUMPMAP
          float snowRelief = nativeSnow.g * 0.22 * uTerrainDetailStrength;
          vec3 snowNormal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(snowRelief), dFdy(snowRelief)), faceDirection);
          normal = normalize(mix(normal, snowNormal, nativeSnowMask));
        #endif
      `)
      .replace('#include <roughnessmap_fragment>',  `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.92, terrainSandMask);
        roughnessFactor = mix(roughnessFactor, 0.68, terrainWetSandMask * 0.75);
        roughnessFactor = mix(roughnessFactor, 0.34, uTerrainWetness * 0.65);
        roughnessFactor = mix(roughnessFactor, 0.94, uTerrainSnowCover);
        roughnessFactor = mix(roughnessFactor, 0.82 + nativeSnow.b * 0.14, nativeSnowMask);
        // hAIde titleHubGroundSurface + titleHubTerrain. Reuse the existing
        // ripple phase and antialiasing; avoid the generic terrain tint here.
        float islandWet = 1.0-smoothstep(.30,1.1,vTerrainSandPosition.y-uTerrainOceanLevel);
        if (islandMask > 0.0) {
          vec2 p = vTerrainSandPosition.xz*.46 + 8.0;
          float patchTone = sin(p.x*.43 + sin(p.y*.37)*1.7)*sin(p.y*.51-p.x*.19)*.5+.5;
          float ripple = (sandCrest*.055-sandTrough*.06)*sandStrengthVariation
            * sandRippleFade*terrainSandAntialias*(1.0-islandWet*.48);
          vec3 shade = uIslandSandColor * (.965+patchTone*.07) * (1.0+ripple);
          float luminance = dot(shade, vec3(.299,.587,.114));
          shade = mix(shade, mix(vec3(luminance),shade,.38)*.78, islandWet*.72);
          diffuseColor.rgb = mix(diffuseColor.rgb, shade, islandMask);
          roughnessFactor = mix(roughnessFactor, mix(.92,.68,islandWet*.75), islandMask);
        }
      `);
    syncTerrainSandShader(state);
  };
  material.customProgramCacheKey = () => 'worldforge-terrain-sand-snow-rock-v8';
  return state;
}

function updateTerrainSandZones(state: TerrainSandFlowState, map: EditableMap): void {
  state.oceanLevel = Math.max(-100000, ...map.waterBodies.filter(water => water.type === 'ocean').map(water => water.level));
  state.zones = map.visualSemantics.zones
    .filter((zone) => zone.tags.includes('sand'))
    .slice(0, 8)
    .map((zone) => new THREE.Vector4(zone.center[0], zone.center[1], zone.radius, zone.intensity));
  syncTerrainSandShader(state);
}

/** hAIde's verified sand mask, generalized to semantic sand with paving/soil exclusion. */
function createTerrainSandSurface(map: EditableMap, size: number, surfaceWeight?: TerrainSurfaceWeightSampler): THREE.DataTexture {
  const island = map.visualSemantics.zones.filter(zone=>zone.materialId===ISLAND_SAND && zone.tags.includes('sand'));
  // A single-channel WebGL texture returns zero in green. Keep the old mask
  // and storage exactly as they were unless a zone chose island sand.
  const channels = island.length ? 2 : 1;
  const islandOnly = {visualSemantics:{...map.visualSemantics,zones:island}};
  // Background grass lies *under* a selected beach. Only local overlays mask it.
  const overlays = {visualSemantics:{...map.visualSemantics,zones:map.visualSemantics.zones.filter(
    zone=>zone.id!=='manduck:ground-base' && zone.tags.some(tag=>['grass','forest','snow','rocky'].includes(tag))
  )}};
  const pixels = new Uint8Array(size * size * channels);
  const oceanLevel = Math.max(-Infinity, ...map.waterBodies.filter(water => water.type === 'ocean').map(water => water.level));
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const worldX = ((x + 0.5) / size - 0.5) * map.box.size[0];
    const worldZ = ((z + 0.5) / size - 0.5) * map.box.size[2];
    const weight = (tags: readonly VisualZoneTag[]) => surfaceWeight
      ? surfaceWeight(worldX, worldZ, tags)
      : terrainSemanticSurfaceWeight(map, worldX, worldZ, tags);
    const sand = weight(['sand']);
    const cover = Math.max(
      weight(['paving']),
      weight(['soil'])
    );
    const submerged = Number.isFinite(oceanLevel)
      && sampleTerrainHeight(map, worldX, worldZ) <= oceanLevel + 0.03;
    const i = (z * size + x)*channels;
    pixels[i] = Math.round(255 * (submerged ? 0 : THREE.MathUtils.clamp(sand * (1 - cover), 0, 1)));
    if (channels===2 && !submerged && sand>0 && cover<1) {
      const selected = terrainSemanticSurfaceWeight(islandOnly,worldX,worldZ,['sand']);
      pixels[i+1] = Math.round(255 * selected * (1-Math.max(cover,terrainSemanticSurfaceWeight(overlays,worldX,worldZ,['grass','forest','snow','rocky']))));
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, channels===2 ? THREE.RGFormat : THREE.RedFormat);
  texture.name = `terrain-sand:${map.id}`;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function syncTerrainSandShader(state: TerrainSandFlowState): void {
  const uniforms = state.shader?.uniforms;
  if (!uniforms) return;
  uniforms.uTerrainSandTime.value = state.time;
  uniforms.uTerrainSandStrength.value = state.strength;
  uniforms.uTerrainSandZoneCount.value = state.zones.length;
  uniforms.uTerrainSandZones.value = paddedSandZones(state.zones);
  uniforms.uTerrainDetailStrength.value = state.detailStrength;
  uniforms.uTerrainSoilMoist.value = state.soilMoist;
  uniforms.uTerrainSandBeach.value = state.sandBeach;
  uniforms.uTerrainWetness.value = state.wetness;
  uniforms.uTerrainSnowCover.value = state.snowCover;
  uniforms.uTerrainSnowSurface.value = state.snowSurface;
  uniforms.uTerrainSandSurface.value = state.sandSurface;
  uniforms.uTerrainColorSurface.value = state.colorSurface;
  uniforms.uTerrainColorBounds.value = state.colorBounds;
  uniforms.uTerrainMapSize.value = state.mapSize;
  uniforms.uTerrainOceanLevel.value = state.oceanLevel;
}

const MODEL_SNOW_PATCH = 'worldforge-weather-snow';

function applyModelSnow(
  modelsRoot: THREE.Object3D,
  snowCover: number,
  uniforms: Set<{ value: number }>
): void {
  if (uniforms.size > 0) {
    uniforms.forEach((uniform) => { uniform.value = snowCover; });
    return;
  }
  if (snowCover <= 0) return;
  modelsRoot.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      const uniform = material.userData.worldforgeSnowUniform as { value: number } | undefined
        ?? { value: snowCover };
      material.userData.worldforgeSnowUniform = uniform;
      uniform.value = snowCover;
      uniforms.add(uniform);
      if (hasMaterialShaderPatch(material, MODEL_SNOW_PATCH)) continue;
      addMaterialShaderPatch(material, MODEL_SNOW_PATCH, (shader) => {
        shader.uniforms.uWorldforgeSnowCover = uniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vWorldforgeSnowNormal;')
          .replace(
            '#include <defaultnormal_vertex>',
            '#include <defaultnormal_vertex>\nvWorldforgeSnowNormal = inverseTransformDirection(transformedNormal, viewMatrix);'
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform float uWorldforgeSnowCover;\nvarying vec3 vWorldforgeSnowNormal;'
          )
          .replace(
            '#include <map_fragment>',
            '#include <map_fragment>\nfloat worldforgeSnowMask = smoothstep(0.38, 0.76, normalize(vWorldforgeSnowNormal).y) * uWorldforgeSnowCover;\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0), worldforgeSnowMask);'
          )
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.93, worldforgeSnowMask);'
          );
      }, { order: 80, cacheKey: () => MODEL_SNOW_PATCH });
    }
  });
}

function paddedSandZones(zones: readonly THREE.Vector4[]): THREE.Vector4[] {
  return Array.from({ length: 8 }, (_, index) => zones[index]?.clone() ?? new THREE.Vector4());
}

export function buildStructuredWaterGroup(
  map: EditableMap,
  coast = mapOceanCoast(map),
  terrainHeightAt?: (x: number, z: number) => number
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'waterBodies';
  group.userData.isStructuredWaterRoot = true;
  const visibleWaters = map.waterBodies.filter((water) => {
    if (water.points.length === 0) return false;
    const center = water.points.reduce(
      (sum, point) => [sum[0] + point[0], sum[1] + point[1]] as [number, number],
      [0, 0] as [number, number]
    );
    return map.layout.edgeMask.kind === 'none' || isPointInsidePlayableArea(
      map.layout,
      map.box.size,
      center[0] / water.points.length,
      center[1] / water.points.length
    );
  });
  for (const waters of groupConnectedWaterBodies(visibleWaters)) {
    const water = waters[0];
    const shore = createCompositeWaterShoreBinding(
      map,
      waters,
      water.type === 'ocean' ? coast : null,
      waters.some((candidate) => candidate.type === 'river') ? terrainHeightAt : undefined
    );
    const isComposite = waters.length > 1;
    const usesGrid = water.type !== 'ocean' && (isComposite || water.type === 'lake');
    const geometry = water.type === 'ocean'
      ? buildOceanGeometry(map)
      : usesGrid
      ? buildWaterGridGeometry(shore, waters)
      : buildRiverGeometry(water);
    const material = new THREE.MeshStandardMaterial({
      color: 0x4f96a8,
      transparent: true,
      opacity: 0.82,
      roughness: 0.28,
      metalness: 0.04,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `water:${water.id}`;
    mesh.position.set(
      usesGrid ? shore.center[0] : 0,
      waters.reduce((sum, candidate) => sum + candidate.level, 0) / waters.length,
      usesGrid ? shore.center[1] : 0
    );
    mesh.renderOrder = 8;
    mesh.userData.waterBodyId = water.id;
    mesh.userData.waterBodyIds = waters.map((candidate) => candidate.id);
    mesh.userData.waterBodyType = waters.every((candidate) => candidate.type === water.type)
      ? water.type
      : 'mixed';
    mesh.userData.isWater = true;
    mesh.userData.isSpillway = waters.some((candidate) => candidate.type === 'river' && candidate.carveTerrain === false);
    mesh.userData.skipShaderApply = true;
    mesh.userData.excludeFromPlanarReflection = true;
    mesh.userData.materialTags = [
      'water',
      ...new Set(waters.flatMap((candidate) => [candidate.type, candidate.id]))
    ];
    mesh.userData.assetTags = ['water', ...new Set(waters.map((candidate) => candidate.type))];
    mesh.userData.waterShore = { ...shore, worldSpace: !usesGrid };
    if (water.type === 'ocean' && coast) mesh.userData.waterOceanTerrain = createOceanTerrainBinding(map, water, coast);
    group.add(mesh);
  }
  return group;
}

export function disposeStructuredWaterGroup(group: THREE.Group): void {
  disposeObject(group);
}

interface WaterShoreBinding {
  texture: THREE.DataTexture;
  depthTexture?: THREE.DataTexture;
  center: [number, number];
  size: number;
  worldSpace?: boolean;
  distanceScale?: number;
}

function groupConnectedWaterBodies(waters: readonly MapWaterBody[]): MapWaterBody[][] {
  const boundaries = waters.map(waterBoundaryPoints);
  const parents = waters.map((_, index) => index);
  const find = (index: number): number => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };
  for (let left = 0; left < waters.length; left += 1) {
    for (let right = left + 1; right < waters.length; right += 1) {
      if (waters[left].type === 'ocean' || waters[right].type === 'ocean') continue;
      if (!waterBoundariesTouch(boundaries[left], boundaries[right])) continue;
      const candidates = [...boundaries[left], ...boundaries[right]];
      const compatible = candidates.some(([x, z]) =>
        boundaryDistance(x, z, boundaries[left]) < 0.08 && boundaryDistance(x, z, boundaries[right]) < 0.08
        && Math.abs(waterSurfaceLevelAt(waters[left], x, z) - waterSurfaceLevelAt(waters[right], x, z)) < 0.08);
      if (!compatible && (hasSlopedRiver(waters[left]) || hasSlopedRiver(waters[right])
        || Math.abs(waters[left].level - waters[right].level) > 0.05)) continue;
      parents[find(right)] = find(left);
    }
  }
  const groups = new Map<number, MapWaterBody[]>();
  for (let index = 0; index < waters.length; index += 1) {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(waters[index]);
    groups.set(root, group);
  }
  return [...groups.values()];
}

function boundaryDistance(x: number, z: number, boundary: Array<[number, number]>): number {
  if (pointInPolygon(x, z, boundary)) return 0;
  let distance = Infinity;
  for (let i = 0; i < boundary.length; i += 1) {
    const a = boundary[i], b = boundary[(i + 1) % boundary.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    distance = Math.min(distance, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return distance;
}

function createCompositeWaterShoreBinding(
  map: EditableMap,
  waters: readonly MapWaterBody[],
  coast: OceanCoastField | null = null,
  terrainHeightAt?: (x: number, z: number) => number
): WaterShoreBinding {
  const boundaries = waters.map(waterBoundaryPoints);
  const points = boundaries.flat();
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  const size = Math.max(1, maxX - minX, maxZ - minZ) * 1.12;
  const resolution = THREE.MathUtils.clamp(THREE.MathUtils.ceilPowerOfTwo(size * 4), 128, 512);
  const inside = new Uint8Array(resolution * resolution);
  const data = new Uint8Array(resolution * resolution);
  // Column depth is independent of shore distance. RG packs 0..64 metres;
  // B marks valid terrain-backed water, including mixed lake/spillway surfaces.
  const depthData = !coast && map.sceneMode !== 'indoor' && waters.some((water) => water.type !== 'ocean' && water.carveTerrain !== false)
    ? new Uint8Array(resolution * resolution * 4) : null;
  const depthOwners = waters.map((water, index) => ({ water, boundary: boundaries[index], samples: riverPathSamples(water) }))
    .sort((a, b) => Number(a.water.type === 'river') - Number(b.water.type === 'river'));
  for (let row = 0; row < resolution; row += 1) {
    const v = (row + 0.5) / resolution;
    const z = center[1] + (0.5 - v) * size;
    for (let column = 0; column < resolution; column += 1) {
      const u = (column + 0.5) / resolution;
      const x = center[0] + (u - 0.5) * size;
      const insideLocalTerrain = Math.abs(x) <= map.box.size[0] / 2 && Math.abs(z) <= map.box.size[2] / 2;
      if (depthData && (terrainHeightAt || insideLocalTerrain)) {
        const owner = depthOwners.find((candidate) => pointInPolygon(x, z, candidate.boundary));
        const canSampleTerrain = insideLocalTerrain || (owner?.water.type === 'river' && terrainHeightAt);
        if (owner && canSampleTerrain && owner.water.carveTerrain !== false) {
          const level = owner.water.type === 'river' ? sampleRiverProfile(x, z, owner.samples).level : owner.water.level;
          const terrainHeight = !insideLocalTerrain && terrainHeightAt && owner.water.type === 'river'
            ? terrainHeightAt(x, z)
            : sampleTerrainHeight(map, x, z);
          const encoded = Math.round(THREE.MathUtils.clamp((level - terrainHeight) / 64, 0, 1) * 65535);
          const offset = (row * resolution + column) * 4;
          depthData[offset] = encoded >> 8;
          depthData[offset + 1] = encoded & 255;
          depthData[offset + 2] = 255;
          depthData[offset + 3] = 255;
        }
      }
      // Outside the ocean plane is still water, so only raised terrain becomes a shoreline.
      if (coast) {
        const distance = sampleCoastGrid({ ...coast, heights: coast.distances }, x, z);
        data[row * resolution + column] = Math.round(255 * THREE.MathUtils.clamp(distance / coast.shoreWidth, 0, 1));
        continue;
      }
      if (waters.some((water, index) => water.type === 'ocean'
        ? !pointInPolygon(x, z, boundaries[index]) || isPointInsideWaterBody(water, x, z, map)
        : pointInPolygon(x, z, boundaries[index]))) {
        inside[row * resolution + column] = 1;

      }
    }
  }
  const distances = distanceFromOutside(inside, resolution);
  let maxDistance = 0;
  for (let index = 0; index < distances.length; index += 1) {
    if (inside[index]) maxDistance = Math.max(maxDistance, distances[index]);
  }
  const distanceScale = maxDistance > 0 ? 255 / maxDistance : 0;
  for (let index = 0; index < data.length; index += 1) {
    if (!coast && inside[index]) data[index] = Math.round(Math.min(255, distances[index] * distanceScale));
  }
  const texture = new THREE.DataTexture(data, resolution, resolution, THREE.RedFormat, THREE.UnsignedByteType);
  texture.name = `water-shore:${waters[0]?.id ?? 'empty'}+${waters.length}`;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
  const depthTexture = depthData ? new THREE.DataTexture(depthData, resolution, resolution, THREE.RGBAFormat, THREE.UnsignedByteType) : undefined;
  if (depthTexture) {
    depthTexture.name = `water-depth:${waters[0].id}`;
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    depthTexture.colorSpace = THREE.NoColorSpace;
    depthTexture.flipY = false;
    depthTexture.needsUpdate = true;
  }
  return { texture, depthTexture, center, size, distanceScale: coast ? 1 : Math.max(0.01, maxDistance * size / resolution / 4) };
}

function buildWaterGridGeometry(shore: WaterShoreBinding, waters: readonly MapWaterBody[]): THREE.BufferGeometry {
  const rivers = waters.filter((water) => water.type === 'river');
  const cellSize = Math.min(1, ...rivers.map((water) => Math.max(0.3, Math.min(water.width, ...(water.widths ?? [])) / 4)));
  const segments = THREE.MathUtils.clamp(Math.ceil(shore.size / cellSize), 8, 192);
  const geometry = new THREE.PlaneGeometry(shore.size, shore.size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const prepared = waters.map((water) => ({water, boundary:waterBoundaryPoints(water), samples:riverPathSamples(water)}));
  // A receiving lake owns overlap pixels. All connected water is rendered once.
  prepared.sort((a,b) => Number(a.water.type === 'river') - Number(b.water.type === 'river'));
  const base = waters.reduce((sum, water) => sum + water.level, 0) / waters.length;
  const positions = geometry.getAttribute('position');
  const flow = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i += 1) {
    flow[i * 3 + 2] = 1;
    const x = positions.getX(i) + shore.center[0], z = positions.getZ(i) + shore.center[1];
    let owner = prepared[0], nearest = Infinity;
    for (const candidate of prepared) {
      const distance = boundaryDistance(x, z, candidate.boundary);
      if (distance < nearest) {owner = candidate; nearest = distance;}
      if (distance === 0) break;
    }
    if (owner.water.type === 'river') {
      const sample = sampleRiverProfile(x,z,owner.samples);
      positions.setY(i, sample.level - base);
      flow.set(sample.direction, i * 3);
    } else positions.setY(i, owner.water.level - base);
  }
  if (rivers.length > 0) geometry.setAttribute('riverFlow', new THREE.BufferAttribute(flow, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function appendOceanLodRing(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  halfSize: number,
  innerHalfSize: number,
  farHalfSize: number,
  segments = 64
): void {
  const firstVertex = positions.length / 3;
  const step = halfSize * 2 / segments;
  for (let row = 0; row <= segments; row += 1) {
    const z = -halfSize + row * step;
    for (let column = 0; column <= segments; column += 1) {
      const x = -halfSize + column * step;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(x / (farHalfSize * 2) + 0.5, 0.5 - z / (farHalfSize * 2));
    }
  }
  const stride = segments + 1;
  for (let row = 0; row < segments; row += 1) {
    const z = -halfSize + (row + 0.5) * step;
    for (let column = 0; column < segments; column += 1) {
      const x = -halfSize + (column + 0.5) * step;
      if (innerHalfSize > 0 && Math.abs(x) < innerHalfSize && Math.abs(z) < innerHalfSize) continue;
      const a = firstVertex + row * stride + column;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
}

function buildOceanGeometry(map: EditableMap): THREE.BufferGeometry {
  const mapExtent = Math.max(map.box.size[0], map.box.size[2]);
  const nearHalfSize = Math.max(128, Math.ceil((mapExtent / 2 + 32) / 16) * 16);
  const midHalfSize = nearHalfSize * 4;
  const farHalfSize = nearHalfSize * 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  appendOceanLodRing(positions, normals, uvs, indices, nearHalfSize, 0, farHalfSize);
  appendOceanLodRing(positions, normals, uvs, indices, midHalfSize, nearHalfSize, farHalfSize);
  appendOceanLodRing(positions, normals, uvs, indices, farHalfSize, midHalfSize, farHalfSize);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  geometry.userData.oceanLod = {
    ringCount: 3,
    nearHalfSize,
    farHalfSize,
    nearSpacing: nearHalfSize / 32,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3
  };
  return geometry;
}

function createOceanTerrainBinding(map: EditableMap, water: MapWaterBody, field: OceanCoastField): OceanTerrainBinding {
  const texture = new THREE.DataTexture(field.heights, field.width, field.depth, THREE.RedFormat, THREE.FloatType);
  texture.name = `ocean-terrain:${water.id}`;
  // Shader manually interpolates the same fine-grid triangles used by the mesh.
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const spacing = Math.max(0.65, Math.sqrt(map.box.size[0] * map.box.size[2] / 8000));
  const splashPoints: Array<[number, number]> = [];
  for (let z = -map.box.size[2] / 2 + spacing / 2; z < map.box.size[2] / 2; z += spacing) {
    for (let x = -map.box.size[0] / 2 + spacing / 2; x < map.box.size[0] / 2; x += spacing) {
      const jitter = Math.sin(x * 127.1 + z * 311.7) * spacing * 0.22;
      splashPoints.push([x + jitter, z - jitter]);
    }
  }
  return {
    texture,
    terrainSize: [field.width, field.depth],
    mapSize: [(field.width - 1) * field.stepX, (field.depth - 1) * field.stepZ],
    center: [field.minX + (field.width - 1) * field.stepX / 2, field.minZ + (field.depth - 1) * field.stepZ / 2],
    level: water.level,
    apronWidth: field.shoreWidth,
    sinkTarget: field.sinkTarget,
    splashPoints
  };
}

function refreshStructuredWaterTerrain(
  root: THREE.Object3D,
  map: EditableMap,
  coast: OceanCoastField | null,
  terrainHeightAt?: (x: number, z: number) => number
): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const ids = Array.isArray(mesh.userData.waterBodyIds)
      ? mesh.userData.waterBodyIds as string[]
      : [String(mesh.userData.waterBodyId ?? '')];
    const waters = ids
      .map((id) => map.waterBodies.find((water) => water.id === id))
      .filter(Boolean) as MapWaterBody[];
    if (waters.length === 0) return;
    const nextShore = createCompositeWaterShoreBinding(
      map,
      waters,
      waters[0].type === 'ocean' ? coast : null,
      waters.some((candidate) => candidate.type === 'river') ? terrainHeightAt : undefined
    );
    const shore = mesh.userData.waterShore as WaterShoreBinding | undefined;
    if (shore?.texture?.isDataTexture) {
      const source = nextShore.texture.image as { data: Uint8Array; width: number; height: number };
      (shore.texture.image as { data: Uint8Array; width: number; height: number }).data = source.data;
      shore.texture.needsUpdate = true;
      nextShore.texture.dispose();
    }
    if (shore?.depthTexture && nextShore.depthTexture) {
      shore.depthTexture.image = nextShore.depthTexture.image;
      shore.depthTexture.needsUpdate = true;
      nextShore.depthTexture.dispose();
    } else if (nextShore.depthTexture) nextShore.depthTexture.dispose();
    const ocean = mesh.userData.waterOceanTerrain as OceanTerrainBinding | undefined;
    if (ocean?.texture?.isDataTexture && coast) {
      const previous = ocean.texture.image as { width: number; height: number };
      if (previous.width !== coast.width || previous.height !== coast.depth) ocean.texture.dispose();
      ocean.texture.image = { data: coast.heights, width: coast.width, height: coast.depth };
      ocean.terrainSize = [coast.width, coast.depth];
      ocean.mapSize = [(coast.width - 1) * coast.stepX, (coast.depth - 1) * coast.stepZ];
      ocean.apronWidth = coast.shoreWidth;
      ocean.sinkTarget = coast.sinkTarget;
      ocean.texture.needsUpdate = true;
      const uniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
      uniforms?.uOceanTerrainSize?.value.set(...ocean.terrainSize);
      uniforms?.uOceanMapSize?.value.set(...ocean.mapSize);
      if (uniforms?.uOceanTerrainApronWidth) uniforms.uOceanTerrainApronWidth.value = ocean.apronWidth;
      if (uniforms?.uOceanTerrainSinkTarget) uniforms.uOceanTerrainSinkTarget.value = ocean.sinkTarget;
    }
  });
}

function waterBoundariesTouch(
  left: readonly [number, number][],
  right: readonly [number, number][]
): boolean {
  const leftX = left.map((point) => point[0]);
  const leftZ = left.map((point) => point[1]);
  const rightX = right.map((point) => point[0]);
  const rightZ = right.map((point) => point[1]);
  if (Math.max(...leftX) < Math.min(...rightX) || Math.max(...rightX) < Math.min(...leftX)
    || Math.max(...leftZ) < Math.min(...rightZ) || Math.max(...rightZ) < Math.min(...leftZ)) {
    return false;
  }
  if (left.some(([x, z]) => pointInPolygon(x, z, right))
    || right.some(([x, z]) => pointInPolygon(x, z, left))) {
    return true;
  }
  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    const a = left[leftIndex];
    const b = left[(leftIndex + 1) % left.length];
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      const c = right[rightIndex];
      const d = right[(rightIndex + 1) % right.length];
      if (segmentsTouch(a, b, c, d)) return true;
    }
  }
  return false;
}

function segmentsTouch(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number]
): boolean {
  const cross = (p: readonly [number, number], q: readonly [number, number], r: readonly [number, number]) => (
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  );
  const onSegment = (p: readonly [number, number], q: readonly [number, number], r: readonly [number, number]) => (
    Math.abs(cross(p, q, r)) <= 1e-6
    && r[0] >= Math.min(p[0], q[0]) - 1e-6 && r[0] <= Math.max(p[0], q[0]) + 1e-6
    && r[1] >= Math.min(p[1], q[1]) - 1e-6 && r[1] <= Math.max(p[1], q[1]) + 1e-6
  );
  const ac = cross(a, b, c);
  const ad = cross(a, b, d);
  const ca = cross(c, d, a);
  const cb = cross(c, d, b);
  return ((ac > 0 && ad < 0) || (ac < 0 && ad > 0))
    && ((ca > 0 && cb < 0) || (ca < 0 && cb > 0))
    || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

function distanceFromOutside(inside: Uint8Array, width: number, height = width): Float32Array {
  const distances = new Float32Array(inside.length);
  const diagonal = Math.SQRT2;
  for (let index = 0; index < inside.length; index += 1) {
    distances[index] = inside[index] ? Number.POSITIVE_INFINITY : 0;
  }
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const index = row * width + column;
      if (!inside[index]) continue;
      if (column > 0) distances[index] = Math.min(distances[index], distances[index - 1] + 1);
      if (row > 0) distances[index] = Math.min(distances[index], distances[index - width] + 1);
      if (column > 0 && row > 0) distances[index] = Math.min(distances[index], distances[index - width - 1] + diagonal);
      if (column + 1 < width && row > 0) distances[index] = Math.min(distances[index], distances[index - width + 1] + diagonal);
    }
  }
  for (let row = height - 1; row >= 0; row -= 1) {
    for (let column = width - 1; column >= 0; column -= 1) {
      const index = row * width + column;
      if (!inside[index]) continue;
      if (column + 1 < width) distances[index] = Math.min(distances[index], distances[index + 1] + 1);
      if (row + 1 < height) distances[index] = Math.min(distances[index], distances[index + width] + 1);
      if (column + 1 < width && row + 1 < height) distances[index] = Math.min(distances[index], distances[index + width + 1] + diagonal);
      if (column > 0 && row + 1 < height) distances[index] = Math.min(distances[index], distances[index + width - 1] + diagonal);
    }
  }
  return distances;
}

function buildRiverGeometry(water: MapWaterBody): THREE.BufferGeometry {
  const controls = riverEdgePairs(water);
  const spans = controls.slice(1).map((edge, i) => Math.max(...(['left', 'right'] as const).map(side =>
    Math.hypot(edge[side][0] - controls[i][side][0], edge[side][1] - controls[i][side][1], edge.level - controls[i].level))));
  const maxWidth = Math.max(...controls.map(edge => Math.hypot(edge.right[0] - edge.left[0], edge.right[1] - edge.left[1])));
  // Bound samples by world distance, while retaining every authored bend and level.
  const spacing = Math.max(1, spans.reduce((sum, length) => sum + length, 0) / 192, maxWidth / 192);
  const edges = controls.slice(0, 1);
  for (let i = 1; i < controls.length; i++) {
    const from = controls[i - 1], to = controls[i], steps = Math.max(1, Math.ceil(spans[i - 1] / spacing));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const pair = (key: 'left' | 'right' | 'direction'): [number, number] => [
        THREE.MathUtils.lerp(from[key][0], to[key][0], t), THREE.MathUtils.lerp(from[key][1], to[key][1], t)
      ];
      edges.push({ left: pair('left'), right: pair('right'), direction: pair('direction'), level: THREE.MathUtils.lerp(from.level, to.level, t) });
    }
  }
  const vertices: number[] = [];
  const directions: number[] = [];
  const uvs: number[] = [];
  const columns = THREE.MathUtils.clamp(Math.ceil(maxWidth / spacing), 8, 192);
  const distances = [0];
  for (let row = 1; row < edges.length; row += 1) {
    const edge = edges[row], previous = edges[row - 1];
    distances.push(distances[row - 1] + Math.hypot(
      (edge.left[0] + edge.right[0] - previous.left[0] - previous.right[0]) / 2,
      (edge.left[1] + edge.right[1] - previous.left[1] - previous.right[1]) / 2
    ));
  }
  const endpointWidth = (edge: (typeof edges)[number]): number => Math.hypot(
    edge.right[0] - edge.left[0], edge.right[1] - edge.left[1]
  );
  const isImplicitOceanMouth = (edge: (typeof edges)[number]): boolean => Math.abs(edge.level + 0.03) < 1e-6;
  const startShoreRow = isImplicitOceanMouth(edges[0])
    ? edges.findIndex(edge => edge.level >= -1e-6) : -1;
  let endShoreRow = -1;
  if (isImplicitOceanMouth(edges.at(-1)!)) {
    for (let row = edges.length - 1; row >= 0; row -= 1) {
      if (edges[row].level >= -1e-6) { endShoreRow = row; break; }
    }
  }
  const startFadeLength = startShoreRow >= 0 ? Math.max(1, endpointWidth(edges[startShoreRow])) : 0;
  const endFadeLength = endShoreRow >= 0 ? Math.max(1, endpointWidth(edges[endShoreRow])) : 0;
  for (let row = 0; row < edges.length; row += 1) {
    const edge = edges[row];
    const mouthFade = Math.min(
      startFadeLength > 0
        ? THREE.MathUtils.smoothstep(distances[row] - distances[startShoreRow], 0, startFadeLength) : 1,
      endFadeLength > 0
        ? THREE.MathUtils.smoothstep(distances[endShoreRow] - distances[row], 0, endFadeLength) : 1
    );
    for (let column = 0; column <= columns; column += 1) {
      const t = column / columns;
      vertices.push(edge.left[0] + (edge.right[0] - edge.left[0]) * t,
        edge.level - water.level, edge.left[1] + (edge.right[1] - edge.left[1]) * t);
      directions.push(...edge.direction, mouthFade);
      uvs.push(t, distances[row]);
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < edges.length - 1; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const left = row * (columns + 1) + column;
      const nextLeft = left + columns + 1;
      pushUpwardTriangle(indices, vertices, left, nextLeft, left + 1);
      pushUpwardTriangle(indices, vertices, left + 1, nextLeft, nextLeft + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('riverFlow', new THREE.Float32BufferAttribute(directions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function hasSlopedRiver(water: MapWaterBody): boolean {
  return water.type === 'river' && Boolean(water.levels?.some((level) => Math.abs(level - water.level) > 0.05));
}

function pointInPolygon(x: number, z: number, points: readonly [number, number][]): boolean {
  let inside = false;
  for (let current = 0, previous = points.length - 1; current < points.length; previous = current, current += 1) {
    const a = points[current];
    const b = points[previous];
    if ((a[1] > z) !== (b[1] > z)
      && x < (b[0] - a[0]) * (z - a[1]) / ((b[1] - a[1]) || Number.EPSILON) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function pushUpwardTriangle(
  indices: number[],
  vertices: number[],
  a: number,
  b: number,
  c: number
): void {
  const ax = vertices[b * 3] - vertices[a * 3];
  const az = vertices[b * 3 + 2] - vertices[a * 3 + 2];
  const bx = vertices[c * 3] - vertices[a * 3];
  const bz = vertices[c * 3 + 2] - vertices[a * 3 + 2];
  if (az * bx - ax * bz >= 0) indices.push(a, b, c);
  else indices.push(a, c, b);
}

function buildTerrainGeometry(
  map: EditableMap,
  coast: OceanCoastField | null,
  surfaceWeight?: TerrainSurfaceWeightSampler
): THREE.BufferGeometry {
  if (isTerraceTerrain(map)) return buildTerraceTopGeometry(map, surfaceWeight);
  const terrain = map.terrain;
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
  const width = coast?.width ?? terrain.resolutionX;
  const depth = coast?.depth ?? terrain.resolutionZ;
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const point = coast
        ? [coast.minX + x * coast.stepX, coast.heights[z * width + x], coast.minZ + z * coast.stepZ]
        : terrainPointAt(map, x, z);
      vertices.push(...point);
      uvs.push(point[0] / map.box.size[0] + 0.5, point[2] / map.box.size[2] + 0.5);
    }
  }
  for (let z = 0; z < depth - 1; z++) {
    for (let x = 0; x < width - 1; x++) {
      const a = z * width + x, b = a + 1, c = a + width, d = c + 1;
      const centerX = (vertices[a * 3] + vertices[d * 3]) / 2;
      const centerZ = (vertices[a * 3 + 2] + vertices[d * 3 + 2]) / 2;
      if (map.layout.edgeMask.kind !== 'none'
        && !isPointInsidePlayableArea(map.layout, map.box.size, centerX, centerZ)) continue;
      const triangles: Array<readonly [number, number, number]> = (x + z) % 2 === 0
        ? [[a, c, b], [b, c, d]] : [[a, c, d], [a, d, b]];
      for (const triangle of triangles) pushUpwardTriangle(indices, vertices, ...triangle);
    }
  }
  const colors: number[] = [];
  const vertexColor = createTerrainColorSampler(map, undefined, Boolean(surfaceWeight), surfaceWeight);
  for (let index = 0; index < vertices.length; index += 3) {
    // A derived underwater slope is a top surface, not a dark vertical skirt.
    colors.push(...vertexColor(
      vertices[index],
      vertices[index + 1],
      vertices[index + 2],
      coast ? vertices[index + 1] : undefined
    ));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.userData.oceanCoast = coast;
  geometry.setAttribute('terrainSurface', new THREE.Float32BufferAttribute(new Float32Array(vertices.length / 3).fill(1), 1));
  return geometry;
}

function terraceCellFilter(map: EditableMap): ((x: number, z: number) => boolean) | undefined {
  return map.layout.edgeMask.kind === 'none' ? undefined
    : (x, z) => isPointInsidePlayableArea(map.layout, map.box.size, x, z);
}

// shortcut: terrace tops ignore the derived ocean-coast apron; upgrade if terrace maps need an open-sea shelf.
function buildTerraceTopGeometry(map: EditableMap, surfaceWeight?: TerrainSurfaceWeightSampler): THREE.BufferGeometry {
  const vertices = buildTerraceMesh(map, terraceCellFilter(map)).tops;
  const uvs: number[] = [], colors: number[] = [];
  const vertexColor = createTerrainColorSampler(map, undefined, Boolean(surfaceWeight), surfaceWeight);
  for (let index = 0; index < vertices.length; index += 3) {
    const [x, y, z] = [vertices[index], vertices[index + 1], vertices[index + 2]];
    uvs.push(x / map.box.size[0] + 0.5, z / map.box.size[2] + 0.5);
    colors.push(...vertexColor(x, y, z, y));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.userData.oceanCoast = null;
  geometry.setAttribute('terrainSurface', new THREE.Float32BufferAttribute(new Float32Array(vertices.length / 3).fill(1), 1));
  return geometry;
}

const TERRACE_WALL_COLOR = new THREE.Color('#8a7a64');

/** Terrace risers share the skirt mesh: vertical, untextured by the sand shader, tinted from the top above. */
function addTerraceWalls(vertices: number[], uvs: number[], indices: number[], colors: number[], map: EditableMap, surfaceWeight?: TerrainSurfaceWeightSampler): void {
  const { walls, wallTops } = buildTerraceMesh(map, terraceCellFilter(map));
  // Manduck's broad wall faces also receive directional and contact shadows.
  // Borrow the upper ground colour and keep the baked falloff small.
  const ground = !map.world && map.visualSemantics.zones.find(zone=>zone.id==='manduck:ground-base');
  const mineral = ground ? new THREE.Color(ground.tags?.includes('snow') ? '#d1dfe9' : '#e0cfa7') : TERRACE_WALL_COLOR;
  const vertexColor = createTerrainColorSampler(map, undefined, Boolean(surfaceWeight), surfaceWeight);
  const color = new THREE.Color();
  const start = vertices.length / 3;
  for (let index = 0; index < walls.length; index += 3) {
    const [x, y, z] = [walls[index], walls[index + 1], walls[index + 2]];
    const topY = wallTops[index / 3];
    color.setRGB(...vertexColor(x, topY, z, topY)).lerp(mineral, ground ? .52 : .72);
    if (y < topY) color.multiplyScalar(ground ? .9 : .78);
    vertices.push(x, y, z);
    uvs.push(x / map.box.size[0] + 0.5 + z / map.box.size[2] * 0.5, y / Math.max(1, map.box.size[1]));
    colors.push(color.r, color.g, color.b);
  }
  for (let index = start; index < vertices.length / 3; index += 1) indices.push(index);
}

function buildTerrainSkirtGeometry(
  map: EditableMap,
  borderSides: boolean | readonly TerrainBorderSide[],
  borderDepth?: number,
  surfaceWeight?: TerrainSurfaceWeightSampler
): THREE.BufferGeometry | null {
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
  if (borderSides === false || (Array.isArray(borderSides) && borderSides.length === 0)) {
    // Terrace walls are terrain, not border dressing; they still render without a skirt.
  } else if (map.layout.edgeMask.kind === 'none') addBorderSides(vertices, uvs, indices, map, borderDepth, borderSides);
  else addMaskBorderSides(vertices, uvs, indices, map);
  const wallColors: number[] = [];
  const skirtVertexCount = vertices.length / 3;
  if (isTerraceTerrain(map)) addTerraceWalls(vertices, uvs, indices, wallColors, map, surfaceWeight);
  if (!indices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('terrainSurface', new THREE.Float32BufferAttribute(new Float32Array(vertices.length / 3), 1));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (borderDepth === undefined) {
    const colors: number[] = [];
    const vertexColor = createTerrainColorSampler(map, undefined, Boolean(surfaceWeight), surfaceWeight);
    for (let index = 0; index < skirtVertexCount * 3; index += 3) {
      colors.push(...vertexColor(vertices[index], vertices[index + 1], vertices[index + 2]));
    }
    // Wall colours can exceed the argument-spread limit on steep maps.
    for (const value of wallColors) colors.push(value);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

interface OceanTerrainBinding {
  texture: THREE.DataTexture;
  terrainSize: [number, number];
  mapSize: [number, number];
  center: [number, number];
  level: number;
  apronWidth: number;
  sinkTarget: number;
  splashPoints: Array<[number, number]>;
}




function addBorderSides(
  vertices: number[],
  uvs: number[],
  indices: number[],
  map: EditableMap,
  depth?: number,
  sides: boolean | readonly TerrainBorderSide[] = true
): void {
  const terrain = map.terrain;
  // Carved lake basins push heights below zero, so the skirt has to reach the
  // lowest point on the map instead of always stopping at y=0.
  const base = depth === undefined ? terrain.heights.reduce((lowest, height) => Math.min(lowest, height), 0) : 0;
  const addBorder = (a: number[], b: number[]): void => {
    if (isTerraceTerrain(map)) {
      // Terrace edges step at the segment midpoint, matching the flat tops beside them.
      const level = (p: number[]): number[] => [p[0], sampleTerrainHeight(map, p[0], p[2]), p[2]];
      const mid = [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
      const [la, lb] = [level(a), level(b)];
      addBorderSegment(la, [mid[0], la[1], mid[2]]);
      addBorderSegment([mid[0], lb[1], mid[2]], lb);
      return;
    }
    addBorderSegment(a, b);
  };
  const addBorderSegment = (a: number[], b: number[]): void => {
    if (depth === undefined) {
      addSideToBase(vertices, uvs, indices, map, base, a, b);
      return;
    }
    const skirtDepth = Math.max(0.1, depth);
    addQuad(vertices, uvs, indices, map,
      [a[0], a[1], a[2]], [b[0], b[1], b[2]],
      [a[0], a[1] - skirtDepth, a[2]], [b[0], b[1] - skirtDepth, b[2]]);
  };
  const hasSide = (side: TerrainBorderSide): boolean => sides === true
    || (sides !== false && sides.includes(side));
  for (let x = 0; x < terrain.resolutionX - 1; x += 1) {
    if (hasSide('north')) addBorder(terrainPointAt(map, x, 0), terrainPointAt(map, x + 1, 0));
    if (hasSide('south')) addBorder(terrainPointAt(map, x, terrain.resolutionZ - 1), terrainPointAt(map, x + 1, terrain.resolutionZ - 1));
  }
  for (let z = 0; z < terrain.resolutionZ - 1; z += 1) {
    if (hasSide('west')) addBorder(terrainPointAt(map, 0, z), terrainPointAt(map, 0, z + 1));
    if (hasSide('east')) addBorder(terrainPointAt(map, terrain.resolutionX - 1, z), terrainPointAt(map, terrain.resolutionX - 1, z + 1));
  }
}

function addSideToBase(vertices: number[], uvs: number[], indices: number[], map: EditableMap, base: number, a: number[], b: number[]): void {
  if (a[1] - base < 0.08 && b[1] - base < 0.08) return;
  addQuad(
    vertices,
    uvs,
    indices,
    map,
    [a[0], a[1], a[2]],
    [b[0], b[1], b[2]],
    [a[0], base, a[2]],
    [b[0], base, b[2]]
  );
}

function addQuad(
  vertices: number[],
  uvs: number[],
  indices: number[],
  map: EditableMap,
  p0: number[],
  p1: number[],
  p2: number[],
  p3: number[]
): void {
  const index = vertices.length / 3;
  vertices.push(...p0, ...p1, ...p2, ...p3);
  for (const point of [p0, p1, p2, p3]) {
    const [u, v] = terrainUv(map, point[0], point[2]);
    uvs.push(u, v);
  }
  indices.push(index, index + 2, index + 1, index + 1, index + 2, index + 3);
}

function terrainUv(map: EditableMap, x: number, z: number): [number, number] {
  const bounds = getMapBounds(map);
  return [
    (x - bounds.minX) / (bounds.maxX - bounds.minX),
    (z - bounds.minZ) / (bounds.maxZ - bounds.minZ)
  ];
}

function createObjectGroups(map: EditableMap): Map<string, THREE.Group> {
  const groups = new Map<string, THREE.Group>();
  for (const object of map.objects) {
    if (map.layout.edgeMask.kind !== 'none'
      && !isPointInsidePlayableArea(map.layout, map.box.size, object.transform.position[0], object.transform.position[2])) continue;
    const group = new THREE.Group();
    group.name = object.name;
    group.userData.mapObjectId = object.id;
    applyObjectTransform(group, object);
    groups.set(object.id, group);
  }
  return groups;
}

async function populateObjectVisuals(
  map: EditableMap,
  assets: Map<string, MapAsset>,
  groups: Map<string, THREE.Group>,
  handledObjectIds: Set<string>,
  displayAsset: ReturnType<typeof propRenderer>
): Promise<void> {
  const templates = new Map<string, { group: THREE.Group; used: boolean }>();
  const kitBoards = new Map<string, unknown>();
  for (const {foundation,assetId} of map.objects) {
    if (foundation?.kit && foundation.kitFinish && foundation.support==='deck' && assetId) {
      const panel=assets.get(assetId);
      if (panel && assetKit(panel)===foundation.kit) kitBoards.set(foundation.kit,panel.modelJson);
    }
  }
  const surfaces = new Map<string, THREE.MeshStandardMaterial>();
  for (const object of map.objects) {
    if (!object.visible || handledObjectIds.has(object.id)) continue;
    const group = groups.get(object.id);
    if (!group) continue;
    const asset = object.assetId ? assets.get(object.assetId) : undefined;
    if (asset) group.userData.assetTags = deriveAssetTags(asset);
    const skin = object.foundation && asset?.modelJson ? foundationVisualSkinBox(object.foundation, asset.modelJson) : undefined;
    const visual = skin && asset
      ? await buildFoundationSkin(asset, skin, templates, object.foundation!, kitBoards.get(object.foundation!.kit ?? ''),
          map.interiorArtDirection?.surfaces.floor?.materialId,
          object.foundation?.kitFinish==='surface' && map.lighting.indoorPreset && map.sceneMode==='indoor'
            ? map.interiorArtDirection?.surfaces.floor?.palette?.[0] : undefined)
      : object.foundation
      ? buildFoundationObject(map, object, surfaces)
      : asset?.modelJson
      ? await takeAssetVisual(displayAsset(asset,object.propLook), templates)
      : object.light
      ? null
      : buildFallbackObject(object, surfaces);
    if (!visual) continue;
    visual.traverse((child) => {
      child.userData.mapObjectId = object.id;
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (map.sceneMode === 'indoor') {
          const mesh = child as THREE.Mesh;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const source of materials) {
            const material = source as THREE.MeshStandardMaterial;
            if (!material.color || !('emissive' in material)) continue;
            const luminance = material.color.r * 0.2126 + material.color.g * 0.7152 + material.color.b * 0.0722;
            const minimumReadableEmission = luminance < 0.42 ? 0.12 : 0.035;
            material.emissive.copy(material.color).multiplyScalar(minimumReadableEmission);
            material.emissiveIntensity = Math.max(material.emissiveIntensity, luminance < 0.42 ? 0.45 : 0.35);
            material.needsUpdate = true;
          }
        }
      }
    });
    if (object.foundation?.roomFloor && map.room && activeInteriorSurfaceFinish(map.interiorArtDirection,'floor')) {
      const floor=groups.get('__room__:floor')?.children.find(c=>(c as THREE.Mesh).isMesh) as THREE.Mesh|undefined;
      if (floor?.material instanceof THREE.MeshStandardMaterial && !floor.material.transparent) {
        const finish=galleryFloor(map.room,object,visual,floor.material);
        if (finish) visual.add(finish);
      }
    }
    group.add(visual);
  }
}

async function takeAssetVisual(
  asset: MapAsset,
  templates: Map<string, { group: THREE.Group; used: boolean }>
): Promise<THREE.Group> {
  let entry = templates.get(asset.id);
  if (!entry) {
    entry = { group: await buildModelGroup(asset.modelJson), used: false };
    templates.set(asset.id, entry);
  }
  if (!entry.used) {
    entry.used = true;
    return entry.group;
  }
  return cloneAssetVisual(entry.group);
}

/** A library asset (stairs, deck, platform) stretched over a foundation slot in place of procedural geometry. */
async function buildFoundationSkin(
  asset: MapAsset,
  skin: Aabb,
  templates: Map<string, { group: THREE.Group; used: boolean }>,
  foundation: MapFoundation,
  board?: unknown,
  floorId?: string,
  roomTint?: string
): Promise<THREE.Group> {
  const bounds = calculateModelVisualBounds(asset.modelJson);
  const panels = foundationDeckPanels(foundation, bounds);
  const coordinated = foundation.kit && foundation.kitFinish && assetKit(asset) === foundation.kit;
  const template = await takeAssetVisual(coordinated ? {...asset,id:'kit:'+asset.id} : asset, templates);
  if (coordinated) applyStructurePigments(template, structurePigments(asset.modelJson, foundation.top, board, floorId,
    foundation.kitFinish==='surface' ? foundation.material : undefined, roomTint));
  const group = new THREE.Group();
  group.name = 'foundation-skin';
  for (const panel of panels ?? [{box:skin}]) {
    const fit = fitBoundsToBox(bounds, panel.box);
    const fitted = new THREE.Group();
    fitted.position.set(...fit.offset);
    fitted.scale.set(...fit.scale);
    fitted.add(panels ? template.clone(true) : template);
    if (panel.trim || panel.crop) {
      fitted.updateMatrixWorld(true);
      fitted.traverse(child => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry = trimDeckPanel(mesh.geometry, panel, mesh.matrixWorld);
      });
    }
    group.add(fitted);
  }
  return group;
}

function cloneAssetVisual(template: THREE.Group): THREE.Group {
  const clone = template.clone(true);
  clone.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((material) => material.clone())
      : mesh.material.clone();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      applyAuthoredMaterial(material, mesh.userData.authoredMaterialId);
    }
  });
  return clone;
}

function deriveAssetTags(asset: MapAsset): string[] {
  const source = `${asset.name} ${asset.prompt}`.toLowerCase();
  const tags = new Set<string>([asset.id, ...(asset.tags ?? [])]);
  for (const token of source.split(/[^a-z0-9_-]+/).filter((item) => item.length > 2)) tags.add(token.slice(0, 48));
  const semantic: Array<[RegExp, string[]]> = [
    [/(树|tree|forest)/i, ['tree', 'vegetation']],
    [/(石|岩|rock|stone)/i, ['rock', 'stone']],
    [/(草|花|植被|grass|flower|plant)/i, ['vegetation']],
    [/(建筑|房|屋|building|house)/i, ['building']],
    [/(金属|metal)/i, ['metal']],
    [/(水|湖|河|water|lake|river)/i, ['water']]
  ];
  for (const [pattern, values] of semantic) {
    if (pattern.test(source)) values.forEach((value) => tags.add(value));
  }
  return [...tags].slice(0, 24);
}

function applyRoomShellPalette(roomShell: RoomShellRender, map: EditableMap, palette: ColorPalette | null): void {
  const swatches = new Map<RoomSurface, THREE.CanvasTexture>();
  for (const [surface, group] of roomShell.surfaceGroups) {
    group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      if (!material) return;
      const previous = material.map;
      material.map = roomTexture(map, surface, swatches, undefined, palette ?? undefined);
      if (previous) {
        material.map.repeat.copy(previous.repeat);
        material.map.offset.copy(previous.offset);
        previous.dispose();
      }
      // The texture already contains palette colors; tinting it again changes them.
      material.color.set(palette || activeInteriorSurfaceFinish(map.interiorArtDirection, surface)?.materialId ? '#FFFFFF' : map.box.colors[surface]);
      material.needsUpdate = true;
    });
  }
}

function buildMapLightEditorHelpers(
  map: EditableMap,
  assets: ReadonlyMap<string, MapAsset>,
  objectGroups: ReadonlyMap<string, THREE.Group>
): { group: THREE.Group; pickables: THREE.Object3D[] } {
  const helpers = new THREE.Group();
  helpers.name = 'mapLightEditorHelpers';
  const pickables: THREE.Object3D[] = [];
  const worldPosition = new THREE.Vector3();
  const worldRotation = new THREE.Quaternion();
  for (const object of map.objects) {
    const light = resolvedMapObjectLight(object, object.assetId ? assets.get(object.assetId) : undefined);
    const objectGroup = objectGroups.get(object.id);
    if (!light?.enabled || !objectGroup) continue;
    objectGroup.updateWorldMatrix(true, false);
    objectGroup.getWorldPosition(worldPosition);
    objectGroup.getWorldQuaternion(worldRotation);
    const lightPosition = new THREE.Vector3(...light.offset).applyQuaternion(worldRotation).add(worldPosition);
    const worldDirection = light.target
      ? new THREE.Vector3(...light.target).sub(lightPosition).normalize()
      : new THREE.Vector3(...(light.direction ?? [0, -1, 0])).applyQuaternion(worldRotation).normalize();
    const helperRoot = new THREE.Group();
    helperRoot.name = `mapLightHelper:${object.id}`;
    helperRoot.position.copy(lightPosition);
    helperRoot.userData.editorHelper = true;
    const icon = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 8),
      new THREE.MeshBasicMaterial({ color: light.color, depthTest: false })
    );
    icon.name = 'mapLightPickHandle';
    icon.renderOrder = 45;
    icon.userData.mapObjectId = object.id;
    icon.userData.editorHelper = true;
    helperRoot.add(icon);
    pickables.push(icon);

    const influenceMaterial = new THREE.MeshBasicMaterial({
      color: light.color,
      transparent: true,
      opacity: light.kind === 'spot' ? 0.12 : 0.07,
      wireframe: true,
      depthWrite: false
    });
    if (light.kind === 'point') {
      const influence = new THREE.Mesh(new THREE.SphereGeometry(light.range, 16, 10), influenceMaterial);
      influence.userData.editorHelper = true;
      helperRoot.add(influence);
    } else {
      const angle = THREE.MathUtils.degToRad(light.coneAngleDegrees ?? 40);
      const radius = Math.tan(angle) * light.range;
      const influence = new THREE.Mesh(new THREE.ConeGeometry(radius, light.range, 20, 1, true), influenceMaterial);
      influence.position.copy(worldDirection).multiplyScalar(light.range / 2);
      influence.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), worldDirection);
      influence.userData.editorHelper = true;
      helperRoot.add(influence);
    }
    helpers.add(helperRoot);
  }
  return { group: helpers, pickables };
}

function buildFoundationObject(map: EditableMap, object: MapObject, surfaces: Map<string, THREE.MeshStandardMaterial>): THREE.Group {
  const foundation = object.foundation!;
  const group = new THREE.Group();
  group.name = `foundation:${object.id}`;
  group.userData.assetTags = ['foundation', foundation.material, foundation.shape];
  const geometry = buildFoundationGeometry(map, object);
  if (!geometry) return group;
  const mesh = structureMesh(object, geometry, surfaces)!;
  mesh.name = `foundation-mesh:${object.id}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}

function createPalettePartResolver(
  map: EditableMap,
  assets: Map<string, MapAsset>
): (partId: string) => {
  role: ReturnType<typeof inferPaletteRole>;
  variantKey: string;
  assetId?: string;
  assetTags?: string[];
  technical?: boolean;
} | null {
  const objectContexts = new Map<string, {
    asset: MapAsset;
    assetTags: string[];
    variantKey: string;
    nodeText: Map<string, { text: string; sourceColor?: string }>;
  }>();
  const byAsset = new Map<string, MapObject[]>();
  for (const object of map.objects) {
    if (!object.assetId) continue;
    const siblings = byAsset.get(object.assetId) ?? [];
    siblings.push(object);
    byAsset.set(object.assetId, siblings);
  }
  for (const [assetId, objects] of byAsset) {
    const asset = assets.get(assetId);
    if (!asset) continue;
    const assetTags = deriveAssetTags(asset);
    const nodeText = paletteNodeText(asset.modelJson);
    const variantCount = Math.min(4, Math.max(2, objects.length));
    objects.forEach((object, index) => objectContexts.set(object.id, {
      asset,
      assetTags,
      variantKey: `${asset.id}:v${index % variantCount}`,
      nodeText
    }));
  }
  const objectIds = [...objectContexts.keys()].sort((a, b) => b.length - a.length);
  return (partId) => {
    const objectId = objectIds.find((id) => partId.startsWith(`${id}:`));
    if (!objectId) return null;
    const context = objectContexts.get(objectId)!;
    const nodeId = partId.slice(objectId.length + 1);
    const node = context.nodeText.get(nodeId);
    const text = [
      nodeId,
      node?.text
    ].filter(Boolean).join(' ');
    return {
      role: inferPaletteRole(text),
      variantKey: context.variantKey,
      sourceColor: node?.sourceColor,
      assetId: context.asset.id,
      assetTags: context.assetTags
    };
  };
}

function paletteNodeText(modelJson: unknown): Map<string, { text: string; sourceColor?: string }> {
  if (!modelJson || typeof modelJson !== 'object') return new Map();
  const nodes = (modelJson as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return new Map();
  return new Map(nodes.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const node = entry as { id?: unknown; name?: unknown; label?: unknown; description?: unknown; tags?: unknown; color?: unknown; mesh?: { color?: unknown; material?: { color?: unknown } } };
    if (typeof node.id !== 'string') return [];
    const tags = Array.isArray(node.tags) ? node.tags.map((tag) => {
      if (typeof tag === 'string') return tag;
      if (!tag || typeof tag !== 'object') return '';
      const item = tag as { tag?: unknown; value?: unknown };
      return `${String(item.tag ?? '')} ${String(item.value ?? '')}`;
    }).join(' ') : '';
    const semantic = [node.id, node.name, node.label, node.description, tags].filter(Boolean).join(' ');
    const roleTag = Array.isArray(node.tags) ? node.tags.find((tag) => tag?.tag === 'palette') : null;
    return [[node.id, {
      text: normalizePaletteRole(typeof roleTag?.value === 'string' ? roleTag.value : null) ?? semantic,
      sourceColor: paletteSourceHex(node.mesh?.material?.color)
        ?? paletteSourceHex(node.mesh?.color)
        ?? paletteSourceHex(node.color)
    }] as [string, { text: string; sourceColor?: string }]];
  }));
}

function paletteSourceHex(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `#${Math.max(0, Math.min(0xffffff, Math.round(value))).toString(16).padStart(6, '0')}`.toUpperCase();
  }
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())
    ? value.trim().toUpperCase()
    : undefined;
}

function applyObjectTransform(group: THREE.Group, object: MapObject): void {
  const { position, rotation, scale, size } = object.transform;
  group.position.set(position[0], position[1], position[2]);
  group.rotation.set(rotation[0], rotation[1], rotation[2]);
  group.scale.set(scale[0] * size[0], scale[1] * size[1], scale[2] * size[2]);
}

function buildFallbackObject(object: MapObject, surfaces: Map<string, THREE.MeshStandardMaterial>): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const mesh = structureMesh(object, geometry, surfaces) ?? new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0x7f8a85, roughness: 0.78, flatShading: true })
  );
  mesh.position.y = 0.5;
  group.add(mesh);
  return group;
}

function buildPlayerSpawnGroup(map: EditableMap): THREE.Group {
  const spawn = getSpawnPoints(map)[0];
  const { height, radius } = getMapPlayerMetrics(map);
  const group = new THREE.Group();
  group.name = '场景参考点';
  group.userData.skipShaderApply = true;
  group.userData.skipNormalDepthPrePass = true;
  group.userData.isEditorObject = true;
  group.position.set(spawn[0], spawn[1], spawn[2]);
  group.rotation.y = getPlayerSpawnYaw(map);
  group.userData.mapObjectId = PLAYER_SPAWN_OBJECT_ID;

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, Math.max(0.01, height - radius * 2), 8, 16),
    new THREE.MeshStandardMaterial({
      color: 0x7bc8ff,
      emissive: 0x1d5f78,
      emissiveIntensity: 0.35,
      roughness: 0.45,
      transparent: true,
      opacity: 0.72
    })
  );
  body.position.y = height / 2;

  const footprint = new THREE.Mesh(
    new THREE.RingGeometry(radius * 1.08, radius * 1.38, 40),
    new THREE.MeshBasicMaterial({
      color: 0xd8ef75,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    })
  );
  footprint.rotation.x = -Math.PI / 2;
  footprint.position.y = 0.025;

  const forward = new THREE.Mesh(
    new THREE.ConeGeometry(radius * 0.28, radius * 0.55, 20),
    new THREE.MeshBasicMaterial({ color: 0xd8ef75, transparent: true, opacity: 0.9 })
  );
  forward.rotation.x = Math.PI / 2;
  forward.position.set(0, height * 0.78, -radius * 1.25);

  group.add(body, footprint, forward);
  group.traverse((child) => {
    child.userData.mapObjectId = PLAYER_SPAWN_OBJECT_ID;
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return group;
}

function buildSunGroup(map: EditableMap): THREE.Group {
  const position = getSunPosition(map);
  const group = new THREE.Group();
  group.name = '太阳';
  group.userData.skipShaderApply = true;
  group.userData.skipNormalDepthPrePass = true;
  group.userData.isEditorObject = true;
  group.position.set(position[0], position[1], position[2]);
  group.userData.mapObjectId = SUN_OBJECT_ID;

  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.65, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xffd66b })
  );
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(1.05, 24, 16),
    new THREE.MeshBasicMaterial({
      color: 0xfff0b8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    })
  );
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(1.25, 1.38, 40),
    new THREE.MeshBasicMaterial({
      color: 0xffe28a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.62,
      depthWrite: false
    })
  );
  halo.rotation.x = Math.PI / 2;

  group.add(glow, sphere, halo);
  group.traverse((child) => {
    child.userData.mapObjectId = SUN_OBJECT_ID;
  });
  return group;
}

function buildRoadGuideHelpers(map: EditableMap): { group: THREE.Group; pickables: THREE.Object3D[] } {
  const group = new THREE.Group();
  group.name = 'road-guide-helpers';
  const pickables: THREE.Object3D[] = [];
  for (const guide of map.guides.filter((item) => item.tags.includes('route') || item.tags.includes('street'))) {
    const path = mapGuidePolyline(guide).map(([x, z]) => new THREE.Vector3(
      x, sampleTerrainHeight(map, x, z) + 0.08, z
    ));
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(path),
      new THREE.LineBasicMaterial({ color: 0xd9f47a, transparent: true, opacity: 0.72, depthTest: false })
    );
    line.name = `road-guide:${guide.id}`;
    line.renderOrder = 42;
    line.userData.editorHelper = true;
    group.add(line);
    guide.points.forEach(([x, z], index) => {
      const node = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.14, Math.min(0.32, guide.width * 0.08)), 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xf5ffb8, depthTest: false })
      );
      node.position.set(x, sampleTerrainHeight(map, x, z) + 0.12, z);
      node.renderOrder = 43;
      node.userData.editorHelper = true;
      node.userData.mapGuideId = guide.id;
      node.userData.mapGuidePointIndex = index;
      group.add(node);
      pickables.push(node);
    });
  }
  return { group, pickables };
}

interface TerrainTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
}

const TERRAIN_TEXTURE_SIZE = 1536;
const SURFACE_TEXTURE_SIZE = 768;
type TerrainTextureChannel = 'roughness' | 'bump';
type TerrainRecipeDetailChannel = 'color' | TerrainTextureChannel;
type TerrainDetailSurface = 'grass' | 'soil' | 'sand' | 'rocky' | 'paving' | 'snow';

function resolveTerrainTextureSize(value: number | undefined): number {
  return value === undefined
    ? TERRAIN_TEXTURE_SIZE
    : THREE.MathUtils.clamp(Math.round(value), 32, TERRAIN_TEXTURE_SIZE);
}

function createTerrainTextureSet(
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  palette?: ColorPalette,
  textureSize = TERRAIN_TEXTURE_SIZE,
  surfaceWeight?: TerrainSurfaceWeightSampler
): TerrainTextureSet {
  const bumpMap = createTerrainPropertyTexture(map, style, 'bump', textureSize, surfaceWeight);
  return {
    map: createSurfaceTexture(map, 'terrain', undefined, style, palette, textureSize, surfaceWeight),
    roughnessMap: createTerrainPropertyTexture(map, style, 'roughness', textureSize, surfaceWeight),
    bumpMap,
    normalMap: createTerrainNormalTexture(bumpMap, style)
  };
}

function replaceTerrainTextures(
  material: THREE.MeshStandardMaterial,
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  palette?: ColorPalette,
  textureSize = TERRAIN_TEXTURE_SIZE,
  surfaceWeight?: TerrainSurfaceWeightSampler
): void {
  const previous = [material.map, material.roughnessMap, material.bumpMap, material.normalMap];
  const textures = createTerrainTextureSet(map, style, palette, textureSize, surfaceWeight);
  material.map = textures.map;
  material.roughnessMap = textures.roughnessMap;
  material.bumpMap = textures.bumpMap;
  material.normalMap = textures.normalMap;
  material.normalMapType = THREE.TangentSpaceNormalMap;
  material.normalScale.copy(terrainNormalScale(style));
  material.roughness = 1;
  material.bumpScale = terrainBumpScale(style);
  material.needsUpdate = true;
  previous.forEach((texture) => texture?.dispose());
}

function terrainBumpScale(style: RuntimeTerrainMaterialStyle): number {
  return 0.065 + style.detailStrength * 0.095;
}

function terrainNormalScale(style: RuntimeTerrainMaterialStyle): THREE.Vector2 {
  const strength = 1.1 + style.detailStrength * 1.4;
  return new THREE.Vector2(strength, strength);
}

export function terrainNormalPixelsFromHeight(
  heightPixels: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(width * height * 4);
  const sample = (x: number, y: number): number => {
    const safeX = Math.max(0, Math.min(width - 1, x));
    const safeY = Math.max(0, Math.min(height - 1, y));
    return heightPixels[(safeY * width + safeX) * 4] / 255;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (sample(x - 1, y) - sample(x + 1, y)) * strength;
      const dy = (sample(x, y - 1) - sample(x, y + 1)) * strength;
      const inverseLength = 1 / Math.hypot(dx, dy, 1);
      const offset = (y * width + x) * 4;
      output[offset] = Math.round((dx * inverseLength * 0.5 + 0.5) * 255);
      output[offset + 1] = Math.round((dy * inverseLength * 0.5 + 0.5) * 255);
      output[offset + 2] = Math.round((inverseLength * 0.5 + 0.5) * 255);
      output[offset + 3] = 255;
    }
  }
  return output;
}

function createTerrainNormalTexture(
  bumpMap: THREE.CanvasTexture,
  style: RuntimeTerrainMaterialStyle
): THREE.CanvasTexture {
  const source = bumpMap.image as HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const sourceContext = source.getContext('2d', { willReadFrequently: true });
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = 'rgb(128, 128, 255)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const sourceImage = sourceContext?.getImageData(0, 0, canvas.width, canvas.height);
    const normalImage = context.createImageData?.(canvas.width, canvas.height);
    if (sourceImage?.data && normalImage?.data) {
      normalImage.data.set(terrainNormalPixelsFromHeight(
        sourceImage.data,
        canvas.width,
        canvas.height,
        4 + style.detailStrength * 4
      ));
      context.putImageData(normalImage, 0, 0);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function createTerrainPropertyTexture(
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  channel: TerrainTextureChannel,
  textureSize = TERRAIN_TEXTURE_SIZE,
  surfaceWeight?: TerrainSurfaceWeightSampler
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = textureSize;
  canvas.height = textureSize;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = channel === 'roughness' ? '#eeeeee' : '#808080';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawTerrainMaterialZones(ctx, map, style, channel, canvas.width, canvas.height);
    drawProceduralTerrainPropertyDetail(ctx, map, style, channel, canvas.width, canvas.height, surfaceWeight);
    drawTerrainRecipeDetails(ctx, map, canvas.width, canvas.height, channel, style);
    if (map.visualSemantics.zones.some(z=>z.coating || isSiteMaterial(z.materialId) || roomFinish(z.materialId)?.surface==='floor'))
      drawAuthoredTerrainFinishes(ctx,map,canvas.width,channel);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function roomTexture(
  map: EditableMap,
  surface: RoomSurface,
  swatches: Map<RoomSurface, THREE.CanvasTexture>,
  segment?: RoomShellSegment,
  palette?: ColorPalette
): THREE.CanvasTexture {
  const cached = swatches.get(surface);
  const texture = cached ? cached.clone() :
    createSurfaceTexture(map, surface, segment, DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE, palette);
  if (!cached && roomFinish(activeInteriorSurfaceFinish(map.interiorArtDirection, surface)?.materialId)) {
    swatches.set(surface, texture);
  }
  if (segment && segment.surface !== 'floor' && segment.surface !== 'ceiling' && map.room) {
    const span = segment.surface === 'north' || segment.surface === 'south'
      ? map.room.size[0]
      : map.room.size[2];
    texture.repeat.set((segment.uMax - segment.uMin) / span, (segment.yMax - segment.yMin) / map.room.size[1]);
    texture.offset.set(segment.uMin / span + 0.5, segment.yMin / map.room.size[1]);
  }
  return texture;
}

function createSurfaceTexture(
  map: EditableMap,
  surface: MapSurface,
  segment?: RoomShellSegment,
  terrainStyle: RuntimeTerrainMaterialStyle = DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE,
  palette?: ColorPalette,
  terrainTextureSize = TERRAIN_TEXTURE_SIZE,
  surfaceWeight?: TerrainSurfaceWeightSampler
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const finish = surface !== 'terrain' ? activeInteriorSurfaceFinish(map.interiorArtDirection, surface as RoomSurface) : undefined;
  const swatch = roomFinish(finish?.materialId);
  const [u,v] = swatch ? surfaceDimensions(map, surface as RoomSurface) : [1,1];
  const textureSize = surface === 'terrain' ? terrainTextureSize : SURFACE_TEXTURE_SIZE;
  canvas.width = swatch ? Math.min(3072, Math.max(512, Math.ceil(54*u))) : textureSize;
  canvas.height = swatch ? Math.min(3072, Math.max(512, Math.ceil(54*v))) : textureSize;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Vertex colors own the terrain palette; a neutral base keeps paint strokes
    // and the editor grid from multiplying the surface darker.
    ctx.fillStyle = surface === 'terrain' ? '#ffffff' : map.box.colors[surface as keyof typeof map.box.colors];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (surface === 'terrain') {
      drawSemanticTerrainSurface(ctx, map, canvas.width, canvas.height, terrainStyle);
      drawProceduralTerrainDetail(ctx, map, terrainStyle, canvas.width, canvas.height, surfaceWeight);
      drawTerrainRecipeDetails(ctx, map, canvas.width, canvas.height, 'color', terrainStyle);
      drawAuthoredTerrainFinishes(ctx, map, textureSize);
      paintGuideBands(ctx,map,textureSize);
    }
    if (swatch && finish) {
      drawRoomPattern(ctx,swatch,finish,[u,v]);
      ctx.save();
      ctx.scale(1,canvas.height/canvas.width);
      drawIndoorEdgeShade(ctx,map,surface as RoomSurface,canvas.width);
      ctx.restore();
    } else {
      if (finish) drawSurfaceFinish(ctx, finish, surfaceDimensions(map, surface as RoomSurface), canvas.width, canvas.height);
      if (finish?.materialId) {
        const [w, h] = surfaceDimensions(map, surface as RoomSurface);
        const pattern = authoredPattern(ctx, finish.materialId, [textureSize / w, textureSize / h]);
        if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, textureSize, textureSize); }
      }
      if (segment && finish?.recipe !== 'glass.panel') drawIndoorEdgeShade(ctx,map,segment.surface,textureSize);
      if (surface !== 'terrain' || !surfaceWeight) drawSubtleGrid(ctx, canvas.width, canvas.height);
    }
    for (const stroke of map.paintStrokes) {
      if (stroke.surface !== surface && !(surface === 'terrain' && stroke.surface === 'floor')) continue;
      drawStroke(ctx, stroke, canvas.width, canvas.height);
    }
    if (palette) quantizeCanvasToPalette(ctx, canvas.width, canvas.height, palette);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  if (surface === 'terrain' || swatch) texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function quantizeCanvasToPalette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ColorPalette
): void {
  const image = ctx.getImageData(0, 0, width, height);
  const match = createPaletteColorMatcher(palette.colors.map((entry) => entry.hex));
  const cache = new Map<number, readonly [number, number, number]>();
  for (let index = 0; index < image.data.length; index += 4) {
    if (image.data[index + 3] === 0) continue;
    const red = image.data[index];
    const green = image.data[index + 1];
    const blue = image.data[index + 2];
    const key = red << 16 | green << 8 | blue;
    let nearest = cache.get(key);
    if (!nearest) {
      const hex = match(`#${key.toString(16).padStart(6, '0')}`);
      const value = Number.parseInt(hex.slice(1), 16);
      nearest = [value >> 16 & 255, value >> 8 & 255, value & 255];
      cache.set(key, nearest);
    }
    image.data[index] = nearest[0];
    image.data[index + 1] = nearest[1];
    image.data[index + 2] = nearest[2];
  }
  ctx.putImageData(image, 0, 0);
}

function surfaceDimensions(map: EditableMap, surface: RoomSurface): [number, number] {
  const room = map.room;
  if (!room) return [map.box.size[0], map.box.size[2]];
  if (surface === 'floor' || surface === 'ceiling') return [room.size[0], room.size[2]];
  return [surface === 'north' || surface === 'south' ? room.size[0] : room.size[2], room.size[1]];
}

function drawSurfaceFinish(
  ctx: CanvasRenderingContext2D,
  finish: SurfaceFinishRecipe,
  dimensions: [number, number],
  width: number,
  height: number
): void {
  const [primary, secondary, accent = secondary] = finish.palette;
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, width, height);
  const unitX = Math.max(8, width * finish.scale / Math.max(0.1, dimensions[0]));
  const unitY = Math.max(8, height * finish.scale / Math.max(0.1, dimensions[1]));
  const joint = Math.max(1, Math.min(unitX, unitY) * finish.jointWidth / Math.max(0.04, finish.scale));
  const random = seededRandom(finish.seed);

  if (finish.recipe === 'paint.solid' || finish.recipe === 'plaster.soft') {
    const marks = finish.recipe === 'plaster.soft' ? 900 : 320;
    for (let index = 0; index < marks; index += 1) {
      ctx.globalAlpha = finish.variation * (0.08 + random() * 0.16);
      ctx.fillStyle = random() > 0.5 ? secondary : accent;
      const size = 0.5 + random() * (finish.recipe === 'plaster.soft' ? 2.2 : 1.1);
      ctx.fillRect(random() * width, random() * height, size, size);
    }
  } else if (finish.recipe === 'wallpaper.stripe') {
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = secondary;
    for (let x = 0; x < width; x += unitX) ctx.fillRect(x, 0, Math.max(2, unitX * 0.28), height);
  } else if (finish.recipe === 'wallpaper.geometric') {
    ctx.strokeStyle = secondary;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = Math.max(1, joint);
    for (let y = -unitY; y < height + unitY; y += unitY) {
      for (let x = -unitX; x < width + unitX; x += unitX) {
        ctx.beginPath();
        ctx.moveTo(x, y + unitY / 2);
        ctx.lineTo(x + unitX / 2, y);
        ctx.lineTo(x + unitX, y + unitY / 2);
        ctx.lineTo(x + unitX / 2, y + unitY);
        ctx.closePath();
        ctx.stroke();
      }
    }
  } else if (finish.recipe === 'wood.plank') {
    const rowHeight = Math.max(10, unitY * 0.45);
    for (let row = 0, y = 0; y < height; row += 1, y += rowHeight) {
      const offset = row % 2 ? -unitX * 0.5 : 0;
      for (let x = offset; x < width; x += unitX * 2.6) {
        ctx.globalAlpha = 0.14 + random() * finish.variation;
        ctx.fillStyle = random() > 0.5 ? secondary : accent;
        ctx.fillRect(x + joint, y + joint, unitX * 2.6 - joint * 2, rowHeight - joint * 2);
      }
    }
  } else if (finish.recipe === 'wood.herringbone') {
    ctx.strokeStyle = secondary;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = Math.max(2, joint);
    for (let y = -unitY; y < height + unitY; y += unitY) {
      for (let x = -unitX; x < width + unitX; x += unitX) {
        ctx.beginPath();
        ctx.moveTo(x, y + unitY);
        ctx.lineTo(x + unitX, y);
        ctx.moveTo(x + unitX, y);
        ctx.lineTo(x + unitX * 2, y + unitY);
        ctx.stroke();
      }
    }
  } else if (finish.recipe === 'tile.ceramic' || finish.recipe === 'tile.stone' || finish.recipe === 'ceiling.panel' || finish.recipe === 'glass.panel') {
    ctx.strokeStyle = secondary;
    ctx.lineWidth = Math.max(1, joint);
    ctx.globalAlpha = 0.5;
    for (let x = 0; x <= width; x += unitX) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y <= height; y += unitY) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    if (finish.recipe === 'tile.stone') {
      for (let index = 0; index < 420; index += 1) {
        ctx.globalAlpha = finish.variation * 0.18;
        ctx.fillStyle = accent;
        ctx.fillRect(random() * width, random() * height, 1 + random() * 3, 1 + random() * 3);
      }
    }
  } else if (finish.recipe === 'carpet.loop') {
    for (let y = 0; y < height; y += 3) {
      for (let x = 0; x < width; x += 3) {
        ctx.globalAlpha = 0.08 + random() * finish.variation;
        ctx.fillStyle = random() > 0.5 ? secondary : accent;
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function buildProceduralRugs(map: EditableMap): THREE.Group | null {
  const room = map.room;
  const rugs = activeInteriorRugs(map.interiorArtDirection);
  if (!room || rugs.length === 0) return null;
  const group = new THREE.Group();
  group.name = 'proceduralRugs';
  for (const rug of rugs) {
    const [width,depth]=rugDimensions(rug,room);
    const geometry = rug.shape === 'round'
      ? new THREE.CircleGeometry(Math.min(width, depth) / 2, 40)
      : new THREE.PlaneGeometry(width, depth);
    const material = new THREE.MeshStandardMaterial({
      map: createRugTexture(rug, width, depth), alphaTest:rug.pattern==='patchwork'?.4:0, roughness: 0.96, metalness: 0, side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `proceduralRug:${rug.id}`;
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = THREE.MathUtils.degToRad(rug.rotation);
    mesh.position.set(
      room.position[0] + rug.center[0] * room.size[0] * 0.5,
      room.position[1] + rugOffset(rug.layer),
      room.position[2] + rug.center[1] * room.size[2] * 0.5
    );
    mesh.receiveShadow = true;
    mesh.userData.proceduralRug = true;
    group.add(mesh);
  }
  return group;
}

function createRugTexture(rug: ProceduralRug, width: number, depth: number): THREE.CanvasTexture {
  if (rug.pattern==='ribbon'||rug.pattern==='patchwork'||rug.pattern==='pixels')
    return loomTexture(rug,width,depth,seededRandom(rug.seed));
  if (!rug.materialId && (rug.pattern === 'compass' || rug.pattern === 'blossom' || rug.pattern === 'inlay')) {
    return ornamentedRugTexture(rug, width, depth, seededRandom(rug.seed));
  }
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const [primary, secondary, accent = secondary] = rug.palette;
    ctx.fillStyle = primary;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = secondary;
    ctx.fillStyle = secondary;
    ctx.lineWidth = 10;
    if (rug.pattern === 'border') ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
    if (rug.pattern === 'stripe') {
      for (let x = 0; x < canvas.width; x += 48) ctx.fillRect(x, 0, 20, canvas.height);
    }
    if (rug.pattern === 'geometric') {
      for (let y = 24; y < canvas.height; y += 48) {
        for (let x = 24; x < canvas.width; x += 48) {
          ctx.beginPath(); ctx.moveTo(x, y - 14); ctx.lineTo(x + 14, y); ctx.lineTo(x, y + 14); ctx.lineTo(x - 14, y); ctx.closePath(); ctx.fill();
        }
      }
    }
    if (rug.pattern === 'woven') {
      const random = seededRandom(rug.seed);
      for (let y = 0; y < canvas.height; y += 4) {
        ctx.globalAlpha = 0.12 + random() * 0.18;
        ctx.fillStyle = random() > 0.5 ? secondary : accent;
        ctx.fillRect(0, y, canvas.width, 2);
      }
      ctx.globalAlpha = 1;
    }
    const pattern = authoredPattern(ctx, rug.materialId, [canvas.width / width, canvas.height / depth]);
    if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function seededRandom(seed: number): () => number {
  let state = Math.trunc(seed) >>> 0;
  return () => {
    state = Math.imul(state ^ state >>> 15, 1 | state);
    state ^= state + Math.imul(state ^ state >>> 7, 61 | state);
    return ((state ^ state >>> 14) >>> 0) / 4294967296;
  };
}

function addMaskBorderSides(vertices: number[], uvs: number[], indices: number[], map: EditableMap): void {
  const base = map.terrain.heights.reduce((lowest, height) => Math.min(lowest, height), 0);
  const polygons = map.layout.edgeMask.kind === 'composite'
    ? map.layout.edgeMask.polygons ?? [map.layout.edgeMask.points]
    : [map.layout.edgeMask.points];
  for (const points of polygons) {
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      if (map.layout.edgeMask.kind === 'composite' && !isCompositeOuterEdge(map, a, b)) continue;
      addSideToBase(
        vertices,
        uvs,
        indices,
        map,
        base,
        [a[0], sampleTerrainHeight(map, a[0], a[1]), a[1]],
        [b[0], sampleTerrainHeight(map, b[0], b[1]), b[1]]
      );
    }
  }
}

function isCompositeOuterEdge(
  map: EditableMap,
  a: [number, number],
  b: [number, number]
): boolean {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return false;
  const epsilon = Math.max(
    map.box.size[0] / Math.max(1, map.terrain.resolutionX - 1),
    map.box.size[2] / Math.max(1, map.terrain.resolutionZ - 1)
  ) * 0.2;
  const middleX = (a[0] + b[0]) / 2;
  const middleZ = (a[1] + b[1]) / 2;
  const normalX = -dz / length * epsilon;
  const normalZ = dx / length * epsilon;
  const firstSide = isPointInsidePlayableArea(map.layout, map.box.size, middleX + normalX, middleZ + normalZ);
  const secondSide = isPointInsidePlayableArea(map.layout, map.box.size, middleX - normalX, middleZ - normalZ);
  return firstSide !== secondSide;
}

const SEMANTIC_SURFACE_COLORS = {
  grass: '#dceab7',
  forest: '#b5cda0',
  water: '#a8c8bd',
  lowland: '#bdcfb8',
  dry: '#dfc692',
  sand: '#e6c77d',
  soil: '#9d7955',
  paving: '#b8b2a6',
  settlement: '#d7c5a6',
  rocky: '#c3c0b2',
  snow: '#edf3f7'
} as const;

const TERRAIN_RECIPE_CHANNEL_COLORS = {
  'compacted-earth': { roughness: '#d8d8d8', bump: '#858585' },
  'garden-stone': { roughness: '#d2d2d2', bump: '#888888' },
  asphalt: { roughness: '#9a9a9a', bump: '#7b7b7b' },
  concrete: { roughness: '#d0d0d0', bump: '#8d8d8d' },
  'brick-paver': { roughness: '#d0d0d0', bump: '#909090' },
  cobblestone: { roughness: '#dedede', bump: '#9c9c9c' },
  gravel: { roughness: '#e5e5e5', bump: '#a4a4a4' },
  mud: { roughness: '#a8a8a8', bump: '#8d8d8d' }
} as const satisfies Record<Exclude<TerrainSurfaceRecipe, 'default'>, { roughness: string; bump: string }>;

const TERRAIN_ROUGHNESS_COLORS: Record<TerrainDetailSurface, string> = {
  grass: '#f0f0f0',
  soil: '#dddddd',
  sand: '#f5f5f5',
  rocky: '#cecece',
  paving: '#bdbdbd',
  snow: '#f5f5f5'
};

const TERRAIN_BUMP_COLORS: Record<TerrainDetailSurface, string> = {
  grass: '#858585',
  soil: '#8d8d8d',
  sand: '#878787',
  rocky: '#969696',
  paving: '#838383',
  snow: '#808080'
};

function streamedSoilOverlayOwnsPaint(zone: SceneVisualZone): boolean {
  return Boolean((zone as RuntimeRoadZone).clipRoadToTerrain && zone.material === 'compacted-earth');
}

const authoredTerrainCoverage = new WeakMap<HTMLCanvasElement, ImageData>();

/** Paint the coping outside the union so joined bowls do not acquire a
 * false dividing wall. The base texture and player paint remain editable. */
function drawBowlMarkings(ctx: CanvasRenderingContext2D, map: EditableMap, size: number) {
  const bowls = map.visualSemantics.zones.filter(z => z.marking === 'skate-bowl' && z.intensity > 0);
  if (!bowls.length) return;
  const ppm = size / Math.max(map.box.size[0], map.box.size[2]);
  let left = size, top = size, right = 0, bottom = 0;
  ctx.save();
  ctx.beginPath();
  // Overlapping bowls form one skate surface. Clip a single painted stripe to the union.
  for (const { region } of bowls) {
    if (region?.kind !== 'polygon') continue;
    region.points.forEach((point, i) => {
      const [x, y] = surfaceCanvasPoint(map, point, size, size);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.12 * ppm;
  ctx.strokeStyle = '#234e63';
  ctx.stroke();
  ctx.lineWidth = .72 * ppm;
  ctx.strokeStyle = '#ff844a';
  ctx.stroke();
  ctx.fillStyle = '#497c95';
  ctx.fill();
  ctx.clip();
  const dx = right - left, dy = bottom - top;
  if(bowls.length===1 && dx>0 && dy>0){
    // The floor stays darker than the upper lip. Following the long axis
    // leaves a visual cue even when looking parallel to the sun.
    ctx.save();
    ctx.translate(left+dx/2,top+dy/2);
    ctx.scale(dx/2,dy/2);
    const wash=ctx.createRadialGradient(0,0,.2,0,0,1);
    wash.addColorStop(0,'#25536b');
    wash.addColorStop(.46,'#30677f');
    wash.addColorStop(.88,'#73a1af');
    wash.addColorStop(.94,'#88acb2');
    wash.addColorStop(.95,'#274f65');
    wash.addColorStop(1,'#274f65');
    ctx.fillStyle=wash;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  // Confine the emblem to the bottom. A marking across both banks
  // flattens the silhouette from the rim.
  ctx.translate(left+dx/2,top+dy/2);
  if(dy>dx)ctx.rotate(Math.PI/2);
  const unit=Math.min(dx,dy);
  ctx.beginPath();
  ctx.moveTo(-unit*.155,unit*.075);
  ctx.lineTo(unit*.028,-unit*.047);
  ctx.lineTo(-unit*.028,unit*.047);
  ctx.lineTo(unit*.155,-unit*.075);
  ctx.lineJoin='bevel';
  ctx.lineWidth=.042*unit;
  ctx.strokeStyle='#ffe6b1';
  ctx.stroke();
  ctx.lineWidth=.027*unit;
  ctx.strokeStyle='#ef5a36';
  ctx.stroke();
  ctx.restore();
}

// A piste has a dedicated pressure texture on the snow layer. It must not
// erase authored tiles or stamp its hard outline into the ground beneath.
function snowLayerOwnsPaint(zone: EditableMap['visualSemantics']['zones'][number]): boolean {
  return zone.marking === 'ski-cruise' || zone.marking === 'ski-sport';
}

function drawAuthoredTerrainFinishes(ctx: CanvasRenderingContext2D, map: EditableMap, size: number, channel?:TerrainTextureChannel): void {
  const zones = map.visualSemantics.zones.filter(z => !snowLayerOwnsPaint(z));
  const first = zones.findIndex(z => z.coating || (channel ? isSiteMaterial(z.materialId) || roomFinish(z.materialId)?.surface==='floor' : z.materialId || z.marking));
  if (first < 0) return;
  const layer = document.createElement('canvas'), mask = document.createElement('canvas');
  for (const canvas of [layer, mask]) canvas.width = canvas.height = size;
  const composite = layer.getContext('2d'), brush = mask.getContext('2d');
  if (!composite || !brush) return;
  const patterns=new Map<string,CanvasPattern|string>();
  let roadEnd=-1;
  for (let j=first;j<zones.length;j++) {
    const zone=zones[j];
    if (!zone.materialId && !zone.tags.some(t => ['soil','grass','rocky','paving','sand','snow'].includes(t))) continue;
    // Paint over the same pavement without replacing its relief or joints.
    if (zone.marking === 'chalk') {
      if (!channel) {
        composite.globalCompositeOperation = 'source-over';
        drawSemanticZoneShape(composite, map, zone, '#fff4cf', zone.intensity * .86, size, size);
      }
      continue;
    }
    brush.clearRect(0, 0, size, size);
    const px:[number,number]=[size / map.box.size[0],size / map.box.size[2]];
    if(isSiteMaterial(zone.materialId) && zone.region?.kind==='path' && zone.edge==='round') {
      const begin=j;
      while(zones[j+1]?.materialId===zone.materialId && zones[j+1].region?.kind==='path' &&
        zones[j+1].edge==='round' && zones[j+1].intensity===1 && zone.intensity===1) j++;
      const paint=(ctx:CanvasRenderingContext2D,n:number)=>{
        for(let i=begin;i<=j;i++) drawSemanticZoneShape(ctx,map,zones[i],'#ffffff',zones[i].intensity,n,n);
      };
      if(zone.intensity===1 && j>begin) streetMask(brush,Math.min(...px),paint);
      else paint(brush,size);
    } else drawSemanticZoneShape(brush, map, zone, '#ffffff', zone.intensity, size, size);
    const pavedStreet=zone.material==='brick-paver' && zone.id.startsWith('code:') &&
      (zone.materialId==='room-floor-onyx' || zone.materialId==='room-floor-kiln');
    if (zone.region?.kind==='path' && zone.edge==='round' && (zone.materialId==='mandala-farm-earth' || pavedStreet)) {
      // One warm shoulder under the walk, with the identical stroke on both
      // material channels. No bright unpainted strip at the tile/earth seam.
      composite.globalCompositeOperation='source-over';
      const border=channel==='bump' ? '#777777' : channel ? '#d8d8d8' : pavedStreet ? '#6b5948' : '#a46d3e';
      // Draw contiguous shoulders before any fill to avoid a circular seam
      // where a branch meets the through road.
      if (j>roadEnd) {
        for (let i=j;i<zones.length;i++) {
          const road=zones[i];
          if(road.region?.kind!=='path' || road.edge!=='round' || road.materialId!==zone.materialId)break;
          drawSemanticPath(composite,map,{...road.region,width:road.region.width+.32},border,.5,size,size,true);
          roadEnd=i;
        }
      }
    }
    const swatch=roomFinish(zone.materialId);
    const key=zone.coating ? zone.material+zone.coating : zone.materialId??'';
    let pattern=patterns.get(key);
    if(!pattern && isSiteMaterial(zone.materialId)) {
      pattern=sitePattern(brush,zone.materialId,px,channel);
      if(pattern) patterns.set(key,pattern);
    }
    if (!pattern && zone.coating) {
      pattern=channel==='roughness' ? '#dbdbdb' : channel==='bump' ? '#808080' : zone.coating;
      if (channel!=='roughness' && zone.edge!=='round') {
        // A seamless matte coat. The same fine aggregate drives bump and
        // albedo, independently of the outline and underlying slab boundaries.
        const cell=document.createElement('canvas');
        cell.width=cell.height=256;
        const c=cell.getContext('2d');
        if (c) {
          c.fillStyle=pattern;
          c.fillRect(0,0,256,256);
          const grain=seededRandom(197);
          const pixels=c.getImageData(0,0,256,256);
          for (let i=0;i<pixels.data.length;i+=4) {
            const delta=(grain()+grain()-1)*(channel ? 95 : 13);
            for(let j=0;j<3;j++) pixels.data[i+j]+=delta;
          }
          c.putImageData(pixels,0,0);
          const repeat=brush.createPattern(cell,'repeat');
          repeat?.setTransform(new DOMMatrix().scale(px[0]*6/256,px[1]*6/256));
          pattern=repeat??pattern;
        }
      }
      patterns.set(key,pattern);
    }
    if (channel && zone.edge==='round' && zone.materialId==='mandala-farm-earth')
      pattern=channel==='bump' ? '#858585' : '#d8d8d8';
    if (!pattern && swatch?.surface==='floor') {
      if (channel==='roughness') {
        const v=Math.round(swatch.roughness*255);
        pattern='rgb('+v+','+v+','+v+')';
      } else {
        const tile=roomPatternCell(swatch,{...finishRecipe(swatch),seed:0,rotation:0},channel==='bump');
        if (tile) {
          pattern=brush.createPattern(tile.cell,'repeat')??undefined;
          pattern?.setTransform(new DOMMatrix().scale(px[0]*tile.width/tile.cell.width,px[1]*tile.height/tile.cell.height));
        }
      }
      if (pattern) patterns.set(swatch.id,pattern);
    } else if (!channel && !pattern) pattern=authoredPattern(brush,zone.materialId,px)??undefined;
    if (pattern) {
      brush.globalCompositeOperation = 'source-in';
      brush.fillStyle = pattern;
      brush.fillRect(0, 0, size, size);
      brush.globalCompositeOperation = 'source-over';
    }
    composite.globalCompositeOperation = pattern ? 'source-over' : 'destination-out';
    composite.drawImage(mask, 0, 0);
  }
  // The last paving mask may leave the canvas in erase mode.
  composite.globalCompositeOperation = 'source-over';
  if (channel) {
    ctx.save();
    if (channel==='bump') ctx.globalAlpha=.22;
    ctx.drawImage(layer,0,0);
    ctx.restore();
    return;
  }
  drawBowlMarkings(composite, map, size);
  ctx.drawImage(layer, 0, 0);
  // A catalog tile has its own albedo. Neutralize the native terrain tint under the same painted mask.
  // Match the 512-sample tint lookup. A half-resolution, point-sampled
  // alpha mask used to brighten bare ground along every diagonal edge.
  mask.width = mask.height = Math.min(512, size);
  brush.drawImage(layer, 0, 0, mask.width, mask.height);
  authoredTerrainCoverage.set(ctx.canvas, brush.getImageData(0, 0, mask.width, mask.height));
}

function drawSemanticTerrainSurface(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  width: number,
  height: number,
  style: RuntimeTerrainMaterialStyle
): void {
  for (const zone of map.visualSemantics.zones) {
    // Streamed soil has one color owner; multiplying its overlay color into
    // the biome-colored terrain would leave a dark duplicate below the trail.
    if (streamedSoilOverlayOwnsPaint(zone)) continue;
    const tag = [...zone.tags].reverse().find((item): item is keyof typeof SEMANTIC_SURFACE_COLORS => (
      item in SEMANTIC_SURFACE_COLORS
    ));
    if (!tag || tag === 'snow') continue;
    const recipeColor = zone.material && zone.material !== 'default'
      ? roadRecipeColor(zone.material, style)
      : undefined;
    const opacity = recipeColor
      ? Math.min(0.88, 0.62 + zone.intensity * 0.22)
      : Math.min(0.24, 0.08 + zone.intensity * 0.12);
    drawSemanticZoneShape(ctx, map, zone, recipeColor ?? SEMANTIC_SURFACE_COLORS[tag], opacity, width, height);
  }
  for (const water of map.waterBodies) {
    // Streamed ocean ownership is a render-runtime detail, not an authored shoreline.
    if (water.id !== 'world-ocean') drawWetShore(ctx, map, water, width, height);
  }
}

function drawTerrainMaterialZones(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  channel: TerrainTextureChannel,
  width: number,
  height: number
): void {
  for (const zone of map.visualSemantics.zones) {
    if (streamedSoilOverlayOwnsPaint(zone) || snowLayerOwnsPaint(zone)) continue;
    const tag = [...zone.tags].reverse().find((item): item is TerrainDetailSurface => (
      ['grass', 'soil', 'sand', 'rocky', 'paving', 'snow'].includes(item)
    ));
    if (!tag) continue;
    const colors = channel === 'roughness' ? TERRAIN_ROUGHNESS_COLORS : TERRAIN_BUMP_COLORS;
    const recipe = zone.material && zone.material !== 'default'
      ? TERRAIN_RECIPE_CHANNEL_COLORS[zone.material]
      : undefined;
    const recipeColor = recipe?.[channel === 'roughness' ? 'roughness' : 'bump'];
    const color = recipeColor ?? (tag === 'soil' && channel === 'roughness' && style.soilRecipe === 'moist'
      ? '#aaaaaa'
      : colors[tag]);
    drawSemanticZoneShape(
      ctx,
      map,
      zone,
      color,
      Math.min(0.92, 0.56 + zone.intensity * 0.34),
      width,
      height
    );
  }
}

function drawTerrainRecipeDetails(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  width: number,
  height: number,
  channel: TerrainRecipeDetailChannel,
  style: RuntimeTerrainMaterialStyle
): void {
  const detailScale = style.roadTextureScale ?? 1;
  ctx.save();
  ctx.globalAlpha *= roadDetailStrength(style);
  for (const zone of map.visualSemantics.zones) {
    if (streamedSoilOverlayOwnsPaint(zone) || zone.marking === 'chalk') continue;
    if (!zone.material || zone.material === 'default' || zone.region?.kind !== 'path') continue;
    const region = zone.region;
    const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
    const random = seededRandom(map.seed ^ stringSeed(zone.id));
    if (zone.material === 'compacted-earth') {
      ctx.save();
      const pathZone = zone as SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> };
      const samples = pathSamplesWithDistance(region.points, Math.max(0.28, region.width * 0.14));
      const connected = roadConnectedEnds(map, pathZone);
      const junctions = mudRoadJunctionDistances(map, pathZone);
      drawMudDetailStrip(ctx, map, samples, region.width, 0, 0.7, connected, junctions, width, height, channel, false, random, 'compacted-earth');
      forEachPathSample(region.points, Math.max(1.4, region.width * 0.9), (sample) => {
        if (random() < 0.34) return;
        const across = (random() - 0.5) * region.width * 0.55;
        const point = surfaceCanvasPoint(map, [sample.x - sample.tangentZ * across, sample.z + sample.tangentX * across], width, height);
        const mark = pixelsPerMetre * (0.12 + random() * 0.28);
        ctx.fillStyle = terrainRecipeDetailInk(channel, 'rgba(69, 45, 27, 0.16)', '#989898', '#6f6f6f');
        ctx.fillRect(point[0], point[1], mark * (1.2 + random()), Math.max(1, mark * 0.22));
      });
      ctx.restore();
      continue;
    }
    if (zone.material === 'garden-stone') {
      forEachPathSample(region.points, Math.max(0.75, region.width * 0.62) * detailScale, (sample) => {
        const center = surfaceCanvasPoint(map, [sample.x, sample.z], width, height);
        const halfWidth = region.width * pixelsPerMetre * (0.32 + random() * 0.08);
        const halfLength = Math.max(3, region.width * pixelsPerMetre * (0.2 + random() * 0.08)) * detailScale;
        const tangent = [sample.tangentX, -sample.tangentZ] as const;
        const normal = [-tangent[1], tangent[0]] as const;
        const corners = [
          [center[0] - tangent[0] * halfLength - normal[0] * halfWidth, center[1] - tangent[1] * halfLength - normal[1] * halfWidth],
          [center[0] + tangent[0] * halfLength - normal[0] * halfWidth, center[1] + tangent[1] * halfLength - normal[1] * halfWidth],
          [center[0] + tangent[0] * halfLength + normal[0] * halfWidth, center[1] + tangent[1] * halfLength + normal[1] * halfWidth],
          [center[0] - tangent[0] * halfLength + normal[0] * halfWidth, center[1] - tangent[1] * halfLength + normal[1] * halfWidth]
        ];
        ctx.beginPath();
        ctx.moveTo(corners[0][0], corners[0][1]);
        corners.slice(1).forEach((point) => ctx.lineTo(point[0], point[1]));
        ctx.closePath();
        ctx.fillStyle = random() > 0.5
          ? terrainRecipeDetailInk(channel, 'rgba(224, 218, 199, 0.58)', '#dedede', '#c4c4c4')
          : terrainRecipeDetailInk(channel, 'rgba(103, 101, 95, 0.34)', '#b3b3b3', '#9a9a9a');
        ctx.fill();
        ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(62, 61, 58, 0.48)', '#969696', '#555555');
        ctx.lineWidth = Math.max(1, pixelsPerMetre * 0.065);
        ctx.stroke();
      });
      continue;
    }
    if (zone.material === 'concrete') {
      drawCutStoneSidewalkDetails(ctx, map, region, width, height, channel, random, detailScale);
      continue;
    }
    if (zone.material === 'brick-paver') {
      // Brick color is supplied by the larger terrain-conforming overlay. Keep
      // the legacy pass transparent in the color channel so its roughness and
      // bump channels remain available without reintroducing tiny color bricks.
      drawBrickPaverDetails(ctx, map, region, width, height, channel, random, channel === 'color' ? 0 : 1, detailScale);
      continue;
    }
    if (zone.material === 'cobblestone' || zone.material === 'gravel') {
      if (map.sceneMode === 'outdoor' && !map.world && isStonePaving(zone)) continue;
      const cobbled = zone.material === 'cobblestone';
      const spacing = (cobbled ? Math.max(0.32, region.width * 0.14) : Math.max(0.2, region.width * 0.09)) * detailScale;
      forEachPathSample(region.points, spacing, (sample) => {
        const lanes = Math.max(2, Math.floor(region.width / ((cobbled ? 0.42 : 0.28) * detailScale)));
        for (let lane = 0; lane < lanes; lane += 1) {
          const across = ((lane + random()) / lanes - 0.5) * region.width * 0.88;
          const point = surfaceCanvasPoint(map, [
            sample.x - sample.tangentZ * across,
            sample.z + sample.tangentX * across
          ], width, height);
          const radius = pixelsPerMetre * (cobbled ? 0.14 + random() * 0.07 : 0.035 + random() * 0.06) * detailScale;
          ctx.beginPath();
          ctx.ellipse(point[0], point[1], radius * 1.2, radius, random() * Math.PI, 0, Math.PI * 2);
          ctx.fillStyle = cobbled
            ? terrainRecipeDetailInk(channel, 'rgba(48, 52, 53, 0.4)', '#d7d7d7', '#c9c9c9')
            : terrainRecipeDetailInk(channel, 'rgba(55, 43, 32, 0.38)', '#dddddd', '#bababa');
          ctx.fill();
          if (cobbled) {
            ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(31, 33, 34, 0.28)', '#a7a7a7', '#5a5a5a');
            ctx.lineWidth = Math.max(0.55, pixelsPerMetre * 0.035);
            ctx.stroke();
          }
        }
      });
      continue;
    }
    if (zone.material === 'mud') {
      ctx.save();
      const samples = pathSamplesWithDistance(region.points, Math.max(0.28, region.width * 0.14));
      const connected = roadConnectedEnds(map, zone as SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> });
      const junctions = mudRoadJunctionDistances(map, zone as SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> });
      drawMudDetailStrip(ctx, map, samples, region.width, 0, 0.42, connected, junctions, width, height, channel, false, random, 'mud');
      drawMudDetailStrip(ctx, map, samples, region.width, -0.24, 0.09, connected, junctions, width, height, channel, true, random, 'mud');
      drawMudDetailStrip(ctx, map, samples, region.width, 0.24, 0.09, connected, junctions, width, height, channel, true, random, 'mud');
      forEachPathSample(region.points, Math.max(1.1, region.width * 0.8), (sample) => {
        if (random() < 0.52) return;
        const across = (random() - 0.5) * region.width * 0.76;
        const point = surfaceCanvasPoint(map, [sample.x - sample.tangentZ * across, sample.z + sample.tangentX * across], width, height);
        const rx = pixelsPerMetre * (0.06 + random() * 0.12);
        ctx.beginPath();
        ctx.ellipse(point[0], point[1], rx * 1.8, rx * 0.65, Math.atan2(-sample.tangentZ, sample.tangentX), 0, Math.PI * 2);
        ctx.fillStyle = terrainRecipeDetailInk(channel, 'rgba(145, 104, 64, 0.2)', '#bcbcbc', '#989898');
        ctx.fill();
      });
      ctx.restore();
      continue;
    }
    ctx.save();
    drawCanvasPath(ctx, map, region.points, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (zone.material === 'asphalt') {
      ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(104, 108, 108, 0.16)', '#ababab', '#898989');
      ctx.lineWidth = Math.max(1, region.width * pixelsPerMetre * 0.82);
      ctx.stroke();
      drawCanvasPath(ctx, map, region.points, width, height);
      ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(31, 34, 35, 0.12)', '#919191', '#737373');
      ctx.lineWidth = Math.max(1, region.width * pixelsPerMetre * 0.72);
      ctx.stroke();
      drawAsphaltRoadDetails(ctx, map, region, width, height, channel, random, detailScale);
    } else {
      ctx.setLineDash([Math.max(2, pixelsPerMetre * 0.35), Math.max(3, pixelsPerMetre * 0.7)]);
      ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(71, 46, 27, 0.36)', '#b0b0b0', '#656565');
      ctx.lineWidth = Math.max(1, region.width * pixelsPerMetre * 0.28);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

type RoadPathSample = {
  x: number;
  z: number;
  tangentX: number;
  tangentZ: number;
  distance: number;
  total: number;
};

type RoadOverlaySample = RoadPathSample & { widthScale: number };

function drawMudDetailStrip(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  samples: readonly RoadPathSample[],
  roadWidth: number,
  offset: number,
  widthRatio: number,
  connected: readonly [boolean, boolean],
  junctions: readonly number[],
  width: number,
  height: number,
  channel: TerrainRecipeDetailChannel,
  broken: boolean,
  random: () => number,
  recipe: 'mud' | 'compacted-earth'
): void {
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const fadeLength = Math.max(0.85, roadWidth * 1.2);
  const opacity = ctx.globalAlpha;
  ctx.lineCap = 'butt';
  for (let index = 1; index < samples.length; index += 1) {
    if (broken && random() < 0.08) continue;
    const previous = samples[index - 1];
    const current = samples[index];
    const distance = (previous.distance + current.distance) * 0.5;
    let visibility = Math.min(
      connected[0] ? 1 : smoothRoadFade(distance / fadeLength),
      connected[1] ? 1 : smoothRoadFade((current.total - distance) / fadeLength)
    );
    for (const junction of junctions) {
      visibility = Math.min(visibility, smoothRoadFade(Math.abs(distance - junction) / Math.max(0.55, roadWidth * 0.55)));
    }
    if (visibility < 0.03) continue;
    const start = surfaceCanvasPoint(map, [
      previous.x - previous.tangentZ * roadWidth * offset,
      previous.z + previous.tangentX * roadWidth * offset
    ], width, height);
    const end = surfaceCanvasPoint(map, [
      current.x - current.tangentZ * roadWidth * offset,
      current.z + current.tangentX * roadWidth * offset
    ], width, height);
    ctx.beginPath();
    ctx.moveTo(start[0], start[1]);
    ctx.lineTo(end[0], end[1]);
    ctx.globalAlpha = opacity * visibility * (broken ? 0.82 : 0.58);
    ctx.strokeStyle = recipe === 'compacted-earth'
      ? terrainRecipeDetailInk(channel, 'rgba(107, 75, 47, 0.2)', '#a9a9a9', '#777777')
      : broken
        ? terrainRecipeDetailInk(channel, 'rgba(42, 25, 16, 0.5)', '#858585', '#484848')
        : terrainRecipeDetailInk(channel, 'rgba(66, 42, 25, 0.3)', '#989898', '#676767');
    ctx.lineWidth = Math.max(1, roadWidth * pixelsPerMetre * widthRatio);
    ctx.stroke();
  }
  ctx.globalAlpha = opacity;
}

function mudRoadJunctionDistances(
  map: EditableMap,
  zone: SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> }
): number[] {
  const distances: number[] = [];
  for (const other of map.visualSemantics.zones) {
    if (other === zone || !other.material || other.region?.kind !== 'path') continue;
    const threshold = Math.max(zone.region.width, other.region.width) * 0.58;
    for (const endpoint of [other.region.points[0], other.region.points[other.region.points.length - 1]]) {
      const closest = closestPointOnPolyline(endpoint[0], endpoint[1], zone.region.points);
      if (closest.distance <= threshold) distances.push(closest.distanceAlong);
    }
    for (let ownIndex = 1; ownIndex < zone.region.points.length; ownIndex += 1) {
      for (let otherIndex = 1; otherIndex < other.region.points.length; otherIndex += 1) {
        const intersection = segmentIntersectionRatio(
          zone.region.points[ownIndex - 1], zone.region.points[ownIndex],
          other.region.points[otherIndex - 1], other.region.points[otherIndex]
        );
        if (intersection === undefined) continue;
        const before = zone.region.points.slice(1, ownIndex).reduce((sum, point, index) => (
          sum + Math.hypot(point[0] - zone.region.points[index][0], point[1] - zone.region.points[index][1])
        ), 0);
        distances.push(before + Math.hypot(
          zone.region.points[ownIndex][0] - zone.region.points[ownIndex - 1][0],
          zone.region.points[ownIndex][1] - zone.region.points[ownIndex - 1][1]
        ) * intersection);
      }
    }
  }
  return distances.filter((distance, index) => distances.findIndex((candidate) => Math.abs(candidate - distance) < 0.2) === index);
}

function closestPointOnPolyline(
  x: number,
  z: number,
  points: readonly [number, number][]
): { distance: number; distanceAlong: number } {
  let nearest = Infinity;
  let nearestAlong = 0;
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const [ax, az] = points[index - 1];
    const [bx, bz] = points[index];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    const t = length > 1e-8 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (length * length))) : 0;
    const distance = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (distance < nearest) { nearest = distance; nearestAlong = traversed + length * t; }
    traversed += length;
  }
  return { distance: nearest, distanceAlong: nearestAlong };
}

function segmentIntersectionRatio(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number]
): number | undefined {
  const abX = b[0] - a[0];
  const abZ = b[1] - a[1];
  const cdX = d[0] - c[0];
  const cdZ = d[1] - c[1];
  const denominator = abX * cdZ - abZ * cdX;
  if (Math.abs(denominator) < 1e-8) return undefined;
  const acX = c[0] - a[0];
  const acZ = c[1] - a[1];
  const ownRatio = (acX * cdZ - acZ * cdX) / denominator;
  const otherRatio = (acX * abZ - acZ * abX) / denominator;
  return ownRatio >= 0 && ownRatio <= 1 && otherRatio >= 0 && otherRatio <= 1 ? ownRatio : undefined;
}

function drawBrickPaverDetails(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  region: { points: readonly [number, number][]; width: number },
  width: number,
  height: number,
  channel: TerrainRecipeDetailChannel,
  random: () => number,
  opacityScale = 1,
  detailScale = 1
): void {
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const brickLength = 0.9 * detailScale;
  const lanes = Math.max(2, Math.round(region.width / (0.42 * detailScale)));
  const rowWidth = region.width / lanes;

  forEachPathSample(region.points, brickLength, (sample) => {
    const center = surfaceCanvasPoint(map, [sample.x, sample.z], width, height);
    const angle = Math.atan2(-sample.tangentZ, sample.tangentX);
    for (let lane = 0; lane < lanes; lane += 1) {
      const across = (lane + 0.5) / lanes - 0.5;
      const stagger = lane % 2 === 0 ? 0 : brickLength * 0.5;
      const brickWidth = brickLength * pixelsPerMetre * (0.82 + random() * 0.05);
      const brickHeight = Math.min(rowWidth * 0.7, brickLength * 0.4) * pixelsPerMetre;
      ctx.save();
      ctx.globalAlpha *= (channel === 'color' ? 0.94 : 0.9) * opacityScale;
      ctx.translate(
        center[0] + sample.tangentX * stagger * pixelsPerMetre
          - sample.tangentZ * across * region.width * pixelsPerMetre,
        center[1] - sample.tangentZ * stagger * pixelsPerMetre
          - sample.tangentX * across * region.width * pixelsPerMetre
      );
      ctx.rotate(angle);
      ctx.fillStyle = random() > 0.5
        ? terrainRecipeDetailInk(channel, '#aa472f', '#cccccc', '#969696')
        : terrainRecipeDetailInk(channel, '#c96948', '#d5d5d5', '#999999');
      ctx.fillRect(-brickWidth / 2 + 1, -brickHeight / 2 + 1, brickWidth - 2, brickHeight - 2);
      ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(119, 51, 35, 0.72)', '#b0b0b0', '#858585');
      ctx.lineWidth = Math.max(0.45, pixelsPerMetre * 0.018);
      ctx.strokeRect(-brickWidth / 2, -brickHeight / 2, brickWidth, brickHeight);
      ctx.restore();
    }
  });
}

function drawCutStoneSidewalkDetails(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  region: { points: readonly [number, number][]; width: number },
  width: number,
  height: number,
  channel: TerrainRecipeDetailChannel,
  random: () => number,
  detailScale = 1
): void {
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const lanes = Math.max(2, Math.round(region.width / (0.65 * detailScale)));
  const slabLength = pixelsPerMetre * 0.9 * detailScale;
  const slabWidth = region.width * pixelsPerMetre / lanes;
  forEachPathSample(region.points, 0.9 * detailScale, (sample) => {
    const center = surfaceCanvasPoint(map, [sample.x, sample.z], width, height);
    const angle = Math.atan2(-sample.tangentZ, sample.tangentX);
    for (let lane = 0; lane < lanes; lane += 1) {
      const across = (lane + 0.5) / lanes - 0.5;
      ctx.save();
      ctx.translate(
        center[0] - sample.tangentZ * across * region.width * pixelsPerMetre,
        center[1] - sample.tangentX * across * region.width * pixelsPerMetre
      );
      ctx.rotate(angle);
      ctx.fillStyle = random() > 0.5
        ? terrainRecipeDetailInk(channel, 'rgba(203, 200, 188, 0.24)', '#d7d7d7', '#a6a6a6')
        : terrainRecipeDetailInk(channel, 'rgba(119, 118, 112, 0.12)', '#c1c1c1', '#969696');
      ctx.fillRect(-slabLength * 0.47, -slabWidth * 0.46, slabLength * 0.94, slabWidth * 0.92);
      ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(77, 76, 72, 0.42)', '#999999', '#555555');
      ctx.lineWidth = Math.max(0.8, pixelsPerMetre * 0.045);
      ctx.strokeRect(-slabLength * 0.47, -slabWidth * 0.46, slabLength * 0.94, slabWidth * 0.92);
      if (random() > 0.74) {
        ctx.beginPath();
        ctx.moveTo(-slabLength * 0.28, slabWidth * (random() - 0.5) * 0.35);
        ctx.lineTo(slabLength * 0.24, slabWidth * (random() - 0.5) * 0.35);
        ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(91, 89, 84, 0.16)', '#b0b0b0', '#7f7f7f');
        ctx.lineWidth = Math.max(0.5, pixelsPerMetre * 0.025);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

function drawAsphaltRoadDetails(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  region: { points: readonly [number, number][]; width: number },
  width: number,
  height: number,
  channel: TerrainRecipeDetailChannel,
  random: () => number,
  detailScale = 1
): void {
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const lanes = Math.max(4, Math.floor(region.width / (0.55 * detailScale)));
  forEachPathSample(region.points, 0.38 * detailScale, (sample) => {
    for (let lane = 0; lane < lanes; lane += 1) {
      const across = ((lane + random()) / lanes - 0.5) * region.width * 0.82;
      const point = surfaceCanvasPoint(map, [
        sample.x - sample.tangentZ * across,
        sample.z + sample.tangentX * across
      ], width, height);
      const grain = Math.max(0.45, pixelsPerMetre * (0.018 + random() * 0.035) * detailScale);
      ctx.fillStyle = random() > 0.48
        ? terrainRecipeDetailInk(channel, 'rgba(205, 208, 206, 0.1)', '#b3b3b3', '#999999')
        : terrainRecipeDetailInk(channel, 'rgba(20, 22, 23, 0.12)', '#858585', '#696969');
      ctx.fillRect(point[0], point[1], grain, Math.max(0.4, grain * (0.45 + random() * 0.4)));
    }
  });

  forEachPathSample(region.points, Math.max(10, region.width * 1.55), (sample) => {
    const center = surfaceCanvasPoint(map, [sample.x, sample.z], width, height);
    const length = region.width * pixelsPerMetre * (0.08 + random() * 0.16);
    const across = (random() - 0.5) * region.width * pixelsPerMetre * 0.45;
    const nx = -sample.tangentZ;
    const ny = -sample.tangentX;
    ctx.beginPath();
    ctx.moveTo(center[0] + nx * across, center[1] + ny * across);
    ctx.lineTo(
      center[0] + nx * (across + length * 0.45) + sample.tangentX * length * 0.18,
      center[1] + ny * (across + length * 0.45) - sample.tangentZ * length * 0.18
    );
    ctx.lineTo(center[0] + nx * (across + length), center[1] + ny * (across + length));
    ctx.strokeStyle = terrainRecipeDetailInk(channel, 'rgba(15, 17, 18, 0.18)', '#858585', '#555555');
    ctx.lineWidth = Math.max(0.55, pixelsPerMetre * 0.03);
    ctx.stroke();
  });

  if (channel === 'color' && region.width >= 5) {
    drawCanvasPath(ctx, map, region.points, width, height);
    ctx.setLineDash([pixelsPerMetre * 1.6, pixelsPerMetre * 1.1]);
    ctx.strokeStyle = 'rgba(235, 222, 174, 0.68)';
    ctx.lineWidth = Math.max(1.6, pixelsPerMetre * 0.09);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function terrainRecipeDetailInk(
  channel: TerrainRecipeDetailChannel,
  color: string,
  roughness: string,
  bump: string
): string {
  return channel === 'color' ? color : channel === 'roughness' ? roughness : bump;
}

function drawCanvasPath(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  points: readonly [number, number][],
  width: number,
  height: number
): void {
  const canvasPoints = points.map((point) => surfaceCanvasPoint(map, point, width, height));
  ctx.beginPath();
  ctx.moveTo(canvasPoints[0][0], canvasPoints[0][1]);
  canvasPoints.slice(1).forEach((point) => ctx.lineTo(point[0], point[1]));
}

function forEachPathSample(
  points: readonly [number, number][],
  spacing: number,
  visit: (sample: { x: number; z: number; tangentX: number; tangentZ: number }) => void
): void {
  let carried = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end[0] - start[0];
    const dz = end[1] - start[1];
    const length = Math.hypot(dx, dz);
    if (length < 0.0001) continue;
    for (let distance = Math.max(0, spacing - carried); distance < length; distance += spacing) {
      visit({
        x: start[0] + dx * distance / length,
        z: start[1] + dz * distance / length,
        tangentX: dx / length,
        tangentZ: dz / length
      });
    }
    carried = (carried + length) % spacing;
  }
}

function pathSamplesWithDistance(points: readonly [number, number][], spacing: number): RoadPathSample[] {
  const total = points.slice(1).reduce((sum, point, index) => (
    sum + Math.hypot(point[0] - points[index][0], point[1] - points[index][1])
  ), 0);
  if (points.length < 2 || total < 0.0001) return [];
  const samples: RoadPathSample[] = [];
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end[0] - start[0];
    const dz = end[1] - start[1];
    const length = Math.hypot(dx, dz);
    if (length < 0.0001) continue;
    const tangentX = dx / length;
    const tangentZ = dz / length;
    const first = index === 1 ? 0 : Math.max(spacing, Math.ceil(traversed / spacing) * spacing - traversed);
    for (let local = first; local < length; local += spacing) {
      samples.push({
        x: start[0] + tangentX * local,
        z: start[1] + tangentZ * local,
        tangentX,
        tangentZ,
        distance: traversed + local,
        total
      });
    }
    traversed += length;
  }
  const last = points[points.length - 1];
  const beforeLast = points[points.length - 2];
  const dx = last[0] - beforeLast[0];
  const dz = last[1] - beforeLast[1];
  const length = Math.max(0.0001, Math.hypot(dx, dz));
  samples.push({ x: last[0], z: last[1], tangentX: dx / length, tangentZ: dz / length, distance: total, total });
  return samples;
}

function roadOverlaySamples(points: readonly [number, number][], spacing: number): RoadOverlaySample[] {
  const sampled = pathSamplesWithDistance(points, spacing).map((sample) => ({ ...sample, widthScale: 1 }));
  if (sampled.length < 2 || points.length < 3) return sampled;
  const total = sampled[0].total;
  const candidates: Array<RoadOverlaySample & { corner?: true }> = [...sampled];
  let distance = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    const next = points[index + 1];
    const incomingLength = Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    distance += incomingLength;
    const outgoingLength = Math.hypot(next[0] - point[0], next[1] - point[1]);
    if (incomingLength < 0.0001 || outgoingLength < 0.0001) continue;
    const incomingX = (point[0] - previous[0]) / incomingLength;
    const incomingZ = (point[1] - previous[1]) / incomingLength;
    const outgoingX = (next[0] - point[0]) / outgoingLength;
    const outgoingZ = (next[1] - point[1]) / outgoingLength;
    const tangentLength = Math.hypot(incomingX + outgoingX, incomingZ + outgoingZ);
    const tangentX = tangentLength > 0.001 ? (incomingX + outgoingX) / tangentLength : outgoingX;
    const tangentZ = tangentLength > 0.001 ? (incomingZ + outgoingZ) / tangentLength : outgoingZ;
    const miterProjection = Math.abs(tangentX * incomingX + tangentZ * incomingZ);
    candidates.push({
      x: point[0], z: point[1], tangentX, tangentZ, distance, total,
      widthScale: Math.min(1.8, 1 / Math.max(0.56, miterProjection)),
      corner: true
    });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const merged: Array<RoadOverlaySample & { corner?: true }> = [];
  for (const sample of candidates) {
    const previous = merged[merged.length - 1];
    if (previous && Math.abs(previous.distance - sample.distance) < 0.0001) {
      if (sample.corner) merged[merged.length - 1] = sample;
    } else {
      merged.push(sample);
    }
  }
  return merged.map(({ corner: _corner, ...sample }) => sample);
}

function stringSeed(value: string): number {
  let seed = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    seed = Math.imul(seed ^ value.charCodeAt(index), 0x01000193);
  }
  return seed >>> 0;
}

function drawSemanticZoneShape(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  zone: SceneVisualZone,
  color: string,
  opacity: number,
  width: number,
  height: number
): void {
  if (zone.region?.kind === 'path') {
    if (zone.edge!=='round' && (zone.material === 'mud' || zone.material === 'compacted-earth')) {
      drawTaperedMudPath(
        ctx,
        map,
        zone as SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> },
        color,
        opacity,
        width,
        height
      );
      return;
    }
    drawSemanticPath(ctx, map, zone.region, color, opacity, width, height, zone.edge==='round');
    return;
  }
  if (zone.region?.kind === 'polygon') {
    drawSemanticPolygon(ctx, map, zone.region, color, opacity, width, height, !!zone.coating, zone.edge==='round' && !zone.coating);
    return;
  }
  const circle = zone.region?.kind === 'circle'
    ? { center: [zone.region.x, zone.region.z] as [number, number], radius: zone.region.radius }
    : { center: zone.center, radius: zone.radius };
  const center = surfaceCanvasPoint(map, circle.center, width, height);
  const radiusX = circle.radius / map.box.size[0] * width;
  const radiusY = circle.radius / map.box.size[2] * height;
  ctx.save();
  ctx.translate(center[0], center[1]);
  ctx.scale(Math.max(0.001, radiusX), Math.max(0.001, radiusY));
  const gradient = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
  gradient.addColorStop(0, withOpacity(color, opacity));
  gradient.addColorStop(0.72, withOpacity(color, opacity * 0.78));
  gradient.addColorStop(1, withOpacity(color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTaperedMudPath(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  zone: SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> },
  color: string,
  opacity: number,
  width: number,
  height: number
): void {
  const region = zone.region;
  const samples = pathSamplesWithDistance(region.points, Math.max(0.22, region.width * 0.12));
  if (samples.length < 2) return;
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const connected = roadConnectedEnds(map, zone);
  const fadeLength = Math.max(0.8, region.width * 1.25);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    const distanceFromStart = (previous.distance + current.distance) * 0.5;
    const distanceFromEnd = current.total - distanceFromStart;
    const startFade = connected[0] ? 1 : smoothRoadFade(distanceFromStart / fadeLength);
    const endFade = connected[1] ? 1 : smoothRoadFade(distanceFromEnd / fadeLength);
    const fade = Math.min(startFade, endFade);
    if (fade <= 0.01) continue;
    const start = surfaceCanvasPoint(map, [previous.x, previous.z], width, height);
    const end = surfaceCanvasPoint(map, [current.x, current.z], width, height);
    const taper = 0.34 + fade * 0.66;
    ctx.beginPath();
    ctx.moveTo(start[0], start[1]);
    ctx.lineTo(end[0], end[1]);
    ctx.strokeStyle = withOpacity(color, opacity * 0.26 * fade);
    ctx.lineWidth = Math.max(1, region.width * pixelsPerMetre * taper);
    ctx.stroke();
    ctx.strokeStyle = withOpacity(color, opacity * fade);
    ctx.lineWidth *= 0.72;
    ctx.stroke();
  }
  ctx.restore();
}

function smoothRoadFade(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function roadConnectedEnds(
  map: EditableMap,
  zone: SceneVisualZone & { region: Extract<VisualZoneRegion, { kind: 'path' }> }
): [boolean, boolean] {
  const runtime = zone as RuntimeRoadZone;
  const endpoints = [zone.region.points[0], zone.region.points[zone.region.points.length - 1]];
  const detected = endpoints.map((endpoint) => map.visualSemantics.zones.some((other) => (
    other !== zone
    && Boolean(other.material)
    && other.region?.kind === 'path'
    && distanceToPolyline(endpoint[0], endpoint[1], other.region.points) <= Math.max(zone.region.width, other.region.width) * 0.56
  ))) as [boolean, boolean];
  return [runtime.roadContinuesBefore ?? detected[0], runtime.roadContinuesAfter ?? detected[1]];
}

function drawProceduralTerrainDetail(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  width: number,
  height: number,
  surfaceWeight?: TerrainSurfaceWeightSampler
): void {
  if (style.detailStrength <= 0) return;
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const metresPerPixel = 1 / Math.max(0.0001, pixelsPerMetre);
  const footprintFade = 1 - smoothRoadFade((metresPerPixel - 0.35) / 1.2);
  if (footprintFade <= 0.001) return;
  const random = seededRandom(map.seed ^ 0x74a91d3);
  const palettes = {
    grass: ['#4e7046', '#7f9a5e'],
    soil: style.soilRecipe === 'moist' ? ['#493b30', '#725841'] : ['#806246', '#b08a62'],
    sand: style.sandRecipe === 'beach' ? ['#c9ae72', '#f0d79b'] : ['#b79858', '#dec174'],
    rocky: ['#777873', '#b1ada3'],
    paving: ['#777b79', '#b8b6af'],
    snow: ['#dbe6ee', '#ffffff']
  } as const;
  const count = Math.round((700 + style.detailStrength * 1600) * footprintFade);
  ctx.save();
  ctx.lineCap = 'round';
  for (let index = 0; index < count; index += 1) {
    const x = (random() - 0.5) * map.box.size[0];
    const z = (random() - 0.5) * map.box.size[2];
    const { surface: selected, weight: selectedWeight } = terrainDetailSurfaceAt(map, x, z, surfaceWeight);
    if (roadMaterialAt(map, x, z)) continue;
    if (selected === 'grass' && selectedWeight <= 0.001) continue;
    const point = surfaceCanvasPoint(map, [x, z], width, height);
    const palette = palettes[selected];
    ctx.strokeStyle = palette[random() > 0.5 ? 0 : 1];
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = style.detailStrength * footprintFade * (0.1 + Math.max(0.25, selectedWeight) * 0.24);
    if (selected === 'soil' || selected === 'rocky') {
      const radius = terrainDetailPixelSpan(
        selected === 'rocky' ? 0.05 + random() * 0.12 : 0.03 + random() * 0.08,
        pixelsPerMetre
      );
      ctx.fillRect(point[0], point[1], radius, radius * (0.5 + random()));
    } else {
      const length = terrainDetailPixelSpan(selected === 'sand'
        ? 0.12 + random() * 0.28
        : selected === 'paving' ? 0.08 + random() * 0.18 : 0.04 + random() * 0.12, pixelsPerMetre);
      const angle = selected === 'sand'
        ? (style.sandRecipe === 'beach' ? 0.12 : -0.42)
        : random() * Math.PI;
      ctx.lineWidth = Math.max(0.45, pixelsPerMetre * (selected === 'paving' ? 0.05 : 0.03));
      ctx.beginPath();
      ctx.moveTo(point[0] - Math.cos(angle) * length * 0.5, point[1] - Math.sin(angle) * length * 0.5);
      ctx.lineTo(point[0] + Math.cos(angle) * length * 0.5, point[1] + Math.sin(angle) * length * 0.5);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawProceduralTerrainPropertyDetail(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  style: RuntimeTerrainMaterialStyle,
  channel: TerrainTextureChannel,
  width: number,
  height: number,
  surfaceWeight?: TerrainSurfaceWeightSampler
): void {
  if (style.detailStrength <= 0) return;
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  const metresPerPixel = 1 / Math.max(0.0001, pixelsPerMetre);
  const footprintFade = 1 - smoothRoadFade((metresPerPixel - 0.35) / 1.2);
  if (footprintFade <= 0.001) return;
  const random = seededRandom(map.seed ^ (channel === 'roughness' ? 0x34b72a1 : 0x58d194f));
  const roughness = {
    grass: ['#d8d8d8', '#ffffff'],
    soil: style.soilRecipe === 'moist' ? ['#858585', '#c2c2c2'] : ['#b8b8b8', '#f4f4f4'],
    sand: ['#dddddd', '#ffffff'],
    rocky: ['#a0a0a0', '#e8e8e8'],
    paving: ['#929292', '#dddddd'],
    snow: ['#eeeeee', '#ffffff']
  } as const;
  const bump = {
    grass: ['#6c6c6c', '#a2a2a2'],
    soil: ['#606060', '#b0b0b0'],
    sand: ['#6a6a6a', '#a8a8a8'],
    rocky: ['#464646', '#c4c4c4'],
    paving: ['#505050', '#aaaaaa'],
    snow: ['#7c7c7c', '#848484']
  } as const;
  const palettes = channel === 'roughness' ? roughness : bump;
  const count = Math.round((900 + style.detailStrength * 2100) * footprintFade);
  ctx.save();
  ctx.lineCap = 'round';
  for (let index = 0; index < count; index += 1) {
    const x = (random() - 0.5) * map.box.size[0];
    const z = (random() - 0.5) * map.box.size[2];
    const { surface, weight } = terrainDetailSurfaceAt(map, x, z, surfaceWeight);
    if (roadMaterialAt(map, x, z)) continue;
    if (surface === 'grass' && weight <= 0.001) continue;
    const point = surfaceCanvasPoint(map, [x, z], width, height);
    const palette = palettes[surface];
    ctx.strokeStyle = palette[random() > 0.5 ? 0 : 1];
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = style.detailStrength * footprintFade * (0.24 + Math.max(0.2, weight) * 0.4);
    if (surface === 'soil' || surface === 'rocky') {
      const radius = terrainDetailPixelSpan(
        surface === 'rocky' ? 0.06 + random() * 0.16 : 0.035 + random() * 0.1,
        pixelsPerMetre
      );
      ctx.fillRect(point[0], point[1], radius, radius * (0.45 + random() * 0.8));
      continue;
    }
    const length = terrainDetailPixelSpan(surface === 'sand'
      ? 0.12 + random() * 0.3
      : surface === 'paving' ? 0.09 + random() * 0.2 : 0.04 + random() * 0.12, pixelsPerMetre);
    const angle = surface === 'sand'
      ? (style.sandRecipe === 'beach' ? 0.12 : -0.42)
      : random() * Math.PI;
    ctx.lineWidth = Math.max(0.45, pixelsPerMetre * (surface === 'paving' ? 0.055 : 0.032));
    ctx.beginPath();
    ctx.moveTo(point[0] - Math.cos(angle) * length * 0.5, point[1] - Math.sin(angle) * length * 0.5);
    ctx.lineTo(point[0] + Math.cos(angle) * length * 0.5, point[1] + Math.sin(angle) * length * 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

export function terrainDetailPixelSpan(worldMetres: number, pixelsPerMetre: number): number {
  return Math.max(0.75, worldMetres * pixelsPerMetre);
}

function terrainDetailSurfaceAt(
  map: EditableMap,
  x: number,
  z: number,
  surfaceWeight?: TerrainSurfaceWeightSampler
): { surface: TerrainDetailSurface; weight: number } {
  const tags: readonly TerrainDetailSurface[] = ['grass', 'soil', 'sand', 'rocky', 'paving', 'snow'];
  let surface: TerrainDetailSurface = 'grass';
  let weight = combinedGrassDensity(map, x, z) * grassSurfaceCoverage(map, x, z);
  for (const tag of tags) {
    const candidate = surfaceWeight
      ? surfaceWeight(x, z, [tag])
      : terrainSemanticSurfaceWeight(map, x, z, [tag]);
    if (candidate > weight || (tag === 'snow' && candidate > 0 && candidate === weight && surface !== 'soil' && surface !== 'paving')) {
      surface = tag;
      weight = candidate;
    }
  }
  return { surface, weight };
}

function roadMaterialAt(map: EditableMap, x: number, z: number): TerrainSurfaceRecipe | undefined {
  let nearest = Infinity;
  let material: TerrainSurfaceRecipe | undefined;
  for (const zone of map.visualSemantics.zones) {
    if (zone.region?.kind !== 'path' || !zone.material) continue;
    const distance = distanceToPolyline(x, z, zone.region.points);
    if (distance <= zone.region.width * 0.5 && distance < nearest) {
      nearest = distance;
      material = zone.material;
    }
  }
  return material;
}

function distanceToPolyline(x: number, z: number, points: readonly [number, number][]): number {
  let nearest = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    const [ax, az] = points[index - 1];
    const [bx, bz] = points[index];
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared > 1e-8
      ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared))
      : 0;
    nearest = Math.min(nearest, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return nearest;
}

function drawSemanticPath(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  region: Extract<VisualZoneRegion, { kind: 'path' }>,
  color: string,
  opacity: number,
  width: number,
  height: number,
  continuous = false
): void {
  const points = region.points.map((point) => surfaceCanvasPoint(map, point, width, height));
  if (points.length < 2) return;
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  // Keep endpoints and straight runs registered to their editable axes.
  // Ease only the turn, with a bounded radius even on very short legs.
  for (let i=1;i<points.length;i++) {
    const [x,z]=points[i];
    if (!continuous || !ctx.quadraticCurveTo || !points[i+1]) {
      ctx.lineTo(x,z);
      continue;
    }
    const lead=([u,v]:number[])=>{
      const t=Math.min(.46,region.width*pixelsPerMetre*.9/Math.max(.01,Math.hypot(u-x,v-z)));
      return [x+(u-x)*t,z+(v-z)*t] as const;
    };
    ctx.lineTo(...lead(points[i-1]));
    ctx.quadraticCurveTo(x,z,...lead(points[i+1]));
  }
  ctx.strokeStyle = withOpacity(color, opacity * 0.3);
  ctx.lineWidth = Math.max(1, region.width * pixelsPerMetre);
  ctx.stroke();
  ctx.strokeStyle = withOpacity(color, opacity);
  ctx.lineWidth *= continuous ? 1 : 0.72;
  ctx.stroke();
  ctx.restore();
}

function drawSemanticPolygon(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  region: Extract<VisualZoneRegion, { kind: 'polygon' }>,
  color: string,
  opacity: number,
  width: number,
  height: number,
  opaque = false,
  rounded = false
): void {
  const points = region.points.map((point) => surfaceCanvasPoint(map, point, width, height));
  if (points.length < 3) return;
  ctx.save();
  ctx.beginPath();
  const ppm=Math.min(width/map.box.size[0],height/map.box.size[2]);
  if (rounded && ctx.quadraticCurveTo) {
    const last=points[points.length-1];
    ctx.moveTo((last[0]+points[0][0])/2,(last[1]+points[0][1])/2);
    points.forEach(([x,z],i)=>{
      const toward=([a,b]:number[])=>{
        const k=Math.min(.46,1.35*ppm/Math.max(.01,Math.hypot(a-x,b-z)));
        return [x+(a-x)*k,z+(b-z)*k] as const;
      };
      ctx.lineTo(...toward(points[(i+points.length-1)%points.length]));
      ctx.quadraticCurveTo(x,z,...toward(points[(i+1)%points.length]));
    });
  } else {
    ctx.moveTo(points[0][0], points[0][1]);
    points.slice(1).forEach((point) => ctx.lineTo(point[0], point[1]));
  }
  ctx.closePath();
  ctx.fillStyle = withOpacity(color, opaque || rounded ? opacity : opacity * 0.82);
  ctx.fill();
  ctx.strokeStyle = withOpacity(color, rounded?opacity:opacity * 0.3);
  if(rounded) ctx.lineJoin='round';
  ctx.lineWidth = rounded ? Math.max(2,.7*ppm) : 2;
  ctx.stroke();
  ctx.restore();
}

export interface RiverBankTransitionSample {
  point: [number, number];
  erosion: number;
  deposition: number;
}

export function riverBankTransitionSamples(water: MapWaterBody): {
  left: RiverBankTransitionSample[];
  right: RiverBankTransitionSample[];
} {
  if (water.type !== 'river') return { left: [], right: [] };
  const edges = riverEdgePairs(water);
  const transition = (side: 'left' | 'right'): RiverBankTransitionSample[] => edges.map((edge, index) => {
    const previous = edges[Math.max(0, index - 1)].direction;
    const next = edges[Math.min(edges.length - 1, index + 1)].direction;
    const turn = previous[0] * next[1] - previous[1] * next[0];
    const bend = THREE.MathUtils.smoothstep(Math.abs(turn), 0.02, 0.5);
    const outer = side === 'right' ? turn > 0 : turn < 0;
    return {
      point: [...edge[side]],
      erosion: outer ? bend : 0,
      deposition: outer ? 0 : bend
    };
  });
  return { left: transition('left'), right: transition('right') };
}

function drawWetShore(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  water: MapWaterBody,
  width: number,
  height: number
): void {
  if (water.type === 'river') {
    drawRiverBankTransition(ctx, map, water, width, height);
    return;
  }
  const points = water.points.map((point) => surfaceCanvasPoint(map, point, width, height));
  if (points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  points.slice(1).forEach((point) => ctx.lineTo(point[0], point[1]));
  ctx.closePath();
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  ctx.strokeStyle = 'rgba(88, 91, 70, 0.08)';
  ctx.lineWidth = Math.max(2, 3.2 * pixelsPerMetre);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(164, 151, 109, 0.1)';
  ctx.lineWidth = Math.max(1, 1.4 * pixelsPerMetre);
  ctx.stroke();
  ctx.restore();
}

function drawRiverBankTransition(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  water: MapWaterBody,
  width: number,
  height: number
): void {
  const transition = riverBankTransitionSamples(water);
  const pixelsPerMetre = (width / map.box.size[0] + height / map.box.size[2]) * 0.5;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const samples of [transition.left, transition.right]) {
    drawRiverBankSegments(ctx, map, samples, 'erosion', width, height);
    ctx.strokeStyle = 'rgba(77, 82, 67, 0.105)';
    ctx.lineWidth = Math.max(0.8, 1.25 * pixelsPerMetre);
    ctx.stroke();
    drawRiverBankSegments(ctx, map, samples, 'deposition', width, height);
    ctx.strokeStyle = 'rgba(188, 164, 111, 0.12)';
    ctx.lineWidth = Math.max(0.8, 1.7 * pixelsPerMetre);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRiverBankSegments(
  ctx: CanvasRenderingContext2D,
  map: EditableMap,
  samples: readonly RiverBankTransitionSample[],
  kind: 'erosion' | 'deposition',
  width: number,
  height: number
): void {
  ctx.beginPath();
  for (let index = 1; index < samples.length; index += 1) {
    if (Math.max(samples[index - 1][kind], samples[index][kind]) < 0.08) continue;
    ctx.moveTo(...surfaceCanvasPoint(map, samples[index - 1].point, width, height));
    ctx.lineTo(...surfaceCanvasPoint(map, samples[index].point, width, height));
  }
}

function surfaceCanvasPoint(
  map: EditableMap,
  point: readonly [number, number],
  width: number,
  height: number
): [number, number] {
  return [
    (point[0] / map.box.size[0] + 0.5) * width,
    (0.5 - point[1] / map.box.size[2]) * height
  ];
}

function drawSubtleGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += width / 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += height / 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: MapPaintStroke, width: number, height: number): void {
  const x = stroke.uv[0] * width;
  const y = (1 - stroke.uv[1]) * height;
  const radius = Math.max(4, stroke.size * 18);
  const inner = radius * (1 - stroke.softness);
  const gradient = ctx.createRadialGradient(x, y, inner, x, y, radius);
  gradient.addColorStop(0, withOpacity(stroke.color, stroke.opacity));
  gradient.addColorStop(1, withOpacity(stroke.color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function withOpacity(color: string, opacity: number): string {
  const hex = color.replace('#', '');
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${opacity})`;
}

function disposeObject(object: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh) && !(child instanceof THREE.Line)) return;
    const mesh = child as THREE.Mesh | THREE.Line;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of meshMaterials) {
      materials.add(material);
      const maybe = material as THREE.MeshStandardMaterial;
      for (const texture of [maybe.map, maybe.roughnessMap, maybe.bumpMap, maybe.normalMap]) {
        if (texture) textures.add(texture);
      }
    }
    const shore = mesh.userData.waterShore as { texture?: THREE.Texture; depthTexture?: THREE.Texture } | undefined;
    if (shore?.texture?.isTexture) textures.add(shore.texture);
    if (shore?.depthTexture?.isTexture) textures.add(shore.depthTexture);
    const ocean = mesh.userData.waterOceanTerrain as { texture?: THREE.Texture } | undefined;
    if (ocean?.texture?.isTexture) textures.add(ocean.texture);
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}
