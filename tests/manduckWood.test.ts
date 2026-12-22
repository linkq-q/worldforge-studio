import * as THREE from 'three';
import { applyVoxelFinish } from '../src/client/voxelFinish';
import { expect, it } from 'vitest';
import type { MapAsset } from '../src/shared/map';
import { buildMapPrimitiveBatches } from '../src/client/mapPrimitiveBatching';
import { finishStockNodes } from '../src/server/manduckStockFinish';

it('keeps painted stock separate from solid swatches and shades the farm roof at its physical scale',async()=>{
  const scene=new THREE.Scene(), modelsRoot=new THREE.Group();
  scene.add(modelsRoot);
  const nodes=finishStockNodes(['屋面','顶灯','木架','铁架','布帘'].map((label,i)=>({
    id:'m'+i,label,mesh:{type:'box',color:0x36767a,params:{width:4,height:.18,depth:2}}
  })),4,true);
  const asset={id:'stand',name:'货亭',modelJson:{nodes}} as unknown as MapAsset;
  const batch=await buildMapPrimitiveBatches([{asset,objectId:'local',objectGroup:new THREE.Group(),assetTags:[]}],
    {scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  try {
    const materials=batch.getBatchMeshes().flatMap(mesh=>(mesh as THREE.Mesh).material)
      .filter(m=>m.userData.worldforgeBaseMaterialTagRecipe?.stockFinish);
    expect(materials.map(m=>m.userData.worldforgeBaseMaterialTagRecipe.voxelFinish).sort())
      .toEqual(['enamel','linen','tile','timber']);
    for (const m of materials) {
      const shader={...THREE.ShaderLib.standard,uniforms:{} as Record<string,{value:unknown}>};
      m.onBeforeCompile(shader as Parameters<typeof m.onBeforeCompile>[0],{} as THREE.WebGLRenderer);
      expect(shader.fragmentShader).not.toContain('wfFinishColor');
      const recipe=m.userData.worldforgeBaseMaterialTagRecipe;
      if(recipe.voxelFinish==='tile'){
        expect(recipe.materialId).toBe('mandala-farm-stone');
        expect(shader.fragmentShader).toContain('wfEdgeNormal');
      }
      if(recipe.voxelFinish==='timber'){
        expect(shader.uniforms.wfTintMix.value).toBeLessThan(.2);
        expect(shader.fragmentShader).toContain('wfBoardNormal');
      }
      if(recipe.voxelFinish==='linen'){
        expect((shader.uniforms.wfDye.value as THREE.Vector4).w).toBeGreaterThan(0);
        expect(shader.fragmentShader).toContain('wfWeave');
      }
    }
  } finally {batch.dispose()}
});

it('uses the painted workshop finish on plain timber without sharing it with manual, catalog or species-specific parts', async () => {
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
    const special = recipes.filter(r => r.voxelFinish === 'timber');
    expect(special).toHaveLength(1);
    const base = recipes.find(r => r.key+':voxel-timber' === special[0].key);
    const hasGrain = (r:typeof base) => r.effectPackage.materialLayers.some((l:{type:string})=>l.type==='Triplanar');
    expect(hasGrain(base)).toBe(true);
    expect(hasGrain(special[0])).toBe(false);
    expect(recipes.some(r => r.materialId === 'mandala-alchemy-wood-walnut')).toBe(true);
    expect(recipes.some(r => r.key.includes('oak'))).toBe(true);
    expect(asset).toEqual(before);
  } finally { batch.dispose(); }
});
it('keeps the new stock finish on boxed library goods independently from live generation',async()=>{
  const scene = new THREE.Scene(), modelsRoot = new THREE.Group();
  const objectGroup = new THREE.Group();
  scene.add(modelsRoot);
  modelsRoot.add(objectGroup);
  const asset: MapAsset = {
    id:'kit',name:'sample',prompt:'',mode:'voxel-pro',tags:['finish-voxel'],libraryId:'imported',createdAt:0,updatedAt:0,
    modelJson:{nodes:[{id:'shell',tags:[{tag:'base',value:'wood'}]},
      {id:'body',parent:'shell',mesh:{type:'box',color:0x38abad}},
      {id:'latch',parent:'shell',mesh:{type:'box',color:0xaad4af},tags:[{tag:'base',value:'metal'}]}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
  };
  const batch=await buildMapPrimitiveBatches([{objectId:'display',objectGroup,asset,assetTags:asset.tags!}],
    {scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  try {
    const rendered = batch.getBatchMeshes().flatMap(mesh => (mesh as THREE.Mesh).material);
    const styles=rendered.map(m=>m.userData.worldforgeBaseMaterialTagRecipe?.voxelFinish);
    expect(styles).toContain('timber');
    expect(styles).toContain('enamel');
  } finally { batch.dispose(); }
});

it('uses the face of each box for brush direction, cloth relief and rolled metal with separate shader keys', async () => {
  const scene = new THREE.Scene(), modelsRoot = new THREE.Group();
  scene.add(modelsRoot);
  const nodes = ['wood','metal','fabric','glass','metal','wood'].map((value,i) => ({
    id:'p'+i, mesh:{type:'box',color:0x68a498,params:{width:4,height:.18,depth:1.2},
      ...(i===4 ? {material:{roughness:.44}} : {})},
    tags:[{tag:'base',value,...(i===5 ? {variant:'oak'} : {})}]
  }));
  const asset: MapAsset = {id:'counter',name:'自动摊位',provider:'gpt',tags:[],prompt:'',modelJson:{nodes},
    mode:'voxel',createdAt:1,updatedAt:1,
    colliderPlan:{version:1,boxes:[],sourceMeshCount:6,candidateCount:6,fallbackUsed:false}};
  const inputs = [true,false].map((generatedExterior,i)=>{
    const objectGroup=new THREE.Group();
    modelsRoot.add(objectGroup);
    return {objectId:'counter'+i,objectGroup,asset,assetTags:[],generatedExterior};
  });
  const batch = await buildMapPrimitiveBatches(inputs,{scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  try {
    const all = batch.getBatchMeshes().flatMap(mesh => (mesh as THREE.Mesh).material);
    const finished = all.filter(m=>m.userData.worldforgeBaseMaterialTagRecipe?.voxelFinish);
    expect(finished.map(m=>m.userData.worldforgeBaseMaterialTagRecipe.voxelFinish).sort())
      .toEqual(['enamel','linen','timber']);
    const keys = new Set<string>();
    for (const material of finished) {
      const kind = material.userData.worldforgeBaseMaterialTagRecipe.voxelFinish;
      const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
      material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0], {} as THREE.WebGLRenderer);
      expect(shader.vertexShader).toContain('wfFaceUv = uv');
      expect(shader.fragmentShader).toContain('wfBevel');
      expect(shader.fragmentShader.includes('wfBrush')).toBe(kind==='timber');
      expect(shader.fragmentShader.includes('wfThread')).toBe(kind==='linen');
      expect(shader.fragmentShader.includes('wfBand')).toBe(kind==='enamel');
      keys.add(material.customProgramCacheKey());
    }
    expect(keys.size).toBe(3);
  } finally {batch.dispose();}
});

it('keeps the game timber sampler shared, neutral before load and released with its final user',()=>{
  const a=new THREE.MeshStandardMaterial(), b=new THREE.MeshStandardMaterial();
  const compile=(m:THREE.MeshStandardMaterial)=>{
    applyVoxelFinish(m, 'timber');
    const shader={...THREE.ShaderLib.standard,uniforms:{} as Record<string,{value:unknown}>};
    m.onBeforeCompile(shader as Parameters<typeof m.onBeforeCompile>[0],{} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('wfTimberReady');
    expect(shader.fragmentShader).toContain('wfFibres');
    // Colour is low contrast. The board seam must light correctly even while
    // waiting for the grain image or when an offline texture is unavailable.
    expect(shader.fragmentShader).toContain('wfJoint');
    expect(shader.fragmentShader).toContain('wfBoardNormal');
    expect(shader.fragmentShader).toMatch(/normal\s*=\s*normalize\([^;]*wfBoardNormal/);
    expect(shader.fragmentShader).toContain('fwidth(wfBoard');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb *=');
    expect(shader.uniforms.wfTimberReady.value).toBe(false);
    return shader.uniforms.wfTimberMap.value as THREE.Texture;
  };
  const texture=compile(a);
  expect(compile(b)).toBe(texture);
  let calls=0;
  texture.addEventListener('dispose',()=>calls++);
  a.dispose();expect(calls).toBe(0);
  b.dispose();
  expect(calls).toBe(1);
});

it('adds directional wood relief to automatic catalogue boards while preserving their swatch and edited neighbours',async()=>{
  const scene=new THREE.Scene(), modelsRoot=new THREE.Group();
  scene.add(modelsRoot);
  const id='mandala-alchemy-wood-oak';
  const tags=[{tag:'base',value:'wood'},{tag:'catalog-material',value:id}];
  const nodes=[{materialId:id},{materialId:id,roughness:.42},{materialId:id}].map((material,i)=>({
    id:'n'+i,mesh:{type:'box',color:0x998876,material},tags:i===2?[]:tags
  }));
  const asset:MapAsset={id:'boards',name:'fixture',prompt:'',mode:'voxel',createdAt:1,updatedAt:1,modelJson:{nodes},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:3,candidateCount:3,fallbackUsed:false}};
  for (const generatedInterior of [true,false]) {
    const batch=await buildMapPrimitiveBatches([{objectId:'fixture',objectGroup:new THREE.Group(),asset,assetTags:[],generatedInterior}],
      {scene,modelsRoot,materialTagPolicy:{disabled:[]}});
    try {
      const materials=batch.getBatchMeshes().flatMap(mesh=>(mesh as THREE.Mesh).material);
      const wood=materials.filter(m=>m.userData.worldforgeBaseMaterialTagRecipe?.voxelFinish==='timber');
      expect(wood.length).toBe(generatedInterior?1:0);
      if (!generatedInterior) continue;
      expect(wood[0].userData.worldforgeBaseMaterialTagRecipe.materialId).toBe(id);
      const shader={...THREE.ShaderLib.standard,uniforms:{} as Record<string,{value:unknown}>};
      wood[0].onBeforeCompile(shader as Parameters<typeof wood[0]['onBeforeCompile']>[0],{} as THREE.WebGLRenderer);
      expect(shader.fragmentShader).toContain('wfBoardNormal');
      expect(shader.fragmentShader).not.toContain('sampler2D wfFinishTile');
      expect(shader.uniforms.wfTimberTint.value).toEqual(new THREE.Color('#8A5A2F'));
      expect(materials.some(m=>m.userData.worldforgeBaseMaterialTagRecipe?.materialId===id &&
        !m.userData.worldforgeBaseMaterialTagRecipe?.voxelFinish)).toBe(true);
    } finally {batch.dispose()}
  }
});

it('keeps the voxel colour when an automatic board uses a raw greyscale grain source',async()=>{
  const scene=new THREE.Scene(),modelsRoot=new THREE.Group(),objectGroup=new THREE.Group();
  scene.add(modelsRoot);
  modelsRoot.add(objectGroup);
  const id='mandala-alchemy-gallery-timber';
  const asset:MapAsset={id:'raw',name:'raw',prompt:'',mode:'voxel',createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'top',mesh:{type:'box',color:0xa5713c,material:{materialId:id}},
      tags:[{tag:'base',value:'wood'},{tag:'catalog-material',value:id}]}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
  const batch=await buildMapPrimitiveBatches([{objectId:'stage',objectGroup,asset,assetTags:[],generatedInterior:true}],
    {scene,modelsRoot,materialTagPolicy:{disabled:[]}});
  try {
    const [material]=batch.getBatchMeshes().flatMap(mesh=>(mesh as THREE.Mesh).material);
    expect(material.userData.worldforgeBaseMaterialTagRecipe.voxelFinish).toBe('timber');
    const shader={...THREE.ShaderLib.standard,uniforms:{} as Record<string,{value:unknown}>};
    material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0],{} as THREE.WebGLRenderer);
    expect(shader.uniforms.wfTimberTint.value).toEqual(new THREE.Color(0,0,0));
  } finally {batch.dispose()}
});

it('leaves edited or explicit channels alone while unlabelled generated boxes catch side light',async()=>{
  const scene=new THREE.Scene(), modelsRoot=new THREE.Group();
  scene.add(modelsRoot);
  const nodes=[{},{material:{roughness:.47}},{material:{opacity:.72}},{material:{materialId:'mandala-alchemy-floorboards'}}]
    .map((v,i)=>({id:'plain'+i,mesh:{type:'box',color:0xffeed0,...v}}));
  const asset:MapAsset={id:'fixture',name:'自动道具',prompt:'',mode:'voxel',createdAt:1,updatedAt:1,modelJson:{nodes},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:4,candidateCount:4,fallbackUsed:false}};
  for (const generatedInterior of [true,false]) {
    const batch=await buildMapPrimitiveBatches([{objectId:'item',objectGroup:new THREE.Group(),asset,assetTags:[],generatedInterior}],
      {scene,modelsRoot,materialTagPolicy:{disabled:[]}});
    try {
      const materials=batch.getBatchMeshes().flatMap(mesh=>(mesh as THREE.Mesh).material);
      const painted=materials.filter(m=>m.userData.worldforgeBaseMaterialTagRecipe?.voxelFinish==='paint');
      expect(painted.length).toBe(generatedInterior ? 1 : 0);
    } finally {batch.dispose()}
  }
});
