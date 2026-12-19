import { flightSample } from './manduckFlightReference';
import { mapGuidePolyline } from '../shared/mapGuide';
import { createManduckNavigation, type WalkResult } from '../shared/manduckNavigation';
import { getMapObjectAabbs, type EditableMap } from '../shared/map';
import { applyMapOperations, codePlanPlaceholderAssetId, type CodePlanPreviewPayload, type MapAiSuggestion } from '../shared/mapOperations';
import { manduckPreviewMap } from '../shared/manduckGameplay';
import { roomOutline } from '../shared/roomOutline';
import { isPointInsideWaterBody, waterBoundaryPoints } from '../shared/mapWater';
import type { ManduckPlanReport } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';

type Survey = NonNullable<ManduckPlanReport['circulation']>;
type Line = ManduckPlanReport['routes'][number];
const kinds = { fast: '快线', hide: '绕行线', cut: '拦截线' };
const colors = ['#d7f874', '#67d4ff', '#f9b966', '#ce9aff', '#f79ecd'];
const color = (i: number) => colors[i % colors.length];
const metres = (n: number) => +n.toFixed(1) + ' 米';
const position = ([x,y,z]: Vec3) => [x,y,z].map(v=>+v.toFixed(1)).join(', ');
const text = (v: string) => v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

function pairs(lines: Line[]) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const key = line.from + '/' + line.to + (line.kind==='cut'?'/cut':'');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(line);
  }
  return [...groups.values()].sort((a,b) => Number(a[0].kind==='cut')-Number(b[0].kind==='cut') || b.length-a.length);
}

// The viewport's environment preview excludes ordinary props. Rebuild the report's
// provisional footprints from the complete approved operations on a temporary map.
export function manduckDraftMap(base: EditableMap, draft: MapAiSuggestion, preview?: CodePlanPreviewPayload | null) {
  const sizes = new Map<string, Vec3>();
  for (const req of draft.codePlan?.assetRequirements ?? []) {
    if (!req.dimensions) continue;
    for (let i = 0; i < req.variants; i++) sizes.set(codePlanPlaceholderAssetId(req.key, i), req.dimensions);
  }
  const fitted = new Set(preview?.placements.filter(p => p.fitToDimensions).map(p => p.objectId));
  return manduckPreviewMap(applyMapOperations(base, draft.operations), sizes, fitted);
}

// Footprints are a projection of physical boxes, not a walkability mask.
function overview(s: Pick<Survey,'size'>, map?: EditableMap) {
  const [width,depth] = s.size;
  const scale = 560/Math.max(width, depth);
  const x = (v: number) => +(300 + v * scale).toFixed(2);
  const point = (a: number,b: number) => x(a)+','+x(b);
  const polygon = (points: [number, number][], fill: string) =>
    `<polygon points="${points.map(([a,b])=>point(a,b)).join(' ')}" fill="${fill}" stroke="#5e8589"/>`;
  const boxes = map ? getMapObjectAabbs(map) : [];
  const structures = new Set(map?.objects.filter(o=>o.foundation).map(o=>o.id));
  const rect = (l:number,t:number,w:number,h:number) =>
    `x="${x(l)}" y="${x(t)}" width="${+(w*scale).toFixed(2)}" height="${+(h*scale).toFixed(2)}"`;
  const ground = map?.room ? polygon(roomOutline(map.room),'#273a40')
    : `<rect ${rect(-width/2,-depth/2,width,depth)} fill="#263a3f" stroke="#65888b"/>`;
  let water = map?.waterBodies.filter(w=>w.type!=='ocean').map(w=>polygon(waterBoundaryPoints(w),'#1d4e68')).join('') ?? '';
  const sea = map?.waterBodies.filter(w=>w.type==='ocean').sort((a,b)=>b.level-a.level)[0];
  if (map && sea) {
    // At most 64 × 64 probes. Merge contiguous ocean pixels into one SVG path.
    const n=64, dx=width/n, dz=depth/n;
    let outline='';
    for (let j=0; j<n; j++) {
      const z=j*dz-depth/2;
      let start=-1;
      for (let i=0; i<=n; i++) {
        if (i<n && isPointInsideWaterBody(sea,(i+.5)*dx-width/2,z+dz/2,map)) {
          if (start<0) start=i;
        } else if (start>=0) {
          outline+='M'+point(start*dx-width/2,z)+'H'+x(i*dx-width/2)+'V'+x(z+dz)+'H'+x(start*dx-width/2)+'Z';
          start=-1;
        }
      }
    }
    if (outline) water+='<path d="'+outline+'" fill="#1d4e68"/>';
  }
  const footprints = boxes.map(({min,max,objectId}) =>
    `<rect ${rect(min[0],min[2],max[0]-min[0],max[2]-min[2])} fill="${structures.has(objectId)?'#507572':'#6e8586'}"/>`).join('');
  return { x, point, rect, scale, bottom: ground+water+`<g opacity=".56">${footprints}</g>` };
}

