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

function paintRepeat(c: CanvasRenderingContext2D, pattern: Pattern, f: SurfaceFinishRecipe, [w, h]: Size) {
  const [base, ink, gold = ink] = f.palette;
  const seam = Math.min(9,Math.max(0.34, (100 * f.jointWidth) / (Math.max(0.08, f.scale) * Math.min(w, h))));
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
  const spark = 'M0 -15 Q1 -1 10 0 Q1 1 0 15 Q-1 1 -10 0 Q-1 -1 0 -15Z';
  const diamond = 'M0 -7L7 0 0 7 -7 0Z';
  const tile = (x: number, y: number, a: number, b: number, index: number, grain = false) => {
    const shade = index % 2 ? ink : gold;
    rect(x, y, a, b, shade, f.variation * (0.3 + ((index * 7) % 13) / 10));
    const jx = seam * Math.min(1, h / w),
      jy = seam * Math.min(1, w / h);
    rect(x, y, jx, b, ink, 0.56);
    rect(x, y, a, jy, ink, 0.58);
    rect(x + jx, y + jy, a - jx, 0.55 * jy, '#fff8df', 0.2);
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
    case 'lotus': {
      const bud = () => {
        for (const t of [-1, 1])
          at(0, 0, () => {
            c.scale(t, 1);
            path('M1 12 Q5 -7 25 -10 Q21 7 1 12 M5 15 Q20 3 30 6 Q18 19 5 15', ink, 0.46);
            path('M0 20 Q19 25 33 15', gold, 0.6, 1.1);
          });
        path('M0 -26 Q-14 -9 0 8 Q14 -9 0 -26Z', gold, 0.56);
        ring(0, -32, 2, gold, 0.55);
      };
      at(50, 50, bud);
      corners(() => {
        ring(0, 0, 13, ink, 0.4, 1.2);
        path(diamond, gold, 0.59);
      });
      break;
    }
    case 'scales': {
      const fan = () => {
        for (const r of [48, 42, 36, 30, 24, 18, 12]) {
          path(`M-${r} 0 A${r} ${r} 0 0 1 ${r} 0`, r === 48 ? gold : ink, r === 48 ? 0.57 : 0.44, r === 48 ? 1.6 : 1.4);
        }
      };
      at(50, 50, fan);
      at(0, 100, fan);
      at(100, 100, fan);
      break;
    }
    case 'arch':
      path('M6 100 V47 A44 44 0 0 1 94 47 V100 M12 100 V47 A38 38 0 0 1 88 47 V100', ink, 0.64, 1.8);
      path('M24 100 V54 Q24 29 50 16 Q76 29 76 54 V100 M36 100 V61 L50 34 L64 61 V100', gold, 0.4, 1);
      at(50, 61, () => path(spark, gold, 0.75));
      path('M50 81 V100', gold, 0.64, 1.1);
      break;
    case 'willow':
    case 'sprig': {
      const twig = () => {
        path('M-9 32 Q-12 0 10 -35', ink, 0.63, 1.5);
        for (let i = 0; i < 4; i++) {
          const side = i % 2 ? 1 : -1;
          at(-9 + i * i * 0.9, 20 - i * 12, () => {
            c.scale(side, 1);
            if (pattern === 'willow') {
              path('M0 0 Q18 -19 34 -16 Q23 -6 0 0 M3 -1 Q20 -7 32 3 Q18 4 3 -1', i % 2 ? ink : gold, 0.31);
            } else {
              path('M0 0 Q5 -13 13 -16 L17 -13 L19 -16 Q22 -15 25 -9 Q16 -1 0 0', i % 2 ? ink : gold, 0.38);
              path('M2 -1 L15 -10', base, 0.4, 0.9);
            }
          });
        }
        ring(13, -39, 2.3, gold, 0.69);
      };
      at(50, 50, twig);
      corners(() => {
        c.scale(-0.55, 0.55);
        twig();
      });
      break;
    }
    case 'flute':
    case 'timber':
    case 'stripe':
      if (pattern === 'stripe') {
        rect(0, 0, 31, 100, ink, 0.3);
        rect(33, 0, 2, 100, gold, 0.46);
        rect(65, 0, 9, 100, ink, 0.25);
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
    case 'medal':
      ring(50, 50, 34, ink, 0.39, 1.2);
      ring(50, 50, 30, gold, 0.54, 1);
      for (let i = 0; i < 8; i++) {
        at(
          50,
          50,
          () => {
            path('M0 -26 Q-12 -20 0 -6 Q12 -20 0 -26', i % 2 ? ink : gold, 0.55);
            ring(0, -40, 1.9, gold, 0.6);
          },
          (i * Math.PI) / 4
        );
      }
      ring(50, 50, 3.5, gold, 0.65);
      corners(() => path(diamond, gold, 0.42));
      break;
    case 'diamond':
      path('M50 1L99 50 50 99 1 50Z M50 8L92 50 50 92 8 50Z', ink, 0.5, 1.25);
      at(50, 50, () => path(spark, gold, 0.57));
      for (const [x, y] of [
        [0, 50],
        [100, 50],
        [50, 0],
        [50, 100]
      ])
        at(x, y, () => path(diamond, gold, 0.67));
      break;
    case 'star':
      path('M4 69L25 47 56 54 71 23 88 34', ink, 0.5, 1.1);
      for (const [x, y, r] of [
        [25, 47, 0.51],
        [71, 23, 1],
        [12, 15, 0.44],
        [47, 81, 0.72]
      ]) {
        at(x, y, () => {
          c.scale(r, r);
          path(spark, gold, 0.57);
        });
      }
      for (const [x, y] of [
        [4, 69],
        [56, 54],
        [88, 34],
        [81, 89],
        [31, 14],
        [91, 64]
      ])
        ring(x, y, 1.6, gold, 0.56);
      break;
    case 'orbit':
      ring(50, 50, 18, ink, 0.54, 2);
      at(
        50,
        50,
        () => {
          c.scale(1, 0.33);
          ring(0, 0, 39, gold, 0.64, 2.4);
        },
        -0.59
      );
      ring(20, 70, 3, gold, 0.77);
      corners(() => ring(0, 0, 24, ink, 0.41, 1.5));
      at(81, 82, () => {
        c.scale(0.5, 0.5);
        path(spark, gold, 0.73);
      });
      break;
    case 'plaid':
      for (const rotate of [false, true]) {
        c.save();
        if (rotate) c.transform(0, 1, 1, 0, 0, 0);
        rect(0, 0, 26, 100, ink, 0.33);
        rect(31, 0, 4, 100, ink, 0.3);
        rect(60, 0, 1.8, 100, gold, 0.49);
        rect(66, 0, 1.8, 100, gold, 0.49);
        c.restore();
      }
      break;
    case 'frame':
      path('M3 0V100 M97 0V100', ink, 0.52, 3);
      path('M13 6H87V94H13Z M17 9H83V91H17Z', gold, 0.41, 1);
      for (const x of [13, 87])
        for (const y of [6, 94])
          at(x, y, () => {
            c.scale(0.6, 0.36);
            path(diamond, gold, 0.85);
          });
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
      rect(0, 0, 50, 50, ink, 0.65);
      rect(50, 50, 50, 50, ink, 0.65);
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
            path('M-1.2 -1L0 -1.6 1.7 -.5 .9 1 -1.5 .6Z', i % 3 ? ink : gold, 0.19 + next() * 0.47);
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
      const count = pattern === 'parquet' ? 4 : 2;
      for (let i = 0; i < count; i++)
        for (let j = 0; j < count; j++) {
          at(
            ((i + 0.5) * 100) / count,
            ((j + 0.5) * 100) / count,
            () => {
              const a = 100 / count;
              for (let q = 0; q < 3; q++) tile(-a / 2, -a / 2 + (q * a) / 3, a, a / 3, i * 3 + j + q, true);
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

// Keep a single source per wall, including the window reveals. Drawing at
// room scale here lets paint strokes and edge shading stay in their own UVs.
export function drawRoomPattern(
  ctx: CanvasRenderingContext2D,
  sample: RoomFinish,
  f: SurfaceFinishRecipe,
  dimensions: Size
) {
  const [w, h] = repeatSize(sample.pattern);
  const cell = document.createElement('canvas');
  cell.width = 384;
  cell.height = 384;
  const tile = cell.getContext('2d');
  if (!tile) return;
  tile.scale(cell.width / 100, cell.height / 100);
  paintRepeat(tile, sample.pattern, f, [w, h]);
  const pattern = ctx.createPattern(cell, 'repeat');
  if (!pattern) return;
  const { width, height } = ctx.canvas;
  const sx = width / dimensions[0],
    sy = height / dimensions[1];
  const turn = f.rotation === 90;
  ctx.save();
  if (turn) {
    ctx.translate(width, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.scale(((turn ? sy : sx) * f.scale * w) / cell.width, ((turn ? sx : sy) * f.scale * h) / cell.height);
  ctx.fillStyle = pattern;
  ctx.fillRect(
    0,
    0,
    ((turn ? dimensions[1] : dimensions[0]) * cell.width) / (w * f.scale),
    ((turn ? dimensions[0] : dimensions[1]) * cell.height) / (h * f.scale)
  );
  ctx.restore();
  if (sample.surface === 'wall' && sample.pattern !== 'glaze' && dimensions[1] > 2.8) {
    // A waist-high rail keeps the silhouette of floor props against a quiet
    // background. Keep it level when the user turns the wallpaper.
    ctx.save();
    const rail = height - Math.min(.31 * height, 1.31 * sy);
    const [base, shade, trim = shade] = f.palette;
    ctx.fillStyle = base;
    ctx.fillRect(0,rail,width,height-rail);
    ctx.fillStyle = '#181525';
    ctx.globalAlpha = .24;
    ctx.fillRect(0,rail,width,height-rail);
    ctx.fillRect(0,height - .16*sy,width,.16*sy);
    ctx.fillStyle = shade;
    ctx.globalAlpha = .7;
    ctx.fillRect(0,rail,width,.1*sy);
    ctx.fillStyle = trim;
    ctx.globalAlpha = .55;
    ctx.fillRect(0,rail,width,Math.max(1,.036*sy));
    ctx.restore();
  }
}
