import { TERRAIN_MIN_HEIGHT, type EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { MapOperation } from '../shared/mapOperations';
import { normalizeTerrainRegion } from '../shared/terrainGeneration';
import { isTerraceTerrain } from '../shared/terrainTerrace';
import { MAX_VISUAL_ZONES, visualZoneWeight, type SceneVisualZone } from '../shared/visualDirection';

const underlayId = 'manduck:ground-base';
const snow = /雪|冰川|极地|snow|glacier|ski\b/i;
const sand = /沙漠|沙丘|沙滩|海滩|荒漠|desert|dune|beach/i;
const hardscape = /滑板|船坞|厂区|机场|街区|车站|港口|赛车场|工业|skate|dock|factory|airport/i;
const mountain = /山地|高山|山顶|山坡|山脊|高原|峡谷|山谷|梯田|悬崖|滑雪|峭壁|alpine|mountain|valley|canyon|ski\b/i;
const flat = /平地|全平|平坦|无高差|不要高差|flat (?:ground|terrain)/i;

// These are suggestions for a brief, not changes to authored zone elevations.
export function manduckTerrainBrief(map: EditableMap, theme: string, stage:'plan'|'layout'='layout'): string {
  if (map.sceneMode !== 'outdoor') return '';
  const [w,h,d] = map.box.size;
  const intent = theme || map.name;
  const limit = Math.floor(Math.min(h-MANDUCK_STANDING.height-1.5, Math.max(w,d)/6));
  const target = Math.min(limit, mountain.test(intent) ? 6 : hardscape.test(intent) ? 3 : 4);
  const terrace = isTerraceTerrain(map);
  const dx = +(w/(map.terrain.resolutionX-1)).toFixed(3);
  const dz = +(d/(map.terrain.resolutionZ-1)).toFixed(3);
  const advice = flat.test(intent) || target < 2 ? '尊重平地或小场地的尺度，不强制做山。'
    : `因题选择地形。建议可用低区与高区相差 ${target-1}–${target} 米，明确的用户要求优先。高、低地各留一片能追逐的活动面，避免用尖峰或屋顶凑高差。沿地势错开坡脚、半坡、顶端，坡道每升 1 米留约 2.5 米水平长度，并预留上下平台。主通道能步行，另一路借高低差改变视线或截击时机。`;
  if (stage==='plan') return advice+(terrace?' 地标地面标高取 n+0.5，n 为非负整数。高差较大时分段落到中间活动区。':'');
  return [
    advice,
    terrace ? `地表标高是 n+0.5 米，n 可超过 2。用 api.relief({baseY:0.5,shelves:[{y:2.5,region:{kind:"polygon",points:[[x,z],...]}}]}) 在铺地和放置之前一次定义多块绝对标高的台地，后者覆盖前者。相邻台地宜每段升 1–2 米。采样格从地图最小 X/Z 起，间距 ${dx}/${dz} 米。坡顶对齐相邻采样点中点以避开竖壁，使用 api.environmentSample 实测坡口。` : '',
    hardscape.test(intent) ? '运动面宜用原生 concrete。mandala-alchemy-stone 是深绿色样，不适合灰色混凝土。' : '',
    '底色由本地补齐。用有重叠的地表形状衔接坡脚、岸边与活动区，不照搬分区矩形；专项铺装和道路在上层。'
  ].filter(Boolean).join(' ');
}

// The same absolute elevations are used by the brief and script. A terrace
// stores the integer below its walking surface. Its renderer handles the rim.
export function manduckRelief(map: EditableMap, input: unknown): Extract<MapOperation,{type:'terrain.set'}> {
  if (map.sceneMode !== 'outdoor' || !isTerraceTerrain(map)) throw new Error('relief_requires_outdoor_terraces');
  const form = input as { baseY?: unknown; shelves?: unknown };
  if (!Array.isArray(form?.shelves) || form.shelves.length<1 || form.shelves.length>32)
    throw new Error('relief_requires_1_to_32_shelves');
  const [width,height,depth] = map.box.size;
  const level = (y:unknown) => {
    if (typeof y!=='number' || !Number.isInteger(y-.5) || y-.5<TERRAIN_MIN_HEIGHT || y+MANDUCK_STANDING.height>height)
      throw new Error('relief_requires_half_metre_floor_and_standing_clearance');
    return y-.5;
  };
  const { resolutionX:nx, resolutionZ:nz } = map.terrain;
  const heights=map.terrain.heights.slice();
  if (form.baseY!==undefined) heights.fill(level(form.baseY));
  for (const shelf of form.shelves) {
    const y=level(shelf?.y);
    const region=normalizeTerrainRegion(shelf?.region,map);
    const mask: SceneVisualZone={id:'relief',center:[0,0],radius:1,intensity:1,tags:[],region};
    let written=0;
    for (let j=0;j<nz;j++) for (let i=0;i<nx;i++) {
      const x=(i/(nx-1)-.5)*width, z=(j/(nz-1)-.5)*depth;
      if (visualZoneWeight(mask,x,z,.001)<=0) continue;
      heights[j*nx+i]=y;
      written++;
    }
    if (written<3) throw new Error('relief_region_too_small_for_terrain_grid');
  }
  return { type:'terrain.set', terrain:{...map.terrain,heights} };
}

function substrate(map: EditableMap, intent: string): { floor: string; zone: Pick<SceneVisualZone,'tags'|'materialId'> } {
  const surfaces=map.visualSemantics.zones.filter(z=>z.region?.kind!=='path');
  // Tiny decorative patches are poor evidence of the overall ground type.
  function dominant(tag:'snow'|'sand'|'paving') {
    const zones=surfaces.filter(z=>z.tags.includes(tag));
    if (!zones.length) return false;
    const [width,,depth]=map.box.size;
    let count=0;
    for (let i=-4;i<=4;i++) for (let j=-4;j<=4;j++) {
      if (zones.some(z=>visualZoneWeight(z,i*width/9,j*depth/9)>.25)) count++;
    }
    return count>40;
  }
  if (snow.test(intent) || dominant('snow'))
    return {floor:'#d1e1ea',zone:{tags:['snow']}};
  if (sand.test(intent) || dominant('sand'))
    return {floor:'#cbb684',zone:{tags:['sand']}};
  if (hardscape.test(intent) || dominant('paving'))
    return {floor:'#96948b',zone:{tags:['rocky'],materialId:'mandala-alchemy-stone-marble'}};
  return {floor:'#829159',zone:{tags:['grass'],materialId:'mandala-farm-grass-fine'}};
}

// Only append to the completed first-generation operation list. Prepending a
// zone in the visual data lets later authored finishes mask it in draw order.
export function manduckGroundBase(map: EditableMap, theme: string): MapOperation[] {
  const {zones}=map.visualSemantics;
  if (map.sceneMode!=='outdoor' || map.box.colors.floor.toLowerCase()!=='#3b4741' || zones.some(z=>z.id===underlayId))
    return [];
  const {floor,zone}=substrate(map,theme || map.name);
  const [w,,d]=map.box.size;
  const ground: SceneVisualZone={
    id:underlayId,center:[0,0],radius:Math.max(w,d),intensity:.82,...zone
  };
  return [{
    type:'map.update', colors:{floor},
    ...(zones.length<MAX_VISUAL_ZONES ? {visualSemantics:{...map.visualSemantics,zones:[ground,...zones]}} : {})
  }];
}
