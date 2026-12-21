import { MANDUCK_DAYLIGHT } from './renderScheme';
import { isPerimeterId, type PerimeterStyle } from './manduckPerimeter';
import {
  applyTerrainBrushInPlace,
  applyTerrainRampInPlace,
  createId,
  DEFAULT_WATER_DEPTH,
  createMapObject,
  createPaintStroke,
  isIndoorLightingPreset,
  normalizeMap,
  normalizeMapRoom,
  placeRoomOpeningObjectInPlace,
  snapTerrainObjectsInPlace,
  type EditableMap,
  type MapAsset,
  type MapLighting,
  type MapBoxColors,
  type MapObject,
  type MapPaintStroke,
  type MapRoom,
  type MapSurface,
  type MapTerrain,
  type MapWaterBody,
  type WorldScaleProfile,
  type TerrainBrushMode,
  type TerrainRampParams,
  type Transform3D
} from './map';
import { carveWaterBasinInPlace, ensureRiverSurfaceLevels, naturalShorelineProfile } from './mapWater';
import { validateWorldMapState, worldMapSampler, type WorldMapState } from './worldMapState';
import {
  applyTerrainModifierInPlace,
  applyTerrainSurfaceInPlace,
  generateTerrainInPlace,
  refineTerrainInPlace,
  type TerrainGenerationParams,
  type TerrainModifierParams,
  type TerrainRefinementParams,
  type TerrainSurfaceParams
} from './terrainGeneration';
import type { Vec3 } from './protocol';
import type { MapLintIssue } from './mapLint';
import type { SceneCompositionMetrics, SceneCompositionPlan } from './sceneComposition';
import type { SceneAdviceFinding, SceneReviewResult } from './sceneCompositionAdvice';
import type { SceneOutcomeCheck } from './sceneCompositionOutcome';
import type { MapVisualSemantics } from './visualDirection';
import type { MapLayout } from './mapLayout';
import {
  mergeInteriorArtDirectionWithLocks,
  normalizeInteriorArtDirection,
  type InteriorArtDirectionInput
} from './interiorArtDirection';
import {
  MAX_GRASS_LAYERS,
  applyGrassBrushInPlace,
  createGrassLayer,
  fillGrassLayerInPlace,
  generateGrassRegionInPlace,
  setGrassLayerDensitiesInPlace,
  updateGrassLayer,
  type GrassBrushMode,
  type GrassHabitat,
  type GrassLayerInput,
  type GrassLayerPatch,
  type GrassRegion
} from './mapGrass';
import { normalizeMapGuides, type MapGuide } from './mapGuide';
import { MAX_MAP_OPERATIONS } from './mapLimits';
import type { MapDesignSemantics } from './mapDesign';

export type MapTransactionSource = 'basic-ai' | 'agent' | 'manual';

export interface MapAiAgentTrace {
  program: string;
  iterations: number;
  guideCount: number;
  objectCount: number;
  diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }>;
  trace: Array<{ iteration: number; action: string; summary: string }>;
}

export interface MapAiCodePlan {
  code: string;
  levelDesign?: string;
  gameplayReview?: string;
  manduckReport?: import('./manduckPlan').ManduckPlanReport;
  placementCount: number;
  density?: { per100m2: number; area: number; minimum: number; count: number };
  footprintMix?: { small: number; medium: number; large: number; unknown: number };
  functions: string[];
  sceneIntent?: 'natural' | 'authored';
  sceneIntentReason?: string;
  repairAttempts?: number;
  assetRequirements?: Array<{
    key: string;
    name: string;
    variants: number;
    dimensions?: [number, number, number];
    role?: 'structure' | 'environment' | 'functional' | 'decor';
    optional?: boolean;
  }>;
  diagnostics?: Array<{
    code: string;
    severity: 'info' | 'warning' | 'error';
    message: string;
    repaired: boolean;
  }>;
}

export interface MapAiTransactionMetadata {
  prompt: string;
  generationTraceId?: string;
  agent?: MapAiAgentTrace;
  codePlan?: MapAiCodePlan;
  generatedAssets?: Array<{ id: string; name: string }>;
}

export type CodePlanAssetRole = 'structure' | 'environment' | 'functional' | 'decor';

