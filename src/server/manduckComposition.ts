import type { ManduckPlan, ManduckZone } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import type { FloorBox, FurnishInput } from './manduckFurnish';

const tenth=(n:number)=>Math.round(n*10)/10;

// Introduce the scale of a whole activity before asking for rectangles.
// The inner third is a measuring window, never a mandatory central object.
export function programmeScale([w,,d]:Vec3, theme:string) {
  const games=[
    /羽毛球|badminton/i.test(theme) && '羽毛球6.1×13.4',
    /排球|volleyball/i.test(theme) && '排球9×18'
  ].filter(Boolean);
  const sport=games.length ? games.join('、')+'米净场。按实需片数加缓冲，场地贴色不计件，球网只算窄实体；多片共用轮换、器材或裁判区，场内各有活动者。' : '';
  return [
    '先按人数和一整套活动的占地切空间，再连动线。'+sport,
    '全图'+Math.round(w*d)+'㎡，中央三分之一区域宽深'+tenth(w/3)+'×'+tenth(d/3)+'米。先让两种相互关联的活动在这里相接，各有能近身绕行的实体，向外展开成不同进深。可偏心或错落，按场景决定主次。各区名指出真实主件。外围以辅助、回转为主。',
    '估算排数×整套宽深（含操作面），避免以空地代替使用面积。低覆盖活动按需要收紧，宽出一排的位置交给相邻活动。把内部活动和绿荫一起分区，林带只占局部。通路贴活动侧面。明确指定的空场、水域、净场及用户布局优先。'
  ].join('');
}

function coreArea(z:ManduckZone,[w,,d]:Vec3) {
  const span=(c:number,l:number,total:number)=>Math.max(0,Math.min(total/6,c+l/2)-Math.max(-total/6,c-l/2));
  return span(z.x,z.width,w)*span(z.z,z.depth,d);
}

// A request for shade can span activities without drawing a box around each
// corner. Only split an explicit budget among the named districts. The local
// solver can decline unsuitable sites; don't dump leftovers on the perimeter.
export function shareGrove(g:FurnishInput,plan:ManduckPlan,size:Vec3,slots:number):FurnishInput[] {
  if (g?.pattern!=='grove' || !Array.isArray(g.share) || !g.share.length || g.along || g.face || g.around ||
      slots<2 || !Number.isInteger(g.count) || !g.count || g.count<2 || g.count>64) return [g];
  const choices=[...new Set([g.zone,...g.share.slice(0,6)])].flatMap(id=>{
    const z=plan.zones.find(a=>a.id===id);
    if(!z || plan.clear?.includes(id) || z.cover<.1) return [];
    // A band along two walls has less useful planting area than the same
    // rectangle inside. Charge for the setback and the crown, not just trunks.
    const inner=(x:number,w:number,span:number)=>{
      const reach=span/2-Math.min(5,span*.085);
      return Math.max(0,Math.min(x+w/2,reach)-Math.max(x-w/2,-reach));
    };
    const area=inner(z.x,z.width,size[0])*inner(z.z,z.depth,size[2]);
    return [{id,weight:area+2*coreArea(z,size),n:0}];
  });
  if(choices.length<2 || choices[0].id!==g.zone || choices.length>slots || !choices.some(c=>c.weight>0)) return [g];
  for(let i=0;i<g.count;i++) {
    const best=choices.reduce((a,b)=>a.weight/(a.n+.5)>=b.weight/(b.n+.5) ? a:b);
    best.n++;
  }
  return choices.filter(c=>c.n).map(c=>({...g,zone:c.id,count:c.n,share:undefined}));
}

// Keep the first facility and directed rows in their original order.
// A shared planted pocket needs ground before loose ancillary furniture.
// Give the first working set on either side of the exchange space before
// optional rows compete for it. Never move a dependent set ahead of its host.
export function prioritiseActivities(requested:FurnishInput[],plan:ManduckPlan) {
  if(!plan.lead) return requested;
  const exchange=plan.links?.find(l=>l.edge==='open' && (l.a===plan.lead || l.b===plan.lead));
  const order=[plan.lead,exchange?.a===plan.lead ? exchange.b : exchange?.a];
  const first=order.flatMap(id=>{
    if(!id || plan.clear?.includes(id)) return [];
    const index=requested.findIndex(g=>g.zone===id && g.pattern!=='grove');
    const group=requested[index];
    return group && !requested.slice(0,index+1).some(g=>g.around) ? [index] : [];
  });
  return first.length ? [...first.map(i=>requested[i]), ...requested.filter((_,i)=>!first.includes(i))] : requested;
}

export function activityOrder(input:FurnishInput[],plan:ManduckPlan,size:Vec3,limit:number) {
  const requested=prioritiseActivities(input,plan);
  const batch:FurnishInput[]=[];
  for(const [i,g] of requested.entries()){
    const parts=shareGrove(g,plan,size,limit-batch.length-(requested.length-i-1));
    for(const part of parts){
      const z=parts.length>1 && plan.zones.find(v=>v.id===part.zone);
      if(!z || coreArea(z,size)<16) { batch.push(part); continue; }
      const primary=batch.findIndex(a=>a?.zone===z.id && a.pattern!=='grove');
      const before=primary<0 ? -1 : batch.findIndex((a,j)=>j>primary && a?.zone===z.id &&
        !a.series && !a.signature && !a.face && !a.along && !a.around &&
        (a.pattern==='island' || a.pattern==='yard'));
      if(before<0) batch.push(part);
      else batch.splice(before,0,part);
    }
  }
  return batch;
}

