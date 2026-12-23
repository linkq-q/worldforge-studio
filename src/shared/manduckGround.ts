// All three materials travel as normal editable surface IDs. A palette
// belongs to the site, never to the district or to a particular prompt.
export const siteFinishes = {
  farm:   {grass:'mandala-farm-grass-fine', road:'mandala-farm-earth', yard:'room-floor-chilli'},
  garden: {grass:'mandala-farm-grass-clusters', road:'mandala-farm-earth', yard:'room-floor-kiln'},
  market: {grass:'mandala-farm-grass-patches', road:'room-floor-onyx', yard:'room-floor-chilli'},
  square: {grass:'mandala-farm-grass-fine', road:'room-floor-onyx', yard:'room-floor-marine'},
  quay:   {grass:'mandala-farm-grass-clusters', road:'room-floor-kiln', yard:'room-floor-onyx'}
} as const;
export type SiteFinish = keyof typeof siteFinishes;
export function siteFinish(value:unknown): SiteFinish | undefined {
  return typeof value==='string' && Object.hasOwn(siteFinishes,value) ? value as SiteFinish : undefined;
}
