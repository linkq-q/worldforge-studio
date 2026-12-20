import { MAX_VISUAL_ZONES, type SceneVisualZone } from '../shared/visualDirection';
import { createMapObject, getMapObjectAabbs, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { inspectModelSpace } from '../shared/modelBounds';
import type { MapOperation } from '../shared/mapOperations';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { Vec3 } from '../shared/protocol';

type Point = [number,number];
type Piste = { id:string; points:Point[]; width:number; ski:'cruise'|'sport' };
export type PisteGate = {run:string; center:Point; width:number; feet:[Vec3,Vec3]};
export type PisteBinding = {run?:unknown; pole?:unknown};

export function skiWidth(width:number,kind:unknown) {
  return Math.min(width*.85,kind==='cruise'?11:5.5);
}

function poleDimensions(model:unknown) {
  const {parts,localBounds}=inspectModelSpace(model);
  if (!localBounds || !parts.length) return;
  const {min,max}=localBounds;
  const height=max[1]-min[1],span=Math.hypot(max[0]-min[0],max[2]-min[2]);
  if(height<.75||height>3.6||span>1.55)return;
  const foot=parts.filter(p=>p.min[1]<min[1]+.045);
  if(!foot.length)return;
  const center=(axis:number)=>{
    const lo=Math.min(...foot.map(p=>p.min[axis])),hi=Math.max(...foot.map(p=>p.max[axis]));
    return {at:(lo+hi)/2,r:(hi-lo)/2};
  };
  const x=center(0),z=center(2);
  if(Math.hypot(x.r,z.r)>.36)return;
  // Artists may model the flag along either local axis. Aim the longest
  // extension above the foot outwards, across the fall line.
  const cloth=parts.filter(p=>p.max[1]>min[1]+height*.55);
  const fabricAxis=[
    {angle:Math.PI/2,reach:Math.max(...cloth.map(p=>p.max[0]))-x.at},
    {angle:-Math.PI/2,reach:x.at-Math.min(...cloth.map(p=>p.min[0]))},
    {angle:0,reach:Math.max(...cloth.map(p=>p.max[2]))-z.at},
    {angle:Math.PI,reach:z.at-Math.min(...cloth.map(p=>p.min[2]))}
  ].sort((a,b)=>b.reach-a.reach)[0].angle;
  return {x:x.at,z:z.at,base:min[1],rx:x.r,rz:z.r,height,span,fabricAxis};
}

function sections(run:Piste) {
  // Use actual arc length, never assume that authored controls are evenly spaced.
  const pts:Point[]=[];
  for(let i=1;i<run.points.length;i++){
    const [x,z]=run.points[i-1],[u,v]=run.points[i];
    const n=Math.min(120,Math.ceil(Math.hypot(u-x,v-z)/.45));
    for(let j=0;j<n;j++)pts.push([x+(u-x)*j/n,z+(v-z)*j/n]);
  }
  pts.push(run.points[run.points.length-1]);
  let s=0;
  return pts.map(([x,z],i)=>{
    if(i)s+=Math.hypot(x-pts[i-1][0],z-pts[i-1][1]);
    const a=pts[Math.max(i-2,0)],b=pts[Math.min(i+2,pts.length-1)];
    const length=Math.hypot(b[0]-a[0],b[1]-a[1])||1;
    return {x,z,s,u:(b[0]-a[0])/length,v:(b[1]-a[1])/length};
  });
}

export function createManduckPistes(groom=true){
  const runs:Piste[]=[],warnings:string[]=[];
  const bound=new Map<string,string>();
  function capture(forms:unknown) {
    if(!Array.isArray(forms))return;
    for(const f of forms.slice(0,12)){
      if(f?.kind!=='run'||!f.ski)continue;
      const {id,ski,points,width}=f;
      if(typeof id!=='string'||!id.trim()||id.length>64||runs.some(r=>r.id===id)||
         (ski!=='cruise'&&ski!=='sport')||!Array.isArray(points)||points.length<2||points.length>133||
         !points.every(t=>Array.isArray(t)&&Number.isFinite(t[0])&&Number.isFinite(t[2]))||
         !Number.isFinite(width)||width<2) {
        warnings.push('活动道缺有效唯一 id、ski 或轴线，仅保留原地形。');continue;
      }
      const axis:Point[]=points.map(([x,,z])=>[x,z]);
      if(points[0][1]<points[points.length-1][1])axis.reverse();
      // A shoulder is not part of the racing width. Leave extra recovery
      // space on an open practice slope; reserve less on a narrow forest run.
      runs.push({id,points:axis,width:skiWidth(width,ski),ski});
    }
  }
  function bind(input?:PisteBinding){
    const id=input?.run,pole=input?.pole;
    if(typeof id!=='string'||!id||typeof pole!=='string'||!pole||bound.has(id)){
      warnings.push('旗门缺活动道、单支旗杆资产或重复绑定，已跳过本次声明。');return;
    }
    bound.set(id,pole);
  }
  function finish(m:EditableMap,remaining=48) {
    const capacity=Math.min(24,Math.floor(remaining/2));
    const operations:MapOperation[]=[],gates:PisteGate[]=[];
    const result={operations,gates,warnings:[...warnings]};
    if(m.sceneMode!=='outdoor'||m.world)return result;
    const zones=m.visualSemantics.zones;
    if(groom&&runs.length&&zones.some(z=>z.id==='manduck:ground-base'&&z.tags.includes('snow'))){
      const additions:SceneVisualZone[]=[];
      for(const r of runs){
        const id='manduck:ski:'+r.id;
        if(zones.some(z=>z.id===id))continue;
        if(zones.length+additions.length>=MAX_VISUAL_ZONES){
          result.warnings.push('视觉分区已满，未覆盖原有雪面。');break;
        }
        // Persist at most the path editor's 64 handles, retaining both ends.
        const count=Math.min(64,r.points.length);
        const points=Array.from({length:count},(_,i)=>r.points[Math.round(i*(r.points.length-1)/(count-1))]);
        const center=points[Math.floor(points.length/2)];
        additions.push({id,marking:r.ski==='sport'?'ski-sport':'ski-cruise',tags:['snow'],
          center,radius:r.width/2,intensity:1,region:{kind:'path',points,width:r.width}});
      }
      if(additions.length)operations.push({type:'map.update',visualSemantics:{...m.visualSemantics,zones:[...zones,...additions]}});
    }
    if(!bound.size)return result;
    const boxes=getMapObjectAabbs(m);
    const y=(x:number,z:number)=>sampleTerrainHeight(m,x,z);
    const free=(x:number,z:number,r:number,h:number)=>{
      if(Math.abs(x)+r>=m.box.size[0]/2||Math.abs(z)+r>=m.box.size[2]/2)return false;
      const ground=y(x,z);
      if(ground+h>m.box.size[1])return false;
      return !boxes.some(b=>b.min[0]<x+r&&b.max[0]>x-r&&b.min[2]<z+r&&b.max[2]>z-r&&
        b.min[1]<ground+h&&b.max[1]>ground+.05);
    };
    const paths=runs.map(run=>({run,axis:sections(run)}));
    for(const [id,assetId] of bound){
      const line=paths.find(o=>o.run.id===id),asset=m.assets?.find(a=>a.id===assetId);
      const pole=asset&&poleDimensions(asset.modelJson);
      if(!line||!pole||!asset){
        result.warnings.push('旗门「'+id+'」'+(!line?'没有对应活动道':'未找到尺寸合适的单支旗杆')+'，未落杆。');continue;
      }
      const {run,axis}=line,end=axis[axis.length-1].s;
      const spacing=Math.max(8,run.width*1.65);
      let last=-spacing/2;
      const initial=gates.length;
      for(let i=1;i<axis.length-1&&gates.length<capacity;i++){
        const p=axis[i],{x,z,u,v,s}=p;
        if(s-last<spacing||end-s<5||Math.abs(u)+Math.abs(v)<.8)continue;
        const front=axis[Math.min(axis.length-1,i+5)],back=axis[Math.max(0,i-4)];
        if(front.u*back.u+front.v*back.v<.85||y(back.x,back.z)-y(front.x,front.z)<.22)continue;
        const hits=(a:number,b:number)=>paths.some(other=>other!==line&&
          other.axis.some(t=>Math.hypot(t.x-a,t.z-b)<other.run.width/2+.45));
        const center=y(x,z);
        // Walk outward from the lane centre, so a blocked middle is never
        // concealed by two individually valid flag positions.
        let half=0;
        for(let w=0;w<=run.width/2+.001;w+=.18){
          if([-1,1].some(d=>{
            const a=x-v*w*d,b=z+u*w*d;
            return Math.abs(y(a,b)-center)>.14+w*.25||!free(a,b,.14,MANDUCK_STANDING.height);
          }))break;
          half=w;
        }
        if(half<Math.max(run.width*.27,1.15))continue;
        // Include 1.8 m of runout, even when the next turn looks clear in plan.
        if(axis.slice(i,i+7).some(t=>t.s-s<=2&&[-1,0,1].some(d=>
          !free(t.x-t.v*d*.55,t.z+t.u*d*.55,MANDUCK_STANDING.radius,MANDUCK_STANDING.height))))continue;
        const foot=(d:number):Vec3=>[x-v*d*half,y(x-v*d*half,z+u*d*half),z+u*d*half];
        const feet:[Vec3,Vec3]=[foot(-1),foot(1)];
        const heading=(j:number)=>Math.atan2(j?-v:v,j?u:-u)-pole.fabricAxis;
        if(feet.some(([a,h,b],j)=>hits(a,b)||!free(a,b,pole.span,pole.height)||
          m.spawnPoints.some(([x,,z])=>Math.hypot(a-x,b-z)<1.5)||
          gates.some(g=>g.feet.some(([x,,z])=>Math.hypot(a-x,b-z)<2))||
          [-pole.rx,pole.rx].some(dx=>[-pole.rz,pole.rz].some(dz=>{
            const angle=heading(j),c=Math.cos(angle),s=Math.sin(angle);
            return Math.abs(y(a+dx*c+dz*s,b-dx*s+dz*c)-h)>.065;
          }))))continue;
        gates.push({run:id,width:half*2,center:[x,z],feet});last=s;
        feet.forEach(([a,h,b],j)=>{
          const object=createMapObject(asset.name,asset.id);
          // The pole base often sits to one side of its flag's visual bounds.
          const r=heading(j);
          object.transform.rotation[1]=r;
          object.transform.position=[a-pole.x*Math.cos(r)-pole.z*Math.sin(r),h-pole.base,b+pole.x*Math.sin(r)-pole.z*Math.cos(r)];
          object.heightMode='fixed';
          operations.push({type:'object.add',object});
        });
      }
      if(initial===gates.length&&gates.length>=capacity)result.warnings.push('活动道「'+id+'」剩余物件预算不足一对，未落杆。');
      else if(initial===gates.length)result.warnings.push('活动道「'+id+'」未找到两端均接地、出弯留空的门位，未挪动其它设施。');
    }
    return result;
  }
  const activePoles=()=>runs.flatMap(r=>bound.has(r.id)?[bound.get(r.id)!]:[]);
  return {capture,bind,finish,activePoles,reservations:()=>runs.map(({id,points,width})=>({id,points,width}))};
}
