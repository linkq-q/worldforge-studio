import * as THREE from 'three';
import type { MapObject } from '../shared/map';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { authoredPattern, applyAuthoredMaterial } from './authoredMaterials';

const TIMBER = 'mandala-alchemy-gallery-timber';
type Finish = 'timber' | 'stone' | 'glass' | 'catalog';
type Palette = { finish: Finish; tile?: string; color: number; scale: [number, number] };

/** Old bridge boxes have no asset, material, or explicit role. Do not style unrelated placeholders. */
function palette(object: MapObject): Palette | undefined {
  const f = object.foundation;
  if (!f && (object.assetId || object.light || !(object.bridgePart || /跨水桥|桥台|\bbridge\b/i.test(object.name)))) return;
  const key = f?.material.toLowerCase() ?? (object.bridgePart === 'abutment' || /桥台|abutment/i.test(object.name) ? 'stone' : 'timber');
  const recipe = getMandalaMaterial(key);
  if (/glass|玻璃/.test(key)) return {finish:'glass', color:recipe ? new THREE.Color(recipe.colors[0]).getHex() : 0x86cbd3, scale:[1.2,1.2]};
  if (key === TIMBER || (!recipe && /wood|timber|plank|board|木/.test(key))) {
    return {finish:'timber', tile:TIMBER, color:0xba8050, scale:[3.15,.92]};
  }
  if (recipe && recipe.method !== '原模型基色') return {finish:'catalog', tile:recipe.id, color:0xffffff, scale:recipe.tileMeters};
  const color = recipe ? new THREE.Color(recipe.colors[0]).getHex() : /stone|rock|石/.test(key) ? 0x8f8a7e
    : /brick|砖/.test(key) ? 0x9b6048 : /earth|soil|土/.test(key) ? 0x8a6c4b : 0xaaa08c;
  return {finish:'stone', color, scale:[2.88,1.44]};
}

export function structureTile(object: MapObject) {
  return palette(object)?.tile;
}

/** Build one repeating relief per finish per scene. The workshop timber scan is a multiplier (124 = neutral). */
function relief(kind: Finish) {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  const wood = kind === 'timber';
  const glass = kind === 'glass';
  const w = canvas.width = 512, h = canvas.height = glass ? 512 : 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#f5f5f5';
  ctx.fillRect(0,0,w,h);
  const grain = wood && authoredPattern(ctx,TIMBER,[w/3.15,h/.92]);
  if (grain) {
    ctx.fillStyle = grain;
    ctx.fillRect(0,0,w,h);
    const pixels = ctx.getImageData(0,0,w,h);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const value = Math.min(255, pixels.data[i] * 230 / 124);
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = value;
    }
    ctx.putImageData(pixels,0,0);
  }
  const rows = glass ? 1 : 4, cols = glass || wood ? 1 : 4;
  const dx = w / cols, dy = h / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      const x = (col + (row % 2) / 2) * dx, y = row * dy;
      ctx.fillStyle = 'rgba(28,21,16,' + ((row * 3 + col + cols) % 5 * .024) + ')';
      ctx.fillRect(x,y,dx,dy);
      ctx.strokeStyle = glass ? '#80a4ad' : wood ? '#886b51' : '#bfb7a9';
      ctx.lineWidth = glass ? 9 : wood ? 3 : 5;
      ctx.strokeRect(x,y,dx,dy);
      ctx.strokeStyle = 'rgba(255,255,255,.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x+3,y+dy-3); ctx.lineTo(x+3,y+3); ctx.lineTo(x+dx-3,y+3); ctx.stroke();
      if (wood) {
        ctx.fillStyle = '#725d4e';
        for (const offset of [12,dy-12]) {
          ctx.beginPath(); ctx.arc(x+9,y+offset,2.1,0,Math.PI*2); ctx.fill();
        }
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function surfaceMaterial(p: Palette) {
  const glass = p.finish === 'glass';
  const material = new THREE.MeshStandardMaterial({
    color:p.color, roughness:glass ? .16 : .84, metalness:glass ? .22 : .02,
    transparent:glass, opacity:glass ? .76 : 1, vertexColors:true
  });
  material.userData.structureFinish = p.finish;
  if (p.finish === 'catalog') applyAuthoredMaterial(material,p.tile);
  else {
    const pattern = relief(p.finish);
    if (pattern) {
      material.map = pattern;
      material.bumpMap = pattern;
      material.bumpScale = glass ? .003 : .025;
    }
  }
  return material;
}

/** Planar UVs in metres, with independent tread, riser and soffit normals. The physics mesh stays untouched. */
export function structureMesh(object: MapObject, geometry: THREE.BufferGeometry, cache: Map<string,THREE.MeshStandardMaterial>) {
  const p = palette(object);
  if (!p) return;
  const key = [p.finish,p.tile,p.color].join('/');
  let material = cache.get(key);
  if (!material) {
    material = surfaceMaterial(p);
    cache.set(key,material);
  }
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  geo.computeVertexNormals();
  const { position, normal } = geo.attributes;
  const uv = new Float32Array(position.count*2), color = new Float32Array(position.count*3);
  const {scale,size} = object.transform;
  for (let i=0; i<position.count; i++) {
    const x = position.getX(i)*size[0]*scale[0], y = position.getY(i)*size[1]*scale[1], z = position.getZ(i)*size[2]*scale[2];
    const top = Math.abs(normal.getY(i)) > .62;
    const side = Math.abs(normal.getX(i)) > Math.abs(normal.getZ(i));
    uv[i*2] = (top || !side ? x : z)/p.scale[0];
    uv[i*2+1] = (top ? z : y)/p.scale[1];
    const value = top ? normal.getY(i) > 0 ? 1 : .52 : .77;
    color.fill(value,i*3,i*3+3);
  }
  geo.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  geo.setAttribute('color',new THREE.BufferAttribute(color,3));
  geo.setIndex(Array.from({length:position.count},(_,i)=>i));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return new THREE.Mesh(geo,material);
}
