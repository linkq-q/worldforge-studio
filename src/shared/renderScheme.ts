import { createId } from './map';
import {
  createDefaultRenderAccessPolicy,
  normalizeRenderAccessPolicy,
  normalizeRenderPlan,
  type RenderAccessPolicy,
  type RenderPlan
} from './renderPlan';
import { normalizeColorPalette, type ColorPalette } from './colorPalette';

export interface RenderEnvironmentSettings {
  background: string;
  fogColor: string;
  fogDensity: number;
  hemisphereSkyColor: string;
  hemisphereGroundColor: string;
  hemisphereIntensity: number;
  sunColor: string;
  sunIntensity: number;
  exposure: number;
}

export interface RenderScheme {
  id: string;
  name: string;
  description: string;
  sourcePrompt: string;
  styleTags: string[];
  provider?: string;
  paletteId?: string;
  /** Immutable snapshot keeps exported viewers self-contained if the library entry is later removed. */
  paletteSnapshot?: ColorPalette;
  renderPlan?: RenderPlan;
  accessPolicy: RenderAccessPolicy;
  schemaVersion: 1;
  kind: 'builtin' | 'custom';
  settings: RenderEnvironmentSettings;
  createdAt: number;
  updatedAt: number;
}

export interface RenderSuggestion {
  baseSchemeId: string;
  settings: Partial<RenderScheme['settings']>;
  styleTags: string[];
  explanation: string;
  plan: RenderPlan;
}

export const INDOOR_RENDER_SCHEME_ID = 'render-indoor-neutral';

const DAYLIGHT_ID = 'render-manduck-daylight';

// Use the farm's panorama and warm light. Keep the authored
// ground and model palette, including in scenes dominated by pale materials.
export const MANDUCK_DAYLIGHT = builtinScheme(DAYLIGHT_ID, '晴空暖日',
  '暖日、蓝天和柔和的遮阴。保留场地和道具原来的配色。', {
    background: '#79b8dc',
    fogColor: '#bad6df',
    fogDensity: .0002,
    hemisphereSkyColor: '#f3f1fb',
    hemisphereGroundColor: '#ad9891',
    hemisphereIntensity: 3.1,
    sunColor: '#ffdf9c',
    sunIntensity: 3.32,
    exposure: 1
  }, {
    version: 2, baseSchemeId: DAYLIGHT_ID,
    modules: [
      { id:'environment.hdri', params:{ texture:'farm-clouds-blue-4k-v8.png', backgroundVisibility:'visible',
        rotation:24, exposure:.93, saturation:.94, intensity:1, useAsEnvironment:'off', environmentIntensity:0 } },
      { id:'runtime.surface-style', params:{mode:'pbr'} },
      { id:'runtime.light-rig', params:{recipe:'neutral',strength:1, warmth:.06, shadowSoftness:.55} },
      { id:'runtime.color-grade', params:{recipe:'neutral', contrast:1.03, saturation:1.04, shadowLift:.012} },
      { id:'runtime.post-quality', params:{bloom:'off',ssao:'soft'} },
      { id:'runtime.underwater', params:{mode:'clear'} }
    ]
  });

