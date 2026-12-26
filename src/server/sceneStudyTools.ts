import { pointInPolygon } from '../shared/mapLayout';
import { floorPlan, type FloorPatch, type GroundObstacle } from './sceneFloorPlan';
import type { MapRoom } from '../shared/map';
import type { ProceduralRug } from '../shared/interiorArtDirection';
import { rugPresets } from '../shared/rugDesign';
import { roomContainsPoint } from '../shared/roomOutline';
import type { Vec3 } from '../shared/protocol';

type Bay = {name:string; source?:string; x:number; z:number; width:number; depth:number; points?:[number,number][]};
type Deck = Omit<Bay,'name'> & {y:number; from:Vec3; to:Vec3; access?:{x:number;z:number;width:number;depth:number}[]; stairs?:{from:Vec3;to:Vec3}[]; parts?:Bay[]};
type Gallery = {shape?:'ring'|'eight'|'horseshoe'; north?:number; south?:number; west?:number; east?:number; bridge?:number};
type Section = {levels:number; entry?:'nw'|'ne'|'sw'|'se'; plan?:Gallery[]; rise?:number; wall?:Wing['wall']; span?:number; offset?:number};
type Wing = {levels:number; wall:'west'|'east'|'south'|'north'; span?:number; offset?:number; rise?:number};

// Set back each successive floor by a flight plus its approach. Returning the actual
// bounds allows the scene program to place furniture on the correct storey.
export function terraceFloors(room: MapRoom, {levels,wall,span,offset=0,rise=4}:Wing): Deck[] {
  if (![2,3].includes(levels) || !['north','south','east','west'].includes(wall) ||
      ![span??1,rise,offset].every(Number.isFinite)) return [];
  const [cx,cy,cz]=room.position, [w,h,d]=room.size;
  const side=wall==='west'||wall==='east', sign=wall==='west'||wall==='north'?-1:1;
  const inset=room.wallThickness+.32;
  const length=(side?w:d)-2*inset, across=(side?d:w)-2*inset;
  const width=Math.min(across,Math.max(8,span??across*.9));
  const mid=Math.max((width-across)/2,Math.min((across-width)/2,offset));
  const step=Math.min(4.6,rise,(h-3.2)/(levels-1));
  if(step<3.3 || width<8)return [];
  const run=step*1.85, stride=run+2.35;
  const first=Math.min(length-stride,Math.max(length*(levels===3?.59:.41),stride*(levels-2)+6));
  if(first-(levels-2)*stride<5.5)return [];
  const result:Deck[]=[];
  for(let i=0;i<levels-1;i++){
    const depth=first-i*stride;
    const point=(s:number,t:number,y:number):Vec3=>side?[cx+sign*(length/2-t),cy+y,cz+s]:[cx+s,cy+y,cz+sign*(length/2-t)];
    const lane=mid+(i===0?-1:1)*(width/2-2.35);
    const [x,y,z]=point(mid,depth/2,step*(i+1));
    const from=point(lane,depth+run,step*i), to=point(lane,depth,step*(i+1));
    for(const s of [-width/2,width/2])for(const t of [0,depth]){
      const [xx,,zz]=point(mid+s,t,0);
      if(!roomContainsPoint(room,xx,zz))return [];
    }
    result.push({x,y,z,width:side?depth:width,depth:side?width:depth,from,to});
  }
  return result;
}

// Two joined wings, transverse galleries and optional catwalk. The inner corners
// flare out into the void. The rectangular live area stays clear of the splays.
// Every landing is part of a gallery, including the foot of the second flight.
type FloorRequest = {plan:FloorPatch[][]|FloorPatch[]; levels?:number; rise?:number; rises?:number[]; bevels?:Record<string,number>};
export function atriumFloors(room:MapRoom, input:Section|FloorRequest,ground?:GroundObstacle[]):Deck[] {
  if(Array.isArray(input?.plan) && input.plan.some(Array.isArray)) {
    const first=input.plan[0];
    const rows=Array.isArray(first) && typeof first[0]==='string' ? [input.plan] : input.plan;
    if(input.levels!==undefined && input.levels!==rows.length+1)return [];
    const floors:Deck[]=floorPlan(room,rows as FloorPatch[][],'rises' in input ? input.rises : input.rise,ground);
    if('bevels' in input && input.bevels){
      for(const [i,floor] of floors.entries())for(const part of floor.parts??[]){
        const cut=input.bevels[part.name];
        if(Number.isFinite(cut) && cut>=.45)bevelCorners(part,cut,floor,floors[i+1]);
      }
    }
    return floors;
  }
  return galleryFloors(room,input as Section);
}

