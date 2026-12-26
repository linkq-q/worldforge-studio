import { isPointInsideWaterBody } from '../shared/mapWater';
import { waterPlanningBrief } from './manduckTerrainCheck';
import { finishStreets } from './manduckStreet';
import { groundPalette, isSiteMaterial } from '../shared/manduckGround';
import { DEFAULT_SUN_POSITION, TERRAIN_MIN_HEIGHT, type EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { PropTone } from '../shared/manduckPropLook';
import type { ManduckPlan } from '../shared/manduckPlan';
import { pointInPolygon } from '../shared/mapLayout';
import { canShapeManduckGround, manduckTerrainForms } from './manduckTerrainForms';
import type { MapOperation } from '../shared/mapOperations';
import { normalizeTerrainRegion } from '../shared/terrainGeneration';
import { isTerraceTerrain } from '../shared/terrainTerrace';
import { MAX_VISUAL_ZONES, visualZoneWeight, type SceneVisualZone } from '../shared/visualDirection';

const underlayId = 'manduck:ground-base';
const snow = /雪|冰川|极地|snow|glacier|ski\b/i;
const sand = /沙漠|沙丘|沙滩|海滩|荒漠|desert|dune|beach/i;
const eroded = /红岩|赤岩|风蚀|戈壁|红土|砂岩|badlands|sandstone|red rock/i;
const green = /草地|草原|草坪|树林|森林|绿洲|茶园|grass|forest|meadow/i;
const hardscape = /滑板|船坞|厂区|机场|街区|车站|港口|赛车场|工业|skate|dock|factory|airport/i;
const mountain = /山地|高山|山顶|山坡|山脊|高原|峡谷|山谷|梯田|悬崖|滑雪|峭壁|alpine|mountain|valley|canyon|ski\b/i;
export function hasSportSurface(theme: string) {
  return /滑雪|雪场|滑板|滑道|轮滑|滑行|雪橇|自行车|速降|跑酷|赛道|极限运动|skate|ski\b|bmx|downhill|snowboard/i.test(theme);
}

const flat = /平地|全平|平坦|无高差|不要高差|flat (?:ground|terrain)/i;

// Never infer a flat brief from a map name or from a zone list alone.
function explicitlyFlat(intent:string) {
  return flat.test(intent) &&
    !/(?:不(?:是|要|做|用)|避免|别[用做]?)(?:全平|平地|平坦)|\bnot (?:a )?flat|标高|海拔|(?:\d+(?:\.\d+)?|[零一二三四五六七八九十两半]+)\s*(?:米|m\b)/i.test(intent);
}

export function conflictsWithFlatBrief(map:EditableMap, intent:string, zones:readonly {y:number}[], input:unknown) {
  if (!explicitlyFlat(intent) || !zones.length || !zones.every(z=>z.y===.5) ||
    !isTerraceTerrain(map) || !canShapeManduckGround(map,'') || map.confirmedAt ||
    map.paintStrokes.length || map.visualSemantics.zones.length) return false;
  const form = input as {baseY?:unknown; shelves?:unknown; forms?:unknown};
  return form?.forms===undefined && (form?.baseY===undefined || form.baseY===.5) &&
    Array.isArray(form?.shelves) && form.shelves.length>0 && form.shelves.length<=32 &&
    form.shelves.every(s=>Number.isFinite(s?.y) && s.region && typeof s.region==='object') &&
    form.shelves.some(s=>s.y!==.5);
}

// These are suggestions for a brief, not changes to authored zone elevations.
export function manduckTerrainBrief(map: EditableMap, theme: string, stage:'plan'|'layout'='layout'): string {
  if (map.sceneMode !== 'outdoor') return '';
  const [w,h,d] = map.box.size;
  const intent = theme || map.name;
  const limit = Math.floor(Math.min(h-MANDUCK_STANDING.height-1.5, Math.max(w,d)/6));
  const target = Math.min(limit, mountain.test(intent) ? 10 : hardscape.test(intent) ? 3 : 4);
  const terrace = isTerraceTerrain(map);
  const top = Math.floor(h-MANDUCK_STANDING.height-.5)+.5;
  const natural = !flat.test(intent) && canShapeManduckGround(map, intent);
  const dx = +(w/(map.terrain.resolutionX-1)).toFixed(3);
  const dz = +(d/(map.terrain.resolutionZ-1)).toFixed(3);
  const advice = flat.test(intent) || target < 2 ? '尊重平地或小场地的尺度，不强制做山。'
    : !mountain.test(intent)
    ? '普通场地优先平地。只在改变视线、提供捷径或承托一组设施时设置台地。常用边起跳高差约1米，值得扑腾一次的可选瞭望点约2米，两端有落脚空间。明确标高优先。'
    : `因题选择地形。建议可用低区与高区相差 ${target-1}–${target} 米，明确的用户要求优先。高、低地各留一片能追逐的活动面，避免用尖峰或屋顶凑高差。沿地势错开山脚、中段与峰顶，留不同方向的落脚区，借高低差改变视线和截击时机。坡面融入地形，别在山体外贴机械斜板。`;
  const service = natural && hasSportSurface(intent);
  const water = waterPlanningBrief(intent,stage);
  const ski = natural && /滑雪|雪道|雪场|雪山速降|ski\b|snowboard/i.test(intent);
  const slopes = ski ? '顺自然山形留出宽缓练习坡与林隙间的技术坡，按场地选择活动道数量。宜由次峰、岩脊和疏密树丛分流，随坡展开与回接；不排平行等宽细道或封闭环。索道、救援横切线和服务区单独留地。' : '';
  if (terrace && explicitlyFlat(theme) && canShapeManduckGround(map,'')) {
    return '用户指定平地。所有分区地面标高均为 0.5 米，保留平地，不调用地形修改。用独立建筑或道具表达局部高台。' + water +
      (stage==='layout' ? ' 道路与局部铺装只改表面。' : '');
  }
  if (stage==='plan') return advice + water + slopes + (service
    ? ' 主滑行面要连贯，经过服务区一侧，留出能并排放下主楼和一组相关设施的整块缓台。别让多条滑道、缆车和分区通道一起切碎它。'
    : '') + (natural ? ' 自然山地优先连续起伏，按弯曲主轴组织山脊、坡谷或碗池，活动面错开，给建筑留整片缓顶；台地仅用于确有用途的层级。' : '') + (terrace?` 地标地面标高取 n+0.5，n 为非负整数，最高 ${top} 米。高差较大时分段落到中间活动区。`:'');
  return [
    advice,water,slopes,
    ski ? '每条滑雪道给唯一 id 与 ski。width 包含雪肩，活动面约占85%，cruise 宽缓开阔（活动面上限11m），sport 沿林隙更陡（上限5.5m）。压雪只占活动面内侧，不手绘边线、箭头或条带。需要旗门时先声明单支细杆模型，再用 api.gates({run:"west",pole:旗杆资产ID})；两杆位置、间隔和落地由工具处理。未声明活动道或未绑定的 run 不自动拉旗。出弯后至少留 2m 净空，山脚终点错开摊点和货物。' : '',
    natural ? `连续地形在空白场地先调一次 api.relief({baseY:1.5,forms:[{kind:"ridge",points:[[-20,10.5,-21],[0,10.5,-22],[19,9,-16]],width:36},{kind:"run",${ski ? 'id:"west",ski:"cruise",' : ''}points:[[0,10.5,-22],[12,5.5,-4],[21,1.5,18]],width:${ski ? 12 : 8}}]})，与 shelves 二选一，先造地再铺装和布置。按场地改坐标，forms 最多 12 项，山脊与坡道合计最多 132 段，轴点 [x,绝对标高,z]，相邻点水平间距至少 1m。山脊中间四成为宽顶，站房沿等高段，测四角落地。沿山势弯降，纵坡每升降 1m 水平留 3m 以上。碗池用 {kind:"bowl",center:[x,z],size:[宽,深],y:池底标高}，baseY 高于池底，可交叠成双池。运动场地的自动组团避开池底和滑道中线；区域给池缘和两侧留足平地。护网用沿等高线的短段，索道不用另加独立塔。按主题选形，别用横贯全图的层层台地代替。` : '',
    terrace ? `整片为 0.5 米平地时省略 api.relief。台阶地表标高是 n+0.5 米，n 可超过 2。baseY 和每个 shelf.y 上限 ${top} 米，最外沿装饰山峰也必须留 1.8 米净空。用 api.relief({baseY:0.5,shelves:[{y:${mountain.test(intent) ? 2.5 : 1.5},region:{kind:"polygon",points:[[x,z],...]}}]}) 在铺地和放置之前一次定义多块绝对标高的台地，后者覆盖前者。按用途交替宽窄落脚面和陡壁。采样格从地图最小 X/Z 起，间距 ${dx}/${dz} 米。每块内部至少容纳3个采样点，边线不计，细碎转角并入同高度主体。使用 api.environmentSample 实测起跳与落脚处。` : '',
    service ? '先按主建筑地基外沿与整组设施实际占地留平地，滑行面和进出通道贴侧边。空间窄时选同用途的小车、窄台，按真实尺度配组。' : '',
    hardscape.test(intent) ? '运动面宜用原生 concrete。mandala-alchemy-stone 是深绿色样，不适合灰色混凝土。' : '',
    '底色由本地补齐。将相关设施坐落在同一块局部铺装上，用接成网的主次道路串起分散的目的地，主路宽约3米、支路略窄，岔口通向侧区的真实入口；集中在一处才用一条路。多块场地分别画轮廓，交接边共用折点或略搭接，给树丛和外缘留草地。不要整场满铺、照搬分区矩形或用多条追逃线涂满地面。'
  ].filter(Boolean).join(' ');
}

// The same absolute elevations are used by the brief and script. A terrace
// stores the integer below its walking surface. Its renderer handles the rim.
export function manduckRelief(map: EditableMap, input: unknown, prompt?: string,
  skipped?: (index: number, cells: number) => void): Extract<MapOperation,{type:'terrain.set'}> {
  const form = input as { baseY?: unknown; shelves?: unknown; forms?: unknown };
  if (form?.forms !== undefined) {
    if (prompt === undefined || form.shelves !== undefined || !canShapeManduckGround(map, prompt))
      throw new Error('relief_forms_require_new_empty_ground');
    return { type: 'terrain.set', terrain: manduckTerrainForms(map, form) };
  }
  if (map.sceneMode !== 'outdoor' || !isTerraceTerrain(map)) throw new Error('relief_requires_outdoor_terraces');
  // The first-pass planner may spell a level site as a base plus zero shelves.
  // Never interpret a missing list or an edit on occupied ground as a reset.
  if (Array.isArray(form?.shelves) && !form.shelves.length && form.baseY === .5 &&
    prompt !== undefined && canShapeManduckGround(map, prompt))
    return { type:'terrain.set', terrain:{...map.terrain, heights:map.terrain.heights.slice()} };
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
  const closeEdges = prompt !== undefined && canShapeManduckGround(map, prompt);
  if (form.baseY!==undefined) heights.fill(level(form.baseY));
  const optional = skipped && closeEdges && !map.confirmedAt && !map.paintStrokes.length &&
    !map.visualSemantics.zones.length && !/标高|海拔|(?:\d+(?:\.\d+)?|[零一二三四五六七八九十两半]+)\s*(?:米|m\b)/i.test(prompt!);
  for (const [index,shelf] of form.shelves.entries()) {
    const y=level(shelf?.y);
    const region=normalizeTerrainRegion(shelf?.region,map);
    const mask: SceneVisualZone={id:'relief',center:[0,0],radius:1,intensity:1,tags:[],region};
    // Determine the full mask before writing. An undersampled sliver must
    // neither punch a pinhole in a previous shelf nor cancel a usable plan.
    const cells: number[]=[];
    for (let j=0;j<nz;j++) for (let i=0;i<nx;i++) {
      const x=(i/(nx-1)-.5)*width, z=(j/(nz-1)-.5)*depth;
      // Polygon masks fade to zero exactly at an edge. A shelf drawn to the
      // map boundary must not leave a one-vertex trench around the scene.
      const rim = closeEdges && region.kind === 'polygon' && (i===0 || j===0 || i===nx-1 || j===nz-1);
      const inset = rim ? 1 - 1e-6 : 1;
      if (visualZoneWeight(mask,x*inset,z*inset,.001)<=0) continue;
      cells.push(j*nx+i);
    }
    if (cells.length<3) {
      if (!optional) throw new Error('relief_region_too_small_for_terrain_grid');
      skipped!(index,cells.length);
      continue;
    }
    for (const i of cells) heights[i]=y;
  }
  return { type:'terrain.set', terrain:{...map.terrain,heights} };
}

// Tiny decorative patches are poor evidence of the overall ground type.
function dominant(map: EditableMap, tag:'snow'|'sand'|'paving') {
  const zones=map.visualSemantics.zones.filter(z=>z.region?.kind!=='path' && z.tags.includes(tag));
  if (!zones.length) return false;
  return coversMost(map,zones);
}

function coversMost(map: EditableMap,zones:SceneVisualZone[], footprints = false) {
  if (!zones.length) return false;
  const [width,,depth]=map.box.size;
  // The painted feather can cross a neighbour. Measure an assembled apron
  // by the union of the actual footprints, not each patch's faded centre.
  const n = footprints ? 24 : 9;
  let count=0;
  for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
    const x=((i+.5)/n-.5)*width, z=((j+.5)/n-.5)*depth;
    if (zones.some(p=>visualZoneWeight(p,x,z,footprints ? .01 : undefined)>.25)) count++;
  }
  return count>n*n/2;
}

