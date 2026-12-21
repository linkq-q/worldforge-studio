import { buildRoomShellSegments, createMapObject, getMapObjectAabbs, getMapObjectVisualAabbs, getRoomShellAabbs, getSpawnPoints,
  type EditableMap, type MapAsset, type MapObject } from '../shared/map';
import { foundationBoundary, foundationVisualSkinBox, normalizeMapFoundation } from '../shared/mapFoundation';
import { mapGuidePolyline } from '../shared/mapGuide';
import { pointInPolygon } from '../shared/mapLayout';
import { roomContainsPoint } from '../shared/roomOutline';
import { modelSideRailBoxes, type Aabb } from '../shared/modelBounds';
import { accessorySize, type StructureKit } from '../shared/structureKit';
import type { ManduckPlan } from '../shared/manduckPlan';
import { crossesFloorBox } from './manduckFurnish';
import { noStairs } from './manduckMobility';

type Point = [number,number];
type Rect = {x:number;z:number;dx:number;dz:number};
type Edge = {
  deck:MapObject; kit:StructureKit; ring:Point[]; len:number; y:number;
  tx:number; tz:number; nx:number; nz:number;
  at:(along:number,depth:number)=>Point;
  rect:(along:number,depth:number,width:number,length:number)=>Rect;
};

function edges(deck:MapObject,kit:StructureKit):Edge[] {
  const [x,y,z]=deck.transform.position;
  const ring=foundationBoundary(deck.foundation!).map(([a,b]):Point=>[x+a,z+b]);
  return ring.flatMap(([u,v],i)=>{
    const [p,q]=ring[(i+1)%ring.length], len=Math.hypot(p-u,q-v);
    // Only straight, axis-aligned runs. Never bridge an oblique cut or a curved return.
    if (len<2.7 || Math.min(Math.abs(p-u),Math.abs(q-v))>.0001) return [];
    const tx=(p-u)/len, tz=(q-v)/len;
    const sign=pointInPolygon((u+p)/2-.08*tz,(v+q)/2+.08*tx,ring)?1:-1;
    const nx=-tz*sign,nz=tx*sign;
    const at=(s:number,d:number):Point=>[u+tx*s+nx*d,v+tz*s+nz*d];
    const rect=(s:number,d:number,w:number,l:number):Rect=>{
      const [x,z]=at(s,d);
      return {x,z,dx:(Math.abs(tx)*w+Math.abs(nx)*l)/2,dz:(Math.abs(tz)*w+Math.abs(nz)*l)/2};
    };
    return [{deck,kit,ring,len,y,tx,tz,nx,nz,at,rect}];
  });
}
function crosses(r:Rect,line:Point[],gap=0) {
  return line.some((p,i)=>i>0 && crossesFloorBox(r.x,r.z,r.dx+gap,r.dz+gap,line[i-1],p));
}
function onPlate(r:Rect,ring:Point[]) {
  return pointInPolygon(r.x,r.z,ring) && !crosses(r,[...ring,ring[0]]);
}
function volume({x,z,dx,dz}:Rect,lo:number,hi:number):Aabb {
  return {min:[x-dx,lo,z-dz],max:[x+dx,hi,z+dz]};
}
function touches(a:Aabb,b:Aabb,margin:number) {
  return a.max[1]>b.min[1]+.001 && a.min[1]<b.max[1]-.001 &&
    a.max[0]+margin>b.min[0] && a.min[0]-margin<b.max[0] &&
    a.max[2]+margin>b.min[2] && a.min[2]-margin<b.max[2];
}
function fittedStairs(kit:StructureKit,width:number,rise:number,run:number,deck:MapObject) {
  const model=kit.parts.stairs!.modelJson;
  const rails=modelSideRailBoxes(model);
  if (!rails?.parts.length) return;
  const count=Math.min(24,Math.round(rise/.2)+1);
  const f=normalizeMapFoundation({shape:'rounded-rectangle',cornerRadius:0,width,depth:run,top:'steps',
    support:'solid',stepCount:count,stepHeight:rise/(count-1),slope:rise/run,thickness:.42,maxThickness:.42,
    walkSurface:'continuous',kit:kit.id,kitFinish:deck.foundation!.kitFinish,material:deck.foundation!.material});
  if (!f || !foundationVisualSkinBox(f,model)) return;
  const scale=width/(rails.bounds.max[0]-rails.bounds.min[0]);
  // Continuous treads retain real rail collisions. Keep a 1.3 m inner lane clear.
  const sides=new Set<number>();
  for (const part of rails.parts) for (const [x] of part) {
    if (Math.abs(x)*scale<.65) return;
    sides.add(Math.sign(x));
  }
  if (sides.size===2) return f;
}

