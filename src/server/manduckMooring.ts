import { getMapObjectVisualAabbs, sampleTerrainHeight, terrainPointAt, type EditableMap, type MapWaterBody } from '../shared/map';
import { inspectModelSpace } from '../shared/modelBounds';
import { mapGuidePolyline } from '../shared/mapGuide';
import { applyMapOperations, type MapOperation } from '../shared/mapOperations';
import {
  riverPathSamples, sampleRiverProfile, waterBoundaryContainsPoint, waterBoundaryDistance, waterBoundaryPoints,
  waterSurfaceLevelAt
} from '../shared/mapWater';
import type { ManduckPlan } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import { crossesFloorBox } from './manduckFurnish';

type Point = [number, number];
type Contact = 'float' | 'bank';
export interface MooringPlacement {
  referenceId: string;
  assetId: string | null;
  name: string;
  contact?: Contact;
  waterId?: string;
  designGroupId?: string;
  fitToDimensions?: boolean;
  position: Vec3;
  rotationY: number;
  scale: Vec3;
  size: Vec3;
  heightMode: 'fixed' | 'terrain';
  foundation?: {width: number; depth: number};
  bridgeWaterId?: string;
  attachment?: {parentId: string};
  connection?: unknown;
  assemblyId?: string;
}
type Change = Pick<MooringPlacement, 'referenceId' | 'position' | 'rotationY'>;
type Diagnostic = {referenceId: string; contact: Contact; waterId?: string; repaired: boolean; message: string};
type Rect = {x: number; z: number; dx: number; dz: number; yaw: number};
const margin = .28;
const face = (x:number,z:number,dx:number,dz:number,yaw=0):Rect=>({x,z,dx,dz,yaw});
const expand = (b:Rect,p:number)=>({...b,dx:b.dx+p,dz:b.dz+p});
function local(b:Rect,[x,z]:Point):Point {
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw);
  return [(x-b.x)*c-(z-b.z)*s,(z-b.z)*c+(x-b.x)*s];
}
function world(b:Rect,u:number,v:number):Point {
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw);
  return [b.x+u*c+v*s,b.z+v*c-u*s];
}
function inside(b:Rect,p:Point) {
  const [x,z]=local(b,p);
  return Math.abs(x)<=b.dx+1e-6 && Math.abs(z)<=b.dz+1e-6;
}
function corners(b:Rect) {
  return [world(b,b.dx,b.dz),world(b,-b.dx,b.dz),world(b,-b.dx,-b.dz),world(b,b.dx,-b.dz)];
}
function overlaps(a:Rect,b:Rect) {
  const c=Math.abs(Math.cos(a.yaw-b.yaw)),s=Math.abs(Math.sin(a.yaw-b.yaw));
  const axis=(p:Rect,q:Rect)=>{
    const [x,z]=local(p,[q.x,q.z]);
    return Math.abs(x)<p.dx+q.dx*c+q.dz*s && Math.abs(z)<p.dz+q.dz*c+q.dx*s;
  };
  return axis(a,b)&&axis(b,a);
}
function crosses(box:Rect,a:Point,b:Point) {
  return crossesFloorBox(0,0,box.dx,box.dz,local(box,a),local(box,b));
}
function hullFits(b:Rect,edge:Point[]) {
  return waterBoundaryContainsPoint(edge,b.x,b.z) &&
    !edge.some((p,i)=>crosses(b,p,edge[(i+1)%edge.length]));
}
function identify(p:Pick<MooringPlacement,'contact'|'name'>,asset?:string):Contact|undefined {
  if(p.contact==='float') return p.contact;
  const names=[p.name,asset??''].map(s=>s.trim().replace(/[ _#-]*\d+$/,''));
  if(names.some(s=>/玩具|模型|仪器|零件|配件|装船|船厂|船坞|船桨|划桨|洒水车|运水车|消防水车|toy|miniature|model|instrument|shipyard|paddle|boat\s*house/i.test(s)))return;
  if(names.some(s=>/(?:船|舢板|独木舟|竹筏|木筏|游艇|汽艇|皮划艇|渡轮|邮轮|游轮|帆舟|渔舟|乌篷舟)$|\b(?:boat|sailboat|ship|canoe|raft|ferry|barge|sampan|yacht|kayak)$/i.test(s)))return 'float';
  if(names.some(s=>/(?:水车|水轮磨坊|水车磨坊|水轮坊|水磨坊|水轮机|引水轮|水轮)$|\bwater[ -]?(?:mill|wheel)$/i.test(s)))return 'bank';
}
function heading(w:MapWaterBody,b:Rect,edge:Point[]) {
  if(w.type==='ocean')return b.yaw;
  let dir:Point=[1,0],best=Infinity;
  if(w.type==='river') dir=sampleRiverProfile(b.x,b.z,riverPathSamples(w)).direction;
  else {
    for(const [i,a] of edge.entries()){
      const c=edge[(i+1)%edge.length],x=c[0]-a[0],z=c[1]-a[1];
      const t=Math.max(0,Math.min(1,((b.x-a[0])*x+(b.z-a[1])*z)/(x*x+z*z||1)));
      const d=Math.hypot(a[0]+t*x-b.x,a[1]+t*z-b.z);
      if(d<best){best=d;dir=[x,z];}
    }
    if(best>Math.max(b.dx,b.dz))return b.yaw;
  }
  const yaw=-Math.atan2(dir[1],dir[0])+(b.dx<b.dz?Math.PI/2:0);
  const aligned=yaw+Math.round((b.yaw-yaw)/Math.PI)*Math.PI;
  return w.type==='lake'&&Math.abs(aligned-b.yaw)<.2?b.yaw:aligned;
}

// Keep the rendered boundary outside this berth. Editing the original lake
// controls directly also shifts unrelated banks through their global noise.
function clipped(edge:Point[],map:EditableMap) {
  // Persisted water clamps coordinates. Insert the true intersections first
  // so an overhanging procedural shoreline does not move its neighbours.
  for(const axis of [0,1])for(const sign of [-1,1]){
    const limit=map.box.size[axis*2]/2;
    const kept:Point[]=[];
    for(const [i,p] of edge.entries()){
      const q=edge[(i+1)%edge.length];
      const insideP=p[axis]*sign<=limit;
      if(insideP)kept.push(p);
      if(insideP!==(q[axis]*sign<=limit)){
        const t=(sign*limit-p[axis])/(q[axis]-p[axis]);
        kept.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
      }
    }
    edge=kept;
  }
  return edge;
}

function widen(w:MapWaterBody,edge:Point[],box:Rect,map:EditableMap):MapOperation|undefined {
  if(w.type==='ocean'||w.carveTerrain===false||w.bankHeight!==undefined||
    !waterBoundaryContainsPoint(edge,box.x,box.z))return;
  const berth=box.dx>=box.dz?box:face(box.x,box.z,box.dz,box.dx,box.yaw-Math.PI/2);
  const reach=berth.dx+.08;
  const points:Point[]=[],widths:number[]=[],levels:number[]=[];
  const stream=w.type==='river'?riverPathSamples(w):undefined;
  const line=stream?.map(t=>t.point)??clipped(edge,map);
  for(let i=0;i<line.length;i++){
    const a=line[i],b=line[(i+1)%line.length], [x,z]=local(berth,a), [u,v]=local(berth,b);
    const cuts=[0];
    if((!stream||i+1<line.length) && (stream||crosses(expand(berth,.1),a,b))){
      for(const at of [-reach-.65,-reach,reach,reach+.65]){
        const t=(at-x)/(u-x);
        if(t>1e-6&&t<1-1e-6)cuts.push(t);
      }
    }
    for(const t of cuts.sort((a,b)=>a-b)){
      const s=x+t*(u-x),h=z+t*(v-z),inBerth=Math.abs(s)<=reach+1e-6;
      const p:Point=t?[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]:a;
      if(stream){
        const left=stream[i],right=stream[i+1]??left;
        const width=left.width+t*(right.width-left.width);
        const target=inBerth?Math.max(width,2*(berth.dz+.04+Math.abs(h))):width;
        if(target-width>3)return;
        points.push(p);
        widths.push(target);
        levels.push(left.level+t*(right.level-left.level));
      } else if(inBerth&&Math.abs(h)<berth.dz+.04) {
        if(berth.dz-Math.abs(h)>1.5)return;
        const [nx,nz]=world(berth,s,Math.sign(h||1)*(berth.dz+.04));
        const [mx,,mz]=map.box.size;
        points.push([Math.max(-mx/2,Math.min(mx/2,nx)),Math.max(-mz/2,Math.min(mz/2,nz))]);
      } else points.push(p);
    }
  }
  if(points.length>64||points.length<(stream?2:3))return;
  return {type:'water.update',waterId:w.id,patch:{
    points,shorelineSmoothness:0,shorelineIrregularity:0,...(stream?{levels,widths}:{})
  }};
}

function samples(b:Rect) {
  const positions:Point[]=[];
  const nx=Math.max(1,Math.ceil(b.dx*6)),nz=Math.max(1,Math.ceil(b.dz*6));
  for(let i=0;i<=nx;i++)for(let j=0;j<=nz;j++)positions.push(world(b,b.dx*(2*i/nx-1),b.dz*(2*j/nz-1)));
  return positions;
}
function waterTest(map:EditableMap,w:MapWaterBody,edge:Point[]) {
  const stream=w.type==='river'?riverPathSamples(w):undefined;
  const level=(x:number,z:number)=>waterSurfaceLevelAt(w,x,z,stream);
  const wet=([x,z]:Point)=>sampleTerrainHeight(map,x,z)<=level(x,z)-.04&&
    (w.type==='ocean'||waterBoundaryContainsPoint(edge,x,z));
  return {level,wet};
}

// Terrace levels round a smooth bed up to the next half-metre. Recess only
// submerged grid vertices under the hull, never a dry bank or a distant cell.
function lowerBed(map:EditableMap,w:MapWaterBody,edge:Point[],b:Rect) {
  const ops:MapOperation[]=[];
  if(w.type==='ocean'||w.carveTerrain===false||w.bankHeight!==undefined)return ops;
  const {resolutionX:nx,resolutionZ:nz}=map.terrain;
  const sx=map.box.size[0]/(nx-1),sz=map.box.size[2]/(nz-1);
  const {level}=waterTest(map,w,edge);
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const point=terrainPointAt(map,i,j),[x,y,z]=point;
    if(!overlaps(b,face(x,z,.85*sx,.85*sz))||
      !(waterBoundaryContainsPoint(edge,x,z)||waterBoundaryDistance(edge,x,z)<1e-6))continue;
    const surface=level(x,z);
    if(sampleTerrainHeight(map,x,z)<=surface-.04)continue;
    const targetHeight=map.terrain.style==='terrace'?Math.floor(surface-.55)+.5:surface-.16;
    if(targetHeight>=y||y-targetHeight>1.6)continue;
    ops.push({type:'terrain.brush',mode:'flatten',point,size:.15,strength:1,targetHeight});
  }
  return ops.length<=48?ops:[];
}

type Free = (b:Rect)=>boolean;
function safeEffects(map:EditableMap,next:EditableMap,old:Point[],edge:Point[],free:Free) {
  // Sample the changed bank, not the entire bounding box of a long waterway.
  if(old!==edge) for(const [line,other] of [[old,edge],[edge,old]]){
    for(const [i,a] of line.entries()){
      const b=line[(i+1)%line.length],n=Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/.15);
      for(let j=0;j<n;j++){
        const x=a[0]+(b[0]-a[0])*j/n,z=a[1]+(b[1]-a[1])*j/n;
        if(Math.abs(x)>=map.box.size[0]/2-1e-6||Math.abs(z)>=map.box.size[2]/2-1e-6)continue;
        if(waterBoundaryDistance(other,x,z)<.001)continue;
        if(line===old&&!waterBoundaryContainsPoint(other,x,z))return false;
        if(!free(face(x,z,Math.min(.08,map.box.size[0]/2-Math.abs(x)),Math.min(.08,map.box.size[2]/2-Math.abs(z)))))return false;
      }
    }
  }
  const {resolutionX:nx,resolutionZ:nz,heights}=map.terrain;
  const sx=map.box.size[0]/(nx-1),sz=map.box.size[2]/(nz-1);
  for(let i=0;i<heights.length;i++){
    if(Math.abs(heights[i]-next.terrain.heights[i])<1e-5)continue;
    const [x,,z]=terrainPointAt(map,i%nx,Math.floor(i/nx));
    if(map.terrain.style==='terrace'&&sampleTerrainHeight(map,x,z)===sampleTerrainHeight(next,x,z))continue;
    const dx=Math.min(sx/2,map.box.size[0]/2-Math.abs(x)),dz=Math.min(sz/2,map.box.size[2]/2-Math.abs(z));
    if(!free(face(x,z,dx,dz)))return false;
  }
  return true;
}

// A wheel can sit well above the support feet. Use the floor-aligned mesh
// bounds, including parent transforms, rather than the host's bounding box.
function wheelParts(model:unknown,p:MooringPlacement) {
  const nodes=(model as {nodes?:{id:string;name?:string;parent?:string}[]})?.nodes;
  if(!Array.isArray(nodes)||nodes.some(n=>!n||typeof n.id!=='string'))return;
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const parts=inspectModelSpace(model).parts.map(part=>{
    let node=part.nodeId?byId.get(part.nodeId):undefined;
    let blade=false;
    for(let k=0;node&&k<nodes.length;k++){
      if(/水轮|轮叶|轮缘|叶斗|桨轮|wheel|paddle|bucket|rim/i.test(node.id+' '+(node.name??''))){blade=true;break;}
      node=node.parent?byId.get(node.parent):undefined;
    }
    const size=(axis:number)=>p.scale[axis]*p.size[axis];
    const a=part.min.map((n,i)=>n*size(i)),b=part.max.map((n,i)=>n*size(i));
    const center:Point=[(a[0]+b[0])/2,(a[2]+b[2])/2];
    return {blade,low:Math.min(a[1],b[1]),high:Math.max(a[1],b[1]),center,
      points:samples(face(...center,Math.abs(a[0]-b[0])/2,Math.abs(a[2]-b[2])/2))};
  }).sort((a,b)=>a.low-b.low);
  if(!parts.length||!parts.some(t=>t.blade))return;
  return parts;
}

function bankCheck(map:EditableMap,w:MapWaterBody,edge:Point[],zone:Rect,p:MooringPlacement,
  parts:NonNullable<ReturnType<typeof wheelParts>>) {
  const {wet,level}=waterTest(map,w,edge);
  const foot=parts.find(t=>!t.blade&&t.low<.08);
  const ceiling=parts.reduce((top,t)=>Math.max(top,t.high),0);
  const bladeBottom=parts.find(t=>t.blade)!.low;
  const publishedY=p.heightMode==='terrain'?sampleTerrainHeight(map,p.position[0],p.position[2]):p.position[1];
  const gap=publishedY+bladeBottom-level(p.position[0],p.position[2]);
  function match(b:Rect) {
    const footAt=foot?world(b,...foot.center):[b.x,b.z] as Point;
    if(!inside(zone,footAt)||wet(footAt))return;
    const y=sampleTerrainHeight(map,...footAt)-(foot?.low??0);
    if(y+ceiling>map.box.size[1]+1e-5)return;
    if(w.type!=='river'||w.levels?.every(v=>v===w.level)){
      if(y+bladeBottom>w.level+.015)return;
    }
    let contact=false;
    for(const part of parts){
      for(const at of part.points){
        const q=world(b,...at);
        const under=sampleTerrainHeight(map,...q);
        if(under>y+part.low+.015)return;
        if(!inside(zone,q)&&(!part.blade||!p.waterId||!p.designGroupId||!wet(q)))return;
        if(part.blade&&!contact&&y+part.low<=level(...q)+.015&&y+part.high>=level(...q)&&wet(q))contact=true;
      }
    }
    if(contact)return y;
  }
  return {gap,match,publishedY};
}

// A modelled hull has real bottom thickness. Float the broad bottom plate
// slightly below the waterline, leaving the deck and gunwales above it.
type Hull = {draft:number; bottom?:Point[]};
function hullDraft(model:unknown,p:MooringPlacement,b:Rect):Hull {
  if(!model)return {draft:0};
  const feet=inspectModelSpace(model).parts.filter(t=>t.min[1]<.03).map(t=>({
    part:t,
    area:(t.max[0]-t.min[0])*(t.max[2]-t.min[2])*Math.abs(p.scale[0]*p.size[0]*p.scale[2]*p.size[2]),
    height:(t.max[1]-t.min[1])*Math.abs(p.scale[1]*p.size[1])
  })).sort((a,b)=>b.area-a.area);
  const foot=feet[0];
  if (!foot || foot.area<=b.dx*b.dz*.6) return {draft:0};
  const draft=Math.min(.18,foot.height*.5);
  // Only a broad, single base establishes where the upturned ends leave the water.
  if (feet.length!==1 || draft<.12) return {draft};
  const {min,max}=foot.part;
  const sx=p.scale[0]*p.size[0], sz=p.scale[2]*p.size[2];
  const bottom=samples(face((min[0]+max[0])*sx/2,(min[2]+max[2])*sz/2,
    Math.abs((max[0]-min[0])*sx)/2,Math.abs((max[2]-min[2])*sz)/2));
  return {draft,bottom};
}

// Last resort for a real wheel with an explicit paired river. Only the low
// frame gets a shallow footing. Never move an assembled mill to the riverbed.
function fitRiverWheel(map:EditableMap,w:MapWaterBody,edge:Point[],b:Rect,
  parts:NonNullable<ReturnType<typeof wheelParts>>,free:Free,allowed:(point:Point)=>boolean) {
  const blade=parts.find(t=>t.blade)!;
  const feet=parts.filter(t=>!t.blade&&t.low<.08);
  const height=Math.max(...parts.map(t=>t.high));
  if(!feet.length||blade.low>.85||height<2||!free(expand(b,.12)))return;
  const {wet,level}=waterTest(map,w,edge);
  const surface=level(b.x,b.z);
  const terrace=map.terrain.style==='terrace';
  const target=surface-blade.low-.09;
  const y=terrace?Math.floor(target-.5)+.5:target;
  if(surface-y>Math.min(1.05,height*.24)||y+height>map.box.size[1])return;
  // Stay on the original shore. The low blade itself must be over wet
  // water, and the whole installation must not drift into mid-channel.
  const footprint=samples(b);
  if(!footprint.some(t=>!wet(t))||!footprint.every(allowed)||
    !blade.points.some(q=>wet(world(b,...q))))return;
  const {resolutionX:nx,resolutionZ:nz}=map.terrain;
  const [width,,depth]=map.box.size;
  const vertices=new Map<number,number>();
  for(const part of parts) {
    if(part.low>surface-y+.1)break;
    for(const point of part.points){
      const [x,z]=world(b,...point);
      const i=(x/width+.5)*(nx-1),j=(z/depth+.5)*(nz-1);
      const desired=part.low<.08?y:terrace?Math.floor(y+part.low-.5)+.5:y+part.low-.02;
      const add=(index:number)=>vertices.set(index,Math.min(vertices.get(index)??Infinity,desired));
      if(terrace)add(Math.round(j)*nx+Math.round(i));
      else for(const u of [Math.floor(i),Math.ceil(i)])for(const v of [Math.floor(j),Math.ceil(j)])add(v*nx+u);
    }
  }
  const ops:MapOperation[]=[];
  let maxDrop=0;
  for(const [index,desired] of vertices){
    const point=terrainPointAt(map,index%nx,Math.floor(index/nx));
    const [x,raw,z]=point;
    const under=sampleTerrainHeight(map,x,z);
    if(under<=desired+.002)continue;
    // Only change the small bank patch under the frame. Never raise a dry
    // dyke through the water, excavate inland or fill the deep channel.
    if(!allowed([x,z])||Math.abs(under-desired)>(terrace?2:1.6)||Math.abs(raw-desired)>1.65||
        (!wet([x,z])&&waterBoundaryDistance(edge,x,z)>2+Math.min(.6,width/(nx-1))))return;
    maxDrop=Math.max(maxDrop,under-desired);
    ops.push({type:'terrain.brush',mode:'flatten',point,size:.15,strength:1,targetHeight:desired});
  }
  if(ops.length>48)return;
  const next=ops.length?applyMapOperations(map,ops):map;
  if(ops.length&&!safeEffects(map,next,edge,edge,free))return;
  const after=waterTest(next,w,edge);
  let immersed=0;
  for(const part of parts)for(const point of part.points) {
    const q=world(b,...point);
    const gap=y+part.low-sampleTerrainHeight(next,...q);
    if(gap<-.015)return;
    if(part.blade&&after.wet(q))immersed=Math.max(immersed,after.level(...q)-y-part.low);
  }
  for(const foot of feet){
    const support=(point:Point)=>y+foot.low-sampleTerrainHeight(next,...world(b,...point));
    if(support(foot.center)>.04||foot.points.filter(q=>support(q)<=.08).length<foot.points.length*.65)return;
  }
  if(immersed<.05||immersed>.48)return;
  return {map:next,ops,y,immersed,maxDrop};
}

function tryFit(map:EditableMap,w:MapWaterBody,edge:Point[],b:Rect,contact:Contact,free:Free,adjust:boolean,wheel?:ReturnType<typeof bankCheck>,hull?:Hull) {
  const draft=hull?.draft??0;
  if(!free(expand(b,contact==='float'?margin:.12)))return;
  const {x,z}=b;
  if(contact==='bank'){
    if(wheel){
      const y=wheel.match(b);
      if(y===undefined)return;
      return {map,ops:[] as MapOperation[],y};
    }
    const {wet,level}=waterTest(map,w,edge),ground=sampleTerrainHeight(map,x,z);
    if(wet([x,z])||(w.type!=='ocean'&&waterBoundaryContainsPoint(edge,x,z))||Math.abs(ground-level(x,z))>1.2)return;
    const points=samples(b),contacts=points.filter(wet).length;
    if(contacts<2||contacts>points.length*.4)return;
    return {map,ops:[] as MapOperation[],y:ground};
  }
  const rim=expand(b,margin);
  const interior=samples(b);
  const inWater=(surface:EditableMap,body:MapWaterBody,boundary:Point[])=>{
    const {wet,level}=waterTest(surface,body,boundary),y=level(x,z);
    const bottom=body.type==='river' && hull?.bottom;
    if (bottom && !bottom.every(([u,v])=>Math.abs(level(...world(b,u,v))-y)<=.12)) return false;
    // The keel is shorter than a sampan's deck. Still test the full clearance
    // envelope against the banks, dry land, steep gradients and submerged bed.
    return interior.every(p=>wet(p)&&Math.abs(level(...p)-y)<=(bottom ? .18 : .12)&&sampleTerrainHeight(surface,...p)<=y-draft-.03)&&
      (body.type==='ocean'?samples(rim).every(wet):hullFits(rim,boundary));
  };
  const y=waterSurfaceLevelAt(w,x,z)-draft;
  if(inWater(map,w,edge))return {map,ops:[] as MapOperation[],y};
  if(!adjust||w.type==='ocean')return;
  // On a coarse terrace the last vertex below the hull may be on the far
  // side of a bank. Grow only toward the exposed edge, not into the quay.
  const wet=waterTest(map,w,edge).wet;
  const dry=interior.filter(p=>!wet(p));
  const alongX=b.dx>=b.dz;
  const side=Math.sign(dry.reduce((sum,p)=>sum+local(b,p)[alongX?1:0],0));
  const extraWidth=Math.min(.65,Math.max(map.box.size[0]/(map.terrain.resolutionX-1),map.box.size[2]/(map.terrain.resolutionZ-1))/2);
  for(const extra of [0,extraWidth]){
    const grow=expand(rim,extra);
    if(side&&extra){
      const offset=side*extra/2;
      [grow.x,grow.z]=world(rim,alongX?0:offset,alongX?offset:0);
      if(alongX)grow.dz-=extra/2;
      else grow.dx-=extra/2;
    }
    const op=hullFits(rim,edge)&&!extra?undefined:widen(w,edge,grow,map);
    if(!op&&(extra||!hullFits(rim,edge)))continue;
    const ops:MapOperation[]=op?[op]:[];
    let next=op?applyMapOperations(map,ops):map;
    const body=next.waterBodies.find(t=>t.id===w.id)!;
    const boundary=waterBoundaryPoints(body);
    if(!hullFits(rim,boundary))continue;
    if(!inWater(next,body,boundary)){
      const brush=lowerBed(next,body,boundary,b);
      if(!brush.length)continue;
      ops.push(...brush);
      next=applyMapOperations(next,brush);
    }
    if(inWater(next,body,boundary)&&safeEffects(map,next,edge,boundary,free))return {map:next,ops,y};
  }
}

function nearbyBerths({x,z}:Rect) {
  const sites:Point[]=[];
  for(let ring=1;ring<=12;ring++)for(let j=0;j<16;j++){
    sites.push([x+ring*.25*Math.cos(j*Math.PI/8),z+ring*.25*Math.sin(j*Math.PI/8)]);
  }
  return sites;
}

export function solveManduckMooring(
  map: EditableMap,
  placements: readonly MooringPlacement[],
  plan: Pick<ManduckPlan,'zones'|'clear'>,
  dimensionsOf: (assetId:string,p:MooringPlacement)=>readonly number[] | undefined,
  assetName?: (assetId:string)=>string | undefined,
  assetModel?: (assetId:string)=>unknown
) {
  const operations:MapOperation[]=[],changes:Change[]=[],diagnostics:Diagnostic[]=[];
  const result={operations,changes,diagnostics};
  if(map.sceneMode!=='outdoor')return result;
  const contacts=placements.map(p=>p.assetId&&!p.foundation&&!p.attachment&&!p.bridgeWaterId&&!p.connection&&
    !p.assemblyId?identify(p,assetName?.(p.assetId)):undefined);
  if(!contacts.some(Boolean))return result;
  const rects=placements.map(p=>{
    const dim=p.assetId?dimensionsOf(p.assetId,p):undefined;
    const dx=(p.foundation?.width??Math.abs((dim?.[0]??1)*p.scale[0]*p.size[0]))/2;
    const dz=(p.foundation?.depth??Math.abs((dim?.[2]??1)*p.scale[2]*p.size[2]))/2;
    return face(p.position[0],p.position[2],dx,dz,p.rotationY);
  });
  const field=face(0,0,map.box.size[0]/2,map.box.size[2]/2);
  const zones=plan.zones.map(z=>({...face(z.x,z.z,z.width/2,z.depth/2),id:z.id}));
  const protect=[
    ...zones.filter(z=>plan.clear?.includes(z.id)),
    ...map.spawnPoints.map(([x,,z])=>face(x,z,1,1)),
    ...getMapObjectVisualAabbs(map).map(({min,max})=>face((min[0]+max[0])/2,(min[2]+max[2])/2,(max[0]-min[0])/2,(max[2]-min[2])/2))
  ];
  const roads=map.guides.map(g=>({points:mapGuidePolyline(g,512),radius:g.width/2}));
  for(const [i,p] of placements.entries()){
    const contact=contacts[i];
    if(!contact)continue;
    const {referenceId}=p,original=rects[i],center:Point=[original.x,original.z];
    const zone=zones.find(z=>p.designGroupId?z.id===p.designGroupId:inside(z,center));
    const fail=(reason:string)=>diagnostics.push({referenceId,contact,waterId:p.waterId,repaired:false,message:p.name+'：'+reason+'，保留原位。'});
    if(!zone||plan.clear?.includes(zone.id)){fail('缺少可调整的同区空间');continue;}
    if(!dimensionsOf(p.assetId!,p)||!(original.dx>0&&original.dz>0)||placements.some(t=>t.attachment?.parentId===referenceId)){
      fail('尺寸未知或存在关联摆件');continue;
    }
    const model=assetModel?.(p.assetId!)??map.assets?.find(a=>a.id===p.assetId)?.modelJson;
    const parts=contact==='bank'?wheelParts(model,p):undefined;
    const hull=contact==='float'?hullDraft(model,p,original):undefined;
    // Some briefs allocate only the dry land. The adjacent unnamed channel
    // belongs to the explicit water pairing, never to a different land zone.
    const body=p.waterId&&p.designGroupId?map.waterBodies.find(w=>w.id===p.waterId&&w.type!=='ocean'):undefined;
    const river=body?.type==='river'?body:undefined;
    const edge=body&&waterBoundaryPoints(body);
    const actual=zones.find(z=>inside(z,center));
    const paired=!!(edge&&waterBoundaryContainsPoint(edge,...center)&&
      edge.some((q,i)=>crosses(expand(zone,1),q,edge[(i+1)%edge.length])));
    const openBerth=contact==='float'&&paired&&!actual;
    const riverWheel=!!river&&!!parts&&paired&&!!actual&&!plan.clear?.includes(actual.id);
    const unassigned=(t:Point)=>!zones.some(z=>inside(z,t));
    const overhang=!inside(zone,center);
    const mismatch=overhang&&actual?'原标记 '+zone.id+'，实际位于 '+actual.id+'，保留实际分区，':'';
    if(overhang&&river&&!openBerth&&!riverWheel){fail(mismatch+'原位不在允许调整的配对河区');continue;}
    if(overhang&&!openBerth&&!riverWheel&&!(parts&&p.designGroupId&&p.waterId&&inside(expand(zone,1),center)&&overlaps(zone,original))){
      fail('缺少可调整的同区空间');continue;
    }
    const free=(b:Rect,except=-1)=>corners(b).every(t=>inside(field,t)&&(parts||inside(zone,t)||(openBerth&&unassigned(t)))) &&
      !protect.some(q=>overlaps(b,q))&&!rects.some((q,j)=>i!==j&&except!==j&&overlaps(b,q))&&
      !roads.some(({points,radius})=>points.some((a,k)=>k>0&&crosses(expand(b,radius),points[k-1],a)));
    const waters=map.waterBodies.filter(w=>!p.waterId||w.id===p.waterId).map(w=>{
      const edge=waterBoundaryPoints(w);
      const distance=w.type==='ocean'||waterBoundaryContainsPoint(edge,...center)?0:waterBoundaryDistance(edge,...center);
      return {w,edge,distance};
    }).sort((a,b)=>a.distance-b.distance);
    if(!waters.length){fail('没有匹配的水体');continue;}

    let placed=false,explanation='';
    search: for(const {w,edge,distance} of waters){
      if(distance>Math.hypot(original.dx,original.dz)+3)continue;
      const wheel=parts?bankCheck(map,w,edge,zone,p,parts):undefined;
      if(wheel&&wheel.gap>.015&&!explanation)explanation='原位轮叶最低点高于水面 '+wheel.gap.toFixed(2)+' 米，';
      if(overhang&&!openBerth&&!riverWheel){
        const {wet}=waterTest(map,w,edge),footprint=samples(original);
        if(!footprint.some(wet)||!footprint.some(q=>inside(zone,q)&&!wet(q)))continue;
        // A named river zone can extend a short distance beyond its visible shore.
        // Do not accept a centre in a different land district.
        if(zones.some(z=>z!==zone&&inside(z,center)&&!footprint.some(q=>inside(z,q)&&wet(q))))continue;
      }
      if(wheel&&parts&&river===w&&(!overhang||riverWheel)&&
          w.carveTerrain!==false&&w.bankHeight===undefined) {
        const profile=sampleRiverProfile(...center,riverPathSamples(w));
        const allowed=(q:Point)=>inside(zone,q)||(riverWheel&&inside(actual!,q))||
          (waterBoundaryContainsPoint(edge,...q)&&unassigned(q));
        const maxStep=wheel.gap>.015?60:0; // Re-check installed wheels without moving or cutting again.
        const bankFree=(b:Rect)=>free(b)&&!zones.some(z=>z!==zone&&z!==actual&&overlaps(b,z));
        for(let step=0;step<=maxStep;step++){
          const d=(step%2?1:-1)*Math.ceil(step/2)*.1;
          if(d>profile.distance)continue;
          const t=d/(profile.distance||1);
          const x=original.x+(profile.point[0]-original.x)*t,z=original.z+(profile.point[1]-original.z)*t;
          if(!inside(actual??zone,[x,z])||(overhang&&!waterBoundaryContainsPoint(edge,x,z)))continue;
          const b={...original,x,z};
          const fit=fitRiverWheel(map,w,edge,b,parts,bankFree,allowed);
          if(!fit||(wheel.gap<=.015&&(fit.ops.length||Math.abs(fit.y-wheel.publishedY)>.015)))continue;
          map=fit.map;
          operations.push(...fit.ops);
          changes.push({referenceId,position:[x,fit.y,z],rotationY:p.rotationY});
          rects[i]=b;
          const move=d?'沿原岸移动 '+Math.abs(d).toFixed(2)+' 米，保持朝向':'保持平面位置和朝向';
          const bank=fit.ops.length?'，局部下切 '+fit.ops.length+' 个岸床采样点，最大高差 '+fit.maxDrop.toFixed(2)+' 米':'';
          diagnostics.push({referenceId,contact,waterId:w.id,repaired:true,message:p.name+'：'+mismatch+move+
            '，浅水支架落地，轮缘入水 '+fit.immersed.toFixed(2)+' 米'+bank+'。'});
          placed=true;
          break search;
        }
      }
      if(overhang&&riverWheel&&actual!==zone)continue;
      const yaw=heading(w,original,edge);
      const angles=openBerth?[p.rotationY]:contact==='bank'?[p.rotationY,yaw,yaw+Math.PI/2,yaw+Math.PI,yaw-Math.PI/2]:w.type==='lake'?[p.rotationY,yaw]:[yaw];
      // Limit carving to the original berth or a single nearby river-axis
      // projection. Other local candidates may only use existing water.
      const sites:Point[]=[center];
      if(w.type==='river'&&contact==='float'){
        const profile=sampleRiverProfile(...center,riverPathSamples(w));
        if(profile.distance>.01&&profile.distance<=3)sites.push(profile.point);
      }
      const adjustable=sites.length;
      sites.push(...nearbyBerths(original));
      // A hull can take the only strip left between a pontoon and its fixed
      // quay. Prefer a spot leaving the next explicitly paired float room.
      // The preference never overrides the normal fit or modifies the shore.
      if (openBerth && w.type==='lake' && p.contact==='float' && p.heightMode==='terrain') {
        const next=placements.findIndex((t,j)=>j>i && contacts[j]==='float' && t.contact==='float' &&
          t.heightMode==='terrain' && t.waterId===w.id && t.designGroupId===p.designGroupId &&
          unassigned([rects[j].x,rects[j].z]) && overlaps(expand(original,margin),rects[j]));
        const t=placements[next], q=rects[next];
        if (t?.assetId && dimensionsOf(t.assetId,t) && !placements.some(k=>k.attachment?.parentId===t.referenceId) &&
          placements.some((k,j)=>k.foundation && overlaps(rects[j],expand(q,margin)))) {
          const model=assetModel?.(t.assetId)??map.assets?.find(a=>a.id===t.assetId)?.modelJson;
          const nextHull=hullDraft(model,t,q);
          const slot=nearbyBerths(q).map(([x,z])=>({...q,x,z})).find(b=>
            !zones.some(z=>overlaps(expand(b,margin),z)) && tryFit(map,w,edge,b,'float',box=>free(box,next),false,undefined,nextHull));
          if (slot) {
            const blocked=([x,z]:Point)=>Number(overlaps(expand(slot,margin),{...original,x,z}));
            sites.sort((a,b)=>blocked(a)-blocked(b));
          }
        }
      }
      for(const [index,[x,z]] of sites.entries()){
        const moved=Math.hypot(x-original.x,z-original.z);
        for(const rotationY of new Set(angles)){
          const b={...original,x,z,yaw:rotationY};
          const offBank=wheel&&!inside(zone,[x,z])?wheel:undefined;
          if(offBank&&(moved||rotationY!==p.rotationY))continue;
          if(openBerth&&(!unassigned([x,z])||zones.some(q=>overlaps(expand(b,margin),q))))continue;
          const fit=tryFit(map,w,edge,b,contact,free,index<adjustable&&!openBerth,wheel,hull);
          if(!fit||(offBank&&Math.abs(fit.y-offBank.publishedY)>.015))continue;
          map=fit.map;
          operations.push(...fit.ops);
          changes.push({referenceId,position:[x,fit.y,z],rotationY});
          rects[i]=b;
          const actions=[
            fit.ops.some(o=>o.type==='water.update')?'同区局部拓宽水面':'',
            fit.ops.some(o=>o.type==='terrain.brush')?'降低船下露出的水底':'',
            moved?'同区移动 '+moved.toFixed(2)+' 米':'',
            rotationY!==p.rotationY?'沿岸转向':'',
            openBerth?'明确绑定相邻未划区'+(w.type==='lake'?'湖泊':'河道')+'，保留陆地区界':'',
            contact==='float'?(hull?.draft?'核实船底及岸距，中心吃水 '+hull.draft.toFixed(2)+' 米':'核实整船及岸距，贴水面'):wheel?'轮叶接水，岸脚、地形与净空已核对':'轮坊落地，外沿接水，未识别独立轮叶'
          ];
          diagnostics.push({referenceId,contact,waterId:w.id,repaired:true,message:p.name+'：'+actions.filter(Boolean).join('，')+'。'});
          placed=true;
          break search;
        }
      }
    }
    if(!placed)fail(mismatch+(contact==='float'?'同区水面不足或与岸上保护区冲突':explanation+'附近没有同区可接水的安全岸位'));
  }
  return result;
}

/** Look only for a free neighbouring disguise, never a berth somewhere upstream. */
export function nearbyBoatSpace(map:EditableMap,floating?:ReadonlySet<string>) {
  const berths:{id:string; width?:number; length?:number; candidate?:Point}[]=[];
  if(!map.waterBodies.length)return berths;
  const assets=new Map(map.assets?.map(a=>[a.id,a]));
  const vessels=map.objects.filter(o=>o.visible && o.assetId && !o.foundation &&
    (floating?.has(o.id) || identify({name:o.name},assets.get(o.assetId)?.name)==='float'));
  if(!vessels.length)return berths;
  const bounds=getMapObjectVisualAabbs(map);
  const protectedBoxes=bounds.map(({min,max})=>face((min[0]+max[0])/2,(min[2]+max[2])/2,(max[0]-min[0])/2,(max[2]-min[2])/2));
  const field=face(0,0,map.box.size[0]/2,map.box.size[2]/2);
  const routes=map.guides.map(g=>({line:mapGuidePolyline(g,512),radius:g.width/2}));
  const free:Free=b=>corners(b).every(p=>inside(field,p))&&!protectedBoxes.some(q=>overlaps(q,b))&&
    !routes.some(r=>r.line.some((p,i)=>i>0&&crosses(expand(b,r.radius),p,r.line[i-1])));
  const waters=map.waterBodies.filter(w=>w.type!=='ocean').map(w=>({w,edge:waterBoundaryPoints(w)}));
  for(const o of vessels){
    const {position,rotation,scale,size}=o.transform;
    const body=waters.find(({edge})=>waterBoundaryContainsPoint(edge,position[0],position[2]));
    if(!body)continue;
    const candidate:typeof berths[number]={id:o.id};berths.push(candidate);
    const asset=assets.get(o.assetId!);
    if(o.parentId||rotation[0]||rotation[2]||!asset)continue;
    const space=inspectModelSpace(asset.modelJson);
    if(!space.parts.length||!space.localBounds)continue;
    const {min,max}=space.localBounds;
    const span=(i:number)=>Math.abs((max[i]-min[i])*size[i]*scale[i]);
    const dx=span(0)/2,dz=span(2)/2;
    if(!dx||!dz||Math.max(dx,dz)>Math.max(map.box.size[0],map.box.size[2])/2)continue;
    const width=2*Math.min(dx,dz),length=2*Math.max(dx,dz);
    Object.assign(candidate,{width,length});
    const original=face(position[0],position[2],dx,dz,rotation[1]);
    const hull=hullDraft(asset.modelJson,{name:o.name,assetId:o.assetId,position,rotationY:rotation[1],size,scale,referenceId:o.id,heightMode:o.heightMode??'fixed'},original);
    const {w,edge}=body;
    if(!tryFit(map,w,edge,original,'float',()=>true,false,undefined,hull))continue;
    search:for(const gap of [.45,.8,1.25])for(const n of [0,-.1,.1,-.2,.2])for(const sign of [-1,1]){
      const across=sign*(width+gap),along=length*n;
      const [x,z]=dx<dz?world(original,across,along):world(original,along,across);
      if(!tryFit(map,w,edge,{...original,x,z},'float',free,false,undefined,hull))continue;
      candidate.candidate=[x,z];
      break search;
    }
  }
  return berths;
}
