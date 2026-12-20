import * as THREE from 'three';
import type { EditableMap, MapAsset, RoomSurface } from '../shared/map';
import { inspectModelSpace } from '../shared/modelBounds';
import { activeInteriorRugs } from '../shared/interiorArtDirection';

export const rugOffset = (layer = 0) => .012 + layer * .003;

type Mask = { width:number; depth:number; alpha:Uint8Array };

/** A low slab casts a tight rim. An elevated tabletop gives a wider, lighter
 * footprint, leaving the individual legs visible instead of filling its box. */
function contactMask(asset: MapAsset, side: number): Mask | undefined {
  const {localBounds,parts} = inspectModelSpace(asset.modelJson);
  if (!localBounds || !parts.length) return;
  const w=localBounds.max[0]-localBounds.min[0], d=localBounds.max[2]-localBounds.min[2];
  if (Math.min(w,d)<.08 || Math.max(w,d)>20) return;
  const pad=.32+Math.min(.5,Math.min(w,d)*.2);
  const width=w+2*pad, depth=d+2*pad, alpha=new Uint8Array(side*side);
  for(const {min,max} of parts) {
    const bottom=Math.max(0,min[1]);
    if(bottom>1.55) continue;
    const radius=Math.min(pad,.17+Math.min(.34,Math.min(max[0]-min[0],max[2]-min[2])*.16)+bottom*.32);
    const density=255/(1+bottom*2.6);
    const x0=Math.max(1,Math.floor(((min[0]-radius)/width+.5)*side));
    const x1=Math.min(side-1,Math.ceil(((max[0]+radius)/width+.5)*side));
    const z0=Math.max(1,Math.floor((.5-(max[2]+radius)/depth)*side));
    const z1=Math.min(side-1,Math.ceil((.5-(min[2]-radius)/depth)*side));
    for(let j=z0;j<z1;j++){
      const z=(.5-(j+.5)/side)*depth, dz=Math.max(0,min[2]-z,z-max[2]);
      for(let i=x0;i<x1;i++){
        const x=((i+.5)/side-.5)*width, dx=Math.max(0,min[0]-x,x-max[0]);
        const fade=Math.max(0,1-(dx*dx+dz*dz)/(radius*radius));
        const idx=j*side+i;
        alpha[idx]=Math.max(alpha[idx],Math.round(density*fade*fade));
      }
    }
  }
  return {width,depth,alpha};
}

/** One draw and one bounded RGBA atlas per room. Compute each prop once and
 * follow editor transforms without baking the original layout into the floor. */