// Two plates share a stair only across an actual walkable seam. The
// bounding boxes of two L-shaped galleries can overlap across empty air.
function adjacent(a:Edge,b:Edge) {
  if (Math.abs(a.y-b.y)>.04 || a.nx!==-b.nx || a.nz!==-b.nz) return false;
  const [x,z]=a.at(0,0);
  const [p,q]=b.at(0,0);
  if (Math.abs((p-x)*a.nx+(q-z)*a.nz)>.03) return false;
  const start=(p-x)*a.tx+(q-z)*a.tz, end=start+b.len*(a.tx*b.tx+a.tz*b.tz);
  return Math.min(a.len,Math.max(start,end))-Math.max(0,Math.min(start,end))>=1.3;
}
function galleryGroups(runs:Edge[]) {
  let left=[...runs];
  const groups:Edge[][]=[];
  while (left.length) {
    const group=[left.shift()!];
    for (const e of group) left=left.filter(other=>{
      if (other.deck!==e.deck && !adjacent(e,other)) return true;
      group.push(other);
      return false;
    });
    groups.push(group);
  }
  return groups;
}
function served(group:Edge[],flight:MapObject,floor:number) {
  const f=flight.foundation;
  if (!flight.visible || f?.top!=='steps' || flight.parentId || Math.abs(flight.transform.position[1]-floor)>.12) return false;
  const [x,y,z]=flight.transform.position,yaw=flight.transform.rotation[1]+f.slopeDirection;
  const high=y+(f.stepCount-1)*f.stepHeight;
  return group.some(e=>Math.abs(e.y-high)<.16 && [-.55,.55].every(s=>{
    const d=f.depth/2+.24;
    return pointInPolygon(x+d*Math.sin(yaw)+s*Math.cos(yaw),z+d*Math.cos(yaw)-s*Math.sin(yaw),e.ring);
  }));
}

/** Reserve the architectural stair before furnishing. Test the same clearances
 * against the real objects and resolved entrance before adding the assembly. */
