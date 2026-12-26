import { bankBottom } from './manduckTerrainForms';
import { crossesFloorBox, furnishZone, type FloorBox } from './manduckFurnish';
import { skiWidth } from './manduckTerrainSki';
import { hasSportSurface } from './manduckTerrain';

type PlayShape =
  | {kind:'bowl'; center:[number,number]; size:[number,number]; y?:number; profile?:string}
  | {kind:'ridge'|'run'; id?:string; ski?:string; points:[number,number,number][]; width:number};

// Accept deeper authored banks. A default two-metre cut on a wide opening
// loses its silhouette. A numeric or deliberately shallow brief wins.
export function fitRidingBanks(input:unknown,intent:string) {
  const spec=input as {baseY?:number;forms?:PlayShape[]};
  if(!Array.isArray(spec?.forms) || /浅|标高|池底|深度|落差|深\s*[-\d]|[\d.]+\s*米深|shallow|depth|deep/i.test(intent))return input;
  const base=spec.baseY??.5;
  let changed=false;
  const forms=spec.forms.map(f=>{
    if(f?.kind!=='bowl'||f.profile!=='bank'||typeof f.y!=='number'||!Array.isArray(f.size)||f.y>=base)return f;
    const y=bankBottom(base,f.size[0],f.size[1]);
    if(!(y<f.y-.05))return f;
    changed=true;
    return {...f,y};
  });
  return changed ? {...spec,forms} : input;
}

/** Called after manduckRelief has validated the forms. Reserve the entire bowl
 * and the moving centre of each run, including bends. No changes to placed
 * markers, authored guide endpoints, adjacent zones or the terrain itself. */
export function activityGround(input:unknown, theme:string) {
  const {baseY=.5,forms} = input as {baseY?:number;forms?:PlayShape[]};
  const marked=forms?.some(f=>f.kind==='run'&&f.id&&(f.ski==='cruise'||f.ski==='sport'));
  if(!forms || (!marked&&!hasSportSurface(theme)))
    return;
  const bowls=forms.flatMap(f=>{
    if(f.kind!=='bowl')return [];
    const y=f.y??(f.profile==='bank'?bankBottom(baseY,...f.size):undefined);
    return y!==undefined && y<baseY ? [{...f,y}] : [];
  });
  const lanes=forms.flatMap(s=>s.kind!=='run'||(marked&&(!s.id||(s.ski!=='cruise'&&s.ski!=='sport'))) ? [] : s.points.slice(1).map(([x,,z],i)=>({
    a:[s.points[i][0],s.points[i][2]] as [number,number],b:[x,z] as [number,number],
    radius: marked ? skiWidth(s.width,s.ski)/2 : Math.min(2.4, s.width*.27)
  })));
  if (!bowls.length && !lanes.length) return;
  const ellipse=(b:typeof bowls[number],x:number,z:number,dx:number,dz:number) =>
    (Math.max(0,Math.abs(b.center[0]-x)-dx)*2/b.size[0])**2+
    (Math.max(0,Math.abs(b.center[1]-z)-dz)*2/b.size[1])**2;
  return {
    bowls:/滑板|轮滑|小轮车|skate|bmx/i.test(theme) && !/不要标线|不画线|无标线|不要涂装|保留原色|no (?:lines|markings|paint)/i.test(theme) ? bowls : [],
    blocksExit:(x:number,z:number,dx:number,dz:number)=>bowls.some(b=>{
      if(b.profile!=='bank')return false;
      const [w,d]=b.size, u=Math.abs(x-b.center[0]), v=Math.abs(z-b.center[1]);
      return w>=d ? Math.abs(u-w/2)<dx+1.55 && v<dz+1.32 :
        Math.abs(v-d/2)<dz+1.55 && u<dx+1.32;
    }),
    reserveSurface: (x:number,z:number,dx:number,dz:number) =>
      bowls.some(b=>ellipse(b,x,z,dx,dz)<.94**2) ||
      lanes.some(l=>crossesFloorBox(x,z,dx+l.radius,dz+l.radius,l.a,l.b)),
    // Only a district centred in its play bowl may use that bowl's apron.
    // A high gallery, nearby alley or other district keeps its authored level.
    apron: ({x,z,y}:{x:number;z:number;y:number}) =>
      bowls.some(b=>Math.abs(b.y-y)<.6 && ellipse(b,x,z,0,0)<1) ? baseY : undefined
  };
}

type Site = ReturnType<typeof furnishZone>[number];

// Match the radius at which the placement solver already separates identical busy models.
const near = (a: Site, b: Site, radius = 5.4) => Math.hypot(a.position[0]-b.position[0], a.position[1]-b.position[1]) < radius;
const primary = (s: Pick<Site, 'companion' | 'backing'>) => !s.companion && !s.backing;

