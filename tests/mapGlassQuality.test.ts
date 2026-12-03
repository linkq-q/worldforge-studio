import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createGlassQualityControl, createGlassDrawPool } from '../src/client/mapGlassQuality';

it('reduces glass passes in the performance preset and restores the exact source at full quality', () => {
  const glass = new THREE.MeshPhysicalMaterial({ transmission: 0.85, opacity: 1, transparent: true });
  glass.userData.effectMaterialType = 'Glass';
  const pane = new THREE.Mesh(new THREE.BoxGeometry(), glass);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  pane.castShadow = frame.castShadow = true;
  const root = new THREE.Group().add(pane, frame);
  const setQuality = createGlassQualityControl(root);
  setQuality(0.42);
  expect(pane.visible && glass.transparent && glass.opacity > 0 && glass.opacity < 1).toBe(true);
  expect(glass.transmission).toBe(0);
  expect(pane.castShadow).toBe(false);
  expect(frame.castShadow).toBe(true);
  setQuality(0.42);
  setQuality(1);
  expect(pane.castShadow).toBe(true);
  expect(glass.transmission).toBe(0.85);
  expect(glass.opacity).toBe(1);
  expect(glass.forceSinglePass).toBe(false);
});

it('shares matching glass only for the draw, preserving individual color edits and selection identity', () => {
  const material = () => {
    const m = new THREE.MeshPhysicalMaterial({ transparent: true });
    m.userData = { effectMaterialType: 'Glass', glassParams: { ior: 1.48 }, shaderPatchChain: [{key: 'glassFresnel'}] };
    return m;
  };
  const a = new THREE.Mesh(new THREE.BoxGeometry(), material());
  const b = new THREE.Mesh(a.geometry, material());
  const original = b.material;
  const draw = createGlassDrawPool([a, b]);
  expect(() => draw(() => { expect(b.material).toBe(a.material); throw Error('interrupted'); })).toThrow('interrupted');
  expect(b.material).toBe(original);
  original.color.set('red');
  draw(() => expect(b.material).toBe(original));
});