// Only a shared length can host facing activities. A point contact, a floor
// change or a protected void cannot be offered as an entrance.
function frontage(a:ManduckZone,b:ManduckZone) {
  if(Math.abs(a.y-b.y)>.25) return 0;
  const overlap=(x:number,w:number,y:number,d:number)=>Math.min(x+w/2,y+d/2)-Math.max(x-w/2,y-d/2);
  const dx=overlap(a.x,a.width,b.x,b.width),dz=overlap(a.z,a.depth,b.z,b.depth);
  return Math.abs(Math.min(dx,dz))<=.3 ? Math.max(dx,dz) : 0;
}

// Measure proposal pressure, not free space: the terrain and props don't exist yet.
export function compositionBrief(plan:ManduckPlan,size:Vec3) {
  const core=size[0]*size[2]/9;
  if (!(core>0) || plan.zones.length<2) return '';
  const active=plan.zones.filter(z=>z.cover>0 && !plan.clear?.includes(z.id));
  const centre=active.map(z=>({z,share:coreArea(z,size)/core})).filter(({share})=>share>.04)
    .sort((a,b)=>b.share-a.share);
  if (!centre.length) return '';
  const notes=['腹地相交 '+centre.map(({z,share})=>z.id+' '+Math.round(share*100)+'%').join('、')+'。'];
  const sides=active.flatMap((a,i)=>active.slice(i+1).flatMap(b=>{
    const metres=frontage(a,b);
    if(metres<6 || !centre.some(({z})=>a===z || b===z)) return [];
    return [{metres,span:a.id+'↔'+b.id+' '+tenth(metres)+'米'}];
  })).sort((a,b)=>b.metres-a.metres).slice(0,3);
  if(sides.length) notes.push('内侧同层共边 '+sides.map(s=>s.span).join('、')+
    '。选用途相通的一段共享过道，两边先留整排设施的进深。跨区支路从排尾穿过，实际门墙、球场和指定留白优先。');
  const {z,share}=centre[0];
  if (share>.5 && z.cover<.12) {
    notes.push(z.id+' 占腹地过半而实体预算仅'+Math.round(z.cover*100)+'%。先定必要净场，沿较宽一侧布置场内参与者以外的配套活动组，布置在界外靠近内场，不能全贴外围。');
  } else if (share>.75) {
    notes.push(z.id+' 独占大部分腹地，安排两种相互关联的组，使用面相接，组间开口。');
  } else {
    notes.push('上列区各自从靠近交接处的一套主体向外排，成套活动先于边墙陈列。');
  }
  // A programme estimate helps expose the common "large area, two tiny props"
  // mismatch. It never authorizes more objects than the script requests.
  const capacity=active.map(a=>{
    const area=a.width*a.depth;
    const floor=Math.max(0,area*a.cover-25*a.target[2]);
    const count=Math.min(Math.round(floor/6),a.target[1],Math.floor(area/32));
    return count>=3 ? a.id+'≈'+count : '';
  }).filter(Boolean);
  if(capacity.length) notes.push('每套投影6㎡含过道占32㎡时可参考的中型组数 '+capacity.join(' ')+'，按实际套件折算。每组只计主体一次，分给各自服务面。');
  return notes.join('');
}

// Find alternative places for a complete activity within its own district.
// Only propose centres. All final kit, route, sight and access checks still run.
export function floorPockets(zone:ManduckZone, size:Vec3, w:number,d:number, occupied:FloorBox[],
  allows:(x:number,z:number)=>boolean) {
  const spanX=zone.width-w, spanZ=zone.depth-d;
  if (Math.min(spanX,spanZ)<0) return [];
  const n=Math.min(14,Math.max(1,Math.ceil(spanX/2))),m=Math.min(14,Math.max(1,Math.ceil(spanZ/2)));
  const candidates:{x:number;z:number;score:number}[]=[];
  const blockers=occupied.filter(b=>!b.access && (b.ceiling===undefined || b.ceiling<=zone.y+.1));
  for(let i=0;i<n;i++) for(let j=0;j<m;j++) {
    const x=zone.x+((i+.5)/n-.5)*spanX,z=zone.z+((j+.5)/m-.5)*spanZ;
    const perimeter=Math.min(size[0]/2-Math.abs(x)-w/2,size[2]/2-Math.abs(z)-d/2);
    if(perimeter<1.55) continue;
    let space=7;
    for(const b of blockers){
      const gap=Math.hypot(Math.max(0,Math.abs(b.x-x)-b.dx-w/2),Math.max(0,Math.abs(b.z-z)-b.dz-d/2));
      space=Math.min(space,gap);
      if(space<1.35) break;
    }
    if(space<1.35 || !allows(x,z)) continue;
    const inner=Math.max(0,1-Math.max(Math.abs(x)/size[0],Math.abs(z)/size[2])*4);
    candidates.push({x,z,score:Math.min(5,space)+Math.min(6,perimeter)*.4+inner*5});
  }
  const best:typeof candidates=[];
  for(const p of candidates.sort((a,b)=>b.score-a.score)) {
    if(best.every(b=>Math.abs(p.x-b.x)>w+.8 || Math.abs(p.z-b.z)>d+.8)) best.push(p);
    if(best.length===5) break;
  }
  return best;
}
