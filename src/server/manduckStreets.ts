import type { EditableMap } from '../shared/map';
import type { ManduckZone } from '../shared/manduckPlan';
import type { FloorBox, FurnishInput } from './manduckFurnish';
import { squaredDistanceToSegment } from '../shared/mapGuide';
import { streetAxes } from './manduckActivity';

type Point=[number,number];
type Street={points:Point[];width:number};

/** Find walkable cross streets for separate trading fronts before any rows
 * are committed. Existing circulation guides are not automatically painted. */
export function serviceStreets(map:EditableMap,zones:ManduckZone[],groups:FurnishInput[],occupied:FloorBox[]):Street[] {
  const streets:Street[]=[];
  if (map.room || map.waterBodies.length || zones.length<3 ||
      map.terrain.heights.some(h=>Math.abs(h-map.terrain.heights[0])>.02)) return streets;
  const demands=new Set(groups.filter(g=>g?.pattern==='street'||g?.pattern==='stall').map(g=>g.zone));
  if(demands.size<2) return streets;
  const paths=map.visualSemantics.zones.flatMap(z=>z.region?.kind==='path' && z.intensity>.45 &&
    z.region.width>=1.8 && (z.tags.includes('soil') || z.tags.includes('paving')) ? [z.region] : []);
  if (map.visualSemantics.zones.some(s=>s.marking || s.region?.kind==='path' && s.region.width<.6)) return streets;
  // A developed network already gives the designer control over the
  // junctions. Short disconnected spurs don't count as through streets.

  const reach=([x,z]:Point,[u,v]:Point)=>Math.hypot(x-u,z-v);
  const length=(p:Street)=>p.points.slice(1).reduce((n,q,i)=>n+reach(q,p.points[i]),0);
  if(paths.filter(p=>length(p)>=Math.min(map.box.size[0],map.box.size[2])*.46).length>=3) return streets;
  const axes=paths.flatMap(p=>streetAxes(p.points,p.width));
  // A winding bypass is usually longer. Prefer a broad, direct frontage
  // with real through reach over the distance travelled around a loop.
  const spine=(p:Street)=>Math.max(1,reach(p.points[0],p.points[p.points.length-1]))**2*
    Math.min(4,p.width)/Math.max(1,length(p));
  const main=paths.filter(p=>length(p)>=20).sort((a,b)=>spine(b)-spine(a))[0];
  if(!main || length(main)<20) return streets;
  // If the surfaced route and a detour already share their ends, a distinct
  // return walk can serve an entire flank without cutting three new aisles.
  const primary=map.guides.find(g=>map.visualSemantics.zones.some(z=>z.region===main && z.id==='code:route:'+g.id.toLowerCase()));
  if (primary && paths.length===1 && !groups.some(g=>g?.pattern==='street')) {
    for(const g of map.guides) {
      if (g===primary || g.points.length<3 || g.closed || !g.tags.includes('circulation')) continue;
      const pts=g.points;
      if (reach(pts[0],primary.points[0])>.25 || reach(pts[pts.length-1],primary.points[primary.points.length-1])>.25) continue;
      const far=pts.slice(1,-1).filter(p=>Math.min(...axes.map(e=>squaredDistanceToSegment(p,e.a,e.b)))>100);
      if(!far.length || !zones.some(z=>far.some(p=>Math.abs(z.x-p[0])<z.width/2 && Math.abs(z.z-p[1])<z.depth/2)))continue;
      if(occupied.some(box=>box.ceiling===undefined && !box.access && pts.slice(1).some((p,i)=>
        squaredDistanceToSegment([box.x,box.z],pts[i],p)<(Math.min(box.dx,box.dz)+.92)**2))) continue;
      streets.push({points:pts,width:Math.min(2.85,Math.max(2.15,g.width))});
      if(streets.length===2)break;
    }
    if(streets.length) return streets;
  }
  const a=main.points[0],b=main.points[main.points.length-1];
  // Work in (station along main road, transverse distance) coordinates.
  const k=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1;
  const point=(t:number,v:number):Point=>k===0?[t,v]:[v,t];
  const crossing=(t:number)=>{
    for (let i=1;i<main.points.length;i++){
      const p=main.points[i-1],q=main.points[i],d=q[k]-p[k];
      if (Math.abs(d)<.1) continue;
      const f=(t-p[k])/d;
      if(f>=0&&f<=1) return p[1-k]+f*(q[1-k]-p[1-k]);
    }
  };
  const half=map.box.size[k===0?2:0]/2;
  const width=Math.max(2.45,Math.min(3.15,main.width*.74));
  const demand=zones.filter(z=>Math.min(z.width,z.depth)>=9 && groups.some(g=>g?.zone===z.id))
    .map(z=>({x:z.x,z:z.z,t:k?z.z:z.x,v:k?z.x:z.z,weight:demands.has(z.id)?2:1,
      span:k?z.width:z.depth}));
  const min=Math.min(a[k],b[k]),max=Math.max(a[k],b[k]);
  const linear=demands.size>=4 || groups.some(g=>g?.pattern==='street');
  for(let pass=0;pass<(linear?3:1);pass++){
    let best: {score:number;points:Point[]}|undefined;
    for(let t=Math.ceil(min+2);t<max-2;t++){
      const start=crossing(t);
      if(start===undefined || streets.some(s=>Math.abs(s.points[0][k]-t)<12)) continue;
      if(axes.some(r=>Math.abs(r.a[k]-r.b[k])<4 && Math.abs(r.a[k]-t)<7 &&
          reach(r.a,r.b)>12)) continue;
      const pts=[point(t,start)];
      let score=0;
      for(const sign of [-1,1]){
        let end=sign*(half-4);
        for(const box of occupied){
          if(box.access || box.ceiling!==undefined || box.dx+box.dz<.5)continue;
          const u=k?box.z:box.x,v=k?box.x:box.z;
          if (Math.abs(u-t)>(k?box.dz:box.dx)+width/2+.35) continue;
          const r=(k?box.dx:box.dz)+width/2+.5;
          if((v-start)*sign+r<0)continue;
          if((v-end)*sign<r)end=v-sign*r;
        }
        if ((end-start)*sign<8) continue;
        const from=point(t,start),to=point(t,end);
        // A branch must serve a destination, or split a wide two-sided
        // district. Stop inside the frontage rather than at the fence.
        const targets=demand.filter(d=>Math.abs(d.t-t)<10 && (d.v-start)*sign>-d.span*.27 &&
          (d.v-end)*sign<4 && (Math.abs(d.v-start)>7 || d.span>=22));
        let benefit=0,run=0;
        for(const target of targets){
          const at=point(target.t,target.v);
          const dist=Math.sqrt(Math.min(...axes.map(r=>squaredDistanceToSegment(at,r.a,r.b))));
          const extra=Math.max(0,dist-Math.sqrt(squaredDistanceToSegment(at,from,to)));
          const value=extra+Math.max(0,target.span-20)*.32;
          if(value<=.1)continue;
          benefit+=target.weight*value/(1+Math.abs(target.t-t)*.16);
          run=Math.max(run,(target.v-start)*sign,target.span*.39);
        }
        if(benefit<2.2) continue;
        const span=Math.min((end-start)*sign,run);
        if(span<8)continue;
        const p=point(t,start+sign*span);
        // Short collinear fragments and gentle arcs together can already
        // serve this bank. A crossing is fine; running alongside is not.
        let shadow=0;
        for(const r of axes) {
          const av=r.a[1-k],bv=r.b[1-k];
          if(Math.abs(r.b[k]-r.a[k])>Math.abs(bv-av)*.55)continue;
          const lo=Math.max(Math.min(av,bv),Math.min(start,p[1-k]));
          const hi=Math.min(Math.max(av,bv),Math.max(start,p[1-k]));
          if(hi<=lo)continue;
          const axis=r.a[k]+((lo+hi)/2-av)/(bv-av)*(r.b[k]-r.a[k]);
          if(Math.abs(axis-t)<(width+r.width)*.5+1.65)shadow+=hi-lo;
        }
        if(shadow>=Math.min(span*.5,6)) continue;
        if(sign<0)pts.unshift(p);else pts.push(p);
        score+=benefit;
      }
      if (pts.length>1 && (!best || best.score<score)) best={score,points:pts};
    }
    if(!best)break;
    streets.push({points:best.points,width});
    axes.push(...streetAxes(best.points,width));
  }
  return streets;
}
