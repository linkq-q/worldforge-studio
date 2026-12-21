import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { PlanarReflectionPass, type PlanarReflectionSurface } from '@voxel-studio/render-runtime';
import {
  ARTISTIC_OUTLINE_PRESETS,
  createBoundaryIdPass,
  createCurvatureEdgePass,
  createEdgeMaskPass,
  createInkEdgePass
} from '@voxel-studio/render-runtime/outline';
import {
  COMIC_LOOK_PRESETS,
  GlobalBloomPass,
  SharedSSAOPass,
  createComicPrintPass,
  createPaperTexturePass,
  createSketchHatchPass,
  createToneMapPass,
  createExponentialFogPass,
  createUnderwaterPass
} from '@voxel-studio/render-runtime/postprocess';
import { WaterSurface, WaterfallSurface, WaterSceneCapture, OceanBreakers } from '@voxel-studio/render-runtime/environment';
import { applyMaterialSurfaceBinding, createEffectRuntime } from '@voxel-studio/render-runtime/effects';
import { applyRenderPlanWaterBaseState, DEFAULT_WATER_STATE } from './defaultWaterState';
import { compileEffectRecipeLayers } from './effectRecipeCompiler';
import {
  bindDistanceFogDepth,
  configureWaterReflection,
  createWaterDetailTexture,
  syncWaterSurfaceLight,
  configureDistanceFogPass,
  distanceAtFogOpacity,
  shouldUseSceneDepthForWater,
  shouldUseStructuredWaterMaterialDetail,
  syncWaterSurfaceEnvironment,
  syncWaterSurfaceOcean,
  syncWaterSurfaceShore,
  type WaterOceanTerrainBinding,
  type WaterShoreBinding
} from './renderEnvironmentBridge';
import { createComposerRenderTarget } from './renderOutputPipeline';
import { RenderFrameCoordinator, type RenderPrePassResources } from './renderFrameCoordinator';
import { isNormalDepthPrePassMesh } from './renderPrePassPolicy';
import {
  DEFAULT_UNDERWATER_WAVE_PROFILE,
  advanceUnderwaterBlend,
  bindUnderwaterDepth,
  configureUnderwaterPass,
  isInsideUnderwaterShoreMask,
  underwaterSurfaceLevel,
  underwaterWaveProfileFromUniforms,
  type UnderwaterWaveProfile
} from './underwaterRuntime';
import type { VolumetricLightRuntime } from './volumetricLightRuntime';
import { OutdoorSunShaftPass } from './outdoorSunShaftPass';
import type {
  RuntimeColorGrade,
  RuntimeEffectRecipe,
  RuntimeMaterialTheme,
  RuntimeOutlineStyle,
  RuntimePostQuality,
  RuntimeUnderwaterStyle,
  RuntimeWaterStyle,
  RuntimePresentationStyle
} from '../shared/renderPlan';

const NORMAL_PREPASS_LAYER = 29;
const _waterWorldPosition = new THREE.Vector3();
const _underwaterBounds = new THREE.Box3();
const _underwaterRay = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));

interface MaterialBaseline {
  material: THREE.Material;
  color?: THREE.Color;
  roughness?: number;
  metalness?: number;
}

interface WaterBinding {
  mesh: THREE.Mesh;
  originalMaterial: THREE.Material | THREE.Material[];
  surface: WaterSurface | WaterfallSurface;
  usesSceneDepth: boolean;
  breakers?: OceanBreakers;
}

interface WaterReflectionGroup extends PlanarReflectionSurface {
  members: Array<{ mesh: THREE.Mesh; surface: WaterSurface }>;
}

type InteractiveWaterSurface = WaterSurface & {
  setRippleDecalParams(params: Record<string, unknown>): void;
  addRippleDecalPoint(x: number, z: number): number;
  addShallowWaterImpulse(x: number, z: number, strength?: number, radius?: number): boolean;
};

export class RenderRuntimeAdapter {
  private readonly composer: EffectComposer;
  private readonly frameCoordinator: RenderFrameCoordinator;
  private readonly normalTarget: THREE.WebGLRenderTarget;
  private readonly edgeTarget: THREE.WebGLRenderTarget;
  private readonly boundaryTarget: THREE.WebGLRenderTarget;
  private readonly normalMaterial = new THREE.MeshNormalMaterial();
  private readonly boundaryPass = createBoundaryIdPass();
  private readonly edgePass = createEdgeMaskPass();
  private readonly curvaturePass: ReturnType<typeof createCurvatureEdgePass>;
  private readonly inkPass: ReturnType<typeof createInkEdgePass>;
  private readonly paperPass = createPaperTexturePass({ strength: 0.12, scale: 2 });
  private readonly comicPass = createComicPrintPass();
  private readonly sketchPass = createSketchHatchPass();
  private readonly toneMapPass = createToneMapPass();
  private readonly fogPass = createExponentialFogPass();
  private readonly underwaterPass = createUnderwaterPass();
  private readonly ssaoPass: SharedSSAOPass;
  private readonly bloomPass = new GlobalBloomPass(new THREE.Vector2(1, 1), 0.4, 0.35, 0.82);
  private readonly effectRuntime = createEffectRuntime().runtime;
  private fogDensity = 0;
  private underwaterMode: RuntimeUnderwaterStyle['mode'] = 'off';
  private underwaterBlend = 0;
  private underwaterWaterLevel = 0;
  private underwaterWaveProfile: UnderwaterWaveProfile = { ...DEFAULT_UNDERWATER_WAVE_PROFILE };
  private underwaterPassActive = false;
  private readonly materialBaselines = new Map<THREE.Material, MaterialBaseline>();
  private readonly waterBindings: WaterBinding[] = [];
  private waterDetailTexture: THREE.DataTexture | null = null;
  private waterSceneCapture: WaterSceneCapture | null = null;
  private waterReflection: PlanarReflectionPass | null = null;
  private waterReflectionGroups: WaterReflectionGroup[] = [];
  private waterReflectionSurfaces: WaterReflectionGroup[] = [];
  private readonly waterReflectionExclusions: THREE.Object3D[] = [];
  private waterReflectionElapsed = 0;
  private readonly waterReflectionFrustum = new THREE.Frustum();
  private readonly waterReflectionProjection = new THREE.Matrix4();
  private readonly waterInteractionAt = new Map<string, number>();
  private contentRoot: THREE.Object3D | null = null;
  private modelsRoot: THREE.Object3D | null = null;
  private restoreMaterialEffects: (() => void) | null = null;
  private syncMaterialEnvironment: ((
    environmentMap: THREE.Texture | null,
    waterEnvironmentMap: THREE.Texture | null
  ) => void) | null = null;
  private waterEnvironmentMap: THREE.Texture | null = null;
  private pendingDeltaTime = 0;
  private pendingElapsedSeconds = 0;
  private width = 1;
  private height = 1;
  private pixelRatio = 0;
  private postProcessingBypassed = false;
  private volumetricLight: VolumetricLightRuntime | null = null;
  private readonly outdoorSunPass = new OutdoorSunShaftPass();
  private outdoorSun: THREE.DirectionalLight | null = null;

  applyOutdoorLighting(sun: THREE.DirectionalLight | null, haze = 0, quality = 1): void {
    this.outdoorSun = sun;
    this.outdoorSunPass.apply(sun ? haze : 0, sun ? quality : 1);
    this.frameCoordinator.setPassEnabled('outdoorSun', Boolean(sun) && (haze > 0 || quality >= 2));
  }

  disposeOutdoorLighting(): void { this.outdoorSunPass.dispose(); }

