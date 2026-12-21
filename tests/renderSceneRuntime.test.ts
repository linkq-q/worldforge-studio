import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  RenderSceneRuntime,
  applyRenderScheme,
  sampleRainRipplePoint,
  type RenderSchemeTargets
} from '../src/client/renderSceneRuntime';
import { RenderRuntimeAdapter } from '../src/client/renderRuntimeAdapter';
import { BUILTIN_RENDER_SCHEMES, createRenderScheme, MANDUCK_DAYLIGHT } from '../src/shared/renderScheme';
import { createEmptyMap } from '../src/shared/map';

const PLAIN_SCHEME = BUILTIN_RENDER_SCHEMES[0];
/** A builtin that actually carries a `RenderPlan`, so styling is observable. */
const STYLED_SCHEME = BUILTIN_RENDER_SCHEMES.find((scheme) => scheme.id === 'render-runtime-comic-print')!;

function createTargets() {
  const adapter = {
    resetScopedCapabilities: vi.fn(),
    applyOutline: vi.fn(),
    applyPresentation: vi.fn(),
    applyColorGrade: vi.fn(),
    applyPostQuality: vi.fn(),
    applyUnderwater: vi.fn(),
    applyDistanceFog: vi.fn(),
    applyScopedCapabilities: vi.fn()
  };
  const styleManager = { applyStyle: vi.fn(), setCartoonParams: vi.fn() };
  const hdriSky = { apply: vi.fn(async () => {}), clear: vi.fn() };
  const rendered = { setGrassStyle: vi.fn(), setLightingTimeOfDay: vi.fn() };
  const updateLighting = vi.fn();
  const targets: RenderSchemeTargets = {
    scene: new THREE.Scene(),
    // `configureRendererOutput` only writes two tone-mapping fields.
    renderer: { toneMapping: 0, toneMappingExposure: 1 } as unknown as THREE.WebGLRenderer,
    sunLight: new THREE.DirectionalLight(0xffffff, 1),
    hemisphereLight: new THREE.HemisphereLight(0xffffff, 0x000000, 1),
    styleManager,
    adapter,
    hdriSky,
    rendered,
    updateLighting
  };
  return { targets, adapter, styleManager, hdriSky, rendered, updateLighting };
}

