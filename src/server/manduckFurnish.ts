import { getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { visualZoneWeight } from '../shared/visualDirection';
import { pointInPolygon } from '../shared/mapLayout';
import { roomContainsPoint } from '../shared/roomOutline';
import { mapGuidePolyline } from '../shared/mapGuide';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import { footprintClass } from '../shared/assetPlacementSize';
import { manduckWaterTest, mediumRange, type ManduckZone } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import { groundPortalLine, handoffScore, indoorFrontage, openingsFor, preserveRoomAccess, type ManduckSpace } from './manduckSpace';
import { groveGround, groveSites, type GroveLine, type GroveTrunk } from './manduckGrove';
import { fieldRow, streetAxes, streetFronts, surfaceAxes, plantingRows } from './manduckActivity';
import { islandRows, type StationRow } from './manduckIsland';
import { fanBlock, seatingBlock, seatingWing } from './manduckSeating';
import { floorPockets } from './manduckComposition';

type Point = [number, number];
interface PlacementChecks {
  face?: Point;
  arc?: boolean;
  peer?: Point;
  around?: FloorBox;
  views?: [Point,Point][];
  arrivalYaw?: number;
  reserveSurface?: (x:number,z:number,dx:number,dz:number)=>boolean;
  /** Actual horizontal deck outlines at this zone's exact elevation. */
  upperDecks?: Point[][];
  cadence?: boolean;
  along?: string;
  streetPhase?: number;
  grove?: GroveLine;
  explicitCount: boolean;
  large?: number;
  limitRepeats?: boolean;
  space?: ManduckSpace;
  physical?: FloorBox[];
  workAreas?: FloorBox[];
}
export interface FurnishInput {
  zone: string;
  /** Other districts sharing this scatter's one count in compose. */
  share?: string[];
  face?: string;
  arc?: boolean;
  along?: string;
  around?: string;
  pattern?: 'stall' | 'aisle' | 'yard' | 'island' | 'wall' | 'street' | 'field' | 'grove';
  companions?: string[];
  items?: string[];
  sets?: { host: string; companions?: string[]; backs?: string[]; goods?: string[] }[];
  signature?: string;
  /** Use one coordinated front and its partners repeatedly in this group. */
  series?: boolean;
  goods?: string[];
  backs?: string[];
  maxBackings?: number;
  count?: number;
}
export interface Furnishing {
  seatLead?: boolean;
  assetId: string;
  dimensions: Vec3;
  backing?: boolean;
  /** Absent for shared partners. An empty set cannot match any front. */
  hosts?: string[];
  detail?: number;
  remaining?: number;
  priorUses?: number;
  spacing?: number;
  neighbors?: Point[];
  signature?: boolean;
  portalOnly?: boolean;
  planting?: boolean;
  repeatable?: boolean;
  series?: boolean;
  standing?: boolean;
  /** Centre of the reserved display slot along the model's local X, in metres. */
  displayOffset?: number;
  trunk?: GroveTrunk;
  role?: string;
  fixed?: boolean;
  companion?: boolean;
}
interface Site {
  assetId: string;
  position: Point;
  rotationY: number;
  companion?: boolean;
  backing?: boolean;
}
export interface FloorBox {
  x: number;
  z: number;
  dx: number;
  dz: number;
  ceiling?: number;
  canopy?: boolean;
  crown?: boolean;
  access?: boolean;
  deck?: { top: number; outline: Point[] };
}

// Separating-axis test against a guide segment widened by the reserved path radius.
export function crossesFloorBox(x: number, z: number, dx: number, dz: number, a: Point, b: Point) {
  const u = (b[0] - a[0]) / 2,
    v = (b[1] - a[1]) / 2;
  const ox = x - a[0] - u,
    oz = z - a[1] - v;
  return (
    Math.abs(ox) < dx + Math.abs(u) &&
    Math.abs(oz) < dz + Math.abs(v) &&
    Math.abs(ox * v - oz * u) <= dx * Math.abs(v) + dz * Math.abs(u)
  );
}

// A corner test alone misses a reentrant cut through the middle of a desk.
// Require one continuous deck under the entire footprint, including the
// operator's work strip. Never span two separated plates over an atrium.
function onDeck(decks:Point[][], x:number, z:number, dx:number, dz:number) {
  return decks.some(points=>pointInPolygon(x,z,points) &&
    !points.some((a,i)=>crossesFloorBox(x,z,dx+.12,dz+.12,a,points[(i+1)%points.length])));
}

/** A moved prop must still obey the same room envelope as its host group. */
export function indoorFurnitureClearance(room: NonNullable<EditableMap['room']>) {
  const doors: FloorBox[] = [];
  for (const opening of room.openings) {
    if (opening.kind !== 'door') continue;
    const along = opening.wall === 'north' || opening.wall === 'south';
    const sign = opening.wall === 'north' || opening.wall === 'west' ? -1 : 1;
    const half = opening.width / 2 + .45;
    const run = .9 + room.wallThickness;
    doors.push({
      x: room.position[0] + (along ? opening.offset : sign*(room.size[0]/2-run)),
      z: room.position[2] + (along ? sign*(room.size[2]/2-run) : opening.offset),
      dx: along ? half : run, dz: along ? run : half
    });
  }
  return (x: number, z: number, dx: number, dz: number, height: number, clearance=.04) => {
    if (height + room.wallThickness > room.size[1]) return false;
    if (doors.some(b => Math.abs(x - b.x) < dx + b.dx && Math.abs(z - b.z) < dz + b.dz)) return false;
    for (const u of [-dx, dx]) for (const v of [-dz, dz])
      if (!roomContainsPoint(room, x + u, z + v, clearance)) return false;
    return true;
  };
}

/** Conservative area budget for floor-level groups. Clip to the room interior
 * and subtract cut rectangles (including the outside half of each chamfer).
 * Rotated footprints use their full reservation boxes. Overlapping reservations
 * may overcount, which can only reject an optional group. */
function floorBudget(room: NonNullable<EditableMap['room']>, zone: ManduckZone, occupied: FloorBox[]) {
  const [cx, y, cz] = room.position;
  const [w, , d] = room.size;
  const left = Math.max(zone.x - zone.width / 2, cx - w / 2 + room.wallThickness);
  const right = Math.min(zone.x + zone.width / 2, cx + w / 2 - room.wallThickness);
  const north = Math.max(zone.z - zone.depth / 2, cz - d / 2 + room.wallThickness);
  const south = Math.min(zone.z + zone.depth / 2, cz + d / 2 - room.wallThickness);
  const overlap = (x: number, z: number, dx: number, dz: number) =>
    Math.max(0, Math.min(x + dx, right) - Math.max(x - dx, left)) *
    Math.max(0, Math.min(z + dz, south) - Math.max(z - dz, north));
  let area = Math.max(0, right - left) * Math.max(0, south - north);
  for (const cut of room.cuts ?? []) {
    const x = cx + (cut.corner.endsWith('w') ? -1 : 1) * (w - cut.x) / 2;
    const z = cz + (cut.corner.startsWith('n') ? -1 : 1) * (d - cut.z) / 2;
    area -= overlap(x, z, cut.x / 2 + room.wallThickness, cut.z / 2 + room.wallThickness);
  }
  let budget = area * zone.cover;
  for (const b of occupied) {
    if (b.ceiling !== undefined && b.ceiling > y + 1.8) continue;
    budget -= overlap(b.x, b.z, b.dx, b.dz);
  }
  return budget;
}

/** Reserve the entrances first. Try a bounded number of sites inside this zone only.
 * A rejected site consumes neither a model nor the player's object budget. */
export function furnishZone(
  map: EditableMap,
  zone: ManduckZone,
  candidates: Furnishing[],
  occupied: FloorBox[],
  pattern: FurnishInput['pattern'],
  requested: number,
  existing: number,
  spawn?: Point,
  maxBackings = 0,
  reserveWork?: (box: FloorBox) => void,
  report?: (message: string) => void,
  options?: PlacementChecks
) {
  const max = mediumRange(zone.target[1]).mediumMax;
  const area = options?.space?.zones.get(zone.id) ?? zone;
  // A sport district can use the lip of its own bowl for furniture. Keep
  // its compiled horizontal boundaries without resetting that local level.
  const footprint = options?.reserveSurface && area.y!==zone.y ? {...area,y:zone.y} : area;
  // A declared run has one measured module and its own aisle/area budget
  // (stationBudget). Do not also cap it like a set of unrelated cabinets.
  const row = options?.cadence && options.explicitCount && candidates.find(c => c.series);
  if (row && footprintClass(row.dimensions[0], row.dimensions[2]) !== 'large' &&
      candidates.every(c => c === row || c.backing || c.companion || c.portalOnly)) {
    const bank = options.face && options.peer && requested >= 4
      ? seatingWing(footprint, options.face, options.peer, row.dimensions[0]) : footprint;
    // Only free-standing figures get a little freedom inside their own
    // clearance. Chairs, partners, and manually positioned props stay aligned.
    if (row.standing && !row.fixed && requested >= 3 && candidates.length === 1 &&
        (pattern === 'aisle' || pattern === 'yard')) {
      const [w,h,d] = row.dimensions;
      // Keep directed ranks inside their measured aisle. They only need
      // a small variation in stance, not the full scatter of a loose crowd.
      const ranked = options.face && pattern==='aisle';
      const tilt = ranked ? .03 : .12, drift = ranked ? .04 : .19;
      const padded: Vec3 = [w + d * tilt + 2 * drift, h, d + w * tilt + 2 * drift];
      if (footprintClass(padded[0],padded[2]) !== 'large') {
        const boxes = [...occupied], work: FloorBox[] = [], messages: string[] = [];
        const sites = solveZone(map, bank, [{ ...row, dimensions: padded }], boxes, pattern,
          requested, existing, spawn, maxBackings, b => work.push(b), s => messages.push(s), existing + requested, options);
        if (sites.length >= 3) {
          occupied.push(...boxes.slice(occupied.length));
          for (const b of work) reserveWork?.(b);
          for (const s of messages) report?.(s);
          const turn = map.seed * .137 + bank.x * .29 + bank.z * .37;
          for (const [i, site] of sites.entries()) {
            const a = turn + i * 2.4;
            site.position[0] += drift * Math.cos(a);
            site.position[1] += drift * Math.sin(a);
            site.rotationY += tilt * Math.sin(turn * .73 + i * 1.75);
          }
          return sites;
        }
      }
    }
    return solveZone(map, bank, candidates, occupied, pattern, requested, existing, spawn,
      maxBackings, reserveWork, report, existing + requested, options);
  }
  // The caller has already measured this scatter against the remaining
  // usable area. A field of crowns is not a second row of workstations.
  if (options?.cadence && options.explicitCount && pattern==='grove' && options.grove?.scatter)
    return solveZone(map, footprint, candidates, occupied, pattern, requested, existing, spawn,
      maxBackings, reserveWork, report, existing+requested, options);
  // Only reconcile a conflict between two explicit intents: the requested
  // number of primary pieces and the floor coverage. Never invent a group.
  if (options?.explicitCount && map.sceneMode === 'indoor' && map.room &&
    Math.abs(zone.y - map.room.position[1]) <= .5 && zone.cover >= .1 && max > 0 &&
    existing < max + 2 && requested + existing > max) {
    const roomLeft = floorBudget(map.room, zone, occupied);
    const medium = new Set(candidates.filter(c =>
      footprintClass(c.dimensions[0], c.dimensions[2]) === 'medium').map(c => c.assetId));
    // Probe at most two additional units across all calls in this zone. Stage
    // each proposal locally so a rejected option leaves no phantom reservations.
    for (let cap = Math.min(existing + requested, max + 2); cap > Math.max(max, existing); cap--) {
      if (roomLeft < 4 * (cap - existing) || !medium.size) continue;
      const boxes = [...occupied], work: FloorBox[] = [], notes: string[] = [];
      const sites = solveZone(map, zone, candidates, boxes, pattern, requested, existing, spawn,
        maxBackings, b => work.push(b), s => notes.push(s), cap, options);
      const hosts = sites.filter(s => !s.backing && !s.companion && medium.has(s.assetId)).length;
      if (!hosts || hosts + existing <= max || sites.filter(s => medium.has(s.assetId)).length + existing > max + 2) continue;
      const added = boxes.slice(occupied.length);
      const area = added.reduce((sum, b) => sum + 4 * b.dx * b.dz, 0);
      if (area > roomLeft) continue;
      occupied.push(...added);
      for (const box of work) reserveWork?.(box);
      report?.(zone.name + ' 按明确组数与覆盖预算放置 ' + hosts + '/' + requested +
        ' 个主体，超出原中件上限 ' + (hosts + existing - max) + ' 个。整组投影 ' +
        area.toFixed(1) + ' ㎡，放置前余量 ' + roomLeft.toFixed(1) + ' ㎡。' + notes.join(''));
      return sites;
    }
  }
  return solveZone(map, footprint, candidates, occupied, pattern, requested, existing, spawn,
    maxBackings, reserveWork, report, max, options);
}

function solveZone(
  map: EditableMap,
  zone: ManduckZone,
  candidates: Furnishing[],
  occupied: FloorBox[],
  pattern: FurnishInput['pattern'],
  requested: number,
  existing: number,
  spawn: Point | undefined,
  maxBackings: number,
  reserveWork: ((box: FloorBox) => void) | undefined,
  report: ((message: string) => void) | undefined,
  mediumCap: number,
  checks?: PlacementChecks
) {
  const output: Site[] = [], backs: Site[] = [];
  const street = pattern === 'street';
  // A named bench module is furniture, even when a plan requests "field"
  // for its rows. Use the existing shelter/working-front solver, not the
  // one-crop-per-row allocator. Leave mixed and agricultural rows alone.
  if (pattern==='field' && checks?.cadence && checks.explicitCount && map.sceneMode==='outdoor' &&
      !checks.face && candidates.length===1 && candidates[0].series && candidates[0].role==='seat' &&
      candidates[0].dimensions[0]>=1.6) pattern='island';
  const rowsOnly = pattern === 'field';
  const grove = pattern === 'grove';
  if (grove && !checks?.grove) {
    report?.(zone.name+' 林带没有唯一的沿线参照，未另选地点。');
    return output;
  }
  if (street || rowsOnly || grove) {
    if (!checks?.cadence || map.sceneMode !== 'outdoor' || checks.face) {
      report?.(zone.name + ' 成排工具仅用于室外，不能同时指定另一朝向，整组未放置。');
      return output;
    }
    pattern = street ? 'stall' : grove ? 'yard' : 'aisle';
  }
  const valid = candidates.filter(c => c.dimensions.every(n => n > 0 && Number.isFinite(n)) &&
    (grove || !['anchor', 'structure', 'terrain'].includes(c.role ?? '')));
  const partitions: Site[] = [];
  const compatible = (part:Furnishing, host:string) => !part.hosts || part.hosts.includes(host);
  const shelves = valid.filter(c => c.backing && !c.portalOnly);
  const specific = (a:Furnishing,b:Furnishing) => Number(!!b.hosts)-Number(!!a.hosts);
  const sides = valid.filter(c => !c.portalOnly && c.companion && footprintClass(c.dimensions[0],c.dimensions[2]) === 'small');
  const fronts = valid.filter(c => !c.portalOnly && !c.backing && !c.companion && (grove || c.role !== 'detail' && c.role !== 'seat'));
  const dedicatedPattern = pattern === 'island' || pattern === 'wall';
  // One common viewing axis for the group. Local +Z is the model front.
  // The row coordinate runs perpendicular to it and the sign points back.
  const around = pattern==='island' && map.sceneMode==='indoor' && checks?.limitRepeats && checks.space
    ? checks.around : undefined;
  const target = around ? undefined : checks?.face;
  const tx = target ? target[0]-zone.x : 0, tz = target ? target[1]-zone.z : 0;
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) {
    report?.(zone.name+' 朝向目标无有效坐标，已跳过该组。');
    return output;
  }
  const rowX = tx===0 && tz===0 ? zone.depth>=zone.width : Math.abs(tz)>=Math.abs(tx);
  const toward = rowX ? tz : tx;
  const directed = target ? { rowX, toward, sign:toward<0 ? 1 : -1 } : undefined;
  const decks = checks?.upperDecks;
  const orderedRoom = map.sceneMode === 'indoor' && map.room && checks?.space &&
    (decks || Math.abs(zone.y - map.room.position[1]) < .5) && pattern !== 'wall';
  const plannedRoom=!!orderedRoom && !!checks?.limitRepeats;
  // A waiting island can be a run of benches even with no stage or table.
  // Only a named group may promote seats. Loose chairs remain companions.
  const facingSeats = rowsOnly || orderedRoom && (pattern === 'aisle' || around) || directed && pattern !== 'wall';
  const yardGroup = checks?.cadence && checks.explicitCount && pattern==='yard' &&
    !grove && !rowsOnly && zone.target[0]>0;
  // A paired seat can itself be the activity (e.g. a bench and a side
  // table). Only promote substantial seats explicitly offered as leads;
  // small chairs and any furniture supplied as companions stay secondary.
  const seatGroup = checks?.cadence && checks.explicitCount && pattern === 'island' &&
    !facingSeats && !fronts.length && zone.target[0] >= 2 && !valid.some(c=>c.series);
  const independentSeat = (lead: Furnishing) => {
    const [w,h,d] = lead.dimensions;
    return seatGroup && Math.max(w,d) >= 1.6 && Math.min(w,d) >= .55 && h >= .55 &&
      sides.some(side => side.role !== 'seat' && side.role !== 'detail' &&
        (side.remaining ?? 1) > 0 && compatible(side,lead.assetId));
  };
  // An explicitly paired back and seat are a self-contained station. A
  // loose chair or an unrelated screen does not establish a working row.
  const fittedSeat = (lead:Furnishing) => checks?.cadence && checks.explicitCount &&
    pattern==='aisle' && lead.role==='seat' && lead.series && lead.signature &&
    shelves.some(s=>s.hosts?.includes(lead.assetId) && (s.remaining??1)>0);
  fronts.push(...valid.filter(c => !c.backing && !c.companion && !c.portalOnly && c.role === 'seat' && (
    c.seatLead || (facingSeats || yardGroup) && (c.dimensions[0] >= 1.6 || plannedRoom && (c.series && c.signature || checks?.arc && directed && c.dimensions[0]*c.dimensions[2]>=.45)) ||
    independentSeat(c) || fittedSeat(c) || checks?.cadence && c.series && c.signature &&
      (pattern === 'island' || pattern === 'wall' && checks.explicitCount && c.dimensions[0]>=1.6)
  )));
  let items = fronts.filter(({ dimensions:[w,,d] }) => footprintClass(w,d) === 'medium');
  // An explicitly budgeted large station must not be silently filtered out
  // just because it is a little over the 25 m² medium denominator.
  const feature = zone.target[2] > (checks?.large ?? 0) ? fronts.find(c => c.signature &&
    footprintClass(c.dimensions[0],c.dimensions[2]) === 'large' && (c.remaining ?? 1)>0) : undefined;
  // A secondary shelter can be the main mass even when the signature is a
  // counter. Long thin partitions do not qualify as that broad silhouette.
  const broad = !orderedRoom && map.sceneMode==='outdoor' && checks?.limitRepeats &&
    checks.cadence && !street && !rowsOnly && !grove;
  const large=plannedRoom || broad ? fronts.filter(c=>(c.signature ||
    (plannedRoom ? c.role==='host' : (c.role==='screen' || c.role==='host') &&
      Math.min(c.dimensions[0],c.dimensions[2])>=3)) &&
    footprintClass(c.dimensions[0],c.dimensions[2])==='large' && (c.remaining ?? 1)>0) : feature ? [feature] : [];
  const largeSupply = large.some(c=>c.series) ? requested : large.length;
  const largeLimit=Math.min(largeSupply,Math.max(0,zone.target[2]-(checks?.large ?? 0)));
  if (largeLimit) items.unshift(...large);
  if(!items.length && plannedRoom) items=fronts.filter(c=>{
    const [w,h,d]=c.dimensions;
    return c.seatLead && w*d>=.36 && w*d<4 && h>=.28;
  });
  const shallowRow = !items.length && (pattern === 'aisle' || pattern === 'stall');
  if (shallowRow) {
    // A run of upright cabinets or work surfaces can form a usable edge even if
    // each unit has a small footprint. Loose props must not qualify by area alone.
    items = fronts.filter(item => {
      const {dimensions:[w,h,d], role, signature, series}=item;
      const frontage = Math.max(w, d), thickness = Math.min(w, d);
      if (fittedSeat(item)) return h>=.55 && thickness>=.55 && w*d>=.6 && w*d<4;
      if (w * d < 1 || w * d >= 4 || frontage < 1.5 || thickness < .4) return false;
      // A wide, torso-high screen can define a row just as well as a tall
      // cabinet. Keep the stricter rule for loose props and inferred rows.
      const upright = h >= 1.4 || (checks?.cadence && checks.explicitCount && series && signature &&
        role==='screen' && h>=1 && w*d>=2 && thickness>=.8);
      const worktop = h >= .65 && (role === 'host' || (pattern === 'stall' && (shelves.length || sides.length)));
      return upright || worktop || (role === 'seat' && h >= .55);
    });
  }
  // A compact station may belong to the same programme as a much larger table.
  // Keep the original scale and only fall back to real, full-height furniture.
  // A measured run has passed stationBudget at its actual size. The
  // designer's estimate for loose small objects is not a second row limit.
  const measuredRun = checks?.cadence && checks.explicitCount && !rowsOnly &&
    fronts.length === 1 && fronts[0].series && !large.includes(fronts[0]);
  // Size an explicit seating set by both footprints. Its table may only
  // support a drink while the companion takes almost all of the floor area.
  const pairedTable = measuredRun && pattern==='island' && fronts[0].role==='host' &&
    sides.some(c=>c.role==='seat' && c.hosts?.includes(fronts[0].assetId)) ? fronts[0] : undefined;
  const sideTable = (item:Furnishing) => {
    const [w,h,d]=item.dimensions;
    return item===pairedTable && w*d>=.24 && w*d<4 && Math.min(w,d)>=.45 && h>=.32;
  };
  const longSeat = pairedTable && sides.find(c=>c.role==='seat' && c.hosts?.includes(pairedTable.assetId) &&
    c.dimensions[2]>=1.65 && c.dimensions[2]>1.45*c.dimensions[0]);
  const stations = orderedRoom && (zone.target[0] || measuredRun) ? fronts.filter(item => {
    const [w,h,d] = item.dimensions;
    if (sideTable(item) && !items.includes(item)) return true;
    if (items.includes(item) || w*d >= 4) return false;
    if (plannedRoom && directed && checks?.arc && item.role==='seat' && w*d>=.45 && h>=.3) return true;
    if (h < .55) return false;
    // A full-height locker can make a small workstation when the generated
    // design offered it as a host. Never promote loose boxes or accessories.
    if (plannedRoom && item.role==='screen' && h>=1.4 && w>=1 && d>=.45) return true;
    return item.signature ? w*d >= .32 : item.role === 'seat' || w*d >= 1.5 && (w >= 1.6 || item.role === 'host');
  }) : [];
  // Limited signatures can exhaust every large worktop in the offer. Only
  // expand to explicitly offered seating groups or compact desks in that case.
  const short = plannedRoom && zone.target[0] && items.length &&
    items.reduce((n,c)=>n+(c.remaining ?? Infinity),0)<Math.min(requested,mediumCap-existing);
  if (short) for (const c of valid) {
    const [w,h,d]=c.dimensions;
    if (c.backing || c.companion || c.portalOnly || items.includes(c) || stations.includes(c) ||
        w*d<1 || w*d>=4 || d<.5 || h<.55) continue;
    if ((c.role==='seat' && w>=1.6) || (c.role==='host' && w>=1.2 && h>=.65)) {
      stations.push({...c, remaining:Math.min(c.remaining ?? Infinity, 3)});
    }
  }
  if (!items.length && stations.length) items = stations.splice(0);
  // Compact worktops can break a run of bulky displays. A measured series
  // can also use its own small carrier even with no larger alternative.
  // A low carrier and its explicitly assigned partner are one station.
  // Do not lower the minimum size for unpaired props or freestanding clutter.
  const lowSet = measuredRun && map.sceneMode==='outdoor' && checks?.limitRepeats &&
    (pattern==='island' || pattern==='yard') && zone.target[0]>=2 && fronts[0].role==='host' &&
    sides.some(s=>s.hosts?.includes(fronts[0].assetId) && s.role!=='detail' && (s.remaining??1)>0)
    ? fronts[0] : undefined;
  const compact = map.sceneMode==='outdoor' && checks?.limitRepeats && zone.target[0] && (items.length || measuredRun) && !shallowRow
    ? fronts.filter(c=>{
      const [w,h,d]=c.dimensions;
      const uprightMarker=measuredRun && c.signature && c.role==='screen' && h>=1.8 && w>=.9;
      if (sideTable(c) && !items.includes(c)) return true;
      if (c===lowSet && w*d>=.65 && w*d<4 && h>=.32 && Math.min(w,d)>=.5 && Math.max(w,d)>=.85) return true;
      return !items.includes(c) && w*d>=(uprightMarker ? .65 : 1.5) && w*d<4 && h>=.65 && Math.min(w,d)>=.55 &&
        (c.role==='host' || h>=1.4 && c.role==='screen');
    }) : [];
  items.push(...compact);
  if (rowsOnly) items=fronts.filter(i=>i.planting);
  if (grove) items=fronts.filter(c=>c.dimensions[0]*c.dimensions[2]<25 && c.dimensions[1]>=.45);
  // A requested group of waist-high equipment is useful on its own.
  // Charge small stock instead of requiring a 4 m² host or scaling it up.
  const smallKit=yardGroup && !items.length ? fronts.filter(c=>{
    const [w,h,d]=c.dimensions;
    const fixture=c.role==='host' || c.role==='screen' || c.role==='seat';
    return fixture && h>=.55 && Math.min(w,d)>=.45 && w*d>=.65 && w*d<4;
  }) : [];
  items.push(...smallKit);
  // A bank may have spent the medium allowance without using any small
  // stations. Only try the compact fronts with their own assigned partners.
  const pairedSmall = plannedRoom && checks?.explicitCount && !decks && !around && !measuredRun &&
    pattern==='island' && existing>0 && existing>=mediumCap && zone.target[0]>=2
    ? [...items,...stations].filter(f=>f.dimensions[0]*f.dimensions[2]<4 &&
        sides.some(s=>s.hosts?.includes(f.assetId) && (s.remaining??1)>0)) : [];
  if (pairedSmall.length) {
    items=pairedSmall;
    stations.length=0;
  }
  // A district budgeted solely for small objects can still host a fitted
  // cabinet. Charge only real furniture against that budget, never loose props.
  const smallWall = checks?.cadence && pattern==='wall' && zone.target[0]>0 && !mediumCap && !largeLimit;
  if (smallWall) items=fronts.filter(({role,dimensions:[w,h,d]})=>
    (role==='host' || role==='screen') && w*d>=.75 && w*d<4 && h>=.55);
  // Keep the footprint class honest when a brief asks for a furnished
  // area but budgets no medium pieces and every proposed carrier is medium.
  const firstCounter = smallWall && !items.length && !existing && checks?.explicitCount &&
    !decks && !occupied.some(b=>b.ceiling===undefined && b.dx*b.dz>=1 &&
      Math.abs(b.x-zone.x)<zone.width/2 && Math.abs(b.z-zone.z)<zone.depth/2)
    ? fronts.find(c=>(c.role==='host' || c.role==='screen') && footprintClass(c.dimensions[0],c.dimensions[2])==='medium' &&
      c.dimensions[0]*c.dimensions[2]<=zone.width*zone.depth*zone.cover) : undefined;
  if (firstCounter) items=[firstCounter];
  const compactRow = !firstCounter && (smallWall || shallowRow || !!smallKit.length || !!pairedSmall.length) && items.length > 0;
  const ordinary = firstCounter ? 1 : measuredRun ? requested : seatGroup ? Math.floor(zone.target[0]/2) :
    compactRow ? zone.target[0] : Math.max(0,mediumCap - existing);
  // A series can mix narrow and wide units. Each row spends only its own
  // footprint class, with the requested count and free area capping the total.
  const rowStock = rowsOnly ? { small: zone.target[0], medium: Math.max(0,mediumCap - existing), large: largeLimit } : undefined;
  const limit = Math.min(64, requested, rowStock ? rowStock.small + rowStock.medium + rowStock.large : ordinary + largeLimit);
  if (limit <= 0) {
    if (requested > 0) report?.(zone.name + (compactRow ? ' 未规划小件位置，未追加浅柜。' : ' 已达中型物件上限，未追加主件。'));
    return output;
  }
  const notes:string[] = compactRow && !measuredRun ? [smallKit.length || pairedSmall.length ? '使用原尺寸小型设施组，未计入中型' : '无中型候选，使用原尺寸浅柜或操作台，未计入中型'] : [];
  if (firstCounter) notes.push('空区只分配了小件，按实际中件占地尝试一组靠墙主柜');
  if (!items.length && dedicatedPattern) {
    // Narrow upright cabinets often occupy less than 4 square metres. Report true area.
    items = fronts.filter(({dimensions:[w,h,d]}) => w*d >= .75 && w*d < 4 && h >= .55);
    if (items.length) notes.push('缺少中型主件，使用原尺寸小型家具，未计入中型');
  }
  if (!items.length) {
    const areas = fronts.map(c => c.dimensions[0] * c.dimensions[2]);
    const reason = areas.length
      ? '候选占地 ' + Math.min(...areas).toFixed(2) + '–' + Math.max(...areas).toFixed(2) + ' ㎡，中型需 4 至不足 25 ㎡'
      : '未提供可作主体的候选资产';
    report?.(zone.name + ' 缺少合适的中型主体资产，' + reason + '，未放置 ' + limit + ' 组。');
    return output;
  }
  const room = map.sceneMode === 'indoor' ? map.room : null;
  // A row search reuses the same centres and corners for many proposals.
  // Only the terrain is immutable during this solve. Never cache occupancy.
  const heights=new Map<number,Map<number,number>>();
  const floor = (x:number, z:number) => {
    if(room) return decks ? zone.y : room.position[1];
    let row=heights.get(x);
    if(!row) heights.set(x,row=new Map());
    let y=row.get(z);
    if (y===undefined) row.set(z,y=sampleTerrainHeight(map,x,z));
    return y;
  };
  const indoors = room ? indoorFurnitureClearance(room) : undefined;
  // Only free-standing banks in a roomy, new ground-floor plan imply
  // circulation behind them. Fitted furniture uses the wall solver instead.
  const perimeterWalk = plannedRoom && checks?.cadence && !decks &&
    (pattern==='aisle' || pattern==='island' && !around) && Math.min(zone.width,zone.depth)>=7;
  const fittedRow = perimeterWalk && !directed && !pairedTable && !shelves.length &&
    items.length===1 && items[0].series && (items[0].role==='host' || items[0].role==='screen');
  const walkGap=1.65;
  const fitted=(x:number,z:number,dx:number,dz:number)=>fittedRow && room &&
    (Math.abs(room.size[0]/2-room.wallThickness-Math.abs(x-room.position[0])-dx-.1)<.01 ||
      Math.abs(room.size[2]/2-room.wallThickness-Math.abs(z-room.position[2])-dz-.1)<.01);
  const paced = !!checks?.cadence && !room;
  const margin = paced ? Math.min(street ? 1.65 : 2.4, Math.min(map.box.size[0],map.box.size[2])*.04) : .1;
  const shore = paced ? Math.min(2.55,Math.min(zone.width,zone.depth)*.21) : 0;
  const { boundaries, wet } = manduckWaterTest(map);
  // Two standing players can pass on circulation routes. Tall sides need
  // extra space at eye level, especially along the inside of a bend.
  const passing = MANDUCK_STANDING.radius * 2 + .1;
  const lanes = map.guides.map((g) => {
    const shared = checks?.cadence && g.tags.includes('circulation');
    const radius = Math.max(g.width / 2, shared ? passing : .75);
    return { line: mapGuidePolyline(g, 48), radius, sight: shared ? Math.max(radius, passing + .2) : radius };
  });
  // Painted service lanes and hidden chase paths share floor clearance.
  const walks=paced && !room ? map.visualSemantics.zones.filter(s=>s.region?.kind==='path' &&
    s.region.width>=1.8 && s.intensity>=.5 && s.tags.some(t=>t==='soil'||t==='paving')) : [];
  const network=walks.length>1;
  if (network) for (const s of walks) {
    if (s.region?.kind!=='path') continue;
    const radius=Math.max(.95,Math.min(1.75,s.region.width/2-.18));
    lanes.push({line:s.region.points,radius,sight:radius});
  }
  const starts: Point[] = spawn ? [spawn] : getSpawnPoints(map).map(([x, , z]): Point => [x, z]);
  // Reserve two body lengths at the start before packing furniture. A later
  // view check cannot turn out of an alcove boxed in by delivery vehicles.
  const yaw = checks?.arrivalYaw;
  const entry: Point | undefined = spawn && yaw !== undefined && Number.isFinite(yaw)
    ? [spawn[0]-Math.sin(yaw)*3.6, spawn[1]-Math.cos(yaw)*3.6] : undefined;
  const sight = entry && spawn && !room ? {
    end: [spawn[0] + (entry[0] - spawn[0]) * 6 / 3.6, spawn[1] + (entry[1] - spawn[1]) * 6 / 3.6] as Point,
    eye: floor(...spawn) + MANDUCK_STANDING.eyeHeight
  } : undefined;
  // Clearing the first steps alone lets a bank of thin counters build
  // a wall just beyond them. Only reserve the view at eye height in broad
  // arrival zones; tables, seating, approaches and hand-placed props stay.
  const arrival = paced && spawn && sight && yaw !== undefined
    ? { end: [spawn[0] - Math.sin(yaw) * 10, spawn[1] - Math.cos(yaw) * 10] as Point,
        span: zone.width * Math.abs(Math.cos(yaw)) + zone.depth * Math.abs(Math.sin(yaw)) }
    : undefined;
  const portalLanes = room && checks?.space && checks.physical
    ? lanes.map((lane,i) => ({
      ...lane, line: groundPortalLine(checks.space!, map.guides[i].id, lane.line, checks.physical!, room.position[1])
    })) : lanes;
  const portals = checks?.space ? openingsFor(checks.space,zone,portalLanes)
    .filter(link=>room || link.edge==='open' && link.gap<=.01) : [];
  const passage = portals.map(p=>p.opening);
  const keepAccess = room && checks?.physical
    ? preserveRoomAccess(room,checks.physical,[
      ...starts, ...passage.map((b): Point => [b.x,b.z])
    ],checks.workAreas??[])
    : undefined;
  let rejected = 0;
  function admit(bodies:FloorBox[], work?:FloorBox[]) {
    if (decks && work?.some(b=>!onDeck(decks,b.x,b.z,b.dx,b.dz))) return false;
    if (!keepAccess || keepAccess(bodies,work)) return true;
    rejected++;
    return false;
  }
  const width = zone.width,
    depth = zone.depth;
  // Only recover a floor buried below the whole sampled terrain. A requested upper storey
  // must never fall back onto the ground just because no platform was built.
  let groundY = zone.y;
  if (!room && sampleTerrainHeight(map, zone.x, zone.z) > zone.y + 1.25) {
    const levels: number[] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      levels.push(sampleTerrainHeight(map, zone.x + i * width / 5, zone.z + j * depth / 5));
    }
    if (levels.every(y => y > zone.y + .65)) groundY = levels.sort((a, b) => a - b)[12];
  }
  const plannedGround = map.sceneMode === 'outdoor' && !!checks?.limitRepeats;
  const centreY = plannedGround ? floor(zone.x, zone.z) : groundY;
  // The plan describes one height for a whole district. A gentle rise to a
  // second flat strip is still ground. Never bridge a cliff or a missing deck.
  const contiguousGround = (x:number, z:number, y:number) => {
    if (!plannedGround || Math.abs(centreY-zone.y)>1.25 || Math.abs(y-centreY)>1.25) return false;
    const length = Math.hypot(x-zone.x,z-zone.z), steps = Math.ceil(length*2);
    if (steps > 64 || wet(zone.x,zone.z)) return false;
    let prev = centreY;
    for (let i=1; i<=steps; i++) {
      const u = zone.x + (x-zone.x)*i/steps, v = zone.z + (z-zone.z)*i/steps;
      const level = floor(u,v);
      if (Math.abs(level-prev)>.32*length/steps || wet(u,v)) return false;
      prev = level;
    }
    return true;
  };
  const alongX = directed?.rowX ?? (pattern === 'aisle' && !orderedRoom ? width < depth : width >= depth);
  const corridor = pattern === 'aisle' || pattern === 'stall';
  // A freestanding island only gets the back specified by its own set.
  // Tables encircling a focus and ranked seating keep their sightlines.
  const pairedIsland = checks?.cadence && pattern==='island' && !directed && !around &&
    shelves.some(c=>c.hosts?.length);
  const allowedBack = (part:Furnishing,host:string) => corridor ? compatible(part,host)
    : pairedIsland && part.hosts?.includes(host);
  const workspaces: FloorBox[] = [...passage];
  // Share each opening with later calls (including loose ground items) once.
  for (const b of passage) {
    const reserved = checks?.workAreas?.some(a => a.x===b.x && a.z===b.z && a.dx===b.dx && a.dz===b.dz);
    if (!reserved) reserveWork?.(b);
  }
  const viewTarget:Point|undefined = around ? [around.x,around.z] : undefined;
  const tall:FloorBox[]=[];
  const clear = (x: number, z: number, dx: number, dz: number, height: number,
    use: 'normal' | 'approach' | 'singleRow' | 'portal' = 'normal', joined?:FloorBox, trunkTest=false) => {
    if (checks?.reserveSurface?.(x,z,dx,dz)) return false;
    // A later service counter may share a hall with an audience. Keep tall
    // furniture out of their sightlines without turning them into empty aisles.
    if (use==='normal' && height>=MANDUCK_STANDING.eyeHeight &&
        (checks?.views?.some(([from,to])=>crossesFloorBox(x,z,dx,dz,from,to)) ||
          viewTarget && output.some(s=>crossesFloorBox(x,z,dx,dz,s.position,viewTarget)))) return false;
    if (use === 'normal' && !orderedRoom && corridor && (alongX ? Math.abs(z - zone.z) < dz + 1 : Math.abs(x - zone.x) < dx + 1))
      return false;
    if (
      Math.abs(x - zone.x) + dx > width / 2 ||
      Math.abs(z - zone.z) + dz > depth / 2 ||
      Math.abs(x) + dx > map.box.size[0] / 2 - margin ||
      Math.abs(z) + dz > map.box.size[2] / 2 - margin
    )
      return false;
    const y = floor(x, z);
    if (
      occupied.some(
        (b) =>
          b !== joined && Math.abs(x - b.x) < dx + b.dx + 0.18 &&
          Math.abs(z - b.z) < dz + b.dz + 0.18 &&
          (b.ceiling === undefined || y + Math.max(decks ? 1.8 : 0,height) + 0.15 > b.ceiling)
      )
    )
      return false;
    if (entry && spawn && use !== 'approach' && crossesFloorBox(x,z,dx+.8,dz+.8,spawn,entry)) return false;
    if (arrival && sight && spawn && use!=='approach' && arrival.span >= Math.max(dx,dz)*2 + 5 &&
        y <= sight.eye && y + height >= sight.eye - .1 &&
        crossesFloorBox(x,z,dx+.8,dz+.8,spawn,arrival.end)) return false;
    if (starts.some((p) => Math.abs(p[0] - x) < dx + 1 && Math.abs(p[1] - z) < dz + 1)) return false;
    if (workspaces.some(b => Math.abs(x - b.x) < dx + b.dx && Math.abs(z - b.z) < dz + b.dz))
      return false;
    if (
      use !== 'approach' && (use === 'portal' ? portalLanes : lanes).some(({ line, radius, sight }) => {
        const inset = height >= MANDUCK_STANDING.eyeHeight ? sight : radius;
        return line.some((p, i) => i > 0 && crossesFloorBox(x, z, dx + inset, dz + inset, line[i - 1], p));
      })
    )
      return false;
    if (!grove && Math.abs(y - groundY) > 1.25 && !contiguousGround(x,z,y)) return false;
    if (indoors && room) {
      if (decks && !onDeck(decks,x,z,dx,dz)) return false;
      const flush=use==='normal' && fitted(x,z,dx,dz);
      const free=perimeterWalk && !flush && (use==='normal' || use==='singleRow');
      return indoors(x,z,dx,dz,Math.max(decks ? 1.8 : 0,height)+y-room.position[1],free ? walkGap : .04);
    }
    if (boundaries.some(line => line.some((p,i) =>
      crossesFloorBox(x,z,dx+shore,dz+shore,line[(i || line.length)-1],p)))) return false;
    for (const u of [-dx, 0, dx])
      for (const v of [-dz, 0, dz]) {
        if (
          (!trunkTest && Math.abs(floor(x + u, z + v) - y) > 0.32) ||
          wet(x + u, z + v)
        )
          return false;
      }
    return true;
  };
  const seed = Math.abs(map.seed + zone.id.charCodeAt(0));
  const usage = new Map<string, number>();
  const families = new Set(items.map(i => i.assetId)).size;
  const maxCopies = Math.ceil(limit * Math.max(.4, 1.25 / families));
  const hostBoxes: FloorBox[] = [];
  const companions: Site[] = [];
  const usageOf = (item: Furnishing) => usage.get(item.assetId) ?? 0;
  // Give an unused variant a head start without forcing an entire room to use it.
  // Periodic unranked trials still let a smaller or fixed-orientation model fit.
  const preference = (item: Furnishing) => usageOf(item) + Math.min(2, item.priorUses ?? 0);
  const hasPrior = valid.some(item => item.priorUses);
  const avoidRepeat = (item:Furnishing,x:number,z:number) => {
    const r=item.spacing ?? 0;
    if (!r) return false;
    const close=([u,v]:Point)=>Math.hypot(x-u,z-v)<r;
    return item.neighbors?.some(close) || output.some(s=>s.assetId===item.assetId && close(s.position)) ||
      companions.some(s=>s.assetId===item.assetId && close(s.position)) ||
      backs.some(s=>s.assetId===item.assetId && close(s.position));
  };
  const pick = (pool: Furnishing[], index: number, trial: number) => {
    const base = pool[index % pool.length];
    if (checks?.limitRepeats && trial%5 !== 4) {
      const rank=(item:Furnishing)=>preference(item)+(compact.includes(item)&&!item.signature?1.5:0)-
        (item.signature && !usageOf(item)?6:0);
      return pool.reduce((best,item)=>usageOf(item)<(item.remaining??Infinity) &&
        (usageOf(best)>=(best.remaining??Infinity) || rank(item)<rank(best)) ? item : best,base);
    }
    if (!hasPrior || trial % 5 === 4) return base;
    return pool.reduce((best, item) =>
      item.role === base.role && usageOf(item) < (item.remaining ?? Infinity) &&
      preference(item) < preference(best) ? item : best, base);
  };
  const repeatsDetail = (item: Furnishing, x: number, z: number) => {
    if (!plannedRoom && !broad && feature && (item===feature ? usageOf(item)>=largeLimit : output.length-usageOf(feature)>=ordinary)) return true;
    if ((plannedRoom || broad) && largeLimit && !item.portalOnly && !item.backing) {
      const used=output.filter(s=>large.some(a=>a.assetId===s.assetId)).length;
      if (large.includes(item) ? (!item.series && usageOf(item)>0) || used>=largeLimit : output.length-used>=ordinary) return true;
    }
    if (usageOf(item) >= (item.remaining ?? Infinity)) return true;
    if (compact.includes(item) && compact.reduce((n,f)=>n+usageOf(f),0)>=Math.min(zone.target[0],measuredRun ? limit : Math.ceil(limit*.4))) return true;
    if (avoidRepeat(item,x,z)) return true;
    if (item.repeatable || item.spacing===0 || (!item.detail && !shelves.length) || families <= 1) return false;
    if (usageOf(item) >= maxCopies) return true;
    // Worktops already show many small pieces from above at detail 0.25–0.5.
    return (item.detail ?? 0) >= .25 && output.some(o => o.assetId === item.assetId &&
      Math.hypot(x - o.position[0], z - o.position[1]) < 5.4);
  };
  const add = (item: Furnishing, box: FloorBox, rotationY: number) => {
    if (viewTarget && item.dimensions[1]>=MANDUCK_STANDING.eyeHeight) tall.push(box);
    if (grove && item.repeatable) box.crown=true;
    occupied.push(box);
    usage.set(item.assetId, usageOf(item) + 1);
    const site: Site = { assetId: item.assetId, position: [box.x, box.z], rotationY };
    if (item.portalOnly) partitions.push({ ...site, backing: true });
    else if (item.companion) companions.push({ ...site, companion:true });
    else if (item.backing) backs.push({ ...site, backing: true });
    else {
      hostBoxes.push(box);
      output.push(site);
    }
  };
  const available = (item:Furnishing) => usageOf(item)<(item.remaining ?? Infinity);
  const candidateOrder = (a:Furnishing,b:Furnishing) =>
    Number(!!b.signature && !usageOf(b))-Number(!!a.signature && !usageOf(a)) ||
    Number(!available(a))-Number(!available(b)) ||
    Number(!!usageOf(a))-Number(!!usageOf(b)) || preference(a)-preference(b);
  // A model's front is local +Z. Face the aisle or the nearest point on a real guide.
  const facing = (x: number, z: number) => {
    if (corridor) return alongX ? Math.atan2(0, zone.z - z) : Math.atan2(zone.x - x, 0);
    let best = Infinity, yaw = Math.atan2(zone.x - x, zone.z - z);
    for (const { line } of lanes) for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], u = line[i][0] - ax, v = line[i][1] - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)));
      const dx = ax + t * u - x, dz = az + t * v - z;
      const distance = dx * dx + dz * dz;
      if (distance < best) {
        best = distance;
        yaw = Math.atan2(dx, dz);
      }
    }
    return yaw;
  };
  // Start a small group inside the activity area, then try staggered neighbours on its four sides.
  // Use the full rotated footprint for both the gap and every existing clearance check.
  const fraction = (n: number) => n - Math.floor(n);
  const wantsSide = (host:string) => candidates.some(c=>c.companion && compatible(c,host) && c.assetId!==host);
  const sideCount = pattern === 'island' && !seatGroup ? 2 : 1;
  const finish = () => {
    // Later groups see these strips too. Otherwise a wall fixture can fill
    // the passage the preceding bank just left behind its last row.
    if (perimeterWalk && room && directed && reserveWork && hostBoxes.length>=2 &&
        (checks.arc || items.every(item=>item.role==='seat'))) {
      const axis=directed.rowX ? 2 : 0, sign=directed.sign;
      const inner=room.position[axis]+sign*(room.size[axis]/2-room.wallThickness);
      const coord=directed.rowX ? zone.z : zone.x;
      const extent=directed.rowX ? depth : width;
      if (sign*(inner-coord)<=extent/2+.01) {
        const across=directed.rowX ? zone.x : zone.z;
        const half=(directed.rowX ? width : depth)/2;
        // Later placements also add the standard .18 m obstacle margin.
        const r=(walkGap-.18)/2, edge=inner-sign*r;
        reserveWork(directed.rowX ? {x:across,z:edge,dx:half,dz:r}
          : {x:edge,z:across,dx:r,dz:half});
      }
    }
    if (short) {
      const count=output.filter(s=>stations.some(c=>c.assetId===s.assetId)).length;
      if (count) notes.push('中型款式不足，安排了 '+count+' 件小型家具，按真实占地统计');
    }
    if (directed && !toward) notes.push('朝向目标位于分区中心，沿长轴从一侧布置');
    if (directed && output.length<requested) notes.push('保留指定朝向和工作位，未转向补位');
    if (checks?.limitRepeats && output.length<requested && items.some(c=>c.spacing)) notes.push('已为同款保留间隔');
    if (output.length < requested) notes.push('主件 ' + output.length + '/' + requested +
      (output.length === limit ? '，已达区域上限' : '，同区可用位置或净空不足'));
    const expected = output.filter(s=>wantsSide(s.assetId)).length * sideCount;
    if (checks?.cadence && (corridor || pairedIsland) && maxBackings>0) {
      const demand = output.filter(s=>shelves.some(b=>b.hosts?.includes(s.assetId))).length;
      const count = backs.filter(s=>shelves.some(b=>b.assetId===s.assetId && b.hosts?.length)).length;
      if (count<Math.min(demand,maxBackings))
        notes.push('配套背件 '+count+'/'+Math.min(demand,maxBackings)+'，已保留工作面与通行净空');
    }
    if (companions.length < expected)
      notes.push('配件 ' + companions.length + '/' + expected +
        (sides.length ? '，保留通行与主体' : '，缺少合适的小件'));
    if (rejected && output.length < requested) notes.push('预留已连通的入口和工作位，放弃可能断路或未能验证的组合');
    if (notes.length) report?.(zone.name + ' ' + notes.join('，') + '。');
    return output.concat(backs, companions, partitions);
  };
  // Try opposing companion slots on the same axis. Since neither member crosses the
  // host or the free flank, the whole group can be tested before reserving any part.
  const sideSlots = (host:FloorBox, hostId:string, yaw:number, count:number, front?:number, opening?:number) => {
    const slots: {item:Furnishing; box:FloorBox; angle:number}[] = [];
    if (!sides.length) return slots;
    const horizontal = Math.abs(Math.sin(yaw)) > Math.SQRT1_2;
    const direction = (horizontal ? Math.sin(yaw) : Math.cos(yaw)) < 0 ? -1 : 1;
    const picked = (item:Furnishing) => usageOf(item)+slots.filter(s=>s.item.assetId===item.assetId).length;
    const scoreSide = (item:Furnishing) => picked(item) + Math.min(2,item.priorUses ?? 0) + (item.role==='seat'?0:1);
    for (const sign of [direction,-direction]) {
      if (slots.length >= count) break;
      const inward = horizontal ? -sign*Math.PI/2 : sign > 0 ? Math.PI : 0;
      for (const item of [...sides].sort((a,b)=>specific(a,b) || scoreSide(a)-scoreSide(b))) {
        if (!compatible(item,hostId) || item.assetId === hostId || seatGroup && (item.role==='seat' || item.role==='detail')) continue;
        if (picked(item) >= (item.remaining ?? Infinity)) continue;
        // Loose, finely detailed accessories need breathing space; leave
        // explicit kits and purposeful rows of chairs alone.
        if (orderedRoom && !item.hosts && item.role==='prop' && (item.detail ?? 0)>=.5 &&
            sides.length>1 && picked(item)>=Math.max(2,Math.ceil(limit/2))) continue;
        // Chairs face the worktop. A freestanding partner faces the aisle on
        // the same frontage, or outward when placed back to back.
        const pairedSeat = pairedTable?.assetId===hostId && item.role==='seat' && item.hosts?.includes(hostId);
        const parallel = pairedSeat && item===longSeat && front!==undefined;
        if (parallel && Math.abs(Math.sin(yaw-front))<=Math.SQRT1_2) continue;
        const cabinetBench = plannedRoom && !parallel && front!==undefined && item.role==='seat' &&
          fronts.some(f=>f.assetId===hostId && f.role==='screen' && f.dimensions[1]>=1.4);
        // An independent bench against a solid back faces the room. Keep
        // the cabinet front for access, and preserve genuine desk pairings.
        const backSeat = cabinetBench && Math.cos(inward-front)>.99;
        const flankSeat=cabinetBench && Math.abs(Math.cos(inward-front))<.01;
        let angle = parallel || flankSeat ? front : backSeat ? (horizontal ? sign*Math.PI/2 : sign>0 ? 0 : Math.PI) : inward;
        if (front!==undefined && item.role!=='seat') {
          const onEnd = Math.abs(Math.sin(yaw-front)) > Math.SQRT1_2;
          angle = onEnd ? front : horizontal ? sign*Math.PI/2 : sign>0 ? 0 : Math.PI;
        }
        if (item.fixed && angle !== 0) continue;
        const [w,h,d] = item.dimensions;
        const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
        const dx = (w*c + d*s)/2, dz = (w*s + d*c)/2;
        const overhang = horizontal ? dz-host.dz : dx-host.dx;
        // A named case at the short end of a bench can be a little deeper
        // than the seat. Its entire footprint must still clear the aisle.
        const endCase = checks?.cadence && front!==undefined && Math.abs(Math.sin(yaw-front))>Math.SQRT1_2 &&
          item.role!=='seat' && item.hosts?.includes(hostId) && fronts.some(c=>c.assetId===hostId && c.role==='seat');
        if (!parallel && overhang > (pairedSeat ? .85 : endCase ? .2 : 0)) continue;
        // A tall working face does not function like a dining table.
        // Keep a usable strip between it and a second case or a bench.
        const working = !backSeat && plannedRoom && front!==undefined && Math.abs(Math.sin(yaw-front))<.01 &&
          fronts.some(f=>f.assetId===hostId && (f.role==='screen' || f.role==='host') &&
            (h>=1.2 && f.dimensions[1]>=1.2 || item.role==='seat' && f.dimensions[1]>=1.4));
        const gap=working ? 1.3 : .24;
        let x = host.x + (horizontal ? sign*(host.dx+dx+gap) : 0);
        let z = host.z + (horizontal ? 0 : sign*(host.dz+dz+gap));
        if (backSeat && !clear(x+(horizontal ? sign*(dx+.65) : 0),z+(horizontal ? 0 : sign*(dz+.65)),
          .55,.55,MANDUCK_STANDING.height,'approach')) continue;
        if (working) {
          const cx=horizontal ? host.x+sign*(host.dx+gap/2) : host.x;
          const cz=horizontal ? host.z : host.z+sign*(host.dz+gap/2);
          if (!clear(cx,cz,horizontal ? gap/2 : Math.min(host.dx,dx),
            horizontal ? Math.min(host.dz,dz) : gap/2,MANDUCK_STANDING.height,'approach')) continue;
        }
        if (flankSeat && !clear(x+Math.sin(angle)*((horizontal?dz:dx)+.65),
          z+Math.cos(angle)*((horizontal?dz:dx)+.65),.55,.55,MANDUCK_STANDING.height,'approach')) continue;
        if (opening!==undefined && item.role==='seat') {
          // A chair facing the solid back cannot serve this counter.
          if (sign!==direction) continue;
          const half = horizontal ? dz : dx;
          const shift = Math.max(0,half+.6-Math.abs(opening));
          if (shift+half > (horizontal ? host.dz : host.dx)) continue;
          const offset = opening<0 ? shift : -shift;
          if (horizontal) z-=direction*offset;
          else x+=direction*offset;
        }
        // The first side is still tentative and isn't in the occupied list yet.
        if (item.spacing && slots.some(p => p.item.assetId === item.assetId &&
            Math.hypot(p.box.x - x, p.box.z - z) < item.spacing!)) continue;
        if (avoidRepeat(item,x,z) || !clear(x,z,dx,dz,h,street?'singleRow':'normal') || Math.abs(floor(x,z)-floor(host.x,host.z)) > .25) continue;
        slots.push({item, box:{x,z,dx,dz},angle});
        break;
      }
    }
    return slots;
  };
  const placePortals = () => {
    // Use the zone's own eligible scenery as jambs. The approach is reserved
    // independently, so a missing screen cannot erase the planned passage.
    for (const link of portals) {
      if (link.a !== zone.id || link.edge === 'open') continue;
      const screens = valid.filter(c => c.role === 'screen' && !c.companion && !c.hosts && !c.signature &&
        c.dimensions[1] >= 1.55 && c.dimensions[2] <= 1.75 && c.dimensions[0] >= 1 &&
        (c.portalOnly || c.backing || items.includes(c) ||
          (zone.target[0] > 0 && c.dimensions[0]*c.dimensions[2] >= .75 && c.dimensions[0]*c.dimensions[2] < 4)));
      const { alongX, facing, center, radius, start, end } = link;
      const yaw = alongX ? (facing === 1 ? Math.PI : 0) : -facing*Math.PI/2;
      const flanks = link.edge === 'door' ? [-1,1] : [end-center >= center-start ? 1 : -1];
      let placed = 0;
      for (const flank of flanks) {
        screens.sort((a,b) => Number(!!b.portalOnly)-Number(!!a.portalOnly) || preference(a)-preference(b));
        // Preserve the aperture while trying nearby stretches clear of a crossing,
        // a spawn or a turn. A single screen can switch sides, a doorway cannot.
        const sides = link.edge === 'screen' ? [flank,-flank] : [flank];
        search: for (const side of sides) for (const item of screens) {
          if (!item.portalOnly && (item.backing ? backs.length >= maxBackings : output.length >= limit)) continue;
          if (item.fixed && yaw !== 0) continue;
          const [w,h,d] = item.dimensions;
          // On short links spend less on the decorative reveal. Neither the
          // planned aperture nor any actual route may become narrower.
          const reveal = plannedRoom && link.edge==='door'
            ? Math.min(.24,Math.max(.04,(end-start)/2-radius-w-.08)) : .24;
          for (const offset of [0,.4,.8,1.2,1.6,2,2.4]) {
            const u = center + side*(radius + reveal + offset + w/2);
            if (u-w/2 < start || u+w/2 > end) break;
            for (const inset of [.1,.55]) {
              const v = link.axis - facing*(link.gap/2 + d/2 + inset);
              const b = alongX ? {x:u,z:v,dx:w/2,dz:d/2} : {x:v,z:u,dx:d/2,dz:w/2};
              if (repeatsDetail(item,b.x,b.z) || !clear(b.x,b.z,b.dx,b.dz,h,'portal') || !admit([b])) continue;
              add(item,b,yaw);
              // Continue one module at most, never filling more than half the edge.
              // Only this neighbour may touch. All other setbacks remain in force.
              if (link.edge === 'screen' && item.portalOnly && end-start >= 4*w && usageOf(item) < (item.remaining ?? Infinity)) {
                const next = alongX ? {...b,x:b.x+side*w} : {...b,z:b.z+side*w};
                if (u+side*w >= start+w/2 && u+side*w <= end-w/2 &&
                  clear(next.x,next.z,next.dx,next.dz,h,'portal',b) && admit([next])) add(item,next,yaw);
              }
              placed++;
              break search;
            }
          }
        }
      }
      if (placed<flanks.length) notes.push('通往 '+link.b+' 的隔断实放 '+placed+'/'+flanks.length+'，缺少适配的屏风或安全位置');
    }
  };
  // Compare complete stations against all previous districts. Members of
  // the same set may sit together, including the chairs and rear display.
  const tooClose=(parts:FloorBox[],clearance:number)=>parts.some(part=>
    occupied.some(b=>!b.access && (b.ceiling===undefined || b.ceiling<=zone.y+.1) &&
      !checks?.workAreas?.includes(b) && b.dx+b.dz>=.6 &&
      Math.hypot(Math.max(0,Math.abs(part.x-b.x)-part.dx-b.dx),
        Math.max(0,Math.abs(part.z-b.z)-part.dz-b.dz))<clearance));
  if (grove && checks?.grove) {
    const spans=items.map(i=>Math.max(i.dimensions[0],i.dimensions[2])).sort((a,b)=>a-b);
    const picks=groveSites(zone, checks.grove, seed, spans[Math.floor(spans.length/2)]);
    // Spread crowns across the still available land, not just within the
    // current species. Keep designed avenues on their authored path.
    const scatter=checks.grove.scatter;
    // A repeated scatter on a lawn shares the crown budget with existing
    // trees. Production stands and explicit avenues keep their own cadence.
    const managed=/采摘|种植|果林|果园|苗圃|林地|树丛|森林|密林|树林|种苗|林场|orchard|forest|nursery|plantation/i.test(zone.name);
    const local=occupied.filter(b=>b.crown && Math.abs(b.x-zone.x)<width/2 && Math.abs(b.z-zone.z)<depth/2);
    const shadeLimit=!managed && items.every(i=>i.repeatable && i.dimensions[1]>=2)
      ? Math.min(limit,Math.max(0,Math.ceil(width*depth/62)-local.length)) : limit;
    if(shadeLimit<limit) notes.push('同一片散植区已有树冠计入遮荫密度，保留活动空间');
    const surfaces=map.visualSemantics.zones.filter(z=>z.region && z.intensity>.4 &&
      (z.tags.includes('soil') || z.tags.includes('paving') || z.tags.includes('grass')));
    // Position by the visible ground, not only the invisible chase guides.
    const paths=surfaces.filter(s=>s.region?.kind==='path' && s.region.width>=1);
    const hard=surfaces.filter(s=>s.region?.kind==='polygon' && (s.tags.includes('paving') || s.tags.includes('soil')));
    const candidates=picks.filter(p=>!scatter || !paths.some(s=>visualZoneWeight(s,p.x,p.z,.2)>.15));
    const open=new Set(candidates.filter(p=>!hard.some(s=>visualZoneWeight(s,p.x,p.z,.1)>.5)));
    const clearance=(p:typeof picks[number])=>{
      let score=Math.min(map.box.size[0]/2-Math.abs(p.x),map.box.size[2]/2-Math.abs(p.z),10);
      for (const b of occupied) if (b.ceiling===undefined && b.dx+b.dz>=1.2)
        score=Math.min(score,Math.hypot(Math.max(0,Math.abs(p.x-b.x)-b.dx),Math.max(0,Math.abs(p.z-b.z)-b.dz)));
      const edge=Math.min(map.box.size[0]/2-Math.abs(p.x),map.box.size[2]/2-Math.abs(p.z));
      let nearest=12;
      for(const b of occupied) if (b.crown) nearest=Math.min(nearest,Math.hypot(p.x-b.x,p.z-b.z));
      return Math.min(score,6)*.6 + Math.min(edge,12)*.42 + nearest*.62 + (open.has(p)?7:0);
    };
    // Keep the authored path's rhythm. Within a pocket, prefer the bank
    // that faces inwards and is not already backed by a wall of foliage.
    if (!scatter && !managed) {
      for (const p of candidates) {
        const edge=Math.min(map.box.size[0]/2-Math.abs(p.x),map.box.size[2]/2-Math.abs(p.z));
        p.rank+=Math.max(0,8-edge)*.65;
      }
      candidates.sort((a,b)=>a.rank-b.rank);
    }
    let placed=-1;
    while (candidates.length && output.length<shadeLimit) {
      if (scatter && placed!==output.length) {
        placed=output.length;
        for(const p of candidates) p.rank=clearance(p);
        candidates.sort((a,b)=>b.rank-a.rank);
      }
      const {x,z,rotationY}=candidates.shift()!;
      for (const item of [...items].sort(candidateOrder)) {
        if (repeatsDetail(item,x,z)) continue;
        const yaw=item.fixed ? 0 : rotationY, c=Math.abs(Math.cos(yaw)),s=Math.abs(Math.sin(yaw));
        const [w,h,d]=item.dimensions;
        const body={x,z,dx:(w*c+d*s)/2,dz:(w*s+d*c)/2};
        if (!clear(x,z,body.dx,body.dz,h,'normal',undefined,!!item.trunk)) continue;
        // When two crowns back onto the perimeter the wall already closes
        // one side. Leave a full cross-aisle between them. Keep authored rows.
        const boundary=(a:FloorBox)=>Math.min(map.box.size[0]/2-Math.abs(a.x)-a.dx,
          map.box.size[2]/2-Math.abs(a.z)-a.dz)<5;
        const rim=scatter && boundary(body);
        if (item.repeatable && occupied.some(b=>b.crown &&
            Math.hypot(Math.max(0,Math.abs(x-b.x)-body.dx-b.dx),Math.max(0,Math.abs(z-b.z)-body.dz-b.dz))<
            (rim && boundary(b) ? 3 : 1.12))) continue;
        if (item.trunk && !groveGround(item.trunk,x,z,yaw,floor)) continue;
        if (sight && spawn && h>=1.25 && crossesFloorBox(x,z,body.dx+.35,body.dz+.35,spawn,sight.end)) continue;
        if (!admit([body])) continue;
        add(item,body,yaw);
        break;
      }
    }
    if (output.length < shadeLimit) notes.push('林带可用空间不足，保留运动面和足够的树冠间距');
    return finish();
  }
  // Rank rows between compatible activity edges before trying loose goods.
  const field = !street && (rowsOnly || fieldRow(zone.name));
  if(paced && !directed && field && (rowsOnly || fronts.some(i=>i.planting))){
    const units=fronts.filter(i=>i.planting && (i.remaining??1)>0);
    let longest=0;
    let direction:number|undefined;
    const usedRows:number[]=[];
    for(let pass=0;pass<Math.min(8,limit)&&output.length<limit;pass++){
      let best:{item:Furnishing;boxes:FloorBox[];yaw:number;weight:number}|undefined;
      for(const item of units.slice().sort(candidateOrder).filter(available).slice(0,6)){
        const [w,h,d]=item.dimensions;
        const stock=Math.min(Math.max(w,d)<=1.45 ? 6 : 4,limit-output.length,
          rowStock?.[footprintClass(w,d)] ?? Infinity,(item.remaining??Infinity)-usageOf(item));
        if(stock<2 || usageOf(item)>0)continue;
        for(const {yaw,points} of plantingRows(zone,item)){
          const angle=(yaw===0)===(w>=d)?0:1;
          if(direction!==undefined && direction!==angle)continue;
          const dx=(yaw?d:w)*.5,dz=(yaw?w:d)*.5;
          let row:FloorBox[]=[];
          const run=()=>{
            if(row.length>=2) {
              const centre=Math.min(...row.map(b=>Math.hypot(b.x,b.z)));
              const familiar=usedRows.includes(yaw);
              const weight=2.3*row.length+(item.signature&&!usageOf(item)?8:0)+(familiar?2:0)
                -Math.min(6,usageOf(item))*1.7 - centre*.31;
              if(!best||weight>best.weight) best={item,yaw,weight,boxes:row};
            }
            row=[];
          };
          for(const [x,z] of points){
            const block= !clear(x,z,dx,dz,h,'singleRow') || repeatsDetail(item,x,z)
              || sight && spawn && h>=1.25 && crossesFloorBox(x,z,dx+.35,dz+.35,spawn,sight.end);
            if(block || row.length && Math.abs(floor(x,z)-floor(row[row.length-1].x,row[row.length-1].z))>Math.max(.38,(Math.min(w,d)+1.2)*.28))run();
            if(!block)row.push({x,z,dx,dz});
            if(row.length>=stock)run();
          }
          run();
        }
      }
      if(!best || !admit(best.boxes)) break;
      const [a,,b]=best.item.dimensions;
      if (rowStock) rowStock[footprintClass(a,b)]-=best.boxes.length;
      direction=(best.yaw===0)===(a>=b)?0:1;
      for (const box of best.boxes) {
        add(best.item,box,best.yaw);
        // Reserve room between rows without testing a fictitious larger model on a slope.
        const gap={...box, dx:box.dx+(direction===0?1.06:0), dz:box.dz+(direction===1?1.06:0)};
        workspaces.push(gap);
        reserveWork?.(gap);
      }
      usedRows.push(best.yaw);
      longest=Math.max(longest,best.boxes.length);
    }
    if (longest || rowsOnly) {
      notes.push(longest ? '沿共同轴线安排 '+usedRows.length+' 排，单排最多 '+longest+' 件' : '未容下完整一排，保持空位');
      return finish();
    }
  }
  // Set the frontage from the pavement, not the centre of the zone.
  // Explicit street bindings win. An ordinary work bay with its own
  // canopy must not inherit a street just because a chase route passes by.
  if(paced && !directed && !field && corridor && (street || checks?.along)){
    const along = checks?.along;
    const streets = map.visualSemantics.zones.flatMap(z => {
      if (!z.region || z.intensity<=0 || !z.tags.some(t=>t==='paving'||t==='soil')) return [];
      if (along && z.id!==along && z.id!=='code:'+along.toLowerCase() && z.id!=='code:route:'+along &&
          !(network && z.id.startsWith('code:crosswalk-'))) return [];
      if (z.region.kind==='path') return streetAxes(z.region.points,z.region.width);
      return street && along && z.region.kind==='polygon' ? surfaceAxes(z.region.points) : [];
    });
    const axes = streets.length ? streets : lanes.flatMap((l,i) => {
      const g = map.guides[i];
      return g && (along ? g.id===along : g.id!=='cut') ? streetAxes(l.line,l.radius*2) : [];
    });
    const sorted=(axis:number)=>items.map(a=>a.dimensions[axis]).sort((a,b)=>a-b)[Math.floor(items.length/2)];
    const kitWidth = checks?.streetPhase && sides.length
      ? Math.min(...sides.map(s=>Math.min(s.dimensions[0],s.dimensions[2])))+.25 : 0;
    const pitch = Math.max(2.5, sorted(0) + kitWidth + 1.55), frontageDepth = sorted(2);
    let staggered = false;
    let alternate = false;
    function* rows() {
      const first=streetFronts(zone, axes, pitch, frontageDepth,false,checks?.streetPhase);
      if(portals.length) {
        const order=first.map(site=>({site,value:handoffScore(zone,portals,
          {...site,dx:frontageDepth/2,dz:frontageDepth/2},occupied)}));
        const start=order.sort((a,b)=>b.value-a.value)[0];
        if(start?.value) yield start.site;
        yield* first.filter(site=>!start?.value || site!==start.site);
      } else yield* first;
      if (street && network && checks?.limitRepeats && checks.streetPhase && output.length<limit) {
        // A corner, customer or entrance can consume one of the pitch samples.
        // Slide whole kits along this same kerb before considering a side street.
        for(const phase of [0,-checks.streetPhase,2*checks.streetPhase])
          yield* streetFronts(zone,axes,pitch,frontageDepth,false,phase);
      }
      // Shift a whole line towards its own pavement only when the original
      // setback fitted nothing. Never thread extra shops between existing ones.
      if (street && !output.length) yield* streetFronts(zone, axes, pitch, frontageDepth,true,checks?.streetPhase);
      // For a generated street with a saturated frontage keep the entire
      // module inside its original district and facing another painted walk.
      // Never reinterpret a named guide if it did not resolve.
      if (network && street && along && streets.length && checks?.streetPhase && checks.limitRepeats) {
        const others=walks.flatMap(z=>z.region?.kind==='path' && z.id!==along &&
          z.id!=='code:'+along.toLowerCase() && z.id!=='code:route:'+along && !z.id.startsWith('code:crosswalk-')
          ? streetAxes(z.region.points,z.region.width) : []);
        const start=output.length;
        yield* streetFronts(zone,others,pitch,frontageDepth,false,checks.streetPhase);
        alternate=output.length>start;
      }
      // A narrow shop can trade length for depth. Try a whole wider module
      // with a portable cabinet just behind one end, never a shifted wall.
      if (!street || output.length || items.length !== 1 || !items[0].series) return;
      const movable = shelves.filter(p=>!p.fixed && p.role==='host' && p.hosts?.includes(items[0].assetId));
      if (!movable.length) return;
      staggered = true;
      const extra = Math.max(...movable.map(p=>p.dimensions[0])) + .24;
      for (const row of streetFronts(zone, axes, pitch + extra, frontageDepth,true,checks?.streetPhase)) {
        yield {...row, x:row.x-Math.cos(row.yaw)*extra/2, z:row.z+Math.sin(row.yaw)*extra/2};
      }
    }
    const candidatesFor = (part:'side'|'back',id:string) => candidates.some(v=>
      (part==='side'?v.companion:v.backing) && v.hosts?.includes(id));
    for(const {x,z,yaw} of rows()) {
      if(output.length>=limit)break;
      const c=Math.abs(Math.cos(yaw)),s=Math.abs(Math.sin(yaw));
      const footprint=(part:Furnishing,cx=x,cz=z)=>({
        x:cx,z:cz,dx:(part.dimensions[0]*c+part.dimensions[2]*s)/2,dz:(part.dimensions[0]*s+part.dimensions[2]*c)/2
      });
      for(const item of [...items].sort(candidateOrder)){
        if(item.fixed&&yaw!==0 || repeatsDetail(item,x,z))continue;
        const host=footprint(item);
        if(!clear(x,z,host.dx,host.dz,item.dimensions[1],'singleRow'))continue;
        if(sight && spawn && item.dimensions[1]>=1.25 && crossesFloorBox(x,z,host.dx+.35,host.dz+.35,spawn,sight.end))continue;
        const candidates=backs.length<maxBackings ? shelves.filter(s=>compatible(s,item.assetId)&&available(s)) : [];
        const backsAt=candidates.sort(candidateOrder).flatMap(p=>{
          if(p.fixed&&yaw!==0 || item.assetId===p.assetId)return [];
          if (staggered && (p.fixed || p.role!=='host' || !p.hosts?.includes(item.assetId))) return [];
          const back=footprint(p);
          // Rotation expands both axis-aligned collision boxes. Reserve the
          // working aisle in the same frame as the standing-player checks.
          const separation=Math.min((host.dx+back.dx+1.2)/Math.max(s,.001),
            (host.dz+back.dz+1.2)/Math.max(c,.001));
          const depth=(item.dimensions[2]+p.dimensions[2])/2;
          const d=staggered ? depth-.24 : Math.max(depth+1.4,separation);
          const offset=staggered ? (item.dimensions[0]+p.dimensions[0])/2+.24 : 0;
          const b=footprint(p,x-Math.sin(yaw)*d+Math.cos(yaw)*offset,z-Math.cos(yaw)*d-Math.sin(yaw)*offset);
          if(Math.abs(b.x-x)<b.dx+host.dx && Math.abs(b.z-z)<b.dz+host.dz ||
            avoidRepeat(p,b.x,b.z) || Math.abs(floor(b.x,b.z)-floor(x,z))>.25 ||
            !clear(b.x,b.z,b.dx,b.dz,p.dimensions[1],'singleRow')) return [];
          return [{part:p,b}];
        });
        const shelf=backsAt[0];
        const slot=sideSlots(host,item.assetId,yaw+Math.PI/2,staggered ? 2 : 1,yaw).find(partner=>
          !shelf || Math.abs(partner.box.x-shelf.b.x)>=partner.box.dx+shelf.b.dx+.18 ||
          Math.abs(partner.box.z-shelf.b.z)>=partner.box.dz+shelf.b.dz+.18);
        if ((!slot && candidatesFor('side',item.assetId)) || (!shelf && candidatesFor('back',item.assetId))) continue;
        // Leave a player-sized bay on the street-facing side, also on diagonal frontages.
        const distance = Math.min((host.dx+.66)/Math.max(s,.001),(host.dz+.66)/Math.max(c,.001));
        const work={x:x+Math.sin(yaw)*distance,z:z+Math.cos(yaw)*distance,dx:.6,dz:.6};
        const bodies=[host,...(shelf?[shelf.b]:[]),...(slot?[slot.box]:[])];
        if (bodies.some(b=>Math.abs(work.x-b.x)<b.dx+.6 && Math.abs(work.z-b.z)<b.dz+.6) ||
          !clear(work.x,work.z,.6,.6,1.8,'approach')) continue;
        if(checks?.limitRepeats && tooClose(bodies,1.25))continue;
        if(!admit(bodies,[work]))continue;
        workspaces.push(work);
        reserveWork?.({...work});
        add(item,host,yaw);
        if(shelf)add(shelf.part,shelf.b,yaw);
        if(slot)add(slot.item,slot.box,slot.angle);
        break;
      }
    }
    if (street || output.length) {
      if (alternate) notes.push('原临街面不足，整组改向同区另一条实铺路，保留通行面');
      if (staggered && output.length) notes.push('整排后柜错开半步放在摊位侧后方，保留街面和配件');
      if(output.length < requested) notes.push(axes.length ? '沿街门面或操作位不足，未拆散其余整组设施' : '找不到对应街段，未散放设施');
      return finish();
    }
  }

  const district = paced && (corridor || !/树林|林间|树丛|林带|野花|草坡|花海|芦苇|荒野|雪坡|雪道|林地|山林|山脊|山谷|林缘|密林|forest|grove|riverbank|trail/i.test(zone.name));
  if (orderedRoom || (directed || district) && pattern !== 'wall') {
    // A partition offered for this doorway is not another wall of cabinets.
    // Explicit pairs can still ask for this part as their working backdrop.
    const backRow = shelves.filter(c=>c.hosts || !valid.some(j=>j.portalOnly && j.assetId===c.assetId));
    // An indoor group has one local frontage. The long axis holds the members
    // of each row; the other axis separates rows and their clear working sides.
    // Try whole stations before falling back to hosts with fewer accessories.
    const island = pattern === 'island';
    const pool = [...items,...stations];
    const upright = (item:Furnishing) => {
      const [w,h,d] = item.dimensions;
      return plannedRoom && corridor && h>=1.7 && w>=1.4 && d<=1.9;
    };
    // A shallow divider may be offered both as a primary and as the back
    // of a desk. Count the actual pieces across both roles in this district.
    const sharedScreens = new Set(stations.filter(c=>upright(c) && backRow.some(b=>b.assetId===c.assetId))
      .map(c=>c.assetId));
    const repeatedPanel = (item:Furnishing,b:FloorBox) => {
      if (!upright(item) || item.spacing===0 || item.signature) return false;
      if (sharedScreens.has(item.assetId) && usageOf(item)>=Math.max(3,Math.ceil(limit/6))) return true;
      if (!item.backing && !stations.includes(item) && pool.length<3) return false;
      const near = (s:Site) => s.assetId===item.assetId && Math.hypot(s.position[0]-b.x,s.position[1]-b.z)<5.4;
      return backs.some(near) || output.some(near);
    };
    const lead = pool.find(c=>c.signature);
    const series = lead?.series && !around;
    // A service counter faces a customer area, not a stage. Keep the working
    // space and its paired back wall together when a whole run has a target.
    const service = checks?.cadence && directed && pattern==='stall' ? directed : undefined;
    const legal=(b:FloorBox,height:number,work:boolean)=>clear(b.x,b.z,b.dx,b.dz,height,work?'approach':'singleRow');
    // A mixed bank has no signature module. Reserve a single safe envelope
    // and assign the actual, unscaled seats before committing any work strips.
    if (plannedRoom && checks?.cadence && checks.explicitCount && checks.arc && target &&
        pattern==='aisle' && !lead && !sides.length && !shelves.length && pool.length>0 &&
        pool.every(s=>s.role==='seat' && !s.fixed && !s.hosts && !s.series && !large.includes(s))) {
      const size=(i:number)=>Math.max(...pool.map(s=>s.dimensions[i]));
      // For a measured bank, stationBudget already charged the largest module.
      // Do not cap the actual mixed seats again at the early medium estimate.
      const capacity=Math.min(64, requested, zone.target[0]+Math.max(0,mediumCap-existing));
      const picked:Furnishing[]=[];
      const bank=fanBlock(zone,[size(0),size(1),size(2)],capacity,target,legal,(bodies,work)=>{
        const left={small:zone.target[0], medium:capacity, large:0};
        const stock=(s:Furnishing)=>footprintClass(s.dimensions[0],s.dimensions[2]);
        const count=new Map<string,number>();
        const used=(s:Furnishing)=>count.get(s.assetId)??0;
        picked.length=0;
        for(const {x,z} of bodies) {
          const options=pool.filter(s=>{
            if(!left[stock(s)] || used(s)>=(s.remaining??Infinity) || avoidRepeat(s,x,z)) return false;
            const detailed=!s.repeatable && s.spacing!==0 && (s.detail??0)>=.25;
            const gap=Math.max(s.spacing??0,detailed ? 5.4 : 0);
            return !picked.some((p,i)=>p.assetId===s.assetId && Math.hypot(bodies[i].x-x,bodies[i].z-z)<gap);
          });
          if(!options.length) return false;
          const choice=options.sort((a,b)=>used(a)-used(b) || preference(a)-preference(b))[0];
          picked.push(choice);
          count.set(choice.assetId,used(choice)+1);
          left[stock(choice)]--;
        }
        return admit(bodies,work);
      });
      if(bank) {
        bank.seats.forEach((b,i)=>add(picked[i],b,b.yaw));
        for(const w of bank.work) {workspaces.push(w); reserveWork?.(w);}
        placePortals();
        notes.push('混合弧排 '+bank.rows+' 排、'+bank.seats.length+' 组，按各款实际占地计数');
        return finish();
      }
      notes.push('混合弧排无法保留整排工作位，改试朝向目标的短排');
    }
    if (directed && series && !service && !large.includes(lead) && limit >= 4) {
      const yaw = alongX ? (directed.sign > 0 ? Math.PI : 0) : -directed.sign * Math.PI / 2;
      const assigned = sides.filter(s => s.role === 'seat' && s.hosts?.includes(lead.assetId));
      const chair = assigned.find(s => (!s.fixed || yaw === 0) && s.assetId !== lead.assetId &&
        (s.remaining ?? Infinity) >= 4 && !fronts.some(f => f.assetId === s.assetId));
      const [w,h,d] = lead.dimensions;
      const [cw,ch,cd] = chair?.dimensions ?? [0,0,0];
      const extra = chair ? cd + .24 : 0;
      // Project a desk and its rear seat as a single footprint. The free
      // aisle belongs to the pair. Splitting it afterwards cannot occupy it.
      const fixed = lead.fixed || chair?.fixed;
      const dimensions:Vec3=[Math.max(w,cw),Math.max(h,ch),d+extra];
      const count=Math.min(limit,lead.remaining??limit,chair?.remaining??limit);
      const missing=assigned.length && !chair;
      // Keep a broad shallow audience in front of its focus. When only
      // extreme side seats fit, keep a shorter frontal bank instead.
      const frontView=(b:FloorBox,height:number,work:boolean)=>{
        if (!work && target && paced && lead.role==='seat') {
          const forward=(alongX ? b.z-target[1] : b.x-target[0])*directed.sign;
          const side=Math.abs(alongX ? b.x-target[0] : b.z-target[1]);
          if (side>forward*1.42) return false;
        }
        return legal(b,height,work);
      };
      const fan=checks?.arc && target && !fixed && !missing
        ? fanBlock(zone,dimensions,count,target,frontView,admit) : undefined;
      if (checks?.arc && !fan) notes.push('弧形组无法完整落位，保留朝向改试直排');
      const block=fan ?? ((lead.fixed && yaw !== 0 || missing) ? undefined :
        seatingBlock(zone,dimensions,count,directed,checks?.arc ? frontView : legal,admit));
      if (block) {
        for (const b of block.seats) {
          const angle='yaw' in b && typeof b.yaw==='number' ? b.yaw : yaw;
          const sn=fan ? Math.sin(angle) : alongX ? 0 : -directed.sign;
          const cs=fan ? Math.cos(angle) : alongX ? -directed.sign : 0;
          const part=(offset:number,width:number,depth:number):FloorBox=>({
            x:b.x+sn*offset,z:b.z+cs*offset,
            dx:(Math.abs(cs)*width+Math.abs(sn)*depth)/2,
            dz:(Math.abs(sn)*width+Math.abs(cs)*depth)/2
          });
          add(lead,part(extra/2,w,d),angle);
          if (chair) add(chair,part(-(d+.24)/2,cw,cd),angle);
        }
        for (const w of block.work) { workspaces.push(w); reserveWork?.(w); }
        if (!chair && sides.length) for (const b of block.seats) {
          const angle='yaw' in b && typeof b.yaw==='number' ? b.yaw : yaw;
          const slot = sideSlots(b,lead.assetId,angle+Math.PI/2,1,angle)[0];
          if (slot && admit([slot.box])) add(slot.item,slot.box,slot.angle);
        }
        placePortals();
        const tapered = block.rows * block.columns !== block.seats.length;
        if (output.length<requested || tapered) notes.push('整组朝向目标，保留 '+block.rows+
          (tapered ? ' 排、最宽 '+block.columns+' 列，边排对称收短，共 '+block.seats.length+' 组' : ' 排 × '+block.columns+' 列')+'和排间通道');
        return finish();
      }
      notes.push('未找到能连通的多排多列整块位置，改试短排');
    }
    const metric = (i:number) => series ? lead.dimensions[i] :
      items.map(c=>c.dimensions[i]).sort((a,b)=>a-b)[Math.floor(items.length/2)];
    const workGap = checks?.cadence ? 1.85 : 1.35;
    // Recess the whole counter line by the depth of its shared entrance.
    // The handoff strip must remain on this side of the crossing.
    const serviceInset = 1.45 + (service ? Math.max(0, ...portals.filter(p =>
      p.alongX===service.rowX && (p.axis-(p.alongX?zone.z:zone.x))*service.sign<0)
      .map(p=>p.alongX ? p.opening.dz : p.opening.dx)) : 0);
    const independent = checks?.cadence && !around && !service && !rowsOnly && !grove;
    const pitch = metric(0) + (independent ? 2 : service || island && !series ? 1.75 : .95);
    const rowDepth = metric(2);
    const bays = district && !directed && !around ? occupied.filter(b => b.canopy) : [];
    const frontage = plannedRoom && room ? indoorFrontage(room) : district ? (b:FloorBox) => {
      const r=Math.hypot(b.x,b.z);
      const active=output.filter(s=>Math.hypot(b.x-s.position[0],b.z-s.position[1])<pitch*2.6);
      const aligned=active.some(s=>Math.abs(b.x-s.position[0])<.05 || Math.abs(b.z-s.position[1])<.05);
      // Work bays belong to the activity that commissioned the roof. Give
      // an empty span first choice; all of the usual admission tests apply.
      const bay = bays.find(p => Math.abs(p.x-b.x)+b.dx <= p.dx && Math.abs(p.z-b.z)+b.dz <= p.dz);
      const used = bay && output.some(({position:[x,z]}) => Math.abs(bay.x-x) < bay.dx && Math.abs(bay.z-z) < bay.dz);
      return (bay ? used ? 4 : 9 : 0) + (aligned?2.5:0) - .20*r - (output.length && !active.length?1.65:0);
    } : undefined;
    const stationRows = (axis:boolean, coarse:boolean, primary?:Furnishing): StationRow[] => {
      if (around) return islandRows(zone,around,pitch,rowDepth,coarse);
      const U = (axis ? width : depth)/2, V = (axis ? depth : width)/2;
      const offset = Math.min(V-rowDepth/2-.38, Math.max(rowDepth/2+1.12,V*(corridor ? .35 : .48)));
      const lines = [offset,-offset,0];
      if (series && coarse && !primary?.fixed && !large.includes(primary ?? lead)) {
        const rows = Math.max(1, Math.floor((V*2-.5)/(rowDepth+1.65)));
        const step = (V*2-.5)/rows;
        lines.splice(0,lines.length,...Array.from({length:rows},(_,i)=>(i-(rows-1)/2)*step));
      }
      if (plannedRoom && coarse) {
        // In a shallow bay a through aisle can leave exactly one row
        // between itself and a solid wall. Test the actual wall face,
        // never the edge of an internal district or a reserved rear walk.
        if (!perimeterWalk && !decks && room && directed && series && axis===directed.rowX && lead &&
            !shelves.length && (pattern==='aisle' && (lead.role==='seat' || lead.standing) && !sides.length ||
              service && lead.role==='host')) {
          const dim=axis?2:0, sign=directed.sign;
          const wall=room.position[dim]+sign*(room.size[dim]/2-room.wallThickness);
          const edge=wall-(axis?zone.z:zone.x);
          const d=lead.dimensions[2];
          if (Math.abs(edge)<=V+.01 && Math.abs(edge)>d/2+.08)
            lines.unshift(edge-sign*(d/2+.08));
        }
        // The generic row pitch knows nothing about the depth of this kit.
        // Try aligning its back to the outer edge while drawing the front in.
        const addLine=(v:number)=>{
          if (v>.01 && !lines.some(t=>Math.abs(t-v)<.05)) lines.push(v,-v);
        };
        for (const host of primary ? [primary] : pool) {
          if (lines.length>=17) break;
          if (large.includes(host)) addLine(V-host.dimensions[2]/2-.4);
          if ((corridor || pairedIsland) && backs.length<maxBackings) for (const back of backRow) {
            if (allowedBack(back,host.assetId)) addLine(V-host.dimensions[2]/2-workGap-back.dimensions[2]-.4);
          }
        }
      }
      for (let v=V-rowDepth/2-.34; v>.3 && !(series && coarse); v-=coarse ? rowDepth+1.8 : .7) {
        if (!lines.some(t=>Math.abs(t-v)<.22)) lines.push(v,-v);
      }
      if (service && coarse && Math.abs(service.toward)>=V) {
        const front=V-rowDepth/2-serviceInset;
        if (front>0) lines.unshift(-service.sign*front);
      }
      const step = coarse ? pitch : Math.max(.55,U/30);
      const columns = Math.max(1, Math.min(60, Math.floor((2*U+.1)/step)));
      const sites = Array.from({length:columns}, (_,i)=>(i-(columns-1)/2)*step)
        .sort((a,b)=>Math.abs(a)-Math.abs(b));
      if (perimeterWalk && room && coarse) {
        // Offer positions exactly on the inside edge of the walk as well
        // as the regular grid. Keep local routes and the complete kit checks.
        const offer=(points:number[],coord:0|2,extent:number,half:number,gap=walkGap+.01)=>{
          const centre=room.position[coord]-(coord===0 ? zone.x : zone.z);
          const span=room.size[coord]/2-room.wallThickness-gap-extent/2;
          for (const v of [centre-span,centre+span]) if (Math.abs(v)+extent/2<=half &&
              !points.some(p=>Math.abs(p-v)<.05)) points.push(v);
        };
        offer(lines,axis?2:0,rowDepth,V);
        if(pairedTable && !longSeat) for(const seat of sides) if(seat.role==='seat' && compatible(seat,pairedTable.assetId))
          offer(lines,axis?2:0,rowDepth,V,walkGap+.25+seat.dimensions[2]);
        if (fittedRow) offer(lines,axis?2:0,rowDepth,V,.1);
        offer(sites,axis?0:2,metric(0),U);
      }
      // Intersecting routes can leave a usable pocket inside the hall while
      // the first row only fits against an outer wall. Probe the centre and
      // four sides of a possible central spawn, with the same access tests.
      const rows:StationRow[] = [];
      if (service && coarse && series && Math.abs(service.toward)>=V &&
          lanes.some(l=>l.line.some((p,i)=>i>0 && crossesFloorBox(zone.x,zone.z,width/2,depth/2,l.line[i-1],p)))) {
        // A diagonal crossing often cuts every slot of a centre-aligned grid.
        // Slide the row along its frontage before opening another row behind it.
        const span=U-lead.dimensions[0]/2-.35;
        if (span>0) {
          const columns:number[]=[];
          const step=Math.max(.5,span/18);
          for(let u=span;u>.01;u-=step) columns.push(-u,u);
          columns.push(0);
          const front=V-rowDepth/2-serviceInset;
          if (front>0) for(const recess of [0,.75,1.5])
            rows.push({v:-service.sign*(front-recess),columns});
        }
      }
      if (coarse) for (const bay of bays) {
        const spanX = bay.dx >= bay.dz;
        const u = spanX ? bay.x-zone.x : bay.z-zone.z, v = spanX ? bay.z-zone.z : bay.x-zone.x;
        const halfWidth = spanX ? bay.dx : bay.dz, halfDepth = spanX ? bay.dz : bay.dx;
        const n = Math.min(60, Math.floor((2*halfWidth-.25)/pitch));
        const gap = halfDepth - rowDepth/2 - .75;
        if (n<1 || gap < rowDepth/2 + .65) continue;
        const columns = Array.from({length:n},(_,i) => u+(i-(n-1)/2)*pitch);
        for (const side of [1,-1]) rows.push({axis:spanX,v:v+gap*side,side,columns});
      }
      if (!coarse && independent && !decks && !directed && !bays.length &&
          checks?.limitRepeats && zone.cover>=.12 && width*depth>=120 &&
          (!series || !output.length) && Math.min(width,depth)>=7) {
        const w=metric(0),d=metric(2),h=metric(1);
        const sx=axis?w:d,sz=axis?d:w;
        for (const p of floorPockets(zone,map.box.size,sx,sz,occupied,
          (x,z)=>clear(x,z,sx/2,sz/2,h))) {
          const u=axis ? p.x-zone.x : p.z-zone.z;
          const v=axis ? p.z-zone.z : p.x-zone.x;
          rows.push({v,columns:[u]});
        }
      }
      rows.push(...lines.map(v=>({v,columns:sites})));
      if (primary && coarse && room && lanes.length>1) {
        const x = room.position[0]-zone.x, z = room.position[2]-zone.z;
        if (Math.abs(x)<width/2 && Math.abs(z)<depth/2) {
          const u = axis ? x : z, v = axis ? z : x;
          const du = primary.dimensions[0]/2+1.05, dv = primary.dimensions[2]/2+1.05;
          rows.unshift({v,columns:[u,u-du,u+du]},{v:v-dv,columns:[u]},{v:v+dv,columns:[u]});
        }
      }
      return rows;
    };
    const placeRows = (mainAxis:boolean, coarse:boolean, primary?:Furnishing) => {
      const rows=stationRows(mainAxis,coarse,primary);
      // Compare only a bounded set of complete stations. A trial has no
      // side effects until the selected group passes the reachability check.
      const proposals:{score:number;commit:()=>boolean}[]=[];
      // Compare complete stations against the floor still far from activity.
      // Resample after admission, not for every item. This is a preference
      // among legal sites only; route and work reservations remain binding.
      const vacant: {x:number;z:number}[]=[];
      if (coarse && frontage && independent) {
        const solids=occupied.filter(b=>!b.access && (b.ceiling===undefined || b.ceiling<=zone.y+.1));
        for(let x=1-width/2;x<width/2;x+=2) for(let z=1-depth/2;z<depth/2;z+=2) {
          const px=x+zone.x,pz=z+zone.z;
          if(!solids.some(b=>Math.max(0,Math.abs(px-b.x)-b.dx)**2+Math.max(0,Math.abs(pz-b.z)-b.dz)**2<=9))
            vacant.push({x:px,z:pz});
        }
      }
      let tested = 0;
      search: for (const {v,columns:positionsInRow,axis=mainAxis,side} of rows) {
        const U = (axis ? width : depth)/2, V = (axis ? depth : width)/2;
        const at = (u:number, v:number, w:number, d:number):FloorBox => axis
          ? {x:zone.x+u,z:zone.z+v,dx:w/2,dz:d/2}
          : {x:zone.x+v,z:zone.z+u,dx:d/2,dz:w/2};
        const sign = side ?? directed?.sign ?? (v > 0 ? 1 : -1);
        const yaw = axis ? (sign>0 ? Math.PI : 0) : -sign*Math.PI/2;
        positions: for (const u of positionsInRow) {
          if (output.length >= limit || ++tested>1600) break search;
          // A compact worktop can break a run of identical medium fronts.
          // Keep the medium preference until the alternatives have been used.
          const rank = (c:Furnishing) => (stations.includes(c) ? 1.75 : 0) + preference(c) + (c.detail ?? 0);
          for (const item of primary ? [primary] : pool.sort((a,b)=>rank(a)-rank(b))) {
            if (stations.includes(item) && !item.signature) {
              if (short && stations.reduce((n,c)=>n+usageOf(c),0)>=zone.target[0]) continue;
              if (coarse && items.some(c=>usageOf(c)<Math.min(2,c.remaining ?? Infinity))) continue;
              if (usageOf(item)>=Math.max(2,Math.ceil(limit/2)) ||
                (item.priorUses ?? 0) >= 3 && usageOf(item) >= 2) continue;
            }
            const [w,h,d] = item.dimensions;
            if (item.fixed && yaw!==0 || Math.abs(u)+w/2>U || Math.abs(v)+d/2>V) continue;
            if (directed && (v-directed.toward)*sign < d/2+1.22) continue;
            const host = at(u,v,w,d);
            if (checks?.arc && directed && target && paced && item.role==='seat' &&
                Math.abs(axis ? host.x-target[0] : host.z-target[1])>(v-directed.toward)*sign*1.42) continue;
            if (viewTarget && tall.some(b=>crossesFloorBox(b.x,b.z,b.dx,b.dz,[host.x,host.z],viewTarget))) continue;
            if (repeatsDetail(item,host.x,host.z) || repeatedPanel(item,host) || !clear(host.x,host.z,host.dx,host.dz,h)) continue;
            const level = (b:FloorBox) => !district && !directed || !!room || Math.abs(floor(b.x,b.z)-floor(host.x,host.z))<=.25;
            const usable = (b:FloorBox) => level(b) && clear(b.x,b.z,b.dx,b.dz,1.8,'approach');
            // The working slot behind a counter must not consume the
            // approach in front. Keep a player-width strip at the handoff.
            const entry=service ? at(u,v-sign*(d/2+.62),Math.min(w,1.6),1.2) : undefined;
            if (entry && !usable(entry)) continue;
            let shelf: {item:Furnishing; box:FloorBox} | undefined;
            let work: FloorBox | undefined;
            if ((corridor || pairedIsland) && backs.length < maxBackings) {
              for (const second of [...backRow].sort((a,b)=>specific(a,b) || preference(a)-preference(b))) {
                if (!allowedBack(second,item.assetId) || second.assetId===item.assetId || second.fixed && yaw!==0 ||
                    usageOf(second)>=(second.remaining ?? Infinity)) continue;
                const [sw,sh,sd] = second.dimensions;
                const back = at(u,v+sign*(d/2+workGap+sd/2),sw,sd);
                // Two floor-to-head-height cases make a double wall. Keep
                // the front station and its approach, omit the optional back.
                if ((upright(item) && upright(second)) || repeatedPanel(second,back)) continue;
                if (!level(back) || avoidRepeat(second,back.x,back.z) || !clear(back.x,back.z,back.dx,back.dz,sh)) continue;
                const gap = at(u,v+sign*(d/2+workGap/2),Math.min(w,sw),workGap);
                if (!usable(gap)) continue;
                shelf = {item:second,box:back};
                work = gap;
                break;
              }
            }
            const chairs = sides.some(c=>c.role==='seat' && compatible(c,item.assetId));
            const alongside = item===pairedTable && longSeat;
            const reserve = chairs ? item.displayOffset : undefined;
            if (!work) {
              // Local +X runs in opposite row directions for the two axes.
              // Keep the opening on the same level as the work station.
              const faceU = reserve===undefined || directed ? u : u+(axis ? -sign : sign)*reserve;
              const front = alongside ? at(faceU,v-sign*(Math.max(d,alongside.dimensions[2])/2+.62),1.1,1.2) :
                at(faceU,v-sign*(d/2+.62),directed ? w : reserve===undefined ? Math.min(1.6,w) : 1.1,1.2);
              const ends = [1,-1].map(end=>at(u+end*(w/2+.62),v,1.2,Math.min(d,1.6)));
              const endFirst = (island || plannedRoom && chairs) && !(seatGroup && d>w);
              work = (directed || around || alongside || reserve!==undefined ? [front] : endFirst ? [...ends,front] : [front,...ends]).find(usable);
            }
            if (!work) continue;
            const outside = (a:FloorBox,b:FloorBox) => Math.abs(a.x-b.x)>=a.dx+b.dx || Math.abs(a.z-b.z)>=a.dz+b.dz;
            const approaches=shelf && entry ? [work,entry] : [work];
            const slotsAt = (angle:number) => sideSlots(host,item.assetId,angle,2,yaw,reserve)
              .filter(s=>approaches.every(a=>outside(s.box,a)) && (!shelf || outside(s.box,shelf.box)) &&
                !(s.item.role==='seat' && (item.role==='seat' || fronts.some(f=>f.assetId===s.item.assetId)))).slice(0,sideCount);
            let slots = slotsAt(alongside || seatGroup && d>w ? yaw+Math.PI/2 : yaw);
            if (perimeterWalk && item===pairedTable && !alongside && reserve===undefined && slots.length===1) {
              const ends = slotsAt(yaw+Math.PI/2);
              if (ends.length>slots.length) slots=ends;
            }
            if (!slots.length && reserve===undefined && (!island || plannedRoom || directed || item===lowSet)) slots = slotsAt(yaw+Math.PI/2);
            if ((seatGroup || item===lowSet || pairedSmall.length) && !slots.length) continue;
            const paired = item.series && sides.some(c=>c.role==='seat' && c.hosts?.includes(item.assetId));
            if (paired && !slots.some(c=>c.item.role==='seat')) continue;
            const bodies = shelf ? [host,shelf.box] : [host];
            // The fine search also has to leave room to pass between sets.
            // Compare the complete new kit with previous kits, never the
            // short intentional gap between a seat and its own worktop.
            const clearance = checks?.limitRepeats && (independent || service) && !decks && !pairedSmall.length
              ? (service ? 1.22 : h>=1.4 || shelf ? 1.65 : 1.42) : plannedRoom && item===pairedTable ? 1.2 : 0;
            if (clearance && tooClose([...bodies,...slots.map(s=>s.box)],clearance)) continue;
            const commit=()=>{
              if (!admit([...bodies,...slots.map(s=>s.box)],approaches)) {
                if (paired || seatGroup || item===lowSet || pairedSmall.length || !slots.length || !admit(bodies,approaches)) return false;
                slots.length=0;
              }
              add(item,host,yaw);
              if (shelf) add(shelf.item,shelf.box,yaw);
              workspaces.push(...approaches);
              for (const a of approaches) reserveWork?.({...a});
              for (const slot of slots) add(slot.item,slot.box,slot.angle);
              return true;
            };
            if (frontage && coarse) {
              const mass=large.includes(item) ? 10 : w*d>=4 ? 4 : 0;
              const kit=[...bodies,...slots.map(s=>s.box)];
              let gap=4.5;
              for (const b of occupied) if (b.ceiling===undefined) for (const part of kit) {
                gap=Math.min(gap,Math.hypot(Math.max(0,Math.abs(part.x-b.x)-part.dx-b.dx),
                  Math.max(0,Math.abs(part.z-b.z)-part.dz-b.dz)));
              }
              let reach=0;
              for(const p of vacant) if (kit.some(b=>Math.max(0,Math.abs(p.x-b.x)-b.dx)**2+
                Math.max(0,Math.abs(p.z-b.z)-b.dz)**2<=9)) {
                // An uncovered interior benefits adjacent districts too. Once
                // covered it leaves the sample set, so no permanent centre bias.
                const interior=room && !decks && Math.abs(p.x-room.position[0])<room.size[0]/5 &&
                  Math.abs(p.z-room.position[2])<room.size[2]/5;
                reach+=interior ? 4 : 1;
              }
              const breathing=!independent ? Math.min(3,gap)*.43 :
                reach*.5 + gap*.85 - Math.max(0,1.65-gap)*6;
              // Align occupied frontages into legible short runs. Keep each
              // row's profile close to the original primary where possible.
              const aligned = (corridor || service) && output.some(({position:[x,z],rotationY})=>Math.abs(rotationY-yaw)<.01 &&
                Math.abs(axis ? z-host.z : x-host.x)<.24 && Math.abs(axis ? x-host.x : z-host.z)<pitch*1.3);
              const sameScale = lead && item.role===lead.role &&
                Math.abs(h-lead.dimensions[1])<.55 && d>=.8*lead.dimensions[2];
              const grouping = corridor
                ? (aligned ? 1.4 : 0) + (sameScale ? .95 : 0) - (usageOf(item) ? 1.4 : 0) +
                  (shelf ? 1.4 : 0) + slots.length - rank(item)*1.25
                : (shelf?3:0) + slots.length*1.25 - rank(item)*.64;
              const surround = around ? (output.some(h=>h.rotationY===yaw) ? 0 : 5)
                - .65*Math.hypot(host.x-around.x,host.z-around.z) : 0;
              const rhythm = series && item===lead && !large.includes(item)
                ? 4 + (aligned ? independent ? 2 : 4 : 0) + usageOf(item)*1.25 : 0;
              const serving=service && Math.abs(service.toward)>=V
                ? -Math.abs(v+service.sign*(V-d/2-serviceInset))*1.65 + (shelf ? 3 : 0) : 0;
              const continues = service && series && output.some(({position:[x,z],rotationY})=>
                Math.abs(rotationY-yaw)<.01 && Math.abs(axis ? z-host.z : x-host.x)<.08);
              const alignWall=fitted(host.x,host.z,host.dx,host.dz) && frontage(host,h)>-4;
              const score=mass + grouping + surround + rhythm + serving + (continues ? 5 : 0) + (alignWall ? 8 : 0) +
                (service && room && Math.abs((axis ? host.z-room.position[2] : host.x-room.position[0])*service.sign+
                  d/2+room.wallThickness-(axis?room.size[2]:room.size[0])/2)<.12 ? 12 : 0) +
                frontage(host,h) + breathing + handoffScore(zone,portals,host,occupied)
                - Math.abs(u)/U*.35 - Math.abs(v)/V*.55;
              proposals.push({score,commit});
              if (proposals.length>=80) break search;
            } else if (commit()) {
              if (primary) return;
              continue positions;
            }
          }
        }
      }
      // Recompute after a successful admission. No stale candidate may reuse
      // its floor cells, a limited asset, or an already assigned work area.
      return proposals.sort((a,b)=>b.score-a.score).slice(0,12).some(p=>p.commit());
    };
    // Search the whole legal row set before spending the only free position
    // on a substitute or a visual partition. Passage reservations already apply.
    if (broad && largeLimit && limit>1 && (!lead || !large.includes(lead))) {
      for (const shell of large.filter(s=>s!==lead)) {
        if (output.length>=Math.min(limit-1,largeLimit)) break;
        placeRows(alongX,true,shell);
      }
    }
    if (lead && output.length<limit) {
      placeRows(alongX,true,lead);
      if (!usageOf(lead)) placeRows(alongX,false,lead);
      if (!directed && !around && !usageOf(lead)) placeRows(!alongX,false,lead);
    }
    placePortals();
    do {
      if (!placeRows(alongX,true)) break;
    } while(output.length<limit);
    if (output.length<limit && (!district || output.length<Math.max(3,limit*.70))) placeRows(alongX,false);
    if (!directed && !around && output.length<limit && (!district || output.length<Math.min(3,limit*.4))) placeRows(!alongX,false);
    if (around) {
      const sidesUsed=new Set(output.map(s=>s.rotationY)).size;
      if (sidesUsed<Math.min(3,limit)) notes.push('受朝向、净空或可用位置限制，围合只落在 '+sidesUsed+' 个方向');
    }
    return finish();
  }
  placePortals();
  if (dedicatedPattern) {
    const wall = pattern === 'wall';
    const bestRole = wall ? 'screen' : 'host';
    // Favour the requested function and rotate through the other available models.
    const ordered = [...items].sort((a,b) => Number(b.role === bestRole)-Number(a.role === bestRole) ||
      (a.detail ?? 0)-(b.detail ?? 0));
    const inset = (room?.wallThickness ?? 0)+.1;
    const wallSize = room?.size ?? [width,0,depth];
    const [cx,,cz] = room?.position ?? [zone.x,0,zone.z];
    const starts = [
      Math.max(zone.x - width / 2, cx - wallSize[0] / 2 + inset),
      Math.max(zone.z - depth / 2, cz - wallSize[2] / 2 + inset)
    ];
    // Advance each frontage separately. Give other available walls a turn after
    // two units. The later scattered trials can still reach past a doorway.
    const cursor = [starts[0], starts[1], starts[0], starts[1]];
    const tryStation = (item:Furnishing,trial:number, point?:Point,axis?:number) => {
      const [w,h,d] = item.dimensions;
      const n = seed%8191 + trial;
      const inRow = wall && trial < 80 && limit > 1;
      const side = item.fixed ? 0 : (axis ?? (inRow ? Math.floor(trial / 2) : trial) % 4);
      const along = side%2===0;
      const yaw = [0,Math.PI/2,Math.PI,-Math.PI/2][side];
      const sign = side < 2 ? -1 : 1;
      if (directed && (along!==directed.rowX || sign!==directed.sign)) return;
      const dx = (along?w:d)/2, dz = (along?d:w)/2;
      let x = point?.[0] ?? zone.x + (fraction(n*.754877666)-.5) * (width-2*dx);
      let z = point?.[1] ?? zone.z + (fraction(n*.569840291)-.5) * (depth-2*dz);
      if (inRow) {
        if (along) x = cursor[side] + dx;
        else z = cursor[side] + dz;
        cursor[side] += w + .22;
      }
      if (wall) {
        if (along) z = cz+sign*(wallSize[2]/2-dz-inset);
        else x = cx+sign*(wallSize[0]/2-dx-inset);
      }
      if (directed && ((along ? z-zone.z : x-zone.x)-directed.toward)*sign < d/2+1.2) return;
      if (repeatsDetail(item,x,z) || !clear(x,z,dx,dz,h)) return;
      const host = {x,z,dx,dz};
      if (wall && checks?.cadence && occupied.some(b=>
          !b.access && (b.ceiling===undefined || b.ceiling<=zone.y+.1) && !checks.workAreas?.includes(b) &&
          b.dx+b.dz>.65 && Math.hypot(Math.max(0,Math.abs(x-b.x)-dx-b.dx),Math.max(0,Math.abs(z-b.z)-dz-b.dz))<1.2)) return;
      const slots = wall ? [] : sideSlots(host,item.assetId,seatGroup && d>w ? yaw+Math.PI/2 : yaw,sideCount,seatGroup?yaw:undefined);
      if (seatGroup && !slots.length) return;
      if (!wall && wantsSide(item.assetId) && slots.length < (trial<96 ? sideCount : 1) && trial<224) return;
      // Islands get a 1.2 m side approach. A wall cabinet needs a clear strip in front.
      const across = wall || seatGroup && d>w ? !along : along;
      const offset = (across ? dx : dz) + .6;
      const signs = wall ? [-sign] : [1,-1];
      const work = signs.map(s => ({
        x:x + (across ? offset*s : 0), z:z + (across ? 0 : offset*s),
        dx:across ? .6 : dx, dz:across ? dz : .6
      })).find(b => clear(b.x,b.z,b.dx,b.dz,1.8,'approach') &&
        Math.abs(floor(b.x,b.z)-floor(x,z)) <= .25);
      if (!work) return;
      if (!admit([host,...slots.map(s=>s.box)],[work])) {
        if (seatGroup || !slots.length || !admit([host],[work])) return;
        slots.length=0;
      }
      add(item, host, yaw);
      workspaces.push(work);
      reserveWork?.({...work});
      for (const slot of slots) add(slot.item, slot.box, slot.angle);
    };
    for (let trial = 0; trial < 640 && output.length < limit; trial++)
      tryStation(pick(ordered,output.length+Math.floor(trial/8),trial),trial);
    if (plannedGround && !wall && output.length < limit) {
      // Probe the centre and nearby metre points for the unused primary options.
      // The full station, including its work side, must still pass tryStation.
      const pool = ordered.filter(item=>available(item) && item.dimensions[0]*item.dimensions[2]>=4)
        .sort(candidateOrder).slice(0,4);
      const rx = Math.min(10, Math.floor(width/2)-1), rz = Math.min(10, Math.floor(depth/2)-1);
      const offset = (i:number) => Math.ceil(i/2)*(i%2?1:-1);
      for (const item of pool) {
        for (let i=0; i<=2*rx && output.length<limit && available(item); i++) {
          for (let j=0; j<=2*rz && output.length<limit && available(item); j++) {
            const point:Point = [zone.x+offset(i),zone.z+offset(j)];
            const before=output.length;
            tryStation(item,640,point,0);
            if (output.length===before && !item.fixed) tryStation(item,640,point,1);
          }
        }
      }
    }
    // Place accessories only at the free ends of the finished row. Never use
    // the cabinet fronts or consume frontage still needed by a primary unit.
    if (wall && sides.length) for (const [i, host] of hostBoxes.entries()) {
      for (const slot of sideSlots(host, output[i].assetId, output[i].rotationY + Math.PI / 2, 1)) if (admit([slot.box])) add(slot.item, slot.box, slot.angle);
    }
    return finish();
  }
  // Only opt-in shop or shelf rows get a backing. A pair shares a line and facing,
  // with a standing-height work strip between each front and its own cabinet.
  const budget = Math.min(limit, Math.floor(maxBackings), compactRow && !measuredRun ? zone.target[0] - limit : limit);
  if (corridor && shelves.length && budget > 0) {
    const span = alongX ? width : depth, half = (alongX ? depth : width) / 2;
    const box = (u: number, v: number, w: number, d: number): FloorBox => ({
      x: zone.x + (alongX ? u : v), z: zone.z + (alongX ? v : u),
      dx: (alongX ? w : d) / 2, dz: (alongX ? d : w) / 2
    });
    const usable = (b: FloorBox, h: number) => clear(b.x, b.z, b.dx, b.dz, h);
    const level = (b: FloorBox) => floor(b.x, b.z);
    const gap = 1.35;
    const fit = (item: Furnishing, u: number, line: number, adjacentShelf?: string) => {
      const [w, h, d] = item.dimensions;
      const rotated = !alongX || line > 0;
      if (item.fixed && rotated) return;
      const host = box(u, line, w, d);
      if (repeatsDetail(item, host.x, host.z) || !usable(host, h)) return;
      const score = (b: Furnishing) => Math.abs(b.dimensions[0] - w) + preference(b) + (b.detail ?? 0);
      // Neither member is committed yet. Prefer a different cabinet on the second frontage.
      const ranked = [...shelves].sort((a, b) =>
        specific(a,b) || Number(a.assetId === adjacentShelf) - Number(b.assetId === adjacentShelf) || score(a) - score(b));
      for (const shelf of ranked) {
        if (!compatible(shelf,item.assetId) || shelf.assetId===item.assetId || usageOf(shelf) >= (shelf.remaining ?? Infinity)) continue;
        if (shelf.fixed && rotated) continue;
        const [sw, sh, sd] = shelf.dimensions;
        const back = box(u, line + Math.sign(line) * (d / 2 + gap + sd / 2), sw, sd);
        const work = box(u, line + Math.sign(line) * (d + gap) / 2, Math.min(w, sw), gap);
        if (avoidRepeat(shelf,back.x,back.z) || !usable(back, sh) || !clear(work.x, work.z, work.dx, work.dz, 1.8, 'approach') ||
            Math.abs(level(host) - level(back)) > .25 || Math.abs(level(host) - level(work)) > .25) continue;
        return { item, host, shelf, back, work, width: Math.max(w, sw) };
      }
    };
    // Sweep at most 32 × 32 cells when scattered trials miss narrow shelves along a lane.
    const columns = Math.min(32, Math.ceil(span)), rows = Math.min(32, Math.ceil(2 * half));
    const compact = items.reduce((a, b) => a.dimensions[0] + a.dimensions[2] <= b.dimensions[0] + b.dimensions[2] ? a : b);
    for (let trial = 0; trial < 160 + columns * rows && backs.length < budget && output.length < limit; trial++) {
      const n = (seed % 8191) + trial, cell = trial - 160;
      const u = cell < 0 ? (fraction(n * .754877666) - .5) * span : ((cell % columns + .5) / columns - .5) * span;
      const line = cell < 0 ? (trial % 2 ? 1 : -1) * (2 + fraction(n * .414213562) * Math.max(0, half - 5))
        : ((Math.floor(cell / columns) + .5) / rows - .5) * 2 * half;
      const side = Math.sign(line);
      const yaw = alongX ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      const first = fit(pick(items, n, trial), u, line) ?? (cell >= 0 ? fit(compact, u, line) : undefined);
      if (!first) continue;
      const row = [first];
      if (backs.length + 1 < budget && output.length + 1 < limit) {
        const score = (b: Furnishing) => preference(b) + (b.detail ?? 0);
        const options = families > 1 ? items.filter(b => b.assetId !== first.item.assetId) : items;
        const next = options.reduce((a, b) => score(a) <= score(b) ? a : b);
        const offset = (first.width + next.dimensions[0]) / 2 + .85;
        const second = fit(next, u + offset, line, first.shelf.assetId) ?? fit(next, u - offset, line, first.shelf.assetId);
        if (second && offset >= (first.width + second.width) / 2 + .18 &&
            Math.abs(level(first.host) - level(second.host)) <= .25) row.push(second);
        else if (trial < 96) continue;
      }
      for (const { item, host, shelf, back, work } of row) {
        if (!admit([host,back],[work])) continue;
        add(item, host, yaw);
        add(shelf, back, yaw);
        workspaces.push(work);
        reserveWork?.({ ...work });
      }
    }
  }
  const plantings = plannedGround && (pattern === 'aisle' || pattern === 'yard')
    ? items.filter(item=>item.planting && item.dimensions[0]*item.dimensions[2]>=4) : [];
  // Anchor the second planting to the first across the short axis. Both
  // keep their real footprint, rotation constraints, stock and terrain test.
  const addGround = (item:Furnishing, host:FloorBox, yaw:number) => {
    add(item,host,yaw);
    if (!plantings.includes(item) || output.length>=limit) return;
    const turned = Math.abs(Math.sin(yaw)) > Math.SQRT1_2;
    const across = host.dx <= host.dz;
    for (const next of plantings.filter(available).sort(candidateOrder)) {
      if (next.fixed && yaw!==0) continue;
      const [w,h,d] = next.dimensions;
      const dx = (turned?d:w)/2, dz = (turned?w:d)/2;
      for (const sign of [1,-1]) {
        const x=host.x+(across?sign*(dx+host.dx+.35):0);
        const z=host.z+(across?0:sign*(dz+host.dz+.35));
        if (repeatsDetail(next,x,z) || !clear(x,z,dx,dz,h) ||
            Math.abs(floor(host.x,host.z)-floor(x,z))>.32) continue;
        add(next,{x,z,dx,dz},yaw);
        return;
      }
    }
  };
  // Reserve every unobstructed option before filling the sightline. The grid
  // and last orthogonal pass must follow the same rule as the group trials.
  const deferred: Array<{item:Furnishing; box:FloorBox; angle:number}> = [];
  const seatGround = (item:Furnishing, box:FloorBox, angle:number) => {
    const {x,z,dx,dz} = box;
    if (sight && spawn && Math.min(dx,dz) >= .5 &&
        crossesFloorBox(x,z,dx+.35,dz+.35,spawn,sight.end)) {
      const base = floor(x,z);
      if (base < sight.eye && base + item.dimensions[1] > sight.eye) {
        if (deferred.length < 96) deferred.push({item,box,angle});
        return false;
      }
    }
    if (!admit([box])) return false;
    addGround(item,box,angle);
    return true;
  };
  const groupGap = Math.min(6, .32 * Math.sqrt((width * depth) / (Math.ceil(limit / 3) + 1)));
  for (let trial = 0; trial < 288 && output.length < limit; trial++) {
    const item = pick(items, seed + output.length + Math.floor(trial / 7), trial);
    const [w, h, d] = item.dimensions;
    const n = (seed % 8191) + trial, u = fraction(n * .754877666), v = fraction(n * .569840291);
    // Alternate pairs and trios so separate groups can break up different open pockets.
    const groupIndex = (output.length % 5) % 3;
    const anchor = groupIndex && trial % 7 !== 6 ? hostBoxes[output.length - groupIndex] : undefined;
    const inset = trial < 144 ? .68 : .94;
    let x = zone.x + (u - .5) * width * inset;
    let z = zone.z + (v - .5) * depth * inset;
    if (!anchor && trial < 192) {
      const gap = groupGap * (1 - trial / 192);
      if (occupied.some(p => p.ceiling === undefined && Math.hypot(
        Math.max(0, Math.abs(p.x - x) - p.dx), Math.max(0, Math.abs(p.z - z) - p.dz)
      ) < gap)) continue;
    }
    const face = facing(anchor?.x ?? x, anchor?.z ?? z);
    let angle = paced && corridor ? face : trial >= 192 && trial % 2
      ? Math.round(face / (Math.PI / 2)) * (Math.PI / 2)
      : face + (fraction(n * .414213562) - .5) * (pattern === 'aisle' ? .24 : .62);
    if (plantings.includes(item)) angle = pattern==='aisle' || paced && fieldRow(zone.name) ? 0 : Math.round(face/(Math.PI/2))*(Math.PI/2);
    // An angled signature can be too wide for a strip along an aisle.
    if (plannedGround && corridor && item.signature && !output.length && trial>=128) angle = face;
    const yaw = item.fixed ? 0 : Math.atan2(Math.sin(angle), Math.cos(angle));
    const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
    const dx = (w * c + d * s) / 2, dz = (w * s + d * c) / 2;
    if (anchor) {
      const side = trial % 2 ? 1 : -1;
      const gap = groupIndex === 1 ? .36 : 1.4;
      const horizontal = trial % 4 < 2;
      x = anchor.x + (horizontal ? side * (anchor.dx + dx + gap) : (u - .5) * (anchor.dx + dx));
      z = anchor.z + (horizontal ? (v - .5) * (anchor.dz + dz) : side * (anchor.dz + dz + gap));
    }
    if (trial < 128 && (Math.abs(x - zone.x) + dx > width / 2 - 1 || Math.abs(z - zone.z) + dz > depth / 2 - 1))
      continue;
    if (repeatsDetail(item, x, z) || !clear(x, z, dx, dz, h)) continue;
    seatGround(item, { x, z, dx, dz }, yaw);
  }
  // Find interior pockets missed by group trials. Rank actual metre-scale sites by free
  // space, then test the full footprint against all reservations, including earlier picks.
  if (output.length < limit) {
    const sites: Array<{ x: number; z: number; clearance: number }> = [];
    // Refine this search once, not the whole terrain. A half-metre cell
    // can catch a legal frontage between a route and an uneven bank.
    const refine = plannedGround && output.length*2 < limit &&
      items.some(item=>available(item) && item.dimensions[0]*item.dimensions[2]>=4);
    const cells = (span:number) => refine ? Math.min(48,Math.ceil(span*2)) : Math.min(40,Math.ceil(span));
    const columns = cells(width), rows = cells(depth);
    const minHalf = Math.min(...items.map(({ dimensions: [w, , d] }) => Math.min(w, d))) / 2;
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
      const x = zone.x + ((i + .5) / columns - .5) * width;
      const z = zone.z + ((j + .5) / rows - .5) * depth;
      const edge = Math.min(width / 2 - Math.abs(x - zone.x), depth / 2 - Math.abs(z - zone.z));
      if (edge < minHalf) continue;
      let clearance = (edge + 1) ** 2;
      for (const b of occupied) {
        if (b.ceiling !== undefined) continue;
        const dx = Math.max(0, Math.abs(x - b.x) - b.dx), dz = Math.max(0, Math.abs(z - b.z) - b.dz);
        clearance = Math.min(clearance, dx * dx + dz * dz);
        if (clearance < minHalf * minHalf) break;
      }
      if (clearance >= minHalf * minHalf) sites.push({ x, z, clearance });
    }
    const compact = items.reduce((a, b) =>
      a.dimensions[0] * a.dimensions[2] <= b.dimensions[0] * b.dimensions[2] ? a : b
    );
    const originalOptions = plannedGround ? items.filter(item=>available(item) &&
      item.dimensions[0]*item.dimensions[2]>=4).sort(candidateOrder) : [];
    nextSite: for (const [i, site] of sites.sort((a, b) => b.clearance - a.clearance).entries()) {
      if (output.length >= limit) break;
      const { x, z } = site;
      const first = pick(items, i + seed, i);
      for (const item of new Set([first,...originalOptions.slice(0,4),compact])) {
        if (repeatsDetail(item, x, z)) continue;
        const [w, h, d] = item.dimensions;
        for (const along of [alongX, !alongX]) {
          if (item.fixed && !along) continue;
          const dx = (along ? w : d) / 2, dz = (along ? d : w) / 2;
          if (!clear(x, z, dx, dz, h)) continue;
          const face = facing(x, z);
          const rotationY = along ? (Math.cos(face) < 0 ? Math.PI : 0) : (Math.sin(face) < 0 ? -1 : 1) * Math.PI / 2;
          if (!seatGround(item, { x, z, dx, dz }, item.fixed ? 0 : rotationY)) continue;
          originalOptions.sort(candidateOrder);
          continue nextSite;
        }
      }
    }
  }
  // Orthogonal fits can still use narrow strips between grid samples.
  for (let trial = 0; trial < 512 && output.length < limit; trial++) {
    const side = (trial + seed) % 2 === 0 ? 1 : -1;
    const axis = corridor ? (trial < 240 ? alongX : !alongX) : trial % 4 < 2;
    const item = pick(items, seed + output.length + Math.floor(trial / 7), trial);
    const [w, h, d] = item.dimensions;
    const dx = (axis ? w : d) / 2,
      dz = (axis ? d : w) / 2;
    const span = (axis ? width : depth) - w - 0.4,
      half = (axis ? depth : width) / 2;
    if (span < 0 || half < d + 1) continue;
    const along = ((((Math.floor(trial / 2) + seed) * 0.61803398875) % 1) - 0.5) * span;
    const edge = half - d / 2 - 0.22;
    const inside = 1 + d / 2;
    // After the first frontage pass, look one or two rows inward, retaining the central passage.
    const row = Math.floor(trial / 48) % 3;
    const across = side * (pattern === 'aisle' ? inside + row * (d + 1.85) : edge - row * (d + 1.35));
    if (Math.abs(across) < inside || across * side < 0) continue;
    const x = zone.x + (axis ? along : across),
      z = zone.z + (axis ? across : along);
    if (repeatsDetail(item, x, z) || !clear(x, z, dx, dz, h)) continue;
    if (item.fixed && (!axis || side > 0)) continue;
    seatGround(item, { x, z, dx, dz }, axis ? (side === 1 ? Math.PI : 0) : (-Math.PI / 2) * side);
  }
  for (const { item, box, angle } of deferred) {
    if (output.length >= limit) break;
    const { x, z, dx, dz } = box;
    if (!repeatsDetail(item,x,z) && clear(x,z,dx,dz,item.dimensions[1]) && admit([box]))
      addGround(item,box,angle);
  }
  // A centred 2 m corridor can leave neither side deep enough for one cabinet.
  // Shift only this synthetic corridor. Every authored guide still excludes solids.
  if (room && pattern === 'stall' && !output.length && !compactRow && zone.cover >= .1) {
    const span = alongX ? width : depth;
    const half = (alongX ? depth : width) / 2;
    const inset = room.wallThickness + .06;
    const eligible = items.filter(({ dimensions: [, , d] }) => d + 2 + inset * 2 <= half * 2);
    if (!eligible.length) return finish();
    const front = half - inset - Math.max(...eligible.map(item => item.dimensions[2]));
    const at = (u: number, v: number, du: number, dv: number): FloorBox => alongX
      ? { x: zone.x + u, z: zone.z + v, dx: du, dz: dv }
      : { x: zone.x + v, z: zone.z + u, dx: dv, dz: du };
    const bands: {side: number; start: number; end: number}[] = [];
    const outward = (alongX ? zone.z - room.position[2] : zone.x - room.position[0]) < 0 ? -1 : 1;
    const n = Math.min(256, Math.ceil(span / .25));
    const step = span / n;
    for (const side of [outward, -outward]) {
      let start = 0;
      for (let i = 0; i <= n; i++) {
        const b = at((i + .5) * step - span / 2, side * (front - 1), step / 2, 1);
        if (i < n && clear(b.x, b.z, b.dx, b.dz, 1.8, 'approach')) continue;
        if (i > start) bands.push({side, start: start * step - span / 2, end: i * step - span / 2});
        start = i + 1;
      }
    }
    for (const {side, start, end} of bands.sort((a,b) => (b.end-b.start) - (a.end-a.start))) {
      const yaw = alongX ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      let first = end, last = start;
      for (let u = start; u < end && output.length < limit;) {
        let advance = step;
        for (let i = 0; i < eligible.length; i++) {
          const item = eligible[(seed + output.length + i) % eligible.length];
          const [w, h, d] = item.dimensions;
          if (u + w > end || (item.fixed && yaw !== 0)) continue;
          const b = at(u + w/2, side * (front + d/2), w/2, d/2);
          if (repeatsDetail(item,b.x,b.z) || !clear(b.x,b.z,b.dx,b.dz,h,'singleRow')) continue;
          if (!admit([b],[at(u+w/2, side*(front-1), w/2, 1)])) continue;
          add(item, b, yaw);
          first = Math.min(first, u);
          last = u + w;
          advance = w + .22;
          break;
        }
        u += advance;
      }
      if (output.length) {
        reserveWork?.(at((first + last)/2, side * (front - 1), (last - first)/2, 1));
        notes.push('居中双排放不下，改用单侧陈列，柜前连续保留 2 米净宽');
        return finish();
      }
    }
  }
  if (sides.length) for (const [i,host] of hostBoxes.entries()) {
    if (compactRow && !measuredRun && output.length + backs.length + companions.length >= zone.target[0]) break;
    const yaw = output[i].rotationY;
    const slots = sideSlots(host,output[i].assetId,yaw,1);
    if (!room && !slots.length) slots.push(...sideSlots(host,output[i].assetId,yaw+Math.PI/2,1));
    for (const slot of slots) if (admit([slot.box])) add(slot.item,slot.box,slot.angle);
  }
  return finish();
}
