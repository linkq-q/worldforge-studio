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
export function approachHint(space:{localBounds:Aabb|null;parts:Aabb[]},size:readonly number[]){
  const {localBounds:b,parts}=space;
  if(!b || !parts.length || size[2]<2 || size[1]<1.6)return '';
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
    return width*scale[0]>=1.65?' x='+Number((x*scale[0]).toFixed(1))+'米':'';
  };
  const both=opening(0);
  if(both)return '穿通Z'+both;
  const front=opening(1),back=opening(-1);
  return [front && '入口+Z'+front,back && '入口-Z'+back].filter(Boolean).join(' ');
}