/** Choose one complete legal arrangement before emitting any objects or reserving work areas. */
export const furnishOutdoorZone: typeof furnishZone = (...args) => {
  const [map, zone, items, occupied, pattern, requested, existing, spawn, maxBackings, reserve, report, checks] = args;
  if (map.sceneMode === 'indoor' || requested < 2 || pattern === 'wall' || pattern === 'grove' || pattern === 'aisle') return furnishZone(...args);

  const fronts = new Map(items.filter(primary).map(item => [item.assetId,item]));
  const sides = new Map(items.filter(i => i.companion).map(item => [item.assetId,item]));
  const busy = (s: Site) => (fronts.get(s.assetId)?.detail ?? 0) >= .35;
  const arrange = (offset: number, order = items) => {
    const boxes = [...occupied], work: FloorBox[] = [], notes: string[] = [];
    const sites = furnishZone({...map,seed:map.seed+offset}, zone, order, boxes, pattern,
      requested, existing, spawn, maxBackings, b=>work.push(b), s=>notes.push(s), pattern==='street' && checks && offset
        ? {...checks,streetPhase:offset===89 ? -.25 : .25} : checks);
    const hosts = sites.filter(primary);
    const kinds = new Set(hosts.map(s=>s.assetId));
    const signatures = hosts.filter(s=>fronts.get(s.assetId)?.signature);
    let crowd = 0, area = 0;
    for (const [i,host] of hosts.entries()) {
      const [w,,d] = fronts.get(host.assetId)!.dimensions;
      area += w*d;
      for (let j=0;j<i;j++) {
        if (!near(host,hosts[j])) continue;
        if (busy(host) && busy(hosts[j])) crowd++;
        if (host.assetId === hosts[j].assetId) crowd++;
      }
    }
    return {sites, hosts, kinds, signatures, area, crowd, boxes:boxes.slice(occupied.length), work, notes,
      backs:sites.filter(s=>s.backing).length, paired:sites.filter(s=>s.companion).length};
  };

  const base = arrange(0);
  const score = (p: typeof base) => 2*p.hosts.length + p.kinds.size + .4*p.paired - p.crowd;
  let best = base;
  // Different phases of the existing low-discrepancy placement sequence. Do not
  // change the scene seed, move previous objects, drop primary units or change zones.
  if (base.crowd || base.hosts.length < requested || (sides.size && base.paired < base.hosts.length)) {
    // For intricate stalls try leading with the busiest, then the simplest
    // counters. Neither trial may replace a declared host or alter its dimensions.
    const ranked = pattern === 'stall' && base.crowd
      ? [...items].sort((a,b)=>(a.detail??0)-(b.detail??0)) : undefined;
    for (const trial of [arrange(89,ranked?.slice().reverse()), arrange(ranked ? 987 : 610,ranked)]) {
      if (trial.signatures.length < base.signatures.length || trial.hosts.length < base.hosts.length || trial.backs < base.backs ||
          trial.kinds.size < base.kinds.size || trial.area < base.area*.95 ||
          base.signatures.some(s=>!trial.kinds.has(s.assetId))) continue;
      if (score(trial) > score(best)) best = trial;
    }
  }

  // Keep a readable secondary silhouette in each cluster of intricate models.
  // Keep explicit pairs and signatures. Seat the stall before adding loose goods.
  const kept: Site[] = [], removed: Site[] = [];
  const fixtures = best.sites.filter(s=>!s.companion);
  const companions = pattern === 'stall' ? best.sites.filter(s=>s.companion) : [];
  const dense = new Set(companions.filter(site=>fixtures.filter(f=>near(site,f)).length >= 2));
  // Two rows of fixtures already share a service corridor. Allow another
  // standing player's width between their optional detailed props.
  const propGap = best.backs ? 6.3 : 5.4;
  const seat = (s: Site) => sides.get(s.assetId)?.role === 'seat';
  for (const site of companions.sort((a,b)=>Number(seat(b))-Number(seat(a)))) {
    const side = sides.get(site.assetId);
    if (!side || side.hosts || side.signature || (side.detail ?? 0) < .35) continue;
    if (kept.some(other=>near(site,other,propGap) && (dense.has(site) || dense.has(other)))) {
      removed.push(site);
    } else kept.push(site);
  }
  const dropped = (x:number,z:number) => removed.some(s=>s.position[0]===x && s.position[1]===z);
  occupied.push(...best.boxes.filter(b=>!dropped(b.x,b.z)));
  for (const b of best.work) reserve?.(b);
  if (removed.length) best.notes.push(zone.name+' 密集主件旁减去 '+removed.length+' 件高细节配件，保留 '+(best.paired-removed.length)+' 件配件。');
  if (best.notes.length) report?.(best.notes.join(''));
  return best.sites.filter(s=>!s.companion || !removed.includes(s));
};
