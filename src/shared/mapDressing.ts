import {
  createMapObject,
  detailStamp,
  getMapBounds,
  getMapObjectVisualAabbs,
  getObjectWorldTransforms,
  sampleTerrainHeight,
  type DetailPlacement,
  type EditableMap,
  type MapAsset,
  type MapObject,
  type MapObjectAabb,
  type WorldTransform
} from './map';
import { inspectModelSpace, type Aabb } from './modelBounds';
import { mapGuidePolyline, squaredDistanceToSegment } from './mapGuide';
import { isNearWater } from './mapWater';
import { roomContainsPoint } from './roomOutline';
import type { Vec3 } from './protocol';
import { displayReserve } from './displayReserve';
import { detailDistribution } from './detailDistribution';
import { mapApproaches } from './manduckEntrances';
import { shelterClearance } from './manduckShelter';

export interface DressingPlan {
  /** Local alternatives only apply after the planner's original offer. */
  alternatives?: string[];
  part?: string;
  /** Library-provided accessories supplement an already furnished display. */
  accessory?: boolean;
  hosts: string[];
  items: string[];
  at: DetailPlacement['at'];
  decor?: boolean;
  /** Only the first draft may suggest both surfaces on a dual-tagged host. */
  recess?: boolean;
}

export function isAutomaticDetail(object: MapObject) {
  return (
    !!object.dressing &&
    !!object.parentId &&
    !object.locked &&
    object.visible &&
    object.heightMode === 'fixed' &&
    !object.behavior &&
    !object.light &&
    object.dressing.stamp === detailStamp(object)
  );
}