/**
 * Live wire-format for the code-driven planner preview: one entry per planned
 * placement, streamed to the client as soon as sandbox discovery finishes so
 * the viewport can show pending assets as translucent placeholder boxes while
 * model generation is still running.
 */
export interface CodePlanPlacementPreview {
  objectId: string;
  name: string;
  /** Resolved asset id, or a `code-asset://key/variant` placeholder id while the asset still needs generation. */
  assetId: string | null;
  pending: boolean;
  position: Vec3;
  rotationY: number;
  /** Object transform size multiplier, matching the final map renderer. */
  size: Vec3;
  scale: Vec3;
  /** Estimated ghost size from requireAsset dimensions; never scales the finished model. */
  placeholderSize?: Vec3;
  /** api.place(dimensions), bridge and connected placements fit real model bounds to size. */
  fitToDimensions?: boolean;
  /** 'terrain' placements re-sample their ground height against the applied plan terrain. */
  heightMode?: 'terrain' | 'fixed';
  role?: CodePlanAssetRole;
}

export interface CodePlanRequirementPreview {
  key: string;
  name: string;
  variants: number;
  role?: CodePlanAssetRole;
  optional?: boolean;
}

export interface CodePlanPreviewPayload {
  summary: string;
  placements: CodePlanPlacementPreview[];
  requirements: CodePlanRequirementPreview[];
  /** Environment operations (terrain, water, grass, routes, room shell) for early viewport visualization. */
  sceneOperations?: MapOperation[];
}

/** One generated asset, streamed the moment it is saved so the client can swap its placeholder for the real model. */
export interface CodePlanAssetReadyPayload {
  key: string;
  variantIndex: number;
  asset: MapAsset;
}

export function isCodePlanPlaceholderAssetId(assetId: string): boolean {
  return assetId.startsWith('code-asset://');
}

export function codePlanPlaceholderAssetId(key: string, variantIndex: number): string {
  return `code-asset://${key}/${variantIndex}`;
}

export type MapObjectInput = Omit<Partial<MapObject>, 'transform'> & {
  transform?: Partial<Transform3D>;
};

export type MapObjectPatch = Omit<Partial<MapObject>, 'id' | 'transform'> & {
  transform?: Partial<Transform3D>;
};

export type MapWaterBodyInput = Omit<Partial<MapWaterBody>, 'points'> & {
  type: MapWaterBody['type'];
  points: MapWaterBody['points'];
};

export type MapWaterBodyPatch = Omit<Partial<MapWaterBody>, 'id'>;

export type MapOperation =
  | { type: 'perimeter.set'; style: PerimeterStyle }
  | { type: 'world.set'; world: WorldMapState }
  | { type: 'map.update'; outdoorDaylight?: true; name?: string; size?: Vec3; colors?: Partial<MapBoxColors>; lighting?: Pick<MapLighting, 'pointLightBudget'|'indoorPreset'|'indoorDaylight'>; playerHeight?: number; playerRadius?: number; worldScaleProfile?: WorldScaleProfile; renderPromptSuggestions?: string[]; visualSemantics?: MapVisualSemantics; designSemantics?: MapDesignSemantics; layout?: MapLayout }
  | { type: 'room.set'; room: Partial<MapRoom> }
  | { type: 'interior.art-direction.set'; artDirection: InteriorArtDirectionInput }
  | { type: 'terrain.set'; terrain: MapTerrain }
  | ({ type: 'terrain.generate' } & Partial<TerrainGenerationParams> & Pick<TerrainGenerationParams, 'preset'>)
  | ({ type: 'terrain.modify' } & Partial<TerrainModifierParams> & Pick<TerrainModifierParams, 'modifier' | 'region'>)
  | ({ type: 'terrain.refine' } & Partial<TerrainRefinementParams>)
  | ({ type: 'terrain.surface' } & Partial<TerrainSurfaceParams> & Pick<TerrainSurfaceParams, 'surface' | 'region'>)
  | { type: 'terrain.brush'; mode: TerrainBrushMode; point: Vec3; size?: number; strength?: number; targetHeight?: number }
  | ({ type: 'terrain.ramp' } & TerrainRampParams)
  | { type: 'paint.add'; stroke: Partial<MapPaintStroke> & Pick<MapPaintStroke, 'surface' | 'point'> }
  | { type: 'grass.layer.add'; layer: GrassLayerInput }
  | { type: 'grass.layer.update'; layerId: string; patch: GrassLayerPatch }
  | { type: 'grass.layer.remove'; layerId: string }
  | { type: 'grass.fill'; layerId: string; density: number }
  | { type: 'grass.density.set'; layerId: string; resolutionX: number; resolutionZ: number; densities: number[] }
  | { type: 'grass.brush'; layerId: string; mode: GrassBrushMode; point: [number, number]; size?: number; strength?: number; targetDensity?: number }
  | { type: 'grass.generate'; layerId: string; region: GrassRegion; density?: number; variation?: number; softness?: number; seed?: number; habitat?: GrassHabitat }
  | { type: 'guide.upsert'; guide: MapGuide }
  | { type: 'guide.remove'; guideId: string }
  | { type: 'object.add'; object: MapObjectInput }
  | { type: 'object.update'; objectId: string; patch: MapObjectPatch }
  | { type: 'object.remove'; objectId: string }
  | { type: 'water.add'; water: MapWaterBodyInput }
  | { type: 'water.update'; waterId: string; patch: MapWaterBodyPatch }
  | { type: 'water.remove'; waterId: string }
  | { type: 'reference.set'; point: Vec3; yaw?: number }
  | { type: 'sun.set'; point: Vec3 };