function substrate(map: EditableMap, intent: string): { floor: string; zone: Pick<SceneVisualZone,'tags'|'materialId'> } {
  if (snow.test(intent) || dominant(map,'snow'))
    return {floor:'#d1e1ea',zone:{tags:['snow']}};
  if (sand.test(intent) || dominant(map,'sand'))
    return {floor:'#cbb684',zone:{tags:['sand']}};
  if (hardscape.test(intent) || dominant(map,'paving'))
    return {floor:'#96948b',zone:{tags:['rocky'],materialId:'mandala-alchemy-stone-marble'}};
  if (eroded.test(intent) && !green.test(intent))
    return {floor:'#c3845c',zone:{tags:['sand']}};
  return {floor:'#829159',zone:{tags:['grass'],materialId:'mandala-farm-grass-fine'}};
}

// Look for enclosed, tapered gaps where independently painted pads meet.
// Flood from the outside too: a lawn connected to the perimeter is never
// an infill candidate. Draw each repair *below* its neighbours, so their
// actual edges, openings, colours and route strokes remain editable.
function closePavingSeams(zones: SceneVisualZone[]) {
  const pads=zones.filter(p=>p.region?.kind==='polygon' && p.intensity>=.99 &&
    p.id.startsWith('code:') && (p.tags.includes('paving') || p.tags.includes('soil')));
  const available=MAX_VISUAL_ZONES-zones.length-1;
  if (pads.length<3 || available<=0 || zones.some(z=>Object.values(z.locks??{}).some(Boolean) ||
      z.region?.kind!=='path' && !pads.includes(z))) return zones;
  const plots=pads.map(p=>p.region?.kind==='polygon' ? p.region.points : []);
  const points=plots.flat(), xs=points.map(p=>p[0]), zs=points.map(p=>p[1]);
  const x0=Math.min(...xs), z0=Math.min(...zs), unit=.125;
  const w=Math.ceil((Math.max(...xs)-x0)/unit), h=Math.ceil((Math.max(...zs)-z0)/unit);
  if (!w || !h || w*h>300000) return zones;
  const grid=new Int32Array(w*h);
  plots.forEach((polygon,k)=>{
    const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
    const x1=Math.ceil((Math.max(...xs)-x0)/unit), z1=Math.ceil((Math.max(...zs)-z0)/unit);
    const start=Math.floor((Math.min(...xs)-x0)/unit);
    for(let j=Math.floor((Math.min(...zs)-z0)/unit);j<z1;j++)
      for(let i=start;i<x1;i++)
        if(pointInPolygon(x0+(i+.5)*unit,z0+(j+.5)*unit,polygon)) grid[j*w+i]=k+1;
  });
  const fills:SceneVisualZone[]=[];
  for(let k=0;k<grid.length && fills.length<available;k++){
    if(grid[k]) continue;
    const cells=[k], border=new Set<number>();
    const label=-1-k;
    grid[k]=label;
    let left=w,right=0,top=h,bottom=0;
    for(let q=0;q<cells.length;q++){
      const p=cells[q], x=p%w, z=Math.floor(p/w);
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,z);bottom=Math.max(bottom,z);
      for(let j=Math.max(0,z-1);j<=Math.min(z+1,h-1);j++)
        for(let i=Math.max(0,x-1);i<=Math.min(x+1,w-1);i++){
          const next=j*w+i, owner=grid[next];
          if(!owner){grid[next]=label; cells.push(next);}
          if(owner>0) border.add(owner);
        }
    }
    const dx=right-left+1,dz=bottom-top+1;
    if (!left || !top || right===w-1 || bottom===h-1 || border.size<2 ||
        Math.max(dx,dz)*unit>4.5 || cells.length*unit*unit>6 || cells.length>=dx*dz*.85) continue;
    // Only the measured hole may show through the underlying rectangle.
    let safe=true;
    for(let j=top-1;j<=bottom+1 && safe;j++) for(let i=left-1;i<=right+1;i++){
      const v=grid[j*w+i];
      if(v<=0 && v!==label) { safe=false; break; }
    }
    if(!safe) continue;
    // Extend the underlying yard. A foreground rim must not sprout a
    // triangular spur just because its corner touches two sides of a hole.
    const source=pads[Math.min(...border)-1];
    const a=x0+(left-.5)*unit, b=x0+(right+1.5)*unit, c=z0+(top-.5)*unit, d=z0+(bottom+1.5)*unit;
    fills.push({id:'manduck:seam-'+k,center:[(a+b)/2,(c+d)/2],radius:Math.hypot(b-a,d-c)/2,
      tags:source.tags,material:source.material,materialId:source.materialId,coating:source.coating,intensity:1,
      region:{kind:'polygon',points:[[a,c],[b,c],[b,d],[a,d]]}});
  }
  return [...fills,...zones];
}

