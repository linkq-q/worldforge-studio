import { furnishZone, type FloorBox } from './manduckFurnish';

type Site = ReturnType<typeof furnishZone>[number];

// Match the radius at which the placement solver already separates identical busy models.
const near = (a: Site, b: Site, radius = 5.4) => Math.hypot(a.position[0]-b.position[0], a.position[1]-b.position[1]) < radius;
const primary = (s: Pick<Site, 'companion' | 'backing'>) => !s.companion && !s.backing;

/** Choose one complete legal arrangement before emitting any objects or reserving work areas. */
export const furnishOutdoorZone: typeof furnishZone = (...args) => {
  const [map, zone, items, occupied, pattern, requested, existing, spawn, maxBackings, reserve, report, checks] = args;
  if (map.sceneMode === 'indoor' || requested < 2 || pattern === 'wall' || pattern === 'aisle') return furnishZone(...args);

  const fronts = new Map(items.filter(primary).map(item => [item.assetId,item]));
  const sides = new Map(items.filter(i => i.companion).map(item => [item.assetId,item]));
  const busy = (s: Site) => (fronts.get(s.assetId)?.detail ?? 0) >= .35;
  const arrange = (offset: number, order = items) => {
    const boxes = [...occupied], work: FloorBox[] = [], notes: string[] = [];
    const sites = furnishZone({...map,seed:map.seed+offset}, zone, order, boxes, pattern,
      requested, existing, spawn, maxBackings, b=>work.push(b), s=>notes.push(s), checks);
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