function routeMap(s: Survey, base: ReturnType<typeof overview>, lines: Line[], selected: number, showEyes: boolean) {
  const {x,point,rect,bottom} = base;
  const loc = ([a,,b]:Vec3) => point(a,b);
  const label = (p:Vec3, t:string, fill:string) =>
    `<g transform="translate(${loc(p)})"><circle r="12" fill="${fill}" stroke="#0b1416" stroke-width="2"/>
      <text y="5" fill="#10191d" font-size="15" font-weight="900" text-anchor="middle">${t}</text></g>`;
  const zone = (id:string) => s.zones.find(z=>z.id===id);
  const ends = [zone(lines[0].from), zone(lines[0].to)];
  const regions = ends.map(z=> z ? `<rect ${rect(z.x-z.width/2,z.z-z.depth/2,z.width,z.depth)} fill="#f8ffff" fill-opacity=".04"
        stroke="#f8ffff" stroke-opacity=".48" stroke-dasharray="6 6"/>` : '').join('');
  const traces = lines.map(l=>s.routes.find(r=>r.id===l.id));
  const marks:string[] = [];
  const hues = lines.map((line,i)=>{
    const r = traces[i];
    if (!r || (selected>=0 && selected!==i)) return '';
    const points = r.path.map(loc).join(' ');
    const tint = color(i);
    if (r.issue) marks.push(label(r.issue.at,'!',r.state==='blocked'?'#ff8379':'#ffd089'));
    const seen = s.watch.valid && showEyes ? r.path.map((p,j)=> r.visible[j]
      ? `<circle cx="${x(p[0])}" cy="${x(p[2])}" r="2" fill="#ff784d" stroke="#421e17" stroke-width=".65"/>` : '').join('') : '';
    const mid = Math.floor(r.path.length / 2);
    const a = r.path[mid-1], b = r.path[mid];
    const direction = a && b ? `<path transform="translate(${loc(b)}) rotate(${Math.atan2(b[2]-a[2],b[0]-a[0])*180/Math.PI})"
      d="M10 0L-7 -8L-4 0L-7 8Z" fill="${tint}" stroke="#142730" stroke-width="2"/>` : '';
    return `<g><title>${kinds[line.kind]} · ${text(line.id)}</title>
      <polyline points="${r.planned.map(loc).join(' ')}" stroke="#0e1c21" stroke-width="7"/>
      <polyline points="${r.planned.map(loc).join(' ')}" stroke="${tint}" stroke-dasharray="4 8" stroke-width="3.5"/>
      <polyline points="${points}" stroke="#0e1c21" stroke-width="10"/>
      <polyline points="${points}" stroke="${tint}" stroke-width="6"/>
      ${seen}${direction}</g>`;
  }).join('');
  const main = traces[selected<0?0:selected];
  const pins = ends.map((z,i)=>{
    const pt = main?.planned.at(i===0?0:-1) ?? (z && [z.x,z.y,z.z] as Vec3);
    return pt ? label(pt, i?'B':'A', '#eef7f6') : '';
  }).join('');
  return `<svg viewBox="0 0 600 600" role="img" aria-label="从 A 到 B 的俯视动线，图上方为负 Z 方向">
      ${bottom}${regions}<g fill="none" stroke-linecap="round" stroke-linejoin="round">${hues}</g>
      ${pins}<g transform="translate(${loc(s.watch.at)})"><title>观察位</title>
        <path d="M-15 0Q0 -20 15 0Q0 20 -15 0Z" fill="#141b22" stroke="${s.watch.valid?'#ff9c69':'#879997'}" stroke-width="3"/>
        <circle r="5" fill="${s.watch.valid?'#ff9c69':'#879997'}"/></g>
      ${marks.join('')}</svg>`;
}

