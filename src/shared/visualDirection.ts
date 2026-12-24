import { getMandalaMaterial } from './mandalaMaterials';
import { isSiteMaterial } from './manduckGround';
import { roomFinish } from './roomFinishLibrary';
export const VISUAL_DIRECTION_VERSION = 1 as const;

export const CONTRAST_MODES = ['bright-cartoon', 'colored-shadow', 'dramatic'] as const;
export const VISUAL_TIMES_OF_DAY = ['morning', 'noon', 'evening', 'night'] as const;
export const VISUAL_TEMPERATURES = ['cool', 'warm'] as const;
export const VISUAL_ZONE_TAGS = [
  'grass', 'forest', 'water', 'lowland', 'dry', 'sand', 'soil', 'paving', 'settlement', 'rocky', 'clear', 'snow'
] as const;
export const TERRAIN_SURFACE_RECIPES = [
  'default', 'compacted-earth', 'garden-stone', 'asphalt',
  'concrete', 'brick-paver', 'cobblestone', 'gravel', 'mud'
] as const;
export const MAX_VISUAL_ZONES = 96;

export type ContrastMode = typeof CONTRAST_MODES[number];
export type VisualTimeOfDay = typeof VISUAL_TIMES_OF_DAY[number];
export type VisualTemperature = typeof VISUAL_TEMPERATURES[number];
export type VisualZoneTag = typeof VISUAL_ZONE_TAGS[number];
export type TerrainSurfaceRecipe = typeof TERRAIN_SURFACE_RECIPES[number];
export const VISUAL_ZONE_FIELDS = ['center', 'radius', 'tags', 'intensity'] as const;
export type VisualZoneField = typeof VISUAL_ZONE_FIELDS[number];

export interface VisualPalette {
  sky: string;
  keyLight: string;
  fillLight: string;
  shadow: string;
  fog: string;
  waterBias: string;
  accent: string;
}

export interface AtmosphereFxIntent {
  masterStrength: number;
  pollen: number;
  vapor: number;
  dust: number;
  sand?: number;
}

/** Render-scheme-owned semantic source of truth. */
export interface VisualDirection {
  version: 1;
  contrastMode: ContrastMode;
  timeOfDay: VisualTimeOfDay;
  temperature: VisualTemperature;
  palette: VisualPalette;
  atmosphereFx: AtmosphereFxIntent;
}

export interface SceneVisualZone {
  /** Semantic ground finish. Never a separate obstacle. */
  marking?: 'skate-bowl' | 'ski-cruise' | 'ski-sport' | 'stone-paving' | 'chalk';
  /** Opaque paint over an authored hard surface, below its line markings. */
  coating?: string;
  /** Continuous farm-style joins on newly laid outdoor ground. */
  edge?: 'round';
  materialId?: string;
  id: string;
  tags: VisualZoneTag[];
  center: [number, number];
  radius: number;
  intensity: number;
  /** Map-owned semantic material recipe; render schemes still own final styling. */
  material?: TerrainSurfaceRecipe;
  /** Exact spatial mask when the semantic zone is not circular. */
  region?: VisualZoneRegion;
  /** Fields manually edited by the user and therefore preserved during AI recompute. */
  locks?: Partial<Record<VisualZoneField, true>>;
}

export type VisualZoneRegion =
  | { kind: 'circle'; x: number; z: number; radius: number }
  | { kind: 'path'; points: Array<[number, number]>; width: number }
  | { kind: 'polygon'; points: Array<[number, number]> };

export interface SceneWindField {
  direction: [number, number];
  speed: number;
  gustStrength: number;
  gustFrequency: number;
}

/** Map-owned spatial semantics. Coordinates and radii are in world units. */
export interface MapVisualSemantics {
  version: 1;
  zones: SceneVisualZone[];
  wind: SceneWindField;
}

export interface CompiledVisualDirection {
  contrastMode: ContrastMode;
  lightRig: {
    recipe: 'hard-day' | 'soft-morning' | 'backlit' | 'sunset' | 'night';
    strength: number;
    warmth: number;
    shadowSoftness: number;
  };
  colorGrade: {
    contrast: number;
    saturation: number;
    shadowLift: number;
    temperature: number;
    tint: string;
  };
  surfaceShadowFloor: number;
  palette: VisualPalette;
  atmosphereFx: AtmosphereFxIntent;
}

const DEFAULT_PALETTE: VisualPalette = {
  sky: '#9cc7d5',
  keyLight: '#fff0ce',
  fillLight: '#eaf6ff',
  shadow: '#405066',
  fog: '#a9c8ce',
  waterBias: '#77aebc',
  accent: '#d8ef75'
};