export function manduckStructure(map:EditableMap,deckIds:string[],kits:StructureKit[],budget:number,
  plan:ManduckPlan,intent:string,phase?:'reserve'|'install') {
  const objects:MapObject[]=[],notes:string[]=[];
  const access:Aabb[]=[],unserved:string[]=[];
  const result={objects,notes,access,unserved},room=map.room;
  if (!room || map.sceneMode!=='indoor' || budget<=0 || !deckIds.length) return result;
  const floor=room.position[1],ceiling=floor+room.size[1]-room.wallThickness;
  const runs=map.objects.flatMap(deck=>{
    const f=deck.foundation, t=deck.transform;
    if (!deckIds.includes(deck.id) || !deck.visible || deck.parentId || deck.locked ||
        f?.support!=='deck' || f.top!=='level' || f.shape==='path' ||
        t.rotation.some(Boolean) || [...t.scale,...t.size].some(v=>v!==1)) return [];
    const kit=kits.find(k=>k.id===f.kit && k.parts.deck?.id===deck.assetId);
    if (!kit?.parts.deck || !kit.parts.stairs || t.position[1]-floor-f.thickness<2.6) return [];
    return edges(deck,kit);
  }).sort((a,b)=>Math.abs(b.tx)-Math.abs(a.tx)||b.len-a.len);
  if (!runs.length) return result;
  const zones=plan.zones;
  const lanes=map.guides.map(g=>({id:g.id,line:mapGuidePolyline(g),r:g.width/2}));
  const protectedBoxes=zones.filter(z=>plan.clear?.includes(z.id)).map(z=>
    volume({x:z.x,z:z.z,dx:z.width/2,dz:z.depth/2},z.y,z.y+2.2));
  for (const [x,,z] of getSpawnPoints(map)) protectedBoxes.push(volume({x,z,dx:1,dz:1},floor,floor+2.2));
  const plates=new Set(map.objects.filter(o=>o.foundation).map(o=>o.id));
  const blocks=[...getMapObjectVisualAabbs(map).filter(b=>!plates.has(b.objectId)),...getMapObjectAabbs(map)];
  const fixed:Aabb[]=[...getRoomShellAabbs(map),...protectedBoxes];
  const free=(r:Rect,lo:number,hi:number,id:string,margin=.08)=>{
    const v=volume(r,lo,hi);
    return !fixed.some(b=>touches(v,b,margin)) && !blocks.some(b=>b.objectId!==id && touches(v,b,margin));
  };
  const higher=(id:string,y:number)=>zones.find(z=>z.id===id&&Math.abs(z.y-y)<.1);
  const guides=plan.routes.filter(r=>r.kind==='cut').flatMap(r=>{
    const line=lanes.find(l=>l.id===r.id)?.line;
    const upper=zones.find(z=>(z.id===r.from||z.id===r.to)&&z.y>floor+2.4);
    return line && upper && (higher(r.from,floor)||higher(r.to,floor)) ? [{id:r.id,line,upper}] : [];
  });
  const passable=(g:typeof lanes[number],y:number)=>plan.routes.some(route=>
    g.id===route.id && zones.some(z=>(route.from===z.id || route.to===z.id)&&Math.abs(z.y-y)<.12));
  const [wx,wy,wz]=plan.watch;
  fixed.push(volume({x:wx,z:wz,dx:.65,dz:.65},wy,wy+2.2));
  if (!noStairs(intent)) for (const group of galleryGroups(runs)) {
    if (map.objects.some(o=>served(group,o,floor))) continue;
    const main=!!phase || group.some(e=>e.deck.foundation?.roomFloor);
    if (!main && !guides.length) continue;
    const before=objects.length;
    // Match the workshop's broad 3.72 m stair before trying smaller sizes.
    // A crossing in the plan is a preference. A safe landing is mandatory.
    const widths=main?[3.72,3.25,2.8,2.4]:[2.5,2.15];
    const choices=main?[1.72,1.52,1.35]:[1.91];
    flight: for (const w of widths) for (const slope of choices) {
      if (objects.length>=budget) break flight;
      const options:{e:Edge;s:number;rank:number;guide?:string}[]=[];
      for (const e of group) {
        const {len,at,y,tx,tz,nx,nz,rect}=e;
        const run=(y-floor)*slope, inset=w/2+.17;
        if (len<inset*2 || ceiling-y<2.2) continue;
        const [ax,az]=at(0,-run/2);
        for (const guide of guides) {
          if (Math.abs(guide.upper.y-y)>.1 || plan.clear?.includes(guide.upper.id)) continue;
          const axis=guide.line.map(([x,z])=>({s:(x-ax)*tx+(z-az)*tz,t:(x-ax)*nx+(z-az)*nz}));
          for (let i=1;i<axis.length;i++) {
            const a=axis[i-1],b=axis[i];
            if (a.t*b.t>0 || Math.abs(a.t-b.t)<.01) continue;
            const center=a.s+(b.s-a.s)*a.t/(a.t-b.t);
            for (let j=-8;j<=8;j++) {
              const s=center+j*.1;
              if (s<inset || s>len-inset) continue;
              if ([.25,.5,.75].every(t=>crosses(rect(s,-run*t,1.85,.72),guide.line)))
                options.push({e,s,rank:Math.abs(j),guide:guide.id});
            }
          }
        }
        if (!main) continue;
        // Prefer one side of the long frontage or a wall. Keep the sightline
        // to the centre open. Use the whole edge if those bays are occupied.
        const count=Math.max(1,Math.ceil((len-inset*2)/.38));
        for (let j=0;j<=count;j++) {
          const s=inset+(len-2*inset)*j/count;
          const [x,z]=at(s,-run);
          if (!roomContainsPoint(room,x,z)) continue;
          const margin=Math.min(s,len-s)-w/2;
          options.push({e,s,rank:18+Math.abs(margin-.5)-Math.min(len,24)*.06});
        }
      }
      const fitted=new Map<StructureKit,ReturnType<typeof fittedStairs>>();
      for (const {e,s,guide} of options.sort((a,b)=>a.rank-b.rank)) {
        const {deck,kit,at,y,rect,ring,nx,nz}=e;
        const rise=y-floor,run=rise*slope;
        const body=rect(s,-run/2,w,run-.002);
        const bottom=rect(s,-run-.92,Math.min(2.3,w),1.8), landing=rect(s,.97,w,1.9);
        if (!roomContainsPoint(room,bottom.x,bottom.z) || crosses(body,[...ring,ring[0]]) ||
            !onPlate(landing,ring)) continue;
        if (lanes.some(g=>g.id!==guide && !passable(g,y) && crosses(body,g.line,main?g.r+.08:.12))) continue;
        if (!free(body,floor,y+2.15,deck.id) || !free(bottom,floor,floor+2.15,deck.id) ||
            !free(landing,y,y+2.15,deck.id,.03)) continue;
        const exits=[rect(s,2,1.3,2),rect(s-1.2,.97,2.4,1.3),rect(s+1.2,.97,2.4,1.3)];
        const exit=exits.find(r=>onPlate(r,ring)&&free(r,y,y+2.15,deck.id));
        if (!exit) continue;
        if (!fitted.has(kit)) fitted.set(kit,fittedStairs(kit,w,rise,run,deck));
        const f=fitted.get(kit);
        if (!f) continue;
        const obj=createMapObject(deck.name+' · 上行梯',kit.parts.stairs!.id);
        const [x,z]=at(s,-run/2);
        obj.heightMode='fixed';
        obj.transform.position=[x,floor,z];
        obj.transform.rotation[1]=Math.atan2(nx,nz);
        obj.foundation=f;
        objects.push(obj);
        const keep=[volume(body,floor,y+2.15),volume(bottom,floor,floor+2.15),
          volume(landing,y,y+2.15),volume(exit,y,y+2.15)];
        fixed.push(...keep);
        access.push(...keep);
        notes.push(deck.name+' 接入 '+w+' 米宽的楼梯，保留上下梯口、转身位和扶手。');
        break flight;
      }
    }
    if (objects.length===before && main) unserved.push(group[0].deck.name);
  }
  if (phase==='reserve') return result;
  if (objects.length>=budget || /悬浮|悬空不支撑|悬挑|无梁|不要梁|floating|cantilever/i.test(intent)) return result;
  const noPosts=/(?:不要|无|取消|不设|不用|没有|禁止|不加|去掉|避免|without|no )[^，。；,;]{0,10}(柱|支撑|脚架|承重|pillar|column|support post)/i.test(intent);
  const poles:Point[]=[];
  const poleCount=new Map<string,number>();
  const fitted=(e:Edge,asset:MapAsset,name:string,r:Rect,lo:number,hi:number,w:number,d:number)=>{
    const [sx,sy,sz]=accessorySize(asset);
    if (Math.min(sx,sy,sz)<.01 || objects.length>=budget) return false;
    const obj=createMapObject(e.deck.name+' · '+name,asset.id);
    const [x,y,z]=e.deck.transform.position;
    obj.heightMode='fixed';
    obj.parentId=e.deck.id;
    obj.transform.position=[r.x-x,lo-y,r.z-z];
    obj.transform.rotation[1]=Math.atan2(-e.tz,e.tx);
    obj.transform.scale=[w/sx,(hi-lo)/sy,d/sz];
    objects.push(obj);
    fixed.push(volume(r,lo,hi));
    return true;
  };
  for (const e of runs) {
    if (objects.length>=budget) break;
    const {kit,deck,rect,len,ring,at,y}=e;
    const board=kit.parts.deck!,post=kit.parts.post;
    const hi=y-deck.foundation!.thickness,lo=hi-(deck.foundation!.roomFloor ? .46 : .37);
    if (lo-floor<2.3 || len<3.3 || !roomContainsPoint(room,...at(len/2,-.8))) continue;
    // Break around an opening or a stair, rather than losing the entire fascia.
    const segments:Point[]=[];
    const samples=Math.min(256,Math.ceil(len/.25)),step=(len-.72)/samples;
    let start=.36;
    for(let i=0;i<=samples;i++) {
      const s=.36+(i+.5)*step,part=rect(s,.36,step,.57);
      if (i<samples && onPlate(part,ring) && roomContainsPoint(room,...at(s,-.8)) &&
          free(part,lo,hi,deck.id)) continue;
      const end=.36+i*step;
      if(end-start>1.8) segments.push([start,end]);
      start=end+step;
    }
    for(const [a,b] of segments) {
      const span=rect((a+b)/2,.36,b-a,.57);
      if (!free(span,lo,hi,deck.id) || !fitted(e,board,'边梁',span,lo,hi,b-a,.57)) continue;
      // A column belongs to a real outside corner of a long free edge.
      // No substitute centre pier under a short, split or obstructed span.
      if (len<10 || !post || noPosts || deck.foundation!.roomFloor || deck.foundation!.posts!=='none' ||
          map.objects.some(o=>o.parentId===deck.id && o.assetId===post.id)) continue;
      for (const s of [1,len-1]) {
        if (objects.length+2>budget || (poleCount.get(deck.id)??0)>=2) break;
        const p=at(s,.36);
        if (s<a+.55 || s>b-.55 || poles.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<5.75)) continue;
        const outside=at(s===1 ? -.4 : len+.4,.36);
        if (pointInPolygon(...outside,ring) || !roomContainsPoint(room,...outside)) continue;
        const foot=rect(s,.36,.62,.62),cap=rect(s,.36,1.08,.69);
        if (!onPlate(cap,ring) || lanes.some(g=>crosses(foot,g.line,g.r+.13)) ||
            !free(foot,floor,lo-.16,deck.id,.46) || !free(cap,lo-.16,lo,deck.id,.12)) continue;
        if (!fitted(e,post,'承柱',foot,floor,lo-.16,.62,.62)) break;
        fitted(e,board,'柱头',cap,lo-.16,lo,1.08,.69);
        poles.push(p);
        poleCount.set(deck.id,(poleCount.get(deck.id)??0)+1);
      }
    }
  }
  // Seat a cantilever on the actual wall, clear of glazing, stairs and
  // furniture. The paired return never needs posts on the playable floor.
  const walls=buildRoomShellSegments(map).filter(s=>s.rotationY===undefined);
  for (const e of runs) {
    const {deck,rect,len,y,at,ring,kit,nx,nz}=e;
    if (!deck.foundation!.roomFloor || len<4) continue;
    const top=y-deck.foundation!.thickness, joint=top-.39, bottom=joint-.49;
    if (bottom-floor<2.52) continue;
    const face=nx===1?'west':nx===-1?'east':nz===1?'north':'south';
    const count=Math.min(7,Math.max(1,Math.ceil(len/5.6)));
    for (let i=0;i<count;i++) {
      if (objects.length+2+runs.length>budget) return result;
      const along=(i+.5)*len/count;
      const [x,z]=at(along,0);
      const u=nx ? z-room.position[2] : x-room.position[0];
      const wall=walls.find(s=>s.surface===face && s.uMin+.58<u && s.uMax-.58>u &&
        floor+s.yMin<=bottom && floor+s.yMax>=top &&
        Math.abs((x-s.center[0])*nx+(z-s.center[2])*nz-room.wallThickness/2)<.14);
      if (!wall) continue;
      const start=(wall.center[0]-x)*nx+(wall.center[2]-z)*nz+room.wallThickness/2+.001;
      const span=(end:number,w:number)=>rect(along,(end+start)/2,w,end-start);
      // Measure only the continuous run under the board, never cross a bay.
      let end=8.4;
      while (end>=2.7 && !onPlate(rect(along,(end+.04)/2,.98,end-.04),ring)) end-=.25;
      if (end<2.7) continue;
      const knee=Math.min(1.85,end*.44);
      const beam=span(end,.76), foot=span(knee,.98);
      if (!free(beam,joint,top,deck.id,0) || !free(foot,bottom,joint,deck.id,0)) continue;
      const board=kit.parts.deck!;
      const panel=span(start+.64,2.08), head=span(knee,2.24);
      const cheek=!noPosts && (i===0 || i===count-1) && objects.length+3+runs.length<=budget &&
        wall.yMin<=.001 && wall.uMin+1.14<u && wall.uMax-1.14>u &&
        along>=1.14 && len-along>=1.14 &&
        onPlate(rect(along,(knee+.04)/2,2.24,knee-.04),ring) &&
        free(head,bottom,joint,deck.id,0) && free(panel,floor,bottom,deck.id,0) &&
        !lanes.some(g=>crosses(panel,g.line,g.r+.15)) &&
        !blocks.some(b=>b.objectId!==deck.id && touches(volume(panel,floor,bottom),b,.48));
      fitted(e,board,'托梁',beam,joint,top,.76,end-start);
      fitted(e,board,'托座',cheek?head:foot,bottom,joint,cheek?2.24:.98,knee-start);
      if (cheek) fitted(e,board,'墙垛',panel,floor,bottom,2.08,.64);
    }
  }
  return result;
}