function drawSequence(seed: number) {
  let state = seed | 0;
  return function draw() {
    state = (Math.imul(1664525, state) + 1013904223) | 0;
    return (state >>> 0) / 4294967296;
  };
}
function shuffle<T>(values: readonly T[], draw: () => number) {
  const next = values.slice();
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(draw() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

type Geometry = ReturnType<typeof inspectModelSpace>;
type Site = { x: number; y: number; z: number };
type Surface = DetailPlacement['at'];
const intersects = (a: Aabb, b: Aabb, margin = 0) =>
  a.min.every((v, i) => v < b.max[i] + margin && b.min[i] < a.max[i] + margin);
const width = (box: Aabb) => box.max[0] - box.min[0];
const depth = (box: Aabb) => box.max[2] - box.min[2];
const height = (box: Aabb) => box.max[1] - box.min[1];
const covers = (b: Aabb, x: number, z: number) => b.min[0] <= x && b.max[0] >= x && b.min[2] <= z && b.max[2] >= z;

// Require real raised edges on at least three sides of the low support.
// Standing in front of a vertical back panel is not "inside".
function recessed(g: Geometry, site: Site, fourSides = false, floor?: Aabb) {
  // A wide trough can have its sides several metres away. Only extend the
  // search as far as the actual supporting panel and a narrow rim.
  const { x, y, z } = site;
  let edges = 0;
  for (const b of g.parts) {
    if (b.max[1] <= y + 0.04 || b.min[1] > y + 0.24) continue;
    if (z > b.min[2] && z < b.max[2]) {
      if (b.min[0] >= x && (b.min[0] - x < 1.5 || (floor && b.min[0] <= floor.max[0] + 0.2))) edges |= 1;
      if (b.max[0] <= x && (x - b.max[0] < 1.5 || (floor && b.max[0] >= floor.min[0] - 0.2))) edges |= 2;
    }
    if (x > b.min[0] && x < b.max[0]) {
      if (b.min[2] >= z && (b.min[2] - z < 1.5 || (floor && b.min[2] <= floor.max[2] + 0.2))) edges |= 4;
      if (b.max[2] <= z && (z - b.max[2] < 1.5 || (floor && b.max[2] >= floor.min[2] - 0.2))) edges |= 8;
    }
    if (edges === 15 || (!fourSides && [7, 11, 13, 14].includes(edges))) return true;
  }
  return false;
}

// Merge only adjacent level boards. On a curved worktop, keep only the
// strip shared by all slats in a run, never the outer bounding rectangle.
function joinedBoards(parts: Geometry['parts'], scale: Vec3, child: Vec3, clipEnds = false) {
  const joined: Aabb[] = [];
  for (const axis of [0, 2] as const) {
    const along = 2 - axis;
    const runs = new Map<string, Aabb[]>();
    for (const p of parts) {
      if (!p.flatBoxTop || (p.max[along] - p.min[along]) * scale[along] < child[along] + 0.02) continue;
      const key = clipEnds ? p.max[1].toFixed(4) :
        [p.min[along], p.max[along], p.max[1]].map((n) => n.toFixed(4)).join(',');
      const group = runs.get(key) ?? [];
      group.push(p);
      runs.set(key, group);
    }
    for (const group of runs.values()) {
      if (group.length < 2) continue;
      let run: Aabb | undefined;
      const gap = Math.min(0.045, 0.15 * child[axis]);
      for (const p of group.sort((a, b) => a.min[axis] - b.min[axis])) {
        const delta = run ? (p.min[axis] - run.max[axis]) * scale[axis] : Infinity;
        if (!run || delta < -0.001 || delta > gap) {
          run = p;
          continue;
        }
        const lo = Math.max(run.min[along], p.min[along]), hi = Math.min(run.max[along], p.max[along]);
        if ((hi-lo)*scale[along] < child[along]+.02) {
          run = p;
          continue;
        }
        if (joined.at(-1) !== run) {
          run = { min: [...run.min], max: [...run.max] };
          joined.push(run);
        }
        run.min[along] = lo;
        run.max[along] = hi;
        run.max[axis] = p.max[axis];
      }
    }
  }
  return joined;
}

// A performer can be part of a multi-figure mesh. A raised sign, a beak
// or the top of an existing hat is not a second head.
function headPatches(g: Geometry, model: MapAsset, [sx,sy,sz]: Vec3) {
  type Node = { id?: string; name?: string; parent?: string };
  const list = (model.modelJson as { nodes?: Node[] } | null)?.nodes;
  const nodes = new Map(Array.isArray(list) ? list.filter(n=>n?.id).map(n=>[n.id!,n]) : []);
  const head = /(?:^|[-_. ])(?:head|skull)(?=$|[-_. 0-9])|头顶|头部|鸭头/i;
  const accessory = /(?:^|[-_. ])(?:hat|cap|hair|helmet)(?=$|[-_. 0-9])|帽|头盔|头发/i;
  // Voxel output usually names the anatomical group. Its individual mesh
  // IDs (m0, m1, …) carry no semantics. Resolve the local parent chain once.
  const marked = new Set<string>();
  const covered = new Set<string>();
  for (const [id,n] of nodes) {
    const seen = new Set<Node>();
    for (let cur: Node | undefined = n; cur && !seen.has(cur); cur = cur.parent ? nodes.get(cur.parent) : undefined) {
      seen.add(cur);
      // The carrier contract names its actual contact groups head_1 etc.
      // A display label (or an ancestor's description) is not evidence of
      // a second mesh. Closer accessories still win, and place() tests solids.
      if (/^head_\d+$/i.test(cur.id ?? '')) { marked.add(id); break; }
      const name = cur.id + ' ' + (cur.name ?? '');
      if (accessory.test(name)) { covered.add(id); break; }
      if (head.test(name)) marked.add(id);
    }
  }
  return g.parts.filter(p => {
    if (!p.flatBoxTop || p.max[1]*sy < .45 || covered.has(p.nodeId ?? '')) return false;
    const a = width(p)*sx, b = depth(p)*sz;
    if (Math.min(a,b) < .25 || Math.max(a,b) > 2.1 * Math.min(a,b)) return false;
    return marked.size ? marked.has(p.nodeId ?? '') :
      Math.abs(p.max[1] - g.localBounds!.max[1]) * sy < .02 && height(p) * sy >= .24;
  });
}

function* headSites(crowns: Aabb[], w: number, d: number, [sx,,sz]: Vec3, draw: () => number) {
  for (const p of shuffle(crowns, draw)) {
    if (Math.max(w/(width(p)*sx),d/(depth(p)*sz)) > 1.48) continue;
    yield { x: (p.min[0]+p.max[0])/2, y: p.max[1], z: (p.min[2]+p.max[2])/2 };
  }
}

// Preserve one end of ordinary desks for another object or a disguise.
// Start with either side and keep this small group together. Long market
// stalls instead spread their stock across the full frontage.
function worktopSites(u: number, v: number, sign: number, draw: () => number) {
  const near = shuffle([.8,.38,.03],draw);
  return near.flatMap(a => shuffle([-.72,-.08,.4,.78],draw)
    .map(b => u >= v ? [a*sign,b] : [b,a*sign]));
}

// Named parts are in host-local metres. Keep the item upright on a real
// face. A missing or sloping contact is never replaced by the whole AABB.
function* partSites(g: Geometry, model: MapAsset, at: Surface, part: string | undefined,
  [w,h,d]: Vec3, [sx,sy,sz]: Vec3, draw: () => number): Generator<Site> {
  if (!part) return;
  type Node = { id:string; parent?:string };
  const nodes=(model.modelJson as {nodes?:Node[]})?.nodes;
  if (!Array.isArray(nodes)) return;
  // Generated groups can contain a completely different assembly, such
  // as the next actor in a crowd. Only the named solid or its direct
  // meshes define this socket, never a nested group's descendants.
  const node=nodes.find(n=>n.id===part);
  if (!node) return;
  const direct=new Set(nodes.filter(n=>n.parent===part).map(n=>n.id));
  const boxes=g.parts.filter(b=>b.flatBoxTop && b.nodeId && (b.nodeId===part || direct.has(b.nodeId)));
  for (const b of shuffle(boxes,draw).slice(0,32)) {
    const u=(width(b)*sx-w)/2;
    const v=at==='hang' ? (height(b)*sy-h)/2 : (depth(b)*sz-d)/2;
    if (Math.min(u,v)<-.0001) continue;
    const x=(b.min[0]+b.max[0])/2, z=(b.min[2]+b.max[2])/2;
    // A smaller supporting patch is already a precise socket. On a wide
    // part the ends allow a pair to coexist with built-in decoration.
    const side=draw()<.5 ? -1 : 1;
    for (const offset of [0, .74*side, -.74*side]) {
      const px=x+offset*u/sx;
      if (at==='hang') yield {x:px,y:b.min[1]+v/sy,z:b.max[2]+d/(2*sz)};
      else yield {x:px,y:at==='suspend'? b.min[1]-h/sy : b.max[1],z};
    }
  }
}

// A closed cabinet can look like a valid four-sided recess. Check the path
// from the local front to each opening, so neighbouring open bays still work.
function displayDoors(model:MapAsset, g:Geometry) {
  type Node = { id:string; name?:string; parent?:string; mesh?:{material?:{materialId?:string}} };
  const nodes=(model.modelJson as {nodes?:Node[]})?.nodes;
  if (!Array.isArray(nodes)) return [];
  const doors=new Set(nodes.filter(n=>/柜门|玻璃门|移门|door/i.test(n.name??n.id)).map(n=>n.id));
  const panels=new Set(nodes.filter(n=>doors.has(n.id) || doors.has(n.parent??'') ||
    /glass/i.test(n.mesh?.material?.materialId??'')).map(n=>n.id));
  return g.parts.filter(p=>p.nodeId && panels.has(p.nodeId) && depth(p)<Math.min(height(p),width(p))*.35);
}

function* sites(g: Geometry, at: Surface, child: Vec3, world: WorldTransform, draw: () => number, carrier: boolean, start?: Site, stocked = false) {
  const bounds = g.localBounds!;
  const [sx, sy, sz] = world.scale;
  const [w, h, d] = child;
  const lowDeck = at==='top' && carrier;
  if (at === 'under') {
    const lowBay=carrier && height(bounds)*sy<=1.8;
    // Place a side bay under a real overhang, preserving a walkable centre line.
    const halfX = (width(bounds) * sx) / 2,
      halfZ = (depth(bounds) * sz) / 2;
    const usable = halfX - w / 2 - 0.2;
    if (usable < w / 2 + 0.65 || halfZ < d / 2 + 0.45) return;
    for (const sign of shuffle([-1, 1], draw)) {
      for (const z of shuffle([-0.46, -0.19, 0.05, 0.31], draw)) {
        for (const offset of [0.8, 0.5, 0.15]) {
          const x = (sign * (w / 2 + 0.65 + offset * (usable - w / 2 - 0.65))) / sx;
          const v = (z * halfZ) / sz;
          if (!g.parts.some((p) => lowBay
            ? p.flatBoxTop && p.min[1]*sy>=Math.max(.45,h+.05) &&
              covers(p,x-w/(2*sx),v-d/(2*sz)) && covers(p,x+w/(2*sx),v+d/(2*sz))
            : p.min[1] * sy > Math.max(1.8, h + 0.1) && covers(p, x, v))) continue;
          const plinth = g.parts
            .filter(
              (p) =>
                p.flatBoxTop &&
                p.max[1] * sy <= 0.3 &&
                covers(p, x - w / (2 * sx), v - d / (2 * sz)) &&
                covers(p, x + w / (2 * sx), v + d / (2 * sz))
            )
            .reduce((y, p) => Math.max(y, p.max[1]), 0);
          if (!lowBay || plinth===0 || g.parts.some(p=>p.flatBoxTop && (p.min[1]-plinth)*sy>=h+.05 &&
              covers(p,x-w/(2*sx),v-d/(2*sz)) && covers(p,x+w/(2*sx),v+d/(2*sz))))
            yield { x, y: plinth, z: v };
        }
      }
    }
    return;
  }
  // Inspect each real flat patch, not the top of the whole host. Free shelves
  // below a sign, separate seat pads and recess floors remain distinct.
  const surfaces = g.parts.filter((p) => p.flatBoxTop);
  const fits = (p:Aabb) => {
    if (width(p) * sx < w + 0.02 || depth(p) * sz < d + 0.02) return false;
    const y = p.max[1] * sy;
    if (at === 'seat') {
      if (y<.23 || y>1.12) return false;
      if (y<=.72 || y<height(bounds)*sy-.08) return true;
      // A matching lower tread distinguishes a stepped bench from a backrest.
      return carrier && width(p)*sx>=1.6 && depth(p)*sz>=.44 && surfaces.some(q=>{
        const rise=y-q.max[1]*sy;
        return rise>=.22 && rise<=.6 && Math.abs(width(p)-width(q))*sx<.35 &&
          Math.abs(depth(p)-depth(q))*sz<.25 && Math.abs(p.min[0]-q.min[0])*sx<.35 &&
          Math.abs(p.max[2]-q.min[2])*sz<.55;
      });
    }
    if (at === 'inside') return y > 0.015 && y < height(bounds) * sy - 0.05;
    const minTop = lowDeck ? (height(bounds)*sy<=.2 ? .025 : .2) : .28;
    return y >= minTop && (y <= 2 || (y >= height(bounds) * sy - 0.05 && height(bounds) * sy < 2.6));
  };
  const options = [...surfaces, ...joinedBoards(surfaces, world.scale, child)].filter(fits);
  if (!options.length && lowDeck && at==='top')
    options.push(...joinedBoards(surfaces, world.scale, child, true).filter(fits));
  const score = (p: Aabb) => {
    const y = p.max[1] * sy,
      area = width(p) * sx * depth(p) * sz;
    if (at === 'seat') return Math.min(0.9, area) - 2 * Math.abs(y - 0.5);
    if (at === 'top') return Math.min(3, area) + Math.min(y, 1.12) * 0.7 - Math.max(0, y - 1.4);
    return Math.min(3, area);
  };
  const candidates = shuffle(options, draw).sort((a, b) => score(b) - score(a));
  for (const p of candidates.slice(0, 64)) {
    const u = (width(p) - w / sx) / 2,
      v = (depth(p) - d / sz) / 2;
    const x0 = (p.min[0] + p.max[0]) / 2,
      z0 = (p.min[2] + p.max[2]) / 2;
    const length = Math.max(width(p)*sx, depth(p)*sz);
    const group = at === 'top' && length >= 2.4 && length <= 6 && width(p)*sx*depth(p)*sz >= 2.5;
    const side = group && start ? Math.sign(u*sx >= v*sz ? start.x - x0 : start.z - z0) : 0;
    const positions = group
      ? (side ? [side] : shuffle([-1,1],draw)).flatMap(sign => worktopSites(u*sx, v*sz, sign, draw))
      : shuffle(
      [
        [-0.74, 0.52],
        [0.75, 0.46],
        [-0.56, -0.59],
        [0.56, -0.52],
        [-0.22, 0.25],
        [0.23, -0.3],
        [0, 0.05],
        [0.07, 0.78]
      ],
      draw
    );
    if ((stocked && (at === 'top' || at === 'inside')) || (lowDeck && !start && at==='top')) {
      // Full-width boards may already carry objects precisely at the usual
      // samples. Try gaps just beside those objects before giving up.
      const front = Math.max(0, v-.035/sz);
      for (const part of g.parts) {
        if (part.max[1] <= p.max[1]+.003 || part.min[1] >= p.max[1]+h/sy) continue;
        for (const edge of [part.min[0]-(w/2+.035)/sx, part.max[0]+(w/2+.035)/sx]) {
          if (Math.abs(edge-x0) < u) positions.push([(edge-x0)/u, v>0 ? front/v : 0]);
        }
      }
    }
    for (const [i, j] of positions) {
      const site = { x: x0 + i * u, y: p.max[1], z: z0 + j * v };
      if (at === 'inside') {
        if (!recessed(g, site, false, p)) {
          // A rack can be open on all four sides. Require a marked carrier,
          // a real shelf above the whole item, and a clear access face.
          const left=site.x-w/(2*sx), right=site.x+w/(2*sx);
          if (!carrier || !surfaces.some(q=>(q.min[1]-site.y)*sy>=h+.025 &&
              width(q)>=.7*width(p) && depth(q)>=.7*depth(p) &&
              covers(q,left,site.z-d/(2*sz)) && covers(q,right,site.z+d/(2*sz)))) continue;
          if (g.parts.some(q=>q.max[0]>left && q.min[0]<right && q.max[1]>site.y+.04/sy &&
              q.min[1]<site.y+h/sy && q.max[2]>site.z && q.min[2]<p.max[2]+.04/sz)) continue;
        }
        // Keep the entrance axis usable on full-size, walk-in shells.
        if (width(p) * sx >= 4 && depth(p) * sz >= 2.4 && Math.abs(site.x - x0) * sx < w / 2 + 0.65) continue;
      }
      // A bowl has a horizontal bottom too. It is only a candidate for
      // deliberate recess placement, not a spare stretch of countertop.
      if (at === 'top' && recessed(g, site, true)) continue;
      yield site;
    }
  }
}

// Share the exact same geometric test between generation and the editor.
// Hold old positions until a replacement is proven safe, so a failed shuffle
// never deletes a prop or displaces a later item into an occupied position.
function solver(map: EditableMap, seed: number) {
  const draw = drawSequence(seed);
  const assets = new Map((map.assets ?? []).map((a) => [a.id, a]));
  const objects = new Map(map.objects.map((o) => [o.id, o]));
  const worlds = getObjectWorldTransforms(map);
  const blockers = new Map(getMapObjectVisualAabbs(map).map((b) => [b.objectId, b]));
  const entries=mapApproaches(map,worlds);
  const fitsBelow = shelterClearance(map, blockers, assets, worlds);
  const frame = getMapBounds(map);
  const lanes = map.guides
    .filter((g) => g.tags?.includes('route'))
    .map((g) => ({ line: mapGuidePolyline(g), half: g.width / 2 }));
  const cache = new Map<string, Geometry>();
  const contents = new Map<string, Site[]>();
  const geometry = (asset: MapAsset) => {
    let result = cache.get(asset.id);
    if (!result) {
      result = inspectModelSpace(asset.modelJson);
      cache.set(asset.id, result);
    }
    return result;
  };
  const mix = detailDistribution(map, worlds, assets, geometry);
  const reserves = new Map<string, Aabb | undefined>();
  const litGoods = new Set(map.objects.filter(o=>o.visible && o.assetId && assets.get(o.assetId)?.light).map(o=>o.assetId));
  function place(host: MapObject, item: MapAsset, info: Omit<DetailPlacement, 'stamp'>, old?: MapObject) {
    const model = host.assetId && assets.get(host.assetId),
      world = worlds.get(host.id);
    if (
      !model ||
      !world ||
      host.parentId ||
      // Outdoor structures may be fixed. Attaching an independent object
      // never changes the transform or lock of the structure.
      !host.visible ||
      host.foundation ||
      host.roomOpeningId ||
      host.behavior ||
      Math.abs(world.rotation[0]) + Math.abs(world.rotation[2]) > 1e-5 ||
      world.scale.some((n) => n <= 0)
    )
      return;
    const g = geometry(model),
      b = geometry(item).localBounds;
    const wallItem = item.tags?.includes('wall-mounted') || item.libraryMetadata?.tags?.includes('wall-mounted');
    if (
      !g.localBounds ||
      !b ||
      !g.parts.length ||
      item.libraryMetadata?.landmark ||
      [...(item.tags ?? []), ...(item.libraryMetadata?.tags ?? [])].some((t) =>
        ['role-structure', 'role-anchor', 'role-terrain'].includes(t)
      )
    )
      return;
    const doors=info.at==='inside' ? displayDoors(model,g) : [];
    const tabletop = (info.at==='top' || info.at==='inside') &&
      (item.tags?.includes('place-surface') || item.libraryMetadata?.tags?.includes('place-surface'));
    if (item.light) {
      // Keep the source attached to a portable device. A repeated display
      // must not turn one light into a bank of room fixtures.
      const light = item.light;
      if (!tabletop || light.kind!=='point' || light.intensity>3 || light.range>5 ||
          (!old && litGoods.has(item.id))) return;
    }
    const [sx, sy, sz] = world.scale,
      [ox, oy, oz] = world.position;
    const cos = Math.cos(world.rotation[1]),
      sin = Math.sin(world.rotation[1]);
    const stocked = !!(model.tags?.includes('stocked') || model.libraryMetadata?.tags?.includes('stocked'));
    if (stocked && !reserves.has(host.id) && (info.at === 'inside' || info.at === 'top')) {
      reserves.set(host.id,displayReserve(g,world.scale,info.at));
    }
    const reserved = reserves.get(host.id);
    const natural = item.libraryMetadata?.recommendedScale ?? 1;
    // A small clock or first-aid case may project a little. A wall cabinet
    // needs its own placement. Check authored dimensions before decor scaling.
    if (wallItem && (info.at!=='hang' || !info.part || depth(b)*natural>.5 || depth(b)>width(b)/2)) return;
    const previous = old && worlds.get(old.id);
    if (old && !previous) return;
    // The bundled counter tray was authored for standalone display. Size
    // handheld props for the supporting surface before testing clearance.
    const handheld=item.id.endsWith('-stock-v1') && item.tags?.includes('use-counter') &&
      (info.at==='top'||info.at==='seat'||info.at==='inside');
    const scale = previous?.scale[0] ?? (handheld ?
      Math.min(natural,.46/height(b),.62/Math.max(width(b),depth(b))) : natural);
    const named = info.at==='mount' || info.at==='hang' || info.at==='suspend';
    if (named && (!info.part || model.tags?.includes('wall-mounted') || model.libraryMetadata?.tags?.includes('wall-mounted'))) return;
    const crowns = info.at === 'head' ? headPatches(g, model, world.scale) : undefined;
    let sizes = !old && info.decor ? [scale, scale * 0.8, scale * 0.62] : [scale];
    if (crowns && !old && crowns.length) {
      // Small stock accessories are sized for a particular figure, often
      // much smaller than the host. Scale the accessory uniformly, only on
      // a real crown. A brim may extend a little beyond the supporting face.
      const span = Math.max(width(b),depth(b));
      const fit = Math.max(...crowns.map(p => Math.min(
        1.4 * width(p) * sx / width(b), 1.4 * depth(p) * sz / depth(b),
        Math.min(1.18,Math.max(.8,1.08*Math.max(width(p)*sx,depth(p)*sz))) / span,
        .78 / height(b), 4 * scale
      )));
      if (fit > scale && Number.isFinite(fit)) sizes.unshift(fit);
      // A modest brim overhang is fine. Try the author's size first and
      // only fit the accessory, never the actor or a hand-placed object.
      else if (fit >= .7*scale && fit < scale) sizes.push(fit);
    }
    const carrier = !!(model.tags?.includes('carry-'+info.at) || model.libraryMetadata?.tags?.includes('carry-'+info.at));
    const mat = carrier && info.at==='top' && height(g.localBounds)*sy<=.2;
    // Try the original heading first. A quarter turn can fit a long item on
    // a narrow shelf, but not under a nonuniformly scaled parent.
    const canTurn =
      (info.at === 'top' || info.at === 'inside') &&
      item.libraryMetadata?.rotation !== 'fixed' &&
      Math.abs(width(b) - depth(b)) > 0.01 &&
      Math.abs(sx - sz) < 1e-4;
    const placed = contents.get(host.id) ?? [];
    if (info.at === 'head' && (placed.length ||
        !(model.tags?.includes('carry-head') || model.libraryMetadata?.tags?.includes('carry-head')))) return;
    for (const size of sizes)
      for (const turn of canTurn ? [false, true] : [false]) {
        const w = (turn ? depth(b) : width(b)) * size,
          d = (turn ? width(b) : depth(b)) * size,
          h = height(b) * size;
        // A long horizontal instrument and a flat plate can be valid goods.
        // Keep the area, height and full support tests for both.
        const maxSpan = info.at === 'under' || tabletop ? 1.95 : 1.5;
        const thin = tabletop && Math.min(w,d)>=.1;
        if (Math.max(w,d)>maxSpan || h>(info.at==='under' ? 1.95 : 1.5) || w*d>2.2 ||
            Math.min(w,d)<.02 || h<(thin ? .015 : .02)) continue;
        const dx = (Math.abs(cos) * w + Math.abs(sin) * d) / 2,
          dz = (Math.abs(cos) * d + Math.abs(sin) * w) / 2;
        const candidates = named ? partSites(g,model,info.at,info.part,[w,h,d],world.scale,draw)
          : crowns ? headSites(crowns, w, d, world.scale, draw)
          : sites(g, info.at, [w, h, d], world, draw, carrier, placed[0], stocked);
        const spread =
          placed.length &&
          (info.at === 'inside' || info.at==='seat' ||
            (info.at === 'top' && Math.max(width(g.localBounds) * sx, depth(g.localBounds) * sz) > 6));
        const distance = (s: Site) => {
          const newRow = (info.at === 'inside'||info.at==='seat') && placed.every((p) => Math.abs(p.y - s.y) * sy >= 0.35);
          return (newRow ? 10 : 0) + Math.min(...placed.map((p) => Math.hypot((p.x - s.x) * sx, (p.z - s.z) * sz)));
        };
        const allowed = spread ? [...candidates].sort((a, b) => distance(b) - distance(a)) : candidates;
        for (const s of allowed) {
          if (doors.some(p=>p.max[2]>s.z && p.max[1]>s.y+.04/sy && p.min[1]<s.y+h/sy &&
            p.max[0]>s.x-dx/sx && p.min[0]<s.x+dx/sx)) continue;
          let x = ox + s.x * sx * cos + s.z * sz * sin,
            z = oz + s.z * sz * cos - s.x * sx * sin,
            y = oy + s.y * sy;
          if (
            old &&
            previous &&
            Math.hypot(x - previous.position[0], y - previous.position[1], z - previous.position[2]) < 0.12
          )
            continue;
          if (!mix.allows(host.id, item.id, x, y, z, old?.id)) continue;
          const ground = map.room?.position[1] ?? sampleTerrainHeight(map, x, z);
          if (info.at==='suspend' && y-ground<1.95) continue;
          if (entries.some(a=>y<a.y+1.95 && y+h>a.y && Math.abs(x-a.x)<dx+a.dx && Math.abs(z-a.z)<dz+a.dz)) continue;
          if (mat && isNearWater(map,x,z,Math.hypot(dx,dz))) continue;
          if (mat || info.at === 'under' || (named && y-ground<1.95)) {
            const radius = Math.hypot(dx, dz);
            if (
              map.spawnPoints.some((p) => Math.abs(p[1] - y) < 1.8 && Math.hypot(x - p[0], z - p[2]) < radius + 1.1) ||
              lanes.some(({ line, half }) =>
                line.some((q, j) => j > 0 && squaredDistanceToSegment([x, z], line[j - 1], q) < (half + radius) ** 2)
              )
            )
              continue;
          }
          if (info.at === 'under' && s.y === 0) {
            if (Math.abs(ground - oy) > 0.16 || isNearWater(map, x, z, Math.hypot(dx, dz))) continue;
            y = ground;
          }
          if (
            y < ground - 0.025 ||
            y + h > frame.maxY ||
            x - dx < frame.minX ||
            x + dx > frame.maxX ||
            z - dz < frame.minZ ||
            z + dz > frame.maxZ
          )
            continue;
          if (map.room && y + h > map.room.position[1] + map.room.size[1] - map.room.wallThickness) continue;
          if (
            [-dx, dx].some((u) =>
              [-dz, dz].some((v) =>
                map.room
                  ? !roomContainsPoint(map.room, x + u, z + v, 0.03)
                  : sampleTerrainHeight(map, x + u, z + v) > y + 0.025 ||
                    (info.at === 'under' && !s.y && sampleTerrainHeight(map, x + u, z + v) < y - 0.05)
              )
            )
          )
            continue;
          const local: Aabb = {
            min: [s.x - w / 2 / sx, (y - oy + 0.003) / sy, s.z - d / 2 / sz],
            max: [s.x + w / 2 / sx, (y - oy + h + (info.at==='suspend' ? -.003 : .01)) / sy, s.z + d / 2 / sz]
          };
          if (reserved && intersects(local,reserved,.003)) continue;
          if (g.parts.some((p) => intersects(local, p))) continue;
          const inset = !named && info.decor && s.y > 0 ? Math.min(0.035, h * 0.08) : 0;
          const box: MapObjectAabb = {
            objectId: '',
            min: [x - dx, y - inset, z - dz],
            max: [x + dx, y + h - inset, z + dz]
          };
          let taken = false;
          for (const p of blockers.values()) {
            // Low decorations beneath a canopy may fill a pocket, but must not
            // close the aisle between two already placed service units.
            if (info.at==='under' && !s.y && p.objectId!==host.id && p.objectId!==old?.id &&
                p.min[1]<ground+.4 && p.max[1]>ground+.4 && !objects.get(p.objectId)?.parentId &&
                (p.max[0]-p.min[0])*(p.max[2]-p.min[2])>=1 &&
                Math.hypot(Math.max(0,box.min[0]-p.max[0],p.min[0]-box.max[0]),
                  Math.max(0,box.min[2]-p.max[2],p.min[2]-box.max[2]))<1.2 &&
                !fitsBelow(p.objectId,box,1.2,blockers.get(host.id))) {
              taken=true;
              break;
            }
            if (p.objectId !== host.id && p.objectId !== old?.id && intersects(box, p, 0.03)) {
              if (fitsBelow(p.objectId, box, .03, blockers.get(host.id))) continue;
              taken = true;
              break;
            }
          }
          if (taken) continue;
          const child = old ? { ...old } : createMapObject(item.name, item.id);
          child.parentId = host.id;
          child.designGroupId = host.designGroupId;
          child.heightMode = 'fixed';
          child.transform = {
            position: [s.x, (y - inset - oy) / sy, s.z],
            rotation: [0, turn ? Math.PI / 2 : 0, 0],
            scale: [size / sx, size / sy, size / sz],
            size: [1, 1, 1]
          };
          child.dressing = { ...info, stamp: detailStamp(child) };
          if (item.light) litGoods.add(item.id);
          mix.remember(child, [x, y, z]);
          placed.push(s);
          contents.set(host.id, placed);
          blockers.set(child.id, { ...box, objectId: child.id });
          return child;
        }
      }
  }
  const surfaceArea = (host: MapObject, at: Surface) => {
    const model = host.assetId && assets.get(host.assetId),
      world = worlds.get(host.id);
    if (!model || !world) return 0;
    const g = geometry(model),
      b = g.localBounds;
    if (!b) return 0;
    const [sx, sy, sz] = world.scale;
    if (at !== 'top') return width(b) * sx * depth(b) * sz;
    // A pedestal or a sign can be wider than the shelf it carries.
    const tops = g.parts.filter((p) => p.flatBoxTop && p.max[1] * sy >= 0.28 && p.max[1] * sy < 2.6);
    return [...tops, ...joinedBoards(tops, world.scale, [0.16, 0.16, 0.16])].reduce(
      (area, p) => Math.max(area, width(p) * sx * depth(p) * sz),
      0
    );
  };
  // A multi-tier case has more space than a bin of the same footprint. Look for
  // separate recessed supports with clearance, ignoring shelf lips and the cap.
  // This only sets a budget. Each real item must still pass place() above.
  function shelfCapacity(host: MapObject) {
    const model = host.assetId && assets.get(host.assetId),
      world = worlds.get(host.id);
    if (!model || !world || world.scale.some((n) => n <= 0)) return 0;
    const g = geometry(model);
    if (!g.localBounds) return 0;
    const [sx, sy, sz] = world.scale;
    const heights: number[] = [];
    for (const p of g.parts) {
      const y = p.max[1];
      if (
        !p.flatBoxTop || width(p) * sx < 1.2 || depth(p) * sz < 0.45 ||
        y * sy < 0.02 || (g.localBounds.max[1] - y) * sy < 0.35 ||
        heights.some((h) => Math.abs(h - y) * sy < 0.35)
      ) continue;
      const z = (p.min[2] + p.max[2]) / 2;
      for (const t of [0.5, 0.25, 0.75]) {
        const x = p.min[0] + width(p) * t;
        if (!recessed(g, { x, y, z }, false, p)) continue;
        const sample: Aabb = {
          min: [x - 0.15 / sx, y + 0.003 / sy, z - 0.15 / sz],
          max: [x + 0.15 / sx, y + 0.35 / sy, z + 0.15 / sz]
        };
        if (g.parts.some((b) => intersects(sample, b))) continue;
        heights.push(y);
        break;
      }
      if (heights.length === 3) break;
    }
    if (heights.length < 2) return 0;
    return Math.min(5, heights.length * (width(g.localBounds) * sx >= 2.3 ? 2 : 1));
  }
  return { draw, assets, objects, place, surfaceArea, shelfCapacity, mix, geometry };
}

export function fillSurfaces(map: EditableMap, plans: DressingPlan[], seed: number, limit: number) {
  const result: MapObject[] = [];
  const { draw, assets, objects, place, surfaceArea, shelfCapacity, mix, geometry } = solver(map, seed);
  // Give every selected area a first pass before adding depth to a large
  // surface. In particular, a bank of counters must not spend the whole
  // detail allowance before the other zones get a turn.
  // A repeated declaration offers more choices, not another fill pass.
  const unique = new Map<string, DressingPlan>();
  for (const plan of plans) {
    const key = JSON.stringify([plan.at, plan.part, !!plan.decor, !!plan.recess, [...new Set(plan.hosts)].sort()]);
    const prev = unique.get(key);
    unique.set(key, prev ? { ...prev, items: [...prev.items, ...plan.items] } : plan);
  }
  const groups = [...unique.values()].map((plan) => {
    const hosts = [...new Set(plan.hosts)].slice(0, 64);
    const items = shuffle([...new Set(plan.items)].slice(0, 8), draw);
    const order = shuffle(hosts, draw);
    const areas = new Map(
      hosts.map((id) => {
        const host = objects.get(id);
        return [id, host ? surfaceArea(host, plan.at) : 0] as const;
      })
    );
    const shelves = new Map<string, number>();
    if (plan.at === 'inside') {
      for (const id of hosts) {
        const host = objects.get(id);
        const capacity = host ? shelfCapacity(host) : 0;
        if (capacity) shelves.set(id, capacity);
      }
    }
    const spacious =
      plan.at === 'under' || shelves.size > hosts.length / 2 ||
      (plan.at === 'top' && hosts.filter((id) => areas.get(id)! >= 1.55).length > hosts.length / 2) ||
      (plan.at === 'seat' && hosts.filter(id=>areas.get(id)!>=2.4).length>hosts.length/2);
    const single = items.every(id => mix.same(id, items[0]));
    const ratio = (single ? .28 : plan.at === 'head' ? .36 : spacious ? .65 : .46) + .16 * draw();
    const active =
      hosts.length <= 1 ? hosts.length : Math.min(hosts.length - 1, Math.max(1, Math.round(hosts.length * ratio)));
    const info = { at: plan.at, ...(plan.part?{part:plan.part}:{}), hosts, ...(plan.decor ? { decor: true as const } : {}) };
    return { order, items, info, active, areas, shelves, alternatives:plan.alternatives, accessory:plan.accessory, finished: 0, recess: plan.recess && plan.at === 'top' };
  });
  // A shared assortment can go on many counters. Give an equally ranked
  // piece with just one permitted host first refusal on that host.
  const soleHost = new Map<string, string | null>();
  const districts = new Map<string,Set<string>>();
  const uses = new Map<string,number>();
  for (const { items, order } of groups) {
    if (!order.length) continue;
    const zones = order.map(id=>objects.get(id)?.designGroupId).filter((z):z is string=>!!z);
    for (const id of items) {
      const scope=districts.get(id) ?? new Set<string>();
      for (const zone of zones) scope.add(zone);
      districts.set(id,scope);
      const previous = soleHost.get(id);
      soleHost.set(id, order.length===1 && (previous===undefined || previous===order[0]) ? order[0] : null);
    }
  }
  for (const o of map.objects) {
    if(!o.visible || !o.assetId || o.foundation || !districts.has(o.assetId)) continue;
    uses.set(o.assetId,(uses.get(o.assetId)??0)+1);
  }
  type Display = { host: MapObject; group: (typeof groups)[number]; placed: Set<string>; max: number; count: number };
  const displays: Display[] = [];
  const add = (display: Display, surface = display.group.info) => {
    const { host, group, placed } = display;
    const priority = (id:string) => Number(!display.count && (surface.at==='top' || surface.at==='inside') &&
      soleHost.get(id) === host.id);
    // Prefer a distinctive silhouette from this activity's own offer before
    // using items shared by many districts. Never borrow from another host.
    const offered = shuffle(group.items, draw)
      .map(id => {
        const span=districts.get(id)?.size ?? 0;
        const count=uses.get(id) ?? 0;
        const asset=assets.get(id);
        const direct=asset?.tags?.includes('place-ground') && ['top','seat','inside'].includes(surface.at);
        // Keep a substantial first object on broad counters. A loose item
        // can accompany the filled tray, but shouldn't usually replace it.
        const area=group.areas.get(host.id)??0;
        const bounds=asset && !display.count && surface.at==='top' && area>=2 && group.alternatives ?
          geometry(asset).localBounds : undefined;
        const tiny=bounds && width(bounds)*depth(bounds)*(asset?.libraryMetadata?.recommendedScale??1)**2<Math.min(.19,area*.045);
        const cost=mix.cost(host.id,id) + (direct ? .65 : 0) + (group.alternatives?.includes(id) ? .85 : 0) + (tiny?1.8:0);
        const shared=span>1 && host.designGroupId && group.items.length>1;
        // Keep the first piece and any deliberate single-item display.
        // Optional copies of an already ubiquitous detail can stay empty.
        if (shared && display.count && span>=3 && count>=Math.max(4,Math.ceil(Math.sqrt(limit/3)))) return {id,cost:Infinity};
        return {id,cost:cost+(shared ? .15*(span-1) : 0)+count*.45};
      }).filter(o=>Number.isFinite(o.cost))
      .sort((a,b) => a.cost - b.cost || priority(b.id) - priority(a.id));
    for (const {id:itemId} of offered) {
      if (placed.has(itemId)) continue;
      const item = assets.get(itemId);
      if (!item || itemId === host.assetId || item.libraryMetadata?.enabled === false) continue;
      const child = place(host, item, surface);
      if (!child) continue;
      display.count++;
      uses.set(itemId,(uses.get(itemId)??0)+1);
      placed.add(itemId);
      result.push(child);
      return true;
    }
    return false;
  };
  for (let i = 0; i < 64 && result.length < limit; i++) {
    let pending = false;
    for (const group of groups) {
      if (group.finished >= group.active || i >= group.order.length || result.length >= limit) continue;
      pending = true;
      const host = objects.get(group.order[i]);
      if (!host) continue;
      const display = { host, group, placed: new Set<string>(), max: 1, count: 0 };
      if (!add(display)) {
        // Use the same items on the same host. Save only the actual surface
        // so that redraws cannot move a recessed item onto a rim.
        if (group.recess && add(display, { ...group.info, at: 'inside' })) group.finished++;
        continue;
      }
      group.finished++;
      const area = group.areas.get(host.id) ?? 0;
      const at = group.info.at;
      if (at === 'under') {
        display.max = area >= 36 ? 4 : area >= 14 ? 3 : area >= 6 ? 2 : 1;
      } else if (at === 'inside') {
        const slots = group.shelves.get(host.id);
        display.max = slots ? Math.min(slots, group.items.length) : area >= 6 ? 2 : 1;
      } else if (at === 'top') {
        if (area >= 12) display.max = Math.min(6, 3 + Math.floor(area / 5));
        else if (area >= 6) display.max = 3 + Math.floor(draw() * 3);
        else if (area >= 3) display.max = group.order.length === 1 || draw() < .8 ? 3 : 2;
        else if (area >= 1.55) display.max = 1 + Number(draw() < .75);
      } else if (at === 'seat' && area >= 1.5) display.max = area>=4 ? 2+Number(draw()<.55) : 1+Number(draw()<(area>=2.4?.65:.22));
      if (group.accessory) display.max = Math.min(2, display.max);
      // More choice should not turn an originally sparse display into a full shelf.
      if(group.alternatives)display.max=Math.min(display.max,group.items.filter(id=>!group.alternatives!.includes(id)).length);
      displays.push(display);
    }
    if (!pending) break;
  }
  for (let i = 1; i < 6 && result.length < limit; i++) {
    for (const display of displays) {
      if (result.length >= limit) break;
      if (display.max <= i || display.count !== i) continue;
      if (display.placed.size === display.group.items.length) continue;
      add(display);
    }
  }
  return result;
}

export function shuffleDressing(map: EditableMap, seed: number) {
  const { draw, assets, objects, place, mix } = solver(map, seed);
  const parents = new Set(map.objects.map((o) => o.parentId));
  const updates = new Map<string, MapObject>();
  const counts = new Map<string, number>();
  for (const o of map.objects) if (o.dressing && o.parentId) counts.set(o.parentId, (counts.get(o.parentId) ?? 0) + 1);
  const groups = new Map<string, { hosts: string[]; used: Set<string> }>();
  const key = (d: DetailPlacement) => JSON.stringify([d.at,d.part,...d.hosts]);
  for (const o of map.objects)
    if (o.dressing && o.parentId) {
      const k = key(o.dressing);
      const g = groups.get(k) ?? { hosts: o.dressing.hosts, used: new Set<string>() };
      g.used.add(o.parentId);
      groups.set(k, g);
    }
  // Keep an empty subset on a redraw. If the sampled carriers cannot fit
  // an item, preserve the existing placement instead of scattering it.
  for (const g of groups.values()) g.hosts = shuffle(g.hosts, draw).slice(0, g.used.size);
  for (const o of shuffle(map.objects.filter(isAutomaticDetail), draw)) {
    const prev = objects.get(o.parentId!),
      item = assets.get(o.assetId!);
    if (!prev || !prev.visible || !item || parents.has(o.id)) continue;
    if (item.tags?.includes('wall-mounted') || item.libraryMetadata?.tags?.includes('wall-mounted')) continue;
    const info = o.dressing!;
    const order = shuffle(groups.get(key(info))?.hosts ?? info.hosts, draw)
      .map(id => ({id, cost:mix.cost(id,item.id,o.id) + (counts.get(id) ?? 0)}))
      .sort((a,b) => a.cost - b.cost);
    // Equal exteriors may have different shelf contents. A sampled group can
    // contain no compatible interior. Try a new spot on the original shelf
    // last, still checking its reserved gap, neighbours and other children.
    if (prev.assetId && assets.get(prev.assetId)?.tags?.includes('stocked') &&
        info.hosts.includes(prev.id) && !order.some(entry => entry.id === prev.id))
      order.push({id:prev.id, cost:Infinity});
    const leave = mix.canLeave(o);
    for (const {id} of order) {
      if (id !== prev.id && (!leave || (!counts.get(id) && (counts.get(prev.id) ?? 0) > 1 &&
          info.hosts.filter(h => !counts.get(h)).length <= 1))) continue;
      const host = objects.get(id);
      if (!host || host.assetId !== prev.assetId || host.designGroupId !== prev.designGroupId) continue;
      if (info.at === 'head' && prev.id !== id && counts.get(id)) continue;
      const next = place(host, item, info, o);
      if (!next) continue;
      counts.set(prev.id, (counts.get(prev.id) ?? 1) - 1);
      counts.set(host.id, (counts.get(host.id) ?? 0) + 1);
      updates.set(o.id, next);
      break;
    }
  }
  return map.objects.map((o) => updates.get(o.id) ?? o);
}