  setVolumetricLight(runtime: VolumetricLightRuntime): void {
    this.volumetricLight = runtime;
  }

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera
  ) {
    this.curvaturePass = createCurvatureEdgePass(renderer);
    this.inkPass = createInkEdgePass(renderer);
    this.ssaoPass = new SharedSSAOPass(scene, camera, 1, 1, 16);
    this.normalTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthTexture: new THREE.DepthTexture(1, 1)
    });
    this.normalTarget.texture.colorSpace = THREE.NoColorSpace;
    this.edgeTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat
    });
    this.edgeTarget.texture.colorSpace = THREE.NoColorSpace;
    this.boundaryTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false
    });
    this.boundaryTarget.texture.colorSpace = THREE.NoColorSpace;
    this.boundaryTarget.texture.generateMipmaps = false;

    this.composer = new EffectComposer(renderer, createComposerRenderTarget());
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.frameCoordinator = new RenderFrameCoordinator({
      renderer,
      scene,
      camera,
      composer: this.composer,
      needsPrePass: () => this.needsPrePass(),
      needsWaterSceneColor: () => this.waterSceneCapture !== null,
      captureWaterSceneColor: () => this.waterSceneCapture?.render(this.camera),
      producePrePass: () => this.producePrePass(),
      updateWater: (deltaTime, depthTexture) => this.updateWater(deltaTime, depthTexture)
    });
    this.frameCoordinator.registerPass(new RenderPass(scene, camera), 'scene', 0, true);
    this.frameCoordinator.registerPass(this.ssaoPass, 'ssao', 10, false);
    this.frameCoordinator.registerPass(this.outdoorSunPass, 'outdoorSun', 19, false);
    this.frameCoordinator.registerPass(this.toneMapPass, 'toneMap', 20, false);
    // Stylization stays last so bloom cannot soften finished ink/sketch lines.
    this.frameCoordinator.registerPass(this.bloomPass, 'bloom', 30, false);
    this.frameCoordinator.registerPass(this.curvaturePass, 'curvature', 40, false);
    this.frameCoordinator.registerPass(this.inkPass, 'ink', 41, false);
    this.frameCoordinator.registerPass(this.paperPass, 'paper', 50, false);
    this.frameCoordinator.registerPass(this.comicPass, 'comic', 51, false);
    this.frameCoordinator.registerPass(this.sketchPass, 'sketch', 52, false);
    // Fog is last so water, outlines and presentation effects share one depth fade.
    this.frameCoordinator.registerPass(this.fogPass, 'fog', 60, false);
    this.frameCoordinator.registerPass(this.underwaterPass, 'underwater', 70, false);
    this.frameCoordinator.registerPass(new OutputPass(), 'output', 100, true);
    this.frameCoordinator.syncPasses();
    this.setNumber(this.toneMapPass, 'uLUTStrength', 0);
    this.applyOutline({ mode: 'none', params: {} });
    this.applyPresentation({ mode: 'none', sketch: {}, paper: {}, comic: {} });
  }

  setSceneRoots(
    contentRoot: THREE.Object3D | null,
    modelsRoot: THREE.Object3D | null,
    materialRuntime?: {
      restore: () => void;
      syncEnvironment: (
        environmentMap: THREE.Texture | null,
        waterEnvironmentMap: THREE.Texture | null
      ) => void;
    }
  ): void {
    if (this.modelsRoot && this.modelsRoot !== modelsRoot) this.resetScopedCapabilities();
    const sceneChanged = this.contentRoot !== contentRoot;
    if (sceneChanged) this.resetUnderwaterState();
    this.contentRoot = contentRoot;
    this.modelsRoot = modelsRoot;
    this.restoreMaterialEffects = materialRuntime?.restore ?? null;
    this.syncMaterialEnvironment = materialRuntime?.syncEnvironment ?? null;
    this.syncMaterialEnvironment?.(this.scene.environment, this.waterEnvironmentMap);
    if (sceneChanged && contentRoot) this.frameCoordinator.notifySceneLoaded();
  }

  // Game's saved farm split tone, after LUT tint but before OutputPass.
  // Bake the two fixed linear-light gains. Never stack them on a scheme switch.
  private farmGrade?: { original: string; graded: string };
  private setFarmGrade(active: boolean) {
    const material = this.toneMapPass.material;
    if (!material?.fragmentShader || active === !!this.farmGrade) return;
    if (this.farmGrade) {
      const { original, graded } = this.farmGrade;
      this.farmGrade = undefined;
      if (material.fragmentShader !== graded) return;
      material.fragmentShader = original;
    } else {
      const original = material.fragmentShader;
      if (!original.includes('color *= uTint;')) return;
      // #E3CFF2 at 14% in shadows, #FFF0CE at 22% in highlights.
      const graded = original.replace('color *= uTint;', `color *= uTint;
        float farmHighlight = smoothstep(0.3, 0.7, dot(color, vec3(0.2126, 0.7152, 0.0722)));
        color *= mix(vec3(0.9675412, 0.9473545, 0.9843092), vec3(1.0), farmHighlight);
        color *= mix(vec3(1.0), vec3(1.0000000, 0.9717008, 0.9157854), farmHighlight);`)
        .replace('vec4(clamp(color, 0.0, 1.0), 1.0)', 'vec4(max(color, vec3(0.0)), 1.0)');
      material.fragmentShader = graded;
      this.farmGrade = { original, graded };
    }
    material.needsUpdate = true;
  }

  applyColorGrade(grade: RuntimeColorGrade & { farm?: boolean }): void {
    this.setFarmGrade(grade.farm === true);
    const recipes: Record<RuntimeColorGrade['recipe'], {
      temperature: number;
      contrast: number;
      saturation: number;
      shadowLift: number;
      tint: string;
    }> = {
      neutral: { temperature: 0, contrast: 1, saturation: 1, shadowLift: 0, tint: '#ffffff' },
      warm: { temperature: 0.35, contrast: 1.04, saturation: 1.05, shadowLift: 0.02, tint: '#fff4e5' },
      cool: { temperature: -0.3, contrast: 1.02, saturation: 0.92, shadowLift: 0.025, tint: '#e9f3ff' },
      misty: { temperature: -0.12, contrast: 0.82, saturation: 0.72, shadowLift: 0.1, tint: '#f0f5f2' },
      cinematic: { temperature: 0.08, contrast: 1.22, saturation: 0.92, shadowLift: 0.015, tint: '#fff7ed' },
      pastel: { temperature: 0.1, contrast: 0.82, saturation: 0.78, shadowLift: 0.08, tint: '#fff8f3' }
    };
    const preset = recipes[grade.recipe];
    const temperature = grade.temperature ?? preset.temperature;
    const tint = new THREE.Color(grade.tint ?? preset.tint);
    tint.multiply(temperatureTint(temperature));
    const neutral = grade.recipe === 'neutral'
      && grade.temperature === undefined
      && grade.contrast === undefined
      && grade.saturation === undefined
      && grade.shadowLift === undefined
      && grade.tint === undefined;
    this.frameCoordinator.setPassEnabled('toneMap', !neutral);
    this.setNumber(this.toneMapPass, 'uLUTStrength', 0);
    this.setNumber(this.toneMapPass, 'uContrast', grade.contrast ?? preset.contrast);
    this.setNumber(this.toneMapPass, 'uSaturation', grade.saturation ?? preset.saturation);
    this.setNumber(this.toneMapPass, 'uBrightness', grade.shadowLift ?? preset.shadowLift);
    this.setVector3(this.toneMapPass, 'uTint', tint.r, tint.g, tint.b);
  }

  applyPostQuality(quality: RuntimePostQuality): void {
    this.frameCoordinator.setPassEnabled('ssao', quality.ssao !== 'off');
    if (this.ssaoPass.enabled) {
      this.ssaoPass.kernelRadius = quality.ssao === 'strong' ? 1.25 : 0.75;
      this.ssaoPass.minDistance = 0.02;
      this.ssaoPass.maxDistance = this.ssaoPass.kernelRadius;
      this.ssaoPass.strength = quality.ssao === 'strong' ? 0.6 : 0.35;
    }
    this.frameCoordinator.setPassEnabled('bloom', quality.bloom !== 'off');
    this.bloomPass.strength = quality.bloomStrength
      ?? (quality.bloom === 'strong' ? 0.85 : quality.bloom === 'soft' ? 0.38 : 0);
    this.bloomPass.radius = quality.bloom === 'strong' ? 0.55 : 0.32;
    this.bloomPass.threshold = quality.bloom === 'strong' ? 0.72 : 0.86;
  }

  applyUnderwater(style: RuntimeUnderwaterStyle): void {
    this.underwaterMode = style.mode;
    configureUnderwaterPass(this.underwaterPass, style);
    if (style.mode !== 'off') return;
    this.underwaterBlend = 0;
    this.setUnderwaterPassActive(false);
  }

  isUnderwaterEnabled(): boolean {
    return this.underwaterMode !== 'off';
  }

  private resetUnderwaterState(): void {
    this.underwaterBlend = 0;
    this.underwaterWaterLevel = 0;
    this.setUnderwaterPassActive(false);
  }

  getPerformanceStats() {
    return this.frameCoordinator.getStats();
  }

  setDebugPassEnabled(id: string, enabled: boolean): void {
    this.frameCoordinator.setPassEnabled(id, enabled);
  }

  /** Draws the lit scene directly so artists can separate lighting from post effects. */
  setPostProcessingBypassed(bypassed: boolean): void {
    this.postProcessingBypassed = bypassed;
  }

  applyDistanceFog(color: string, density: number): void {
    this.fogDensity = Math.max(0, Number.isFinite(density) ? density : 0);
    configureDistanceFogPass(this.fogPass, color, density);
    this.frameCoordinator.setPassEnabled('fog', this.fogPass.enabled);
  }

  getContentVisibilityDistance(): number {
    return Math.min(this.camera.far, distanceAtFogOpacity(this.fogDensity));
  }

  syncEnvironment(
    environmentMap: THREE.Texture | null = this.scene.environment,
    waterEnvironmentMap: THREE.Texture | null = this.waterEnvironmentMap
  ): void {
    this.waterEnvironmentMap = waterEnvironmentMap;
    this.waterReflection?.forceUpdate();
    this.syncMaterialEnvironment?.(environmentMap, waterEnvironmentMap);
    // Shared primitive batches carry their tag base recipe on the material,
    // rather than on a per-node mesh, so HDRI changes need this parallel sync.
    this.modelsRoot?.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        const binding = material.userData.worldforgeMaterialSurfaceBinding;
        if (binding && typeof binding === 'object') {
          applyMaterialSurfaceBinding(material, binding as Record<string, unknown>, environmentMap);
        }
      }
    });
    for (const binding of this.waterBindings) {
      if (!(binding.surface instanceof WaterSurface)) continue;
      syncWaterSurfaceEnvironment(binding.surface, waterEnvironmentMap);
    }
  }

  addWaterInteraction(waterBodyId: string, x: number, z: number, elapsedSeconds: number): void {
    this.addWaterRipple(waterBodyId, x, z, elapsedSeconds, 0.24, {
      radius: 0.72,
      speed: 1.35,
      width: 0.13,
      strength: 0.7,
      lifetime: 1.25,
      normalStrength: 0.42
    }, true);
  }

  addRainRipple(waterBodyId: string, x: number, z: number, elapsedSeconds: number): void {
    this.addWaterRipple(waterBodyId, x, z, elapsedSeconds, 0.14, {
      radius: 0.42,
      frequency: 10,
      speed: 1.6,
      width: 0.1,
      strength: 0.58,
      lifetime: 0.9,
      normalStrength: 0.32
    });
  }

  private addWaterRipple(
    waterBodyId: string,
    x: number,
    z: number,
    elapsedSeconds: number,
    cooldown: number,
    params: Record<string, unknown>,
    simulateShallowWater = false
  ): void {
    const interactionKey = `${waterBodyId}:${simulateShallowWater ? 'interaction' : 'rain'}`;
    const last = this.waterInteractionAt.get(interactionKey) ?? -Infinity;
    if (elapsedSeconds - last < cooldown) return;
    const binding = this.waterBindings.find((candidate) => (
      candidate.mesh.userData.waterBodyId === waterBodyId
      || (Array.isArray(candidate.mesh.userData.waterBodyIds)
        && candidate.mesh.userData.waterBodyIds.includes(waterBodyId))
    ));
    if (!binding || !(binding.surface instanceof WaterSurface)) return;
    const surface = binding.surface as InteractiveWaterSurface;
    surface.setRippleDecalParams({
      enabled: true,
      ...params
    });
    surface.addRippleDecalPoint(x, z);
    if (simulateShallowWater) surface.addShallowWaterImpulse(x, z, 0.08, 0.9);
    this.waterInteractionAt.set(interactionKey, elapsedSeconds);
  }

  applyScopedCapabilities(
    materialThemes: RuntimeMaterialTheme[],
    waterStyles: RuntimeWaterStyle[],
    effects: RuntimeEffectRecipe[]
  ): void {
    this.resetScopedCapabilities();
    if (!this.modelsRoot) return;
    for (const theme of materialThemes) this.applyMaterialTheme(theme);
    this.applyWaterStyles(waterStyles);
    this.applyWaterReflection();
    this.applyEffectRecipes(effects);
  }

  resetScopedCapabilities(): void {
    if (this.waterReflection) {
      this.frameCoordinator.setPlanarReflectionPass(null);
      this.waterReflection.dispose();
      this.waterReflection = null;
      this.waterReflectionGroups = [];
      this.waterReflectionSurfaces = [];
      this.waterReflectionExclusions.length = 0;
    }
    this.waterInteractionAt.clear();
    for (const binding of this.waterBindings.splice(0)) {
      binding.breakers?.dispose();
      binding.mesh.material = binding.originalMaterial;
      binding.surface.dispose();
      if (binding.mesh.userData.waterShore?.depthTexture) delete binding.mesh.userData.isWaterRefractionBody;
    }
    this.waterDetailTexture?.dispose();
    this.waterDetailTexture = null;
    this.waterSceneCapture?.dispose();
    this.waterSceneCapture = null;
    for (const baseline of this.materialBaselines.values()) {
      const material = baseline.material as THREE.MeshStandardMaterial;
      if (baseline.color && material.color) material.color.copy(baseline.color);
      if (baseline.roughness !== undefined && 'roughness' in material) material.roughness = baseline.roughness;
      if (baseline.metalness !== undefined && 'metalness' in material) material.metalness = baseline.metalness;
      material.needsUpdate = true;
    }
    this.materialBaselines.clear();
    if (this.modelsRoot) {
      this.effectRuntime.removeFromObject3D(this.modelsRoot);
      this.restoreMaterialEffects?.();
    }
  }

  tick(deltaTime: number, elapsedSeconds: number, waterLevel: number | null = null): void {
    if (this.waterReflection) this.waterReflectionElapsed += deltaTime;
    this.pendingDeltaTime = deltaTime;
    this.pendingElapsedSeconds = elapsedSeconds;
    if (this.underwaterMode === 'off' || waterLevel === null) {
      this.resetUnderwaterState();
    } else {
      this.underwaterWaterLevel = waterLevel;
      this.underwaterWaveProfile = this.resolveUnderwaterWaveProfile(waterLevel);
      const movingWaterLevel = underwaterSurfaceLevel(
        waterLevel,
        this.camera.position.x,
        this.camera.position.z,
        elapsedSeconds,
        this.underwaterWaveProfile
      );
      this.underwaterBlend = advanceUnderwaterBlend(
        this.underwaterBlend,
        movingWaterLevel,
        this.camera.position.y,
        deltaTime
      );
    }
    this.setUnderwaterPassActive(this.underwaterBlend > 0);
    if (this.modelsRoot) {
      this.effectRuntime.updateRuntimeUniforms(this.modelsRoot, {
        uTime: elapsedSeconds,
        uChargeLevel: 1
      });
    }
  }

  applyOutline(style: RuntimeOutlineStyle): void {
    const preset = {
      ...(ARTISTIC_OUTLINE_PRESETS[style.mode] ?? ARTISTIC_OUTLINE_PRESETS.none),
      ...outlineOverrides(style.params)
    };

    this.frameCoordinator.setPassEnabled('ink', style.mode === 'clean' || style.mode === 'ink' || style.mode === 'echo');
    this.frameCoordinator.setPassEnabled('curvature', style.mode === 'curvature');
    this.setEdgeMaskValues(preset);
    this.setInkValues(preset);
    this.setCurvatureValues(preset);
    this.setOutlineDistanceValues(style.params.fadeStart ?? 120, style.params.fadeEnd ?? 260);
  }

  applyPresentation(style: RuntimePresentationStyle): void {
    const sketchEnabled = style.mode === 'sketch';
    const comicId = style.mode === 'comic-clean'
      ? 'clean'
      : style.mode === 'comic-print'
        ? 'print'
        : null;

    this.frameCoordinator.setPassEnabled('sketch', sketchEnabled);
    this.frameCoordinator.setPassEnabled('paper', sketchEnabled);
    this.frameCoordinator.setPassEnabled('comic', comicId !== null);

    if (sketchEnabled) {
      const params = style.sketch;
      this.setNumber(this.sketchPass, 'uHatchSpaceMode', params.coordinateSpace === 'screen' ? 0 : 1);
      this.setNumber(this.sketchPass, 'uWorldScale', params.worldScale);
      this.setNumber(this.sketchPass, 'uStrength', params.strength);
      this.setNumber(this.sketchPass, 'uHatchSpacing', params.hatchSpacing);
      this.setNumber(this.sketchPass, 'uHatchAngle', degrees(params.hatchAngle));
      this.setNumber(this.sketchPass, 'uLineWidth', params.lineWidth);
      this.setNumber(this.sketchPass, 'uJitter', params.jitter);
      this.setNumber(
        this.sketchPass,
        'uPreserveColor',
        params.preserveColor === undefined ? undefined : Number(params.preserveColor)
      );
      this.setNumber(this.sketchPass, 'uToneStrength', params.toneStrength);
      this.setNumber(this.sketchPass, 'uToneBias', params.toneBias);
      this.setNumber(this.sketchPass, 'uDenseSpacing', params.denseSpacing);
      this.setNumber(this.sketchPass, 'uDarkFill', params.darkFill);
      this.setNumber(this.sketchPass, 'uBreak', params.break);
      this.setNumber(this.sketchPass, 'uBoilSpeed', 0);
      this.setColor(this.sketchPass, 'uLineColor', params.lineColor);
      this.setColor(this.sketchPass, 'uPaperColor', params.paperColor);
      this.setNumber(this.paperPass, 'uPaperStrength', style.paper.strength ?? 0.12);
      this.setNumber(this.paperPass, 'uPaperScale', style.paper.scale ?? 2);
      this.setColor(this.paperPass, 'uPaperTint', style.paper.tint ?? params.paperColor);
    }

    if (comicId) {
      const recipe = COMIC_LOOK_PRESETS[comicId];
      const comic = style.comic;
      this.setNumber(this.comicPass, 'uHalftoneEnabled', Number(recipe.comicHalftoneEnabled));
      this.setNumber(
        this.comicPass,
        'uHalftoneStrength',
        comic.halftoneStrength ?? numberValue(recipe.comicHalftoneStrength, 0)
      );
      this.setNumber(
        this.comicPass,
        'uHalftoneCellSize',
        comic.cellSize ?? numberValue(recipe.comicHalftoneCellSize, 7)
      );
      this.setNumber(this.comicPass, 'uHalftoneOpacity', numberValue(recipe.comicHalftoneOpacity, 0.7));
      this.setNumber(
        this.comicPass,
        'uHalftoneAngle',
        degrees(numberValue(recipe.comicHalftoneAngle, 45))
      );
      this.setNumber(this.comicPass, 'uPrintOffsetEnabled', Number(recipe.comicPrintOffsetEnabled));
      this.setNumber(
        this.comicPass,
        'uPrintOffsetAmount',
        comic.printOffset ?? numberValue(recipe.comicPrintOffsetAmount, 0)
      );
      this.setNumber(
        this.comicPass,
        'uPrintOffsetAngle',
        degrees(numberValue(recipe.comicPrintOffsetAngle, 20))
      );
      this.setNumber(this.comicPass, 'uPosterizeEnabled', Number(recipe.comicPosterizeEnabled));
      this.setNumber(this.comicPass, 'uColorLevels', numberValue(recipe.comicColorLevels, 6));
      this.setNumber(
        this.comicPass,
        'uLineBoost',
        comic.lineBoost ?? numberValue(recipe.comicLineBoost, 0)
      );
      this.setNumber(
        this.comicPass,
        'uLineWidth',
        comic.lineWidth ?? numberValue(recipe.comicLineWidth, 1.5)
      );
      this.setNumber(this.comicPass, 'uLineThreshold', numberValue(recipe.comicLineThreshold, 0.05));
      this.setColor(
        this.comicPass,
        'uHalftoneInkColor',
        comic.inkColor ?? stringValue(recipe.comicHalftoneInkColor)
      );
      this.setColor(this.comicPass, 'uPrintOffsetColorA', stringValue(recipe.comicPrintOffsetColorA));
      this.setColor(this.comicPass, 'uPrintOffsetColorB', stringValue(recipe.comicPrintOffsetColorB));
      this.setColor(this.comicPass, 'uLineColor', comic.inkColor ?? stringValue(recipe.comicLineColor));
    }
  }

  private applyMaterialTheme(theme: RuntimeMaterialTheme): void {
    if (!this.modelsRoot) return;
    const targets = scopedTargets(this.modelsRoot, theme.scope);
    for (const target of targets) {
      target.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !matchesScope(mesh, theme.scope)) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const source of materials) {
          const material = source as THREE.MeshStandardMaterial;
          if (!material.color) continue;
          if (!this.materialBaselines.has(material)) {
            this.materialBaselines.set(material, {
              material,
              color: material.color.clone(),
              roughness: typeof material.roughness === 'number' ? material.roughness : undefined,
              metalness: typeof material.metalness === 'number' ? material.metalness : undefined
            });
          }
          const baseline = this.materialBaselines.get(material);
          const targetStyle = materialThemeStyle(theme.recipe, theme.scope.tag);
          const strength = theme.strength ?? 1;
          const color = new THREE.Color(theme.color ?? targetStyle.color);
          if (baseline?.color) material.color.copy(baseline.color).lerp(color, strength);
          if (typeof material.roughness === 'number') {
            const next = theme.roughness ?? targetStyle.roughness;
            material.roughness = THREE.MathUtils.lerp(baseline?.roughness ?? material.roughness, next, strength);
          }
          if (typeof material.metalness === 'number') {
            const next = theme.metalness ?? targetStyle.metalness;
            material.metalness = THREE.MathUtils.lerp(baseline?.metalness ?? material.metalness, next, strength);
          }
          material.needsUpdate = true;
        }
      });
    }
  }

  private applyWaterStyles(styles: RuntimeWaterStyle[]): void {
    if (!this.modelsRoot) return;
    const meshes = scopedMeshes(this.modelsRoot, { target: 'water', tag: 'water' })
      .filter(shouldBindRenderPlanWaterSurface);
    for (const mesh of meshes) {
      const style = styles.find((candidate) => matchesScope(mesh, candidate.scope));
      const recipe = waterRecipe(style?.recipe ?? defaultWaterStyle(mesh).recipe);
      const shoreTransition = structuredWaterShoreTransition(mesh.userData.waterBodyType);
      const waterColor = new THREE.Color(style?.color ?? recipe.color);
      const shallowColor = style?.shallowColor
        ? new THREE.Color(style.shallowColor)
        : style?.color
          ? waterColor.clone().lerp(new THREE.Color('#ffffff'), 0.22)
        : new THREE.Color(recipe.shallowColor);
      const depthColor = style?.depthColor
        ? new THREE.Color(style.depthColor)
        : style?.color
          ? waterColor.clone().multiplyScalar(0.5)
        : new THREE.Color(recipe.depthColor);
      const root = new THREE.Group();
      const surface = hasMaterialTag(mesh, 'water:fall') || hasMaterialTag(mesh, 'fall')
        ? new WaterfallSurface(this.scene, this.renderer, root, {
            width: 1,
            height: 1,
            segmentsX: 1,
            segmentsY: 1,
            topColor: shallowColor,
            bottomColor: depthColor,
            foamColor: new THREE.Color(DEFAULT_WATER_STATE.uFoamColor),
            opacity: style?.opacity ?? DEFAULT_WATER_STATE.uOpacity,
            flowSpeed: style?.waveSpeed ?? (style ? recipe.waveSpeed : DEFAULT_WATER_STATE.uWaveSpeed),
            flowNoiseStrength: style?.waveStrength ?? DEFAULT_WATER_STATE.uWaveHeight,
            bottomFoamIntensity: style?.foamStrength ?? DEFAULT_WATER_STATE.uFoamStrength,
            splashEnabled: false
          })
        : new WaterSurface(this.scene, this.renderer, root, {
            size: 1,
            segments: 1
          });
      root.remove(surface.mesh);
      surface.mesh.geometry.dispose();
      let breakers: OceanBreakers | undefined;
      if (surface instanceof WaterSurface) {
        applyRenderPlanWaterBaseState(surface);
        const riverFlow = Boolean(mesh.geometry.getAttribute('riverFlow'));
        surface.material.uniforms.uUseRiverFlow.value = riverFlow;
        surface.material.uniforms.uRiverRapids.value = mesh.userData.isSpillway ? 1 : 0;
        // Unstyled oceans need a swell of their own; an explicitly selected lake
        // recipe or authored zero still retains its calm-water controls.
        const defaultOcean = !style && mesh.userData.waterBodyType === 'ocean';
        const waveStrength = style?.waveStrength ?? (defaultOcean ? 0.75 : recipe.waveStrength);
        const waveSpeed = style?.waveSpeed ?? (defaultOcean ? 0.75 : recipe.waveSpeed);
        const foamStrength = style?.foamStrength ?? (defaultOcean ? 0.8 : recipe.foamStrength);
        const waveHeightScale = mesh.userData.waterBodyType === 'ocean' ? 0.2 : 0.12;
        const waveDirection = style?.waveDirection === undefined
          ? undefined
          : THREE.MathUtils.degToRad(style.waveDirection);
        surface.importState({
          waterMode: recipe.mode,
          uFlowEnabled: riverFlow,
          uFlowSpeed: mesh.userData.isSpillway ? 1.8 : 0.6,
          uShoreTransparency: shoreTransition.transparency,
          uShoreEdgeAlpha: shoreTransition.edgeAlpha,
          uWaterColor: `#${waterColor.getHexString()}`,
          uShallowColor: `#${shallowColor.getHexString()}`,
          uDepthColor: `#${depthColor.getHexString()}`,
          uFoamColor: style?.foamColor,
          uWaveHeight: waveStrength * waveHeightScale,
          uWaveSpeed: waveSpeed,
          uWaveScale: style?.waveScale,
          uShoreFoamStrength: foamStrength,
          uShoreFoamWidth: style?.shoreFoamWidth,
          uShoreWaveEnabled: !riverFlow,
          uShoreWaveStrength: Math.min(2.5, waveStrength * 2),
          uShoreWaveCrestHeight: DEFAULT_WATER_STATE.uShoreWaveCrestHeight * Math.min(1, waveStrength),
          uShoreWaveSpeed: waveSpeed,
          uShoreWaveRange: style?.shoreWaveRange,
          uShoreWaveFrequency: style?.shoreWaveFrequency,
          uShoreWaveWidth: style?.shoreWaveWidth,
          uShoreWaveBreakup: style?.shoreWaveBreakup,
          uHighlightIntensity: 0.18,
          uHighlightMax: 0.3,
          uToonSparkleIntensity: 0.22,
          uRealisticFresnelStrength: 0.38,
          uRealisticFresnelOpacity: 0.26,
          uRealisticSpecularStrength: 0.22,
          uRealisticAbsorptionStrength: 0.88,
          uRealisticDepthTintStrength: 0.82,
          uDepthStrength: 0.95,
          absorption: {
            ...DEFAULT_WATER_STATE.absorption,
            strength: 0.62,
            shallowTint: `#${shallowColor.getHexString()}`,
            deepTint: `#${depthColor.getHexString()}`,
            tintStrength: 0.72,
            reflectionDamping: 0.65
          },
          directionalWaves: waveDirection === undefined && style?.waveSharpness === undefined
            ? undefined
            : {
                primaryDirection: waveDirection === undefined
                  ? undefined
                  : [Math.cos(waveDirection), Math.sin(waveDirection)],
                secondaryDirection: waveDirection === undefined
                  ? undefined
                  : [-Math.sin(waveDirection), Math.cos(waveDirection)],
                ridgeSharpness: style?.waveSharpness
              },
          uOpacity: style?.opacity ?? recipe.opacity
        });
        configureWaterReflection(surface, {
          environmentStrength: style?.environmentReflectionStrength ?? recipe.environmentReflectionStrength,
          environmentExposure: style?.environmentReflectionExposure ?? 0.55
        });
        syncWaterSurfaceEnvironment(surface, this.waterEnvironmentMap);
        const shore = mesh.userData.waterShore as WaterShoreBinding | undefined;
        if (shore?.texture?.isTexture && Array.isArray(shore.center) && shore.size > 0) {
          syncWaterSurfaceShore(surface, shore);
          surface.setTerrainDepthTexture(shore.depthTexture ?? null);
          surface.material.uniforms.uShoreWorldCenter.value.set(...shore.center);
          surface.material.uniforms.uShoreWorldSize.value = shore.size;
          // Grid vertices use local XZ; the fragment shader uses the matching 0..1 UVs.
          if (shore.worldSpace === false) surface.material.uniforms.uWaterPlaneSize.value = shore.size;
          surface.material.uniforms.uShoreDistanceScale.value = shore.distanceScale ?? 1;
          if (shouldUseStructuredWaterMaterialDetail(shore)) {
            this.waterDetailTexture ??= createWaterDetailTexture();
            surface.setWaterNormalTexture('A', this.waterDetailTexture);
            surface.setWaterNormalTexture('B', this.waterDetailTexture);
            surface.importState({
              waterNormals: { enabled: true, strength: 0.45, scaleA: 0.075, scaleB: 0.113,
                speedA: -0.014, speedB: -0.009, directionA: [1, 0.25], directionB: [0.8, -0.3], mix: 0.5 },
              uRealisticFresnelBias: 0.02,
              uRealisticFresnelColor: '#ffffff',
              uRealisticSpecularNormalInfluence: 1,
              uRealisticSpecularStrength: 0.42,
              uRealisticSpecularPower: 160,
              reflection: { fresnelInfluence: 1, tint: '#ffffff', normalInfluence: 1 },
              uHighlightIntensity: 0.06,
              uHighlightMax: 0.12,
              uToonPatternEnabled: false,
              uToonSparkleIntensity: 0.12,
              uUseCartoonBands: recipe.mode === 'cartoon'
            });
          }
          if (shore.depthTexture) {
            if (!this.waterSceneCapture) {
              this.waterSceneCapture = new WaterSceneCapture(this.renderer, this.scene, { scale: 0.5 });
              this.waterSceneCapture.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
            }
            mesh.userData.isWaterRefractionBody = true;
            surface.material.uniforms.tWaterSceneColor.value = this.waterSceneCapture.texture;
            surface.material.uniforms.tWaterSceneDepth.value = this.waterSceneCapture.target.depthTexture;
            surface.material.uniforms.uHasWaterSceneColor.value = true;
          }
        }
        const ocean = mesh.userData.waterOceanTerrain as WaterOceanTerrainBinding | undefined;
        if (mesh.userData.waterBodyType === 'ocean' && ocean?.texture?.isTexture) {
          surface.importState({
            uContactFoamEnabled: true, uContactFoamStart: 0, uContactFoamEnd: 0.32,
            uContactFoamWidth: 0.22, uContactFoamStrength: Math.min(1, foamStrength * 1.15),
            uContactFoamBreakup: 0.36,
            uShoreFoamWidth: style?.shoreFoamWidth ?? 0.12,
            // These crossing swells remain below the 4 m near mesh's Nyquist
            // limit; the previous 1.25/2.1 wave numbers were filtered away.
            directionalWaves: { secondaryScale: 0.5, secondaryStrength: 0.4,
              secondarySpeed: -0.8, midScale: 0.58, midStrength: 0.22 }
          });
          const splash = syncWaterSurfaceOcean(surface, ocean);
          const oceanLod = mesh.geometry.userData.oceanLod as {
            nearHalfSize?: number;
            nearSpacing?: number;
          } | undefined;
          const nearHalfSize = Number(oceanLod?.nearHalfSize);
          const nearSpacing = Number(oceanLod?.nearSpacing);
          if (Number.isFinite(nearHalfSize) && nearHalfSize > 0
            && Number.isFinite(nearSpacing) && nearSpacing > 0) {
            const mapHalfSize = Math.max(ocean.mapSize[0], ocean.mapSize[1]) * 0.5;
            const fadeStart = Math.min(
              Math.max(mapHalfSize + 8, nearHalfSize - nearSpacing * 4),
              nearHalfSize - nearSpacing * 2
            );
            surface.material.uniforms.uOceanWaveGeometryFadeStart.value = Math.max(0, fadeStart);
            surface.material.uniforms.uOceanWaveGeometryFadeEnd.value = nearHalfSize;
            surface.material.uniforms.uOceanNearVertexSpacing.value = nearSpacing;
          }
          if (splash) mesh.add(splash);
          surface.material.transparent = true;
          surface.material.forceSinglePass = true;
          surface.material.depthTest = true;
          surface.material.depthWrite = true;
          surface.material.polygonOffset = true;
          surface.material.polygonOffsetFactor = 1;
          surface.material.polygonOffsetUnits = 1;
        }
        if (mesh.userData.waterBodyType === 'ocean') {
          surface.setOceanSeaState(style?.seaState ?? 'custom', {
            strength: style?.waveStrength ?? 0.35,
            speed: style?.waveSpeed ?? 0.3,
            scale: style?.waveScale ?? 1.3,
            direction: waveDirection,
            sharpness: style?.waveSharpness,
            foamStrength
          });
          if (style?.seaState === 'moderate' || style?.seaState === 'large') {
            breakers = new OceanBreakers(surface.material.uniforms);
            breakers.enabled = true;
            mesh.add(breakers.group);
          }
        }
      }
      const uniforms = surface.material.uniforms;
      if (style && uniforms.uOpacity) uniforms.uOpacity.value = style.opacity ?? recipe.opacity;
      const originalMaterial = mesh.material;
      mesh.material = surface.material;
      mesh.renderOrder = Math.max(mesh.renderOrder, 8);
      if (breakers) for (const child of breakers.group.children) child.renderOrder = mesh.renderOrder + 1;
      mesh.userData.skipShaderApply = true;
      mesh.userData.isWater = true;
      this.waterBindings.push({
        mesh,
        originalMaterial,
        surface,
        breakers,
        usesSceneDepth: shouldUseSceneDepthForWater(
          mesh.userData.waterShore as WaterShoreBinding | undefined,
          mesh.userData.waterOceanTerrain as WaterOceanTerrainBinding | undefined
        )
      });
    }
  }

  private applyWaterReflection(): void {
    const groups = new Map<string, WaterReflectionGroup>();
    for (const { mesh, surface } of this.waterBindings) {
      if (!(surface instanceof WaterSurface) || !['ocean', 'lake'].includes(mesh.userData.waterBodyType)) continue;
      mesh.updateWorldMatrix(true, false);
      const normal = new THREE.Vector3(0, 1, 0).transformDirection(mesh.matrixWorld);
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      if (normal.y < 0.9999 || !bounds || bounds.max.y - bounds.min.y > 0.001) continue;
      const key = mesh.getWorldPosition(new THREE.Vector3()).y.toFixed(4);
      let group = groups.get(key);
      if (!group) {
        const members: WaterReflectionGroup['members'] = [];
        group = {
          mesh, members,
          setPlanarReflectionTexture: texture => members.forEach(member => member.surface.setPlanarReflectionTexture(texture)),
          setPlanarReflectionMatrix: matrix => members.forEach(member => member.surface.setPlanarReflectionMatrix(matrix))
        };
        groups.set(key, group);
      }
      group.members.push({ mesh, surface });
      surface.setPlanarReflectionParams({ strength: 0.5,
        distortion: mesh.userData.waterBodyType === 'ocean' ? 0.12 : 0.035, fresnelBoost: 1.25 });
    }
    this.waterReflectionGroups = [...groups.values()];
    if (!this.waterReflectionGroups.length) return;
    this.waterReflection = new PlanarReflectionPass({
      renderer: this.renderer, scene: this.scene, camera: this.camera,
      excludeObjects: this.waterReflectionExclusions
    });
    // One half-resolution target per visible water level, capped for large/DPR displays.
    this.waterReflection.setPresentationConfig({ resolutionScale: 0.5, maxSize: 1024, samples: 0 });
    this.waterReflectionElapsed = 0;
    this.frameCoordinator.setPlanarReflectionPass({ render: () => this.renderWaterReflection() });
  }

  private renderWaterReflection(): void {
    const pass = this.waterReflection;
    if (!pass?.enabled) return;
    this.camera.updateMatrixWorld(true);
    this.waterReflectionProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.waterReflectionFrustum.setFromProjectionMatrix(this.waterReflectionProjection);
    const eye = this.camera.getWorldPosition(new THREE.Vector3());
    const sphere = new THREE.Sphere();
    const visible = this.waterReflectionGroups.map(group => {
      let coverage = 0;
      for (const { mesh } of group.members) {
        let shown = true;
        for (let node: THREE.Object3D | null = mesh; node; node = node.parent) shown &&= node.visible;
        if (!shown) continue;
        mesh.updateWorldMatrix(true, false);
        if (eye.y <= mesh.getWorldPosition(_waterWorldPosition).y || !this.waterReflectionFrustum.intersectsObject(mesh)) continue;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
        coverage = Math.max(coverage, sphere.radius ** 2 / Math.max(1, sphere.center.distanceToSquared(eye)));
      }
      return { group, coverage };
    }).filter(entry => entry.coverage > 0).sort((a, b) => b.coverage - a.coverage).slice(0, 3).map(entry => entry.group);
    // Keep target ownership stable when the same planes merely swap projected size.
    visible.sort((a, b) => this.waterReflectionGroups.indexOf(a) - this.waterReflectionGroups.indexOf(b));
    if (!visible.length) {
      for (const group of this.waterReflectionSurfaces) group.setPlanarReflectionTexture(null);
      return;
    }
    if (visible.length !== this.waterReflectionSurfaces.length || visible.some((group, index) => group !== this.waterReflectionSurfaces[index])) {
      for (const old of this.waterReflectionSurfaces) if (!visible.includes(old)) old.setPlanarReflectionTexture(null);
      pass.setWaterSurfaces(visible);
      this.waterReflectionSurfaces = visible;
    }
    if (this.waterReflectionElapsed >= 1 / 15) {
      pass.forceUpdate();
      this.waterReflectionElapsed %= 1 / 15;
    }
    this.waterReflectionExclusions.length = 0;
    // Keep sky/environment meshes and scene lights; editor roots and helper overlays are not scenery.
    for (const child of this.scene.children) {
      if (child !== this.contentRoot && !child.userData.isEnvironmentObject && !(child as THREE.Light).isLight) {
        this.waterReflectionExclusions.push(child);
      }
    }
    this.contentRoot?.traverse(object => {
      if (object.userData.editorHelper || object.userData.isEditorObject || object.userData.isHelper || object.userData.isWater) {
        this.waterReflectionExclusions.push(object);
      }
    });
    pass.render();
  }

  private applyEffectRecipes(recipes: RuntimeEffectRecipe[]): void {
    if (!this.modelsRoot) return;
    const byTarget = new Map<THREE.Object3D, RuntimeEffectRecipe[]>();
    for (const recipe of recipes) {
      for (const target of scopedTargets(this.modelsRoot, recipe.scope)) {
        const list = byTarget.get(target) ?? [];
        list.push(recipe);
        byTarget.set(target, list);
      }
    }
    for (const [target, targetRecipes] of byTarget) {
      const materialLayers: Array<{ type: string; params: Record<string, unknown> }> = [];
      for (const recipe of targetRecipes) materialLayers.push(...compileEffectRecipeLayers(recipe));
      if (materialLayers.length) {
        this.effectRuntime.applyToObject3D(target, {
          schemaVersion: 2,
          target: { shadingModel: 'pbr' },
          materialLayers
        });
      }
    }
  }

  setSize(width: number, height: number): void {
    const pixelRatio = this.renderer.getPixelRatio();
    if (width === this.width && height === this.height && pixelRatio === this.pixelRatio) return;
    const pixelRatioChanged = pixelRatio !== this.pixelRatio;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    if (pixelRatioChanged) this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.width, this.height);
    this.waterReflection?.syncToRendererSize();
    const drawingSize = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const drawWidth = Math.max(1, drawingSize.x);
    const drawHeight = Math.max(1, drawingSize.y);
    this.normalTarget.setSize(drawWidth, drawHeight);
    this.edgeTarget.setSize(drawWidth, drawHeight);
    this.boundaryTarget.setSize(drawWidth, drawHeight);
    this.edgePass.setSize(drawWidth, drawHeight);
    this.setVector2(this.inkPass, 'uResolution', drawWidth, drawHeight);
    this.setVector2(this.comicPass, 'uResolution', drawWidth, drawHeight);
    this.setVector2(this.sketchPass, 'uResolution', drawWidth, drawHeight);
    this.setVector2(this.curvaturePass, 'uTexelSize', 1 / drawWidth, 1 / drawHeight);
  }

  render(): void {
    if (this.postProcessingBypassed) {
      if (this.volumetricLight?.group.visible) this.producePrePass();
      this.renderer.render(this.scene, this.camera);
    }
    else this.frameCoordinator.renderFrame(this.pendingDeltaTime, this.pendingElapsedSeconds);
  }

  private needsPrePass(): boolean {
    const needsSketchWorld = this.sketchPass.enabled
      && Number(this.sketchPass.uniforms.uHatchSpaceMode?.value ?? 1) > 0.5;
    const needsComicEdge = this.comicPass.enabled
      && Number(this.comicPass.uniforms.uLineBoost?.value ?? 0) > 0;
    return this.volumetricLight?.group.visible === true
      || this.outdoorSunPass?.enabled === true
      || this.waterBindings.some((binding) => binding.usesSceneDepth)
      || this.inkPass.enabled
      || needsComicEdge
      || this.curvaturePass.enabled
      || needsSketchWorld
      || this.ssaoPass.enabled
      || this.fogPass.enabled
      || this.underwaterPass.enabled;
  }

  private producePrePass(): RenderPrePassResources | null {
    if (!this.contentRoot) return null;

    this.renderNormalDepth(this.contentRoot);
    const normalTexture = this.normalTarget.texture;
    const depthTexture = this.normalTarget.depthTexture;
    if (this.outdoorSun && this.outdoorSunPass.enabled) {
      this.camera.updateMatrixWorld();
      this.outdoorSunPass.bindFrame(this.camera, this.outdoorSun, depthTexture);
    }
    if (depthTexture && this.volumetricLight?.group.visible) {
      this.volumetricLight.bindDepth(depthTexture, this.camera, this.normalTarget.width, this.normalTarget.height);
    }
    const needsSketchWorld = this.sketchPass.enabled
      && Number(this.sketchPass.uniforms.uHatchSpaceMode?.value ?? 1) > 0.5;

    if (this.ssaoPass.enabled && depthTexture) {
      this.ssaoPass.setSharedNormalDepth(normalTexture, depthTexture);
    }
    if (this.fogPass.enabled && depthTexture) {
      const oceanLevels = this.waterBindings.filter(binding => binding.mesh.visible && binding.mesh.userData.waterBodyType === 'ocean')
        .map(binding => (binding.mesh.userData.waterOceanTerrain as WaterOceanTerrainBinding | undefined)?.level)
        .filter((level): level is number => typeof level === 'number' && Number.isFinite(level));
      bindDistanceFogDepth(this.fogPass, depthTexture, this.camera, oceanLevels.length ? Math.max(...oceanLevels) : undefined);
    }
    if (this.underwaterPass.enabled && depthTexture) {
      bindUnderwaterDepth(
        this.underwaterPass,
        depthTexture,
        this.camera,
        this.underwaterWaterLevel,
        this.underwaterBlend,
        this.pendingElapsedSeconds,
        this.underwaterWaveProfile
      );
    }
    if (this.curvaturePass.enabled) {
      this.curvaturePass.uniforms.tNormal.value = normalTexture;
      this.curvaturePass.uniforms.tDepth.value = depthTexture;
      this.curvaturePass.uniforms.uCameraNear.value = this.camera.near;
      this.curvaturePass.uniforms.uCameraFar.value = this.camera.far;
    }
    if (needsSketchWorld) {
      this.sketchPass.uniforms.tNormal.value = normalTexture;
      this.sketchPass.uniforms.tDepth.value = depthTexture;
      this.sketchPass.uniforms.uProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);
      this.sketchPass.uniforms.uCameraMatrixWorld.value.copy(this.camera.matrixWorld);
    }
    const needsComicEdge = this.comicPass.enabled
      && Number(this.comicPass.uniforms.uLineBoost?.value ?? 0) > 0;
    const needsEdgeMask = this.inkPass.enabled || needsComicEdge;
    if (!needsEdgeMask) return { normal: normalTexture, depth: depthTexture };

    const edgeUniforms = this.edgePass.material.uniforms;
    const needsBoundaryIds = Number(edgeUniforms.uObjectWeight.value) > 0
      || Number(edgeUniforms.uMaterialWeight.value) > 0;
    let boundaryTexture: THREE.Texture | null = null;
    if (needsBoundaryIds) {
      this.clearTarget(this.boundaryTarget);
      if (this.modelsRoot) {
        this.boundaryPass.render(
          this.renderer,
          this.scene,
          this.camera,
          this.boundaryTarget,
          this.modelsRoot
        );
      }
      boundaryTexture = this.boundaryTarget.texture;
    }
    this.edgePass.render(
      this.renderer,
      this.edgeTarget,
      normalTexture,
      depthTexture,
      boundaryTexture,
      this.camera.near,
      this.camera.far
    );

    if (this.inkPass.enabled) {
      this.inkPass.uniforms.tNormal.value = normalTexture;
      this.inkPass.uniforms.tDepth.value = depthTexture;
      this.inkPass.uniforms.tEdgeMask.value = this.edgeTarget.texture;
      this.inkPass.uniforms.uCameraNear.value = this.camera.near;
      this.inkPass.uniforms.uCameraFar.value = this.camera.far;
      this.inkPass.uniforms.uProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);
      this.inkPass.uniforms.uCameraMatrixWorld.value.copy(this.camera.matrixWorld);
      this.inkPass.uniforms.uTime.value = performance.now() / 1000;
    }
    if (needsComicEdge) this.comicPass.uniforms.tEdgeMask.value = this.edgeTarget.texture;
    return { normal: normalTexture, depth: depthTexture };
  }

  private updateWater(deltaTime: number, depthTexture: THREE.DepthTexture | null): void {
    for (const binding of this.waterBindings) {
      const underwaterPostProcess = binding.surface.material.uniforms.uUnderwaterPostProcess;
      if (underwaterPostProcess) underwaterPostProcess.value = this.underwaterPass.enabled;
      if (shouldUseStructuredWaterMaterialDetail(binding.mesh.userData.waterShore as WaterShoreBinding | undefined)) {
        syncWaterSurfaceLight(binding.surface.material, this.scene.userData.directionalLight ?? null);
      }
      binding.surface.update(deltaTime, this.camera, binding.usesSceneDepth ? depthTexture : null);
      binding.breakers?.update(this.camera, Number(binding.surface.material.uniforms.uTime.value));
    }
  }

  private resolveUnderwaterWaveProfile(waterLevel: number): UnderwaterWaveProfile {
    let closest: WaterSurface | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;
    let closestIsOcean = false;
    for (const binding of this.waterBindings ?? []) {
      if (!(binding.surface instanceof WaterSurface)) continue;
      const type = binding.mesh.userData.waterBodyType;
      const ocean = type === 'ocean';
      if (type) {
        if (!binding.mesh.geometry.boundingBox) binding.mesh.geometry.computeBoundingBox();
        binding.mesh.updateWorldMatrix(true, false);
        _underwaterBounds.copy(binding.mesh.geometry.boundingBox!).applyMatrix4(binding.mesh.matrixWorld);
        const { x, z } = this.camera.position;
        if (x < _underwaterBounds.min.x || x > _underwaterBounds.max.x
          || z < _underwaterBounds.min.z || z > _underwaterBounds.max.z) continue;
        // Lake grids are clipped in the fragment shader; use their actual mask.
        // Rivers use bounded path geometry. Never raycast the large ocean.
        if (!ocean) {
          const shore = binding.mesh.userData.waterShore as WaterShoreBinding | undefined;
          if (shore?.worldSpace === false) {
            if (!isInsideUnderwaterShoreMask(x, z, shore, binding.surface.material.uniforms)) continue;
          } else {
            _underwaterRay.ray.origin.set(x, _underwaterBounds.max.y + 1, z);
            if (!_underwaterRay.intersectObject(binding.mesh, false).length) continue;
          }
        }
      }
      const distance = Math.abs(binding.mesh.getWorldPosition(_waterWorldPosition).y - waterLevel);
      if (distance > closestDistance + 0.001
        || (Math.abs(distance - closestDistance) <= 0.001 && !(closestIsOcean && !ocean))) continue;
      closestDistance = distance;
      closest = binding.surface;
      closestIsOcean = ocean;
    }
    const profile = underwaterWaveProfileFromUniforms(closest?.material.uniforms);
    if (profile.oceanUniforms) {
      // Newly created surfaces start their own clock. The prepass/CPU crossing
      // sample the time that updateWater will display later in this frame.
      profile.timeOffset = Number(closest!.material.uniforms.uTime.value)
        + this.pendingDeltaTime - this.pendingElapsedSeconds;
    }
    return profile;
  }

  private setUnderwaterPassActive(active: boolean): void {
    if (active === this.underwaterPassActive) return;
    this.underwaterPassActive = active;
    this.frameCoordinator.setPassEnabled('underwater', active);
  }

  private renderNormalDepth(root: THREE.Object3D): void {
    const meshes: THREE.Mesh[] = [];
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !isNormalDepthPrePassMesh(mesh)) return;
      meshes.push(mesh);
    });
    if (!meshes.length) {
      this.clearTarget(this.normalTarget);
      return;
    }

    const previousTarget = this.renderer.getRenderTarget();
    const previousOverride = this.scene.overrideMaterial;
    const previousBackground = this.scene.background;
    const previousCameraMask = this.camera.layers.mask;
    const previousClearColor = this.renderer.getClearColor(new THREE.Color());
    const previousClearAlpha = this.renderer.getClearAlpha();
    const previousShadowAutoUpdate = this.renderer.shadowMap.autoUpdate;
    const layerMasks = meshes.map((mesh) => mesh.layers.mask);
    const useSurfaceNormals = meshes.some(mesh => mesh.userData.outdoorNormalMaterial);
    const surfaceMaterials = meshes.map(mesh => mesh.material);
    const beforeRenderCallbacks = meshes.map(mesh => mesh.onBeforeRender);
    const normalBiases = new Map<THREE.Material, Pick<THREE.Material, 'polygonOffset' | 'polygonOffsetFactor' | 'polygonOffsetUnits'>>();
    const lightLayers: Array<{ light: THREE.Light; mask: number }> = [];
    this.scene.traverse((object) => {
      const light = object as THREE.Light;
      if (light.isLight) lightLayers.push({ light, mask: light.layers.mask });
    });

    try {
      meshes.forEach((mesh) => mesh.layers.enable(NORMAL_PREPASS_LAYER));
      // Shared normal materials must use the same depth layers as each main-pass
      // surface. Set raster state per draw, including individual material groups.
      meshes.forEach((mesh, index) => {
        mesh.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
          beforeRenderCallbacks[index].call(this, renderer, scene, camera, geometry, material, group);
          const original = surfaceMaterials[index];
          const materialIndex = (group as unknown as { materialIndex?: number } | null)?.materialIndex ?? 0;
          const source = Array.isArray(original) ? original[materialIndex] : original;
          if (!normalBiases.has(material)) normalBiases.set(material, {
            polygonOffset: material.polygonOffset,
            polygonOffsetFactor: material.polygonOffsetFactor,
            polygonOffsetUnits: material.polygonOffsetUnits
          });
          material.polygonOffset = source.polygonOffset;
          material.polygonOffsetFactor = source.polygonOffsetFactor;
          material.polygonOffsetUnits = source.polygonOffsetUnits;
        };
      });
      // This pass shares the main scene's WebGLLights state. Hiding its lights
      // invalidates every lit material's program cache again on the main pass.
      // Keep exactly the main camera's light selection, including custom layers.
      for (const { light, mask } of lightLayers) {
        if ((mask & previousCameraMask) !== 0) light.layers.enable(NORMAL_PREPASS_LAYER);
        else light.layers.disable(NORMAL_PREPASS_LAYER);
      }
      this.camera.layers.set(NORMAL_PREPASS_LAYER);
      this.renderer.shadowMap.autoUpdate = false;
      if (useSurfaceNormals) {
        meshes.forEach((mesh, index) => {
          const normal = mesh.userData.outdoorNormalMaterial ?? this.normalMaterial;
          const original = surfaceMaterials[index];
          mesh.material = Array.isArray(original) ? original.map(() => normal) : normal;
        });
      }
      this.scene.overrideMaterial = useSurfaceNormals ? null : this.normalMaterial;
      this.scene.background = null;
      this.renderer.setRenderTarget(this.normalTarget);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear(true, true, true);
      this.renderer.render(this.scene, this.camera);
    } finally {
      meshes.forEach((mesh, index) => {
        mesh.layers.mask = layerMasks[index];
        mesh.onBeforeRender = beforeRenderCallbacks[index];
        if (useSurfaceNormals) mesh.material = surfaceMaterials[index];
      });
      for (const [material, bias] of normalBiases) Object.assign(material, bias);
      lightLayers.forEach(({ light, mask }) => { light.layers.mask = mask; });
      this.renderer.shadowMap.autoUpdate = previousShadowAutoUpdate;
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.setClearColor(previousClearColor, previousClearAlpha);
      this.scene.background = previousBackground;
      this.scene.overrideMaterial = previousOverride;
      this.camera.layers.mask = previousCameraMask;
    }
  }

  private clearTarget(target: THREE.WebGLRenderTarget): void {
    const previousTarget = this.renderer.getRenderTarget();
    const previousClearColor = this.renderer.getClearColor(new THREE.Color());
    const previousClearAlpha = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, true);
    this.renderer.setRenderTarget(previousTarget);
    this.renderer.setClearColor(previousClearColor, previousClearAlpha);
  }

  private setEdgeMaskValues(values: Record<string, unknown>): void {
    const uniforms = this.edgePass.material.uniforms;
    uniforms.uEdgeThreshold.value = numberValue(values.inkEdgeThreshold, 0.1);
    uniforms.uDepthWeight.value = numberValue(values.edgeDepthWeight, 1);
    uniforms.uNormalWeight.value = numberValue(values.edgeNormalWeight, 1);
    uniforms.uObjectWeight.value = numberValue(values.edgeObjectWeight, 0);
    uniforms.uMaterialWeight.value = numberValue(values.edgeMaterialWeight, 0);
  }

  private setInkValues(values: Record<string, unknown>): void {
    this.setNumber(this.inkPass, 'uEdgeStrength', numberValue(values.inkEdgeStrength, 1));
    this.setNumber(this.inkPass, 'uEdgeThreshold', numberValue(values.inkEdgeThreshold, 0.1));
    this.setNumber(this.inkPass, 'uEdgeWidth', numberValue(values.inkEdgeWidth, 1.25));
    this.setNumber(this.inkPass, 'uMaxEdgeWidth', numberValue(values.inkEdgeWidth, 1.25));
    this.setNumber(this.inkPass, 'uBlurRadius', numberValue(values.inkBleedRadius, 0));
    this.setNumber(this.inkPass, 'uBleedFalloff', numberValue(values.inkBleedFalloff, 2));
    this.setNumber(this.inkPass, 'uQuality', numberValue(values.inkQuality, 2));
    this.setNumber(this.inkPass, 'uNoiseEnabled', Number(values.inkNoiseEnabled === true));
    this.setNumber(this.inkPass, 'uNoiseScale', numberValue(values.inkNoiseScale, 3.5));
    this.setNumber(this.inkPass, 'uNoiseStrength', numberValue(values.inkNoiseStrength, 0));
    this.setNumber(this.inkPass, 'uNoiseContrast', numberValue(values.inkNoiseContrast, 1.35));
    this.setNumber(this.inkPass, 'uStrokeVariation', numberValue(values.inkStrokeVariation, 0));
    this.setNumber(this.inkPass, 'uStrokeScale', numberValue(values.inkStrokeScale, 3.2));
    this.setNumber(this.inkPass, 'uStrokePunch', numberValue(values.inkStrokePunch, 0));
    this.setNumber(this.inkPass, 'uEchoCount', numberValue(values.inkEchoCount, 0));
    this.setNumber(this.inkPass, 'uEchoSpacing', numberValue(values.inkEchoSpacing, 2.5));
    this.setNumber(this.inkPass, 'uEchoStrength', numberValue(values.inkEchoStrength, 0.55));
    this.setNumber(this.inkPass, 'uCurvatureEnabled', Number(values.inkCurvatureEnabled === true));
    this.setNumber(this.inkPass, 'uCurvatureScale', numberValue(values.inkCurvatureScale, 1.6));
    this.setNumber(this.inkPass, 'uCurvatureMin', numberValue(values.inkCurvatureMin, 0.75));
    this.setNumber(this.inkPass, 'uCurvatureMax', numberValue(values.inkCurvatureMax, 1.5));
    this.setNumber(this.inkPass, 'uFlyWhiteEnabled', Number(values.flyWhiteEnabled === true));
    this.setNumber(this.inkPass, 'uFlyWhiteCutoff', numberValue(values.flyWhiteCutoff, 0.46));
    this.setNumber(this.inkPass, 'uFlyWhiteFeather', numberValue(values.flyWhiteFeather, 0.1));
    this.setNumber(this.inkPass, 'uFlyWhiteNoiseScale', numberValue(values.flyWhiteNoiseScale, 4));
    this.setColor(this.inkPass, 'uInkColor', stringValue(values.inkColor));
    this.setColor(this.inkPass, 'uEchoColor', stringValue(values.inkEchoColor));
    const angle = degrees(numberValue(values.inkEchoAngle, -18)) ?? 0;
    this.setVector2(this.inkPass, 'uEchoDirection', Math.cos(angle), Math.sin(angle));
  }

  private setCurvatureValues(values: Record<string, unknown>): void {
    this.setNumber(this.curvaturePass, 'uStrength', numberValue(values.curvatureStrength, 1.35));
    this.setNumber(this.curvaturePass, 'uWidth', numberValue(values.curvatureWidth, 1));
    this.setNumber(this.curvaturePass, 'uPower', numberValue(values.curvaturePower, 2));
    this.setNumber(this.curvaturePass, 'uThreshold', numberValue(values.curvatureThreshold, 0.1));
  }

  private setOutlineDistanceValues(start: number, end: number): void {
    const fadeStart = Math.max(1, start);
    const fadeEnd = Math.max(fadeStart + 1, end);
    this.setNumber(this.inkPass, 'uDepthFadeStart', fadeStart);
    this.setNumber(this.inkPass, 'uDepthFadeEnd', fadeEnd);
    this.setNumber(this.inkPass, 'uMinEdgeStrength', 0.2);
    this.setNumber(this.inkPass, 'uWidthFadeStart', fadeStart * 0.8);
    this.setNumber(this.inkPass, 'uWidthFadeEnd', fadeEnd);
    this.setNumber(this.inkPass, 'uLodFadeStart', fadeEnd * 0.82);
    this.setNumber(this.inkPass, 'uLodFadeEnd', fadeEnd * 1.15);
    this.setNumber(this.curvaturePass, 'uDepthFadeStart', fadeStart);
    this.setNumber(this.curvaturePass, 'uDepthFadeEnd', fadeEnd);
  }

  private setNumber(
    pass: { uniforms: Record<string, { value: unknown }> },
    name: string,
    value: number | undefined
  ): void {
    if (value === undefined || !pass.uniforms[name]) return;
    pass.uniforms[name].value = value;
  }

  private setColor(
    pass: { uniforms: Record<string, { value: unknown }> },
    name: string,
    value: string | undefined
  ): void {
    if (!value || !pass.uniforms[name]) return;
    const color = new THREE.Color(value);
    const target = pass.uniforms[name].value as THREE.Vector3;
    target.set(color.r, color.g, color.b);
  }

  private setVector2(
    pass: { uniforms: Record<string, { value: unknown }> },
    name: string,
    x: number,
    y: number
  ): void {
    const target = pass.uniforms[name]?.value as THREE.Vector2 | undefined;
    target?.set(x, y);
  }

  private setVector3(
    pass: { uniforms: Record<string, { value: unknown }> },
    name: string,
    x: number,
    y: number,
    z: number
  ): void {
    const target = pass.uniforms[name]?.value as THREE.Vector3 | undefined;
    target?.set(x, y, z);
  }
}

