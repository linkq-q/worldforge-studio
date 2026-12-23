import type {EditableMap} from '../shared/map';
import type {ManduckPlan} from '../shared/manduckPlan';
import {siteFinishes, type SiteFinish} from '../shared/manduckGround';
import type {SceneVisualZone} from '../shared/visualDirection';
import {pointInPolygon} from '../shared/mapLayout';

type Point=[number,number];
type Path=Extract<NonNullable<SceneVisualZone['region']>,{kind:'path'}>;
type Road=SceneVisualZone & {region:Path};
const distance=([x,z]:Point,[u,v]:Point)=>Math.hypot(x-u,z-v);
const length=(r:Road)=>r.region.points.slice(1).reduce((s,p,i)=>s+distance(p,r.region.points[i]),0);

// Ease a bend only within the clearance already reserved by the plan. Keep
// exact forks and approaches. This is paint, never a change to navigation.
function ease(p:Point[], margin:number, junctions:Point[]) {
  if (margin<.08) return p.slice();
  return p.map((q,i):Point=>{
    if (!i || i===p.length-1 || junctions.some(r=>distance(r,q)<.6)) return q;
    const a=p[i-1], b=p[i+1], l=distance(a,q), m=distance(b,q);
    if (Math.min(l,m)<.5) return q;
    const step=Math.min(l,m)*.24;
    const dx=step*((a[0]-q[0])/l+(b[0]-q[0])/m), dz=step*((a[1]-q[1])/l+(b[1]-q[1])/m);
    const t=Math.min(1,margin/Math.max(.001,Math.hypot(dx,dz)));
    return [q[0]+dx*t,q[1]+dz*t];
  });
}

// Two roads ending together describe one turn, not two independent caps.
// Share the midpoint of a quadratic fillet; a T or a fork keeps its node.
function roundJoint(q:Point, near:Point, ends:{q:Point;near:Point}[]) {
  const arms:Point[]=[];
  for(const end of ends) {
    if(distance(q,end.q)>.02) continue;
    const d=distance(q,end.near);
    if (d<1) return;
    const u:Point=[(end.near[0]-q[0])/d,(end.near[1]-q[1])/d];
    if(!arms.some(a=>distance(a,u)<.15)) arms.push(u);
  }
  if(arms.length!==2 || distance(arms[0],arms[1])<1 || distance(arms[0],arms[1])>1.94) return;
  const dx=arms[0][0]+arms[1][0], dz=arms[0][1]+arms[1][1];
  const r=Math.min(2.8,2.4/Math.hypot(dx,dz),...ends.filter(e=>distance(q,e.q)<.02).map(e=>distance(e.q,e.near)*.4));
  const t=r/distance(q,near);
  const mid:Point=[q[0]+dx*r/4,q[1]+dz*r/4];
  const control:Point=[q[0]+(near[0]-q[0])*t/2,q[1]+(near[1]-q[1])*t/2];
  return [mid,control];
}

// Keep a single silhouette beneath a group instead of colouring its entire
// catchment. Only contract oversized neutral pads. Retain the centres of
// fixtures on them, even in concave outdoor courtyards.
function apron(p:Point[],fixtures:Point[]) {
  const bounds=([0,1] as const).map(k=>{
    const values=p.map(q=>q[k]), a=Math.min(...values), b=Math.max(...values);
    return {c:(a+b)/2,d:b-a};
  });
  if (Math.min(...bounds.map(b=>b.d))<7) return p;
  const owned=fixtures.filter(([x,z])=>pointInPolygon(x,z,p));
  if (!owned.length) return p;
  const limits=bounds.map(({c,d},k)=>{
    const reach=Math.max(...owned.map(q=>Math.abs(q[k]-c)));
    return Math.max(.72,1-5/d,Math.min(1,(reach+1.15)*2/d));
  });
  const result=p.map(q=>q.map((v,k)=>bounds[k].c+(v-bounds[k].c)*limits[k]) as Point);
  return owned.every(([x,z])=>pointInPolygon(x,z,result)) ? result : p;
}

export function finishStreets(map:EditableMap, plan:ManduckPlan, layers:SceneVisualZone[],
  roads:Set<SceneVisualZone>, pads:Set<SceneVisualZone>, crowded:boolean) {
  const lanes=[...roads].filter((z):z is Road=>z.region?.kind==='path');
  if (!lanes.length || (!plan.ground && lanes.length<2)) return layers;
  const keys:SiteFinish[]=['farm','garden','market','square','quay'];
  const finish=siteFinishes[plan.ground??keys[(map.seed>>>0)%keys.length]];
  const fast=plan.routes.find(r=>r.kind==='fast')?.id;
  const main=lanes.find(z=>fast && z.id==='code:route:'+fast) ??
    lanes.slice().sort((a,b)=>length(b)*b.region.width-length(a)*a.region.width)[0];
  const ends=lanes.flatMap(({region:{points:p}})=>[
    {q:p[0],near:p[1]},{q:p[p.length-1],near:p[p.length-2]}]);
  const nodes=ends.map(e=>e.q);
  const fixtures=map.objects.flatMap(o=>o.visible && !o.parentId && !o.dressing ?
    [[o.transform.position[0],o.transform.position[2]] as Point] : []);
  const base=layers.filter(z=>!roads.has(z)).map((z):SceneVisualZone=>{
    if (!z.id.startsWith('code:') || Object.values(z.locks??{}).some(Boolean)) return z;
    if (z.tags.includes('grass') && !z.materialId && z.region?.kind==='polygon')
      return {...z,materialId:finish.grass};
    if (!pads.has(z) || z.region?.kind!=='polygon') return z;
    const points=crowded ? apron(z.region.points,fixtures) : z.region.points;
    return {...z,materialId:finish.yard,region:{...z.region,points}};
  });
  // Endpoints in the same yard often form the fork or reunion. Do not
  // stencil the entire yard over those junctions. Draw a single network.
  const streets=lanes.map((lane):SceneVisualZone=>{
    const r=lane.region, through=lane===main;
    const limit=through ? 3.15 : length(lane)<16 ? 1.7 : lane.id.startsWith('code:route:') ? 2.25 : 1.95;
    const width=Math.min(r.width,limit);
    const points=ease(r.points,Math.min(.48,(r.width-width)*.5),nodes);
    if(points.length<=62) {
      const n=points.length;
      const start=roundJoint(points[0],points[1],ends), end=roundJoint(points[n-1],points[n-2],ends);
      if(end) points.splice(n-1,1,...end.reverse());
      if(start) points.splice(0,1,...start);
    }
    return {...lane,materialId:finish.road,material:finish.road==='mandala-farm-earth'?'compacted-earth':'brick-paver',
      region:{...r,points,width}};
  });
  return [...base,...streets];
}
