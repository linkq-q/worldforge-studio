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
function component(parts:Rect[]) {
  const seen=new Set([parts[0]]);
  for(const a of seen)for(const b of parts) {
    const [w,d]=overlap(a,b);
    if(Math.min(w,d)>=-.001 && Math.max(w,d)>=1.8)seen.add(b);
  }
  return [...seen];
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
    // A slab running to an outside wall can cross a chamfer or a notch.
    // Trim the affected end, keeping the wider connection to its neighbours.
    for(const cut of room.cuts??[]){
      const west=cut.corner[1]==='w', north=cut.corner[0]==='n';
      const side=west?'left':'right',end=north?'back':'front';
      if(roomContainsPoint(room,p[side],p[end]))continue;
      const xEdge=west?shell.left+cut.x:shell.right-cut.x;
      const zEdge=north?shell.back+cut.z:shell.front-cut.z;
      const fitX={...p,[side]:xEdge},fitZ={...p,[end]:zEdge};
      if(width(fitX)>=1.8 && (depth(fitZ)<1.8 || area(fitX)>=area(fitZ)))p[side]=xEdge;
      else if(depth(fitZ)>=1.8)p[end]=zEdge;
      else return [];
    }
    for(const xx of [p.left,p.right])for(const zz of [p.back,p.front])
      if(!roomContainsPoint(room,xx,zz))return [];
    let add=[p];
    for(const existing of result)add=add.flatMap(q=>subtract(q,existing));
    result.push(...add);
    if(result.length>24)return [];
  }
  return result;
}

type Corridor={x:number;z:number;width:number;depth:number};
export type GroundObstacle={x:number;z:number;dx:number;dz:number;ceiling?:number};

// Route a standing player from a real arrival to each onward flight. Never
// assume two neighbouring board centres are connected. Reserve only the
// traversed strip, not a bounding box across the middle of the room.
function linkStairs(parts:Rect[],arrivals:Flight[],outgoing:Flight[]) {
  const x0=Math.min(...parts.map(p=>p.left)),z0=Math.min(...parts.map(p=>p.back));
  const spanX=Math.max(...parts.map(p=>p.right))-x0,spanZ=Math.max(...parts.map(p=>p.front))-z0;
  const cell=Math.max(.5,spanX/180,spanZ/180);
  const nx=Math.ceil(spanX/cell),nz=Math.ceil(spanZ/cell);
  const prev=new Int32Array(nx*nz).fill(-1);
  const queue:number[]=[];
  const inside=(x:number,z:number)=>parts.some(p=>x>=p.left && x<=p.right && z>=p.back && z<=p.front);
  const pt=(idx:number)=>[x0+((idx%nx)+.5)*cell,z0+(Math.floor(idx/nx)+.5)*cell];
  const gates=outgoing.map(({from:[x,,z],to:[u,,v]})=>{
    const dx=Math.sign(u-x),dz=Math.sign(v-z);
    return {x:x-1.3*dx,z:z-1.3*dz,dx,dz,rx:.68,rz:.68};
  });
  function visit(i:number,parent:number){
    if(i<0 || i>=prev.length || prev[i]!==-1)return;
    prev[i]=-2;
    const [x,z]=pt(i);
    for(const s of [-.79,.79])for(const t of [-.79,.79])if(!inside(x+s,z+t))return;
    for(const g of gates){
      const along=(x-g.x)*g.dx+(z-g.z)*g.dz-1.3;
      if(along>-.64 && along<5.7 && Math.abs((x-g.x)*g.dz-(z-g.z)*g.dx)<2.18)return;
    }
    prev[i]=parent;
    queue.push(i);
  }
  for(const {from,to} of arrivals) {
    const x=to[0]+Math.sign(to[0]-from[0])*1.2,z=to[2]+Math.sign(to[2]-from[2])*1.2;
    const start=Math.floor((x-x0)/cell)+nx*Math.floor((z-z0)/cell);
    visit(start,start);
  }
  const pending=new Set(gates);
  // A valid stair is of little use if furniture can wall off its landing.
  // Reach into the largest usable bay of each separate upper footprint.
  let rest=parts;
  while(rest.length){
    const group=component(rest);
    rest=rest.filter(p=>!group.includes(p));
    const main=group.reduce((a,b)=>area(a)>=area(b)?a:b);
    pending.add({x:(main.left+main.right)/2,z:(main.back+main.front)/2,dx:0,dz:0,
      rx:Math.max(.6,width(main)*.26),rz:Math.max(.6,depth(main)*.26)});
  }
  const route:Corridor[]=[];
  for(let head=0;head<queue.length && pending.size;head++) {
    const i=queue[head],[x,z]=pt(i);
    for(const g of pending) {
      if(Math.hypot((x-g.x)/g.rx,(z-g.z)/g.rz)>1)continue;
      pending.delete(g);
      for(let j=i;j!==prev[j];){
        const stride=prev[j]-j,[u,v]=pt(j);
        while(prev[j]-j===stride)j=prev[j];
        const [a,b]=pt(j);
        route.push({x:(a+u)/2,z:(b+v)/2,width:Math.abs(a-u)+1.65,depth:Math.abs(b-v)+1.65});
      }
    }
    if(i%nx>0)visit(i-1,i);
    if(i%nx<nx-1)visit(i+1,i);
    visit(i-nx,i);visit(i+nx,i);
  }
  return pending.size?undefined:route;
}


