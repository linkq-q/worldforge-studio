import type { MapRoom } from '../shared/map';
import type { ProceduralRug } from '../shared/interiorArtDirection';
import { rugPresets } from '../shared/rugDesign';
import { roomContainsPoint } from '../shared/roomOutline';
import type { Vec3 } from '../shared/protocol';

type Deck = {x:number; y:number; z:number; width:number; depth:number; from:Vec3; to:Vec3};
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
export function upperPoint(floors:Deck[], level:number, u:number, v:number):Vec3|undefined {
  const f=floors[level-2];
  if(!f || ![u,v].every(n=>Number.isFinite(n) && n>=0 && n<=1))return;
  return [f.x+(u-.5)*(f.width-2),f.y,f.z+(v-.5)*(f.depth-2)];
}

export function tierConflict(floors:Deck[], [x,y,z]:Vec3, [w,h,d]:Vec3, rotation:number) {
  const c=Math.abs(Math.cos(rotation)),s=Math.abs(Math.sin(rotation));
  const dx=(w*c+d*s)/2,dz=(w*s+d*c)/2;
  const tier=floors.find(f=>Math.abs(f.y-y)<.12);
  if(tier && (Math.abs(x-tier.x)+dx>tier.width/2-.12 || Math.abs(z-tier.z)+dz>tier.depth/2-.12))
    return '超出楼板';
  for(const f of floors){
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
