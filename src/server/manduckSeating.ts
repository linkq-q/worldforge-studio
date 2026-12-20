import type { ManduckZone } from '../shared/manduckPlan';
import type { FloorBox } from './manduckFurnish';
import type { Vec3 } from '../shared/protocol';

// Search complete sight-facing blocks. The useful question is which columns
// are clear for every row, not which individual chair scores highest.
export function seatingBlock(
  zone: ManduckZone,
  [w, h, d]: Vec3,
  limit: number,
  direction: { rowX: boolean; sign: number; toward: number },
  legal: (box: FloorBox, height: number, approach: boolean) => boolean,
  admit: (seats: FloorBox[], work: FloorBox[]) => boolean
) {
  const { rowX, sign, toward } = direction;
  const across = rowX ? zone.width : zone.depth,
    depth = rowX ? zone.depth : zone.width;
  const at = (u: number, v: number, length: number): FloorBox =>
    rowX
      ? { x: zone.x + u, z: zone.z + v, dx: w / 2, dz: length / 2 }
      : { x: zone.x + v, z: zone.z + u, dx: length / 2, dz: w / 2 };
  type Column = { u: number; seats: FloorBox[]; work: FloorBox[] };
  const pitch = d + 1.65,
    span = across - w - 0.4;
  if (limit < 4 || span < w + 1.15 || depth < pitch * 2) return;
  const proposals: { score: number; columns: Column[]; rows: number }[] = [];
  const samples = Math.min(72, Math.ceil(span / 0.37));
  for (let rows = Math.min(9, Math.floor(limit / 2), Math.floor(depth / pitch)); rows >= 2; rows--) {
    const slack = depth - rows * pitch;
    const steps = Math.min(14, Math.ceil(slack / 0.9));
    for (let i = 0; i <= steps; i++) {
      const first = -depth / 2 + 1.45 + d / 2 + (steps ? (slack * i) / steps : 0);
      if (first - toward * sign < d / 2 + 1.22) continue;
      const columns: Column[] = [];
      for (let j = 0; j <= samples; j++) {
        const u = span * (j / samples - 0.5);
        const seats: FloorBox[] = [],
          work: FloorBox[] = [];
        for (let r = 0; r < rows; r++) {
          const v = (first + r * pitch) * sign;
          const seat = at(u, v, d),
            front = at(u, v - sign * (d / 2 + 0.62), 1.2);
          if (!legal(seat, h, false) || !legal(front, 1.8, true)) break;
          seats.push(seat);
          work.push(front);
        }
        if (seats.length === rows) columns.push({ u, seats, work });
      }
      // Reserve a real longitudinal aisle. Other columns may share a short bank.
      const max = Math.min(6, Math.floor(limit / rows));
      for (let start = 0; start < columns.length; start++) {
        const chosen = [columns[start]];
        for (const next of columns.slice(start + 1)) {
          if (next.u - chosen.at(-1)!.u < w + (chosen.length === Math.floor(max / 2) ? 1.15 : 0.42)) continue;
          chosen.push(next);
          if (chosen.length === max) break;
        }
        if (chosen.length < 2) break;
        const left = chosen[0].u,
          right = chosen.at(-1)!.u;
        if (!chosen.some((c, k) => k && c.u - chosen[k - 1].u >= w + 1.15)) continue;
        const score =
          chosen.length * rows -
          Math.abs(left + right) * 0.045 -
          Math.abs(first + ((rows - 1) * pitch) / 2) * 0.05 -
          (right - left - (chosen.length - 1) * w) * 0.04 -
          Math.abs(rows - chosen.length) * 0.11;
        proposals.push({ score, columns: chosen, rows });
      }
    }
  }
  for (const p of proposals.sort((a, b) => b.score - a.score).slice(0, 32)) {
    const seats = p.columns.flatMap((c) => c.seats),
      work = p.columns.flatMap((c) => c.work);
    if (admit(seats, work)) return { seats, work, rows: p.rows, columns: p.columns.length };
  }
}