export function buildIndoorContactShadows(map: EditableMap, assets: ReadonlyMap<string,MapAsset>,
    groups: ReadonlyMap<string,THREE.Group>) {
  const preset=map.lighting.indoorPreset;
  if (map.sceneMode!=='indoor' || !map.room || !preset || preset==='workshop') return;
  const floor=map.room.position[1];
  // The opaque rug writes depth before the transparent contact pass.
  const contactY = floor + activeInteriorRugs(map.interiorArtDirection)
    .reduce((offset,rug)=>Math.max(offset,rugOffset(rug.layer)+.003),.005);
  const ground=map.objects.flatMap(obj=>{
    const owner=groups.get(obj.id), asset=obj.assetId && assets.get(obj.assetId);
    if (!owner || !asset || !obj.visible || obj.foundation || obj.roomOpeningId || obj.behavior?.animation ||
        Math.abs(owner.matrixWorld.elements[13]-floor)>.12) return [];
    return [{owner,asset}];
  });
  if (!ground.length) return;
  const unique=[...new Set(ground.map(x=>x.asset))];
  const grid=Math.ceil(Math.sqrt(unique.length)), side=Math.min(64,Math.floor(2048/grid));
  const size=side*grid, pixels=new Uint8Array(size*size*4).fill(255);
  const tiles=new Map<MapAsset,{x:number;z:number;scale:THREE.Matrix4}>();
  for(const [index,asset] of unique.entries()){
    const mask=contactMask(asset,side);
    if(!mask) continue;
    const x=index%grid, z=Math.floor(index/grid);
    for(let j=0;j<side;j++) for(let i=0;i<side;i++){
      pixels[4*((z*side+j)*size+x*side+i)+3]=mask.alpha[j*side+i];
    }
    tiles.set(asset,{x:x/grid,z:z/grid,scale:new THREE.Matrix4().makeScale(mask.width,1,mask.depth)});
  }
  const entries=ground.flatMap(({owner,asset})=>{
    const tile=tiles.get(asset);
    return tile ? [{owner,tile,last:new THREE.Matrix4(),visible:undefined as boolean|undefined}] : [];
  });
  if(!entries.length) return;
  const uv=new Float32Array(entries.length*3);
  entries.forEach(({tile},i)=>uv.set([tile.x,tile.z,1/grid],i*3));
  const geometry=new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  geometry.setAttribute('contactTile',new THREE.InstancedBufferAttribute(uv,3));
  const atlas=new THREE.DataTexture(pixels,size,size);
  atlas.minFilter=atlas.magFilter=THREE.LinearFilter;
  atlas.needsUpdate=true;
  const material=new THREE.MeshBasicMaterial({map:atlas,color:preset==='clean-daylight'?0x33342a:0x361c12,
    transparent:true,opacity:.53,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 contactTile;\n'+shader.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvMapUv=contactTile.xy+uv*contactTile.z;');
  };
  const mesh=new THREE.InstancedMesh(geometry,material,entries.length);
  mesh.name='manduck:ground-contacts';
  mesh.frustumCulled=false;
  mesh.renderOrder=-1;
  mesh.userData.skipShaderApply=true;
  mesh.raycast=()=>{};
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const inverse=new THREE.Matrix4(),rootWorld=new THREE.Matrix4(),transform=new THREE.Matrix4();
  const hidden=new THREE.Matrix4().makeScale(0,0,0);
  const synchronize=()=>{
    const moved=!rootWorld.equals(mesh.matrixWorld);
    if(moved) inverse.copy(rootWorld.copy(mesh.matrixWorld)).invert();
    let dirty=false;
    for(let i=0;i<entries.length;i++){
      const entry=entries[i], owner=entry.owner;
      let ancestor:THREE.Object3D|null=owner;
      while(ancestor && ancestor.visible) ancestor=ancestor.parent;
      const visible=!ancestor && !!owner.parent;
      if(!moved && visible===entry.visible && (!visible || entry.last.equals(owner.matrixWorld))) continue;
      entry.visible=visible;
      transform.multiplyMatrices(inverse,entry.last.copy(owner.matrixWorld));
      const e=transform.elements;
      const grounded=Math.abs(e[13]-floor)<=.12 && Math.abs(e[1])+Math.abs(e[9])<.001;
      e[13]=contactY;
      mesh.setMatrixAt(i,visible && grounded ? transform.multiply(entry.tile.scale) : hidden);
      dirty=true;
    }
    if(dirty) mesh.instanceMatrix.needsUpdate=true;
  };
  synchronize();
  mesh.onBeforeRender=synchronize;
  return mesh;
}

/** Approximate short-range room bounce in the existing, full-size wall UVs.
 * Bake once, before user paint. Don't pretend that a cut floor is a rectangle. */
export function drawIndoorEdgeShade(ctx:CanvasRenderingContext2D, map:EditableMap, surface:RoomSurface, size:number) {
  const preset=map.lighting.indoorPreset;
  if (map.sceneMode!=='indoor' || !map.room || !preset || preset==='workshop') return;
  const slab=surface==='floor' || surface==='ceiling';
  if (slab && map.room.cuts?.length) return;
  const [w,h,d]=map.room.size;
  const tone=preset==='clean-daylight' ? '15,35,51' : '49,27,24';
  const shade=(span:number, horizontal=false)=>{
    const edge=Math.min(.21,1.45/span);
    const ramp=ctx.createLinearGradient(0,0,horizontal?size:0,horizontal?0:size);
    ramp.addColorStop(0,'rgba('+tone+',.26)');
    ramp.addColorStop(edge*.36,'rgba('+tone+',.09)');
    ramp.addColorStop(edge,'rgba('+tone+',0)');
    ramp.addColorStop(1-edge,'rgba('+tone+',0)');
    ramp.addColorStop(1-edge*.36,'rgba('+tone+',.09)');
    ramp.addColorStop(1,'rgba('+tone+',.26)');
    ctx.fillStyle=ramp;
    ctx.fillRect(0,0,size,size);
  };
  ctx.save();
  shade(slab?d:h);
  if (slab) shade(w,true);
  ctx.restore();
}
