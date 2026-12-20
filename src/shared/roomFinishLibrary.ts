import type { ManduckIndoorPreset } from './map';
import type { InteriorSurfaceRecipe, SurfaceFinishRecipe } from './interiorArtDirection';

// Each line is a complete pair. The key persists in the map. Colours are sRGB,
// repeats are metres, and the fourth palette is the quiet side-wall paint.
export type WallPattern = 'glaze' | 'scales' | 'lotus' | 'metro' | 'arch' | 'willow' | 'sprig' | 'flute' | 'medal' | 'diamond' | 'star' | 'orbit' | 'brick' | 'frame' | 'timber' | 'stripe' | 'plaid';
export type FloorPattern = 'slab' | 'octagon' | 'mosaic' | 'insert' | 'chips' | 'tatami' | 'planks' | 'basket' | 'parquet' | 'herring' | 'checker' | 'offset' | 'course' | 'hex';
type Pair = [id:string, label:string, wall:WallPattern, wallScale:number, wallColors:string,
  floor:FloorPattern, floorScale:number, floorColors:string, paint:string];

function colors(hex: string) {
  return hex.split(' ').map(c => '#' + c);
}

function swatch(id:string, surface:'floor'|'wall', pattern:WallPattern|FloorPattern, scale:number, palette:string){
  const recipe:InteriorSurfaceRecipe = surface==='wall'
    ? pattern==='glaze'||pattern==='metro' ? 'tile.ceramic' : 'wallpaper.geometric'
    : pattern==='herring' ? 'wood.herringbone' : ['planks','parquet','basket','tatami'].includes(pattern)
      ? 'wood.plank' : ['chips','course','offset'].includes(pattern) ? 'tile.stone' : 'tile.ceramic';
  const roughness=recipe.startsWith('wood')?.76:recipe==='tile.ceramic'?.58:.82;
  return { id:'room-'+surface+'-'+id, surface, pattern, scale, palette:colors(palette), recipe, roughness,
    jointWidth:pattern==='glaze'?.031:pattern==='slab'?.013:.025, variation:.12 };
}

function collection(name:string, light:ManduckIndoorPreset, pairs:Pair[]){
  return {name,light,looks:pairs.map(([id,label,wall,ws,w,floor,fs,f,p]) => ({
    id,label,light,paint:colors(p),
    wall:swatch(id,'wall',wall,ws,w),floor:swatch(id,'floor',floor,fs,f)
  }))};
}

