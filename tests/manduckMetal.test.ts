import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import type { MapAsset } from '../src/shared/map';
import { buildMapPrimitiveBatches } from '../src/client/mapPrimitiveBatching';

const id = 'mandala-alchemy-metal';
function part(color: number, index: number) {
  return {
    id: 'm'+index, mesh: {type: 'box', color, material: {materialId:id}},
    tags: [{tag:'base',value:'metal'},{tag:'catalog-material',value:id}]
  };
}
const twoTones = [0x29332d,0x87603a];

async function room(colors=twoTones, manual=false) {
  const scene = new THREE.Scene(), modelsRoot = new THREE.Group();
  scene.add(modelsRoot);
  const nodes = colors.map(part);
  // Matching faces receive an offset during map construction, before batching.
  Object.assign(nodes[1].mesh.material, {
    coplanarDepthLayer:1,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  });
  if (manual) Object.assign(nodes[1].mesh.material, {color:0xc19a42});
  const asset: MapAsset = {
    id:'two-tone', name:'展架', provider:'gpt', tags:[], prompt:'',
    modelJson:{nodes}, mode:'voxel', createdAt:10, updatedAt:10,
    colliderPlan:{version:1,boxes:[],sourceMeshCount:2,candidateCount:2,fallbackUsed:false}
  };
  const before = structuredClone(asset);
  const inputs = [true,false,true].map((generatedInterior,index) => {
    const objectGroup = new THREE.Group();
    modelsRoot.add(objectGroup);
    return {objectId:'item'+index, objectGroup, asset, assetTags:[], generatedInterior};
  });
  const batch = await buildMapPrimitiveBatches(inputs,{scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  const materials = batch.getBatchMeshes().flatMap(obj=>(obj as THREE.Mesh).material)
    .filter((m):m is THREE.MeshStandardMaterial=>m instanceof THREE.MeshStandardMaterial);
  expect(asset).toEqual(before);
  return {batch,materials};
}

it('retains distinct paint under one metal swatch, isolates the original finish and releases the shared room reflection',async()=>{
  const {batch,materials}=await room();
  try {
    const metal=materials.filter(m=>m.envMap);
    expect(metal.some(m=>m.polygonOffset && m.polygonOffsetUnits===-1)).toBe(true);
    expect(metal.some(m=>!m.polygonOffset)).toBe(true);
    const reflection=metal[0].envMap!;
    expect(reflection.mapping).toBe(THREE.EquirectangularReflectionMapping);
    for(const m of metal) {
      expect(m.envMap).toBe(reflection);
      expect(m.metalness).toBe(.5);
      expect(m.roughness).toBe(.39);
      expect(m.userData.shaderPatchChain??[]).not.toContainEqual(expect.objectContaining({key:'wf-authored-finish'}));
    }
    expect(materials.some(m=>!m.envMap&&m.userData.shaderPatchChain?.some((p:{key:string})=>p.key==='wf-authored-finish'))).toBe(true);
    const disposed = vi.fn();
    reflection.addEventListener('dispose',disposed);
    const external = new THREE.Texture();
    const untouched=vi.fn();
    external.addEventListener('dispose',untouched);
    batch.syncEnvironment(external,null);
    expect(metal.every(m=>!m.envMap)).toBe(true);
    batch.syncEnvironment(null,null);
    expect(metal.every(m=>m.envMap===reflection)).toBe(true);
    batch.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(untouched).not.toHaveBeenCalled();
  } catch (e) { batch.dispose(); throw e; }
});

it('keeps monochrome swatches and explicit paint untouched',async()=>{
  for(const manual of [false,true]) {
    const {batch,materials}=await room(manual ? twoTones : [0x29332d,0x29332d],manual);
    try {
      expect(materials.length).toBeGreaterThan(0);
      expect(materials.every(m=>!m.envMap)).toBe(true);
    } finally { batch.dispose(); }
  }
});
