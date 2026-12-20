import { normalizeUniqueObjects } from '../shared/manduckUnique';
import { familyName } from './manduckVariant';

type Placement = {
  referenceId: string;
  assetId: string | null;
  name: string;
  designGroupId?: string;
  assemblyId?: string;
  bridgeWaterId?: string;
  roomOpeningId?: string;
  connection?: unknown;
  attachment?: {parentId:string};
  foundation?: {linkedObjectIds:string[]};
};
type Model = {
  name: string;
  key?: string;
  tags?: string[];
  libraryMetadata?: {tags?: string[]; landmark?:boolean};
};

const family = (value:string) => familyName(value) || value.trim().toLowerCase();

/** Only filter new placement intents. References, parent transforms and authored structures stay intact. */
export function enforceUniqueObjects(
  names: string[], placements: Placement[], assets: ReadonlyMap<string,Model>,
  requests: ReadonlyMap<string,Model>, reservedBy: ReadonlyMap<string,string>,
  report: (key:string, message:string, repaired:boolean)=>void
) {
  const limits = new Map(normalizeUniqueObjects(names).map(name=>[family(name), name]));
  if (!limits.size) return;
  const protectedIds = new Set<string>();
  const signatures = new Set<string>();
  const matches = new Map<Placement,string[]>();
  const parents = new Map<string,string>();
  for (const item of placements) {
    const id = item.assetId ?? '';
    const model = assets.get(id), request = requests.get(id);
    const tags = [...model?.tags??[], ...model?.libraryMetadata?.tags??[], ...request?.tags??[]];
    // Exact semantic labels only. A bridge pier is not a second bridge.
    const labels = [item.name, model?.name, request?.name, request?.key, ...tags];
    const terms = new Set(labels.filter((s):s is string=>!!s).map(family).filter(k=>limits.has(k)));
    if (terms.size) matches.set(item,[...terms]);

    if (item.attachment) parents.set(item.referenceId,item.attachment.parentId);
    for (const ref of item.foundation?.linkedObjectIds ?? []) protectedIds.add(ref);
    const signature = reservedBy.has(id) && reservedBy.get(id)===item.designGroupId && !signatures.has(id);
    if (signature) signatures.add(id);
    if (signature || item.foundation || item.connection || item.bridgeWaterId || item.roomOpeningId ||
        item.assemblyId || model?.libraryMetadata?.landmark ||
        tags.some(tag=>['fixed','landmark','signature','role-anchor'].includes(tag))) {
      protectedIds.add(item.referenceId);
    }
  }
  // A protected child also keeps its full supporting chain.
  for (const id of protectedIds) {
    const parent = parents.get(id);
    if (parent) protectedIds.add(parent);
  }
  const occupied = new Set<string>(), conflicts = new Set<string>();
  for (const [item,terms] of matches) if (protectedIds.has(item.referenceId)) {
    for (const term of terms) {
      if (occupied.has(term)) conflicts.add(term);
      occupied.add(term);
    }
  }
  const skipped = new Map<string,number>(), removed = new Set<string>();
  // The planner emits a parent before its attachments. A child of an omitted
  // host must not float, consume a limit or fall back to an unrelated ground site.
  for (const item of placements) {
    if (protectedIds.has(item.referenceId)) continue;
    if (item.attachment && removed.has(item.attachment.parentId)) {
      removed.add(item.referenceId);
      continue;
    }
    const terms = matches.get(item);
    if (!terms) continue;
    const used = terms.find(k=>occupied.has(k));
    if (used) {
      removed.add(item.referenceId);
      skipped.set(used,(skipped.get(used)??0)+1);
    } else for (const term of terms) occupied.add(term);
  }
  if (removed.size) placements.splice(0,placements.length,...placements.filter(p=>!removed.has(p.referenceId)));
  for (const [term,count] of skipped) report('unique:skip:'+term,
    '按全图最多一件的要求，跳过「'+limits.get(term)+'」的 '+count+' 个重复件及其附属物。',true);
  for (const term of conflicts) report('unique:conflict:'+term,
    '「'+limits.get(term)+'」有多个受保护的地标或关联设施，已保留，请核对重复限制。',false);
}
