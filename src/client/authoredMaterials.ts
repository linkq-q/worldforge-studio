import * as THREE from 'three';
import { addMaterialShaderPatch, hasMaterialShaderPatch } from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { mandalaMaterialUrl } from './mandalaMaterialUrls';

const images = new Map<string, Promise<HTMLImageElement>>();
const decoded = new Map<string, HTMLImageElement>();
export function loadAuthoredImage(id?: string): Promise<HTMLImageElement | undefined> | undefined {
  const recipe = getMandalaMaterial(id);
  if (!recipe || typeof Image === 'undefined') return;
  let pending = images.get(recipe.id);
  if (!pending) {
    pending = new THREE.ImageLoader().loadAsync(mandalaMaterialUrl(recipe.url)).then(img => {
      decoded.set(recipe.id, img);
      return img;
    }).catch(error => { images.delete(recipe.id); throw error; });
    images.set(recipe.id, pending);
  }
  return pending;
}

export function authoredPattern(ctx: CanvasRenderingContext2D, id: string | undefined, pixelsPerMeter: [number, number]) {
  const recipe = getMandalaMaterial(id);
  const img = recipe && decoded.get(recipe.id);
  if (!recipe || !img) return null;
  const pattern = ctx.createPattern(img, 'repeat');
  pattern?.setTransform(new DOMMatrix().scale(
    pixelsPerMeter[0] * recipe.tileMeters[0] / img.width, pixelsPerMeter[1] * recipe.tileMeters[1] / img.height
  ));
  return pattern;
}

const textures = new Map<string, {texture: THREE.Texture; ready: {value: boolean}; users: number}>();

/** Resolve the compiled layer too, so inherited and unqualified fabric tags match explicit stripes. */
export function authoredMaterialLayers<T>(layers: T[], id: unknown, target: THREE.Material | THREE.Material[]): T[] {
  const recipe = getMandalaMaterial(id);
  return layers.filter(layer => {
    const effect = layer as {type?: string; params?: {pattern?: number; colorLo?: number[]}} | null;
    if (effect?.type !== 'Triplanar') return true;
    if (recipe && recipe.method !== '原模型基色') return false;
    const { pattern, colorLo } = effect.params ?? {};
    // Voxel fabric presets 7/8 are vertical/horizontal. Keep checks and other stripe colors.
    if ((pattern !== 7 && pattern !== 8) || !colorLo ||
        colorLo[0] !== 0.78 || colorLo[1] !== 0.035 || colorLo[2] !== 0.025) return true;
    if (!recipe || recipe.category === '织物') {
      for (const material of Array.isArray(target) ? target : [target]) applyCanvasFinish(material);
    }
    return false;
  });
}

function applyCanvasFinish(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  // Use the finish slot so a catalog swatch cannot flatten the original panel and trim colors.
  addMaterialShaderPatch(material, 'wf-authored-finish', shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 wfCanvasUv;')
      .replace('#include <project_vertex>', 'wfCanvasUv = uv;\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 wfCanvasUv;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 thread = wfCanvasUv * 72.0;
        vec2 fade = 1.0 - smoothstep(vec2(0.12), vec2(0.45), fwidth(thread));
        diffuseColor.rgb *= 0.98 + 0.028 * dot(sin(thread * 6.283185), fade);`);
  }, { order: 800, cacheKey: () => 'wf-canvas' });
}

/** One shared tile per catalog ID, including detail-only finishes.
 * The last material releases the texture. A missing image leaves the tint intact. */
export function acquireAuthoredTile(material: THREE.Material, id: string) {
  let entry = textures.get(id);
  if (!entry) {
    const texture = new THREE.Texture();
    const ready = {value:false};
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    loadAuthoredImage(id)?.then(img => {
      if (img && textures.get(id)?.texture===texture) {
        texture.image=img;
        texture.needsUpdate=true;
        ready.value=true;
      }
    }).catch(error=>console.warn('材质贴图载入失败',id,error));
    entry={texture,ready,users:0};
    textures.set(id,entry);
  }
  const tile=entry;
  tile.users++;
  const release=()=>{
    material.removeEventListener('dispose',release);
    if (--tile.users===0) {tile.texture.dispose();textures.delete(id)}
  };
  material.addEventListener('dispose', release);
  return tile;
}

/** Apply one shared texture per catalog ID. No instance masks or per-object render rules. */
export function applyAuthoredMaterial(material: THREE.Material, id: unknown): void {
  const recipe = getMandalaMaterial(id);
  if (!recipe || !(material instanceof THREE.MeshStandardMaterial) || hasMaterialShaderPatch(material, 'wf-authored-finish')) return;
  if (recipe.roughness !== undefined) material.roughness = recipe.roughness;
  if (recipe.metalness !== undefined) material.metalness = recipe.metalness;
  const colorOnly = recipe.method === '原模型基色';
  const entry = colorOnly ? undefined : acquireAuthoredTile(material,recipe.id);
  const base = new THREE.Color(recipe.colors[0]);
  addMaterialShaderPatch(material, 'wf-authored-finish', shader => {
    shader.uniforms.wfFinishColor = {value: base};
    let sample = 'wfFinishColor';
    if (entry) {
      shader.uniforms.wfFinishTile = {value: entry.texture};
      shader.uniforms.wfFinishReady = entry.ready;
      shader.uniforms.wfFinishMeters = {value: new THREE.Vector2(...recipe.tileMeters)};
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 wfFinishUv; uniform vec2 wfFinishMeters;')
        .replace('#include <project_vertex>', `
        mat3 wfBasis = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wfBasis = wfBasis * mat3(instanceMatrix);
        #endif
        #ifdef USE_BATCHING
          wfBasis = wfBasis * mat3(batchingMatrix);
        #endif
        vec3 wfScale = max(vec3(length(wfBasis[0]),length(wfBasis[1]),length(wfBasis[2])),vec3(0.0001));
        vec3 wfPoint = transformed * wfScale; vec3 wfAxis = abs(normal / wfScale);
        wfFinishUv = (wfAxis.y >= max(wfAxis.x,wfAxis.z) ? wfPoint.xz : (wfAxis.x >= wfAxis.z ? wfPoint.zy : wfPoint.xy))
          / wfFinishMeters;
        #include <project_vertex>`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 wfFinishUv; uniform sampler2D wfFinishTile; uniform bool wfFinishReady;');
      sample = 'wfFinishReady ? texture2D(wfFinishTile,wfFinishUv).rgb : wfFinishColor';
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 wfFinishColor;')
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb = ${sample};`);
  }, { order: 800, cacheKey: () => colorOnly ? 'wf-finish-color' : 'wf-finish-tile' });
}
