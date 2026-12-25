import type { MapAsset, DetailPlacement } from '../shared/map';
import type { DressingPlan } from '../shared/mapDressing';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import { inspectModelSpace } from '../shared/modelBounds';
import { vehicle } from './manduckActivity';

type Source = { name: string; tags?: string[]; libraryMetadata?: MapAsset['libraryMetadata']; modelJson?: unknown };
type Placement = {
  referenceId: string;
  position?:number[];
  assetId: string | null;
  designGroupId?: string;
  roomOpeningId?: string;
  foundation?: unknown;
  attachment?: unknown;
};
type Slot = DetailPlacement['at'];
export interface NestRequest {
  host?: string;
  items: string[];
  at?: Slot;
  part?: string;
  zone?: string;
  decor?: boolean;
}

const contacts:Slot[] = ['mount','hang','suspend'];

// The model writes the entire program before assetSpace() runs. Offer one
// concrete, exposed surface now. The placement solver still checks the actual
// child, opening, neighbours, standing height and shared approaches later.
export function contactHint(asset:Source):string|undefined {
  const tags=[...asset.tags??[],...asset.libraryMetadata?.tags??[]];
  const roof=tags.includes('carry-under');
  if ((!roof && (!tags.includes('role-screen') || tags.includes('carry-seat'))) || tags.some(t=>
      ['no-carry','wall-mounted','door','place-wall','place-ceiling','carry-head'].includes(t)) || vehicle(asset.name)) return;
  const {parts,localBounds:b}=inspectModelSpace(asset.modelJson);
  if (!b) return;
  const scale=asset.libraryMetadata?.recommendedScale??1;
  // A broad flat face may actually be a glass cover, display or moving leaf.
  // Check its assembly too. Geometry alone cannot distinguish these from a panel.
  type Node = {id:string; parent?:string; label?:string; tags?:unknown; mesh?:{material?:unknown}};
  const nodes=(asset.modelJson as {nodes?:Node[]})?.nodes;
  const byId=new Map((Array.isArray(nodes)?nodes:[]).map(n=>[n.id,n]));
  function staticPanel(id:string) {
    const seen=new Set<string>();
    let n=byId.get(id);
    while(n) {
      if(seen.has(n.id) || /glass|glazed|door|hatch|drawer|玻璃|移门|柜门|检修门|抽屉/i.test(
        [n.id,n.label,JSON.stringify(n.tags),JSON.stringify(n.mesh?.material)].join(' '))) return false;
      seen.add(n.id);
      n=n.parent ? byId.get(n.parent) : undefined;
    }
    return true;
  }
  let hint:string|undefined, best=0;
  for (const p of parts) {
    if (!p.flatBoxTop || !p.nodeId || !/^[a-zA-Z0-9_.-]{1,48}$/.test(p.nodeId)) continue;
    const [w,h,d]=p.max.map((v,i)=>(v-p.min[i])*scale);
    if (w<.8 || (roof ? d<.8 || (p.min[1]-b.min[1])*scale<2.55 :
        h<.85 || d>.42 || (b.max[2]-p.max[2])*scale>.15)) continue;
    const area=w*(roof?d:h);
    if (area<=best || (!roof && !staticPanel(p.nodeId))) continue;
    const x=(p.min[0]+p.max[0])/2,y=(p.min[1]+p.max[1])/2,z=(p.min[2]+p.max[2])/2;
    if (parts.some(q=>q!==p && q.min[0]<x+.3/scale && q.max[0]>x-.3/scale && (roof ?
        q.min[2]<z+.3/scale && q.max[2]>z-.3/scale && q.min[1]<p.min[1]-.001 && q.max[1]>p.min[1]-.6/scale :
        q.min[1]<y+.3/scale && q.max[1]>y-.3/scale && q.max[2]>p.max[2]+.001))) continue;
    best=area;
    hint=(roof?'suspend:':'hang:')+p.nodeId;
  }
  return hint;
}
const slots: Slot[] = ['top', 'seat', 'inside', 'under', 'head', ...contacts];

export function carrierModelHint(tags: readonly string[]) {
  const supports = slots.filter((k) => tags.includes('carry-' + k));
  if (!supports.length) return '';
  const details = {
    mount: 'a clear horizontal box on the functional part, node ID mount_1',
    hang: 'a clear front-facing (+Z) vertical box panel, node ID hang_1',
    suspend: 'a high crosspiece with a flat underside, node ID suspend_1, clear below the hanging object',
    top: 'a broad horizontal box worktop',
    seat: 'exposed box seat pads near sitting height',
    head: 'a bare box head per figure, named head_1, head_2 etc. No hats, crests or hair on top',
    inside: 'a real open recess with a continuous flat shelf and a clear front',
    under: 'an open central passage with usable side space under the canopy'
  };
  const surface = supports.some(k => k === 'inside' || k === 'top');
  return [
    'Provide ' + supports.map(k => details[k]).join(' and ') + '.',
    surface
      ? [
          supports.includes('inside')
            ? 'Distribute built-in groups across several bays. Fit each group to the shelf\'s clear height. Use tall upright items or natural stacks in high bays, low objects on shallow tiers. Vary silhouettes and leave local gaps.'
            : 'On working surfaces, group varied built-in tools near the back or side.',
          'Leave a continuous free patch reachable from the front at hand height. Respect empty or explicitly counted designs.'
        ].join(' ')
      : 'Keep those contact areas clear for independent items.'
  ].join(' ');
}
export function surfaceFor(model: Source, at?: Slot): Slot | undefined {
  const tags = [...(model.tags ?? []), ...(model.libraryMetadata?.tags ?? [])];
  if (tags.includes('wall-mounted') || tags.includes('no-carry') || vehicle(model.name)) return;
  const offered = slots.filter((k) => tags.includes('carry-' + k));
  if (at && contacts.includes(at)) return at;
  if (at === 'head' && !offered.includes('head')) return;
  // A single seat can also offer an inset and an upper ledge. Keep the
  // planner's seated-height constraint and verify the physical pad below.
  if (at === 'seat' && assetSpatialRole(model) === 'seat' &&
      offered.includes('top') && offered.includes('inside')) return 'seat';
  if (at !== undefined) return slots.includes(at) && (!offered.length || offered.includes(at)) ? at : undefined;
  return offered[0] ?? (assetSpatialRole(model) === 'seat' ? 'seat' : 'top');
}

