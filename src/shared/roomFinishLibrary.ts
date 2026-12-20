import type { ManduckIndoorPreset } from './map';
import type { InteriorSurfaceRecipe, SurfaceFinishRecipe } from './interiorArtDirection';

// Each line is a complete pair. The key persists in the map. Colours are sRGB,
// repeats are metres, and the last palette is the quiet side-wall paint.
export type WallPattern =
  | 'glaze'
  | 'finger'
  | 'stack'
  | 'metro'
  | 'lattice'
  | 'timber'
  | 'flute'
  | 'panel'
  | 'stripe'
  | 'frame'
  | 'border'
  | 'cushion'
  | 'batten'
  | 'brick'
  | 'plate'
  | 'clay'
  | 'linen'
  | 'lining';
export type FloorPattern =
  | 'slab'
  | 'octagon'
  | 'mosaic'
  | 'insert'
  | 'chips'
  | 'tatami'
  | 'planks'
  | 'basket'
  | 'parquet'
  | 'herring'
  | 'checker'
  | 'offset'
  | 'course'
  | 'hex';
type Pair = [
  id: string,
  label: string,
  wall: WallPattern,
  wallScale: number,
  wallColors: string,
  floor: FloorPattern,
  floorScale: number,
  floorColors: string,
  paint: string
];

function colors(hex: string) {
  return hex.split(' ').map((c) => '#' + c);
}

export const roomFinishStyles = {
  glaze: { name: '柔亮釉面', roughness: 0.34 },
  timber: { name: '木蜡半哑', roughness: 0.58 },
  stone: { name: '磨砂石材', roughness: 0.76 },
  paper: { name: '细哑墙纸', roughness: 0.87 },
  linen: { name: '亚麻织物', roughness: 0.95 },
  enamel: { name: '烤漆面板', roughness: 0.44 }
} as const;
export type RoomFinishStyle = keyof typeof roomFinishStyles;
export function isRoomFinishStyle(style: unknown): style is RoomFinishStyle {
  return typeof style === 'string' && Object.prototype.hasOwnProperty.call(roomFinishStyles, style);
}

function styleFor(pattern: WallPattern | FloorPattern): RoomFinishStyle {
  switch (pattern) {
    case 'glaze':
    case 'finger':
    case 'stack':
    case 'metro':
    case 'slab':
    case 'octagon':
    case 'insert':
    case 'mosaic':
    case 'checker':
    case 'hex':
      return 'glaze';
    case 'planks':
    case 'basket':
    case 'herring':
    case 'parquet':
    case 'timber':
    case 'panel':
    case 'batten':
    case 'flute':
    case 'frame':
      return 'timber';
    case 'plate':
      return 'enamel';
    case 'chips':
    case 'course':
    case 'offset':
    case 'brick':
    case 'clay':
      return 'stone';
    case 'linen':
    case 'cushion':
    case 'tatami':
      return 'linen';
    default:
      return 'paper';
  }
}

function swatch<T extends WallPattern | FloorPattern>(
  id: string,
  surface: 'floor' | 'wall',
  pattern: T,
  scale: number,
  palette: string
) {
  const finishStyle = styleFor(pattern);
  const recipe: InteriorSurfaceRecipe =
    surface === 'wall'
      ? finishStyle === 'glaze'
        ? 'tile.ceramic'
        : 'wallpaper.geometric'
      : pattern === 'herring'
        ? 'wood.herringbone'
        : ['planks', 'parquet', 'basket', 'tatami'].includes(pattern)
          ? 'wood.plank'
          : finishStyle === 'stone'
            ? 'tile.stone'
            : 'tile.ceramic';
  const roughness = roomFinishStyles[finishStyle].roughness;
  return {
    id: 'room-' + surface + '-' + id,
    surface,
    pattern,
    scale,
    palette: colors(palette),
    recipe,
    roughness,
    jointWidth: pattern === 'glaze' ? 0.025 : pattern === 'slab' ? 0.014 : finishStyle === 'timber' ? 0.013 : 0.019,
    variation: 0.12,
    finishStyle
  };
}

function collection(name: string, light: ManduckIndoorPreset, pairs: Pair[]) {
  return {
    name,
    light,
    looks: pairs.map(([id, label, wall, ws, w, floor, fs, f, p]) => ({
      id,
      label,
      light,
      paint: colors(p),
      lining: swatch('lining-' + id, 'wall', 'lining', 2.65, p),
      wall: swatch(id, 'wall', wall, ws, w),
      floor: swatch(id, 'floor', floor, fs, f)
    }))
  };
}

