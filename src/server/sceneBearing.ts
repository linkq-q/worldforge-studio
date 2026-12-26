import type { Aabb } from '../shared/modelBounds';
import type { Vec3 } from '../shared/protocol';

// Project the real foot about its own origin onto the host's local axes.
// Preserve the requested seat if it fits. Only adjust within the same face.
export function fitFoot(face:Aabb, at:Vec3, foot:Aabb, yaw:number) {
  const cos=Math.cos(yaw),sin=Math.sin(yaw);
  const w=foot.max[0]-foot.min[0],d=foot.max[2]-foot.min[2];
  const width=Math.abs(cos)*w+Math.abs(sin)*d;
  const depth=Math.abs(sin)*w+Math.abs(cos)*d;
  const factor=Math.min(1,(face.max[0]-face.min[0]-.04)/width,(face.max[2]-face.min[2]-.04)/depth);
  if(!Number.isFinite(factor) || factor<.8)return;
  const mid=(i:number)=>(foot.min[i]+foot.max[i])/2;
  const clamp=(i:number,size:number,offset:number)=>{
    const margin=size*factor/2+.02;
    const center=Math.max(face.min[i]+margin,Math.min(face.max[i]-margin,at[i]));
    return center-offset*factor;
  };
  return {x:clamp(0,width,cos*mid(0)+sin*mid(2)),z:clamp(2,depth,cos*mid(2)-sin*mid(0)),factor};
}

// Conservative straight approach at the recommended scale. A canopy with
// a solid back may admit customers without providing a path through it.
type Space={localBounds:Aabb|null;parts:Aabb[]};
type Point=[number,number];
type Openings<T>={front?:T;back?:T;through:boolean};
function openings(space:Space,size:readonly number[]):Openings<number>{
  const {localBounds:b,parts}=space;
  if(!b || !parts.length || size[2]<2 || size[1]<1.6)return {through:false};
  const scale=size.map((v,i)=>v/(b.max[i]-b.min[i]));
  const obstacles=parts.filter(p=>p.min[1]*scale[1]<1.55 && p.max[1]*scale[1]>.38);
  const center=(b.min[2]+b.max[2])/2;
  const opening=(side:number)=>{
    const ranges=obstacles.filter(p=>!side || (side>0?p.max[2]>=center:p.min[2]<=center))
      .map(p=>[p.min[0],p.max[0]]).sort((a,b)=>a[0]-b[0]);
    let at=b.min[0],width=0,x=0;
    for(const [l,r] of [...ranges,[b.max[0],b.max[0]]]){
      if(l-at>width){width=l-at;x=(l+at)*.5;}
      at=Math.max(at,r);
    }
    return width*scale[0]>=1.65?x*scale[0]:undefined;
  };
  const both=opening(0);
  return both!==undefined?{through:true,front:both,back:both}:{through:false,front:opening(1),back:opening(-1)};
}

export function approachHint(space:Space,size:readonly number[]){
  const {front,back,through}=openings(space,size);
  const fmt=(x:number)=>' x='+Number(x.toFixed(1))+'米';
  if(through)return '穿通Z'+fmt(front!);
  return [front!==undefined && '入口+Z'+fmt(front),back!==undefined && '入口-Z'+fmt(back)].filter(Boolean).join(' ');
}

// Give route planning the same measured door as the catalogue, transformed
// by this specific instance. Keep the waiting point outside the threshold.
export function buildingApproach(space:Space,size:readonly number[],center:Point,yaw:number):Openings<Point>{
  const {front,back,through}=openings(space,size);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const world=(x:number,side:number):Point=>{
    const z=side*(size[2]/2+1);
    return [center[0]+c*x+s*z,center[1]-s*x+c*z];
  };
  return {through,...(front!==undefined?{front:world(front,1)}:{}),...(back!==undefined?{back:world(back,-1)}:{})};
}

// Sweep a narrow walking lane against the oriented footprint, including
// both end caps. The two road shoulders remain available for activity.
export function blocksLane(lines:Iterable<Point[]>,center:Point,yaw:number,width:number,depth:number,radius:number){
  const s=Math.sin(yaw),c=Math.cos(yaw),w=width/2+radius,d=depth/2+radius;
  const local=([x,z]:Point):Point=>[(x-center[0])*c-(z-center[1])*s,(x-center[0])*s+(z-center[1])*c];
  for(const path of lines){
    if(path.length<2)continue;
    let [a,b]=local(path[0]);
    for(let i=1;i<path.length;i++){
      const [u,v]=local(path[i]);
      if(Math.min(a,u)<w && Math.max(a,u)>-w && Math.min(b,v)<d && Math.max(b,v)>-d &&
          Math.abs(u*b-v*a)<Math.abs(v-b)*w+Math.abs(u-a)*d)return true;
      a=u;b=v;
    }
  }
  return false;
}