// Select by model or placement handle only after the complete layout exists.
// Separate calls using the same host are one pool, not additive fill passes.
export function bindDressing(
  requests: NestRequest[],
  placements: Placement[],
  model: (id: string) => Source | undefined,
  note: (message: string) => void,
  flexibleTops = false,
  perFloor = false
) {
  const plans = new Map<string, DressingPlan>();
  const seatPools = new Map<string,Set<string>>();
  const hints = new Map<string,string|undefined>();
  for (const req of requests) {
    if (!req.host && (!req.zone || !req.at || !slots.includes(req.at))) continue;
    let found = false;
    for (const p of placements) {
      if (
        !p.assetId ||
        p.attachment ||
        p.foundation ||
        p.roomOpeningId ||
        (req.host && req.host !== p.assetId && req.host !== p.referenceId) ||
        (req.zone && req.zone !== p.designGroupId)
      )
        continue;
      const src = model(p.assetId);
      if (!src) continue;
      const tags = [...(src.tags ?? []), ...(src.libraryMetadata?.tags ?? [])];
      const declared = tags.includes('carry-' + req.at);
      // For a zone request each measured host must resolve its own part.
      // Never redirect an explicitly named socket or a missing host.
      let inferred:string|undefined;
      if (flexibleTops && !declared && src.modelJson && (req.at==='hang' || req.at==='suspend')) {
        if (!hints.has(p.assetId)) hints.set(p.assetId,contactHint(src));
        const hint=hints.get(p.assetId);
        if (hint?.startsWith(req.at+':')) inferred=hint.slice(req.at.length+1);
      }
      if (!req.host && !declared && (!inferred || (req.part!==undefined && req.part!==inferred))) continue;
      const at = src && surfaceFor(src, req.at);
      if (!at) continue;
      const part=contacts.includes(at) ? (req.part===undefined ? inferred ?? at+'_1' :
        typeof req.part==='string' && req.part.length<=96 ? req.part.trim() : '') : undefined;
      if (part==='') continue;
      const items = req.items.filter((id) => id !== p.assetId && model(id));
      if (!items.length) continue;
      const key = JSON.stringify([
        p.assetId,
        p.designGroupId,
        perFloor && p.position ? Math.round(p.position[1]) : 0,
        at,
        part,
        !!req.decor,
        req.host === p.referenceId ? p.referenceId : ''
      ]);
      // One suggested model, never a whole zone or an instance picked by hand.
      const recess = flexibleTops && at === 'top' && req.host === p.assetId &&
        tags.includes('carry-top') && tags.includes('carry-inside');
      const group: DressingPlan = plans.get(key) ?? { at, ...(part?{part}:{}), hosts: [], items: [], decor: req.decor, recess };
      if (!recess) group.recess = false;
      if (!group.hosts.includes(p.referenceId) && group.hosts.length < 64) group.hosts.push(p.referenceId);
      group.items = [...new Set([...group.items, ...items])].slice(0, 8);
      plans.set(key, group);
      if (flexibleTops && at==='seat' && !req.decor && req.zone && req.host===p.assetId && items.length>=2) {
        const pool=seatPools.get(req.zone) ?? new Set<string>();
        for(const id of items) pool.add(id);
        seatPools.set(req.zone,pool);
      }
      found = true;
    }
    if (!found) note((req.host ? model(req.host)?.name ?? '候选主体' : req.zone + ' 区 ' + req.at) + ' 未匹配到落位主体、可用表面或有效配件，保留空位。');
  }
  const bound = [...plans.values()];
  // A zone-wide activity can have several seat designs. Only extend a
  // multi-item pool from a *style*, never a hand-picked instance. Keep
  // explicit groups first and let the measured pad/spacing checks decide.
  if(seatPools.size) {
    const assigned=new Set(bound.flatMap(group=>group.hosts));
    const extra=new Map<string,DressingPlan>();
    for(const p of placements){
      if (!p.assetId || !p.designGroupId || p.attachment || p.foundation || p.roomOpeningId || assigned.has(p.referenceId)) continue;
      const pool=seatPools.get(p.designGroupId);
      if(!pool) continue;
      const src=model(p.assetId);
      if (!src?.tags?.includes('carry-seat') && !src?.libraryMetadata?.tags?.includes('carry-seat')) continue;
      const key=JSON.stringify([p.designGroupId,p.assetId]);
      const group=extra.get(key) ?? {at:'seat' as const,hosts:[] as string[],items:[...pool].filter(id=>id!==p.assetId).slice(0,8)};
      if(group.hosts.length<64) group.hosts.push(p.referenceId);
      extra.set(key,group);
    }
    for(const group of extra.values()) if(group.hosts.length>=2 && group.items.length>=2) bound.push(group);
  }
  const reserved = new Set(bound.filter(group => group.at === 'inside').flatMap(group => group.hosts));
  for (const group of bound) if (!group.recess || group.hosts.some(id => reserved.has(id))) delete group.recess;
  return bound;
}