// Same saved farm day as the game, with the map's own paving. The game
// restores the exact sun colour after light-rig warmth, so keep it neutral here.
const FARM_ID = 'render-manduck-farm';
export const MANDUCK_FARM = builtinScheme(FARM_ID, '农庄日光',
  '沿用农庄的云天、日光、水面和草地设置，保留本图铺装。', {
    background: '#4FBDE2',
    fogColor: '#91C9D6',
    fogDensity: 0.0002,
    hemisphereSkyColor: '#F2E3EA',
    hemisphereGroundColor: '#917E8D',
    hemisphereIntensity: 3.98,
    sunColor: '#FECC7C',
    sunIntensity: 7.01,
    exposure: 1.05
  }, {
    version: 2, baseSchemeId: FARM_ID,
    modules: [
      {id: 'runtime.light-rig', params: {recipe: 'neutral', strength: 1, warmth: 0, shadowSoftness: 0.55}},
      {id: 'runtime.color-grade', params: {recipe: 'neutral', temperature: 0, contrast: 1.03, saturation: 1.06, shadowLift: 0.02,
        tint: '#FFFFFF'}},
      {key: 'pond-calm-reflection', id: 'runtime.water-style', scope: {target: 'water', tag: 'water'},
        params: {recipe: 'stylized', opacity: 0.95, color: '#32ACCE', shallowColor: '#68CCDF', depthColor: '#259BC7',
        waveStrength: 0.32, waveSpeed: 0.22, foamStrength: 0.26, foamColor: '#FFFFFF', waveScale: 0.7, waveDirection: 28,
        waveSharpness: 2.3, shoreFoamWidth: 0.045, shoreWaveRange: 0.42, shoreWaveFrequency: 5.5, shoreWaveWidth: 0.2,
        shoreWaveBreakup: 0.26, environmentReflectionStrength: 0.05, environmentReflectionExposure: 0.35}},
      {id: 'runtime.grass-style', params: {rootColor: '#4A8F62', tipColor: '#94B977', paletteVariation: 0.1, bands: '3',
        bladeHeight: 0.88, bladeWidth: 0.32, windStrength: 0.05, windAngle: 14, normalFlatten: 0.55, rootDarken: 0.9,
        gradientBias: 0.75, cellSize: 1.2, fadeStart: 72, fadeEnd: 140, maxInstances: 15000, groundTint: 'on',
        groundColor: '#93B762', groundTintStrength: 0.1}},
      {id: 'runtime.post-quality', params: {bloom: 'off', ssao: 'soft'}},
      {id: 'environment.hdri', params: {texture: 'farm-clouds-blue-4k-v8.png', backgroundVisibility: 'visible', rotation: 24,
        exposure: 1, saturation: 1, intensity: 1, tint: '#FFF1D8', tintStrength: 0, environmentIntensity: 0,
        useAsEnvironment: 'off'}},
      {id: 'runtime.terrain-materials', params: {detailStrength: 0.12, soilRecipe: 'dry', sandRecipe: 'beach',
        compactedEarthColor: '#F6DBA3', roadDetailStrength: 0.08, roadTextureScale: 1}},
      { id:'runtime.underwater', params:{mode:'clear'} }
    ]
  });

export const BUILTIN_RENDER_SCHEMES: readonly RenderScheme[] = [
  builtinScheme('render-runtime-sketch-mist', '淡彩素描晨雾', '程序化交叉排线与柔和晨雾，保留少量原始色彩。', {
    background: '#c9d2cf',
    fogColor: '#d7ddd8',
    fogDensity: 0.019,
    hemisphereSkyColor: '#e8efec',
    hemisphereGroundColor: '#555b55',
    hemisphereIntensity: 1.2,
    sunColor: '#f5e8cf',
    sunIntensity: 1.55,
    exposure: 0.93
  }, {
    version: 1,
    baseSchemeId: 'render-runtime-sketch-mist',
    modules: [
      {
        id: 'runtime.outline-style',
        params: {
          mode: 'ink',
          strength: 0.9,
          width: 1.35,
          color: '#34363d',
          noiseStrength: 0.16,
          strokeVariation: 0.45
        }
      },
      {
        id: 'runtime.presentation-style',
        params: {
          mode: 'sketch',
          coordinateSpace: 'world',
          worldScale: 3.5,
          strength: 0.72,
          hatchSpacing: 7,
          hatchAngle: 35,
          lineWidth: 0.16,
          jitter: 0.18,
          colorMode: 'color',
          toneStrength: 0.5,
          darkFill: 0.4,
          break: 0.1,
          lineColor: '#34363d',
          paperColor: '#f4f0e6',
          paperStrength: 0.12,
          paperScale: 2,
          paperTint: '#f4f0e6'
        }
      }
    ]
  }),
  builtinScheme('render-runtime-comic-print', '套色漫画', '共享轮廓、克制网点和轻微套印偏移组成的印刷漫画效果。', {
    background: '#d5d0c2',
    fogColor: '#d5d0c2',
    fogDensity: 0.004,
    hemisphereSkyColor: '#fff5df',
    hemisphereGroundColor: '#4a443c',
    hemisphereIntensity: 1.45,
    sunColor: '#ffe2a3',
    sunIntensity: 2.6,
    exposure: 0.98
  }, {
    version: 1,
    baseSchemeId: 'render-runtime-comic-print',
    modules: [
      {
        id: 'runtime.surface-style',
        params: { mode: 'cel', bands: 4, rampStrength: 0.84, transitionSoftness: 0.14 }
      },
      {
        id: 'runtime.outline-style',
        params: { mode: 'clean', strength: 1, width: 1.25, color: '#17131c' }
      },
      {
        id: 'runtime.presentation-style',
        params: { mode: 'comic-print' }
      }
    ]
  }),
  builtinScheme(INDOOR_RENDER_SCHEME_ID, '室内中性 PBR', '无全局雾，以窗光、室内灯具、环境反射和柔和接触阴影表现材质。', {
    background: '#c8d1d6',
    fogColor: '#c8d1d6',
    fogDensity: 0,
    hemisphereSkyColor: '#d9e3e8',
    hemisphereGroundColor: '#514941',
    hemisphereIntensity: 0.82,
    sunColor: '#fff0d5',
    sunIntensity: 1.15,
    exposure: 0.98
  }, {
    version: 2,
    baseSchemeId: INDOOR_RENDER_SCHEME_ID,
    modules: [
      { id: 'atmosphere.fog', params: { density: 0 } },
      { id: 'runtime.surface-style', params: { mode: 'pbr' } },
      { id: 'runtime.light-rig', params: { recipe: 'interior-daylight' } },
      { id: 'runtime.post-quality', params: { bloom: 'off', ssao: 'soft' } }
    ]
  }),
  MANDUCK_DAYLIGHT,
  MANDUCK_FARM
];