// prettier-ignore
export const finishCollections = [
  collection('釉面 · 湿区与白色器物', 'clean-daylight', [
    ['bay', '深湾蓝釉', 'glaze', 2.8, '224558 447782 1f3848', 'slab', 1.35, '91b3b7 42666f 7dabae', '427385 295365 90c3c8'],
    ['lagoon', '青池竖砖', 'finger', 1.65, '286660 68938a 9fc6ac', 'octagon', 1.1, '89aba3 547879 e0dfc6', '99b6aa 78958e e0e2cd'],
    ['porcelain', '霜白长瓷', 'stack', 1.85, 'cadbd4 749ea7 395e82', 'mosaic', 1.25, '708f9f 546e87 a4c5c6', '91aaa9 728d94 749ead'],
    ['soda', '薄荷横砖', 'metro', 1.42, '68a499 416e6d b3cfc2', 'insert', 1.3, 'b2c4b9 7b9f99 297680', 'd2dfd0 b4c7bf aac2ba'],
    ['coral', '珊瑚小方釉', 'glaze', 0.86, 'c68d77 925e54 f0c59e', 'chips', 1.7, '8eb6b0 76a29d ecbd97', 'e2c8aa c2aa9b e4b792']
  ]),
  collection('茶室 · 自然与庭院', 'warm-workshop', [
    ['jade', '茶青纸格', 'lattice', 2.25, '5e7e6d 365b4d a9b99f', 'tatami', 1.35, 'bfab79 7d794f d3be88', 'cdc29b 999370 d9cd9d'],
    ['ginkgo', '秋栗木格', 'timber', 1.12, '936c47 644326 bf9e74', 'planks', 0.56, 'a47c54 705138 cda277', 'd6be90 af9367 d9c7ac'],
    ['reed', '苇席暗青', 'flute', 1.6, '354f46 203633 948664', 'basket', 1.65, 'b49b71 7c6c4e d6bc8d', 'bec1a1 8c9075 a8b198'],
    ['tea', '松烟镶板', 'panel', 2.1, '305b50 183c37 8a9c79', 'basket', 2.18, 'ad7d54 774e39 e0b578', 'e1c9a2 aa9476 f0d6ac'],
    ['plum', '梅染绢条', 'stripe', 1.55, '774753 613142 b88c74', 'herring', 1.1, 'b88a66 81593c d29c71', 'd8b7a4 ca9d81 cb8d74']
  ]),
  collection('舞台 · 演出与聚光', 'gallery', [
    ['opera', '酒红剧场', 'frame', 2.7, '733b47 3d202a c29964', 'herring', 1.28, '99664a 70442f c49366', 'c5a587 9d7c66 c9ab78'],
    ['cosmos', '靛蓝细边', 'border', 2.25, '293658 152346 b49664', 'insert', 1.8, '817781 514b5d d5b676', '52617b 354362 8592ac'],
    ['velvet', '绛紫软包', 'cushion', 1.95, '623f51 3f2b39 947584', 'planks', 0.68, '9a705f 674738 d2a17c', 'ad8790 926d75 d59b80'],
    ['cabaret', '湖蓝剧场', 'panel', 2.36, '215363 163945 84a096', 'checker', 1.96, 'ba9e79 947757 836058', '91a39b 638585 deb985'],
    ['studio', '暮蓝隔音板', 'batten', 1.75, '394768 223653 79839e', 'slab', 2.4, '7884a3 434e77 b5bde2', '7285a5 505b81 a0a4ce']
  ]),
  collection('作坊 · 生产与仓储', 'warm-workshop', [
    ['kiln', '红窑烤砖', 'brick', 2.3, 'a26148 602d26 ca8a64', 'offset', 1.75, '9a806a 6a5647 c7a184', 'cbb392 92795c d9b386'],
    ['foundry', '铜绿铁板', 'plate', 2.65, '476762 2d4e4a 87947b', 'course', 1.55, 'a29680 756c5c c1b49b', 'c3b599 a19074 d7a46b'],
    ['oak', '橡木护墙', 'timber', 1.75, '98663e 6b472d cd9654', 'parquet', 2.25, 'b99266 886240 d3b488', 'dbc7a5 b3a084 d8ad72'],
    ['harbor', '海港蓝板', 'batten', 1.95, '467785 285559 b6cec6', 'planks', 0.86, 'a98059 714a33 caa57e', 'c2c4ac 899994 dac9a8'],
    ['clay', '赭泥横墙', 'clay', 2.45, 'a97458 694636 c29878', 'hex', 1.5, 'b78b6a 815d49 d2a482', 'e0be93 c89777 d68855']
  ]),
  collection('展馆 · 博物与典藏', 'gallery', [
    ['salon', '翡翠展廊', 'frame', 2.5, '375952 26423f c4a46b', 'basket', 2.05, 'a87b51 764d35 ca9462', 'd5c8a9 b5a680 ebdcb5'],
    ['ivory', '象牙丝框', 'border', 2, 'd8c9a9 a4977a 87643d', 'octagon', 1.65, 'c5b799 978769 53766e', 'dae1cb a9b69f e4ca9c'],
    ['onyx', '墨玉金嵌', 'flute', 1.6, '344952 253842 b7996e', 'slab', 2.75, 'aca598 706b63 cec8b2', '849590 5b7373 a99770'],
    ['museum', '青灰石板', 'clay', 2.65, '506575 364859 8497a1', 'herring', 1.42, 'ac8256 835b43 dbac7e', 'ccc3ac 999085 c1a26b'],
    ['archive', '红木藏书', 'panel', 2.15, '774637 462921 b77e4f', 'parquet', 2.18, 'a16d47 72452f d6a074', 'cdb08d a68c6d c98749']
  ]),
  collection('公共 · 明亮活动室', 'gallery', [
    ['lemon', '蜂蜜窄条', 'stripe', 1.24, 'd4ad6e a7824f f1daad', 'checker', 1.84, 'a6c4b4 71978f 7caca4', 'eddbb3 d4ba82 f9bc54'],
    ['kite', '海盐格窗', 'lattice', 2.45, '699ba3 436e7a c1d9cf', 'chips', 1.95, 'cebd9f a3957a 69a7b4', 'bad5ce 95bbb9 eec78e'],
    ['cloud', '晴空方格', 'cushion', 1.45, '8dafbb 66929f cbdcd9', 'hex', 1.62, 'b9c9cc 8da9af ecd2a8', 'd9d3bb c7bba1 a0c2cf'],
    ['circus', '赤陶竖砖', 'finger', 2.2, 'a96a55 784335 d59773', 'planks', 0.81, 'b58f68 70523b d5b98d', 'd3bca2 a27b69 e8d6b9'],
    ['jelly', '淡粉亚麻', 'linen', 2.15, 'c6a7a3 a07e79 e6cac4', 'insert', 1.52, 'b9b0a8 94847c 6f7784', 'e4ceb2 d29d9d f3c982']
  ]),
  collection('餐饮 · 食物与市集', 'warm-workshop', [
    ['bistro', '赤茶镶板', 'panel', 1.74, 'a06251 713d36 cb9975', 'checker', 1.67, 'c3a17a 896e55 90785c', 'e4c9a4 ca9c71 d98061'],
    ['mint', '薄荷餐车', 'metro', 1.8, '498075 2d655f aaceaf', 'octagon', 1.38, 'c9bd9e a28f71 47796c', 'c6ccae 9eab87 619680'],
    ['cocoa', '可可窄木', 'batten', 1.29, '845942 573a32 b98e63', 'basket', 1.72, 'c49663 86613e e5b875', 'edcf9b b8906c 905435'],
    ['chilli', '红酱砖墙', 'stack', 1.45, '954e40 612f2a c58e67', 'offset', 1.93, 'ad8060 83563e d69b76', 'dbb886 b1855b c56b43'],
    ['toffee', '奶油纸格', 'lattice', 2.1, 'e2cb99 bd9467 8d5739', 'herring', 1.26, 'b1845b 875d3e d4aa76', 'ead6af b69d77 bd8159']
  ]),
  collection('工装 · 机械与交通', 'clean-daylight', [
    ['marine', '靛青机库', 'plate', 2.85, '33586e 20394b 7c9ca2', 'slab', 2.45, '849b9e 526569 b3c6c1', '8da9ae 527486 e5ac56'],
    ['signal', '松绿站厅', 'glaze', 1.37, '417367 305047 b7c8a7', 'chips', 2.03, 'a1ae9e 778b81 e6c679', 'bac9b3 869c89 e6c679'],
    ['rail', '旧城车站', 'brick', 2.5, '98664b 634a34 dcb37e', 'insert', 2.03, 'baa389 847760 456e6d', 'c1bba8 9d9481 a86c51'],
    ['flight', '雾蓝金属', 'plate', 2.1, '7897a3 47616c d0dadb', 'course', 1.89, 'a4aeaa 70807d c1d3cb', 'c0d0d0 8fa2a5 eac570'],
    ['grid', '夜班横格', 'stack', 2.25, '2e4c53 1e373c 7f9c9c', 'hex', 1.75, '718783 475955 90bcb1', '669292 38626d 79d7ba']
  ]),
  collection('起居 · 日常与办公', 'gallery', [
    ['home', '暖杏墙布', 'linen', 1.45, 'c69f79 956947 f2ddaf', 'planks', 0.67, 'ac825f 835a3a ddb991', 'e1c7a0 a58d6e c5945d'],
    ['lounge', '蓝灰会客', 'border', 1.88, '748193 4c5865 b9b9ad', 'parquet', 2.18, 'a99276 816447 d3b087', 'c2c4b6 a2a597 e2ae75'],
    ['office', '青档案柜', 'panel', 1.68, '748474 455b50 aab59a', 'slab', 1.65, 'a4a08b 767565 c7beaa', 'c9c7ae 8b987c d0aa67'],
    ['hotel', '紫藤旅店', 'stripe', 2.2, '816780 694d63 af939c', 'basket', 1.64, 'af8264 8b5947 e2b595', 'd4b5ab a88383 c38b77'],
    ['cedar', '松木小屋', 'timber', 1.26, 'a77a56 664630 d8ae72', 'herring', 1.22, 'bb925f 865f40 e8c08d', 'dcc297 a78e65 bb7d45']
  ]),
  collection('自然 · 园艺与疗愈', 'clean-daylight', [
    ['fern', '羊齿温室', 'lattice', 1.85, '598675 3b6959 b3c99a', 'hex', 1.31, 'adb798 828f77 cfd7ac', 'c4d1b6 8faa8e e0c070'],
    ['petal', '藕粉绗缝', 'cushion', 1.75, 'c4938d 956b66 e3b9aa', 'mosaic', 1.57, 'c4afa0 997f71 e7c8ae', 'eed9b9 cab196 e6a995'],
    ['pond', '碧池窄釉', 'finger', 1.34, '438282 306169 87c3ad', 'course', 1.48, 'a8baad 748477 cdd8bc', 'b5cbbd 82a598 7ca68e'],
    ['grain', '麦秆纸墙', 'linen', 1.65, 'c8a873 976f46 ead6a7', 'tatami', 1.58, 'b7a479 8a7654 d9c78b', 'dfceb0 b69e74 d2a15a'],
    ['dawn', '晨雾细纹', 'stripe', 1.64, '8aaca4 68908c b6cbad', 'chips', 1.8, 'b8c7be 8ea59a e3ccac', 'd7d8bf aab3a6 789c8e']
  ])
];

