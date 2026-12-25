import type { MapRoom } from '../shared/map';
import type { Vec3 } from '../shared/protocol';
import { roomContainsPoint } from '../shared/roomOutline';

export type FloorPatch = [name:string,x0:number,z0:number,x1:number,z1:number];
type Rect = {name:string; left:number; right:number; back:number; front:number};
type Flight = {from:Vec3; to:Vec3};
const width=(p:Rect)=>p.right-p.left;
const depth=(p:Rect)=>p.front-p.back;
const area=(p:Rect)=>width(p)*depth(p);
const overlap=(a:Rect,b:Rect)=>[Math.min(a.right,b.right)-Math.max(a.left,b.left),
  Math.min(a.front,b.front)-Math.max(a.back,b.back)];
const intersects=(a:Rect,b:Rect)=>overlap(a,b).every(v=>v>.001);

// First patch owns the seam. Exposed pieces remain individually addressable
// for furnishing. Don't build two coincident decks or rails inside the union.
function subtract(p:Rect,cut:Rect) {
  if(!intersects(p,cut))return [p];
  const mid={...p,back:Math.max(p.back,cut.back),front:Math.min(p.front,cut.front)};
  return [{...p,front:cut.back},{...p,back:cut.front},{...mid,right:cut.left},{...mid,left:cut.right}]
    .filter(q=>width(q)>.04 && depth(q)>.04);
}
function connected(parts:Rect[]) {
  if(!parts.length || parts.length>24)return false;
  const seen=new Set([parts[0]]);
  for(const a of seen)for(const b of parts) {
    const [w,d]=overlap(a,b);
    if(Math.min(w,d)>=-.001 && Math.max(w,d)>=1.8)seen.add(b);
  }
  return seen.size===parts.length;
}
function patches(input:FloorPatch[], room:MapRoom, shell:Rect){
  if(!Array.isArray(input)||input.length>16)return [];
  const result:Rect[]=[];
  for(const patch of input){
    if(!Array.isArray(patch) || patch.length!==5 || typeof patch[0]!=='string' ||
       !patch.slice(1).every(Number.isFinite))return [];
    const [name,x,z,u,v]=patch;
    const p={name:name.trim().slice(0,40),left:Math.max(shell.left,Math.min(x,u)),right:Math.min(shell.right,Math.max(x,u)),
      back:Math.max(shell.back,Math.min(z,v)),front:Math.min(shell.front,Math.max(z,v))};
    if(!p.name||width(p)<1.8||depth(p)<1.8)return [];
    for(const xx of [p.left,p.right])for(const zz of [p.back,p.front])
      if(!roomContainsPoint(room,xx,zz))return [];
    let add=[p];
    for(const existing of result)add=add.flatMap(q=>subtract(q,existing));
    result.push(...add);
    if(result.length>24)return [];
  }
  return connected(result)?result:[];
}

const axes=(r:Rect,swap:boolean):Rect=>swap?
  {name:r.name,left:r.back,right:r.front,back:r.left,front:r.right}:r;

// Search both axes from an exposed edge into the floor, with room to
// step on and off. A stairwell is cut only if no external flight fits.
function connect(lower:Rect[],upper:Rect[],shell:Rect,y:number,rise:number,previous?:Flight) {
  const run=rise*1.85;
  type Choice=Flight & {cost:number; parts:Rect[]};
  let best:Choice|undefined;
  for(const swap of [false,true]){
    const room=axes(shell,swap);
    const point=(x:number,z:number,h:number):Vec3=>swap?[z,h,x]:[x,h,z];
    for(const patch of upper)for(const sign of [1,-1]){
      const p=axes(patch,swap);
      const edge=sign>0?p.left:p.right;
      for(const support of lower){
        const base=axes(support,swap);
        const low=Math.max(base.back,p.back)+1.8,high=Math.min(base.front,p.front)-1.8;
        if(low>high)continue;
        const start=sign>0?base.left+2:base.right-2;
        const end=sign>0?base.right-.2:base.left+.2;
        const min=Math.max(0,(start-edge)*sign+run);
        const max=Math.min(width(p)-2.25,(end-edge)*sign+run);
        if(min>max)continue;
        const offsets=[min,max];
        // Adjacent spans may obstruct only one end of a long edge.
        for(const t of new Set([low,high,(low+high)/2,low+(high-low)*.25,high-(high-low)*.25])){
          for(const inset of offsets){
            const x=edge+sign*inset,foot=x-sign*run;
            if(foot<room.left || foot>room.right)continue;
            const gap=axes({name:'',left:Math.min(foot-sign*2,x),right:Math.max(foot-sign*2,x),back:t-1.8,front:t+1.8},swap);
            if(previous){
              const [a,,b]=previous.to;
              if(intersects(gap,{name:'',left:a-2,right:a+2,back:b-2,front:b+2}))continue;
            }
            const trim=upper.some(b=>intersects(b,gap));
            const cost=(trim?100:0)+inset+Math.min(t-low,high-t)*.12+
              (Math.abs(x)+Math.abs(foot)+Math.abs(t))*.004;
            if(best && cost>=best.cost)continue;
            let parts=upper;
            if(trim){
              parts=upper.flatMap(b=>subtract(b,gap));
              if(parts.some(q=>width(q)<1.8 || depth(q)<1.8)||!connected(parts))continue;
              const retained=parts.reduce((n,q)=>n+area(q),0);
              if(retained<upper.reduce((n,q)=>n+area(q),0)*.70)continue;
            }
            best={from:point(foot,t,y),to:point(x,t,y+rise),parts,cost};
          }
        }
      }
    }
  }
  return best;
}

export function floorPlan(room:MapRoom,plan:FloorPatch[][],rise=6){
  const [x,y,z]=room.position,[w,h,d]=room.size, inset=room.wallThickness+.16;
  const shell={name:'',left:x-w/2+inset,right:x+w/2-inset,back:z-d/2+inset,front:z+d/2-inset};
  const step=Math.min(Number.isFinite(rise)?Math.max(5,Math.min(6.5,rise)):6,(h-4.5)/plan.length);
  if(![1,2].includes(plan.length)||step<4)return [];
  let lower=[shell],previous:Flight|undefined;
  const floors=[];
  for(const [i,level] of plan.entries()){
    const upper=patches(level,room,shell);
    const flight=connect(lower,upper,shell,y+i*step,step,previous);
    if(!flight)return [];
    const names=new Set<string>();
    const parts=flight.parts.map(p=>{
      let name=p.name;
      for(let n=2;names.has(name);n++)name=p.name+'-'+n;
      names.add(name);
      return {name,x:(p.left+p.right)/2,z:(p.back+p.front)/2,width:width(p),depth:depth(p)};
    });
    floors.push({...parts[0],parts,y:flight.to[1],from:flight.from,to:flight.to});
    lower=flight.parts;
    previous=flight;
  }
  return floors;
}