// Clip exposed corners only. Never shorten a shared edge, a stair opening
// or a required turn. The same local polygon feeds the mesh and its rails.
function bevelCorners(p:Bay,amount:number,floor:Deck,next?:Deck){
  const w=p.width/2,d=p.depth/2,cut=Math.min(amount,w*.7,d*.7);
  const points:[number,number][]=[];
  for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
    const x=a*w,z=b*d,u=x+p.x,v=z+p.z;
    const near=(px:number,pz:number,dx:number,dz:number)=>
      Math.abs(px-u)<cut+dx+.2 && Math.abs(pz-v)<cut+dz+.2;
    if(floor.parts?.some(q=>q!==p && near(q.x,q.z,q.width/2,q.depth/2)) ||
       floor.access?.some(q=>near(q.x,q.z,q.width/2,q.depth/2)) ||
       floor.stairs?.some(({to})=>near(to[0],to[2],2,2)) ||
       next?.stairs?.some(({from})=>near(from[0],from[2],2,2))){
      points.push([x,z]);
      continue;
    }
    const side:[number,number]=[x-a*cut,z],end:[number,number]=[x,z-b*cut];
    if(a===b)points.push(end,side);
    else points.push(side,end);
  }
  if(points.length>4)p.points=points;
}

function galleryFloors(room:MapRoom, input:Section):Deck[] {
  const {levels,plan}=input;
  if(!plan && input.wall)return terraceFloors(room,{...input,wall:input.wall});
  const [cx,y,cz]=room.position,[w,h,d]=room.size;
  const edge=room.wallThickness+.16;
  const reach=(side:string)=>Math.max(0,...(room.cuts??[]).filter(c=>c.corner.includes(side)).map(c=>c.x));
  const left=cx-w/2+edge+reach('w'),right=cx+w/2-edge-reach('e');
  const back=cz-d/2+edge,front=cz+d/2-edge;
  const clamp=(n:number|undefined,def:number,min:number,max:number)=>
    Math.min(max,Math.max(min,Number.isFinite(n) ? n! : def));
  const rise=Math.min(clamp(input.rise,6,5,6.5),(h-4.5)/(levels-1));
  if(![2,3].includes(levels)||rise<4 || right-left<46 || front-back<25)return [];
  const run=rise*1.85;
  const design=Array.isArray(plan) ? plan : [];
  const bounds=Array.from({length:levels-1},(_,i)=>{
    const part=design[i]??{};
    const width=right-left;
    const l=left+clamp(part.west,i?8:width*.19,5,width*.24);
    const r=right-clamp(part.east,i?width*.21:9,5,width*.24);
    const n=part.shape==='horseshoe'&&i ? back : back+clamp(part.north,i?4.5:6,4,7);
    const s=part.shape==='horseshoe'&&!i ? front : front-clamp(part.south,i?6.5:5,4,7);
    return {l,r,n,s};
  });
  const lower=bounds[0], high=bounds[1];
  const lane=levels===3 ? Math.min(lower.r,high.r)-4.8 : 0;
  if(high) {
    // Leave a standing pad beyond the stair foot and a separate gap to the
    // gallery overhead. The flight must cross open air all the way up.
    high.s=Math.min(high.s,lower.s+2);
    high.n=Math.min(high.n,high.s-run-2.4);
    if(high.n-back<3)high.n=back;
    lower.n=Math.min(lower.n,high.s-run);
  }
  const foot=lower.l+run;
  const crossMin=foot+4.5, crossMax=(high?lane:lower.r)-4.6;
  const flights:[Vec3,Vec3][]=[[[foot,y,cz],[lower.l,y+rise,cz]]];
  if(high)flights.push([[lane,y+rise,high.s-run],[lane,y+2*rise,high.s]]);
  const flipX=input.entry==='ne'||input.entry==='se', flipZ=input.entry==='ne'||input.entry==='nw';
  const move=([x,y,z]:Vec3):Vec3=>[flipX?left+right-x:x,y,flipZ?back+front-z:z];
  return bounds.map(({l,r,n,s},i)=>{
    const parts:Bay[]=[];
    function bay(name:string,x0:number,x1:number,z0:number,z1:number,flare=0) {
      if(x1-x0<.1 || z1-z0<.1)return;
      const x=(x0+x1)/2,z=(z0+z1)/2,a=x1-x,b=z1-z;
      const part:Bay={name,x,z,width:2*a,depth:2*b};
      if(flare){
        const side=flare*a;
        part.points=[[-side,-b],[side+flare*1.7,-b],[side,-b+1.7],[side,b-1.7],[side+flare*1.7,b],[-side,b]];
      }
      parts.push(part);
    }
    bay('west',left,l,n,s,1);
    bay('east',r,right,n,s,-1);
    bay('north',left,right,back,n);
    bay('south',left,right,s,front);
    if(!i && high && n<high.s-run-.1)bay('landing',lane-2.45,lane+2.45,n,high.s-run);
    if(design[i]?.shape==='eight' && n>back && s<front && crossMin<=crossMax) {
      const x=clamp(design[i]?.bridge,cx,crossMin,crossMax);
      bay('bridge',x-1.85,x+1.85,n,s);
    }
    const [from,to]=flights[i];
    for(const part of parts){
      [part.x,,part.z]=move([part.x,y,part.z]);
      if(flipX && (part.name==='west'||part.name==='east'))part.name=part.name==='east'?'west':'east';
      if(flipZ && (part.name==='north'||part.name==='south'))part.name=part.name==='north'?'south':'north';
      if(part.points)part.points=part.points.map(([x,z])=>[flipX?-x:x,flipZ?-z:z]);
    }
    return {...parts[0],y:to[1],parts,from:move(from),to:move(to)};
  });
}