const explicitPaving = /黄土|夯土|泥地|泥土|土场|土路|dirt (?:field|road|track)|水泥|石板|石砖|砖路|石子路|石铺|石砌|沥青|混凝土|大理石|石街|柏油|公路|跑道|无草|不要草|asphalt|marble|concrete|cobble|paved|highway/i;

// Only finish new, neutral work surfaces. User paint, terrain heights and
// route geometry stay independent.
function wornCourts(map: EditableMap, request: string, tone?: PropTone, plan?: ManduckPlan) {
  if (map.confirmedAt || map.paintStrokes.length || map.renderSchemeId ||
    snow.test(request) || sand.test(request) || eroded.test(request) ||
    explicitPaving.test(request)) return;
  const zones = map.visualSemantics.zones;
  if (dominant(map,'sand') || dominant(map,'snow') || zones.some(z=>z.marking)) return;
  const neutral = new Set(['mandala-alchemy-stone-marble','mandala-farm-stone-cobblestone','mandala-farm-earth']);
  // A stripe narrower than one standing player cannot be a circulation lane.
  const stripe = (z:SceneVisualZone) => z.region?.kind === 'path' && z.region.width < 2*MANDUCK_STANDING.radius;
  const flat = !map.waterBodies.length && map.terrain.heights.every(y=>Math.abs(y-map.terrain.heights[0])<.01);
  // A flat, delineated play surface is not a terrain run. Equipment
  // mentioned in the brief should not suppress the surrounding finishes.
  // Recognise a bounded marked surface from the paint itself. A passing
  // line, a long road, or a separate unmarked yard does not qualify.
  const coats=new Set(zones.filter(p=>{
    if (!flat || p.material!=='asphalt' || p.region?.kind!=='polygon' || p.materialId || p.coating ||
        !p.id.startsWith('code:') || !p.tags.includes('paving') || Object.values(p.locks??{}).some(Boolean)) return false;
    const points=p.region.points;
    const spans=[0,1].map(i=>{
      const v=points.map(q=>q[i]);
      return Math.max(...v)-Math.min(...v);
    });
    if (Math.min(...spans)<5 || Math.max(...spans)>3*Math.min(...spans)) return false;
    const axes=new Set<number>();
    for (const line of zones) {
      if (line.region?.kind!=='path' || line.region.width>.6 || line.material!=='concrete' ||
          line.id.startsWith('code:route:') || !line.tags.includes('paving')) continue;
      const pts=line.region.points;
      if (!pts.every(([x,z])=>visualZoneWeight(p,x,z,.01)>.2)) continue;
      for(let i=1;i<pts.length;i++) axes.add(Number(Math.abs(pts[i][0]-pts[i-1][0])>Math.abs(pts[i][1]-pts[i-1][1])));
      if(axes.size===2) return true;
    }
    return false;
  }));
  const striped=coats.size>0;
  const work = (z:SceneVisualZone) => z.id.startsWith('code:') && z.region && z.intensity >= .75 && !stripe(z) &&
    !Object.values(z.locks ?? {}).some(Boolean) && !z.tags.includes('sand') && !z.tags.includes('snow') && (z.tags.includes('paving') || z.tags.includes('soil')) &&
    (!z.materialId || neutral.has(z.materialId)) && z.material !== 'asphalt' && z.material !== 'mud';
  const patches = zones.filter(work);
  const pavedAreas=patches.filter(z=>z.tags.includes('paving') && (z.region?.kind==='polygon' || z.region?.kind==='circle'));
  if (!striped && (patches.length < 2 || (!pavedAreas.length && !patches.some(z=>z.region?.kind==='polygon')))) return;
  // Earth can connect scattered yards. Once most of the site is paved,
  // preserve a quieter second surface so the street is still legible.
  const pads = patches.filter(z => z.region?.kind === 'polygon');
  // Equipment alone does not imply a riding surface on a flat site with
  // planned streets. Keep runs, venues and shaped terrain untouched.
  if (!striped && hasSportSurface(request)) {
    const streets=flat && plan?.ground && pads.length>=2 && patches.some(z=>z.region?.kind==='path');
    if (!streets || /赛|运动|公园|滑道|滑行|雪橇|速降|跑酷|训练|坡|碗池|泵道|骑行道|轮滑场|滑板场|track|park|course|bowl|race|downhill/i.test(request)) return;
  }
  const hard = pads.filter(z => z.tags.includes('paving'));
  // A small shared forecourt can hide an entire network, even on a large
  // site. Sample the travelled length, not the number of authored points.
  const roads=patches.filter(z=>z.region?.kind==='path' && z.id.startsWith('code:route:') && z.tags.includes('soil'));
  const shared=new Set<SceneVisualZone>();
  if(!striped && roads.length>1 && pavedAreas.length){
    for(const road of roads){
      if(road.region?.kind!=='path')continue;
      const pts=road.region.points;
      for(let i=1;i<pts.length && shared.size<pavedAreas.length;i++){
        const [x,z]=pts[i-1],dx=pts[i][0]-x,dz=pts[i][1]-z;
        const n=Math.min(64,Math.max(1,Math.ceil(Math.hypot(dx,dz)/2)));
        for(let k=0;k<n;k++){
          const t=(k+.5)/n;
          for(const pad of pavedAreas)if(!shared.has(pad) && visualZoneWeight(pad,x+dx*t,z+dz*t,.02)>.5){
            shared.add(pad);
          }
        }
      }
    }
  }
  const joined = coversMost(map,hard,true) && (hard.length > 1 || patches.some(z => z.region?.kind === 'path'));
  // Distinguish hard activity pads from the circulation apron even if
  // neither surface covers half the map on its own. Paths keep one finish.
  const mixed = flat && hard.length>0 && hard.length<pads.length && coversMost(map,pads,true);
  const side = (z:SceneVisualZone)=>Math.abs(z.center[0])>Math.abs(z.center[1]);
  const split = striped && joined && hard.length>=4 && hard.some(side) && hard.some(z=>!side(z));
  // On a single-colour assembly ground with lane markings, separate the
  // main pad from its surrounding aprons without outlining every zone.
  const middle = !joined && flat && pads.length >= 3 && !hard.length && zones.some(stripe) && coversMost(map,pads,true)
    ? pads.filter(z => visualZoneWeight(z,0,0) > .5) : [];
  const centre = middle.length === 1 ? middle[0] : undefined;
  const [main,rim,ground,secondary]=tone==='coral' ? ['#ac4943','#843833','#afab98','#949987'] :
    tone==='moss' ? ['#267959','#175745','#8da892','#6c9783'] :
    tone==='jade' ? ['#136b88','#17596a','#77a394','#598e86'] : ['#106297','#154e69','#709f9c','#4e8c8b'];
  // Carry the planned accent through to the pad under the activity. Keep
  // the field, runoff, circulation and outlying pads independent.
  const accent=(pad:SceneVisualZone)=>{
    const district=plan?.zones.find(z=>visualZoneWeight(pad,z.x,z.z,.01)>.5);
    const color=district && plan?.tones?.[district.id];
    if (!color || color===tone) return ground;
    return {honey:'#bb9b75',cream:'#cab896',coral:'#bf8065',plum:'#a38084',
      ink:'#64818d',marine:'#6e96a9',moss:'#94a676',jade:'#6ba59c'}[color];
  };
  // A local step can change elevation without changing the finish. Keep
  // geometric seam repair flat-only, but retain paved pads on dry terraces.
  const yards=zones.filter(z=>z.region?.kind==='polygon' && z.id.startsWith('code:') &&
    (z.tags.includes('paving') || z.tags.includes('soil')) && z.intensity>=.75).reverse();
  const districtFloor=!map.waterBodies.length && plan && yards.length>=2 &&
    zones.some(z=>z.region?.kind==='path' && !stripe(z));
  // The plaza is one material family. Colour the actual marked activity
  // surface separately; furniture palette accents do not imply extra paving.
  // A lane painted through a sequence of earth aprons disappears on the
  // same finish. Distinguish the assembled plaza, leaving isolated plots
  // and freely spaced planting areas alone.
  const dirt=pads.filter(z=>z.tags.includes('soil'));
  const plaza=districtFloor && dirt.length>=2 && (coversMost(map,pads,true) || patches.some(z=>{
    if(z.region?.kind!=='path') return false;
    const line=z.region.points, touched=new Set<SceneVisualZone>();
    for(let i=1;i<line.length;i++){
      const [x,y]=line[i-1], dx=line[i][0]-x, dy=line[i][1]-y;
      const steps=Math.min(120,Math.ceil(Math.hypot(dx,dy)));
      for(let k=0;k<steps;k++) for(const p of dirt) {
        if(!touched.has(p) && visualZoneWeight(p,x+dx*k/steps,y+dy*k/steps,.01)>.5) touched.add(p);
        if(touched.size>=2) return true;
      }
    }
    return false;
  }));
  const paving=plaza || hard.some(z=>z.material==='brick-paver')?'room-floor-chilli':'room-floor-marine';
  // A broad soil wash *under* several furnished courts obscures both the
  // green between them and the approaches. Recover that underlay only where
  // the later footprints actually cover a majority of the wash.
  const grassBelow=new Set<SceneVisualZone>();
  if(plaza) for(const pad of dirt) {
    const above=pads.slice(pads.indexOf(pad)+1);
    if(above.length<2 || pad.materialId) continue;
    const touched=new Set<SceneVisualZone>();
    let covered=0,total=0;
    for(let i=0;i<36;i++) for(let j=0;j<36;j++){
      const x=((i+.5)/36-.5)*map.box.size[0], y=((j+.5)/36-.5)*map.box.size[2];
      if(visualZoneWeight(pad,x,y,.01)<.5) continue;
      total++;
      const top=above.find(a=>visualZoneWeight(a,x,y,.01)>.5);
      if(top){touched.add(top);covered++;}
    }
    if(total>72 && covered>total*.5 && touched.size>=2) grassBelow.add(pad);
  }
  const links=new Set<SceneVisualZone>();
  const walks=new Set<SceneVisualZone>();
  const courts=new Set<SceneVisualZone>();
  const network=districtFloor && !striped && (plan.ground ||
    patches.filter(z=>!z.materialId && !z.coating && z.region?.kind==='path').length>1) &&
    !zones.some(z=>Object.values(z.locks??{}).some(Boolean));
  const arrivals=new Set<string>();
  const crossings=new Set<string>();
  const result=zones.map((z):SceneVisualZone => {
    if (coats.has(z)) {
      return {...z,coating:main,edge:'round'};
    }
    // Chalk-width strokes on a new yard cannot hold a pair of sidewalk slabs.
    if (z.id.startsWith('code:') && !z.id.startsWith('code:route:') && z.region?.kind==='path' &&
        z.region.width<=.6 && z.material==='concrete' && z.tags.includes('paving') && !z.materialId &&
        !Object.values(z.locks ?? {}).some(Boolean)) return {...z,marking:'chalk'};
    const hardstand=districtFloor && z.id.startsWith('code:') && z.material==='asphalt' &&
      z.tags.includes('paving') && !stripe(z) && z.intensity>=.75 && !Object.values(z.locks??{}).some(Boolean);
    if ((!work(z) && !hardstand) || !z.region) return z;
    const region = z.region!;
    if (districtFloor && !z.materialId && !z.coating) {
      if (region.kind==='path') {
        const lane:SceneVisualZone={...z,material:'compacted-earth',materialId:'mandala-farm-earth',edge:'round'};
        const pts=region.points;
        const length=pts.slice(1).reduce((s,[x,y],i)=>s+Math.hypot(x-pts[i][0],y-pts[i][1]),0);
        const owner=([x,y]:[number,number])=>yards.find(p=>visualZoneWeight(p,x,y,.01)>.5);
        const a=owner(pts[0]), b=owner(pts[pts.length-1]);
        if (a !== b && length<4*region.width && !network) {
          links.add(lane);
          if (!z.tags.includes('soil') && a?.tags.includes('paving') && b?.tags.includes('paving')) {
            lane.material='brick-paver';
            lane.materialId=paving;
          }
        } else if (plaza || network) {
          walks.add(lane);
          if (network) return lane;
          // End a walk at the border of its receiving court. Intermediate
          // crossings stay visible and the full path remains editable.
          if (a!==b) for(const end of [a,b]) if(end && pads.includes(end) && !grassBelow.has(end))
            arrivals.add(end.id);
          for(const p of pts.slice(1,-1)){
            const mid=owner(p);
            if(mid && mid!==a && mid!==b) crossings.add(mid.id);
          }
        }
        return lane;
      }
      if (region.kind==='polygon') {
        if(grassBelow.has(z)) return {...z,material:undefined,tags:['grass'],materialId:'mandala-farm-grass-fine',edge:'round'};
        if ([...coats].some(p=>region.points.every(([x,y])=>visualZoneWeight(p,x,y,.02)>.2)))
          return {...z,material:'asphalt',coating:rim,edge:'round'};
        // Narrow entrance aprons read as part of the walk.
        if (!network && z.tags.includes('soil') && (!plaza || [0,1].some(i=>{
          const values=region.points.map(p=>p[i]);
          return Math.max(...values)-Math.min(...values)<=4.5;
        }))) return {...z,material:'compacted-earth',materialId:'mandala-farm-earth',edge:'round'};
        let outline=region;
        if(grassBelow.size && dirt.includes(z)) {
          const mid=(axis:0|1)=>region.points.reduce((s,p)=>s+p[axis],0)/region.points.length;
          const x=mid(0),y=mid(1);
          outline={...region,points:region.points.map(([a,b])=>[a+Math.max(-1.3,Math.min(1.3,(x-a)*.16)),b+Math.max(-1.3,Math.min(1.3,(y-b)*.16))])};
        }
        const court:SceneVisualZone={...z,region:outline,material:'brick-paver',tags:z.tags.map(t=>t==='soil'?'paving':t),materialId:paving,edge:'round'};
        courts.add(court);
        return court;
      }
    }
    if (striped && region.kind==='polygon' && !z.materialId && !z.coating) {
      const enclosed=[...coats].filter(p=>p.region?.kind==='polygon' &&
        p.region.points.every(([x,y])=>visualZoneWeight(z,x,y,.02)>.1));
      // A shared substrate may also contain the entire feature. Only a
      // close-fitting surround takes the stronger edge colour.
      const inner=enclosed.length===1 ? enclosed[0].region : undefined;
      const frames=inner?.kind==='polygon' && region.points.every(([x,y])=>
        inner.points.some(([a,b])=>Math.hypot(x-a,y-b)<=3.5));
      const background=enclosed.length>0 || z.tags.includes('soil') || split && !side(z);
      const coating=frames ? rim : background ? accent(z) : secondary;
      return {...z,material:'asphalt',coating,edge:'round',tags:z.tags.map(t=>t==='soil'?'paving':t)};
    }
    // Reshaping an individual member of a compound floor can open a new seam.
    const tidy = flat && pads.length<3 && z.tags.includes('paving') && region.kind==='polygon' ? trimCorners(region.points) : undefined;
    const paved = (joined || mixed) && hard.includes(z) && (!split || side(z)) || z === centre || shared.has(z);
    const finish = z.material === 'concrete' ? 'room-floor-marine' : 'room-floor-chilli';
    const tags = z.tags.map(t => paved && t === 'soil' ? 'paving' as const : t);
    return {...z,material:paved?'brick-paver':'compacted-earth',materialId:paved?finish:'mandala-farm-earth',edge:'round',
      tags:tags.includes('clear') ? tags : [...tags,'clear'],
      ...(tidy ? {region:{kind:'polygon',points:tidy}} : {})};
  });
  for(const crossing of crossings) arrivals.delete(crossing);
  const base=result.filter(z=>!links.has(z) && !walks.has(z));
  const layers=links.size || walks.size ? [...links,...base.filter(z=>!arrivals.has(z.id)),...walks,
    ...base.filter(z=>arrivals.has(z.id))] : result;
  const finished=network && plan && walks.size && courts.size
    ? finishStreets(map,plan,layers,walks,courts,coversMost(map,pads,true)) : layers;
  return flat ? closePavingSeams(finished) : finished;
}