export interface MapTransactionRequest {
  label?: string;
  source: MapTransactionSource;
  operations: MapOperation[];
  ai?: MapAiTransactionMetadata;
}

export interface MapTransactionSummary {
  id: string;
  label: string;
  source: MapTransactionSource;
  operationCount: number;
  createdAt: number;
  ai?: MapAiTransactionMetadata;
}

export interface MapAiSuggestion {
  summary: string;
  /** A locally authored preview, not a successful theme or a code approval. */
  draftFallback?: {kind:'template';reason:string};
  generationTraceId?: string;
  operations: MapOperation[];
  renderPromptSuggestions: string[];
  generatedAssets: Array<{ id: string; name: string }>;
  reusedAssets?: Array<{ id: string; name: string; libraryId: string }>;
  diagnostics?: MapLintIssue[];
  /** An inspectable candidate that must not be committed until its outcome requirements pass. */
  blocked?: boolean;
  /** Trace for the bounded model-directed Scene Program loop. */
  agent?: MapAiAgentTrace;
  /** Preview-only composition reasoning artifact. */
  composition?: {
    plan: SceneCompositionPlan;
    metrics: SceneCompositionMetrics;
    consultations: Array<{ id: string; summary: string; findings: SceneAdviceFinding[] }>;
    review: SceneReviewResult;
    outcome: { checks: SceneOutcomeCheck[]; repairCount: number };
  };
  /** Preview-only source and telemetry for the bounded procedural code planner. */
  codePlan?: MapAiCodePlan;
}

