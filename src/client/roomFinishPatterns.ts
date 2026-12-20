import type { RoomFinish } from '../shared/roomFinishLibrary';
import type { SurfaceFinishRecipe } from '../shared/interiorArtDirection';

type Pattern = RoomFinish['pattern'];
type Size = [number, number];

// Artwork is drawn in a 100-unit square. A unit of repeat is a distance in
// the room, independent of the number of openings and the camera distance.
function repeatSize(pattern: Pattern): Size {
  switch (pattern) {
    case 'brick':
    case 'metro':
    case 'offset':
      return [2, 0.9];
    case 'finger':
      return [1, 1.2];
    case 'stack':
      return [1, 0.39];
    case 'clay':
      return [1.6, 0.73];
    case 'border':
      return [1, 2.15];
    case 'panel':
      return [1, 1.48];
    case 'lattice':
      return [1.5, 1.9];
    case 'plate':
      return [1, 1.43];
    case 'lining':
      return [1, 1.7];
    case 'linen':
    case 'batten':
      return [1, 2];
    case 'course':
      return [3, 2];
    case 'planks':
      return [7, 3];
    case 'tatami':
      return [4, 2];
    case 'herring':
      return [2, 2];
    case 'hex':
      return [Math.sqrt(3), 1];
    case 'checker':
    case 'basket':
      return [2, 2];
    case 'timber':
    case 'flute':
      return [1, 3];
    case 'frame':
      return [1, 1.65];
    default:
      return [1, 1];
  }
}