describe('applyRenderScheme', () => {
  it('uses a raking indoor key and contact shading only for preset rooms on the high budget',()=>{
    const {targets}=createTargets();
    const map=createEmptyMap('陈列厅','display',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
    targets.map=map;
    map.lighting.indoorPreset='gallery';
    applyRenderScheme(targets,null);
    expect(targets.hemisphereLight.intensity).toBeLessThan(.96);
    expect(targets.sunLight.intensity).toBeGreaterThan(1.1);
    expect(targets.adapter.applyPostQuality).toHaveBeenLastCalledWith(expect.objectContaining({ssao:'strong',bloom:'off'}));
    Object.assign(targets,{getAdaptiveQuality:()=>.45});
    applyRenderScheme(targets,null);
    expect(targets.adapter.applyPostQuality).toHaveBeenLastCalledWith(expect.objectContaining({ssao:'off'}));
    Object.assign(targets,{getAdaptiveQuality:()=>1});
    map.lighting.indoorPreset='workshop';
    applyRenderScheme(targets,null);
    expect(targets.adapter.applyPostQuality).toHaveBeenLastCalledWith(expect.objectContaining({ssao:'off'}));
    expect(targets.hemisphereLight.intensity).toBeCloseTo(1.088);
  });

  it.each(['warm-workshop','gallery','clean-daylight'] as const)('keeps a clear key over ambient in deep halls with the %s finish', preset=>{
    const {targets}=createTargets();
    const map=createEmptyMap('A','deep',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
    targets.map=map;
    map.lighting.indoorPreset=preset;
    applyRenderScheme(targets,null);
    expect(targets.adapter.applyColorGrade).toHaveBeenLastCalledWith(expect.objectContaining({shadowLift:expect.any(Number)}));
    const fill=targets.hemisphereLight.intensity;
    expect(fill).toBeGreaterThan(.22);
    expect(targets.sunLight.intensity/fill).toBeGreaterThan(3.5);
    map.room!.openings.push({id:'window1',kind:'window',wall:'east',offset:1,bottom:2,width:4,height:2});
    map.lighting.indoorDaylight=true;
    applyRenderScheme(targets,null);
    expect(targets.sunLight.intensity/targets.hemisphereLight.intensity).toBeGreaterThan(5);
    expect(targets.hemisphereLight.intensity).toBeGreaterThan(.23);
  });

  it('restores the original tone pass when leaving farm daylight',()=>{
    const material = new THREE.ShaderMaterial({
      fragmentShader:'color *= uTint; gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);'
    });
    const source=material.fragmentShader;
    const adapter=Object.assign(Object.create(RenderRuntimeAdapter.prototype),{
      frameCoordinator:{setPassEnabled:vi.fn()},toneMapPass:{material},setNumber:vi.fn(),setVector3:vi.fn()
    });
    const render=(farm=false)=>adapter.applyColorGrade({recipe:'neutral',farm});
    render(true);
    const tinted=material.fragmentShader;
    expect(tinted).toContain('farmHighlight');
    expect(tinted).not.toContain('vec4(clamp(color');
    render(true);expect(material.fragmentShader).toBe(tinted);
    render();expect(material.fragmentShader).toBe(source);
    material.dispose();
  });

  it('uses the exact farm light colours once and removes them on a switch', () => {
    const {targets,hdriSky}=createTargets();
    const farm=BUILTIN_RENDER_SCHEMES.find(s=>s.id==='render-manduck-farm')!;
    applyRenderScheme(targets, farm);
    expect(targets.sunLight.color.getHexString()).toBe('fecc7c');
    expect(targets.sunLight.intensity).toBe(7.01);
    expect(targets.hemisphereLight.intensity).toBe(3.98);
    expect(targets.hemisphereLight.groundColor.getHexString()).toBe('917e8d');
    expect(hdriSky.apply).toHaveBeenLastCalledWith(expect.objectContaining({texture:'farm-clouds-blue-4k-v8.png'}));
    applyRenderScheme(targets, MANDUCK_DAYLIGHT);
    expect(targets.sunLight.intensity).toBe(3.32);
  });

  it('removes local scattering when clearing the scheme', () => {
    const { targets } = createTargets();
    const volumetricLight = { apply: vi.fn(), clear: vi.fn() };
    targets.volumetricLight = volumetricLight;
    applyRenderScheme(targets, STYLED_SCHEME);
    applyRenderScheme(targets, null);
    expect(volumetricLight.clear).toHaveBeenCalledOnce();
  });

  it('pushes a scheme onto lights, exposure, fog and the runtime adapter', () => {
    const { targets, adapter, styleManager, rendered } = createTargets();
    const scheme = STYLED_SCHEME;

    applyRenderScheme(targets, scheme);

    const settings = scheme.settings;
    expect((targets.scene.background as THREE.Color).getHexString())
      .toBe(new THREE.Color(settings.background).getHexString());
    expect(targets.renderer.toneMappingExposure).toBe(settings.exposure);
    expect(targets.hemisphereLight.intensity).toBe(settings.hemisphereIntensity);
    expect(adapter.applyDistanceFog).toHaveBeenCalledWith(settings.fogColor, settings.fogDensity);
    expect(adapter.resetScopedCapabilities).toHaveBeenCalled();
    expect(rendered.setGrassStyle).toHaveBeenCalled();
    // The plan names an outline and a presentation module; both must arrive.
    expect(styleManager.applyStyle).toHaveBeenCalledWith(
      expect.objectContaining({ renderMode: 'cel' })
    );
    expect(adapter.applyOutline).not.toHaveBeenLastCalledWith({ mode: 'none', params: {} });
    expect(adapter.applyPresentation.mock.lastCall?.[0].mode).not.toBe('none');
  });

  it('restores the neutral look and drops the sky when no scheme is selected', () => {
    const { targets, adapter, styleManager, hdriSky, updateLighting } = createTargets();

    // Start from a styled scheme so a leftover capability would be visible.
    applyRenderScheme(targets, STYLED_SCHEME);
    applyRenderScheme(targets, null);

    expect(styleManager.applyStyle).toHaveBeenLastCalledWith({ renderMode: 'pbr' });
    expect(adapter.applyPostQuality)
      .toHaveBeenLastCalledWith({ bloom: 'off', ssao: 'off', depthOfField: 'off' });
    expect(adapter.applyDistanceFog).toHaveBeenLastCalledWith('#111719', 0);
    expect(adapter.applyUnderwater).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'off' }));
    expect(adapter.applyScopedCapabilities).toHaveBeenLastCalledWith([], [], []);
    expect(targets.sunLight.intensity).toBe(2.5);
    // The styled pass applied a sky; clearing the scheme has to take it back off.
    expect(hdriSky.apply).toHaveBeenCalledTimes(1);
    expect(hdriSky.clear).toHaveBeenCalledTimes(1);
    expect(updateLighting).toHaveBeenCalled();
  });

  it('keeps unschemed outdoor maps readable against a neutral daylight background', () => {
    const { targets } = createTargets();
    targets.map = createEmptyMap('outdoor', 'outdoor', [500, 80, 500], 'voxel', 'outdoor', [500, 80, 500]);
    applyRenderScheme(targets, null);
    expect((targets.scene.background as THREE.Color).getHex()).toBe(0x94afb6);
    targets.map = createEmptyMap('indoor', 'indoor', [10, 3, 8], 'voxel', 'indoor', [10, 3, 8]);
    applyRenderScheme(targets, null);
    expect((targets.scene.background as THREE.Color).getHex()).toBe(0x111719);
  });

  it('keeps the physical underwater view available on an unschemed water map', () => {
    const { targets, adapter } = createTargets();
    const map = createEmptyMap('coast', 'coast', [500, 80, 500], 'voxel', 'outdoor', [500, 80, 500]);
    map.waterBodies = [{
      id: 'sea', name: 'Sea', type: 'ocean', level: 0, depth: 8, width: 1,
      points: [[-250, -250], [250, -250], [250, 250], [-250, 250]], shorelineSmoothness: 0
    }];
    targets.map = map;

    applyRenderScheme(targets, null);

    expect(adapter.applyUnderwater).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'clear' }));
  });

  it('uses an indoor night profile instead of the outdoor daylight path', () => {
    const { targets, rendered } = createTargets();
    targets.map = createEmptyMap('night room', 'night-room', [10, 3, 8], 'voxel', 'indoor', [10, 3, 8]);
    const scheme = createRenderScheme({
      name: 'indoor night',
      settings: PLAIN_SCHEME.settings,
      renderPlan: {
        version: 2,
        baseSchemeId: PLAIN_SCHEME.id,
        visualDirection: {
          version: 1,
          contrastMode: 'bright-cartoon',
          timeOfDay: 'night',
          temperature: 'cool',
          palette: {
            sky: '#17233f', keyLight: '#9bb8e8', fillLight: '#4b628f', shadow: '#171d2d',
            fog: '#151b2d', waterBias: '#294768', accent: '#ffd39a'
          },
          atmosphereFx: { masterStrength: 0.1, pollen: 0, vapor: 0, dust: 0 }
        },
        modules: []
      }
    });

    applyRenderScheme(targets, scheme);

    expect(rendered.setLightingTimeOfDay).toHaveBeenCalledWith('night');
    expect(targets.sunLight.intensity).toBeLessThan(0.2);
    expect(targets.hemisphereLight.intensity).toBeLessThan(0.1);
    expect(targets.renderer.toneMappingExposure).toBeGreaterThan(scheme.settings.exposure);
  });

  it('keeps readable room-scale fill in indoor daylight', () => {
    const { targets } = createTargets();
    targets.map = createEmptyMap('day room', 'day-room', [10, 3, 8], 'voxel', 'indoor', [10, 3, 8]);

    applyRenderScheme(targets, PLAIN_SCHEME);

    expect(targets.hemisphereLight.intensity).toBeGreaterThan(PLAIN_SCHEME.settings.hemisphereIntensity * 0.6);
  });

  it('treats an explicit night recipe as night even when an older visual direction says noon', () => {
    const { targets, rendered } = createTargets();
    targets.map = createEmptyMap('night override', 'night-override', [10, 3, 8], 'voxel', 'indoor', [10, 3, 8]);
    const scheme = createRenderScheme({
      name: 'night override',
      settings: PLAIN_SCHEME.settings,
      renderPlan: {
        version: 2,
        baseSchemeId: PLAIN_SCHEME.id,
        visualDirection: {
          version: 1,
          contrastMode: 'bright-cartoon',
          timeOfDay: 'noon',
          temperature: 'cool',
          palette: {
            sky: '#17233f', keyLight: '#9bb8e8', fillLight: '#4b628f', shadow: '#171d2d',
            fog: '#151b2d', waterBias: '#294768', accent: '#ffd39a'
          },
          atmosphereFx: { masterStrength: 0.1, pollen: 0, vapor: 0, dust: 0 }
        },
        modules: [{ id: 'runtime.light-rig', params: { recipe: 'night' } }]
      }
    });

    applyRenderScheme(targets, scheme);

    expect(rendered.setLightingTimeOfDay).toHaveBeenCalledWith('night');
  });

  it('leaves the scene unstyled when the scheme carries no render plan', () => {
    const { targets, adapter, hdriSky, rendered } = createTargets();
    const scheme = createRenderScheme({
      name: 'plain',
      settings: {
        ...PLAIN_SCHEME.settings,
        fogColor: '#8899aa',
        hemisphereSkyColor: '#ccddee',
        hemisphereGroundColor: '#252b35',
        sunColor: '#ffd0a0'
      }
    });
    expect(scheme.renderPlan).toBeUndefined();

    applyRenderScheme(targets, scheme);

    expect(adapter.applyOutline).toHaveBeenLastCalledWith({ mode: 'none', params: {} });
    expect(adapter.applyColorGrade).toHaveBeenLastCalledWith({ recipe: 'neutral' });
    expect(adapter.applyScopedCapabilities).toHaveBeenLastCalledWith([], [], []);
    expect(rendered.setGrassStyle.mock.lastCall?.[0]).toMatchObject({
      rootColor: expect.not.stringMatching(/^#72ad49$/i),
      tipColor: expect.not.stringMatching(/^#b7df76$/i),
      groundColor: expect.not.stringMatching(/^#669746$/i)
    });
    // A scheme without a plan must not leave a previous panorama on the dome.
    expect(hdriSky.clear).toHaveBeenCalled();
  });

  it('applies a saved developer underwater capability without changing builtin schemes', () => {
    const { targets, adapter } = createTargets();
    const scheme = createRenderScheme({
      name: 'underwater review',
      settings: PLAIN_SCHEME.settings,
      renderPlan: {
        version: 2,
        baseSchemeId: PLAIN_SCHEME.id,
        modules: [{
          id: 'runtime.underwater',
          params: { mode: 'clear', visibilityDistance: 42, tint: '#19747d', scatterStrength: 0.7, causticStrength: 0.25 }
        }]
      }
    });

    applyRenderScheme(targets, scheme);

    expect(adapter.applyUnderwater).toHaveBeenCalledWith({
      mode: 'clear', visibilityDistance: 42, tint: '#19747d', scatterStrength: 0.7, causticStrength: 0.25
    });
  });

  it('keeps a legacy plan\'s HDRI after discarding removed streak settings', () => {
    const { targets, hdriSky } = createTargets();
    const scheme = createRenderScheme({
      name: 'legacy HDRI',
      settings: PLAIN_SCHEME.settings,
      renderPlan: {
        version: 2,
        baseSchemeId: PLAIN_SCHEME.id,
        modules: [
          { id: 'environment.hdri', params: { texture: 'night-forest.hdr' } },
          { id: 'runtime.atmosphere-fx', params: { masterStrength: 0.5, sunShafts: 0.8, windStreaks: 0.6 } }
        ]
      }
    });

    expect(scheme.renderPlan?.modules.find((module) => module.id === 'runtime.atmosphere-fx')?.params)
      .toEqual({ masterStrength: 0.5 });

    applyRenderScheme(targets, scheme);

    expect(hdriSky.apply).toHaveBeenCalledWith(expect.objectContaining({ texture: 'night-forest.hdr' }));
  });

  it('keeps explicit grass colors while deriving the remaining colors from the environment', () => {
    const { targets, rendered } = createTargets();
    const scheme = createRenderScheme({
      name: 'manual grass',
      settings: { ...PLAIN_SCHEME.settings, hemisphereGroundColor: '#182536', sunColor: '#ffbb88' },
      renderPlan: {
        version: 2,
        baseSchemeId: PLAIN_SCHEME.id,
        modules: [{ id: 'runtime.grass-style', params: { rootColor: '#123456' } }]
      }
    });

    applyRenderScheme(targets, scheme);

    expect(rendered.setGrassStyle.mock.lastCall?.[0]).toMatchObject({
      rootColor: '#123456',
      tipColor: expect.not.stringMatching(/^#b7df76$/i)
    });
  });
});

describe('RenderSceneRuntime sizing', () => {
  it('forwards shadow quality to the sun fit and restores the original bias when switching back', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(96, 48, 96));
    mesh.castShadow = mesh.receiveShadow = true;
    const group = new THREE.Group().add(mesh);
    const sun = new THREE.DirectionalLight();
    const target = new THREE.Object3D();
    new THREE.Scene().add(group, sun, target);
    const settings = { sunAzimuth: -48, sunElevation: 38, shadowSoftness: 0.5, shadowQuality: 2 };
    const runtime = Object.assign(Object.create(RenderSceneRuntime.prototype), {
      rendered: { group }, sunLight: sun, sunTarget: target,
      renderer: { capabilities: { maxTextureSize: 8192 } },
      baseSunPosition: new THREE.Vector3(), outdoorSettings: settings
    }) as RenderSceneRuntime;
    runtime.updateLighting();
    expect(sun.shadow.bias * (sun.shadow.camera.far - sun.shadow.camera.near)).toBeCloseTo(-0.002, 12);
    expect(sun.shadow.normalBias).toBe(0.003);
    expect(sun.shadow.mapSize.x).toBe(8192);
    settings.shadowQuality = 1;
    runtime.updateLighting();
    expect(sun.shadow.bias).toBe(-0.00008);
    expect(sun.shadow.normalBias).toBe(0.02);
    expect(sun.shadow.mapSize.x).toBe(4096);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  function shadowFixture() {
    const { targets, adapter, rendered } = createTargets();
    const material = new THREE.MeshStandardMaterial();
    const second = new THREE.MeshStandardMaterial();
    const geometry = new THREE.BoxGeometry();
    const modelsRoot = new THREE.Group().add(
      new THREE.Mesh(geometry, material),
      new THREE.Mesh(geometry, [material, second])
    );
    const group = new THREE.Group().add(modelsRoot);
    const outdoorShadows = { clear: vi.fn(), apply: vi.fn() };
    const runtime = Object.assign(Object.create(RenderSceneRuntime.prototype), targets, {
      renderer: { shadowMap: { type: THREE.PCFSoftShadowMap } },
      meshRegistry: new Map(),
      rendered: { ...rendered, group, modelsRoot },
      adapter: { ...adapter, applyOutdoorLighting: vi.fn() },
      outdoorMaterials: { clear: vi.fn(), apply: vi.fn() },
      outdoorProbe: { clear: vi.fn() },
      outdoorSpatial: { clear: vi.fn(), apply: vi.fn() },
      outdoorShadows,
      outdoorEdges: { clear: vi.fn(), apply: vi.fn() },
      outdoorAtmosphere: { clear: vi.fn(), apply: vi.fn() },
      outdoorSunDirection: new THREE.Vector3(),
      sunTarget: new THREE.Object3D(),
      weather: { apply: vi.fn() },
      applySurfaceCapabilities: vi.fn(), captureWeatherBase: vi.fn(), syncAtmosphereFx: vi.fn()
    }) as RenderSceneRuntime;
    return { runtime, targets, material, second, geometry, outdoorShadows, group };
  }

  it('uses the preview map’s daylight preset only when no explicit scheme overrides it', () => {
    const { runtime, targets, material, second, geometry } = shadowFixture();
    runtime.map = createEmptyMap('码头', 'test', [60, 16, 60]);
    runtime.map.renderSchemeId = MANDUCK_DAYLIGHT.id;
    runtime.applyScheme(null);
    expect(targets.hdriSky.apply).toHaveBeenCalledWith(expect.objectContaining({ texture:'farm-clouds-blue-4k-v8.png' }));
    expect(runtime.hemisphereLight.intensity).toBe(MANDUCK_DAYLIGHT.settings.hemisphereIntensity);
    runtime.applyScheme(STYLED_SCHEME);
    expect(runtime.hemisphereLight.intensity).toBe(STYLED_SCHEME.settings.hemisphereIntensity);
    runtime.map.renderSchemeId = null;
    runtime.applyScheme(null);
    expect(targets.hdriSky.clear).toHaveBeenCalled();
    expect(runtime.hemisphereLight.intensity).not.toBe(MANDUCK_DAYLIGHT.settings.hemisphereIntensity);
    material.dispose(); second.dispose(); geometry.dispose();
  });

  it('invalidates untagged and shared materials only when the shadow filter changes', () => {
    const { runtime, targets, material, second, geometry, outdoorShadows, group } = shadowFixture();
    const scheme = createRenderScheme({ name: 'sunlit filter', settings: PLAIN_SCHEME.settings,
      renderPlan: { version: 2, baseSchemeId: PLAIN_SCHEME.id, modules: [{
        id: 'runtime.outdoor-lighting', params: { quality: 2, shadowQuality: 2, shadowSoftness: 0.5,
          materialDetail: 0, reflections: 0, bounce: 0 }
      }] }
    });
    const version = material.version;
    runtime.applyScheme(scheme);
    expect(runtime.renderer.shadowMap.type).toBe(THREE.PCFShadowMap);
    expect(material.version).toBe(version + 1);
    expect(second.version).toBe(1);
    expect(outdoorShadows.apply).toHaveBeenLastCalledWith(group, targets.sunLight, 0.5, 2);
    runtime.applyScheme(scheme);
    expect(material.version).toBe(version + 1);
    runtime.applyScheme(null);
    expect(runtime.renderer.shadowMap.type).toBe(THREE.PCFSoftShadowMap);
    expect(material.version).toBe(version + 2);
    runtime.applyScheme(null);
    expect(material.version).toBe(version + 2);
    material.dispose(); second.dispose(); geometry.dispose();
  });

  it('does not reset the WebGL canvas when its size is unchanged', () => {
    let pixelRatio = 2;
    const camera = {
      aspect: 1,
      updateProjectionMatrix: vi.fn()
    };
    const renderer = {
      getPixelRatio: () => pixelRatio,
      setSize: vi.fn()
    };
    const adapter = { setSize: vi.fn() };
    const runtime = Object.assign(Object.create(RenderSceneRuntime.prototype), {
      camera,
      renderer,
      adapter
    }) as RenderSceneRuntime;

    runtime.setSize(800, 600);
    runtime.setSize(800, 600);

    expect(renderer.setSize).toHaveBeenCalledTimes(1);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(1);
    expect(adapter.setSize).toHaveBeenCalledTimes(1);

    pixelRatio = 1;
    runtime.setSize(800, 600);

    expect(renderer.setSize).toHaveBeenCalledTimes(1);
    expect(adapter.setSize).toHaveBeenCalledTimes(2);
  });

  it('resizes post-process targets in the same frame as an adaptive pixel-ratio change', () => {
    let pixelRatio = 2;
    const renderer = {
      getPixelRatio: () => pixelRatio,
      setPixelRatio: vi.fn((value: number) => { pixelRatio = value; }),
      setSize: vi.fn()
    };
    const adapter = {
      setSize: vi.fn(),
      applyAtmosphereFx: vi.fn()
    };
    const runtime = Object.assign(Object.create(RenderSceneRuntime.prototype), {
      renderer,
      adapter,
      atmosphereFx: { setQuality: vi.fn() },
      meshRegistry: new Map(),
      rendered: { setLightingQuality: vi.fn(), setSandFlowStrength: vi.fn() },
      camera: { aspect: 1, updateProjectionMatrix: vi.fn() },
      basePixelRatio: 2,
      adaptiveQuality: 1,
      width: 800,
      height: 600,
      pixelRatio: 2,
      map: null
    }) as RenderSceneRuntime;

    runtime.setAdaptiveQuality(0.68);

    expect(renderer.setPixelRatio).toHaveBeenCalledOnce();
    expect(adapter.setSize).toHaveBeenCalledWith(800, 600);
    expect(runtime.rendered!.setLightingQuality).toHaveBeenCalledWith(0.68);
  });

  it('keeps the composer pixel ratio in sync with its render targets', () => {
    const composer = { setPixelRatio: vi.fn(), setSize: vi.fn() };
    const target = () => ({ setSize: vi.fn() });
    const normalTarget = target();
    const edgeTarget = target();
    const boundaryTarget = target();
    const edgePass = target();
    const adapter = Object.assign(Object.create(RenderRuntimeAdapter.prototype), {
      renderer: {
        getPixelRatio: () => 1,
        getDrawingBufferSize: (size: THREE.Vector2) => size.set(800, 600)
      },
      composer,
      normalTarget,
      edgeTarget,
      boundaryTarget,
      edgePass,
      inkPass: { uniforms: { uResolution: { value: new THREE.Vector2() } } },
      comicPass: { uniforms: { uResolution: { value: new THREE.Vector2() } } },
      sketchPass: { uniforms: { uResolution: { value: new THREE.Vector2() } } },
      curvaturePass: { uniforms: { uTexelSize: { value: new THREE.Vector2() } } },
      width: 800,
      height: 600,
      pixelRatio: 2
    }) as RenderRuntimeAdapter;

    adapter.setSize(800, 600);

    expect(composer.setPixelRatio).toHaveBeenCalledWith(1);
    expect(composer.setSize).toHaveBeenCalledWith(800, 600);
    for (const renderTarget of [normalTarget, edgeTarget, boundaryTarget, edgePass]) {
      expect(renderTarget.setSize).toHaveBeenCalledWith(800, 600);
    }
  });
});

describe('rain water ripples', () => {
  it('samples rain impacts inside a natural water body near the camera', () => {
    const map = createEmptyMap('rain lake', 'rain-lake', [24, 8, 24]);
    map.waterBodies = [{
      id: 'lake',
      name: 'lake',
      type: 'lake',
      level: 0,
      depth: 1,
      width: 8,
      points: [[-6, -6], [6, -6], [6, 6], [-6, 6]]
    }];

    const impact = sampleRainRipplePoint(map, 0, 0, 3);

    expect(impact).toEqual(expect.objectContaining({ waterBodyId: 'lake' }));
    expect(Math.abs(impact!.x)).toBeLessThanOrEqual(6);
    expect(Math.abs(impact!.z)).toBeLessThanOrEqual(6);
  });

  it('routes active rain into the natural-water ripple adapter', () => {
    const map = createEmptyMap('rain lake', 'rain-lake', [24, 8, 24]);
    map.waterBodies = [{
      id: 'lake', name: 'lake', type: 'lake', level: 0, depth: 1, width: 8,
      points: [[-6, -6], [6, -6], [6, 6], [-6, 6]]
    }];
    const addRainRipple = vi.fn();
    const runtime = Object.assign(Object.create(RenderSceneRuntime.prototype), {
      map,
      camera: new THREE.PerspectiveCamera(),
      weather: { update: () => ({
        enabled: true,
        precipitationKind: 'rain',
        precipitation: 1,
        lightningFlash: 0
      }) },
      applyWeatherFrame: vi.fn(),
      rendered: { update: vi.fn() },
      atmosphereFx: { update: vi.fn() },
      adapter: {
        addRainRipple,
        getContentVisibilityDistance: () => 100,
        isUnderwaterEnabled: () => false,
        tick: vi.fn(),
        render: vi.fn()
      },
      rainRippleBudget: 1,
      drawWithSharedGlass: (draw: () => void) => draw(),
      rainRippleSequence: 0
    }) as RenderSceneRuntime;

    runtime.renderFrame(1 / 60, 4);

    expect(addRainRipple).toHaveBeenCalledWith('lake', expect.any(Number), expect.any(Number), 4);
  });
});
