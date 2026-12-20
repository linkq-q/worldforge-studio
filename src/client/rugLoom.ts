import * as THREE from 'three';
import { duckWeave, fullCloth, rugSide } from '../shared/rugDesign';
import type { ProceduralRug } from '../shared/interiorArtDirection';

export function loomTexture(rug: ProceduralRug, width: number, depth: number, random: () => number) {
  const canvas = document.createElement('canvas'),
    s = rugSide;
  const density = Math.min(124, 2048 / Math.max(width, depth));
  const w = (canvas.width = Math.max(16, Math.round((width * density) / s)) * s);
  const h = (canvas.height = Math.max(16, Math.round((depth * density) / s)) * s);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const [main, shadow, thread = shadow, accent = thread] = rug.palette;
    const border = Math.min(w, h) * 0.055;
    ctx.fillStyle = main;
    ctx.fillRect(0, 0, w, h);
    if (rug.pattern === 'ribbon') {
      const wide = w >= h;
      if (!wide) {
        ctx.translate(w, 0);
        ctx.rotate(Math.PI / 2);
      }
      const u = wide ? w : h,
        v = wide ? h : w;
      const trim = (inset: number, thickness: number, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = thickness;
        ctx.strokeRect(inset, inset, u - inset * 2, v - inset * 2);
      };
      trim(border * 0.5, border, shadow);
      trim(border * 1.05, border * 0.2, thread);
      trim(border * 1.55, border * 0.1, thread);
      const n = Math.max(1, Math.round((u - 5 * border) / (border * 2.6)));
      for (let j = 0; j <= n; j++)
        for (const y of [border * 0.48, v - border * 0.48]) {
          ctx.save();
          ctx.translate(border * 2.5 + ((u - border * 5) * j) / n, y);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = thread;
          ctx.fillRect(-border * 0.18, -border * 0.18, border * 0.36, border * 0.36);
          ctx.restore();
        }
      ctx.resetTransform();
    } else {
      const cw = w / s,
        ch = h / s,
        t = Math.min(cw, ch) * 0.075;
      const pixels = rug.pixels ?? duckWeave,
        mask = rug.tiles ?? fullCloth;
      const active = (x: number, z: number) => x >= 0 && z >= 0 && x < s && z < s && mask[x + z * s] === '1';
      for (let z = 0; z < s; z++)
        for (let x = 0; x < s; x++) {
          const px = cw * x,
            py = ch * z;
          if (rug.pattern === 'pixels') {
            ctx.fillStyle = [main, shadow, thread, accent][Number(pixels[z * s + x])];
            ctx.fillRect(px, py, cw, ch);
            continue;
          }
          if (!active(x, z)) {
            ctx.clearRect(px, py, cw, ch);
            continue;
          }
          ctx.fillStyle = (x + z) % 2 ? main : shadow;
          ctx.fillRect(px, py, cw, ch);
          // Knit the edge only where the adjoining piece is absent.
          ctx.fillStyle = thread;
          for (const side of [-1, 1]) {
            if (!active(x + side, z)) ctx.fillRect(px + (side > 0 ? cw - t : 0), py, t, ch);
            if (!active(x, z + side)) ctx.fillRect(px, py + (side > 0 ? ch - t : 0), cw, t);
          }
        }
    }
    ctx.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < h; i += 2) {
      ctx.globalAlpha = 0.015 + random() * 0.04;
      ctx.fillStyle = random() > 0.56 ? '#fff7dc' : '#211928';
      ctx.fillRect(0, i, w, 1);
    }
    ctx.globalAlpha = 0.035;
    ctx.fillStyle = '#22140d';
    for (let i = 0; i < w; i += 3) ctx.fillRect(i, 0, 1, h);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
