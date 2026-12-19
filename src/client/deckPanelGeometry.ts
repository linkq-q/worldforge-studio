import * as THREE from 'three';
import type { DeckPanel } from '../shared/mapFoundation';

/** Identical edge projection for the renderer and collision mesh. The source template
 * is immutable. Only narrow panels and those touching diagonals need a private vertex buffer. */
export function trimDeckPanel(geometry: THREE.BufferGeometry, panel: DeckPanel, localToDeck: THREE.Matrix4) {
  if (!panel.trim && !panel.crop) return geometry;
  const trimmed = geometry.clone();
  const {min,max} = panel.box;
  const [a,b,c,d] = panel.trim ?? [min[2],min[2],max[2],max[2]];
  const [sx,sz] = panel.crop ?? [1,1];
  const inverse = localToDeck.clone().invert();
  const pos = trimmed.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos,i).applyMatrix4(localToDeck);
    const u = THREE.MathUtils.clamp(((v.x-min[0])/(max[0]-min[0])-.5)*sx+.5,0,1);
    const t = THREE.MathUtils.clamp(((v.z-min[2])/(max[2]-min[2])-.5)*sz+.5,0,1);
    v.x = min[0]+(max[0]-min[0])*u;
    v.z = (a+(b-a)*u)*(1-t) + (c+(d-c)*u)*t;
    v.applyMatrix4(inverse);
    pos.setXYZ(i,v.x,v.y,v.z);
  }
  trimmed.computeVertexNormals();
  trimmed.computeBoundingBox();
  trimmed.computeBoundingSphere();
  return trimmed;
}
