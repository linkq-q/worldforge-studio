import type { EditableMap, MapAsset, MapObject } from './map';
import { assetKit, assetSlots, type AssetSlot } from './mapAssetMetadata';
import { type MapFoundation } from './mapFoundation';
import { calculateModelVisualBounds } from './modelBounds';

export interface StructureKit {
  id: string;
  parts: Partial<Record<AssetSlot, MapAsset>>;
}

/** Resolve one coherent family, never a staircase and a deck from different packs. */
export function structureKits(assets: readonly MapAsset[]): StructureKit[] {
  const kits = new Map<string, StructureKit>();
  for (const asset of assets) {
    const id = assetKit(asset);
    if (!id || !asset.modelJson || asset.libraryMetadata?.enabled === false) continue;
    const kit = kits.get(id) ?? { id, parts: {} } as StructureKit;
    for (const slot of assetSlots(asset, false)) kit.parts[slot] ??= asset;
    kits.set(id, kit);
  }
  return [...kits.values()].filter(kit => kit.parts.deck && kit.parts.stairs);
}

export function structureKitBrief(assets: readonly MapAsset[]): string {
  const kits = structureKits(assets);
  if (!kits.length) return '没有完整建筑套装。保留可走的程序楼板和坡梯，勿捏造套装 ID。';
  return [
    '建筑套装 ID、示例与部件',
    ...kits.slice(0,12).map(k => [k.id, k.parts.stairs!.name, k.parts.deck!.name, Object.keys(k.parts).join('/')].join(' ')),
    '按主题选择一套。给首个 api.foundation 或 api.ramp 传 kit:"' + kits[0].id + '"（换成选中的 ID），后续自动沿用。楼梯自带侧栏时勿再叠加。架空板需要同套支承时传 posts:"corners"，默认不加柱。程序会避开梯口和路线尝试在长边局部配栏，勿重复铺满。'
  ].join('\n');
}

export function matchStructureKit(kits: readonly StructureKit[], theme: string) {
  const text = theme.toLowerCase();
  let best: StructureKit | undefined, score = -1;
  for (const kit of kits) {
    const words = new Set([kit.id.slice(4), ...Object.values(kit.parts).flatMap(asset =>
      [asset.name, ...(asset.tags ?? []), ...(asset.libraryMetadata?.tags ?? [])])]);
    let hits = 0;
    for (const word of words) {
      if (/^(role-|kit-|slot:)/.test(word)) continue;
      if (word.length > 1 && text.includes(word.toLowerCase())) hits += word.length;
      for (const pair of word.matchAll(/(?=([一-龥]{2}))/g)) if (text.includes(pair[1])) hits++;
    }
    if (hits > score) { best = kit; score = hits; }
  }
  return best;
}

/** Kit decks use panel fitting, keeping concave outlines and stair openings. */
export function kitSurface(kit: StructureKit, f: MapFoundation): MapAsset | undefined {
  if (f.shape === 'path') return;
  if (f.top !== 'level') {
    if (Math.cos(f.slopeDirection) < 1 - 1e-9) return;
    return f.top === 'steps' ? kit.parts.stairs : kit.parts.ramp;
  }
  if (f.support === 'deck') return kit.parts.deck;
  return f.shape === 'rounded-rectangle' ? kit.parts.platform : undefined;
}

export function accessorySize(asset: MapAsset): [number,number,number] {
  const {min,max} = calculateModelVisualBounds(asset.modelJson);
  return [max[0]-min[0],max[1]-min[1],max[2]-min[2]];
}

/** Validate every replacement before changing the first one. Attachments keep their world dimensions. */
export function changeStructureKit(map: EditableMap, assets: readonly MapAsset[], source: string, target: StructureKit) {
  const current = new Map(assets.map(asset => [asset.id,asset]));
  const roots = new Set(map.objects.filter(o => o.foundation?.kit === source).map(o => o.id));
  const changes: {object: MapObject; asset?: MapAsset; scale?: [number,number,number]}[] = [];
  for (const object of map.objects) {
    if (roots.has(object.id) && object.foundation) {
      const asset = kitSurface(target,object.foundation);
      if (!asset && object.assetId) throw new Error('所选套装缺少匹配的楼板或坡梯，已保留原套装');
      changes.push({object,asset});
      continue;
    }
    if (!object.parentId || !roots.has(object.parentId) || !object.assetId) continue;
    const from = current.get(object.assetId);
    if (!from || assetKit(from) !== source) continue;
    const slot = assetSlots(from,false).find(s => s==='rail' || s==='post');
    if (!slot) continue;
    const asset = target.parts[slot];
    if (!asset) throw new Error('所选套装缺少对应的栏杆或支柱，已保留原套装');
    const oldSize = accessorySize(from), nextSize = accessorySize(asset);
    const scale = object.transform.scale.map((factor,i) => factor*oldSize[i]/nextSize[i]) as [number,number,number];
    if (!scale.every(n=>Number.isFinite(n) && n>0)) throw new Error('套装部件尺寸不完整');
    changes.push({object,asset,scale});
  }
  for (const {object,asset,scale} of changes) {
    if (object.foundation) object.foundation.kit = target.id;
    object.assetId = asset?.id ?? null;
    if (scale) object.transform.scale = scale;
  }
  return changes.length;
}
