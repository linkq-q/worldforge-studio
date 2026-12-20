import type { MapAsset } from '../shared/map';
import { buildModelColliderPlan, MAP_ASSET_COLLIDER_PROFILE } from '../shared/modelBounds';

const finishes = {
  alpine: ['积雪松木围栏', 0x495060, 0x65677a, 0x835845, 0x93644a, 0x443634, 0xf5f9ff],
  garden: ['青瓦院墙', 0x605b55, 0x948373, 0xe0c99e, 0xe7d6b5, 0x693c30, 0x405658],
  field: ['赭砖矮墙', 0x80655b, 0xab8f72, 0xbe6041, 0xd0774e, 0x924535, 0xe2af74],
  coast: ['堤岸围栏', 0x586368, 0x8a9c9d, 0x819e9c, 0x95b5ac, 0x495762, 0xe4c89a],
  yard: ['旧木护墙', 0x554842, 0x80695b, 0xb17b51, 0xc58c5b, 0x794f38, 0x5a5148]
} as const;
type Finish = keyof typeof finishes;
const code = (name: Finish) => 'asset-manduck-rim-v1-' + name;

/** An ordinary portable voxel asset. The same stock piece is available offline
 * for a first draft even when the planner or its model service was unavailable. */
export function bundledWall(id: string): MapAsset | undefined {
  const key = (Object.keys(finishes) as Finish[]).find((k) => code(k) === id);
  if (!key) return;
  const [name, foot, stone, field, light, beam, cap] = finishes[key];
  const snow = key === 'alpine',
    brick = key === 'field',
    plaster = key === 'garden';
  const nodes: unknown[] = [];
  function box(x: number, y: number, w: number, h: number, d: number, color: number) {
    nodes.push({
      id: 'w' + nodes.length,
      transform: { pos: [x, y + h / 2, 0] },
      mesh: { type: 'box', params: { width: w, height: h, depth: d }, color }
    });
  }
  // All skins share a solid sill and a continuous full-width core on either face.
  box(0, 0, 6, 0.48, 0.4, foot);
  box(0, 0.48, 6, 0.12, 0.44, stone);
  box(0, 0.6, 6, 1.5, 0.3, field);
  if (brick) {
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 5 + (j % 2); k++) {
        const end = j % 2 && (k === 0 || k === 5);
        const x = end ? (k === 0 ? -2.7 : 2.7) : 1.2 * (k - 2 - (j % 2) / 2);
        box(x, 0.61 + j * 0.37, (end ? 0.6 : 1.2) - 0.035, 0.342, 0.34, (k + j * 2) % 4 === 0 ? light : field);
      }
  } else if (plaster) {
    box(0, 0.7, 6, 1.28, 0.32, light);
    box(0, 1.96, 6, 0.11, 0.36, beam);
  } else {
    for (let j = 0; j < 5; j++) box(0, 0.61 + j * 0.295, 6, 0.268, 0.34, j % 3 === 1 ? light : field);
  }
  box(0, 2.1, 6, 0.14, 0.38, beam);
  box(0, 2.24, 6, 0.16, 0.5, cap);
  // Half posts from adjacent pieces meet at the joint.
  for (const s of [-1, 1]) {
    box(s * 2.91, 0, 0.18, 2.17, 0.47, brick ? beam : field);
    box(s * 2.88, 2.14, 0.24, 0.09, 0.49, beam);
    if (snow) box(s * 2.86, 2.22, 0.28, 0.18, 0.52, cap);
  }
  const modelJson = { name, type: 'lowpoly', format: 2, nodes };
  return {
    id,
    name,
    modelJson,
    mode: 'voxel',
    tags: ['manduck-perimeter', 'wall', key],
    prompt: name,
    createdAt: 0,
    updatedAt: 0,
    colliderPlan: buildModelColliderPlan(modelJson, MAP_ASSET_COLLIDER_PROFILE)
  };
}
export function themeWall(theme: string) {
  const key: Finish = /雪|冰川|极地|冬季|ski\b|glacier|snow|winter/i.test(theme)
    ? 'alpine'
    : /农场|农庄|牧场|farm|ranch/i.test(theme)
      ? 'field'
      : /寺|夜市|茶|园林|古镇|庭院|庙|集市|灯会|庭园|temple|garden|market/i.test(theme)
        ? 'garden'
        : /港|码头|沙滩|海|河|舟|水道|滑板|街头|车站|工业|skate|harbour|port|dock/i.test(theme)
          ? 'coast'
          : 'yard';
  return bundledWall(code(key))!;
}
