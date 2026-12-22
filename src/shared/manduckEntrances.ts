import { getObjectWorldTransforms, type EditableMap, type MapAsset } from './map';
import { inspectModelSpace } from './modelBounds';
import { MANDUCK_STANDING } from './manduckGameplay';
import type { Vec3 } from './protocol';

const { radius, height } = MANDUCK_STANDING;
const reach = 2;
export interface ApproachLane {
  x:number; z:number; dx:number; dz:number;
  nx:number; nz:number; y:number; half:number; sill:number;
}

// Use the actual wall strips, not the simplified collider (which may seal
// doors) or the asset name. Only reserve a gap with two jambs and a lintel.
export function approachLanes(asset: MapAsset, [ox,y,oz]:Vec3, yaw:number, scale:readonly number[],
  space = inspectModelSpace(asset.modelJson)):ApproachLane[] {
  const {localBounds:b,parts}=space;
  if (!b || scale.some(v=>!(v>0))) return [];
  const [w,h,d]=b.max.map((v,i)=>(v-b.min[i])*scale[i]);
  if (h<height || Math.min(w,d)<2 || w*d<12) return [];
  const out:ApproachLane[]=[];
  const c=Math.cos(yaw),s=Math.sin(yaw);
  for (const normal of [0,2] as const) for (const side of [-1,1]) {
    const along=2-normal;
    const extent=(side>0 ? b.max[normal] : -b.min[normal])*scale[normal];
    const band=parts.filter(p=>
      (side>0 ? p.max[normal] : -p.min[normal])*scale[normal]>extent-.62
    ).map(p=>({l:p.min[along]*scale[along],r:p.max[along]*scale[along],
      low:p.min[1]*scale[1],high:p.max[1]*scale[1]}));
    const walls=band.filter(a=>a.high>.76 && a.low<height).sort((a,b)=>a.l-b.l);
    // Two corner posts and a roof form an open canopy, not a row of doors.
    if (!walls.some(a=>a.r-a.l>=radius)) continue;
    let left=-Infinity;
    for (const wall of walls) {
      const right=wall.l,span=right-left;
      if (span>=radius*2+.04 && span<=4.5) {
        const across=band.filter(a=>a.l<right-.015 && a.r>left+.015);
        const sill=Math.max(0,...across.filter(a=>a.high<=.76).map(a=>a.high));
        const head=Math.min(Infinity,...across.filter(a=>a.low>=height).map(a=>a.low));
        if (Number.isFinite(head) && head-sill>=height) {
          const nx=side*(normal===0 ? c : s), nz=side*(normal===0 ? -s : c);
          const u=(left+right)/2, half=span/2+.08;
          out.push({y,sill,nx,nz,half,
            x:ox+nx*(extent+reach/2)+(normal===0?s:c)*u,
            z:oz+nz*(extent+reach/2)+(normal===0?c:-s)*u,
            dx:Math.abs(nx)*reach/2+Math.abs(nz)*half,
            dz:Math.abs(nz)*reach/2+Math.abs(nx)*half});
        }
      }
      left=Math.max(left,wall.r);
    }
  }
  return out;
}

export function mapApproaches(map:EditableMap, worlds=getObjectWorldTransforms(map)) {
  const assets=new Map(map.assets?.map(a=>[a.id,a]));
  const cache=new Map<MapAsset, ReturnType<typeof inspectModelSpace>>();
  return map.objects.flatMap(o=>{
    const a=o.assetId && assets.get(o.assetId), t=worlds.get(o.id);
    if (!a || !t || !o.visible || o.foundation || o.dressing || t.rotation[0] || t.rotation[2]) return [];
    let g=cache.get(a);
    if (!g) cache.set(a,g=inspectModelSpace(a.modelJson));
    return approachLanes(a,t.position,t.rotation[1],t.scale,g).map(l=>({...l,id:o.id}));
  });
}
