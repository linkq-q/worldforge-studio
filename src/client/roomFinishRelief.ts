import * as THREE from 'three';
import { roomFinish, roomFinishStyle } from '../shared/roomFinishLibrary';
import type { SurfaceFinishRecipe } from '../shared/interiorArtDirection';
import { roomPatternCell } from './roomFinishPatterns';

// Surface relief is a repeating height field, never inferred from RGB.
// Its edge gradients wrap so highlights continue across adjoining cells.
export function roomMaterialMaps(heights: Uint8Array, w: number, h: number, f: SurfaceFinishRecipe) {
  const normal = new Uint8Array(w * h * 4);
  const roughness = new Uint8Array(w * h * 4);
  const field = new Float32Array(w * h);
  const style = roomFinishStyle(f);
  const pattern = roomFinish(f.materialId)?.pattern;
  const upright = (pattern === 'batten' || pattern === 'flute' || pattern === 'timber') !== (f.rotation === 90);
  const hard = style === 'glaze' || style === 'enamel';
  const weave = style === 'linen';
  const timber = style === 'timber';
  const amplitudes = { glaze: 0.013, timber: 0.038, stone: 0.094, paper: 0.036, linen: 0.041, enamel: 0.018 };
  let seed = 354927;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648;
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const u = (x / w) * Math.PI * 2,
        v = (y / h) * Math.PI * 2;
      let grain = amplitudes[style] * noise();
      if (weave) grain += 0.038 * (Math.sin(64 * u) + Math.sin(80 * v)) + 0.023 * Math.cos(32 * u) * Math.sin(40 * v);
      if (timber) {
        const a = upright ? u : v,
          b = upright ? v : u;
        grain +=
          0.034 * Math.sin(44 * a + 1.2 * Math.sin(3 * b + Math.sin(a * 7))) +
          0.022 * Math.sin(87 * a + 2 * Math.cos(b * 2));
      }
      if (hard) grain += 0.009 * Math.sin(9 * u + Math.cos(5 * v)) + 0.008 * Math.cos(7 * v + Math.sin(4 * u));
      const relief = heights[i] / 255;
      field[i] = relief + grain;
      // A recessed grout line stays matte even under a glossy ceramic finish.
      const grout = hard ? Math.min(1, Math.max(0, (0.84 - relief) * 2)) : 0;
      const r = byte(f.roughness + grout * Math.max(0, 0.79 - f.roughness) + grain * 0.94 + noise() * 0.027);
      roughness[i * 4] = roughness[i * 4 + 1] = roughness[i * 4 + 2] = r;
      roughness[i * 4 + 3] = 255;
    }
  const gain = weave || style === 'paper' ? 0.66 : 0.9;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const dx = (field[i + (x === 0 ? w - 1 : -1)] - field[i + (x === w - 1 ? 1 - w : 1)]) * gain;
      const dy = (field[i + (y === h - 1 ? w - w * h : w)] - field[i + (y === 0 ? w * h - w : -w)]) * gain;
      const scale = 0.5 / Math.sqrt(1 + dx * dx + dy * dy);
      normal[i * 4] = byte(0.5 + scale * dx);
      normal[i * 4 + 1] = byte(0.5 + scale * dy);
      normal[i * 4 + 2] = byte(0.5 + scale);
      normal[i * 4 + 3] = 255;
    }
  return { normal, roughness };
}

type MaterialCell = {
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
  width: number;
  height: number;
};
export type RoomReliefCache = Map<string, MaterialCell>;

function repeatingTexture(bytes: Uint8Array, w: number, h: number) {
  const t = new THREE.DataTexture(bytes, w, h);
  t.flipY = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Only the small tile is shared. A cut wall segment has its own UV transform.
export function roomRelief(
  f: SurfaceFinishRecipe | undefined,
  dimensions: [number, number],
  diffuse: THREE.Texture,
  cache: RoomReliefCache
) {
  const sample = roomFinish(f?.materialId);
  if (!f || !sample) return;
  const key = [sample.pattern, roomFinishStyle(f), f.rotation, f.scale, f.jointWidth, f.roughness].join(':');
  let pair = cache.get(key);
  const shared = !!pair;
  if (!pair) {
    const tile = roomPatternCell(sample, f, true);
    const ctx = tile?.cell.getContext('2d');
    if (!tile || !ctx?.getImageData) return;
    const { width: w, height: h } = tile.cell;
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const field = new Uint8Array(w * h);
    for (let i = 0; i < field.length; i++) field[i] = pixels[i * 4];
    const maps = roomMaterialMaps(field, w, h, f);
    pair = {
      normal: repeatingTexture(maps.normal, w, h),
      roughness: repeatingTexture(maps.roughness, w, h),
      width: tile.width,
      height: tile.height
    };
    cache.set(key, pair);
  }
  const x = dimensions[0] / pair.width,
    y = dimensions[1] / pair.height;
  const project = (source: THREE.DataTexture) => {
    const texture = shared ? source.clone() : source;
    texture.repeat.set(x * diffuse.repeat.x, y * diffuse.repeat.y);
    texture.offset.set(x * diffuse.offset.x, y * (diffuse.offset.y - 1));
    return texture;
  };
  const strength = f.relief ?? 1;
  return {
    normalMap: project(pair.normal),
    normalScale: new THREE.Vector2(strength, strength),
    roughnessMap: project(pair.roughness),
    roughness: 1
  };
}