// Most hand-drawn yards have tiny accidental jogs. Keep indents, diagonal
// plots and curved silhouettes. Only square up a near-full, convex box.
function trimCorners(points:[number,number][]):[number,number][] | undefined {
  if (points.length<5 || points.length>12) return;
  const x=points.map(p=>p[0]), z=points.map(p=>p[1]);
  const a=Math.min(...x), b=Math.max(...x), c=Math.min(...z), d=Math.max(...z);
  const span=Math.min(b-a,d-c);
  if(span<4) return;
  let area=0, winding=0;
  for(let i=0;i<points.length;i++) {
    const j=(i+1)%points.length,k=(i+2)%points.length;
    area+=x[i]*z[j]-x[j]*z[i];
    const turn=(x[j]-x[i])*(z[k]-z[j])-(z[j]-z[i])*(x[k]-x[j]);
    if(winding*turn < -1e-5) return;
    if(Math.abs(turn)>1e-5) winding=Math.sign(turn);
  }
  if(Math.abs(area)<1.72*(b-a)*(d-c)) return;
  // Large diagonal edges are part of the authored footprint. Only tidy
  // corner cuts close to an actual corner of its bounding rectangle.
  for(const u of [a,b])for(const v of [c,d]){
    if(!points.some(([x,z])=>Math.hypot(u-x,v-z)<=Math.min(3,span*.16)))return;
  }
  const r=Math.min(.9,span*.1);
  return [[a+r,c],[b-r,c],[b,c+r],[b,d-r],[b-r,d],[a+r,d],[a,d-r],[a,c+r]];
}