const axes=(r:Rect,swap:boolean):Rect=>swap?
  {name:r.name,left:r.back,right:r.front,back:r.left,front:r.right}:r;

// Search both axes from an exposed edge into the floor, with room to
// step on and off. A stairwell is cut only if no external flight fits.
function connect(lower:Rect[],upper:Rect[],shell:Rect,y:number,rise:number,blocked:Rect[],ground:GroundObstacle[],validate:(flight:Flight)=>boolean) {
  const run=rise*1.85;
  type Choice=Flight & {cost:number; parts:Rect[]};
  const choices:Choice[]=[];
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
            if(blocked.some(obstacle=>intersects(gap,obstacle)))continue;
            const trim=upper.some(b=>intersects(b,gap));
            const cost=(trim?100:0)+inset+Math.min(t-low,high-t)*.12+
              (Math.abs(x)+Math.abs(foot)+Math.abs(t))*.004;
            const apron=axes({name:'',left:Math.min(foot-sign*2,foot+sign*5.6),
              right:Math.max(foot-sign*2,foot+sign*5.6),back:t-1.9,front:t+1.9},swap);
            const obstructed=ground.some(o=>Math.abs(o.x-(apron.left+apron.right)/2)<o.dx+width(apron)/2 &&
              Math.abs(o.z-(apron.front+apron.back)/2)<o.dz+depth(apron)/2);
            let parts=upper;
            if(trim){
              parts=upper.flatMap(b=>subtract(b,gap));
              if(parts.some(q=>width(q)<1.8 || depth(q)<1.8)||!parts.length||component(parts).length!==parts.length)continue;
              const retained=parts.reduce((n,q)=>n+area(q),0);
              if(retained<upper.reduce((n,q)=>n+area(q),0)*.70)continue;
            }
            choices.push({from:point(foot,t,y),to:point(x,t,y+rise),parts,cost:cost+(obstructed?250:0)});
          }
        }
      }
    }
  }
  choices.sort((a,b)=>a.cost-b.cost);
  // Bound path searches for large, highly segmented plans.
  return choices.slice(0,16).find(validate) ?? choices[0];
}

export function floorPlan(room:MapRoom,plan:FloorPatch[][],rise=6,ground:GroundObstacle[]=[]){
  const [x,y,z]=room.position,[w,h,d]=room.size, inset=room.wallThickness+.16;
  const shell={name:'',left:x-w/2+inset,right:x+w/2-inset,back:z-d/2+inset,front:z+d/2-inset};
  const step=Math.min(Number.isFinite(rise)?Math.max(5,Math.min(6.5,rise)):6,(h-4.5)/plan.length);
  if(![1,2].includes(plan.length)||step<4)return [];
  let lower=[shell],arrivals:Rect[]=[],priorStairs:Flight[]=[],access:Corridor[]=[];
  const floors=[];
  for(const [i,level] of plan.entries()){
    const upper=patches(level,room,shell);
    if(!upper.length)return [];
    // A separate balcony needs its own approach. Keep the void the author
    // left between islands, including the full stair headroom.
    let remaining=upper;
    const landings:Rect[]=[], surfaces:Rect[]=[], stairs:Flight[]=[], reserved=[...arrivals];
    while(remaining.length){
      const group=component(remaining);
      remaining=remaining.filter(p=>!group.includes(p));
      const others=upper.filter(p=>!group.includes(p));
      const flight=connect(lower,group,shell,y+i*step,step,[...reserved,...others],i?[]:ground,candidate=>{
        if(!i){
          if(!room.cuts?.length)return true;
          const [x,,z]=candidate.from;
          return [-1.8,1.8].every(u=>[-1.8,1.8].every(v=>roomContainsPoint(room,x+u,z+v)));
        }
        const route=linkStairs(lower,priorStairs,[...stairs,candidate]);
        if(!route)return false;
        access.splice(0,access.length,...route);
        return true;
      });
      if(!flight)return [];
      const [x0,,z0]=flight.from,[x1,,z1]=flight.to;
      if(!i && room.cuts?.length){
        for(const x of [x0-1.8,x0+1.8])for(const z of [z0-1.8,z0+1.8])
          if(!roomContainsPoint(room,x,z))return [];
      }
      reserved.push({name:'',left:Math.min(x0,x1)-1.8,right:Math.max(x0,x1)+1.8,
        back:Math.min(z0,z1)-1.8,front:Math.max(z0,z1)+1.8});
      landings.push({name:'',left:x1-2,right:x1+2,back:z1-2,front:z1+2});
      stairs.push({from:flight.from,to:flight.to});
      surfaces.push(...flight.parts);
    }
    const names=new Set<string>();
    const parts=surfaces.map(p=>{
      let name=p.name;
      for(let n=2;names.has(name);n++)name=p.name+'-'+n;
      names.add(name);
      return {name,x:(p.left+p.right)/2,z:(p.back+p.front)/2,width:width(p),depth:depth(p)};
    });
    access=linkStairs(surfaces,stairs,[])??[];
    floors.push({...parts[0],parts,y:stairs[0].to[1],...stairs[0],stairs,access});
    priorStairs=stairs;
    lower=surfaces;
    arrivals=landings;
  }
  return floors;
}
