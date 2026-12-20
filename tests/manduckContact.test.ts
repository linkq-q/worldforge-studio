import * as THREE from 'three';
import {normalizeInteriorArtDirection} from '../src/shared/interiorArtDirection';
import {buildEditableMapGroup} from '../src/client/mapRenderer';
import {expect,it,vi} from 'vitest';
import {createMapObject, createEmptyMap, type MapAsset} from '../src/shared/map';
import {buildIndoorContactShadows,drawIndoorEdgeShade} from '../src/client/manduckContact';
import {workshopLighting} from '../src/client/manduckWorkshopLighting';

function fixture(){
  const map=createEmptyMap('展厅','test',[36,10,24],'voxel','indoor',[36,10,24]);
  map.lighting.indoorPreset='gallery';
  const asset:MapAsset={
    id:'display', name:'石台', mode:'voxel', prompt:'石台', createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'box',mesh:{type:'box',params:{width:3,height:1.4,depth:1.6}}}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
  };
  const root=new THREE.Group(), groups=new Map<string,THREE.Group>();
  const objects=[0,4,8].map((x,i)=>{
    const obj=createMapObject('石台');
    obj.assetId=asset.id;
    obj.transform.position=[x,i===2?3:0,0];
    const group=new THREE.Group();
    group.position.set(...obj.transform.position);
    root.add(group);
    groups.set(obj.id,group);
    return obj;
  });
  map.objects=objects;
  root.updateMatrixWorld(true);
  return {map,root,groups,objects,assets:new Map([[asset.id,asset]])};
}

it('reuses one soft contact tile for two floor instances and excludes a floating one',()=>{
  const {map,root,groups,objects,assets}=fixture();
  const contacts=buildIndoorContactShadows(map,assets,groups)!;
  expect(contacts.count).toBe(2);
  expect(contacts.material.depthWrite).toBe(false);
  const texture=contacts.material.map!;
  const data=texture.image.data as Uint8Array;
  const side=texture.image.width as number;
  expect(data[3]).toBe(0);
  expect(data[(side/2*side+side/2)*4+3]).toBeGreaterThan(200);
  expect(data.some((v,i)=>i%4===3 && v>20 && v<180)).toBe(true);
  root.add(contacts);
  const update=()=>{
    root.updateMatrixWorld(true);
    contacts.onBeforeRender({} as THREE.WebGLRenderer,new THREE.Scene(),new THREE.Camera(),
      contacts.geometry,contacts.material,new THREE.Group());
    const matrix=new THREE.Matrix4();
    contacts.getMatrixAt(0,matrix);
    return matrix;
  };
  const owner=groups.get(objects[0].id)!;
  owner.position.set(1,0,-3);
  owner.rotation.y=Math.PI/2;
  const moved=update();
  expect(moved.elements[12]).toBeCloseTo(1);
  expect(moved.elements[14]).toBeCloseTo(-3);
  expect(moved.elements[0]).toBeCloseTo(0);
  const uploaded=contacts.instanceMatrix.version;
  update();
  expect(contacts.instanceMatrix.version).toBe(uploaded);
  owner.visible=false;
  expect(update().determinant()).toBe(0);
  owner.visible=true;
  owner.position.y=4;
  expect(update().determinant()).toBe(0);
});

it('keeps contact shadows slightly above an active rug and on the floor when disabled',()=>{
  const {map,groups,assets}=fixture();
  const height=(rugsEnabled:boolean)=>{
    map.interiorArtDirection=normalizeInteriorArtDirection({rugs:[{id:'a',layer:1,shape:'round',center:[0,0],size:[.2,.2],rotation:0,pattern:'compass',seed:1,palette:['#234455','#ffffff']}],finishSettings:{rugsEnabled}});
    const mesh=buildIndoorContactShadows(map,assets,groups)!;
    const matrix=new THREE.Matrix4();
    mesh.getMatrixAt(0,matrix);
    return matrix.elements[13];
  };
  expect(height(false)).toBeCloseTo(.005,4);
  expect(height(true)).toBeGreaterThan(.015);
  expect(height(true)).toBeLessThan(.022);
});

it('does not decorate old maps or outdoor maps',()=>{
  const {map,groups,assets}=fixture();
  map.lighting.indoorPreset='workshop';
  expect(buildIndoorContactShadows(map,assets,groups)).toBeUndefined();
  delete map.lighting.indoorPreset;
  expect(buildIndoorContactShadows(map,assets,groups)).toBeUndefined();
  map.lighting.indoorPreset='gallery';
  map.sceneMode='outdoor';
  expect(buildIndoorContactShadows(map,assets,groups)).toBeUndefined();
});

it('aims the spare gallery spotlight from a real overhead pendant and leaves light counts bounded',()=>{
  const {map}=fixture();
  const lamp=createMapObject('四灯吊灯');
  lamp.transform.position=[.8,7,-1.2];
  map.objects.push(lamp);
  const rig=workshopLighting(map,0,1)!;
  const beams=rig.children.filter(o=>o instanceof THREE.SpotLight);
  expect(beams).toHaveLength(1);
  expect(beams[0].position.x).toBeCloseTo(.8);
  expect(beams[0].position.z).toBeCloseTo(-1.2);
  expect(beams[0].position.y).toBeLessThan(7);
});

it('uploads a single contact mesh through the editor renderer and releases the room atlas', async()=>{
  const {map,assets}=fixture();
  map.assets=[...assets.values()];
  vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>null})});
  try {
    const rendered=await buildEditableMapGroup(map,{terrainTextureSize:32,editorHelpers:true});
    const mesh=rendered.group.getObjectByName('manduck:ground-contacts') as THREE.InstancedMesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
    const release=vi.fn();
    try {
      expect(mesh.count).toBe(2);
      const shader={vertexShader:THREE.ShaderLib.basic.vertexShader} as THREE.WebGLProgramParametersWithUniforms;
      mesh.material.onBeforeCompile(shader,{} as THREE.WebGLRenderer);
      expect(shader.vertexShader).toContain('vMapUv=contactTile.xy');
      expect(mesh.geometry.getAttribute('contactTile').count).toBe(2);
      mesh.material.map?.addEventListener('dispose',release);
    } finally {
      rendered.dispose();
    }
    expect(release).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('bakes soft room junctions into the texture once, preserving legacy rooms and cut-out floors',()=>{
  const {map}=fixture();
  const fillRect=vi.fn();
  const ctx={save:vi.fn(),restore:vi.fn(),createLinearGradient:()=>({addColorStop:vi.fn()}),fillRect} as unknown as CanvasRenderingContext2D;
  drawIndoorEdgeShade(ctx,map,'floor',512);
  expect(fillRect).toHaveBeenCalledTimes(2);
  drawIndoorEdgeShade(ctx,map,'north',512);
  expect(fillRect).toHaveBeenCalledTimes(3);
  map.room!.cuts=[{corner:'nw',kind:'notch',x:2,z:3}];
  drawIndoorEdgeShade(ctx,map,'floor',512);
  expect(fillRect).toHaveBeenCalledTimes(3);
  delete map.room!.cuts;
  map.lighting.indoorPreset='workshop';
  drawIndoorEdgeShade(ctx,map,'floor',512);
  expect(fillRect).toHaveBeenCalledTimes(3);
});
