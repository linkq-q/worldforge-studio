import { manduckWaterTest, mediumRange, type ManduckZone } from '../shared/manduckPlan';
import { footprintClass } from '../shared/assetPlacementSize';
import { pointInPolygon } from '../shared/mapLayout';
import type { EditableMap } from '../shared/map';
import type { FloorBox, Furnishing, FurnishInput } from './manduckFurnish';

export function fieldRow(label: string) {
  return /(?:农田|田垄|蔬菜地|茶垄|梯田|果园|果林|果树|菜田|种植|农作|粮田|温室|葡萄|花圃|苗圃|茶园|茶畦|果蔬|麦垄|菜畦|瓜藤|玉米|orchard|vineyard|plantation|crop rows)/i.test(
    label
  );
}

export function rowCrop(label: string) {
  return (
    !/(?:车|筐|摊|笼|货|种子袋|采摘篮|推车|标牌|花盆)/.test(label) &&
    /(?:畦|植株|垄|作物|藤架|葡萄|瓜架|棚架|篱架|玉米|稻田|麦田|果树|棉花田|蔬菜行|茶树|稻秧|果株|crop|planter bed|trellis|vine|corn stalk|fruit tree|tea bush)/i.test(
      label
    )
  );
}

export function vehicle(label: string) {
  return (
    /(?:摩托|拖拉机|机动车|雪地车|叉车|轿车|卡车|皮卡车|汽车|三轮车|面包车|厢车|motorcycle|tractor|motorbike|truck|\bvan\b|automobile)/i.test(
      label
    ) && !/模型|售票|维修[台站]|玩具|停车棚/.test(label)
  );
}

function planBounds(zone: ManduckZone, b: FloorBox) {
  return (
    Math.max(0, Math.min(zone.x + zone.width / 2, b.x + b.dx) - Math.max(zone.x - zone.width / 2, b.x - b.dx)) *
    Math.max(0, Math.min(zone.z + zone.depth / 2, b.z + b.dz) - Math.max(zone.z - zone.depth / 2, b.z - b.dz))
  );
}

// Reserve a proportionate share for the remaining sections of one audience.
// Only unambiguous, unpaired units with an explicit common focus qualify.
// Different banks, independent sets and missing models keep their own rules.
export function sectionDemand(
  batch: FurnishInput[],
  footprint: (id: string) => number | undefined,
  remaining: WeakMap<FurnishInput, number>
) {
  const sections = new Map<string, { group: FurnishInput; area: number }[]>();
  for (const g of batch) {
    if (!g || !(g.pattern === 'aisle' && g.series || g.pattern === 'island' && g.around) ||
        g.around && g.face && g.around !== g.face || g.companions?.length || g.sets?.length || g.backs?.length ||
        !Array.isArray(g.items) || g.items.length !== 1 || typeof g.items[0] !== 'string' ||
        !Number.isSafeInteger(g.count) || !g.count || g.count < 1) continue;
    const focus = g.around ?? g.face;
    if (!focus || typeof focus !== 'string') continue;
    const size = footprint(g.items[0]);
    if (!size || size >= 25) continue;
    const key = JSON.stringify([g.zone, focus]);
    const list = sections.get(key) ?? [];
    list.push({ group: g, area: g.count * Math.max(1.6, size) });
    sections.set(key, list);
  }
  for (const list of sections.values()) {
    if (list.length < 2 || !list.some(s => s.group.series)) continue;
    let later = 0;
    for (const { group, area } of list.reverse()) {
      remaining.set(group, later);
      later += area;
    }
  }
}

