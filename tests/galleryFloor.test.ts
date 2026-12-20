import * as THREE from 'three';
import { it, expect } from 'vitest';
import { galleryFloor } from '../src/client/galleryFloor';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';

it('matches the downstairs material at full scale on the real upper faces and keeps open gaps', () => {
  const room = createEmptyMap('hall', 'test', [40, 11, 32], 'voxel', 'indoor', [40, 11, 32]).room!;
  const item = createMapObject('wing');
  item.transform.position = [5, 4, 2];
  item.transform.rotation[1] = Math.PI / 2;
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({
    map: new THREE.Texture(),
    normalMap: new THREE.Texture(),
    roughness: 0.63
  });
  for (const x of [-2, 2]) {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2, 0.25, 4));
    plank.position.set(x, -0.125, 0);
    group.add(plank);
  }
  const side = new THREE.Mesh(new THREE.BoxGeometry(7, 0.08, 0.2));
  side.position.set(0, -0.3, 0);
  group.add(side);
  const sheet = galleryFloor(room, item, group, wood)!;
  expect(sheet.material).toBe(wood);
  const { position, uv } = sheet.geometry.attributes;
  expect(position.count).toBe(12);
  for (let i = 0; i < position.count; i++) {
    expect(Math.abs(position.getX(i))).toBeGreaterThanOrEqual(1);
    expect(position.getY(i)).toBeCloseTo(0, 2);
    expect(uv.getX(i)).toBeCloseTo(0.5 + (5 + position.getZ(i)) / 40);
    expect(uv.getY(i)).toBeCloseTo(0.5 - (2 - position.getX(i)) / 32);
  }
  expect(group.children.length).toBe(3);
});
it('never infers new surface behaviour from a stored kit or a staircase', () => {
  const f = { shape: 'polygon', support: 'deck', kit: 'kit-stone', kitFinish: 'surface', top: 'level' };
  expect(normalizeMapFoundation(f)?.roomFloor).toBeUndefined();
  expect(normalizeMapFoundation({ ...f, roomFloor: true })?.roomFloor).toBe(true);
  expect(normalizeMapFoundation({ ...f, top: 'steps', roomFloor: true })?.roomFloor).toBeUndefined();
});
