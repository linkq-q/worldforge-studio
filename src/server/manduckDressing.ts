import type { MapAsset, DetailPlacement } from '../shared/map';
import type { DressingPlan } from '../shared/mapDressing';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import { vehicle } from './manduckActivity';

type Source = { name: string; tags?: string[]; libraryMetadata?: MapAsset['libraryMetadata'] };
type Placement = {
  referenceId: string;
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
  flexibleTops = false
) {
  const plans = new Map<string, DressingPlan>();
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
      // Zone-wide placement needs an explicit affordance on the host. An
      // invalid or missing handle must never become a broader selection.
      if (!req.host && ![...(src?.tags ?? []), ...(src?.libraryMetadata?.tags ?? [])].includes('carry-' + req.at)) continue;
      const at = src && surfaceFor(src, req.at);
      if (!at) continue;
      const part=contacts.includes(at) ? (req.part===undefined ? at+'_1' :
        typeof req.part==='string' && req.part.length<=96 ? req.part.trim() : '') : undefined;
      if (part==='') continue;
      const items = req.items.filter((id) => id !== p.assetId && model(id));
      if (!items.length) continue;
      const key = JSON.stringify([
        p.assetId,
        p.designGroupId,
        at,
        part,
        !!req.decor,
        req.host === p.referenceId ? p.referenceId : ''
      ]);
      const tags = [...(src.tags ?? []), ...(src.libraryMetadata?.tags ?? [])];
      // One suggested model, never a whole zone or an instance picked by hand.
      const recess = flexibleTops && at === 'top' && req.host === p.assetId &&
        tags.includes('carry-top') && tags.includes('carry-inside');
      const group: DressingPlan = plans.get(key) ?? { at, ...(part?{part}:{}), hosts: [], items: [], decor: req.decor, recess };
      if (!recess) group.recess = false;
      if (!group.hosts.includes(p.referenceId) && group.hosts.length < 64) group.hosts.push(p.referenceId);
      group.items = [...new Set([...group.items, ...items])].slice(0, 8);
      plans.set(key, group);
      found = true;
    }
    if (!found) note((req.host ? model(req.host)?.name ?? '候选主体' : req.zone + ' 区 ' + req.at) + ' 未匹配到落位主体、可用表面或有效配件，保留空位。');
  }
  const bound = [...plans.values()];
  const reserved = new Set(bound.filter(group => group.at === 'inside').flatMap(group => group.hosts));
  for (const group of bound) if (!group.recess || group.hosts.some(id => reserved.has(id))) delete group.recess;
  return bound;
}