const all = finishCollections.flatMap((c) => c.looks);
const pairs = new Map(all.map((p) => [p.id, p]));
const finishes = new Map(all.flatMap((p) => [p.floor, p.wall, p.lining]).map((s) => [s.id, s]));

export function roomLook(id: unknown) {
  return typeof id === 'string' ? pairs.get(id) : undefined;
}
export function roomFinish(id: unknown) {
  return typeof id === 'string' ? finishes.get(id) : undefined;
}

export interface RoomFinishChoice {
  look?: string;
  wall?: string;
  floor?: string;
}

// Only known short keys cross the editor, planner and replay boundaries.
export function normalizeFinishChoice(input: unknown): RoomFinishChoice | undefined {
  if (!input || typeof input !== 'object') return;
  const choice: RoomFinishChoice = {};
  for (const key of ['look', 'wall', 'floor'] as const) {
    const item = roomLook((input as RoomFinishChoice)[key]);
    if (item) choice[key] = item.id;
  }
  return Object.keys(choice).length ? choice : undefined;
}

export const floorLabels: Record<FloorPattern, string> = {
  slab: '大方砖',
  octagon: '八角嵌砖',
  mosaic: '拼花釉砖',
  insert: '角嵌地砖',
  chips: '水磨石',
  tatami: '编织席',
  planks: '长木板',
  basket: '篮编拼木',
  parquet: '细方拼木',
  herring: '人字拼木',
  checker: '双色棋盘',
  offset: '错缝石板',
  course: '横铺石材',
  hex: '六角地砖'
};

