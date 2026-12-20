import * as THREE from 'three';
import type { MapObject, MapRoom } from '../shared/map';

// Copy only upward triangles on the finished panels. A rectangular overlay
// would close the stairwell, grooves and holes in an artist's actual deck.
export function galleryFloor(
  room: MapRoom,
  object: MapObject,
  visual: THREE.Group,
  material: THREE.MeshStandardMaterial
) {
  const positions: number[] = [],
    uv: number[] = [];
  const {
    position: [x, , z],
    rotation: [, yaw],
    size,
    scale
  } = object.transform;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const [w, , d] = room.size;
  const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  visual.updateMatrixWorld(true);
  visual.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const {
      index,
      attributes: { position }
    } = mesh.geometry;
    if (!position) return;
    const n = index?.count ?? position.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let j = 0; j < 3; j++)
        tri[j].fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(mesh.matrixWorld);
      const [a, b, t] = tri;
      if (
        Math.abs(a.y) > 0.024 ||
        Math.abs(a.y - b.y) > 0.0001 ||
        Math.abs(a.y - t.y) > 0.0001 ||
        (b.z - a.z) * (t.x - a.x) - (b.x - a.x) * (t.z - a.z) <= 0
      )
        continue;
      for (const p of tri) {
        const u = p.x * scale[0] * size[0],
          v = p.z * scale[2] * size[2];
        positions.push(p.x, p.y + 0.0025, p.z);
        uv.push(0.5 + (x - room.position[0] + c * u + s * v) / w, 0.5 - (z - room.position[2] - s * u + c * v) / d);
      }
    }
  });
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'gallery-floor';
  mesh.receiveShadow = true;
  mesh.userData.mapObjectId = object.id;
  return mesh;
}
