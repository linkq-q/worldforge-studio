import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { applyMapOperations } from '../src/shared/mapOperations';
import { createEmptyMap, normalizeMap } from '../src/shared/map';
import { markAutomaticStonePaving, type SceneVisualZone } from '../src/shared/visualDirection';
import { buildEditableMapGroup } from '../src/client/mapRenderer';
import { DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE } from '../src/shared/renderPlan';

const courtyard: SceneVisualZone = {
  id:'square', tags:['paving'], intensity:1, center:[0,0], radius:5, material:'brick-paver',
  materialId:'mandala-farm-stone-cobblestone',
  region:{kind:'polygon',points:[[-5,-4],[5,-4],[4,0],[-5,-1]]}
};
const lane: SceneVisualZone = {
  id:'path',tags:['paving'],intensity:1,center:[0,1],radius:2,material:'cobblestone',
  region:{kind:'path',points:[[-6,4],[0,1],[2,-4]],width:2.3}
};

it('uses paving for a generated swatch-only courtyard and a connected cobble route, leaving prior and authored zones alone', () => {
  const base = createEmptyMap('test','roads',[20,12,20]);
  base.visualSemantics.zones = [{...lane,id:'prior'}];
  const live = {...base.visualSemantics,zones:[
    ...base.visualSemantics.zones, courtyard, lane, {...lane,id:'paint',materialId:'mandala-farm-stone'},
    {...lane,id:'different',material:'concrete' as const}, {...lane,id:'soil',tags:['soil'] as SceneVisualZone['tags']},
    {...courtyard,id:'bowl',marking:'skate-bowl' as const}
  ]};
  const result=markAutomaticStonePaving(live,base.visualSemantics)!;
  expect(result?.zones.filter(z=>z.marking==='stone-paving').map(z=>z.id)).toEqual(['square','path']);
  expect(result?.zones.find(z=>z.id==='bowl')?.marking).toBe('skate-bowl');
  expect(lane.marking).toBeUndefined();
  // A path already has a brick overlay only when no swatch suppresses that overlay.
  const paths={...base.visualSemantics,zones:[
    {...lane,id:'tiled',material:'brick-paver' as const},
    {...lane,id:'tint',material:'brick-paver' as const,materialId:courtyard.materialId},
    {...lane,id:'texture',material:'brick-paver' as const,materialId:'mandala-farm-stone'}
  ]};
  expect(markAutomaticStonePaving(paths,base.visualSemantics)?.zones.filter(z=>z.marking).map(z=>z.id)).toEqual(['tint']);
  const saved=normalizeMap({...base,visualSemantics:result});
  expect(saved.visualSemantics.zones.filter(z=>z.marking==='stone-paving')).toHaveLength(2);
  expect(markAutomaticStonePaving(base.visualSemantics,base.visualSemantics)).toBeUndefined();
});

afterEach(()=>{vi.unstubAllGlobals();});

function drawContext() {
  vi.stubGlobal('document',{createElement() {
    const canvas = {width:0,height:0,getContext:()=>ctx};
    const ctx:CanvasRenderingContext2D = new Proxy({
      canvas, createLinearGradient:()=>({addColorStop(){}}), createRadialGradient:()=>({addColorStop(){}}),
      getImageData:(_x:number,_y:number,width:number,height:number)=>({width,height,data:new Uint8ClampedArray(width*height*4)})
    } as unknown as CanvasRenderingContext2D,{get:(o,k)=>Reflect.get(o,k)??(()=>undefined)});
    return canvas;
  }});
}

function shaderFor(material: THREE.Material) {
  const shader={uniforms:{},vertexShader:THREE.ShaderLib.standard.vertexShader,
    fragmentShader:THREE.ShaderLib.standard.fragmentShader} as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader,{} as THREE.WebGLRenderer);
  return shader;
}

it('renders one stone finish, avoids scattered white stones, and releases the finish on disable or repaint',async()=>{
  drawContext();
  const m=createEmptyMap('fresh','roads',[20,14,20]);
  const current={...m.visualSemantics,zones:[lane]};
  m.visualSemantics=markAutomaticStonePaving(current,m.visualSemantics)!;
  const view=await buildEditableMapGroup(m,{terrainTextureSize:32});
  const terrain=view.group.getObjectByName('terrain') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
  const material=terrain.material;
  try{
    expect(view.modelsRoot.getObjectByName('road-bodies:cobblestone')).toBeUndefined();
    const shader=shaderFor(material),atlas=shader.uniforms.uPaver?.value as THREE.Texture;
    expect(atlas).toBeInstanceOf(THREE.Texture);
    expect(material.shadowSide).toBe(THREE.BackSide);
    expect(terrain.receiveShadow && terrain.castShadow).toBe(true);
    expect(atlas.anisotropy).toBeGreaterThanOrEqual(4);
    expect(shader.fragmentShader).toContain('uTerrainColorSurface');
    let disposed=0; atlas.addEventListener('dispose',()=>disposed++);
    view.setTerrainMaterialStyle({...DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE,roadDetailStrength:0});
    expect(shaderFor(material).uniforms.uPaver).toBeUndefined();
    expect(disposed).toBe(1);
    view.setTerrainMaterialStyle(DEFAULT_RUNTIME_TERRAIN_MATERIAL_STYLE);
    expect(shaderFor(material).uniforms.uPaver).toBeDefined();
    const repaint=applyMapOperations(m,[{type:'terrain.surface',surface:'paving',material:'cobblestone',
      zoneId:lane.id,region:lane.region!,intensity:1}]);
    view.refreshTerrain(repaint);
    expect(shaderFor(material).uniforms.uPaver).toBeUndefined();
    expect(view.modelsRoot.getObjectByName('road-bodies:cobblestone')).toBeDefined();
  } finally {view.dispose();}
});

it('shares a pressure mask with the near snow edge and respects other surfaces and locked finishes',async()=>{
  drawContext();
  const m=createEmptyMap('fresh','snow',[24,16,24]);
  const prior=m.visualSemantics;
  const snow: SceneVisualZone = {id:'ground',tags:['snow'],intensity:1,center:[0,0],radius:30};
  const fixed: SceneVisualZone = {...lane,id:'fix',locks:{intensity:true}};
  m.visualSemantics=markAutomaticStonePaving({...prior,zones:[snow,courtyard,fixed]},prior)!;
  expect(m.visualSemantics.zones[2].marking).toBeUndefined();
  const custom=normalizeMap({...m,visualSemantics:{...prior,zones:[{...m.visualSemantics.zones[1],materialId:'mandala-farm-stone'}]}});
  expect(custom.visualSemantics.zones[0].marking).toBeUndefined();
  const view=await buildEditableMapGroup(m,{terrainTextureSize:32});
  try{
    const shader=(name:string)=>shaderFor((view.group.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>).material);
    const ground=shader('terrain'),cap=shader('terrain-snow-layer');
    const blanket=view.group.getObjectByName('terrain-snow-layer') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    expect(blanket.material.shadowSide).toBe(THREE.BackSide);
    expect(blanket.receiveShadow && blanket.castShadow).toBe(true);
    expect(cap.uniforms.uLane?.value).toBeInstanceOf(THREE.DataTexture);
    expect(cap.uniforms.uLane.value).toBe(ground.uniforms.uLane.value);
    expect(cap.vertexShader).toContain('uLane');
  } finally {view.dispose();}
});
