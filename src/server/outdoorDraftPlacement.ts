import type { EditableMap } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';

export interface DraftFootprint {
  x: number;
  z: number;
  width: number;
  depth: number;
  yaw: number;
  name: string;
  structure: boolean;
}

/** A sampled top-down comparison of two grayboxes on the same map, not a collider bake. */
export function measureOutdoorDraft(map: EditableMap, models: DraftFootprint[], referenceCount: number) {
  const [width, , depth] = map.box.size;
  const step = Math.max(0.5, width / 128, depth / 128);
  const cols = Math.ceil(width / step), rows = Math.ceil(depth / step);
  const cells = rows * cols;
  const occupied = new Uint32Array(cells), nearModel = new Uint8Array(cells);
  const mediumReach = new Uint8Array(cells), corridor = new Uint8Array(cells);
  const anchors: DraftFootprint[] = [];
  const familyArea = new Map<string, number>();
  const mix = { small: 0, medium: 0, large: 0 };
  let outside = 0;
  // Oversized or extremely dense scenes keep their original preview.
  let remainingSamples = 3_000_000;
  function sampleRect(x: number, z: number, w: number, d: number, yaw: number, visit: (index: number) => void, margin = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const rx = (w * Math.abs(c) + d * Math.abs(s)) / 2 + margin;
    const rz = (w * Math.abs(s) + d * Math.abs(c)) / 2 + margin;
    const x0 = Math.max(0, Math.floor((x - rx + width / 2) / step));
    const x1 = Math.min(cols - 1, Math.floor((x + rx + width / 2) / step));
    const z0 = Math.max(0, Math.floor((z - rz + depth / 2) / step));
    const z1 = Math.min(rows - 1, Math.floor((z + rz + depth / 2) / step));
    remainingSamples -= Math.max(0, x1 - x0 + 1) * Math.max(0, z1 - z0 + 1);
    if (remainingSamples < 0) return false;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const dx = (ix + 0.5) * step - width / 2 - x, dz = (iz + 0.5) * step - depth / 2 - z;
        const edgeX = Math.max(0, Math.abs(c * dx - s * dz) - w / 2);
        const edgeZ = Math.max(0, Math.abs(s * dx + c * dz) - d / 2);
        if (edgeX * edgeX + edgeZ * edgeZ <= margin * margin) visit(iz * cols + ix);
      }
    }
    return Math.abs(x) + rx > width / 2 + 0.01 || Math.abs(z) + rz > depth / 2 + 0.01;
  }
  for (const model of models) {
    const { x, z, width: w, depth: d, yaw } = model;
    const area = w * d;
    const tier = area >= 25 ? 'large' : area >= 4 ? 'medium' : 'small';
    mix[tier]++;
    familyArea.set(model.name, Math.max(area, familyArea.get(model.name) ?? 0));
    if (sampleRect(x, z, w, d, yaw, i => { occupied[i]++; })) outside++;
    sampleRect(x, z, w, d, yaw, i => { nearModel[i] = 1; }, 2);
    if (tier === 'medium') sampleRect(x, z, w, d, yaw, i => { mediumReach[i] = 1; }, 3);
    if (tier === 'large' && model.structure) {
      anchors.push(model);
      // Asset convention puts the entrance on local +Z. Reserve its central approach.
      const offset = d / 2 + 1;
      sampleRect(x + Math.sin(yaw) * offset, z + Math.cos(yaw) * offset, 1.5, 2, yaw, i => { corridor[i] = 1; });
    }
    if (remainingSamples < 0) return;
  }
  for (const guide of map.guides) {
    if (!guide.tags.some(tag => tag === 'route' || tag === 'circulation' || tag === 'road')) continue;
    const points = mapGuidePolyline(guide);
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [xx, zz] = points[i];
      sampleRect((x + xx) / 2, (z + zz) / 2, guide.width, Math.hypot(xx - x, zz - z),
        Math.atan2(xx - x, zz - z), j => { corridor[j] = 1; });
      if (remainingSamples < 0) return;
    }
  }
  const blocked = new Uint8Array(cells);
  let covered = 0, empty = 0, stacked = 0;
  for (let i = 0; i < cells; i++) {
    if (occupied[i]) covered++;
    if (!nearModel[i]) empty++;
    if (occupied[i] > 1) stacked += occupied[i] - 1;
    if (corridor[i] && occupied[i]) blocked[i] = 1;
  }
  const isolated = [];
  for (const anchor of anchors) {
    let served = false;
    sampleRect(anchor.x, anchor.z, anchor.width, anchor.depth, anchor.yaw, i => { if (mediumReach[i]) served = true; });
    if (remainingSamples < 0) return;
    if (!served) isolated.push({ name: anchor.name, x: anchor.x, z: anchor.z });
  }
  const deficits = {
    large: Math.max(0, Math.floor(width * depth * 5 / 3600) - mix.large),
    medium: Math.max(0, Math.ceil(referenceCount / 5) - mix.medium),
    small: Number(!mix.small),
    isolated: isolated.length,
    open: Math.max(0, empty / cells - 0.25)
  };
  return { mix, deficits, coverage: covered / cells, openFraction: empty / cells, outside, stacked, blocked,
    familyArea, isolatedAnchors: isolated.slice(0, 8) };
}

export type OutdoorDraftMeasurement = NonNullable<ReturnType<typeof measureOutdoorDraft>>;

export function improvesOutdoorDraft(before: OutdoorDraftMeasurement, after: OutdoorDraftMeasurement): boolean {
  if (after.outside > before.outside || after.stacked > before.stacked
    || after.blocked.some((blocked, i) => blocked > before.blocked[i])
    || after.coverage < Math.min(0.30, before.coverage)) return false;
  for (const [family, area] of before.familyArea) {
    const revisedArea = after.familyArea.get(family);
    if (revisedArea === undefined || revisedArea > area * 1.5) return false;
  }
  const keys = Object.keys(before.deficits) as (keyof typeof before.deficits)[];
  return keys.every(key => after.deficits[key] <= before.deficits[key])
    && keys.some(key => after.deficits[key] < before.deficits[key]);
}