export function useDraftDaylight(map: EditableMap, request: string) {
  if (map.sceneMode!=='outdoor' || map.world || map.confirmedAt!=null || map.renderSchemeId ||
      map.objects.length || map.paintStrokes.length || map.visualSemantics.zones.length ||
      map.lighting.sunPosition.some((v,i)=>v!==DEFAULT_SUN_POSITION[i])) return false;
  // Do not mistake the name of a product or a deadline for a lighting request.
  const direction=(map.name+' '+request)
    .replace(/雨[衣伞靴鞋具披刷棚]|(?:还没到|不到|未到)(?:黄昏|傍晚|日落)|(?:黄昏|傍晚|日落)(?:之)?前/g,'');
  return !/夜|晚霞|傍晚|黄昏|夕阳|落日|日落|日出|晨曦|黎明|凌晨|暮色|月光|星空|昏暗|阴天|阴沉|雾|雨|风雪|暴雪|阴云|乌云|天空盒|天空颜色|调色|光照|照明|布光|渲染|天空贴图|原色|原光|(?:不要|无|禁止)(?:使用|添加)?(?:晴空|蓝天|阳光)|\b(?:night\w*|midnight|moonlit|after dark|dawn|dusk|sunset|sunrise|twilight|evening|fog\w*|overcast|rain(?:y|fall|storm)?|mist\w*|storm\w*|blizzard|skybox|hdri|lighting)\b/i.test(direction);
}