export function floorRug(room:MapRoom, box:number[], style:string, seed:number, index:number):ProceduralRug|undefined {
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return;
  const [x,z,w,d]=box;
  if(Math.min(w,d)<1 || index>=4)return;
  for(const u of [-1,1])for(const v of [-1,1])
    if(!roomContainsPoint(room,x+u*w/2,z+v*d/2))return;
  const preset=rugPresets[style==='red'?0:style==='pine'?1:style==='compass'?3:2].rug;
  const rotate=d>w;
  return {...preset,units:'m',id:'area-rug-'+index,seed:seed+index,layer:index,rotation:rotate?90:0,
    shape:style==='compass'&&Math.abs(w-d)<.1?'round':Math.max(w,d)>2.25*Math.min(w,d)?'runner':'rectangle',
    center:[2*(x-room.position[0])/room.size[0],2*(z-room.position[2])/room.size[2]],
    size:rotate?[d,w]:[w,d]};
}

// Coordinates on a floor are fractions of that floor, not of the whole room.
export function upperPoint(floors:Deck[], level:number|string, u:number, v:number, part?:string):Vec3|undefined {
  if(typeof level==='string')part=level;
  let floor=typeof level==='number' ? floors[level-2] : undefined;
  if(part && !floor?.parts?.some(p=>p.name===part)){
    const matching=floors.filter(f=>f.parts?.some(p=>p.name===part));
    if(matching.length!==1)return;
    floor=matching[0];
  }
  if(!floor)return;
  const f=part ? floor.parts?.find(p=>p.name===part) : floor;
  if(!f || ![u,v].every(n=>Number.isFinite(n) && n>=0 && n<=1))return;
  // Named parts expose their exact bounds to plan(). Do not pad twice: a
  // 2 m inset applied as a scale factor compresses the gap between EVERY pair.
  const inset=floor.parts?0:2;
  return [f.x+(u-.5)*(f.width-inset),floor.y,f.z+(v-.5)*(f.depth-inset)];
}