export function shouldBindRenderPlanWaterSurface(mesh: THREE.Mesh): boolean {
  return mesh.userData.isModelWater !== true
    && mesh.userData.isWaterRefractionBody !== true;
}

export function structuredWaterShoreTransition(waterBodyType: unknown): {
  transparency: number;
  edgeAlpha: number;
} {
  if (waterBodyType === 'ocean') return { transparency: 0, edgeAlpha: 0.28 };
  return waterBodyType === 'river'
    ? { transparency: 0.72, edgeAlpha: 0.2 }
    : { transparency: 0.62, edgeAlpha: 0.38 };
}

function scopedTargets(root: THREE.Object3D, scope: { target: string; tag?: string }): THREE.Object3D[] {
  if (scope.target === 'scene') return [root];
  const targets: THREE.Object3D[] = [];
  root.traverse((object) => {
    if (scope.target === 'asset-tag') {
      if (Array.isArray(object.userData.assetTags) && object.userData.assetTags.includes(scope.tag)) {
        targets.push(object);
      }
      return;
    }
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && matchesScope(mesh, scope)) targets.push(mesh);
  });
  return targets;
}

function scopedMeshes(root: THREE.Object3D, scope: { target: string; tag?: string }): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (const target of scopedTargets(root, scope)) {
    target.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && matchesScope(mesh, scope) && !meshes.includes(mesh)) meshes.push(mesh);
    });
  }
  return meshes;
}

