import type { MapAsset } from '../shared/map';
import { buildModelColliderPlan, MAP_ASSET_COLLIDER_PROFILE } from '../shared/modelBounds';

// The frame is the full aperture. All panes share the posts and end at
// their centre lines so wider openings have no double jambs or light leaks.
function ribbonWindow(bays: number, height: number, frame: number, trim: number, name: string): MapAsset {
  const width = bays * 1.8, depth = .22, rim = .12;
  const box = (id: string, x: number, y: number, z: number, w: number, h: number, d: number, color: number, glass = false) => ({
    id, transform: { pos: [x, y, z] },
    mesh: {
      type: 'box', params: { width: w, height: h, depth: d }, color,
      material: glass
        ? { roughness: .23, metalness: .02, opacity: .18, transparent: true }
        : { roughness: .66, metalness: .02 }
    }
  });
  const inner = width - 2 * rim, span = inner / bays;
  const nodes = [-1, 1].flatMap(s => [
    box('side'+s, s*(width-rim)/2, height/2, 0, rim, height-2*rim, depth, frame),
    box('rail'+s, 0, height/2+s*(height-rim)/2, 0, width, rim, depth, frame)
  ]);
  for (let i = 1; i < bays; i++) {
    nodes.push(box('bar'+i, -inner/2+span*i, height/2, 0, .085, height-2*rim, .15, frame));
  }
  nodes.push(box('transom', 0, height-.68, 0, inner, .07, .17, frame));
  nodes.push(box('sill', 0, rim+.023, .058, inner, .046, .104, trim));
  for (let i = 0; i < bays; i++) {
    nodes.push(box('glass'+i, -inner/2+span*(i+.5), height/2, -.02, span, height-2*rim, .024, 0x9ac9dc, true));
  }
  const modelJson = { name, type: 'lowpoly', format: 2, nodes };
  return {
    id: 'asset-b74600'+String(bays).padStart(2,'0')+'-ribbon-v1', name,
    prompt: '连续横向格框，淡蓝透明玻璃，不带墙体。按实测宽高开洞。',
    tags: ['use-architecture','role-screen','place-wall','interior','window','inset','daylight','glass','no-carry'],
    createdAt: 0, updatedAt: 0, mode: 'voxel', modelJson,
    colliderPlan: buildModelColliderPlan(modelJson, MAP_ASSET_COLLIDER_PROFILE)
  };
}

export function ribbonWindows(): MapAsset[] {
  return [
    ribbonWindow(4, 2.4, 0x365769, 0xc58e5b, '海蓝四联长窗'),
    ribbonWindow(6, 3.2, 0x2a6466, 0xe7bd7a, '松石六联长窗'),
    ribbonWindow(8, 3.6, 0x354553, 0xbfa789, '墨灰八联长窗')
  ];
}