export function tierConflict(floors:Deck[], [x,y,z]:Vec3, [w,h,d]:Vec3, rotation:number, reroute=false) {
  const c=Math.abs(Math.cos(rotation)),s=Math.abs(Math.sin(rotation));
  const dx=(w*c+d*s)/2,dz=(w*s+d*c)/2;
  const tier=floors.find(f=>Math.abs(f.y-y)<.12);
  if(!reroute && tier?.access?.some(p=>Math.abs(x-p.x)<dx+p.width/2 && Math.abs(z-p.z)<dz+p.depth/2))return '占用楼梯换层通道';
  // The return flight can start on a short spur several metres beyond the
  // gallery. Reserve the entire spur plus the turn back onto the gallery.
  if(tier?.parts?.some(p=>p.name==='landing' &&
    Math.abs(x-p.x)<1.6+dx && Math.abs(z-p.z)<p.depth/2+1.65+dz))return '占用梯厅通道';
  if(tier && !(tier.parts??[tier]).some(p=>
    Math.abs(x-p.x)+dx<=p.width/2-.12 && Math.abs(z-p.z)+dz<=p.depth/2-.12 &&
    (!p.points || [-dx,dx].every(u=>[-dz,dz].every(v=>pointInPolygon(x-p.x+u,z-p.z+v,p.points!))))))
    return '超出楼板';
  for(const storey of floors)for(const f of storey.stairs??[storey]){
    // Per-slice headroom leaves space below the high end of a flight.
    const [a,b]=[f.from,f.to], run=Math.hypot(b[0]-a[0],b[2]-a[2]);
    const alongX=Math.abs(b[0]-a[0])>.01;
    if(Math.abs(alongX ? z-a[2] : x-a[0]) >= 1.62+(alongX ? dz : dx))continue;
    const pos=((x-a[0])*(b[0]-a[0])+(z-a[2])*(b[2]-a[2]))/run;
    const radius=alongX ? dx : dz;
    if(pos+radius<=-1.65 || pos-radius>=run+1.65) continue;
    const surface=(u:number)=>a[1]+(b[1]-a[1])*Math.max(0,Math.min(1,u/run));
    if(y+h>surface(pos-radius)-.36 && y<surface(pos+radius)+2.05)return '侵入梯口或梯段';
  }
}

type Footprint={x:number;z:number;y:number;w:number;d:number;yaw:number};

// A landing can stay clear while a row of furniture seals a whole wing.
// Trial each footprint against reachable floor, excluding its own occupied
// area. Multiple entrances and alternate paths remain valid.
export function galleryAccess(floor:Deck,above?:Deck){
  const parts=floor.parts??[floor];
  const x0=Math.min(...parts.map(p=>p.x-p.width/2)),z0=Math.min(...parts.map(p=>p.z-p.depth/2));
  const w=Math.max(...parts.map(p=>p.x+p.width/2))-x0,d=Math.max(...parts.map(p=>p.z+p.depth/2))-z0;
  const step=Math.max(.4,w/180,d/180),nx=Math.ceil(w/step)+2,nz=Math.ceil(d/step)+2;
  const cells=new Uint8Array(nx*nz),queue=new Int32Array(cells.length);
  const inside=(x:number,z:number)=>parts.some(p=>Math.abs(p.x-x)<=p.width/2 && Math.abs(p.z-z)<=p.depth/2 &&
    (!p.points||pointInPolygon(x-p.x,z-p.z,p.points)));
  const exits:number[]=[];
  for(let j=1;j<nz-1;j++)for(let i=1;i<nx-1;i++){
    const x=x0+(i-.5)*step,z=z0+(j-.5)*step;
    if(!inside(x-.67,z-.67)||!inside(x+.67,z-.67)||!inside(x-.67,z+.67)||!inside(x+.67,z+.67))continue;
    if(above?.stairs?.some(({from:a,to:b})=>Math.abs(x-(a[0]+b[0])/2)<Math.abs(b[0]-a[0])/2+1.92 &&
      Math.abs(z-(a[2]+b[2])/2)<Math.abs(b[2]-a[2])/2+1.92))continue;
    const index=i+j*nx;
    cells[index]=1;
    if((floor.stairs??[floor]).some(({to})=>Math.hypot(x-to[0],z-to[2])<1.8))exits.push(index);
  }
  const visited=new Uint8Array(cells.length);
  function reach(){
    visited.fill(0);
    let size=0;
    function visit(index:number){
      if(cells[index]&&!visited[index]){
        visited[index]=1;
        queue[size++]=index;
      }
    }
    exits.forEach(visit);
    for(let head=0;head<size;head++){
      const i=queue[head];
      visit(i-1);visit(i+1);visit(i-nx);visit(i+nx);
    }
    return size;
  }
  let count=reach();
  // A reroute must still reach every departure. Preserve the first path as
  // a fallback if the coarser collision proxy cannot see a particular gate.
  const gates=(above?.stairs??[]).map(({from:a,to:b})=>{
    const x=a[0]-1.25*Math.sign(b[0]-a[0]),z=a[2]-1.25*Math.sign(b[2]-a[2]);
    const targets:number[]=[];
    for(let n=0;n<count;n++){
      const i=queue[n];
      if(Math.hypot(x0+(i%nx-.5)*step-x,z0+(Math.floor(i/nx)-.5)*step-z)<.86)targets.push(i);
    }
    return targets;
  });
  const fixed=!count||gates.some(group=>!group.length);
  return (p:Footprint)=>{
    if(fixed && floor.access?.some(a=>Math.abs(a.x-p.x)<(a.width+p.w)/2 && Math.abs(a.z-p.z)<(a.depth+p.d)/2))return false;
    const trial:number[]=[],c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    const radius=Math.hypot(p.w/2+.56,p.d/2+.56);
    let used=0;
    for(let j=Math.max(1,Math.floor((p.z-radius-z0)/step));j<=Math.min(nz-2,Math.ceil((p.z+radius-z0)/step)+1);j++)
      for(let i=Math.max(1,Math.floor((p.x-radius-x0)/step));i<=Math.min(nx-2,Math.ceil((p.x+radius-x0)/step)+1);i++){
        const x=x0+(i-.5)*step-p.x,z=z0+(j-.5)*step-p.z,index=i+j*nx;
        if(!cells[index]||Math.abs(c*x-s*z)>p.w/2+.56||Math.abs(s*x+c*z)>p.d/2+.56)continue;
        used+=visited[index];
        trial.push(index);
        cells[index]=0;
      }
    const left=reach();
    if((count-used-left)*step*step>6 || gates.some(g=>g.length && !g.some(i=>visited[i]))){
      for(const index of trial)cells[index]=1;
      reach();
      return false;
    }
    count=left;
    return true;
  };
}