function matchesScope(object: THREE.Object3D, scope: { target: string; tag?: string }): boolean {
  if (scope.target === 'scene') return true;
  if (scope.target === 'water') return hasMaterialTag(object, scope.tag ?? 'water');
  if (scope.target === 'material-tag') return hasMaterialTag(object, scope.tag ?? '');
  if (scope.target === 'asset-tag') {
    let current: THREE.Object3D | null = object;
    while (current) {
      if (Array.isArray(current.userData.assetTags) && current.userData.assetTags.includes(scope.tag)) return true;
      current = current.parent;
    }
  }
  return false;
}

function hasMaterialTag(object: THREE.Object3D, requested: string): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    const tags = Array.isArray(current.userData.materialTags) ? current.userData.materialTags : [];
    if (tags.some((entry: unknown) => {
      if (typeof entry === 'string') return entry === requested;
      if (!entry || typeof entry !== 'object') return false;
      const tag = String((entry as Record<string, unknown>).tag ?? '');
      const value = String((entry as Record<string, unknown>).value ?? '');
      return tag === requested || value === requested || `${tag}:${value}` === requested;
    })) return true;
    current = current.parent;
  }
  return false;
}

function materialThemeStyle(
  recipe: RuntimeMaterialTheme['recipe'],
  tag = ''
): { color: string; roughness: number; metalness: number } {
  const styles: Record<RuntimeMaterialTheme['recipe'], { color: string; roughness: number; metalness: number }> = {
    natural: { color: tag.includes('stone') ? '#8b8b83' : tag.includes('metal') ? '#9aa2a8' : '#6d8c4d', roughness: 0.76, metalness: tag.includes('metal') ? 0.72 : 0.04 },
    autumn: { color: tag.includes('bark') || tag.includes('wood') ? '#6f4528' : '#bd6b32', roughness: 0.82, metalness: 0.02 },
    winter: { color: tag.includes('stone') ? '#aab5b8' : '#b8c7c3', roughness: 0.88, metalness: 0.02 },
    weathered: { color: '#77766f', roughness: 0.94, metalness: tag.includes('metal') ? 0.38 : 0.01 },
    polished: { color: tag.includes('metal') ? '#b7c0c8' : '#9c9991', roughness: 0.24, metalness: tag.includes('metal') ? 0.86 : 0.08 },
    pastel: { color: '#c7b9d5', roughness: 0.72, metalness: 0.01 }
  };
  return styles[recipe];
}