export const DEFAULT_VISUAL_DIRECTION: VisualDirection = Object.freeze({
  version: VISUAL_DIRECTION_VERSION,
  contrastMode: 'bright-cartoon',
  timeOfDay: 'noon',
  temperature: 'warm',
  palette: Object.freeze({ ...DEFAULT_PALETTE }),
  atmosphereFx: Object.freeze({
    masterStrength: 0.35,
    pollen: 0,
    vapor: 0,
    dust: 0,
    sand: 0
  })
});

export const DEFAULT_MAP_VISUAL_SEMANTICS: MapVisualSemantics = Object.freeze({
  version: VISUAL_DIRECTION_VERSION,
  zones: [],
  wind: Object.freeze({
    direction: [1, 0.25] as [number, number],
    speed: 0.22,
    gustStrength: 0.18,
    gustFrequency: 0.12
  })
});

export function normalizeVisualDirection(input: unknown): VisualDirection {
  const raw = objectValue(input);
  const palette = objectValue(raw.palette);
  const atmosphereFx = objectValue(raw.atmosphereFx);
  return {
    version: VISUAL_DIRECTION_VERSION,
    contrastMode: enumValue(raw.contrastMode, CONTRAST_MODES, DEFAULT_VISUAL_DIRECTION.contrastMode),
    timeOfDay: enumValue(raw.timeOfDay, VISUAL_TIMES_OF_DAY, DEFAULT_VISUAL_DIRECTION.timeOfDay),
    temperature: enumValue(raw.temperature, VISUAL_TEMPERATURES, DEFAULT_VISUAL_DIRECTION.temperature),
    palette: {
      sky: colorValue(palette.sky, DEFAULT_PALETTE.sky),
      keyLight: colorValue(palette.keyLight, DEFAULT_PALETTE.keyLight),
      fillLight: colorValue(palette.fillLight, DEFAULT_PALETTE.fillLight),
      shadow: colorValue(palette.shadow, DEFAULT_PALETTE.shadow),
      fog: colorValue(palette.fog, DEFAULT_PALETTE.fog),
      waterBias: colorValue(palette.waterBias, DEFAULT_PALETTE.waterBias),
      accent: colorValue(palette.accent, DEFAULT_PALETTE.accent)
    },
    atmosphereFx: {
      masterStrength: numberValue(atmosphereFx.masterStrength, DEFAULT_VISUAL_DIRECTION.atmosphereFx.masterStrength, 0, 1),
      pollen: numberValue(atmosphereFx.pollen, 0, 0, 1),
      vapor: numberValue(atmosphereFx.vapor, 0, 0, 1),
      dust: numberValue(atmosphereFx.dust, 0, 0, 1),
      sand: numberValue(atmosphereFx.sand, 0, 0, 1)
    }
  };
}

export function normalizeMapVisualSemantics(input: unknown): MapVisualSemantics {
  const raw = objectValue(input);
  const wind = objectValue(raw.wind);
  const zones = Array.isArray(raw.zones)
    ? raw.zones.map(normalizeVisualZone).filter((zone): zone is SceneVisualZone => Boolean(zone)).slice(0, MAX_VISUAL_ZONES)
    : [];
  return {
    version: VISUAL_DIRECTION_VERSION,
    zones,
    wind: {
      direction: unitDirection(wind.direction, DEFAULT_MAP_VISUAL_SEMANTICS.wind.direction),
      speed: numberValue(wind.speed, DEFAULT_MAP_VISUAL_SEMANTICS.wind.speed, 0, 2),
      gustStrength: numberValue(wind.gustStrength, DEFAULT_MAP_VISUAL_SEMANTICS.wind.gustStrength, 0, 1),
      gustFrequency: numberValue(wind.gustFrequency, DEFAULT_MAP_VISUAL_SEMANTICS.wind.gustFrequency, 0.01, 2)
    }
  };
}

export function compileVisualDirection(input: VisualDirection): CompiledVisualDirection {
  const direction = normalizeVisualDirection(input);
  const temperature = direction.temperature === 'warm' ? 0.14 : -0.14;
  const mode = direction.contrastMode;
  const timingRecipe = direction.timeOfDay === 'morning'
    ? 'soft-morning'
    : direction.timeOfDay === 'evening'
      ? 'sunset'
      : direction.timeOfDay === 'night'
        ? 'night'
        : 'hard-day';
  if (mode === 'dramatic') {
    return {
      contrastMode: mode,
      lightRig: {
        recipe: direction.timeOfDay === 'night' ? 'night' : direction.timeOfDay === 'evening' ? 'sunset' : 'backlit',
        strength: 1.08,
        warmth: temperature,
        shadowSoftness: 0.2
      },
      colorGrade: { contrast: 1.18, saturation: 1.02, shadowLift: 0.025, temperature, tint: direction.palette.accent },
      surfaceShadowFloor: 0.24,
      palette: direction.palette,
      atmosphereFx: direction.atmosphereFx
    };
  }
  if (mode === 'colored-shadow') {
    return {
      contrastMode: mode,
      lightRig: { recipe: timingRecipe, strength: 1.02, warmth: temperature, shadowSoftness: 0.34 },
      colorGrade: { contrast: 1.12, saturation: 1.08, shadowLift: 0.05, temperature, tint: direction.palette.shadow },
      surfaceShadowFloor: 0.34,
      palette: direction.palette,
      atmosphereFx: direction.atmosphereFx
    };
  }
  return {
    contrastMode: mode,
    lightRig: { recipe: timingRecipe, strength: 1, warmth: temperature, shadowSoftness: 0.42 },
    colorGrade: { contrast: 1.08, saturation: 1.06, shadowLift: 0.07, temperature, tint: direction.palette.accent },
    surfaceShadowFloor: 0.42,
    palette: direction.palette,
    atmosphereFx: direction.atmosphereFx
  };
}

