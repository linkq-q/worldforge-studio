import { localWorldTransform, type MapAsset, type MapObject } from '../shared/map';
import type { DressingPlan } from '../shared/mapDressing';
import { displayReserve } from '../shared/displayReserve';
import { inspectModelSpace } from '../shared/modelBounds';
import { bundledDisplaySet, displayWithFill, fixtureCount } from './manduckLibrary';

// A flat worktop can be used from either side. If a fixed back spans
// most of the desk from the surface up, the usable opening faces +Z.
export function counterOpening(asset: MapAsset, scale: number) {
  if (!asset.tags?.includes('stocked') || !asset.tags.includes('carry-top')) return;
  const g=inspectModelSpace(asset.modelJson);
  const gap=displayReserve(g,[scale,scale,scale],'top');
  if (!gap || !g.localBounds) return;
  const width=g.localBounds.max[0]-g.localBounds.min[0];
  const closed=g.parts.some(p=>p.max[2]<=0 && p.max[0]-p.min[0]>=width*.5 &&
    (p.min[1]-gap.min[1])*scale<=.05 && (p.max[1]-gap.min[1])*scale>=.5);
  if (closed) return (gap.min[0]+gap.max[0])*.5*scale;
}

// Pick a reviewed fixed arrangement only after the furniture has its final
// location. A library handle always designates the whole matching set.
// Only the chosen asset IDs and any real child objects go into the save.
export function furnishDisplays(
  objects: MapObject[], available: ReadonlyMap<string,MapAsset>, plans: DressingPlan[], seed: number, intent: string
) {
  const mounted = new Set(objects.flatMap(o => o.parentId ? [o.parentId] : []));
  const assigned = new Set([...mounted, ...plans.flatMap(p=>p.hosts)]);
  const groups = new Map<string,MapObject[]>();
  const selected = new Map<string,MapAsset>();
  const swaps: { host:string; from:string; to:string }[] = [];
  const optional: DressingPlan[] = [];
  const identical = /(?:完全一样|一模一样)|陈列(?:一致|相同)|相同的陈列|identical/i.test(intent);
  // A joke such as “只有书怕水” and a request for an open aisle do not
  // restrict the contents of the shelves. Respect actual dressing limits.
  const skip = identical || /空柜|(?:柜|架|桌面|陈列面|台面|格子)[^，。；\n]{0,6}(?:留空|空着|全空)|(?:不要|禁止|不得|不许|不(?:再)?(?:放|加|摆))[^，。；\n]{0,10}(?:额外|装饰|道具|摆件|陈列|小物|配件|东西|杂物|物品)|(?:只|仅)(?:放|摆|限|允许|能放)|\b(?:bare|empty) (?:shelves|counters?|tables?)|\b(?:avoid|without|no) (?:extra|props|objects|decorations|accessories)/i.test(intent);
  for (const o of objects) {
    // These are pending additions to an empty map. Outdoor structures receive
    // an automatic lock at construction. The lock and placement stay intact.
    if (!o.assetId || !o.visible || o.foundation || o.parentId || o.behavior || o.roomOpeningId ||
      !(available.get(o.assetId)?.tags?.includes('stocked') || fixtureCount(o.assetId) && available.has(o.assetId))) continue;
    const group = groups.get(o.assetId) ?? [];
    group.push(o);
    groups.set(o.assetId, group);
  }
  for (const [id, group] of groups) {
    const fixture=fixtureCount(id)>0;
    const full=/摆满|装满|塞满|填满|满满|packed|fully stocked/i.test(intent);
    if (fixture && (group.length<2 || identical || full)) continue;
    const kit = bundledDisplaySet(id);
    if (!kit) continue;
    const base = available.get(id)!;
    const at = base.tags?.includes('carry-inside') ? 'inside' : 'top';
    const choices = [base,...kit.versions];
    const varyFill = !fixture && at==='inside' && !skip && !full;
    let random = (seed^parseInt(id.slice(6,14),16))>>>0;
    const roll = () => (random=(Math.imul(random,1664525)+1013904223)>>>0)/4294967296;
    const history = new Map<string,MapObject[]>();
    const hosts:string[] = [];
    const near = (a:MapObject,b:MapObject) => Math.hypot(...a.transform.position.map((v,i)=>v-b.transform.position[i]));
    const geometry = fixture ? [] : choices.map(a=>inspectModelSpace(a.modelJson));
    // Start at one end, then visit close neighbours first even when the
    // layout program emitted the two ends of an aisle in alternating order.
    group.sort((a,b)=>a.transform.position[0]-b.transform.position[0] || a.transform.position[2]-b.transform.position[2]);
    const remaining = new Set(group);
    let prev = group[0];
    while (remaining.size) {
      const o = [...remaining].reduce((a,b)=>near(prev,b)<near(prev,a)?b:a);
      remaining.delete(o);
      prev = o;
      // Hosts are root objects. Measured placements use inverse model scale
      // together with a requested size, just as rendering and dressing do.
      const {scale}=localWorldTransform(o);
      const open = choices.flatMap((a,i)=>{
        if (i && (identical || mounted.has(o.id))) return [];
        if (fixture) {
          if (i && assigned.has(o.id) || !i && history.size && !assigned.has(o.id)) return [];
        } else if (!displayReserve(geometry[i],scale,at)) return [];
        const used = history.get(a.id) ?? [];
        const distance = Math.min(...used.map(other=>near(o,other)));
        return [{a,used,distance,order:(i+(seed>>>0))%choices.length}];
      });
      if (!open.length) continue;
      const best = open.sort((a,b)=>a.used.length-b.used.length || b.distance-a.distance || a.order-b.order)[0];
      // A single instance keeps the requested original. Use up the other
      // arrangements before repeating one in a row of matching displays.
      const choice = !history.size ? open.find(e=>e.a.id===id) ?? best : best;
      // Keep the first full reference in a run. Vary stock independently
      // of which frame arrangement was least recently used.
      // A nest request has no coordinates yet. Let it use the resulting
      // shelves, while an already mounted child locks the original display.
      const chance = varyFill && !mounted.has(o.id) && (history.size || group.length===1 && !assigned.has(o.id)) ? roll() : 1;
      const asset = chance<.7 ? displayWithFill(choice.a,chance<.33?'light':'medium') : choice.a;
      choice.used.push(o);
      history.set(choice.a.id,choice.used);
      if (asset.id!==id) {
        selected.set(asset.id,asset);
        swaps.push({host:o.id,from:id,to:asset.id});
      }
      if (!skip && !assigned.has(o.id)) hosts.push(o.id);
    }
    if (hosts.length && kit.loose.length) {
      for (const a of kit.loose) selected.set(a.id,a);
      optional.push({at,hosts,items:kit.loose.map(a=>a.id),accessory:true});
    }
  }
  return { assets:[...selected.values()], optional, swaps };
}