// Only append to the completed first-generation operation list. Prepending a
// zone in the visual data lets later authored finishes mask it in draw order.
export function manduckGroundBase(map: EditableMap, theme: string,
  bowls:readonly {center:[number,number];size:[number,number]}[]=[], request?:string, tone?:PropTone, plan?:ManduckPlan): MapOperation[] {
  const {zones}=map.visualSemantics;
  if (map.sceneMode!=='outdoor' || map.box.colors.floor.toLowerCase()!=='#3b4741' || zones.some(z=>z.id===underlayId))
    return [];
  const courts=request!==undefined && !bowls.length ? wornCourts(map,request,tone,plan) : undefined;
  const family=plan?.ground ?? (courts?.some(z=>z.region?.kind==='path' && isSiteMaterial(z.materialId)) ? undefined : 'farm');
  const {floor,zone}:ReturnType<typeof substrate>=courts
    ? {floor:'#829159',zone:{tags:['grass'],materialId:groundPalette(family,map.seed).grass}}
    : substrate(map,theme || map.name);
  const [w,,d]=map.box.size;
  const ground: SceneVisualZone={
    id:underlayId,center:[0,0],radius:Math.max(w,d),intensity:courts ? 1 : .82,...zone
  };
  // Isolated pads on sand and waterside sites skip the plaza pass.
  // Give unfinished pads the approved brick finish without changing markings.
  const finishPads=request!==undefined && !courts && !explicitPaving.test(request) &&
    !map.confirmedAt && !map.paintStrokes.length && !map.renderSchemeId && !snow.test(request);
  const layers=[ground,...(courts??zones).map(z=>
    finishPads && z.id.startsWith('code:') && z.tags.includes('paving') && !z.materialId &&
    !z.marking && z.region?.kind!=='path' && !Object.values(z.locks??{}).some(Boolean) &&
    (!z.material || z.material==='concrete' || z.material==='brick-paver')
      ? {...z,materialId:'room-floor-chilli',edge:'round' as const} : z)];
  if (!map.paintStrokes.length && !map.renderSchemeId) {
    for (const [i,{center,size}] of bowls.entries()) {
      if (layers.length>=MAX_VISUAL_ZONES) break;
      if (Math.min(...size)<5 || Math.abs(center[0])+size[0]/2>w/2 || Math.abs(center[1])+size[1]/2>d/2) continue;
      const points=Array.from({length:48},(_,j):[number,number]=>[
        center[0]+size[0]*.5*Math.cos(j*Math.PI/24),center[1]+size[1]*.5*Math.sin(j*Math.PI/24)
      ]);
      if(map.waterBodies.some(water=>[center,...points].some(([x,z])=>isPointInsideWaterBody(water,x,z,map))))continue;
      layers.push({id:'manduck:bowl-'+i,marking:'skate-bowl',center,radius:Math.max(...size)/2,
        region:{kind:'polygon',points},intensity:1,tags:['paving']});
    }
  }
  return [{
    type:'map.update', colors:{floor},
    ...(zones.length<MAX_VISUAL_ZONES ? {visualSemantics:{...map.visualSemantics,zones:layers}} : {})
  }];
}