// A plain wall pigment can supply the colour of a generated yard but not
// its paving pattern. Never replace a textured swatch or a tiled brick path.
function canPave(zone: SceneVisualZone) {
  if (zone.coating) return false;
  if (!zone.region || !zone.tags.includes('paving') || zone.intensity <= 0 || Object.values(zone.locks ?? {}).some(Boolean)) return false;
  if (zone.material !== 'cobblestone' && zone.material !== 'brick-paver') return false;
  // The tiled path renderer skips every materialId, including plain colours.
  if (!zone.materialId) return !(zone.material === 'brick-paver' && zone.region.kind === 'path');
  const swatch = getMandalaMaterial(zone.materialId);
  return swatch?.category === '砖石' && swatch.method === '原模型基色';
}

export function isStonePaving(zone: SceneVisualZone): boolean {
  return zone.marking === 'stone-paving' && canPave(zone);
}

export function markAutomaticStonePaving(current: MapVisualSemantics, prior: MapVisualSemantics): MapVisualSemantics | undefined {
  const existing = new Set(prior.zones.map(z => z.id));
  let changed = false;
  const zones = current.zones.map(zone => {
    if (existing.has(zone.id) || zone.marking || !canPave(zone)) return zone;
    changed = true;
    return { ...zone, marking: 'stone-paving' as const };
  });
  return changed ? { ...current, zones } : undefined;
}

function normalizeVisualZone(value: unknown): SceneVisualZone | null {
  const raw = objectValue(value);
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
  if (!id) return null;
  const tags = Array.isArray(raw.tags)
    ? [...new Set(raw.tags.filter((tag): tag is VisualZoneTag => VISUAL_ZONE_TAGS.includes(tag as VisualZoneTag)))].slice(0, 8)
    : [];
  const rawLocks = objectValue(raw.locks);
  const locks = Object.fromEntries(VISUAL_ZONE_FIELDS
    .filter((field) => rawLocks[field] === true)
    .map((field) => [field, true])) as Partial<Record<VisualZoneField, true>>;
  const region = normalizeVisualZoneRegion(raw.region);
  const material = TERRAIN_SURFACE_RECIPES.includes(raw.material as TerrainSurfaceRecipe)
    ? raw.material as TerrainSurfaceRecipe
    : undefined;
  const zone: SceneVisualZone = {
    id,
    tags,
    center: pairValue(raw.center, [0, 0]),
    radius: numberValue(raw.radius, 8, 0.5, 512),
    intensity: numberValue(raw.intensity, 1, 0, 1),
    ...(material && material !== 'default' ? { material } : {}),
    ...(getMandalaMaterial(raw.materialId) || isSiteMaterial(raw.materialId) || roomFinish(raw.materialId)?.surface==='floor'
      ? { materialId: String(raw.materialId) } : {}),
    ...((region?.kind==='polygon' || region?.kind==='path' && material==='asphalt') && tags.includes('paving') && !raw.materialId &&
      typeof raw.coating==='string' && /^#[\da-f]{6}$/i.test(raw.coating) ? {coating:raw.coating} : {}),
    ...(region ? { region } : {}),
    ...(raw.edge==='round' && region && region.kind!=='circle' ? {edge:'round' as const} : {}),
    ...((raw.marking==='ski-cruise'||raw.marking==='ski-sport') && region?.kind==='path' && tags.includes('snow')
      ? {marking:raw.marking} : {}),
    ...(raw.marking==='skate-bowl' && region?.kind==='polygon' ? {marking:'skate-bowl' as const} : {}),
    ...(Object.keys(locks).length > 0 ? { locks } : {})
  };
  if (raw.marking === 'chalk' && region?.kind === 'path' && !zone.materialId &&
      material === 'concrete' && tags.includes('paving')) zone.marking = 'chalk';
  if (raw.marking === 'stone-paving' && canPave(zone)) zone.marking = 'stone-paving';
  return zone;
}

function normalizeVisualZoneRegion(value: unknown): VisualZoneRegion | null {
  const raw = objectValue(value);
  if (raw.kind === 'circle') {
    return {
      kind: 'circle',
      x: numberValue(raw.x, 0, -512, 512),
      z: numberValue(raw.z, 0, -512, 512),
      radius: numberValue(raw.radius, 8, 0.3, 1024)
    };
  }
  if (raw.kind !== 'path' && raw.kind !== 'polygon') return null;
  const minimumPoints = raw.kind === 'path' ? 2 : 3;
  const points = Array.isArray(raw.points)
    ? raw.points.slice(0, 64).filter((point) => (
      Array.isArray(point) && point.length >= 2
      && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))
    ))
      .map((point) => pairValue(point, [0, 0]))
    : [];
  if (points.length < minimumPoints) return null;
  return raw.kind === 'path'
    ? { kind: 'path', points, width: numberValue(raw.width, 4, 0.3, 1024) }
    : { kind: 'polygon', points };
}

