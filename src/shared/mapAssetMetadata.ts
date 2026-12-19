import type { ModelColliderPlan } from './modelBounds';

export type MapAssetSizeClass = 'small' | 'medium' | 'large';
export type AssetSlot = 'stairs' | 'ramp' | 'deck' | 'platform' | 'rail' | 'post';

// Older library saves removed colons from tags.
const SLOT_TAG = /^slot:?(stairs|ramp|deck|platform|rail|post)$/;
type SlotSource = { name?: string; tags?: string[]; libraryMetadata?: { tags?: string[]; landmark?: boolean } };

const KIT_TAG = /^kit-[a-z0-9][a-z0-9_-]{0,43}$/;
export function assetKit(asset: SlotSource): string | undefined {
  return asset.libraryMetadata?.tags?.find(tag => KIT_TAG.test(tag))
    ?? asset.tags?.find(tag => KIT_TAG.test(tag));
}

export function assetSlots(asset: SlotSource, inferName = true): AssetSlot[] {
  for (const tags of [asset.libraryMetadata?.tags, asset.tags]) {
    if (!tags) continue;
    const found = new Set<AssetSlot>();
    for (const tag of tags) {
      const match = SLOT_TAG.exec(tag);
      if (match) found.add(match[1] as AssetSlot);
    }
    if (found.size) return [...found];
  }
  // Exact names of the original alchemy library pieces, never substring matches.
  if (inferName && asset.name === '木梯') return ['stairs'];
  if (inferName && asset.name === '木质夹层') return ['deck'];
  return [];
}

const roles = ['anchor','host','screen','seat','detail','terrain','structure','prop'] as const;
type SpatialRole = typeof roles[number];

function artistRole(asset: SlotSource): SpatialRole | undefined {
  for (const tags of [asset.libraryMetadata?.tags,asset.tags]) {
    const role = roles.find(role=>tags?.includes('role-'+role));
    if (role) return role;
  }
}

/** Semantic preference only. Never grants walkable surfaces or modifies collision. */
export function assetSpatialRole(asset: SlotSource): SpatialRole {
  if (assetSlots(asset).length) return 'structure';
  if (asset.libraryMetadata?.landmark) return 'anchor';
  const given = artistRole(asset);
  if (given) return given;
  const name=asset.name ?? '';
  if (/桌|柜台|工作台|案板|table|counter/i.test(name)) return 'host';
  if (/椅|凳|chair|stool/i.test(name)) return 'seat';
  if (/书架|货架|衣柜|屏风|高柜|shelf|cabinet/i.test(name)) return 'screen';
  return 'prop';
}

/** Semantic analysis must not silently reassign the artist's structural slots. */
export function withAssetSlots(asset: SlotSource, tags: unknown = asset.tags): string[] {
  const plain = normalizeAssetTags(Array.isArray(tags) ? tags : asset.tags) ?? [];
  const role = artistRole(asset);
  const kit = assetKit(asset);
  const other = plain.filter(tag => !SLOT_TAG.test(tag) && (!kit || !KIT_TAG.test(tag)) && (!role || !tag.startsWith('role-')));
  return [...(role ? ['role-'+role] : []), ...assetSlots(asset, false).map((slot) => 'slot:' + slot), ...(kit ? [kit] : []), ...other].slice(0, 16);
}

export interface MapAssetLight {
  kind: 'point' | 'spot';
  color: string;
  intensity: number;
  range: number;
  offset: [number, number, number];
  direction?: [number, number, number];
  coneAngleDegrees?: number;
  penumbra?: number;
}

export function normalizeAssetTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tags = [...new Set(value
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => {
      const key = tag.trim().toLowerCase();
      if (key.startsWith('slot:')) return SLOT_TAG.test(key) ? key : '';
      return key.replace(/[^a-z0-9_-]/g, '').slice(0, 48);
    })
    .filter(Boolean))]
    .slice(0, 16);
  return tags.length > 0 ? tags : undefined;
}

export function normalizeMapAssetLight(value: unknown): MapAssetLight | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const input = value as Record<string, unknown>;
  if (input.kind !== 'point' && input.kind !== 'spot') return undefined;
  const color = typeof input.color === 'string' && /^#[0-9a-f]{6}$/i.test(input.color.trim())
    ? input.color.trim().toLowerCase()
    : '#ffd878';
  const offset = normalizeVector(input.offset, [0, 0, 0]);
  const direction = input.kind === 'spot' ? normalizeVector(input.direction, [0, -1, 0]) : undefined;
  return {
    kind: input.kind,
    color,
    intensity: clampNumber(input.intensity, 3, 0.5, 12),
    range: clampNumber(input.range, 7, 1, 20),
    offset,
    ...(direction ? { direction } : {}),
    ...(input.kind === 'spot' ? {
      coneAngleDegrees: clampNumber(input.coneAngleDegrees, 40, 10, 90),
      penumbra: clampNumber(input.penumbra, 0.4, 0, 1)
    } : {})
  };
}

function normalizeVector(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return value.slice(0, 3).map((entry, index) => (
    Number.isFinite(Number(entry)) ? Math.max(-10, Math.min(10, Number(entry))) : fallback[index]
  )) as [number, number, number];
}

function clampNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
}

export function assetFootprintRadius(plan: ModelColliderPlan): number {
  if (plan.boxes.length === 0) return 0.5;
  return Math.max(0.1, ...plan.boxes.map((box) => Math.max(
    Math.abs(box.min[0]),
    Math.abs(box.max[0]),
    Math.abs(box.min[2]),
    Math.abs(box.max[2])
  )));
}

export function assetSizeClass(radius: number): MapAssetSizeClass {
  if (radius < 0.8) return 'small';
  if (radius < 2.5) return 'medium';
  return 'large';
}
