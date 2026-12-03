import * as THREE from 'three';
import { adaptiveQualityScale } from './adaptiveRenderQuality';

/** Reuse the authored tint, Fresnel and shape while avoiding the extra scene pass for refractive glass. */
export function createGlassQualityControl(root: THREE.Object3D): (quality: number) => void {
  const panes: Array<{ mesh: THREE.Mesh; castShadow: boolean }> = [];
  const sources = new Map<THREE.MeshPhysicalMaterial, { transmission: number; opacity: number; singlePass: boolean }>();
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const glass = materials.filter((m): m is THREE.MeshPhysicalMaterial =>
      m instanceof THREE.MeshPhysicalMaterial && m.transparent && m.userData.effectMaterialType === 'Glass');
    for (const m of glass) {
      if (!sources.has(m)) sources.set(m, { transmission: m.transmission, opacity: m.opacity, singlePass: m.forceSinglePass });
    }
    if (glass.length && glass.length === materials.length) panes.push({ mesh, castShadow: mesh.castShadow });
  });
  return quality => {
    const reduced = quality <= adaptiveQualityScale('balanced');
    const useAlpha = quality <= adaptiveQualityScale('performance');
    for (const { mesh, castShadow } of panes) mesh.castShadow = reduced ? false : castShadow;
    for (const [m, source] of sources) {
      const transmission = useAlpha ? 0 : source.transmission;
      if ((m.transmission > 0) !== (transmission > 0)) m.needsUpdate = true;
      m.transmission = transmission;
      m.forceSinglePass = reduced || source.singlePass;
      m.opacity = useAlpha && source.transmission > 0 ? Math.max(0.16, 1 - source.transmission * 0.7) : source.opacity;
    }
  };
}

/** Keep editable materials independent. Share identical optical state only during the draw. */
export function createGlassDrawPool(meshes: Iterable<THREE.Mesh>): (draw: () => void) => void {
  type Glass = THREE.MeshPhysicalMaterial;
  const byOptics = new Map<string, Glass>();
  const copies: Array<{ mesh: THREE.Mesh; original: Glass; shared: Glass; version: number; sharedVersion: number }> = [];
  for (const mesh of meshes) {
    const m = mesh.material;
    if (!(m instanceof THREE.MeshPhysicalMaterial) || !m.userData.glassParams || m.userData.effectMaterialType !== 'Glass') continue;
    const patches = m.userData.shaderPatchChain as Array<{key: string}> | undefined;
    // Per-part art, weather and custom shaders can carry independent uniforms.
    if (!patches?.length || patches.some(p => p.key !== 'glassFresnel' && p.key !== 'effectVariant')) continue;
    if (Object.values(m).some(v => v?.isTexture && v !== m.envMap) || m.clippingPlanes) continue;
    const key = JSON.stringify([m.userData.glassParams, m.userData.effectVariant, m.customProgramCacheKey(),
      m.side, m.blending, m.depthTest, m.depthWrite, m.transparent, m.flatShading, m.toneMapped]);
    const shared = byOptics.get(key);
    if (!shared) byOptics.set(key, m);
    else if (shared !== m) copies.push({mesh, original: m, shared, version: m.version, sharedVersion: shared.version});
  }
  const active: typeof copies = [];
  return draw => {
    try {
      for (const entry of copies) {
        const { mesh, original, shared } = entry;
        if (mesh.material !== original || original.version !== entry.version || shared.version !== entry.sharedVersion
          || !original.color.equals(shared.color) || !original.emissive.equals(shared.emissive)
          || original.opacity !== shared.opacity || original.transmission !== shared.transmission
          || original.roughness !== shared.roughness || original.metalness !== shared.metalness
          || original.emissiveIntensity !== shared.emissiveIntensity || original.envMap !== shared.envMap
          || original.envMapIntensity !== shared.envMapIntensity || original.forceSinglePass !== shared.forceSinglePass) continue;
        mesh.material = shared;
        active.push(entry);
      }
      draw();
    } finally {
      for (const {mesh, original} of active) mesh.material = original;
      active.length = 0;
    }
  };
}