function routeDetail(s:Survey, line: Line, index:number, selected:number) {
  const r = s.routes.find(t=>t.id===line.id);
  const complete = r?.state==='candidate';
  const exposed = complete && s.watch.valid ? r.exposed : undefined;
  const state = complete ? '找到候选' : r?.state==='blocked' ? '已断开' : '待核实';
  const issue = r?.issue;
  const path = r?.path ?? [];
  const elevations = path.map(p=>p[1]);
  const rise = elevations.length ? Math.max(...elevations)-Math.min(...elevations) : undefined;
  const via = line.via?.map(id => text(s.zones.find(z => z.id === id)?.name ?? id));
  const start = r?.planned[0];
  const gap = line.kind === 'cut' && start && s.watch.valid
    ? Math.hypot(start[0]-s.watch.at[0],start[2]-s.watch.at[2]) : 0;
  return `<button type="button" class="mr-line" data-route-index="${index}" aria-pressed="${index===selected}" style="--ink:${color(index)}">
    <span class="mr-title"><b>${index+1} · ${kinds[line.kind]}</b><small>${text(line.id)}</small><em>${state}</em></span>
    <span class="mr-stats"><span>${complete?'候选':'规划'}<b>${complete?metres(r.length):line.length?metres(line.length):'未知'}</b></span>
      <span>${complete?'高差':'已查高差'}<b>${rise===undefined?'未知':metres(rise)}</b></span>
      <span>可见比例<b>${exposed===undefined?'未知':+(exposed*100).toFixed(1)+'%'}</b></span></span>
    ${via?.length ? `<small>必经　${via.join(' → ')}</small>` : ''}
    ${complete ? `<small>候选标高　${metres(path[0][1])} → ${metres(path.at(-1)![1])}</small>` : ''}
    ${gap>0.45 ? `<span class="mr-note">起点距观察位水平 ${metres(gap)}，未计这段接近路程。</span>` : ''}
    ${issue?`<span class="mr-note">!　${text(issue.reason)} · ${position(issue.at)}${issue.objectId?' · '+text(issue.objectId):''}</span>`:''}
    ${!line.linked?'<span class="mr-note">引导线缺失或端点与目标区不符。</span>':''}
  </button>`;
}