export function visualZoneWeight(zone: SceneVisualZone, x: number, z: number, edgeFeather?: number): number {
  const region = zone.region;
  if (!region) {
    const normalizedDistance = Math.hypot(x - zone.center[0], z - zone.center[1]) / Math.max(0.001, zone.radius);
    return (1 - smoothstep(edgeFeather === undefined ? 0.72 : Math.max(0, 1 - edgeFeather / zone.radius), 1, normalizedDistance)) * zone.intensity;
  }
  if (region.kind === 'circle') {
    const normalizedDistance = Math.hypot(x - region.x, z - region.z) / Math.max(0.001, region.radius);
    return (1 - smoothstep(edgeFeather === undefined ? 0.72 : Math.max(0, 1 - edgeFeather / region.radius), 1, normalizedDistance)) * zone.intensity;
  }
  if (region.kind === 'path') {
    const normalizedDistance = distanceToPath(x, z, region.points) / Math.max(0.001, region.width / 2);
    return (1 - smoothstep(edgeFeather === undefined ? 0.72 : Math.max(0, 1 - edgeFeather / (region.width / 2)), 1, normalizedDistance)) * zone.intensity;
  }
  if (!pointInPolygon(x, z, region.points)) return 0;
  const xs = region.points.map((point) => point[0]);
  const zs = region.points.map((point) => point[1]);
  const feather = edgeFeather ?? Math.max(0.2, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 0.08);
  return smoothstep(0, feather, polygonEdgeDistance(x, z, region.points)) * zone.intensity;
}

function distanceToPath(x: number, z: number, points: Array<[number, number]>): number {
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index += 1) {
    distance = Math.min(distance, distanceToSegment(x, z, points[index - 1], points[index]));
  }
  return distance;
}

function polygonEdgeDistance(x: number, z: number, points: Array<[number, number]>): number {
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length; index += 1) {
    distance = Math.min(distance, distanceToSegment(x, z, points[index], points[(index + 1) % points.length]));
  }
  return distance;
}

function distanceToSegment(x: number, z: number, start: [number, number], end: [number, number]): number {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared > 0 ? Math.min(1, Math.max(0, ((x - start[0]) * dx + (z - start[1]) * dz) / lengthSquared)) : 0;
  return Math.hypot(x - (start[0] + dx * t), z - (start[1] + dz * t));
}

function pointInPolygon(x: number, z: number, points: Array<[number, number]>): boolean {
  let inside = false;
  for (let current = 0, previous = points.length - 1; current < points.length; previous = current, current += 1) {
    const [cx, cz] = points[current];
    const [px, pz] = points[previous];
    if ((cz > z) !== (pz > z) && x < (px - cx) * (z - cz) / (pz - cz) + cx) inside = !inside;
  }
  return inside;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const normalized = Math.min(1, Math.max(0, (value - edge0) / Math.max(0.0001, edge1 - edge0)));
  return normalized * normalized * (3 - 2 * normalized);
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function enumValue<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return typeof value === 'string' && values.includes(value as T) ? value as T : fallback;
}

function colorValue(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : fallback));
}

function pairValue(value: unknown, fallback: [number, number]): [number, number] {
  if (!Array.isArray(value) || value.length < 2) return [...fallback];
  return [numberValue(value[0], fallback[0], -512, 512), numberValue(value[1], fallback[1], -512, 512)];
}

function unitDirection(value: unknown, fallback: [number, number]): [number, number] {
  const pair = pairValue(value, fallback);
  const length = Math.hypot(pair[0], pair[1]);
  return length > 0.0001 ? [pair[0] / length, pair[1] / length] : [...fallback];
}