export const finishCollections = [
  collection('釉面 · 湿区与白色器物', 'clean-daylight', [
    ['bay', '深湾蓝釉', 'glaze', 2.8, '224558 447782 1f3848', 'slab', 1.35, '91b3b7 42666f 7dabae', '427385 295365 90c3c8'],
    ['lagoon', '孔雀青池', 'scales', 1.35, '286660 68938a 9fc6ac', 'octagon', 1.1, '89aba3 547879 e0dfc6', '99b6aa 78958e e0e2cd'],
    ['porcelain', '青花白瓷', 'lotus', 1.7, 'cadbd4 749ea7 395e82', 'mosaic', 1.25, '708f9f 546e87 a4c5c6', '91aaa9 728d94 749ead'],
    ['soda', '汽水薄荷', 'metro', 1.5, '72bba9 418880 b4d6c2', 'insert', 1.3, 'b2c4b9 7b9f99 297680', 'd2dfd0 b4c7bf aac2ba'],
    ['coral', '珊瑚水磨石', 'arch', 2.1, 'd59976 af6252 f1cf9c', 'chips', 1.7, '8eb6b0 76a29d ecbd97', 'e2c8aa c2aa9b e4b792']
  ]),
  collection('茶室 · 自然与庭院', 'warm-workshop', [
    ['jade', '竹影青瓷', 'willow', 2.7, '45675b 87a285 b9c799', 'tatami', 1.35, 'bfab79 7d794f d3be88', 'cdc29b 999370 d9cd9d'],
    ['ginkgo', '金杏胡桃', 'sprig', 2.05, '876137 d7ae60 e9cb85', 'planks', 0.56, 'a47c54 705138 cda277', 'd6be90 af9367 d9c7ac'],
    ['reed', '苇席暗青', 'flute', 0.92, '354f46 738668 afad73', 'basket', 1.65, 'b49b71 7c6c4e d6bc8d', 'bec1a1 8c9075 a8b198'],
    ['tea', '墨绿团花', 'medal', 2.35, '305b50 698875 b29b64', 'parquet', 1.85, 'ad7d54 774e39 e0b578', 'e1c9a2 aa9476 f0d6ac'],
    ['plum', '梅染锦格', 'diamond', 1.64, '773e4d ae7470 dab97b', 'herring', 1.1, 'b88a66 81593c d29c71', 'd8b7a4 ca9d81 cb8d74']
  ]),
  collection('舞台 · 演出与聚光', 'gallery', [
    ['opera', '酒红剧院', 'arch', 2.6, '713545 9f5960 e4be74', 'herring', 1.28, '99664a 70442f c49366', 'c5a587 9d7c66 c9ab78'],
    ['cosmos', '星幕蓝金', 'star', 2.95, '243359 536395 ddb773', 'insert', 1.8, '817781 514b5d d5b676', '52617b 354362 8592ac'],
    ['velvet', '葡萄绒幕', 'flute', 1.23, '673b5f 985776 d99d74', 'planks', 0.68, '9a705f 674738 d2a17c', 'ad8790 926d75 d59b80'],
    ['cabaret', '孔雀歌舞', 'scales', 1.86, '145864 4d8890 cea969', 'checker', 1.96, 'ba9e79 947757 836058', '91a39b 638585 deb985'],
    ['studio', '电波舞台', 'orbit', 2.7, '323a62 5c7cb2 f49e8f', 'slab', 2.4, '7884a3 434e77 b5bde2', '7285a5 505b81 a0a4ce']
  ]),
  collection('作坊 · 生产与仓储', 'warm-workshop', [
    ['kiln', '红窑烤砖', 'brick', 1.9, 'aa6043 733e30 d39c6a', 'offset', 1.75, '9a806a 6a5647 c7a184', 'cbb392 92795c d9b386'],
    ['foundry', '铜绿旧厂', 'frame', 2.55, '476762 2d4e4a ca9b5f', 'course', 1.55, 'a29680 756c5c c1b49b', 'c3b599 a19074 d7a46b'],
    ['oak', '橡木护墙', 'timber', 0.83, '98663e 6b472d cd9654', 'parquet', 2.25, 'b99266 886240 d3b488', 'dbc7a5 b3a084 d8ad72'],
    ['harbor', '海港仓房', 'stripe', 1.5, '467785 285559 b6cec6', 'planks', 0.86, 'a98059 714a33 caa57e', 'c2c4ac 899994 dac9a8'],
    ['clay', '陶坊泥染', 'medal', 2.35, 'b36c50 854e3c eec689', 'hex', 1.5, 'b78b6a 815d49 d2a482', 'e0be93 c89777 d68855']
  ]),
  collection('展馆 · 博物与典藏', 'gallery', [
    ['salon', '翡翠展廊', 'frame', 2.8, '375952 26423f c4a46b', 'basket', 2.05, 'a87b51 764d35 ca9462', 'd5c8a9 b5a680 ebdcb5'],
    ['ivory', '象牙金线', 'diamond', 2.4, 'd8c9a9 a4977a 87643d', 'octagon', 1.65, 'c5b799 978769 53766e', 'dae1cb a9b69f e4ca9c'],
    ['onyx', '墨玉金嵌', 'flute', 1.35, '344952 253842 b7996e', 'slab', 2.75, 'aca598 706b63 cec8b2', '849590 5b7373 a99770'],
    ['museum', '青灰星章', 'medal', 2.7, '506575 819398 e1b577', 'herring', 1.42, 'ac8256 835b43 dbac7e', 'ccc3ac 999085 c1a26b'],
    ['archive', '红木藏书', 'timber', 1.17, '723d31 4a2b27 b47148', 'parquet', 1.57, 'a16d47 72452f d6a074', 'cdb08d a68c6d c98749']
  ]),
  collection('游园 · 童趣与玩具', 'gallery', [
    ['lemon', '柠檬汽水', 'stripe', 1.82, 'e9bb5f d38e38 f2d98b', 'checker', 1.84, 'a6c4b4 71978f 7caca4', 'eddbb3 d4ba82 f9bc54'],
    ['kite', '风筝菱格', 'diamond', 2.08, '68a3b3 40869a e9b053', 'chips', 1.95, 'cebd9f a3957a 69a7b4', 'bad5ce 95bbb9 eec78e'],
    ['cloud', '云朵软糖', 'scales', 2.36, '8bb4d0 6f96bb e2ebdc', 'hex', 1.62, 'b9c9cc 8da9af ecd2a8', 'd9d3bb c7bba1 a0c2cf'],
    ['circus', '马戏红蓝', 'star', 2.15, 'ae4543 8e393e f2c770', 'planks', 0.81, 'd4a765 ab7348 e9c68a', 'e2c095 c88263 6188a0'],
    ['jelly', '蜜桃乐园', 'orbit', 2.7, 'cb8795 9f5967 fbe0a2', 'insert', 1.52, 'c1b6ca 96859e 6a8097', 'e4ceb2 d29d9d f3c982']
  ]),
  collection('餐饮 · 食物与市集', 'warm-workshop', [
    ['bistro', '番茄格布', 'plaid', 1.38, 'b36450 e1a178 f3cd9c', 'checker', 1.67, 'c3a17a 896e55 90785c', 'e4c9a4 ca9c71 d98061'],
    ['mint', '薄荷餐车', 'metro', 1.7, '498075 2d655f aaceaf', 'octagon', 1.38, 'c9bd9e a28f71 47796c', 'c6ccae 9eab87 619680'],
    ['cocoa', '可可面包', 'arch', 1.9, '956450 644537 e3b26c', 'basket', 1.72, 'c49663 86613e e5b875', 'edcf9b b8906c 905435'],
    ['chilli', '辣椒灯市', 'lotus', 1.8, '9a422e 6b2e26 e5a653', 'offset', 1.93, 'ad8060 83563e d69b76', 'dbb886 b1855b c56b43'],
    ['toffee', '奶油太妃', 'sprig', 1.9, 'e2cb99 bd9467 8d5739', 'herring', 1.26, 'b1845b 875d3e d4aa76', 'ead6af b69d77 bd8159']
  ]),
  collection('工装 · 机械与交通', 'clean-daylight', [
    ['marine', '靛青机库', 'frame', 2.85, '33586e 253f53 d69653', 'slab', 2.45, '849b9e 526569 b3c6c1', '8da9ae 527486 e5ac56'],
    ['signal', '信号绿站厅', 'metro', 2.3, '417367 305047 b7c8a7', 'chips', 2.03, 'a1ae9e 778b81 e6c679', 'bac9b3 869c89 e6c679'],
    ['rail', '旧城车站', 'brick', 2.35, '98664b 634a34 dcb37e', 'insert', 2.03, 'baa389 847760 456e6d', 'c1bba8 9d9481 a86c51'],
    ['flight', '航空铝板', 'flute', 1.62, '7897a3 47616c e5b04d', 'course', 1.89, 'a4aeaa 70807d c1d3cb', 'c0d0d0 8fa2a5 eac570'],
    ['grid', '电路夜班', 'orbit', 2.59, '2e4c53 548691 69d1b0', 'hex', 1.75, '718783 475955 90bcb1', '669292 38626d 79d7ba']
  ]),
  collection('起居 · 日常与办公', 'gallery', [
    ['home', '暖杏客厅', 'sprig', 2.28, 'cfa076 97683e f0d9a3', 'planks', 0.67, 'ac825f 835a3a ddb991', 'e1c7a0 a58d6e c5945d'],
    ['lounge', '蓝灰会客', 'stripe', 1.42, '748193 4c5865 b9b9ad', 'parquet', 1.95, 'a99276 816447 d3b087', 'c2c4b6 a2a597 e2ae75'],
    ['office', '格纹档案', 'plaid', 1.8, '748474 4d645e 9eb09b', 'slab', 1.65, 'a4a08b 767565 c7beaa', 'c9c7ae 8b987c d0aa67'],
    ['hotel', '紫藤旅店', 'willow', 2.32, '816081 a8809b d6c39e', 'basket', 1.64, 'af8264 8b5947 e2b595', 'd4b5ab a88383 c38b77'],
    ['cedar', '松木小屋', 'timber', 0.98, 'a77a56 664630 d8ae72', 'herring', 1.22, 'bb925f 865f40 e8c08d', 'dcc297 a78e65 bb7d45']
  ]),
  collection('自然 · 园艺与疗愈', 'clean-daylight', [
    ['fern', '羊齿温室', 'willow', 2.9, '598675 3b6959 b3c99a', 'hex', 1.31, 'adb798 828f77 cfd7ac', 'c4d1b6 8faa8e e0c070'],
    ['petal', '樱花浅庭', 'lotus', 2.03, 'd09288 ac655b f1caa0', 'mosaic', 1.57, 'c4afa0 997f71 e7c8ae', 'eed9b9 cab196 e6a995'],
    ['pond', '碧池荷影', 'scales', 1.44, '438282 306169 87c3ad', 'course', 1.48, 'a8baad 748477 cdd8bc', 'b5cbbd 82a598 7ca68e'],
    ['grain', '麦穗杏黄', 'sprig', 1.82, 'd0aa68 9f723e f4db99', 'tatami', 1.58, 'b7a479 8a7654 d9c78b', 'dfceb0 b69e74 d2a15a'],
    ['dawn', '晨雾细纹', 'stripe', 1.64, '8aaca4 68908c b6cbad', 'chips', 1.8, 'b8c7be 8ea59a e3ccac', 'd7d8bf aab3a6 789c8e']
  ])
];

