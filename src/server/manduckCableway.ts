import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import type { FloorBox } from './manduckFurnish';
import type { Vec3 } from '../shared/protocol';

/** References are the results of placing the stations. line and cabin are asset ids. */
export interface CablewayInput {
  from: string; to: string; line: string; cabin: string; count?: number;
}
type Station = {
  name?:string;
  referenceId:string;
  assetId:string|null;
  position:Vec3;
  scale:Vec3;
  size:Vec3;
  fitToDimensions?:boolean;
  rotationY:number;
  heightMode:'fixed'|'terrain';
  terrainOffset?:number;
  attachment?:unknown;
  foundation?:{width:number;depth:number;thickness:number};
};
type Span = {
  center:Vec3;
  length:number;
  rotation:Vec3;
  cabins:Vec3[];
  clearance:FloorBox[];
  yaw:number;
};

// The viewer applies XYZ and the shared bounds use ZYX. The free roll about
// the cable's long axis lets both transform orders agree on the endpoints.
function alignX(x:number,y:number,z:number):Vec3 {
  const yaw=-Math.asin(Math.min(1,Math.max(-1,z)));
  const roll=Math.atan2(y,x);
  const twist=Math.atan2(z,y)-Math.atan2(-Math.sin(yaw)*Math.cos(roll),Math.sin(roll));
  return [Math.atan2(Math.sin(twist),Math.cos(twist)),yaw,roll];
}

/** Fit one static cable to two real roofs after all other placements are known. */
export function cableSpan(map:EditableMap, items:readonly Station[], input:CablewayInput,
  dims:(id:string)=>Vec3|undefined, placeholder:(id:string)=>boolean):Span|string {
  const [w,h,d]=map.box.size;
  function box(p:Station) {
    const [x,y,z]=p.position;
    const base=p.heightMode==='terrain'||p.terrainOffset!==undefined ? sampleTerrainHeight(map,x,z)+(p.terrainOffset??0) : y;
    const m=p.assetId && !(p.fitToDimensions && placeholder(p.assetId)) ? dims(p.assetId) : undefined;
    const extent=(i:number)=>Math.abs((m?.[i]??1)*p.size[i]*p.scale[i]);
    const c=Math.abs(Math.cos(p.rotationY)),s=Math.abs(Math.sin(p.rotationY));
    const width=p.foundation?.width??extent(0), depth=p.foundation?.depth??extent(2);
    return {id:p.referenceId,name:p.name,x,z,base,dx:(c*width+s*depth)/2,dz:(s*width+c*depth)/2,
      top:base+(p.foundation?0:extent(1))};
  }
  const solids=items.filter(p=>!p.attachment).map(box);
  const a=solids.find(p=>p.id===input.from),b=solids.find(p=>p.id===input.to);
  if (!a || !b || a.id===b.id) return '两端应引用已放置的车站';
  const car=dims(input.cabin), line=dims(input.line);
  if (!car || !line || ![...car,...line].every(v=>v>0 && Number.isFinite(v))) return '缺少车厢或横向钢缆模型';
  const dx=b.x-a.x,dz=b.z-a.z,dy=b.top-a.top;
  const run=Math.hypot(dx,dz),length=Math.hypot(run,dy);
  if (Math.abs(a.base-b.base)<1 || (a.base-b.base)*dy>=0 || run<6 || Math.abs(dy)>run)
    return '车站与缆线应沿坡连接不同标高，水平距离至少六米';
  if (Math.max(a.top,b.top)>h || Math.abs(a.x)>w/2 || Math.abs(b.x)>w/2 || Math.abs(a.z)>d/2 || Math.abs(b.z)>d/2)
    return '端点超出场地';
  const at=(t:number):Vec3=>[a.x+dx*t,a.top-.12+dy*t,a.z+dz*t];
  const yaw=Math.atan2(dx,dz);
  const cabins:Vec3[]=[];
  const stop=(item:typeof a)=>item===a||item===b;
  const n=Math.ceil(run/.35);
  for(let i=0;i<=n;i++) {
    const [x,y,z]=at(i/n);
    const clearance=y-sampleTerrainHeight(map,x,z);
    if(clearance<2) return '缆线在 X '+x.toFixed(1)+'、Z '+z.toFixed(1)+' 处离地仅 '+clearance.toFixed(1)+' 米，低于 2 米';
    const hit=solids.find(s=>!stop(s)&&Math.abs(x-s.x)<s.dx+.1 && Math.abs(z-s.z)<s.dz+.1 &&
      y>s.base-.1 && y<s.top+.1);
    if(hit) return '缆线在 X '+x.toFixed(1)+'、Z '+z.toFixed(1)+' 处与「'+(hit.name||hit.id)+'」相交';
  }
  const count=Math.max(1,Math.min(3,Math.trunc(input.count??2)||1));
  const cx=(Math.abs(dz)*car[0]+Math.abs(dx)*car[2])/(2*run);
  const cz=(Math.abs(dx)*car[0]+Math.abs(dz)*car[2])/(2*run);
  for(let i=1;i<=count;i++) for(const f of [0,-.18,.18,-.38,.38]) {
    const [x,y,z]=at((i+f)/(count+1));
    const foot=y-car[1];
    if(Math.abs(x)+cx>w/2 || Math.abs(z)+cz>d/2 ||
      cabins.some(p=>Math.hypot(p[0]-x,p[2]-z)<Math.max(car[0],car[2])+1) ||
      solids.some(s=>Math.abs(s.x-x)<s.dx+cx+.2 && Math.abs(s.z-z)<s.dz+cz+.2 && foot<s.top+2 && y>s.base-.1)) continue;
    if ([-cx,0,cx].some(u=>[-cz,0,cz].some(v=>foot-sampleTerrainHeight(map,x+u,z+v)<2))) continue;
    cabins.push([x,foot,z]);
    break;
  }
  if(!cabins.length) return '坡上没有容纳车厢及下方净空的区段';
  // Reserve height, not a blank strip of land. Each short segment uses
  // its lower end, and cabins need the same buffer as the final check.
  const clearance:FloorBox[]=cabins.map(([x,y,z])=>({x,z,dx:cx+.03,dz:cz+.03,ceiling:y-1.85}));
  const segments=Math.ceil(run/1.25);
  for(let i=0;i<segments;i++){
    const [x,y,z]=at((i+.5)/segments);
    clearance.push({x,z,dx:Math.abs(dx)/(segments*2)+.1,dz:Math.abs(dz)/(segments*2)+.1,
      ceiling:y-Math.abs(dy)/(segments*2)-.1});
  }
  return {length,center:at(.5),rotation:alignX(dx/length,dy/length,dz/length),cabins,yaw,clearance};
}
