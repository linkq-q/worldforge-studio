// All three materials travel as normal editable surface IDs. A palette
// belongs to the site, never to the district or to a particular prompt.
export const siteFinishes = {
  farm:   {grass:'mandala-farm-grass-fine', road:'mandala-farm-earth', yard:'site-clay'},
  garden: {grass:'site-shade', road:'site-sand', yard:'site-flagstone'},
  market: {grass:'site-meadow', road:'site-terracotta', yard:'site-flagstone'},
  square: {grass:'site-bank', road:'site-ochre', yard:'site-clay'},
  quay:   {grass:'site-bank', road:'site-cinder', yard:'site-clay'}
} as const;
export type SiteFinish = keyof typeof siteFinishes;
const families = Object.keys(siteFinishes) as SiteFinish[];
export function groundPalette(ground:SiteFinish|undefined, seed:number) {
  return siteFinishes[ground ?? families[(seed>>>0)%families.length]];
}
type Surface = (typeof siteFinishes)[SiteFinish][keyof typeof siteFinishes.farm];
// A beach finish is an explicit zone choice. Adding it to the rotating road
// palettes would reshuffle previously seeded maps and put sand on streets.
export const ISLAND_SAND = 'site-island-sand';
export type SiteMaterial = Extract<Surface,`site-${string}`> | typeof ISLAND_SAND;
const builtins = new Set<string>(Object.values(siteFinishes).flatMap(s=>Object.values(s)));
builtins.add(ISLAND_SAND);
export function isSiteMaterial(id: unknown): id is SiteMaterial {
  return typeof id==='string' && id.startsWith('site-') && builtins.has(id);
}
export function siteFinish(value:unknown): SiteFinish | undefined {
  return typeof value==='string' && Object.hasOwn(siteFinishes,value) ? value as SiteFinish : undefined;
}