const all=finishCollections.flatMap(c=>c.looks);
const pairs=new Map(all.map(p=>[p.id,p]));
const finishes=new Map(all.flatMap(p=>[p.floor,p.wall]).map(s=>[s.id,s]));

export function roomLook(id:unknown) {
  return typeof id==='string' ? pairs.get(id) : undefined;
}
export function roomFinish(id:unknown) {
  return typeof id==='string' ? finishes.get(id) : undefined;
}

export type RoomFinish = NonNullable<ReturnType<typeof roomFinish>>;
export function finishRecipe(swatch: RoomFinish): Omit<SurfaceFinishRecipe,'seed'|'rotation'> {
  const {id,recipe,scale,palette,jointWidth,variation,roughness}=swatch;
  return {materialId:id,recipe,scale,palette:palette.slice(),jointWidth,variation,roughness};
}

// Rotate the first example to avoid privileging the same swatch every time.
// All keys are always available in one small list. Do not send texture data.
export function roomLookBrief(seed:number){
  const pick=finishCollections.map(({name,looks},i)=>{
    const index=Math.abs((seed|0)+i)%looks.length;
    return name+' '+[...looks.slice(index),...looks.slice(0,index)].map(r=>r.id+'='+r.label).join(' ');
  });
  return '室内用一次 api.roomFinishes({look:"所选ID",rugs:[]}) 选择已制好的整套重点墙、侧墙、地板和灯光。与主体明暗拉开，亮器物配深背景。按用途选，服从用户指定的表面和照明。\n'+pick.join('\n');
}
