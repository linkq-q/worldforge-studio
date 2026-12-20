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
    support:'solid',stepCount:count,stepHeight:rise/(count-1),slope:rise/run,maxThickness:rise+.6,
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

/** Last, additive pass for NEW indoor Manduck galleries. Never edit the plate,
 * its furniture or a declared flight. A walking shortcut is optional. */
export function manduckStructure(map:EditableMap,deckIds:string[],kits:StructureKit[],budget:number,
  plan:ManduckPlan,intent:string) {
  const objects:MapObject[]=[],notes:string[]=[];
  const result={objects,notes},room=map.room;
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
  const explicit=map.objects.some(o=>o.visible && (o.foundation?.top==='steps' || o.foundation?.top==='slope' ||
    kits.some(k=>k.parts.stairs?.id===o.assetId) || /楼梯|木梯|扶梯|staircase/i.test(o.name)));
  if (!explicit && !noStairs(intent) && guides.length) {
    flight: for (const e of runs) {
      const {y,deck,kit,ring,at,rect,nx,nz,len}=e;
      const rise=y-floor,run=rise*1.91;
      if (ceiling-y<2.2 || !roomContainsPoint(room,...at(len/2,-run))) continue;
      for (const guide of guides) {
        const u=guide.upper;
        if (Math.abs(u.y-y)>.1 || plan.clear?.includes(u.id)) continue;
        // Align with the crossing halfway down the flight. The far end of the
        // shortcut may turn through another room and must not bias this local axis.
        const [ax,az]=at(0,-run/2);
        const axis=guide.line.map(([x,z])=>({s:(x-ax)*e.tx+(z-az)*e.tz,t:(x-ax)*nx+(z-az)*nz}));
        let center:number|undefined;
        for (let i=1;i<axis.length;i++) {
          const a=axis[i-1],b=axis[i];
          if (a.t*b.t>0 || Math.abs(a.t-b.t)<.01) continue;
          const v=a.s+(b.s-a.s)*a.t/(a.t-b.t);
          if (v>.5 && v<len-.5) { center=v; break; }
        }
        if (center===undefined) continue;
        for (const w of [2.5,2.15]) {
          const f=fittedStairs(kit,w,rise,run,deck);
          if (!f) continue;
          for (let j=0;j<=16;j++) {
            const s=center+(j%2?1:-1)*Math.ceil(j/2)*.1;
            if (s<w/2+.12 || s>len-w/2-.12) continue;
            const [tx,tz]=at(s,.97);
            if (Math.abs(tx-u.x)>u.width/2 || Math.abs(tz-u.z)>u.depth/2) continue;
            // A crossing at a single point is not a reason to add a staircase.
            if (![.25,.5,.75].every(t=>crosses(rect(s,-run*t,1.85,.72),guide.line))) continue;
            const body=rect(s,-run/2,w,run-.002);
            if (lanes.some(g=>g.id!==guide.id && crosses(body,g.line,.12))) continue;
            if (crosses(body,[...ring,ring[0]]) || !free(body,floor,y+2.15,deck.id)) continue;
            const bottom=rect(s,-run-.92,1.9,1.8), landing=rect(s,.97,w,1.9);
            if (!roomContainsPoint(room,bottom.x,bottom.z) || !free(bottom,floor,floor+2.15,deck.id) ||
                !onPlate(landing,ring) || !free(landing,y,y+2.15,deck.id,.03)) continue;
            // A screen beyond the top is fine only if there is a usable side or forward exit.
            const exits=[rect(s,2,1.3,2),rect(s-1.2,.97,2.4,1.3),rect(s+1.2,.97,2.4,1.3)];
            const exit=exits.find(r=>onPlate(r,ring)&&free(r,y,y+2.15,deck.id));
            if (!exit) continue;
            const obj=createMapObject(deck.name+' · 上行梯',kit.parts.stairs!.id);
            const [x,z]=at(s,-run/2);
            obj.heightMode='fixed';
            obj.transform.position=[x,floor,z];
            obj.transform.rotation[1]=Math.atan2(nx,nz);
            obj.foundation=f;
            objects.push(obj);
            fixed.push(volume(body,floor,y+2.15),volume(bottom,floor,floor+2.15),
              volume(landing,y,y+2.15),volume(exit,y,y+2.15));
            notes.push(guide.id+' 接入 '+deck.name+'，保留上下梯口、转身位和扶手。');
            break flight;
          }
        }
      }
    }
    if (!objects.length) notes.push('跨层近路未找到满足通道、转身位与侧栏条件的整梯位置，保留原有高差。');
  }
  if (objects.length>=budget || /悬浮|悬空不支撑|悬挑|无梁|不要梁|floating|cantilever/i.test(intent)) return result;
  const noPosts=/(?:不要|无|取消|不设|不用|没有|禁止|不加|去掉|避免|without|no )[^，。；,;]{0,10}(柱|支撑|脚架|承重|pillar|column|support post)/i.test(intent);
  const poles:Point[]=[];
  const [wx,wy,wz]=plan.watch;
  fixed.push(volume({x:wx,z:wz,dx:.65,dz:.65},wy,wy+2.2));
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
    const hi=y-deck.foundation!.thickness,lo=hi-.37;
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
      if (b-a<3 || !post || noPosts || deck.foundation!.roomFloor || deck.foundation!.posts!=='none' ||
          map.objects.some(o=>o.parentId===deck.id && o.assetId===post.id)) continue;
      const count=Math.max(1,Math.ceil((b-a-1.2)/8));
      const seats=b-a<5 ? [(a+b)/2] : Array.from({length:count+1},(_,i)=>a+.6+i*(b-a-1.2)/count);
      // Both wall-side seats can be occupied by casework. Try the clear centre of the same bay last.
      if (seats.length===2) seats.push((a+b)/2);
      for(const aim of seats) {
        if (objects.length+2>budget) break;
        for(const delta of [0,.5,-.5,1,-1,1.5,-1.5,2,-2]) {
          const s=aim+delta,p=at(s,.36);
          if (s<a+.55 || s>b-.55 || poles.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<5.75)) continue;
          const foot=rect(s,.36,.62,.62),cap=rect(s,.36,1.08,.69);
          if (lanes.some(g=>crosses(foot,g.line,g.r+.13)) || !free(foot,floor,lo-.16,deck.id,.46) ||
              !free(cap,lo-.16,lo,deck.id,.12)) continue;
          if (!fitted(e,post,'承柱',foot,floor,lo-.16,.62,.62)) break;
          fitted(e,board,'柱头',cap,lo-.16,lo,1.08,.69);
          poles.push(p);
          break;
        }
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
