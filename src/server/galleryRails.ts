import { createMapObject, type EditableMap, type MapObject } from '../shared/map';
import { assetSlots } from '../shared/mapAssetMetadata';
import { inspectModelSpace } from '../shared/modelBounds';
import { fitBoundsToBox, foundationVisualSkinBox, foundationBoundary, foundationContainsLocalPoint, foundationTopHeight } from '../shared/mapFoundation';
import { accessorySize, type StructureKit } from '../shared/structureKit';
import { roomContainsPoint } from '../shared/roomOutline';

type Point = [number, number];

function axes(o: MapObject) {
  const {
    position: [cx, y, cz],
    rotation: [, yaw]
  } = o.transform;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return {
    y,
    world: (x: number, z: number): Point => [cx + c * x + s * z, cz - s * x + c * z],
    local: (x: number, z: number): Point => [c * (x - cx) - s * (z - cz), s * (x - cx) + c * (z - cz)]
  };
}

// Only flights with an authored horizontal return participate. Measure the
// assembled skin: the same stair model can be fitted to several storey heights.
function railReturn(o:MapObject,map:EditableMap) {
  const f=o.foundation;
  if (!f || f.top!=='steps' || f.walkSurface!=='continuous' || f.slopeDirection || !o.assetId) return;
  const model=map.assets?.find(a=>a.id===o.assetId)?.modelJson;
  if (!model) return;
  const {localBounds,parts}=inspectModelSpace(model);
  const tip=parts.find(p=>p.nodeId==='wf-landing-rail-right');
  const slot=tip && foundationVisualSkinBox(f,model);
  if (!localBounds || !tip || !slot) return;
  const {scale,offset}=fitBoundsToBox(localBounds,slot);
  const height=tip.max[1]*scale[1]+offset[1]-foundationTopHeight(f,0,f.depth/2);
  // The rail returns into the platform's end post. Stop short of the inner
  // edge of the handrail, including the 3 cm half-step in the boundary scan.
  const inner=tip.min[0]*scale[0]+offset[0];
  const outer=tip.max[0]*scale[0]+offset[0];
  if (height<=0 || inner<.65 || outer-inner<.1) return;
  return {height,cut:(inner+outer)/2-.04};
}

// Only physical landings can interrupt a run. A route underneath or an aerial
// approach never cuts an opening. Work in local space even at rotated joints.
function join(o: MapObject, kitStairs: Set<string>, map: EditableMap) {
  const { y, local } = axes(o),
    f = o.foundation;
  if (f && f.shape !== 'path') {
    const end=railReturn(o,map);
    return (p: Point, level: number) => {
      const [x, z] = local(...p);
      if (!foundationContainsLocalPoint(f,x,z,.018) || Math.abs(y+foundationTopHeight(f,x,z)-level)>=.26) return false;
      if (end && z>f.depth/2-.35) return Math.abs(x)<end.cut && end.height;
      return true;
    };
  }
  if (!o.assetId || !kitStairs.has(o.assetId)) return;
  const model = map.assets?.find((a) => a.id === o.assetId);
  if (!model) return;
  const [w, h, d] = accessorySize(model).map((v, i) => v * o.transform.scale[i] * o.transform.size[i]);
  return (p: Point, level: number) => {
    const [x, z] = local(...p);
    return Math.abs(x) < w / 2 && Math.abs(z - d / 2) < 0.28 && Math.abs(y + h - level) < 0.3;
  };
}