const MAP_SURFACES = new Set<MapSurface>(['floor', 'ceiling', 'north', 'south', 'east', 'west', 'terrain']);
const TERRAIN_MODES = new Set<TerrainBrushMode>(['raise', 'lower', 'flatten', 'smooth']);
const GRASS_BRUSH_MODES = new Set<GrassBrushMode>(['add', 'erase', 'density', 'smooth']);
export function applyMapOperations(map: EditableMap, operations: readonly MapOperation[]): EditableMap {
  if (!Array.isArray(operations) || operations.length === 0) throw new Error('empty_operations');
  if (operations.length > MAX_MAP_OPERATIONS) throw new Error('too_many_operations');

  let next = normalizeMap(map);
  const transactionDefinesOcean = operations.some((operation) => (
    operation?.type === 'water.add' && operation.water?.type === 'ocean'
  ));
  if (transactionDefinesOcean) {
    next.waterBodies = next.waterBodies.filter((water) => water.id !== 'terrain-ocean');
  }
  let terrainChanged = false;
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object' || typeof operation.type !== 'string') {
      throw new Error('invalid_operation');
    }
    if (next.world && /^terrain\.(set|generate|modify|refine|brush|ramp)$/.test(operation.type)) {
      throw new Error('world_terrain_requires_world_plan');
    }

    switch (operation.type) {
      case 'world.set': {
        if (next.sceneMode !== 'outdoor') throw new Error('world_requires_outdoor_map');
        next.world = validateWorldMapState(operation.world);
        const {plan} = next.world.bundle;
        next.seed = plan.recipe.seed;
        next.box.size = [plan.recipe.size, Math.max(4096, next.box.size[1]), plan.recipe.size];
        next.terrain = {resolutionX: 2, resolutionZ: 2, heights: [0, 0, 0, 0]};
        const town = plan.towns[0];
        if (town) {
          const port = town.ports[0]?.position ?? [0, 0];
          const x = town.center[0] + port[0], z = town.center[1] + port[1];
          next.spawnPoints = [[x, worldMapSampler(next.world)(x, z).height, z]];
        } else next.spawnPoints = [[0, worldMapSampler(next.world)(0, 0).height, 0]];
        snapTerrainObjectsInPlace(next);
        break;
      }
      case 'map.update':
        if (operation.name !== undefined && typeof operation.name !== 'string') throw new Error('invalid_map_name');
        if (operation.size !== undefined) requireVec3(operation.size, 'invalid_map_size');
        if (next.world && operation.size && (operation.size[0] !== next.world.bundle.plan.recipe.size
          || operation.size[2] !== next.world.bundle.plan.recipe.size)) throw new Error('world_size_is_recipe_owned');
        if (operation.name !== undefined) next.name = operation.name;
        if (operation.outdoorDaylight === true && next.sceneMode === 'outdoor' && !next.world &&
            !next.renderSchemeId && next.confirmedAt == null) next.renderSchemeId = MANDUCK_DAYLIGHT.id;
        if (isIndoorLightingPreset(operation.lighting?.indoorPreset)) {
          next.lighting.indoorPreset=operation.lighting.indoorPreset;
          if (operation.lighting.indoorDaylight === true && operation.lighting.indoorPreset !== 'workshop') {
            next.lighting.indoorDaylight=true;
          } else delete next.lighting.indoorDaylight;
        }
        if (operation.lighting !== undefined && (!isIndoorLightingPreset(operation.lighting?.indoorPreset) || operation.lighting.pointLightBudget!==undefined)) {
          const budget = operation.lighting?.pointLightBudget;
          if (typeof budget !== 'number' || !Number.isFinite(budget)) throw new Error('invalid_point_light_budget');
          next.lighting.pointLightBudget = budget;
        }
        if (operation.playerHeight !== undefined) {
          next.playerHeight = operation.playerHeight;
          if (operation.playerRadius === undefined) {
            next.playerRadius = Math.min(0.5, Math.max(0.3, operation.playerHeight * 0.2375));
          }
        }
        if (operation.playerRadius !== undefined) next.playerRadius = operation.playerRadius;
        if (operation.worldScaleProfile !== undefined) next.worldScaleProfile = operation.worldScaleProfile;
        if (operation.renderPromptSuggestions !== undefined) {
          next.renderPromptSuggestions = operation.renderPromptSuggestions;
        }
        if (operation.visualSemantics !== undefined) next.visualSemantics = operation.visualSemantics;
        if (operation.designSemantics !== undefined) next.designSemantics = operation.designSemantics;
        if (operation.layout !== undefined) next.layout = operation.layout;
        if (operation.size !== undefined) next.box.size = operation.size;
        if (operation.colors !== undefined) Object.assign(next.box.colors, operation.colors);
        break;
      case 'room.set':
        if (next.sceneMode === 'outdoor') throw new Error('room_requires_indoor_map');
        if (!operation.room || typeof operation.room !== 'object') throw new Error('invalid_room');
        next.room = normalizeMapRoom(operation.room, next.box.size, next.room ?? undefined);
        next.objects.forEach((object) => placeRoomOpeningObjectInPlace(next, object));
        break;
      case 'interior.art-direction.set':
        if (next.sceneMode === 'outdoor') throw new Error('interior_art_direction_requires_indoor_map');
        next.interiorArtDirection = mergeInteriorArtDirectionWithLocks(
          next.interiorArtDirection,
          operation.artDirection,
          next.seed
        );
        if (!next.interiorArtDirection) throw new Error('invalid_interior_art_direction');
        break;
      case 'terrain.set':
        if (!operation.terrain || typeof operation.terrain !== 'object') throw new Error('invalid_terrain');
        next = normalizeMap({ ...next, terrain: operation.terrain });
        terrainChanged = true;
        break;
      case 'terrain.generate': {
        const params = generateTerrainInPlace(next, operation);
        terrainChanged = true;
        if ((params.preset === 'island' || params.preset === 'archipelago') && !transactionDefinesOcean) {
          ensureTerrainOcean(next);
        }
        else next.waterBodies = next.waterBodies.filter((water) => water.id !== 'terrain-ocean');
        if (params.preset === 'dune-desert') {
          applyTerrainSurfaceInPlace(next, {
            surface: 'sand',
            zoneId: 'terrain-surface:desert',
            intensity: 1,
            region: mapBoundsPolygon(next)
          });
        }
        break;
      }
      case 'terrain.modify': {
        const params = applyTerrainModifierInPlace(next, operation);
        if (params.modifier === 'island' && !transactionDefinesOcean) ensureTerrainOcean(next);
        terrainChanged = true;
        break;
      }
      case 'terrain.refine':
        refineTerrainInPlace(next, operation);
        terrainChanged = true;
        break;
      case 'terrain.surface':
        applyTerrainSurfaceInPlace(next, operation);
        break;
      case 'terrain.brush':
        requireVec3(operation.point, 'invalid_terrain_point');
        if (!TERRAIN_MODES.has(operation.mode)) throw new Error('invalid_terrain_mode');
        applyTerrainBrushInPlace(
          next,
          operation.mode,
          operation.point,
          operation.size ?? 1.5,
          operation.strength ?? 0.3,
          operation.targetHeight
        );
        terrainChanged = true;
        break;
      case 'terrain.ramp':
        if (!Array.isArray(operation.start) || !Array.isArray(operation.end)
          || operation.start.length !== 2 || operation.end.length !== 2
          || [...operation.start, ...operation.end, operation.width, operation.softness ?? 0.5, operation.strength ?? 1,
            operation.startHeight ?? 0, operation.endHeight ?? 0].some((value) => typeof value !== 'number' || !Number.isFinite(value))
          || operation.width <= 0 || operation.width > Math.max(next.box.size[0], next.box.size[2])
          || (operation.softness !== undefined && (operation.softness < 0 || operation.softness > 1))
          || (operation.strength !== undefined && (operation.strength < 0 || operation.strength > 1))) {
          throw new Error('invalid_terrain_ramp');
        }
        applyTerrainRampInPlace(next, operation);
        terrainChanged = true;
        break;
      case 'paint.add':
        if (!operation.stroke || !MAP_SURFACES.has(operation.stroke.surface)) throw new Error('invalid_paint');
        requireVec3(operation.stroke.point, 'invalid_paint_point');
        next.paintStrokes.push(createPaintStroke(operation.stroke));
        break;
      case 'grass.layer.add': {
        if (!operation.layer || typeof operation.layer !== 'object') throw new Error('invalid_grass_layer');
        if (next.grassLayers.length >= MAX_GRASS_LAYERS) throw new Error('too_many_grass_layers');
        const layer = createGrassLayer(
          operation.layer,
          next.terrain.resolutionX,
          next.terrain.resolutionZ,
          next.seed + next.grassLayers.length + 1
        );
        if (next.grassLayers.some((item) => item.id === layer.id)) throw new Error('duplicate_grass_layer_id');
        next.grassLayers.push(layer);
        break;
      }
      case 'grass.layer.update': {
        const index = next.grassLayers.findIndex((item) => item.id === operation.layerId);
        if (index < 0) throw new Error('grass_layer_not_found');
        if (!operation.patch || typeof operation.patch !== 'object') throw new Error('invalid_grass_layer');
        next.grassLayers[index] = updateGrassLayer(next.grassLayers[index], operation.patch);
        break;
      }
      case 'grass.layer.remove':
        if (!next.grassLayers.some((item) => item.id === operation.layerId)) throw new Error('grass_layer_not_found');
        next.grassLayers = next.grassLayers.filter((item) => item.id !== operation.layerId);
        break;
      case 'grass.fill':
        requireFinite(operation.density, 'invalid_grass_density');
        fillGrassLayerInPlace(next, operation.layerId, operation.density);
        break;
      case 'grass.density.set':
        if (!Array.isArray(operation.densities)) throw new Error('invalid_grass_density_field');
        setGrassLayerDensitiesInPlace(
          next,
          operation.layerId,
          operation.densities,
          operation.resolutionX,
          operation.resolutionZ
        );
        break;
      case 'grass.brush':
        requirePoint2(operation.point, 'invalid_grass_point');
        if (!GRASS_BRUSH_MODES.has(operation.mode)) throw new Error('invalid_grass_brush_mode');
        applyGrassBrushInPlace(
          next,
          operation.layerId,
          operation.mode,
          operation.point,
          operation.size,
          operation.strength,
          operation.targetDensity
        );
        break;
      case 'grass.generate':
        requireGrassRegion(operation.region);
        generateGrassRegionInPlace(
          next,
          operation.layerId,
          operation.region,
          operation.density,
          operation.variation,
          operation.softness,
          operation.seed,
          operation.habitat
        );
        break;
      case 'guide.upsert': {
        const [guide] = normalizeMapGuides([operation.guide], next.box.size);
        if (!guide) throw new Error('invalid_map_guide');
        const index = next.guides.findIndex((item) => item.id === guide.id);
        if (index >= 0) next.guides[index] = guide;
        else next.guides.push(guide);
        break;
      }
      case 'guide.remove':
        if (!operation.guideId || !next.guides.some((item) => item.id === operation.guideId)) {
          throw new Error('map_guide_not_found');
        }
        next.guides = next.guides.filter((item) => item.id !== operation.guideId);
        break;
      case 'perimeter.set':
        if (!operation.style || next.sceneMode !== 'outdoor' || next.world) throw new Error('invalid_perimeter');
        next.perimeter = operation.style;
        break;
      case 'object.add': {
        if (isPerimeterId(operation.object?.id) || isPerimeterId(operation.object?.parentId)) throw new Error('perimeter_locked');
        if (!operation.object || typeof operation.object !== 'object') throw new Error('invalid_object');
        const base = createMapObject(operation.object.name, operation.object.assetId ?? null);
        const object: MapObject = {
          ...base,
          ...operation.object,
          id: operation.object.id || createId('obj'),
          transform: { ...base.transform, ...operation.object.transform }
        };
        if (next.objects.some((item) => item.id === object.id)) throw new Error('duplicate_object_id');
        placeRoomOpeningObjectInPlace(next, object);
        next.objects.push(object);
        break;
      }
      case 'object.update': {
        if (isPerimeterId(operation.objectId) || isPerimeterId(operation.patch?.parentId)) throw new Error('perimeter_locked');
        if (!operation.objectId || !operation.patch || typeof operation.patch !== 'object') throw new Error('invalid_object_patch');
        const object = next.objects.find((item) => item.id === operation.objectId);
        if (!object) throw new Error('object_not_found');
        Object.assign(object, operation.patch, {
          id: object.id,
          transform: { ...object.transform, ...operation.patch.transform }
        });
        placeRoomOpeningObjectInPlace(next, object);
        break;
      }
      case 'object.remove':
        if (isPerimeterId(operation.objectId)) throw new Error('perimeter_locked');
        if (!operation.objectId || !next.objects.some((item) => item.id === operation.objectId)) throw new Error('object_not_found');
        next.objects = next.objects
          .filter((item) => item.id !== operation.objectId)
          .map((item) => item.parentId === operation.objectId ? { ...item, parentId: null } : item);
        break;
      case 'water.add': {
        requireWaterBody(operation.water);
        const shorelineProfile = operation.water.shorelineProfile
          ?? (operation.water.type === 'ocean' || operation.water.depth !== undefined
            || operation.water.bankHeight !== undefined
            || operation.water.shorelineSmoothness === 0
            ? undefined
            : naturalShorelineProfile(operation.water.seed ?? next.seed, operation.water.type,
              next.waterBodies.filter((item) => item.type === operation.water.type).length));
        let water: MapWaterBody = {
          id: operation.water.id || createId('water'),
          name: operation.water.name ?? (operation.water.type === 'lake' ? '湖泊' : operation.water.type === 'ocean' ? '海面' : '河流'),
          type: operation.water.type,
          level: operation.water.level ?? 0.2,
          depth: operation.water.depth ?? (shorelineProfile === 'gentle' ? 1.25
            : shorelineProfile === 'steep' ? 3.5 : DEFAULT_WATER_DEPTH),
          width: operation.water.width ?? 1.2,
          points: operation.water.points,
          levels: operation.water.levels,
          widths: operation.water.widths,
          carveTerrain: operation.water.carveTerrain,
          bankHeight: operation.water.bankHeight,
          bankWidth: operation.water.bankWidth,
          shorelineSmoothness: operation.water.shorelineSmoothness
            ?? (operation.water.type === 'ocean' ? 0 : 0.82),
          shorelineIrregularity: operation.water.shorelineIrregularity
            ?? (operation.water.type === 'lake' ? 0.16 : 0),
          shorelineProfile,
          seed: operation.water.seed ?? next.seed,
          generation: operation.water.generation
        };
        water = ensureRiverSurfaceLevels(next, water);
        if (next.waterBodies.some((item) => item.id === water.id)) throw new Error('duplicate_water_id');
        next.waterBodies.push(water);
        carveWaterBasinInPlace(next, water);
        break;
      }
      case 'water.update': {
        if (!operation.waterId || !operation.patch || typeof operation.patch !== 'object') {
          throw new Error('invalid_water_body');
        }
        const water = next.waterBodies.find((item) => item.id === operation.waterId);
        if (!water) throw new Error('water_not_found');
        let updated: MapWaterBody = { ...water, ...operation.patch, id: water.id };
        if (water.type === 'river' && operation.patch.level !== undefined && operation.patch.levels === undefined
          && water.levels?.length === water.points.length) {
          const offset = updated.level - water.level;
          updated = { ...updated, levels: water.levels.map((level) => level + offset) };
        }
        updated = ensureRiverSurfaceLevels(next, updated);
        requireWaterBody(updated);
        next.waterBodies = next.waterBodies.map((item) => item.id === water.id ? updated : item);
        carveWaterBasinInPlace(next, updated);
        break;
      }
      case 'water.remove':
        if (!operation.waterId || !next.waterBodies.some((item) => item.id === operation.waterId)) {
          throw new Error('water_not_found');
        }
        next.waterBodies = next.waterBodies.filter((item) => item.id !== operation.waterId);
        break;
      case 'reference.set':
        requireVec3(operation.point, 'invalid_reference_point');
        next.spawnPoints = [operation.point];
        next.spawnYaw = operation.yaw ?? next.spawnYaw;
        break;
      case 'sun.set':
        requireVec3(operation.point, 'invalid_sun_point');
        next.lighting.sunPosition = operation.point;
        break;
      default:
        throw new Error('unsupported_operation');
    }
  }
  if (terrainChanged) {
    for (const water of next.waterBodies) carveWaterBasinInPlace(next, water);
    snapTerrainObjectsInPlace(next);
  }
  return normalizeMap({ ...next, confirmedAt: null });
}