// Separating axes of both furniture footprints. Fixed-size padding alone
// should never stop a small prop on a different level from being placed.
export function upperOverlap(a:Footprint,b:Footprint){
  if(Math.abs(a.y-b.y)>.12)return false;
  function separated(p:Footprint,q:Footprint){
    const c=Math.cos(p.yaw),s=Math.sin(p.yaw),dx=q.x-p.x,dz=q.z-p.z;
    const u=Math.abs(Math.cos(q.yaw-p.yaw)),v=Math.abs(Math.sin(q.yaw-p.yaw));
    return 2*Math.abs(c*dx-s*dz)>=p.w+q.w*u+q.d*v+.06 ||
      2*Math.abs(s*dx+c*dz)>=p.d+q.d*u+q.w*v+.06;
  }
  return !separated(a,b) && !separated(b,a);
}

// A repeatable roof module spans one axis. Fit its ends to the wall centres
// and stretch only the pitch of the repeated bays, never the height of the arch.
export function roofBays(room:MapRoom,dims:Vec3,count?:number) {
  const [w,h,d]=room.size,[x,y,z]=room.position,t=room.wallThickness;
  const span=Math.max(dims[0],dims[2]),pitch=Math.min(dims[0],dims[2]);
  if (room.cuts?.length || pitch<.25 || span<pitch*1.5 || h-dims[1]<3) return [];
  const alongX=Math.abs(span-d)<Math.abs(span-w);
  const across=(alongX?d:w)-t,length=(alongX?w:d)-t;
  if (Math.abs(across/span-1)>.2) return [];
  const n=count??Math.max(1,Math.round(length/(pitch*1.65)));
  if (!Number.isInteger(n) || n<1 || n>20 || length/n>pitch*2.65 || length/n<pitch*.75) return [];
  const alongLocalX=dims[0]<dims[2];
  const dimensions:Vec3=alongLocalX?[length/n,dims[1],across]:[across,dims[1],length/n];
  return Array.from({length:n},(_,i)=>{
    const s=((i+.5)/n-.5)*length;
    const position:Vec3=[x+(alongX?s:0),y+h-t-dims[1]-.1,z+(alongX?0:s)];
    return {position,dimensions,rotationY:alongX===alongLocalX?0:Math.PI/2};
  });
}