export function galleryRails(map: EditableMap, ids: string[], kits: StructureKit[], budget: number) {
  const objects: MapObject[] = [],
    notes: string[] = [];
  const room = map.room;
  if (!room || map.sceneMode !== 'indoor') return { objects, notes };
  const kitStairs = new Set((map.assets ?? []).filter((a) => assetSlots(a, false).includes('stairs')).map((a) => a.id));
  const joins = map.objects.flatMap((o) => {
    if (!o.visible || o.parentId) return [];
    const test = join(o, kitStairs, map);
    return test ? [{ id: o.id, test }] : [];
  });
  for (const deck of map.objects) {
    const f = deck.foundation;
    if (
      !ids.includes(deck.id) ||
      deck.parentId ||
      !deck.visible ||
      deck.locked ||
      !f ||
      f.support !== 'deck' ||
      f.top !== 'level' ||
      f.shape === 'path'
    )
      continue;
    const { y, world } = axes(deck);
    if (y - room.position[1] < 1.35) continue;
    const rail = kits.find((k) => k.id === f.kit)?.parts.rail;
    const [sx, sy, sz] = rail ? accessorySize(rail) : [1, 1, 1];
    if (Math.min(sx, sy, sz) < 0.01) {
      notes.push(deck.name + ' 护栏模型尺寸无效。');
      continue;
    }
    const high = !!rail && f.roomFloor && y - room.position[1] >= 2.5;
    const half = high ? .12 : .09;
    let guardHeight=high ? 1.4 : 1.12;
    const ring = foundationBoundary(f),
      runs: { from: number; to: number; angle: number; at: (u: number, inset?: number) => Point }[] = [];
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i],
        [x1, z1] = ring[(i + 1) % ring.length];
      const length = Math.hypot(x1 - x, z1 - z);
      if (length < 0.035) continue;
      const tx = (x1 - x) / length,
        tz = (z1 - z) / length;
      const sign = foundationContainsLocalPoint(f, (x + x1) / 2 - 0.015 * tz, (z + z1) / 2 + 0.015 * tx) ? 1 : -1;
      const at = (u: number, inset = half): Point => [x + tx * u - tz * sign * inset, z + tz * u + tx * sign * inset];
      const steps = Math.min(8192, Math.ceil(length / 0.06));
      let from: number | undefined;
      for (let j = 0; j <= steps; j++) {
        const u = (length * j) / steps;
        const outside = world(...at(u + length / steps / 2, -0.045));
        const exposed =
          j < steps &&
          roomContainsPoint(room, ...world(...at(u + length / steps / 2, -0.24))) &&
          !joins.some((a) => {
            if (a.id===deck.id) return false;
            const hit=a.test(outside,y);
            if (typeof hit==='number') guardHeight=hit;
            return !!hit;
          });
        if (exposed) from ??= u;
        else if (from !== undefined) {
          if (u - from > 0.035) runs.push({ from, to: u, angle: Math.atan2(-tz, tx), at });
          from = undefined;
        }
      }
    }
    // At a right angle run one cap through and butt the other against it.
    // A concave turn needs an extension instead of the usual setback.
    for (const [i, a] of runs.entries()) {
      const b = runs[(i + 1) % runs.length];
      if (Math.abs(Math.cos(a.angle - b.angle)) > 1e-5) continue;
      const [x,z] = a.at(a.to,0), [u,v] = b.at(b.from,0);
      if (Math.hypot(x-u,z-v) > .001) continue;
      const [ax,az] = a.at(a.to), [bx,bz] = b.at(b.from);
      const lap = Math.abs(Math.cos(a.angle)) > .7 ? half : -half;
      const end = a.to + (bx-u)*Math.cos(a.angle) - (bz-v)*Math.sin(a.angle) + lap;
      const start = b.from + (ax-x)*Math.cos(b.angle) - (az-z)*Math.sin(b.angle) + lap;
      if (end-a.from > .04 && b.to-start > .04) {
        a.to = end;
        b.from = start;
      }
    }
    // Prefer complete boundaries to decorative subdivision under a tight cap.
    const left = budget - objects.length;
    if (left < runs.length) {
      notes.push(deck.name + ' 可用件数不足以围合护栏，需复核临边。');
      continue;
    }
    let spare = left - runs.length;
    for (const { from, to, angle, at } of runs) {
      const n = Math.min(1 + spare, Math.max(1, Math.round((to - from) / (rail ? 3.1 : 6))));
      spare -= n - 1;
      const w = (to - from) / n;
      for (let i = 0; i < n; i++) {
        const [x, z] = at(from + (i + 0.5) * w);
        const child = createMapObject(deck.name + ' · 临边护栏', rail?.id ?? null);
        child.parentId = deck.id;
        child.heightMode = 'fixed';
        child.transform.position = [x, 0, z];
        child.transform.rotation[1] = angle;
        child.transform.scale = [w / sx, guardHeight / sy, 2 * half / sz];
        objects.push(child);
      }
    }
  }
  return { objects, notes };
}