function waterRecipe(recipe: RuntimeWaterStyle['recipe']): {
  mode: 'cartoon' | 'realistic' | 'hybrid';
  color: string;
  shallowColor: string;
  depthColor: string;
  opacity: number;
  waveStrength: number;
  waveSpeed: number;
  foamStrength: number;
  environmentReflectionStrength: number;
} {
  const recipes: Record<RuntimeWaterStyle['recipe'], {
    mode: 'cartoon' | 'realistic' | 'hybrid';
    color: string;
    shallowColor: string;
    depthColor: string;
    opacity: number;
    waveStrength: number;
    waveSpeed: number;
    foamStrength: number;
    environmentReflectionStrength: number;
  }> = {
    'calm-lake': { mode: 'realistic', color: '#347f7c', shallowColor: '#67aaa0', depthColor: '#173f49', opacity: 0.58, waveStrength: 0.2, waveSpeed: 0.3, foamStrength: 0.18, environmentReflectionStrength: 0.22 },
    'clear-river': { mode: 'hybrid', color: '#318a9a', shallowColor: '#6ebbb5', depthColor: '#1b4d60', opacity: 0.52, waveStrength: 0.42, waveSpeed: 0.75, foamStrength: 0.38, environmentReflectionStrength: 0.2 },
    stylized: { mode: 'cartoon', color: '#3689b2', shallowColor: '#62b8bd', depthColor: '#1a4c68', opacity: 0.62, waveStrength: 0.32, waveSpeed: 0.48, foamStrength: 0.72, environmentReflectionStrength: 0.18 },
    stormy: { mode: 'hybrid', color: '#344d5d', shallowColor: '#55717a', depthColor: '#152735', opacity: 0.68, waveStrength: 1.05, waveSpeed: 1.15, foamStrength: 1.1, environmentReflectionStrength: 0.16 }
  };
  return recipes[recipe];
}