/** Place whole stations against the area left by all earlier calls on this floor. */
export function stationBudget(
  map: EditableMap,
  zone: ManduckZone,
  candidates: Furnishing[],
  physical: FloorBox[],
  requested: number,
  existing: number,
  previous: number,
  protectedSurface?: (x: number, z: number, dx: number, dz: number) => boolean,
  pattern?: FurnishInput['pattern'],
  laterDemand?: number,
  explicitCount = false,
  upperDecks?: [number,number][][],
  focus?: FloorBox,
  arc = false
) {
  if (!requested) return 0;
  const room = map.sceneMode === 'indoor',
    row = candidates.find(s => !s.companion && !s.backing && !s.portalOnly &&
      (s.series || laterDemand !== undefined && s.role === 'host')),
    series = !room && (pattern === 'field' || pattern === 'grove');
  // Exclude water and sports surfaces before estimating the area for sets.
  // The final test still uses each model's full bounds, not this coarse grid.
  const wet = !room && map.waterBodies.length ? manduckWaterTest(map).wet : undefined;
  let usable = zone.width * zone.depth;
  // A stair spans floors. Only the part intersecting the upper floor
  // takes usable space there. Charging its entire footprint as furniture
  // can spend the whole allowance before a single station is considered.
  const decks = room && upperDecks?.length ? upperDecks : undefined;
  if (protectedSurface || wet || decks) {
    const access = decks ? physical.filter(b => b.access) : [];
    const cells = decks ? 24 : 12;
    let dry = 0;
    for (let i = 0; i < cells; i++)
      for (let j = 0; j < cells; j++) {
        const x = zone.x + ((i + 0.5) / cells - 0.5) * zone.width;
        const z = zone.z + ((j + 0.5) / cells - 0.5) * zone.depth;
        if (decks && (!decks.some(outline => pointInPolygon(x,z,outline)) ||
            access.some(b => Math.abs(x-b.x) <= b.dx && Math.abs(z-b.z) <= b.dz))) continue;
        if (!wet?.(x, z) && !protectedSurface?.(x, z, 0.05, 0.05)) dry++;
      }
    usable *= dry / (cells * cells);
  }
  // Calibrated against ground-level furniture in the workshop and farm.
  // Don't charge the whole district for a single roof or tall landmark.
  // An exact series shared by the brief and layout is stronger evidence
  // than the rough percentage written before the real models were measured.
  // Keep the allowance local to that row and its compact perimeter storage.
  const agreed = room && explicitCount && row?.signature && row.series && laterDemand===undefined &&
    zone.cover >= .10 && zone.target[1]>=4 && map.room && Math.abs(zone.y-map.room.position[1])<=.5;
  const measured = agreed && footprintClass(row.dimensions[0],row.dimensions[2]);
  // A bank with room for two pairs can be the main activity even if a
  // few of the district's medium items are allocated to secondary uses.
  const primary = measured==='medium' && !existing && !previous &&
    requested>=4 && requested<=zone.target[1];
  const storage = measured==='small' && pattern==='wall' && existing===zone.target[1] && previous===existing;
  // An explicit group around a physical landmark already has a shared
  // footprint target. Halving the allowance before charging the landmark
  // often leaves zero for the very first companion, even on an open floor.
  const surround = room && focus && !row && explicitCount && pattern === 'island' && !previous &&
    zone.target[1] >= requested && planBounds(zone, focus) > 0;
  // With a shared focal point, several seat designs form one bank.
  // Count their footprints even when none is marked as the signature.
  const bank = room && arc && explicitCount && !row && pattern==='aisle' && candidates.length>0 &&
    candidates.every(s=>s.role==='seat' && !s.fixed && !s.hosts && !s.backing && !s.companion &&
      !s.portalOnly && !s.signature && !s.series && s.dimensions[0]*s.dimensions[2]<25);
  // Once the main bank exists, perimeter cabinets cost their own
  // footprint, not another free-standing bay plus the bank's aisles.
  const fitted = room && explicitCount && pattern==='wall' && !row && previous>0 &&
    !decks && zone.cover>=.15 && candidates.length>0 && candidates.every(c=>
      c.role==='screen' && !c.portalOnly && !c.companion && !c.backing &&
      c.dimensions[1]>=1.4 && c.dimensions[0]*c.dimensions[2]<4);
  const openHall=room && !decks && Math.min(zone.width,zone.depth)>=9 && zone.target[1]>=4;
  const maxCover = surround || bank || fitted ? Math.min(.28,zone.cover) : row ? Math.min(.28, zone.cover + (primary||storage ? .05 : 0)) : room
    ? openHall
      ? Math.min(.215, Math.max(.115, zone.cover * .86))
      : Math.min(.157, Math.max(.115, zone.cover * .52))
    : Math.min(.26, Math.max(.17, zone.cover * (series ? 1.08 : .9)));
  // A building and its fitted foundation share one position on the same floor.
  const usage = new Map<string, number>();
  for (const b of physical) {
    if (decks && b.access) continue;
    if (b.ceiling !== undefined && b.ceiling > zone.y + 1.8) continue;
    const key = b.x + ':' + b.z;
    usage.set(key,Math.max(usage.get(key) ?? 0, Math.min(room ? 30 : protectedSurface ? 15 : 19, planBounds(zone,b))));
  }
  const cost = [...usage.values()].reduce((a,b)=>a+b,0);
  // A second, compact set shares the bank's circulation. Charging each
  // earlier module a full independent bay can exhaust the count even when
  // the plan and the actual floor both have room for the set.
  if (room && !decks && !openHall && explicitCount && previous && !row && !focus && pattern==='island' &&
      existing>=mediumRange(zone.target[1]).mediumMax && candidates.every(c=>!c.backing && !c.portalOnly)) {
    const area=(c:Furnishing)=>c.dimensions[0]*c.dimensions[2];
    const small=candidates.filter(c=>area(c)<4);
    const pairs=small.filter(c=>!c.companion).flatMap(f=>small
      .filter(c=>c.companion && c.hosts?.includes(f.assetId)).map(c=>area(f)+area(c)));
    if (pairs.length) {
      const free=usable*Math.min(.22,zone.cover)-cost;
      return Math.max(0,Math.min(requested,Math.floor(zone.target[0]/2),Math.floor(free/Math.max(3.8,...pairs))));
    }
  }
  const areaLeft = usable * maxCover - cost;
  if (bank || fitted) {
    const area = Math.max(...candidates.map(s=>s.dimensions[0]*s.dimensions[2]));
    return Math.max(0, Math.min(requested, Math.floor(areaLeft/Math.max(1.6,area))));
  }
  if (row) {
    // Shared aisles. Charge the actual repeated module plus its paired seat
    // instead of averaging it with fallback inventory or counting empty bays.
    const seat = candidates.find(c => c.companion && c.role === 'seat' &&
      (!c.hosts || c.hosts.includes(row.assetId)));
    const area = row.dimensions[0]*row.dimensions[2] + (seat ? 2*seat.dimensions[0]*seat.dimensions[2] : 0);
    // Coverage is specified in whole percent. Keep a nearly complete
    // station within that rounding error, never beyond the 28% ceiling.
    const rounding = Math.min(area * .25, usable * Math.min(.005, .28 - maxCover));
    const charge = Math.max(1.6, area);
    // Recalculate from actual free space after each group. Unused allowance
    // passes on to the next one without a second placement or a model call.
    const share = laterDemand ? Math.max(1, Math.round(areaLeft * requested / (requested * charge + laterDemand))) : requested;
    return Math.max(0, Math.min(requested, share, Math.floor((areaLeft + rounding) / charge)));
  }
  const size = candidates
    .filter((s) => !s.companion && !s.backing && !s.portalOnly && (s.role !== 'seat' || series && s.planting) && s.role !== 'detail')
    .map((v) => v.dimensions[0] * v.dimensions[2])
    .sort((a, b) => a - b);
  const median = Math.max(series ? 1.6 : 3.8, Math.min(13, size[Math.floor(size.length * (series ? 0.25 : 0.5))] ?? 6));
  const allowance =
    median + (candidates.some((c) => c.backing) ? 1.8 : 0) + (candidates.some((c) => c.companion) ? 1 : 0);
  const desired = surround ? Math.floor(areaLeft / allowance) : Math.round(areaLeft / allowance);
  // Units in a series share a setback and access, unlike individual work bays.
  if (series) return Math.max(0, Math.min(requested, desired));
  // A shallow bank may use only one bay of floor across four modules.
  // Share its circulation with the next explicit activity. Keep the area,
  // access and medium-object checks, including real clearance at each site.
  const nominal = Math.max(previous, Math.floor(existing * 0.65));
  const used = openHall && previous && explicitCount && zone.cover>=.15 && cost>0 && pattern!=='wall'
    ? Math.min(nominal, Math.ceil(cost / 6)) : nominal;
  const bySpace = Math.round(usable / (openHall ? 34 : room ? 46 : 36)) - used;
  const min =
    previous || usable <= 16 || areaLeft <= 0 ? 0 : room ? Number(!existing) : Math.min(6, Math.ceil(usable / 104));
  if (previous && !room && previous >= Math.ceil(usable / 68)) {
    // A run of narrow fixtures can exhaust the count while the requested
    // medium workstations still have space. Charge only the new function.
    const fresh = explicitCount && candidates.filter(c => !c.companion && !c.backing && !c.portalOnly &&
      (c.role==='host' || c.role==='screen' || c.role==='seat') && c.priorUses===0 &&
      c.dimensions[0]*c.dimensions[2]<25);
    if (!fresh || !fresh.length) return 0;
    const stock=fresh.every(c=>c.dimensions[0]*c.dimensions[2]<4) ? zone.target[0] : zone.target[1]-existing;
    return Math.max(0, Math.min(requested, bySpace, stock, Math.floor(areaLeft/allowance)));
  }
  if (previous && !room) return Math.max(0, Math.min(requested, bySpace, Math.ceil(desired * 0.75)));
  return Math.min(requested, Math.max(min, Math.min(desired, bySpace)));
}