export function resolveFinishChoice(automatic?: RoomFinishChoice, manual?: RoomFinishChoice) {
  const look = roomLook(manual?.look) ?? roomLook(automatic?.look);
  const select = (k: 'wall' | 'floor') =>
    roomLook(manual?.[k]) ?? roomLook(manual?.look) ?? roomLook(automatic?.[k]) ?? look;
  return { look, wall: select('wall')?.wall, floor: select('floor')?.floor };
}

export type RoomFinish = NonNullable<ReturnType<typeof roomFinish>>;
export function finishRecipe(swatch: RoomFinish): Omit<SurfaceFinishRecipe, 'seed' | 'rotation'> {
  const { id, recipe, scale, palette, jointWidth, variation, roughness, finishStyle } = swatch;
  return {
    materialId: id,
    recipe,
    scale,
    palette: palette.slice(),
    jointWidth,
    variation,
    roughness,
    finishStyle,
    relief: 1
  };
}

export function roomFinishStyle(f: Pick<SurfaceFinishRecipe, 'finishStyle' | 'materialId'>) {
  return isRoomFinishStyle(f.finishStyle) ? f.finishStyle : (roomFinish(f.materialId)?.finishStyle ?? 'paper');
}

export const roomFinishColors = [
  ['象牙', '#e5d8be'],
  ['砂岩', '#c29672'],
  ['琥珀', '#ac7649'],
  ['胡桃', '#774c38'],
  ['赤陶', '#995b47'],
  ['酒红', '#753b43'],
  ['柳灰', '#b6c1ae'],
  ['鼠尾草', '#779587'],
  ['墨绿', '#315950'],
  ['水蓝', '#88aab2'],
  ['深湾', '#224558'],
  ['铅灰', '#485466']
] as const;