function requireWaterBody(value: unknown): asserts value is MapWaterBodyInput {
  if (!value || typeof value !== 'object') throw new Error('invalid_water_body');
  const water = value as Partial<MapWaterBody>;
  if (water.type !== 'lake' && water.type !== 'river' && water.type !== 'ocean') throw new Error('invalid_water_body');
  if (!Array.isArray(water.points) || water.points.length < (water.type === 'river' ? 2 : 3)) {
    throw new Error('invalid_water_body');
  }
  if (water.points.length > 64 || water.points.some((point) => (
    !Array.isArray(point)
    || point.length < 2
    || !Number.isFinite(Number(point[0]))
    || !Number.isFinite(Number(point[1]))
  ))) {
    throw new Error('invalid_water_body');
  }
  if (water.id !== undefined && (typeof water.id !== 'string' || !water.id.trim())) {
    throw new Error('invalid_water_body');
  }
  if (water.name !== undefined && typeof water.name !== 'string') throw new Error('invalid_water_body');
  if (water.carveTerrain !== undefined && typeof water.carveTerrain !== 'boolean') throw new Error('invalid_water_body');
  for (const value of [water.bankHeight, water.bankWidth]) {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) throw new Error('invalid_water_body');
  }
  if (water.widths !== undefined && (water.type !== 'river' || !Array.isArray(water.widths)
    || water.widths.length !== water.points.length || water.widths.some((width) => !Number.isFinite(width) || width < 0.3))) {
    throw new Error('invalid_water_body');
  }
  if (water.level !== undefined && !Number.isFinite(Number(water.level))) throw new Error('invalid_water_body');
  if (water.depth !== undefined && !Number.isFinite(Number(water.depth))) throw new Error('invalid_water_body');
  if (water.width !== undefined && !Number.isFinite(Number(water.width))) throw new Error('invalid_water_body');
  if (water.levels !== undefined && (
    water.type !== 'river'
    || !Array.isArray(water.levels)
    || water.levels.length !== water.points.length
    || water.levels.some((level) => !Number.isFinite(Number(level)))
  )) throw new Error('invalid_water_body');
  if (water.shorelineSmoothness !== undefined && !Number.isFinite(Number(water.shorelineSmoothness))) {
    throw new Error('invalid_water_body');
  }
  if (water.shorelineIrregularity !== undefined && !Number.isFinite(Number(water.shorelineIrregularity))) {
    throw new Error('invalid_water_body');
  }
  if (water.shorelineProfile !== undefined
    && (water.type === 'ocean'
      || (water.shorelineProfile !== 'steep' && water.shorelineProfile !== 'gentle'))) {
    throw new Error('invalid_water_body');
  }
  if (water.seed !== undefined && !Number.isFinite(Number(water.seed))) throw new Error('invalid_water_body');
}