export function renderManduckRoutes(report: ManduckPlanReport, map?: EditableMap, group=0, selected=-1, showEyes=true, stage='实际落位', base?: ReturnType<typeof overview>) {
  const s = report.circulation;
  if (!s || !report.routes.length) return '';
  const groups = pairs(report.routes);
  const lines = groups[group] ?? groups[0];
  const name = (id:string) => text(s.zones.find(z=>z.id===id)?.name ?? id);
  const checks = s.comparisons.filter(c=>lines.some(l=>l.id===c.fast) && lines.some(l=>l.id===c.hide));
  const comparisons = checks.map(c=>{
    if (!c.sameEnds) {
      const a = s.routes.find(r=>r.id===c.fast)?.exposed;
      const b = s.routes.find(r=>r.id===c.hide)?.exposed;
      const warn = s.watch.valid && a!==undefined && b!==undefined && b>a;
      return (warn ? '绕行可见占比更高。' : '') + '两线连接同一区域，但端点不同。请逐条查看。';
    }
    if (!s.watch.valid || c.inverted===undefined) return '';
    return c.inverted ? '绕行线更容易被看到，请检查转角和掩体。' : '';
  });
  const notes = [...new Set(comparisons.filter(Boolean))];
  const ids = new Set(report.routes.map(t=>t.id));
  const ignored = new Set(s.ignoredRoutes ?? []);
  const extra = (map?.guides??[]).filter(g=>!ids.has(g.id) && (g.tags.includes('route') || ignored.has(g.id)));
  const missing = [...ignored].filter(id=>!extra.some(g=>g.id===id));
  const pending = [...extra.map(g=>text(g.id)+(ignored.has(g.id)?' · 策划类型未识别':' · 额外引导线')),
    ...missing.map(id=>text(id)+' · 规划类型未识别，未找到同名引导线')];
  return `<header><div><small>${text(stage)}　·　${map?.room?'室内':map?'室外':'俯视'}　·　${text(s.size.join(' × '))} 米</small><h2>动线对照</h2></div>
    <div class="mr-tools">${map?'<button type="button" data-free>自由选点</button>':''}
    <button type="button" class="small secondary" data-close>关闭</button></div></header>
    <div class="mr-columns">
      <div class="mr-plot">
        ${routeMap(s,base ?? overview(s,map),lines,selected,showEyes)}
        <div class="mr-legend"><span>━ 通行候选</span><span>┄ 规划线</span><span>◉ 观察位</span><span>● 可见采样</span><span>! 断点或疑点</span></div>
        <small>${map?'灰色为各层碰撞投影，可能上下重叠。':'仅显示分区与路线。'}A、B 标出${selected<0?'第一条':'所选'}路线的规划起终点。</small>
        ${stage==='灰盒规划'?'<p class="mr-note">灰盒按占位尺寸估算新模型，生成后请再检查动线与视线。</p>':''}
      </div>
      <div class="mr-panel">
        <label>从哪里到哪里<select data-route-group>${groups.map(([l,...rest],i)=>
          `<option value="${i}" ${group===i?'selected':''}>${l.kind==='cut'?'拦截 · ':''}${name(l.from)} → ${name(l.to)}（${rest.length+1} 条）</option>`).join('')}</select></label>
        <div class="mr-tools"><button type="button" class="small secondary" data-all aria-pressed="${selected<0}">对照全部</button>
          <button type="button" class="small secondary" data-eyes aria-pressed="${showEyes && s.watch.valid}" ${s.watch.valid?'':'disabled'}>可见采样</button></div>
        <small>仅核查策划指定走法，拦截单列。${map?'自由选点可另查全图。':''}</small>
        ${pending.length?`<details class="mr-note"><summary>未评线路 · ${pending.length} 条${extra.length?'，点选看虚线':''}</summary>${pending.map((label,i)=>i<extra.length?`<button type="button" class="mr-guide" data-extra="${text(extra[i].id)}" aria-pressed="false">${label}</button>`:`<div>${label}</div>`).join('')}</details>`:''}
        ${lines.map((line,i)=>routeDetail(s,line,i,selected)).join('')}
        ${notes.map(n=>`<p class="mr-note">${n}</p>`).join('')}
        <p class="mr-eye">观察位脚底　${position(s.watch.at)}<br>${s.watch.valid?'站姿初筛通过，未验证能否到达。可见比例按此处眼高估算，不限朝向。':'观察位无效，未比较暴露。'+text(s.watch.reason??'')}</p>
        <small>几何估算，尚未实走。候选不保证一路畅通，疑点也可能绕过。坐标顺序为 X、高度、Z，单位米。</small>
      </div>
    </div>`;
}

interface End { point: Vec3; levels: number[] }
type BaseMap = ReturnType<typeof overview>;

export function walkRouteNotices(result: WalkResult | undefined, point:(at:Vec3)=>string) {
  const gap=result?.bottleneck, flight=result?.sharedFlight;
  const count=result?.routes.length??0;
  const markers: string[]=[], legend: string[]=[], notes: string[]=[];
  function add(at:Vec3, symbol:string, label:string, detail:string) {
    markers.push(`<g transform="translate(${point(at)})"><title>${label}</title><circle r="11" stroke="#ffe67d" fill="#433315" stroke-width="2"/>
      <text y="5" fill="#ffe67d" text-anchor="middle" font-weight="900">${symbol}</text></g>`);
    legend.push(`<span>${symbol} ${label}</span>`);
    notes.push(`<p class="mr-note">${symbol} ${label}　${position(at)}<br>${detail}</p>`);
  }
  if (gap) add(gap.at,'!','共用窄口',`采样截面可站中心带约 ${metres(gap.centreSpan)}，请实走确认。`);
  if (flight && count>1) {
    const name=flight.kind==='stairs'?'楼梯':'坡道';
    add(flight.at,'↕','共用'+name,`这 ${count} 条候选都经过同一段${name}，地图上可能还有其他跨层通道。`);
  }
  return {markers:markers.join(''),legend:legend.join(''),notes:notes.join('')};
}

