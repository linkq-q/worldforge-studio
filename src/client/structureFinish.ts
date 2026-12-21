import * as THREE from 'three';
import { applyVoxelFinish } from './voxelFinish';
import { addMaterialShaderPatch } from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { inspectModelSpace } from '../shared/modelBounds';
import type { MapFoundation } from '../shared/mapFoundation';

type Part = { id: string; mesh?: {color?: number; material?: {color?: number}} };

function paints(model: unknown) {
  const nodes = (model as {nodes?:Part[]})?.nodes ?? [];
  const colors = new Map<string,THREE.Color>();
  for (const node of nodes) {
    const color = node.mesh?.material?.color ?? node.mesh?.color;
    if (color !== undefined) colors.set(node.id,new THREE.Color(color));
  }
  return colors;
}

/** Weight broad, exposed board faces by plan area. Hardware and underside braces
 * should not drive the appearance of the stairs. */
function deckColor(model: unknown) {
  if (!model) return;
  const {localBounds,parts}=inspectModelSpace(model);
  if (!localBounds) return;
  const paintsById=paints(model);
  let sum=0;
  const mean=new THREE.Color(0);
  for(const p of parts) {
    const color=p.nodeId && paintsById.get(p.nodeId);
    if (!color || !p.flatBoxTop || p.max[1]<localBounds.max[1]-.04) continue;
    const width=p.max[0]-p.min[0],depth=p.max[2]-p.min[2];
    if (Math.min(width,depth)<.18) continue;
    const area=width*depth;
    mean.add(color.clone().multiplyScalar(area));
    sum+=area;
  }
  return sum>0 ? mean.multiplyScalar(1/sum) : undefined;
}

export function structurePigments(model: unknown, top: MapFoundation['top'], board?: unknown, floorId?: string, surfaceId?: string, roomTint?: string) {
  const colors=paints(model);
  const {localBounds,parts}=inspectModelSpace(model);
  // A neutral grain image is a detail layer. Give it the same wood stain
  // across an entire family, including standalone ramps without a deck asset.
  const finish=getMandalaMaterial(surfaceId==='mandala-alchemy-gallery-timber' ? 'mandala-alchemy-wood' : surfaceId);
  const base=finish && finish.method!=='原模型基色' ? new THREE.Color(finish.colors[0]) : deckColor(board);
  if (!localBounds || !base) return colors;
  // Borrow the room's floor tint without copying its pattern onto the flight.
  // Outside, pale neutral steel easily clips under the game daylight preset.
  const floor=getMandalaMaterial(floorId);
  if (floor) base.lerp(new THREE.Color(floor.colors[0]),finish ? .22 : .44);
  // Ceramic recipes can have a palette but no texture ID. Their upper
  // storeys should not inherit the neutral, outdoor steel exposure limit.
  const tint=roomTint && /^#[\da-f]{6}$/i.test(roomTint) ? new THREE.Color(roomTint) : undefined;
  if (tint && !floor) base.lerp(tint, .9);
  const peak=Math.max(base.r,base.g,base.b);
  const neutral=peak-Math.min(base.r,base.g,base.b)<.13;
  const ceiling=tint && !floor ? .39 : neutral ? (floor ? .24 : .095) : (floor ? .43 : .4);
  if (peak>ceiling) base.multiplyScalar(ceiling/peak);
  for(const part of parts) {
    const color=part.nodeId && colors.get(part.nodeId);
    if (!color) continue;
    const width=part.max[0]-part.min[0], depth=part.max[2]-part.min[2];
    if (top==='level') {
      // Tone down repeated inlays on tiled surfaces without repainting the side rails.
      if (part.max[1]>=localBounds.max[1]-.04) {
        const seam=Math.min(width,depth)<.18;
        color.lerp(base,tint ? (seam ? .96 : .9) : seam || (neutral && peak>.35) ? .8 : .63);
      } else if (tint && width*depth>(localBounds.max[0]-localBounds.min[0])*(localBounds.max[2]-localBounds.min[2])*.3) {
        // Only the broad soffit shares the stain. Keep trim, braces and hardware.
        color.lerp(base,.64);
      }
    } else if (width>(localBounds.max[0]-localBounds.min[0])*.56 && depth>.13) {
      color.lerp(base,top==='slope' ? .99 : .94);
    }
  }
  return colors;
}

/** The normal authored-material shader replaces the model colour with a catalog
 * sample. Kit assets retain their painted colours and borrow only texture detail. */
export function applyStructurePigments(group:THREE.Group, colors:Map<string,THREE.Color>) {
  group.traverse(child=>{
    const mesh=child as THREE.Mesh;
    const tone=colors.get(child.userData.nodeId);
    if (!mesh.isMesh || !tone) return;
    const recipe=getMandalaMaterial(child.userData.authoredMaterialId);
    const textured=recipe && recipe.method!=='原模型基色';
    for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      material.color.copy(tone);
      if (mesh.geometry.type==='BoxGeometry' && !textured) {
        const wood=recipe ? recipe.category==='木纹' : tone.r>tone.b*1.85 && tone.r>tone.g*1.15;
        applyVoxelFinish(material,wood ? 'timber' : 'paint');
      }
      addMaterialShaderPatch(material,'wf-structure-pigment',shader=>{
        shader.uniforms.wfStructurePigment={value:tone};
        const detail=textured ? ' * (0.58 + 0.9 * sqrt(max(0.0, dot(diffuseColor.rgb, vec3(0.2126,0.7152,0.0722)))))' : '';
        shader.fragmentShader='uniform vec3 wfStructurePigment;\n'+shader.fragmentShader.replace(
          '#include <alphamap_fragment>', 'diffuseColor.rgb = wfStructurePigment'+detail+';\n#include <alphamap_fragment>');
      },{order:850,cacheKey:()=>textured?'wf-kit-grain':'wf-kit-paint'});
    }
  });
}
