import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { MapAsset } from '../src/shared/map';
import { buildMapPrimitiveBatches } from '../src/client/mapPrimitiveBatching';

it('softens plain indoor timber without sharing the finish with manual, catalog or species-specific parts', async () => {
  const scene = new THREE.Scene(), modelsRoot = new THREE.Group();
  scene.add(modelsRoot);
  const nodes = [undefined, 'oak', undefined, undefined].map((variant, i) => ({
    id: 'piece'+i,
    mesh: { type:'box', color:0xbb875e, material: i === 2 ? {materialId:'mandala-alchemy-wood-walnut'} :
      i === 3 ? {color:0x884422} : {} },
    tags: [{tag:'base',value:'wood',...(variant ? {variant} : {})}]
  }));
  const asset: MapAsset = {
    id:'bookcase', name:'衣架', provider:'gpt', tags:[], prompt:'', modelJson:{nodes},
    mode:'voxel', createdAt:10, updatedAt:10,
    colliderPlan:{version:1,boxes:[],sourceMeshCount:4,candidateCount:4,fallbackUsed:false}
  };
  const before = structuredClone(asset);
  const inputs = [true,false,true].map((generatedInterior, index) => {
    const objectGroup = new THREE.Group();
    modelsRoot.add(objectGroup);
    return {objectId:'case'+index, objectGroup, asset, assetTags:[], generatedInterior};
  });
  const batch = await buildMapPrimitiveBatches(inputs,{scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  try {
    const recipes = batch.getBatchMeshes().flatMap(mesh => (mesh as THREE.Mesh).material)
      .map(material => material.userData.worldforgeBaseMaterialTagRecipe).filter(Boolean);
    const special = recipes.filter(r => r.key.endsWith(':room-wood'));
    expect(special).toHaveLength(1);
    const base = recipes.find(r => r.key+':room-wood' === special[0].key);
    const grain = (r:typeof base) => r.effectPackage.materialLayers.find((l:{type:string})=>l.type==='Triplanar').params;
    expect(grain(special[0]).strength).toBeLessThan(grain(base).strength);
    expect(grain(special[0]).edge).toBeLessThan(grain(base).edge);
    expect(recipes.some(r => r.materialId === 'mandala-alchemy-wood-walnut')).toBe(true);
    expect(recipes.some(r => r.key.includes('oak'))).toBe(true);
    expect(asset).toEqual(before);
  } finally { batch.dispose(); }
});