export function walkFlightReference(ends: (End | undefined)[], result: WalkResult | undefined, point:(at:Vec3)=>string) {
  const empty={guide:'',legend:'',panel:''};
  const [a,b]=ends;
  if (!result || result.state==='blocked' || !a?.levels.includes(a.point[1]) || !b?.levels.includes(b.point[1])) return empty;
  const rise=b.point[1]-a.point[1], run=Math.hypot(b.point[0]-a.point[0],b.point[2]-a.point[2]);
  if (Math.hypot(run,rise)<.01) return empty;
  const sample=flightSample(run,rise);
  const change=Math.abs(rise)<.05?'同高':(rise>0?'上升 ':'下降 ')+metres(Math.abs(rise));
  const line=!result.routes.length && run>.01;
  const guide=line ? `<polyline fill="none" points="${point(a.point)} ${point(b.point)}" stroke="#c8d5de"
    stroke-width="2" stroke-dasharray="5 6"><title>两点直线，未测碰撞</title></polyline>` : '';
  const legend=line ? '<span>┄ 两点直线 · 未测碰撞</span>' : '';
  const panel=`<details class="mr-air">
    <summary>飞行参考 · 未测碰撞
      <small>水平 ${metres(run)} · ${change}</small>
      <small>${sample ? '空场样本最少振翅 '+sample.flaps+' 次 · 躲鸭 '+sample.hiderCost+' 体力' : '超出样本 · 拍数与用时未知'}</small>
    </summary>
    <small>原体不冲刺，每 0.4 秒振翅，比较起跳后 0–5 次振翅。末次后按住滑翔，下降限速 2.2 米/秒。</small>
    <small>躲鸭起跳、振翅每次各耗 5，猎鸭 0。${sample ? '空场落至此标高约 '+sample.seconds.toFixed(2)+' 秒。' : ''}未查沿途净空和落点，实际用时、暴露未知。</small>
  </details>`;
  return {guide,legend,panel};
}

