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
    const key = line.from + '/' + line.to;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(line);
  }
  return [...groups.values()].sort((a,b) => b.length-a.length);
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
function overview(s: Survey, map?: EditableMap) {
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
  return { x, point, rect, bottom: ground+water+`<g opacity=".56">${footprints}</g>` };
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
  return `<header><div><small>${text(stage)}　·　${map?.room?'室内':map?'室外':'俯视'}　·　${text(s.size.join(' × '))} 米</small><h2>动线对照</h2></div>
    <button type="button" class="small secondary" data-close>关闭</button></header>
    <div class="mr-columns">
      <div class="mr-plot">
        ${routeMap(s,base ?? overview(s,map),lines,selected,showEyes)}
        <div class="mr-legend"><span>━ 通行候选</span><span>┄ 规划线</span><span>◉ 观察位</span><span>● 可见采样</span><span>! 断点或疑点</span></div>
        <small>${map?'灰色为各层碰撞投影，可能上下重叠。':'仅显示分区与路线。'}A、B 标出${selected<0?'第一条':'所选'}路线的规划起终点。</small>
        ${stage==='灰盒规划'?'<p class="mr-note">灰盒按占位尺寸估算新模型，生成后请再检查动线与视线。</p>':''}
      </div>
      <div class="mr-panel">
        <label>从哪里到哪里<select data-route-group>${groups.map(([l,...rest],i)=>
          `<option value="${i}" ${group===i?'selected':''}>${name(l.from)} → ${name(l.to)}（${rest.length+1} 条）</option>`).join('')}</select></label>
        <div class="mr-tools"><button type="button" class="small secondary" data-all aria-pressed="${selected<0}">对照全部</button>
          <button type="button" class="small secondary" data-eyes aria-pressed="${showEyes && s.watch.valid}" ${s.watch.valid?'':'disabled'}>可见采样</button></div>
        <small>选择一条路线单看，再点一次恢复对照。</small>
        ${lines.map((line,i)=>routeDetail(s,line,i,selected)).join('')}
        ${notes.map(n=>`<p class="mr-note">${n}</p>`).join('')}
        <p class="mr-eye">观察位脚底　${position(s.watch.at)}<br>${s.watch.valid?'站姿初筛通过，未验证能否到达。可见比例按此处眼高估算，不限朝向。':'观察位无效，未比较暴露。'+text(s.watch.reason??'')}</p>
        <small>几何估算，尚未实走。候选不保证一路畅通，疑点也可能绕过。坐标顺序为 X、高度、Z，单位米。</small>
      </div>
    </div>`;
}

export function openManduckRoutes(report: ManduckPlanReport, map?: EditableMap, stage='实际落位') {
  if (!report.circulation || !report.routes.length) return;
  const dialog = document.createElement('dialog');
  const base = overview(report.circulation,map);
  dialog.className='manduck-routes';
  dialog.setAttribute('aria-label','动线对照');
  let group=0, selected=-1, showEyes=true;
  function draw(focus?:string) {
    const scroll=dialog.querySelector('.mr-panel')?.scrollTop ?? 0;
    dialog.innerHTML=renderManduckRoutes(report,map,group,selected,showEyes,stage,base);
    if (focus) {
      dialog.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
      dialog.querySelector('.mr-panel')!.scrollTop=scroll;
    }
  }
  dialog.addEventListener('change',event=>{
    if (!(event.target instanceof HTMLSelectElement)) return;
    group=+event.target.value;
    selected=-1;
    draw('[data-route-group]');
  });
  dialog.addEventListener('click',event=>{
    const target=event.target instanceof Element?event.target.closest('button'):null;
    if (!target) return;
    if (target.hasAttribute('data-close')) return dialog.close();
    if (target.hasAttribute('data-eyes')) { showEyes=!showEyes; draw('[data-eyes]'); }
    if (target.hasAttribute('data-all')) { selected=-1; draw('[data-all]'); }
    if (target.dataset.routeIndex!==undefined) {
      const index=+target.dataset.routeIndex;
      selected=selected===index?-1:index;
      draw(`[data-route-index="${index}"]`);
    }
  });
  dialog.addEventListener('keydown', e=>e.stopPropagation());
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
