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

// Colour descriptions for the bundled architectural families. Unfamiliar
// kits still keep the author's names and tags, and require no registration.
const finishes: Record<string,[string,RegExp]> = {
  'kit-museum':['胡桃木梁、细木栏与黄铜包边，展厅与公共室内',/展厅|博物馆|画廊|演讲厅|讲堂|gallery|museum/],
  'kit-day':['象牙白板、薄荷青边条、浅木压顶，明亮的公共服务设施',/医院|医务|诊所|诊疗|门诊|药局|医疗|实验室|洁净|化验|clinic|hospital|laboratory/],
  'kit-spa':['桧木板、苔竹收边和透纸格，温泉与洗浴休息空间',/温泉|浴场|浴室|浴池|汤泉|汤屋|澡堂|竹庭|onsen|bathhouse|\bspa\b/],
  'kit-stage':['暗酒红绒面、深胡桃木与米金线脚，演出空间',/戏院|戏剧|剧场|剧院|舞台|音乐厅|歌舞厅|theat(?:er|re)|stage|opera/],
  'kit-foundry':['深蓝钢、琥珀黄条与外露梁，工业构件',/工厂|车间|铸造|货站|机械|车库|分拣|快递|工业|厂房|仓储|factory|garage/],
  'kit-loft':['深栗木、暖色木肋，木构与生活空间',/谷仓|木|农|营地|书|酒|修道|旅馆|戏院|剧院|修复|店|阁|山地|滑雪|山顶|theat(?:er|re)|lodge|barn/],
  'kit-jade':['墨绿梁、朱漆与浅色木板，传统装饰',/茶|朱漆|古镇|国风|庭院|廊桥|榫卯|东方|teahouse/],
  'kit-quay':['象牙白、藏青边与黄铜，滨水设施',/船|河岸|港|海|湖|滨水|航|潜水|水族馆|码头|marina|aquarium|pier/],
  'kit-stone':['奶白石、浅金与酒红收边，明亮大厅',/医院|医务|诊所|展厅|宫殿|博物馆|馆藏|美术馆|画廊|石砌|clinic|hospital|gallery|museum/]
};

export function structureKitBrief(assets: readonly MapAsset[], theme = ''): string {
  const kits = structureKits(assets);
  if (!kits.length) return '没有完整建筑套装。保留可走的程序楼板和坡梯，勿捏造套装 ID。';
  return [
    '建筑套装 ID、示例与部件',
    ...kits.slice(0,12).map(k => [k.id, k.parts.stairs!.name, k.parts.deck!.name, finishes[k.id]?.[0] ?? '', Object.keys(k.parts).join('/')].join(' ')),
    theme ? '依场景大面配色优先考虑 '+matchStructureKit(kits,theme)?.id+'。同时看板底、梁色和包边，避免将工厂警示条带进生活空间。' : '',
    '在首块架空板的 api.foundation 传 kit 字段，值用上表选中的 ID，沿用到同一区楼板和楼梯。默认 posts:"none"，勿加脚手架。上层临边由工具连续配栏，自动留出真实梯口和接桥。不要另造栏杆，也不要为飞行挖缺口。'
  ].join('\n');
}

export function matchStructureKit(kits: readonly StructureKit[], theme: string) {
  const text = theme.toLowerCase();
  const requested=kits.find(k=>text.split(/[^\w-]+/).includes(k.id));
  if (requested) return requested;
  let best: StructureKit | undefined, score = -1;
  for (const kit of kits) {
    const words = new Set([kit.id.slice(4), ...Object.values(kit.parts).flatMap(asset =>
      [asset.name, ...(asset.tags ?? []), ...(asset.libraryMetadata?.tags ?? [])])]);
    // An exact authored kit/name wins; a contextual colour match resolves
    // otherwise arbitrary first-row choices.
    // A dedicated room kit takes precedence over a broader material cue
    // such as "wood", unless the creator chose another kit by name.
    const dedicated=['kit-day','kit-spa','kit-stage'].includes(kit.id);
    let hits = finishes[kit.id]?.[1].test(text) ? (dedicated ? 4 : 1) : 0;
    for (const word of words) {
      if (/^(role-|kit-|slot:)/.test(word)) continue;
      if (word.length > 1 && text.includes(word.toLowerCase())) hits += word.length;
      for (const pair of word.matchAll(/(?=([一-龥]{2}))/g)) if (text.includes(pair[1])) hits++;
    }
    if (hits > score) { best = kit; score = hits; }
  }
  return score===0 ? kits.find(k=>k.id==='kit-museum') ?? kits.find(k=>k.id==='kit-loft') ?? best : best;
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
    const slot = assetSlots(from,false).find(s => s==='rail' || s==='post' ||
      (s==='deck' && / · (?:边梁|柱头|托梁|托座|墙垛)$/.test(object.name)));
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