function walkPanel(base: BaseMap, ends: (End | undefined)[], active: number, selected: number,
  result: WalkResult | undefined, stage: string, survey: Survey | undefined, busy: boolean) {
  const point = (p:Vec3)=>base.point(p[0],p[2]);
  const points=ends.map((end,i)=>end ?
    `<g transform="translate(${point(end.point)})"><circle r="12" stroke="#112127" stroke-width="2"
      fill="${!end.levels.length?'#ff8379':'#f4fff6'}"/><text y="5" text-anchor="middle" fill="#10251c" font-size="15" font-weight="900">${i?'B':'A'}</text></g>`:'').join('');
  const pins=ends.map((end,i)=>`<div class="mr-pin"><button type="button" data-pick="${i}" aria-pressed="${i===active}">
    <b>${i?'B':'A'}</b> ${end ? 'X '+end.point[0].toFixed(1)+' · Z '+end.point[2].toFixed(1) : i?'选择终点':'选择起点'}</button>
    ${!end?'':end.levels.length>1?`<select data-floor="${i}" aria-label="${i?'B':'A'} 点所在层">
      ${end.levels.map((y,j)=>`<option value="${j}" ${end.point[1]===y?'selected':''}>${metres(y)} 层</option>`).join('')}</select>`:
      `<small>${end.levels.length?'标高 '+metres(end.point[1]):'无站位'}</small>`}</div>`).join('');
  const routes=result?.routes??[];
  const lines=routes.map((r,i)=>selected>=0&&i!==selected?'':`
    <polyline points="${r.path.map(point).join(' ')}" stroke="#0b171a" stroke-width="10"/>
    <polyline points="${r.path.map(point).join(' ')}" stroke="${color(i)}" stroke-width="6"/>`).join('');
  const notices=walkRouteNotices(result,point);
  const air=walkFlightReference(ends,result,point);
  const title=busy?'正在检查全图…':result?.state==='blocked'?'端点不可站立':
    result?.state==='unknown'?'步行连通性待核实':result?`找到 ${routes.length} 条步行候选`:'点击图面放置 '+(active?'B':'A');
  return `<header><div><small>${text(stage)}　·　站姿步行</small><h2>自由选点</h2></div>
    <div class="mr-tools">${survey?'<button type="button" data-plan>策划对照</button>':''}
    <button type="button" class="small secondary" data-close>关闭</button></div></header>
    <div class="mr-columns"><div class="mr-plot">
      <svg data-walk-map viewBox="0 0 600 600" tabindex="0" role="button" aria-label="点选 ${active?'B':'A'}，方向键微调，回车切换端点">
      ${base.bottom}<g fill="none" stroke-linecap="round" stroke-linejoin="round">${lines}</g>
      ${air.guide}${notices.markers}${points}</svg>
      <div class="mr-legend"><span>灰色 · 各层碰撞投影</span>${routes.length?'<span>彩线 · 步行候选</span>':''}${air.legend}${notices.legend}</div>
      <small>点击图面设点，方向键微调。重叠楼面可选择标高。</small>
      ${stage==='灰盒规划'?'<p class="mr-note">灰盒仅按占位尺寸检查，请在模型落位后重查。</p>':''}
    </div><div class="mr-panel">
      ${pins}<div class="mr-tools"><button type="button" data-reverse ${ends.every(Boolean)?'':'disabled'}>交换 A / B</button>
        <button type="button" data-reset>重新选点</button>${selected>=0?'<button type="button" data-all>对照全部</button>':''}</div>
      <strong role="status">${title}</strong>${result?.reason?`<p class="mr-note">${text(result.reason)}</p>`:''}
      ${air.panel}${notices.notes}
      ${routes.map((r,i)=>{
        const ys=r.path.map(p=>p[1]);
        const mid=r.path[Math.floor(r.path.length/2)];
        const through: string[] = [];
        for (const [x,y,z] of r.path) {
          const zone = survey?.zones.find(t=> Math.abs(t.y-y)<.5 && Math.abs(t.x-x)<t.width/2 && Math.abs(t.z-z)<t.depth/2);
          if (zone && through.at(-1)!==zone.name) through.push(zone.name);
        }
        return `<button type="button" class="mr-line" data-route-index="${i}" aria-pressed="${selected===i}" style="--ink:${color(i)}">
          <span class="mr-title"><b>${i+1} · ${i?'备选走法':'最短候选'}</b><em>${metres(r.length)}</em></span>
          <small>标高 ${metres(Math.min(...ys))} 至 ${metres(Math.max(...ys))}<br>${through.length ? through.map(text).join(" → ") : "途经　"+position(mid)}</small></button>`;
      }).join('')}
      <small>全图按 0.4 米网格搜索，角色高 1.8 米，半径 0.45 米，行进时离障碍多留 3 厘米。按障碍间的通道去重，合并间距不足 1.8 米的近似走法，最多显示 4 条。未模拟跳落、技能和动态碰撞。候选需实走，只有一条也不代表全图唯一。</small>
    </div></div>`;
}

export function openManduckNavigation(map: EditableMap) {
  openDialog(map,'当前地图');
}

export function openManduckRoutes(report: ManduckPlanReport, map?: EditableMap, stage='实际落位') {
  if (!report.circulation || !report.routes.length) return;
  openDialog(map,stage,report);
}