type PlanPoint = [number, number];
export type StreetAxis = { a: PlanPoint; b: PlanPoint; width: number };
export function streetAxes(line: PlanPoint[], width: number) {
  const axes: StreetAxis[] = [];
  for (let j = 1; j < line.length; j++) {
    const a = line[j-1], b = line[j];
    const dx = b[0]-a[0], dz = b[1]-a[1];
    if (Math.hypot(dx,dz)<.001) continue;
    // Preserve even short turns. Only coalesce forward collinear runs.
    const prev = axes[axes.length-1];
    if (prev) {
      const u = a[0]-prev.a[0], v = a[1]-prev.a[1];
      if (u*dx+v*dz>0 && Math.abs(u*dz-v*dx)<1e-6) {
        prev.b = b;
        continue;
      }
    }
    axes.push({a,b,width});
  }
  return axes;
}

/** A named, elongated surface can describe a frontage even without a navigation
 * guide. Use its long axis only when it passes through the actual pavement. */
export function surfaceAxes(points: PlanPoint[]): StreetAxis[] {
  if (points.length<3 || points.length>256) return [];
  let best: StreetAxis | undefined;
  let area=Infinity, fill=0;
  for (const [i,[x,z]] of points.entries()) {
    const [a,b]=points[(i+1)%points.length];
    fill += x*b-a*z;
    const len=Math.hypot(a-x,b-z);
    if (len<.01) continue;
    const u=(a-x)/len, v=(b-z)/len;
    let lo=Infinity,hi=-Infinity,left=Infinity,right=-Infinity;
    for (const [p,q] of points) {
      const s=p*u+q*v, t=q*u-p*v;
      lo=Math.min(lo,s);hi=Math.max(hi,s);
      left=Math.min(left,t);right=Math.max(right,t);
    }
    const long=hi-lo, across=right-left;
    if(long*across>=area)continue;
    area=long*across;
    const center=(lo+hi)/2, offset=(left+right)/2;
    const at=(s:number,t:number):PlanPoint=>[s*u-t*v,s*v+t*u];
    best=long>=across?{a:at(lo,offset),b:at(hi,offset),width:across}
      :{a:at(center,left),b:at(center,right),width:long};
  }
  if(!best || best.width<1) return [];
  const {a,b,width}=best, length=Math.hypot(a[0]-b[0],a[1]-b[1]);
  if(length<width*2.4 || Math.abs(fill)<area*1.2) return [];
  for(let i=1;i<12;i++){
    if(!pointInPolygon(a[0]+(b[0]-a[0])*i/12,a[1]+(b[1]-a[1])*i/12,points))return [];
  }
  return [{a,b,width:Math.abs(fill)/(length*2)}];
}