export function createRenderScheme(input: Partial<RenderScheme>): RenderScheme {
  const now = Date.now();
  return normalizeRenderScheme({
    ...input,
    id: createId('render'),
    kind: 'custom',
    createdAt: now,
    updatedAt: now
  });
}

export function normalizeRenderScheme(input: Partial<RenderScheme>): RenderScheme {
  const fallback = BUILTIN_RENDER_SCHEMES[0]?.settings ?? defaultSettings();
  const now = Date.now();
  const accessPolicy = normalizeRenderAccessPolicy(input.accessPolicy);
  return {
    id: cleanText(input.id, createId('render'), 80),
    name: cleanText(input.name, '未命名渲染方案', 48),
    description: cleanText(input.description, '', 160),
    sourcePrompt: cleanText(input.sourcePrompt, '', 1000),
    styleTags: normalizeStyleTags(input.styleTags),
    provider: cleanText(input.provider, '', 40) || undefined,
    paletteId: cleanText(input.paletteId, '', 80) || safePalette(input.paletteSnapshot)?.id,
    paletteSnapshot: safePalette(input.paletteSnapshot),
    renderPlan: safeRenderPlan(input.renderPlan),
    accessPolicy,
    schemaVersion: 1,
    kind: input.kind === 'builtin' ? 'builtin' : 'custom',
    settings: normalizeSettings(input.settings, fallback),
    createdAt: finiteNumber(input.createdAt, now),
    updatedAt: finiteNumber(input.updatedAt, now)
  };
}

function safePalette(value: unknown): ColorPalette | undefined {
  if (!value || typeof value !== 'object') return undefined;
  try {
    return normalizeColorPalette(value as Partial<ColorPalette>);
  } catch {
    return undefined;
  }
}

function safeRenderPlan(value: unknown): RenderPlan | undefined {
  if (value === undefined) return undefined;
  try {
    return normalizeRenderPlan(value);
  } catch {
    return undefined;
  }
}

function builtinScheme(
  id: string,
  name: string,
  description: string,
  settings: RenderEnvironmentSettings,
  renderPlan?: RenderPlan
): RenderScheme {
  return {
    id,
    name,
    description,
    sourcePrompt: '',
    styleTags: [],
    renderPlan,
    accessPolicy: createDefaultRenderAccessPolicy(),
    schemaVersion: 1,
    kind: 'builtin',
    settings,
    createdAt: 0,
    updatedAt: 0
  };
}

function normalizeSettings(
  input: Partial<RenderEnvironmentSettings> | undefined,
  fallback: RenderEnvironmentSettings
): RenderEnvironmentSettings {
  return {
    background: color(input?.background, fallback.background),
    fogColor: color(input?.fogColor, fallback.fogColor),
    fogDensity: clamp(finiteNumber(input?.fogDensity, fallback.fogDensity), 0, 0.08),
    hemisphereSkyColor: color(input?.hemisphereSkyColor, fallback.hemisphereSkyColor),
    hemisphereGroundColor: color(input?.hemisphereGroundColor, fallback.hemisphereGroundColor),
    hemisphereIntensity: clamp(finiteNumber(input?.hemisphereIntensity, fallback.hemisphereIntensity), 0, 8),
    sunColor: color(input?.sunColor, fallback.sunColor),
    sunIntensity: clamp(finiteNumber(input?.sunIntensity, fallback.sunIntensity), 0, 12),
    exposure: clamp(finiteNumber(input?.exposure, fallback.exposure), 0.2, 3)
  };
}

function defaultSettings(): RenderEnvironmentSettings {
  return {
    background: '#9cc7d5',
    fogColor: '#9cc7d5',
    fogDensity: 0.004,
    hemisphereSkyColor: '#eaf6ff',
    hemisphereGroundColor: '#30382f',
    hemisphereIntensity: 1.6,
    sunColor: '#fff0ce',
    sunIntensity: 2.5,
    exposure: 1
  };
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function cleanText(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : fallback;
}

function normalizeStyleTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.trim().slice(0, 24))
    .filter(Boolean))]
    .slice(0, 8);
}

function finiteNumber(value: unknown, fallback: number): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
