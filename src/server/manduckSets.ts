import type { FurnishInput } from './manduckFurnish';

// Resolve aliases before associating shared accessories with their hosts.
export function furnishingSets(input: FurnishInput, resolve: (id: string) => string) {
  const partners = new Map<string, string[]>(), backings = new Map<string, string[]>();
  const values = (a: unknown, limit: number) =>
    Array.isArray(a) ? a.slice(0,limit).filter((v):v is string => typeof v === 'string' && !!v).map(resolve) : [];
  const items = new Set<string>();
  for (const set of Array.isArray(input.sets) ? input.sets.slice(0,12) : []) {
    if (typeof set?.host !== 'string' || !set.host) continue;
    const host = resolve(set.host);
    items.add(host);
    function bind(group: Map<string,string[]>, ids: string[]) {
      for (const id of ids) {
        const hosts = group.get(id) ?? [];
        if (!hosts.includes(host)) hosts.push(host);
        group.set(id, hosts);
      }
    }
    bind(partners, values(set.companions,8));
    bind(backings, values(set.backs,16));
  }
  return {
    items:[...new Set([...items, ...values(input.items,32)])].slice(0,32), partners, backings,
    companions:[...new Set([...partners.keys(), ...values(input.companions,8)])].slice(0,8),
    backs:[...new Set([...backings.keys(), ...values(input.backs,16)])].slice(0,16)
  };
}