export interface AlongStreet {
  x: number;
  z: number;
  yaw: number;
  rank: number;
}

/** Trim polylines to one district, ignoring corridors that only graze the outside. */
export function streetFronts(zone: ManduckZone, axes: StreetAxis[], pitch: number, depth: number, compact = false, phase = 0) {
  const rows: AlongStreet[] = [];
  for (const { a, b, width } of axes) {
    const vx = b[0] - a[0],
      vz = b[1] - a[1],
      length = Math.hypot(vx, vz);
    if (length < pitch * 0.68) continue;
    // The working bay projects 0.66 + 0.60 m ahead of a counter. Keep at
    // least one metre to the centreline even with a facing bay on both sides.
    const setback = compact ? Math.max(0.22, 1.26 + 1 - width / 2) : 0.75;
    if (compact && setback >= 0.75) continue;
    const ex = vx / length,
      ez = vz / length;
    // A shared street runs on the seam between districts. Clip each
    // bank at its own setback, not at the centre of the carriageway.
    const retreat = Math.max(.75, width / 2) + depth / 2 + setback + Math.abs(ex * ez) * pitch;
    for (const sign of [1,-1]) {
      const nx=ez*sign, nz=-ex*sign;
      let lo = 0, hi = length;
      for (const [x, c, r, t] of [
        [a[0]+nx*retreat, zone.x, zone.width / 2, ex],
        [a[1]+nz*retreat, zone.z, zone.depth / 2, ez]
      ]) {
        if (Math.abs(t) < 1e-8) {
          if (Math.abs(x - c) > r) hi = -1;
          continue;
        }
        const u = (c - r - x) / t,
          v = (c + r - x) / t;
        lo = Math.max(lo, Math.min(u, v));
        hi = Math.min(hi, Math.max(u, v));
      }
      if (hi - lo < pitch * 0.6) continue;
      const n = Math.min(30, Math.max(1, Math.floor((hi - lo + 0.6) / pitch)));
      const base = (lo + hi) / 2;
      const yaw = Math.atan2(-nx, -nz);
      for (let j = 0; j < n; j++) {
        const k = j - (n - 1) / 2 + phase*sign;
        // The row, including its bend, shares a single setback. A blocked
        // bay leaves a gap rather than starting a parallel row by itself.
        const x = a[0] + ex * (base + k * pitch) + nx * retreat,
          z = a[1] + ez * (base + k * pitch) + nz * retreat;
        if (Math.abs(x - zone.x) > zone.width / 2 - .4 || Math.abs(z - zone.z) > zone.depth / 2 - .4) continue;
        rows.push({ x,z,yaw,rank: Math.abs(k)*.13 + Math.hypot(x,z)*.018 - .055*(hi-lo) });
      }
    }
  }
  return rows.sort((a, b) => a.rank - b.rank).slice(0, 180);
}

