import type { MapRoom } from './map';
import { roomContainsPoint, roomOutline } from './roomOutline';

type Point=[number,number];
export type RoofLight={outline:Point[]; rise:number; full?:'glass'|'open'; profile?:'vault'|'dome'};
export type RoofDesign={
  shape:'glass'|'open'|'octagon'|'oval'|'strip'|'polygon'|'vault'|'dome'|'classic';
  center?:Point; size?:Point; angle?:number; rise?:number; points?:Point[];
};
const pair=(p:unknown):p is Point=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const cross=([x,z]:Point,[u,v]:Point,[a,b]:Point)=>(u-x)*(b-z)-(v-z)*(a-x);

// A raised pane needs a convex base to keep the sloping ribs on the inside.
// Reject overlapping apertures, including the space occupied by their rims.
function separated(a:Point[],b:Point[]) {
  return [a,b].some(loop=>loop.some(([x,z],i)=>{
    const [u,v]=loop[(i+1)%loop.length];
    const project=([s,t]:Point)=>((u-x)*t-(v-z)*s)/Math.hypot(u-x,v-z);
    const p=a.map(project),q=b.map(project);
    return Math.min(...p)-Math.max(...q)>.35 || Math.min(...q)-Math.max(...p)>.35;
  }));
}

export function normalizeRoof(room:MapRoom, lights:RoofLight[]|undefined) {
  const valid:RoofLight[]=[];
  if(!Array.isArray(lights))return valid;
  for(const light of lights.slice(0,8)){
    const rise=Number.isFinite(light?.rise)?Math.min(7,Math.max(0,light.rise)):0;
    if(light?.full==='open'||light?.full==='glass'){
      if(!valid.length)return [{outline:roomOutline(room),full:light.full,rise:room.cuts?.length?0:rise,
        ...(!room.cuts?.length && light.full==='glass' && light.profile==='vault' ? {profile:'vault' as const} : {})}];
      continue;
    }
    const loop=light?.outline;
    if(!Array.isArray(loop)||loop.length<3||loop.length>32||!loop.every(pair))continue;
    const direction=Math.sign(cross(loop[0],loop[1],loop[2]));
    if(!direction || !loop.every((p,i)=>{
      const q=loop[(i+1)%loop.length];
      if(Math.hypot(p[0]-q[0],p[1]-q[1])<.18 ||
        !loop.every(r=>r===p||r===q||direction*cross(p,q,r)>.001))return false;
      for(let k=0;k<32;k++){
        const x=p[0]+(q[0]-p[0])*k/32,z=p[1]+(q[1]-p[1])*k/32;
        if(!roomContainsPoint(room,x,z,room.wallThickness+.16))return false;
      }
      return true;
    })||valid.some(p=>!separated(loop,p.outline)))continue;
    const profile=light.profile==='vault' && loop.length===4 ? 'vault' :
      light.profile==='dome' && loop.length>=8 ? 'dome' : undefined;
    valid.push({outline:loop.map(([x,z])=>[x,z]),rise,...(profile?{profile}:{})});
  }
  return valid;
}

export function addRoofLight(room:MapRoom, design:RoofDesign) {
  if(!design || room.roof?.some(r=>r.full))return false;
  const {shape,points,angle=0}=design;
  if(!['glass','open','octagon','oval','strip','polygon','vault','dome','classic'].includes(shape))return false;
  const profile=shape==='glass'||shape==='vault'?'vault':shape==='dome'||shape==='oval'?'dome':undefined;
  const rise=shape==='classic'?0:design.rise??(profile?2.4:0);
  const center=design.center??[room.position[0],room.position[2]];
  const size=design.size??[12,8];
  if(!pair(center)||!pair(size)||!Number.isFinite(angle)||Math.min(...size)<1)return false;
  let outline:Point[]=[];
  const full=shape==='glass'||shape==='open'?shape:undefined;
  if(shape==='polygon' && points)outline=points;
  else if(!full){
    const n=profile==='dome'?24:shape==='octagon'?8:4;
    const a=angle*Math.PI/180;
    for(let i=0;i<n;i++){
      const t=(i+.5)*2*Math.PI/n;
      const x=Math.cos(t)*size[0]/(2*Math.cos(Math.PI/n)),z=Math.sin(t)*size[1]/(2*Math.cos(Math.PI/n));
      outline.push([center[0]+x*Math.cos(a)-z*Math.sin(a),center[1]+x*Math.sin(a)+z*Math.cos(a)]);
    }
  }
  const old=room.roof??[];
  const next=normalizeRoof(room,[...old,{outline,full,rise,profile}]);
  if(next.length<=old.length)return false;
  room.roof=next;
  return true;
}