function openDialog(map: EditableMap | undefined, stage: string, report?: ManduckPlanReport) {
  const dialog = document.createElement('dialog');
  const base = overview(report?.circulation ?? {size:[map!.box.size[0],map!.box.size[2]]},map);
  dialog.className='manduck-routes';
  dialog.setAttribute('aria-label','动线对照');
  let group=0, selected=-1, showEyes=true;
  let free=!report, active=0, pending=0;
  let nav: ReturnType<typeof createManduckNavigation> | undefined;
  const ends: (End|undefined)[] = [undefined,undefined];
  let result: WalkResult | undefined;
  function draw(focus?:string) {
    const scroll=dialog.querySelector('.mr-panel')?.scrollTop ?? 0;
    dialog.innerHTML=free ? walkPanel(base,ends,active,selected,result,stage,report?.circulation,!!pending)
      : renderManduckRoutes(report!,map,group,selected,showEyes,stage,base);
    if (focus) {
      dialog.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
      dialog.querySelector('.mr-panel')!.scrollTop=scroll;
    }
  }
  function calculate() {
    clearTimeout(pending);
    pending=0;
    selected=-1;
    result=undefined;
    if (ends.every(Boolean)) {
      pending=window.setTimeout(()=>{
        pending=0;
        result=nav!.search(ends[0]!.point,ends[1]!.point);
        draw('[data-walk-map]');
      },32);
    }
    draw('[data-walk-map]');
  }
  function choose(x:number,z:number,advance:boolean) {
    if (!nav) return;
    const levels=nav.layers(x,z);
    const y=advance ? levels[0] : levels.reduce<number | undefined>((best,y)=>{
      const old=ends[active]?.point[1] ?? 0;
      return best===undefined || Math.abs(old-y)<Math.abs(old-best) ? y : best;
    },undefined);
    ends[active]={point:[x,y??0,z],levels};
    if (levels.length && advance) active=1-active;
    calculate();
  }
  dialog.addEventListener('change',event=>{
    if (!(event.target instanceof HTMLSelectElement)) return;
    const floor=event.target.dataset.floor;
    if (floor!==undefined) {
      const end=ends[+floor]!;
      end.point[1]=end.levels[+event.target.value];
      return calculate();
    }
    group=+event.target.value;
    selected=-1;
    draw('[data-route-group]');
  });
  dialog.addEventListener('click',event=>{
    if (!(event.target instanceof Element)) return;
    const svg=event.target.closest<SVGSVGElement>('[data-walk-map]');
    if (svg) {
      const matrix=svg.getScreenCTM();
      if (!matrix) return;
      const pt=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
      return choose((pt.x-300)/base.scale,(pt.y-300)/base.scale,true);
    }
    const target=event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-close')) return dialog.close();
    if (target.dataset.extra && map) {
      const guide = map.guides.find(g=>g.id===target.dataset.extra);
      const svg=dialog.querySelector('.mr-plot svg');
      if (!guide || !svg) return;
      const show=target.getAttribute('aria-pressed')!=='true';
      dialog.querySelectorAll('[data-extra]').forEach(btn=>btn.setAttribute('aria-pressed','false'));
      svg.querySelector('[data-overlay]')?.remove();
      if (show) {
        target.setAttribute('aria-pressed','true');
        const path=document.createElementNS('http://www.w3.org/2000/svg','polyline');
        path.setAttribute('data-overlay','');
        path.setAttribute('points',mapGuidePolyline(guide,1025).map(([x,z])=>base.point(x,z)).join(' '));
        svg.append(path);
      }
      return;
    }
    if (target.hasAttribute('data-plan') || target.hasAttribute('data-free')) {
      free=target.hasAttribute('data-free');
      if (free && map) nav ??= createManduckNavigation(map);
      if (free && ends.every(Boolean) && !result) return calculate();
      if (!free && pending) { clearTimeout(pending); pending=0; }
      selected=-1;
      return draw();
    }
    if (target.dataset.pick!==undefined) {
      active=+target.dataset.pick;
      return draw('[data-walk-map]');
    }
    if (target.hasAttribute('data-reverse')) {
      ends.reverse();
      return calculate();
    }
    if (target.hasAttribute('data-reset')) {
      ends.fill(undefined);
      active=0;
      return calculate();
    }
    if (target.hasAttribute('data-eyes')) { showEyes=!showEyes; draw('[data-eyes]'); }
    if (target.hasAttribute('data-all')) { selected=-1; draw('[data-all]'); }
    if (target.dataset.routeIndex!==undefined) {
      const index=+target.dataset.routeIndex;
      selected=selected===index?-1:index;
      draw(`[data-route-index="${index}"]`);
    }
  });
  dialog.addEventListener('keydown', e=>{
    e.stopPropagation();
    if (!(e.target instanceof Element) || !e.target.hasAttribute('data-walk-map')) return;
    if (e.key==='Enter') {
      active=1-active;
      draw('[data-walk-map]');
    }
    const delta: Record<string,number[]>={ArrowLeft:[-.4,0],ArrowRight:[.4,0],ArrowUp:[0,-.4],ArrowDown:[0,.4]};
    if (delta[e.key]) {
      e.preventDefault();
      const [dx,dz]=delta[e.key], [x,,z]=ends[active]?.point ?? [0,0,0];
      choose(x+dx,z+dz,false);
    }
  });
  dialog.addEventListener('close',()=>{clearTimeout(pending);dialog.remove()},{once:true});
  if (free && map) nav=createManduckNavigation(map);
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