/** Runs of beds and trellises have a shared pitch. Move the entire run rather
 * than giving each plant its own rotation or scattering partial stations. */
export function plantingRows(zone: ManduckZone, model: Furnishing) {
  const [w, , d] = model.dimensions,
    span = Math.max(w, d),
    pitch = Math.min(w, d) + (span<=1.45 ? 0.35 : 1.2);
  const arrangements: Array<{ yaw: number; score: number; points: PlanPoint[] }> = [];
  for (const alongX of [zone.width >= zone.depth, zone.width < zone.depth]) {
    const yaw = w >= d === alongX ? 0 : Math.PI / 2;
    if (yaw && model.fixed) continue;
    const u = alongX ? zone.width : zone.depth,
      v = alongX ? zone.depth : zone.width;
    const extent = u / 2 - span / 2 - 0.25,
      across = v / 2 - Math.min(w,d) / 2 - 0.25;
    if (extent < 0 || across < pitch / 2) continue;
    const count = Math.min(12, Math.max(1, Math.ceil(extent)));
    for (let i = 0; i <= count * 2; i++)
      for (const from of [0, 0.5]) {
        const side = extent * (i / count - 1);
        const points: PlanPoint[] = [];
        for (let j = -5; j <= 5; j++) {
          const along = pitch * (j + from);
          if (Math.abs(along) > across) continue;
          points.push([zone.x + (alongX ? side : along), zone.z + (alongX ? along : side)]);
        }
        const radius = Math.hypot(zone.x + (alongX ? side : 0), zone.z + (alongX ? 0 : side));
        arrangements.push({ yaw, score: radius, points });
      }
  }
  return arrangements;
}
