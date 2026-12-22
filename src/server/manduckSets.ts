import type { FurnishInput } from './manduckFurnish';

/** Signature means local to this activity, not necessarily unique.
 * Facing seats share an axis even when older scripts offered a mixed list.
 * Other families opt in per group. A flat roof alone is never a signal. */
export function repeatedFront(input:FurnishInput, role:string, label:string, tags:string[]) {
  if (input.series===false || (input.around && !input.series) || (input.pattern==='field' && !(role==='seat' && input.series===true)) || input.pattern==='grove' ||
      !['host','seat','screen'].includes(role)) return false;
  // A bank of fitted storage draws on its measured footprint, even after
  // loose floor stations have used up the room's generic group allowance.
  if (input.pattern==='wall') return input.series===true && role!=='seat';
  const audience = role==='seat' || tags.includes('carry-seat') ||
    /排椅|连椅|看台|观众席|观演席|旁听席|坐席|坐凳|长凳|长椅|bench|bleacher|grandstand|seating|pew\b/i.test(label);
  return input.series===true || !!input.face && audience;
}

/** Only an unambiguous audience / performance pairing provides a direction
 * without a script property. Never guess a target from nearby furniture. */
export function viewingTarget<T extends {id:string;name:string}>(zone:T,zones:readonly T[]) {
  if (!/观众|观演|看台|观赛|观礼|观影|audience|grandstand|bleachers/i.test(zone.name)) return;
  const targets=zones.filter(z=>z.id!==zone.id && /舞台|台口|戏台|表演区|演出|赛场|比赛区|放映幕|银幕|\bstage\b|playing field/i.test(z.name) &&
    !/后台|侧台|候场|观众|看台|backstage/i.test(z.name));
  return targets.length===1 ? targets[0].id : undefined;
}

// Resolve aliases before associating shared accessories with their hosts.
export function furnishingSets(input: FurnishInput, resolve: (id: string) => string, expanded = false) {
  const partners = new Map<string, string[]>(), backings = new Map<string, string[]>();
  const values = (a: unknown, limit: number) =>
    Array.isArray(a) ? a.slice(0,limit).filter((v):v is string => typeof v === 'string' && !!v).map(resolve) : [];
  const companionLimit = expanded ? 32 : 8;
  const items = new Set<string>();
  const goods = new Map<string,string[]>();
  for (const set of Array.isArray(input.sets) ? input.sets.slice(0,12) : []) {
    if (typeof set?.host !== 'string' || !set.host) continue;
    const host = resolve(set.host);
    items.add(host);
    const stock=values(set.goods,8);
    if (stock.length) goods.set(host,[...new Set([...(goods.get(host)??[]),...stock])].slice(0,8));
    function bind(group: Map<string,string[]>, ids: string[]) {
      for (const id of ids) {
        const hosts = group.get(id) ?? [];
        if (!hosts.includes(host)) hosts.push(host);
        group.set(id, hosts);
      }
    }
    bind(partners, values(set.companions,companionLimit));
    bind(backings, values(set.backs,16));
  }
  return {
    items:[...new Set([...items, ...values(input.items,32)])].slice(0,32), partners, backings, goods,
    // A batch may contain twelve hosts. Its ninth station still needs access
    // to its own chair even when every previous station has a different one.
    companions:[...new Set([...partners.keys(), ...values(input.companions,companionLimit)])].slice(0,companionLimit),
    backs:[...new Set([...backings.keys(), ...values(input.backs,16)])].slice(0,16)
  };
}