// Preserve the primary colour exactly. Move seams and trim towards different
// neutral points and reverse their direction at the ends of the lightness range.
export function recolorFinish(f: Pick<SurfaceFinishRecipe, 'finishStyle' | 'materialId'>, hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const l = rgb[0] * 0.213 + rgb[1] * 0.715 + rgb[2] * 0.072;
  const mix = (to: number[], amount: number) =>
    '#' +
    rgb
      .map((v, i) =>
        Math.round(v + (to[i] - v) * amount)
          .toString(16)
          .padStart(2, '0')
      )
      .join('');
  const style = roomFinishStyle(f);
  const warm = style === 'timber';
  const paper = style === 'paper' || style === 'linen';
  const shadow = warm ? [32, 21, 24] : [15, 26, 36];
  const light = warm ? [248, 210, 156] : [225, 230, 220];
  const seam = l < 86 ? mix(light, paper ? 0.17 : 0.31) : mix(shadow, paper ? 0.28 : 0.53);
  const trim =
    l < 86
      ? mix(warm ? [255, 230, 172] : [240, 245, 241], paper ? 0.36 : 0.56)
      : l > 178
        ? mix(shadow, paper ? 0.115 : 0.2)
        : mix(light, paper ? 0.23 : 0.43);
  return [hex, seam, trim];
}

// Rotate the first example to avoid privileging the same swatch every time.
// All keys are always available in one small list. Do not send texture data.
export function roomLookBrief(seed: number) {
  const pick = finishCollections.map(({ name, looks }, i) => {
    const index = Math.abs((seed | 0) + i) % looks.length;
    return (
      name.split(' · ')[0] +
      ' ' +
      [...looks.slice(index), ...looks.slice(0, index)]
        .map((r) => r.id + '=' + r.label + '/' + floorLabels[r.floor.pattern])
        .join(' ')
    );
  });
  return (
    '室内用一次 api.roomFinishes({look:"ID"}) 搭配四面墙、地板和灯光。席间长毯和会客地毯由工具按家具位置铺，别手绘假毯。下列ID=墙纸/地板，可加wall或floor填其他ID单换，优先用户选择。与主体拉开明暗。\n' +
    pick.join('\n')
  );
}