function paintRepeat(
  c: CanvasRenderingContext2D,
  pattern: Pattern,
  f: SurfaceFinishRecipe,
  [w, h]: Size,
  depth: boolean
) {
  // Height is authored by the joinery. A white and a black panel have
  // identical normals, as do the light and dark squares of a checkerboard.
  const [base, ink, gold = ink] = depth ? ['#dddddd', '#181818', '#ededed'] : f.palette;
  const seam = Math.min(9, Math.max(0.34, (100 * f.jointWidth) / (Math.max(0.08, f.scale) * Math.min(w, h))));
  const path = (d: string, color: string, alpha: number, line = 0) => {
    const p = new Path2D(d);
    c.globalAlpha = alpha;
    if (line) {
      c.strokeStyle = color;
      c.lineWidth = line;
      c.stroke(p);
    } else {
      c.fillStyle = color;
      c.fill(p);
    }
  };
  const rect = (x: number, y: number, a: number, b: number, color: string, alpha: number) => {
    c.fillStyle = color;
    c.globalAlpha = alpha;
    c.fillRect(x, y, a, b);
  };
  const at = (x: number, y: number, fn: () => void, angle = 0) => {
    c.save();
    c.translate(x, y);
    if (angle) c.rotate(angle);
    fn();
    c.restore();
  };
  const ring = (x: number, y: number, r: number, color: string, alpha: number, line = 0) => {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.globalAlpha = alpha;
    if (line) {
      c.lineWidth = line;
      c.strokeStyle = color;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  };
  // Repeat clipped elements on opposite edges of the same tile.
  const corners = (fn: () => void) => {
    for (const x of [0, 100]) for (const y of [0, 100]) at(x, y, fn);
  };
  const diamond = 'M0 -7L7 0 0 7 -7 0Z';
  const tile = (x: number, y: number, a: number, b: number, index: number, grain = false) => {
    const shade = index % 2 ? ink : gold;
    if (!depth) rect(x, y, a, b, shade, f.variation * (0.3 + ((index * 7) % 13) / 10));
    const jx = seam * Math.min(1, h / w),
      jy = seam * Math.min(1, w / h);
    rect(x, y, jx, b, ink, 0.56);
    rect(x, y, a, jy, ink, 0.58);
    rect(x + jx, y + jy, a - jx, 0.55 * jy, depth ? gold : '#fff8df', 0.18);
    if (grain) {
      for (let i = 0; i < 6; i++) {
        const z = (index + 3) * (i + 7);
        rect(
          x + (0.05 + (z % 19) * 0.02) * a,
          y + (0.035 + (i + (z % 7) * 0.085) / 6) * b,
          (0.19 + (z % 13) * 0.026) * a,
          0.029 * b,
          i % 2 ? ink : gold,
          0.115
        );
      }
    }
  };
  c.lineJoin = 'round';
  c.lineCap = 'round';
  rect(0, 0, 100, 100, base, 1);
  switch (pattern) {
    case 'glaze':
    case 'slab':
      rect(0, 0, seam * 1.7, 100, ink, 0.48);
      rect(0, 0, 100, seam * 1.7, ink, 0.48);
      rect(seam, seam, 100 - seam, seam * 0.52, gold, 0.18);
      break;

    case 'finger':
      for (let i = 0; i < 4; i++) tile(i * 25, 0, 25, 100, i);
      break;
    case 'stack':
    case 'clay':
    case 'plate':
      tile(0, 0, 100, 100, 0);
      if (pattern === 'plate') {
        // Horizontal folded return, flush rivets at each corner.
        rect(0, 1, 100, 0.6, gold, 0.38);
        for (const x of [3.5, 96.5])
          for (const y of [2.6, 97.4])
            at(x, y, () => {
              c.scale(1, w / h);
              ring(0, 0, 0.53, ink, 0.47);
              ring(-0.14, -0.14, 0.24, gold, 0.58);
            });
      }
      break;
    case 'lining':
    case 'linen':
      // Fine fabric and low-contrast rectangular panels keep three return
      // walls quieter than the focal wall.
      rect(0, 0, seam * 1.35, 100, ink, pattern === 'linen' ? 0.38 : 0.27);
      rect(seam * 1.35, 0, seam * 0.85, 100, gold, pattern === 'linen' ? 0.38 : 0.13);
      if (pattern === 'lining') {
        rect(0, 0, 100, (seam * w) / h, ink, 0.24);
        rect(0, (seam * w) / h, 100, seam * 0.41, gold, 0.13);
      } else {
        rect(5, 0, 0.75, 100, ink, 0.29);
        rect(94, 0, 0.75, 100, ink, 0.29);
        rect(5, 0, 89, 0.56, ink, 0.29);
        rect(5, 97, 89, 0.38, gold, 0.36);
        rect(5, 2.7, 89, 0.38, gold, 0.36);
      }
      if (pattern === 'linen') {
        for (let i = 0; i < 50; i++) {
          rect((i * 37) % 100, i * 2, 12 + ((i * 17) % 23), 0.19, ink, 0.085);
          rect(i * 2, (i * 23) % 100, 0.24, 6 + ((i * 13) % 11), gold, 0.125);
        }
      }
      break;
    case 'cushion':
      // The borders depress gently into the soft panels.
      for (let i = 0; i < 7; i++) {
        c.globalAlpha = depth ? 0.13 : 0.048;
        c.strokeStyle = ink;
        c.lineWidth = i + seam;
        c.strokeRect(0, 0, 100, 100);
      }
      c.strokeStyle = gold;
      c.globalAlpha = 0.24;
      c.lineWidth = 0.49;
      c.strokeRect(4, 4, 92, 92);
      break;
    case 'lattice':
      for (let x = 0; x < 100; x += 50) {
        rect(x, 0, seam * 1.1, 100, ink, 0.62);
        rect(x + seam, 0, 0.43, 100, gold, 0.38);
      }
      for (let y = 0; y < 100; y += 25) {
        rect(0, y, 100, seam * 0.84, ink, 0.59);
        rect(0, y + seam * 0.84, 100, 0.32, gold, 0.34);
      }
      rect(0, 0, 100, 1.32 * seam, ink, 0.45);
      rect(0, 0, 1.5 * seam, 100, ink, 0.36);
      break;
    case 'border':
    case 'panel':
    case 'frame': {
      const rim = (inset: number, width: number, color: string, opacity: number) => {
        const i = (inset * w) / h,
          t = (width * w) / h;
        rect(inset, i, 100 - 2 * inset, t, color, opacity);
        rect(inset, 100 - i - t, 100 - 2 * inset, t, color, opacity);
        rect(inset, i + t, width, 100 - 2 * (i + t), color, opacity);
        rect(100 - inset - width, i + t, width, 100 - 2 * (i + t), color, opacity);
      };
      if (pattern === 'border') {
        rim(2.5, seam, ink, 0.53);
        rim(4.6, 0.55, gold, 0.63);
      } else {
        rim(0, seam * 0.64, ink, 0.49);
        rim(5, 2.7, ink, 0.41);
        rim(7, 1.25, gold, 0.56);
        if (pattern === 'frame') {
          rim(10, 0.76, gold, 0.55);
          rim(12, 0.39, gold, 0.43);
        } else {
          rim(8.25, 2.4, ink, 0.22);
          rim(10.65, 0.74, ink, 0.57);
        }
      }
      break;
    }
    case 'batten':
      for (let i = 0; i < 3; i++) {
        const x = (i * 100) / 3;
        rect(x, 0, 2 + seam, 100, ink, 0.62);
        rect(x + 2 + seam, 0, 1.2, 100, gold, 0.51);
        rect(x + 3.2 + seam, 0, 1.4, 100, ink, 0.21);
      }
      break;
    case 'flute':
    case 'timber':
    case 'stripe':
      if (pattern === 'stripe') {
        rect(0, 0, 31, 100, ink, depth ? 0.045 : 0.3);
        rect(33, 0, 2, 100, gold, 0.46);
        rect(65, 0, 9, 100, ink, depth ? 0.045 : 0.25);
        rect(77, 0, 1.4, 100, gold, 0.47);
      } else {
        const stride = pattern === 'timber' ? 50 : 25;
        for (let x = 0; x < 100; x += stride) {
          rect(x, 0, stride * 0.31, 100, ink, 0.28);
          rect(x, 0, stride * 0.08, 100, ink, 0.53);
          rect(x + stride * 0.32, 0, stride * 0.066, 100, gold, 0.43);
          if (pattern === 'timber') {
            rect(x + 21, 0, 1, 100, ink, 0.18);
            rect(x + 32, 0, 1.6, 100, gold, 0.12);
            rect(x + 36, 0, 0.7, 100, ink, 0.15);
          }
        }
      }
      break;
    case 'metro':
    case 'brick':
    case 'offset':
    case 'course':
    case 'planks': {
      const rows = pattern === 'planks' ? 3 : pattern === 'course' ? 3 : 2;
      const cols = pattern === 'brick' ? 3 : 2;
      for (let y = 0; y < rows; y++)
        for (let x = -1; x < cols; x++) {
          const k = ((x + cols) % cols) + cols * y;
          tile(((x + (y % 2) * 0.5) * 100) / cols, (y * 100) / rows, 100 / cols, 100 / rows, k, pattern === 'planks');
        }
      break;
    }
    case 'hex':
      for (const [x, y] of [
        [50, 50],
        [0, 0],
        [0, 100],
        [100, 0],
        [100, 100]
      ])
        at(x, y, () => {
          path('M-33.33 0L-16.67 -50H16.67L33.33 0 16.67 50H-16.67Z', ink, 0.32, seam * 0.55);
          if (x === 50) path('M-33.33 0L-16.67 -50H16.67L33.33 0 16.67 50H-16.67Z', gold, 0.12);
        });
      break;
    case 'mosaic':
    case 'octagon':
    case 'insert':
      path('M0 0H100V100H0Z', ink, 0.55, seam);
      corners(() => {
        const r = pattern === 'octagon' ? 22 : pattern === 'insert' ? 12 : 15;
        c.scale(r / 7, r / 7);
        path(diamond, gold, 0.86);
        path(diamond, ink, 0.46, (seam * 7) / r);
      });
      if (pattern === 'mosaic') {
        path('M0 50H100 M50 0V100', ink, 0.36, seam);
        at(50, 50, () => {
          path(diamond, gold, 0.8);
          ring(0, 0, 16, ink, 0.33, 1.6);
        });
      }
      break;
    case 'checker':
      if (!depth) {
        rect(0, 0, 50, 50, ink, 0.65);
        rect(50, 50, 50, 50, ink, 0.65);
      }
      path('M0 0H100 M0 0V100 M0 50H100 M50 0V100', ink, 0.47, seam * 0.6);
      break;
    case 'chips': {
      // Hand-cut terrazzo, deterministic even when the map is reopened.
      let n = 31;
      const next = () => (n = (n * 48271) % 2147483647) / 2147483647;
      for (let i = 0; i < 96; i++) {
        const k = 0.42 + next() * 1.42;
        at(
          3 + 94 * next(),
          3 + 94 * next(),
          () => {
            c.scale(k, k);
            path(
              'M-1.2 -1L0 -1.6 1.7 -.5 .9 1 -1.5 .6Z',
              i % 3 ? ink : gold,
              (0.19 + next() * 0.47) * (depth ? 0.07 : 1)
            );
          },
          next() * Math.PI
        );
      }
      break;
    }
    case 'tatami':
      for (let y = 0; y < 100; y += 2) rect(0, y, 100, 0.54, ink, 0.18);
      path('M0 0H100 M0 50H100 M0 100H100', ink, 0.67, 3.6);
      rect(0, 0, 0.8, 50, ink, 0.52);
      rect(50, 0, 0.8, 50, ink, 0.45);
      rect(25, 50, 0.8, 50, ink, 0.52);
      rect(75, 50, 0.8, 50, ink, 0.42);
      break;
    case 'basket':
    case 'parquet': {
      const count = 2;
      const strips = pattern === 'parquet' ? 4 : 3;
      for (let i = 0; i < count; i++)
        for (let j = 0; j < count; j++) {
          at(
            ((i + 0.5) * 100) / count,
            ((j + 0.5) * 100) / count,
            () => {
              const a = 100 / count;
              for (let q = 0; q < strips; q++)
                tile(-a / 2, -a / 2 + (q * a) / strips, a, a / strips, i * 3 + j + q, true);
            },
            (((i + j) % 2) * Math.PI) / 2
          );
        }
      break;
    }
    case 'herring': {
      // At 45° two 4:1 battens span one square repeat.
      const step = 100 / (Math.SQRT2 * 4);
      at(
        50,
        50,
        () => {
          for (let i = -10; i < 10; i++)
            for (let j = -2; j <= 2; j++) {
              const x = (i + 8 * j) * step,
                y = i * step;
              tile(x, y, 4 * step, step, (i + 10) % 4, true);
              tile(x + 4 * step, y - 3 * step, step, 4 * step, (i + 11) % 4);
            }
        },
        Math.PI / 4
      );
      break;
    }
    default: {
      const unused: never = pattern;
      return unused;
    }
  }
  c.globalAlpha = 1;
}

// Colour and relief use one tile transform. UVs are anchored at the upper
// left of the entire room face even when split across multiple window cuts.
export function roomPatternCell(sample: RoomFinish, f: SurfaceFinishRecipe, depth = false) {
  const size = repeatSize(sample.pattern);
  const cell = document.createElement('canvas');
  cell.width = cell.height = 384;
  const tile = cell.getContext('2d');
  if (!tile) return;
  tile.scale(cell.width / 100, cell.height / 100);
  const turn = f.rotation === 90;
  if (turn) {
    tile.translate(100, 0);
    tile.rotate(Math.PI / 2);
  }
  paintRepeat(tile, sample.pattern, f, size, depth);
  const [w, h] = size;
  return { cell, width: f.scale * (turn ? h : w), height: f.scale * (turn ? w : h) };
}

export function drawRoomPattern(
  ctx: CanvasRenderingContext2D,
  sample: RoomFinish,
  f: SurfaceFinishRecipe,
  dimensions: Size
) {
  const tile = roomPatternCell(sample, f);
  if (!tile) return;
  const pattern = ctx.createPattern(tile.cell, 'repeat');
  if (!pattern) return;
  const rx = dimensions[0] / tile.width,
    ry = dimensions[1] / tile.height;
  ctx.save();
  ctx.scale(ctx.canvas.width / (rx * tile.cell.width), ctx.canvas.height / (ry * tile.cell.height));
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, rx * tile.cell.width, ry * tile.cell.height);
  ctx.restore();
}