// Sample the core, not the whole costume. This leaves clearance under a
// beam and between piers even when the facade's outer box covers the lane.
export function structuralObstacle(parts:Aabb[],base:Vec3,yaw:number,scale:number[],extent:number[]){
  const [x,y,z]=base,c=Math.cos(yaw),s=Math.sin(yaw);
  return (at:Vec3,w:number,h:number,d:number)=>{
    const dx=at[0]-x,dz=at[2]-z,dy=at[1]-y;
    if(dy+h<=.05 || dy+.16>=extent[1])return false;
    const r=Math.min(.32,w*.23,d*.23),u=dx*c-dz*s,v=dx*s+dz*c;
    if(Math.abs(u)>extent[0]/2+r || Math.abs(v)>extent[2]/2+r)return false;
    return parts.some(b=>b.min[1]*scale[1]<dy+h-.04 && b.max[1]*scale[1]>dy+.16 &&
      b.min[0]*scale[0]<u+r && b.max[0]*scale[0]>u-r &&
      b.min[2]*scale[2]<v+r && b.max[2]*scale[2]>v-r);
  };
}

// Several separate planks can form a single deck. Measure the highest
// level with broad coverage, ignoring isolated posts and inset beams.
export function walkPlane(space:Space & {supportSurfaces:Aabb[]}){
  const b=space.localBounds;
  if(!b)return;
  const levels=new Map<number,number>();
  for(const box of space.supportSurfaces){
    const y=Math.round(box.max[1]*1000)/1000;
    let mask=levels.get(y)??0;
    for(let i=0;i<5;i++)for(let j=0;j<5;j++){
      const x=b.min[0]+(i+.5)*(b.max[0]-b.min[0])/5;
      const z=b.min[2]+(j+.5)*(b.max[2]-b.min[2])/5;
      if(x>=box.min[0] && x<=box.max[0] && z>=box.min[2] && z<=box.max[2])mask|=1<<(i*5+j);
    }
    levels.set(y,mask);
  }
  let top:number|undefined;
  for(const [y,mask] of levels){
    let occupied=0;
    for(let bits=mask;bits;bits&=bits-1)occupied++;
    if(occupied>=12 && (top===undefined || y>top))top=y;
  }
  return top;
}

// The silhouette includes roof tiles. Measure opposite, roughly symmetric
// piers across the middle of the elevation, excluding the cap and plinth.
export function bodyFraction({localBounds:b,parts}:Space){
  if(!b)return 1;
  const widths=[.26,.4,.54].map(t=>{
    let l=0,r=0;
    for(const box of parts){
      if(box.min[2]>0 || box.max[2]<0 || box.min[1]>t*b.max[1] || box.max[1]<t*b.max[1])continue;
      l=Math.min(l,box.min[0]);r=Math.max(r,box.max[0]);
    }
    return Math.abs(l+r)<.04*b.max[0]?(r-l)/(b.max[0]-b.min[0]):1;
  });
  const ratio=widths.sort((a,b)=>a-b)[1];
  return ratio>.74 && ratio<.995?ratio:1;
}

type Joint={x:number;z:number;y:number;yaw:number;inset:number};
export function joinSpan(ends:Joint[],position:Vec3,yaw:number,width:number,base:number,ratio:number){
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const reach=(side:number)=>{
    const x=position[0]+side*width*c/2,z=position[2]-side*width*s/2;
    const end=ends.find(e=>Math.abs(e.y-base)<.3 && Math.hypot(e.x-x,e.z-z)<.13 &&
      Math.abs(Math.sin(e.yaw-yaw))<.02 && e.inset<=.2*width);
    return end?Math.max(0,end.inset+side*((end.x-x)*c-(end.z-z)*s)):0;
  };
  const left=reach(-1),right=reach(1);
  position[0]+=(right-left)*c/2;
  position[2]-=(right-left)*s/2;
  return (width+left+right)/ratio;
}