function defaultWaterStyle(mesh: THREE.Mesh): RuntimeWaterStyle {
  const flowing = hasMaterialTag(mesh, 'river')
    || hasMaterialTag(mesh, 'water:fall')
    || hasMaterialTag(mesh, 'fall');
  return {
    scope: { target: 'water', tag: 'water' },
    recipe: flowing ? 'clear-river' : 'calm-lake'
  };
}

function temperatureTint(value: number): THREE.Color {
  const t = THREE.MathUtils.clamp(value, -1, 1);
  return t >= 0
    ? new THREE.Color(1, 1 - t * 0.08, 1 - t * 0.18)
    : new THREE.Color(1 + t * 0.16, 1 + t * 0.05, 1);
}

function outlineOverrides(params: RuntimeOutlineStyle['params']): Record<string, unknown> {
  return {
    ...(params.strength === undefined ? {} : {
      inkEdgeStrength: params.strength,
      curvatureStrength: params.strength
    }),
    ...(params.threshold === undefined ? {} : {
      inkEdgeThreshold: params.threshold,
      curvatureThreshold: params.threshold
    }),
    ...(params.width === undefined ? {} : {
      inkEdgeWidth: params.width,
      curvatureWidth: params.width
    }),
    ...(params.color === undefined ? {} : { inkColor: params.color }),
    ...(params.depthWeight === undefined ? {} : { edgeDepthWeight: params.depthWeight }),
    ...(params.normalWeight === undefined ? {} : { edgeNormalWeight: params.normalWeight }),
    ...(params.objectWeight === undefined ? {} : { edgeObjectWeight: params.objectWeight }),
    ...(params.materialWeight === undefined ? {} : { edgeMaterialWeight: params.materialWeight }),
    ...(params.noiseStrength === undefined ? {} : { inkNoiseStrength: params.noiseStrength }),
    ...(params.strokeVariation === undefined ? {} : { inkStrokeVariation: params.strokeVariation }),
    ...(params.echoCount === undefined ? {} : { inkEchoCount: params.echoCount }),
    ...(params.echoSpacing === undefined ? {} : { inkEchoSpacing: params.echoSpacing }),
    ...(params.echoAngle === undefined ? {} : { inkEchoAngle: params.echoAngle }),
    ...(params.echoStrength === undefined ? {} : { inkEchoStrength: params.echoStrength }),
    ...(params.echoColor === undefined ? {} : { inkEchoColor: params.echoColor })
  };
}

function numberValue(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function degrees(value: number | undefined): number | undefined {
  return value === undefined ? undefined : value * Math.PI / 180;
}