function ensureTerrainOcean(map: EditableMap): void {
  if (map.waterBodies.some((water) => water.type === 'ocean' && water.id !== 'terrain-ocean')) {
    map.waterBodies = map.waterBodies.filter((water) => water.id !== 'terrain-ocean');
    return;
  }
  const existing = map.waterBodies.find((water) => water.id === 'terrain-ocean');
  const points = mapBoundsPolygon(map).points;
  const ocean: MapWaterBody = {
    id: existing?.id ?? 'terrain-ocean',
    name: existing?.name ?? '海面',
    type: 'ocean',
    level: 0,
    depth: 0.1,
    width: 1,
    points
  };
  if (existing) map.waterBodies = map.waterBodies.map((water) => water.id === existing.id ? ocean : water);
  else map.waterBodies.push(ocean);
}

function mapBoundsPolygon(map: EditableMap): { kind: 'polygon'; points: Array<[number, number]> } {
  const halfWidth = map.box.size[0] / 2;
  const halfDepth = map.box.size[2] / 2;
  return {
    kind: 'polygon',
    points: [
      [-halfWidth, -halfDepth],
      [halfWidth, -halfDepth],
      [halfWidth, halfDepth],
      [-halfWidth, halfDepth]
    ]
  };
}

function requireGrassRegion(value: unknown): asserts value is GrassRegion {
  if (!value || typeof value !== 'object') throw new Error('invalid_grass_region');
  const region = value as Partial<GrassRegion>;
  if (region.kind === 'circle') {
    requirePoint2(region.center, 'invalid_grass_region');
    requireFinite(region.radius, 'invalid_grass_region');
    if (Number(region.radius) <= 0) throw new Error('invalid_grass_region');
    return;
  }
  if (region.kind === 'path' && Array.isArray(region.points) && region.points.length >= 2) {
    for (const point of region.points) requirePoint2(point, 'invalid_grass_region');
    requireFinite(region.width, 'invalid_grass_region');
    if (Number(region.width) <= 0) throw new Error('invalid_grass_region');
    return;
  }
  if (region.kind === 'polygon' && Array.isArray(region.points) && region.points.length >= 3) {
    for (const point of region.points) requirePoint2(point, 'invalid_grass_region');
    return;
  }
  throw new Error('invalid_grass_region');
}

function requirePoint2(value: unknown, message: string): asserts value is [number, number] {
  if (!Array.isArray(value) || value.length < 2 || !value.slice(0, 2).every((item) => Number.isFinite(Number(item)))) {
    throw new Error(message);
  }
}

function requireFinite(value: unknown, message: string): void {
  if (!Number.isFinite(Number(value))) throw new Error(message);
}

function requireVec3(value: unknown, error: string): asserts value is Vec3 {
  if (!Array.isArray(value) || value.length < 3 || value.slice(0, 3).some((item) => !Number.isFinite(Number(item)))) {
    throw new Error(error);
  }
}
