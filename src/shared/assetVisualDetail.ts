import type { MapAsset } from './map';
import { assetSlots } from './mapAssetMetadata';
import { inspectModelSpace } from './modelBounds';

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Estimate visible subdivisions from above, before neighbouring assets or lighting.
 * The grid is fixed per asset so a change of world scale cannot uncover extra parts. */
export function assetVisualDetail(asset: MapAsset, scale?: number) {
  const meta = asset.libraryMetadata;
  const factor = scale !== undefined && Number.isFinite(scale) && scale > 0 ? scale : meta?.recommendedScale ?? 1;
  const { localBounds, parts } = inspectModelSpace(asset.modelJson);
  const meshCount = parts.length;
  if (!localBounds || !meshCount) return { detail: 0, scaleHint: 1, meshCount, visibleParts: 0, fineParts: 0 };
  const [width, height, depth] = localBounds.max.map((v, i) => v - localBounds.min[i]);
  const area = width * depth * factor ** 2;

  // A top-down depth test on the asset's local part bounds. Ignore hidden shelves and nested groups.
  const grid = 48;
  const occupied = new Uint8Array(grid * grid);
  const cell = (v: number, axis: 0 | 2) => Math.round(grid * clamp01(
    (v - localBounds.min[axis]) / Math.max(0.001, axis === 0 ? width : depth)
  ));
  let visibleParts = 0, fineParts = 0, weight = 0;
  for (const { min, max } of parts.sort((a, b) => b.max[1] - a.max[1])) {
    const x0 = cell(min[0], 0), x1 = cell(max[0], 0);
    const z0 = cell(min[2], 2), z1 = cell(max[2], 2);
    let visible = false;
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const index = z * grid + x;
        if (!occupied[index]) visible = true;
        occupied[index] = 1;
      }
    }
    if (!visible) continue;
    visibleParts++;
    // The middle edge distinguishes small blocks and rods from large but thin panels.
    const edge = max.map((v, i) => v - min[i]).sort((a, b) => a - b)[1] * factor;
    if (edge < 0.15) fineParts++;
    weight += clamp01((0.30 - edge) / 0.22);
  }
  // Saturating density, with a floor to avoid treating a single tiny prop as a busy composition.
  weight += 0.15 * Math.max(0, visibleParts - 1);
  const detail = visibleParts < 2 ? 0 : weight / (weight + 6 + area);
  // Only suggest noticeable changes for busy, medium-sized objects. A class alone does not pin their dimensions.
  const canGrow = detail >= 0.5 && meta?.recommendedScale === undefined && !assetSlots(asset).length
    && area >= 4 && area < 25 && height * factor >= 0.75;
  const scaleHint = canGrow ? Math.max(1, Math.min(
    1.20, 1.08 + (detail - 0.5) * 2 / 3,
    Math.sqrt(24.99 / area), (meta?.scaleRange?.[1] ?? Infinity) / factor
  )) : 1;
  return { detail, scaleHint, meshCount, visibleParts, fineParts };
}
