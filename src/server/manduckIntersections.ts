import { Euler, Matrix3, Matrix4, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { footprintClass } from '../shared/assetPlacementSize';
import { getMapObjectAabbs, getMapObjectVisualAabbs, getObjectWorldTransforms, getSpawnPoints,
  sampleTerrainHeight, type EditableMap, type MapObjectAabb } from '../shared/map';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import { isPointInsidePlayableArea } from '../shared/mapLayout';
import { zoneAt, type ManduckPlan } from '../shared/manduckPlan';
import { inspectModelSpace } from '../shared/modelBounds';
import type { Vec3 } from '../shared/protocol';
import type { FloorBox } from './manduckFurnish';
import { findLooseSite } from './manduckLoose';
import { preserveRoomAccess } from './manduckSpace';

export interface IntersectionOrigin {
  source: 'place' | 'auto' | 'structure';
  protected?: boolean;
  connected?: boolean;
  preserveHeading?: boolean;
}
interface Move {
  objectId:string;
  against:string;
  from:Vec3;
  position:Vec3;
  fromRotationY:number;
  rotationY:number;
  parts:[string,string];
}
interface Issue {
  objectIds:[string,string];
  message:string;
  repaired:boolean;
}
const footprint=({min,max}:MapObjectAabb):FloorBox=>({
  x:(min[0]+max[0])/2,z:(min[2]+max[2])/2,dx:(max[0]-min[0])/2,dz:(max[2]-min[2])/2,ceiling:min[1]
});

/** Loose-site search allows modest slopes. For hand-authored placements only
 * an unchanged, level floor is eligible. Leave decks and banks to their author. */
function flatGround(map:EditableMap,b:FloorBox,y:number) {
  if (map.sceneMode==='indoor') return !!map.room && Math.abs(map.room.position[1]-y)<.01;
  if (map.sceneMode!=='outdoor') return false;
  const nx=Math.max(2,Math.ceil(b.dx*6)),nz=Math.max(2,Math.ceil(b.dz*6));
  for(let i=0;i<=nx;i++) for(let j=0;j<=nz;j++){
    const x=b.x+b.dx*(2*i/nx-1),z=b.z+b.dz*(2*j/nz-1);
    if (!isPointInsidePlayableArea(map.layout,map.box.size,x,z) || Math.abs(sampleTerrainHeight(map,x,z)-y)>.01) return false;
  }
  return true;
}

/** Check final bound models, before any simulated lint repairs. Only a pair
 * of solid, axis-aligned local box primitives can authorize a correction.
 * The object transform can still rotate these parts arbitrarily in the room. */
export function resolveManduckIntersections(map:EditableMap, plan:ManduckPlan,
    provenance:ReadonlyMap<string,IntersectionOrigin>, reserves:readonly FloorBox[] = []) {
  const moves:Move[]=[],issues:Issue[]=[];
  if (!map.objects.some(o=>provenance.get(o.id)?.source==='place')) return {moves,issues};
  const assets=new Map((map.assets??[]).map(a=>[a.id,a]));
  const objects=new Map(map.objects.map(o=>[o.id,o]));
  const transforms=getObjectWorldTransforms(map);
  const attached=new Set(map.objects.map(o=>o.parentId));
  const boxes=getMapObjectVisualAabbs(map);
  const roots=boxes.filter(b=>{
    const o=objects.get(b.objectId)!;
    return o.assetId && assets.has(o.assetId) && !o.foundation && !o.parentId && !o.roomOpeningId &&
      !o.bridgePart && !o.assemblyId && !provenance.get(o.id)?.connected && !o.behavior?.animation;
  });
  const spaces=new Map<string,ReturnType<typeof inspectModelSpace>>();
  const solids=new Map<string,{id:string;box:OBB}[]>();
  function parts(id:string) {
    const known=solids.get(id);
    if (known) return known;
    const assetId=objects.get(id)!.assetId!;
    const s=spaces.get(assetId) ?? inspectModelSpace(assets.get(assetId)!.modelJson);
    spaces.set(assetId,s);
    const tr=transforms.get(id)!;
    const basis=new Matrix4().makeRotationFromEuler(new Euler(...tr.rotation));
    const orientation=new Matrix3().setFromMatrix4(basis);
    const scale=new Vector3(...tr.scale), at=new Vector3(...tr.position);
    const result=s.parts.flatMap((part,i)=>{
      if (!part.flatBoxTop) return [];
      const min=new Vector3(...part.min), max=new Vector3(...part.max);
      const center=min.clone().add(max).multiplyScalar(.5).multiply(scale).applyMatrix4(basis).add(at);
      // Ignore touching faces and sub-centimetre modelling seams.
      const half=max.sub(min).multiplyScalar(.5).multiply(scale).addScalar(-.003);
      return Math.min(half.x,half.y,half.z)>0
        ? [{id:part.nodeId??String(i),box:new OBB(center,half,orientation)}] : [];
    });
    solids.set(id,result);
    return result;
  }
  const moved=new Map<string,FloorBox>();
  let foundations:FloorBox[]|undefined;
  const spawns=getSpawnPoints(map);
  const area=(id:string)=>{
    const b=spaces.get(objects.get(id)!.assetId!)!.localBounds;
    if(!b) return Infinity;
    const scale=transforms.get(id)!.scale;
    return Math.abs((b.max[0]-b.min[0])*scale[0]*(b.max[2]-b.min[2])*scale[2]);
  };
  // Without an explicit attachment, a support or conduit may still be
  // intentionally embedded. Never pull the rest of its assembly apart.
  const possibleJoint=(id:string)=>{
    const object=objects.get(id)!, asset=assets.get(object.assetId!)!;
    const label=[object.name,asset.name,...asset.tags??[]].join(' ');
    return assetSpatialRole(asset)==='structure' ||
      /烟囱|烟道|排气管|吊索|钢缆|横梁|支柱|承重柱|桁架|斜撑|连接件|护栏|\b(?:chimney|flue|truss|guardrail|cable|connector|duct)\b/i.test(label);
  };
  function nearby(id:string,box:MapObjectAabb):Pick<Move,'position'|'rotationY'>|string|undefined {
    const origin=provenance.get(id), object=objects.get(id)!, asset=assets.get(object.assetId!)!;
    const tags=[...asset.tags??[],...asset.libraryMetadata?.tags??[]];
    const kind=footprintClass(area(id),1);
    if (origin?.source!=='place' || origin.protected || object.locked || object.sourceGuideId || attached.has(id) ||
      kind==='large' || ['anchor','structure','terrain'].includes(assetSpatialRole(asset)) ||
      tags.some(tag=>['fixed','landmark','rare','signature'].includes(tag))) return;
    const {position,rotation}=object.transform;
    const zone=zoneAt(plan.zones,position,object.designGroupId);
    if (!zone || plan.clear?.includes(zone.id) || (object.designGroupId && zone.id!==object.designGroupId) ||
        Math.abs(rotation[0])+Math.abs(rotation[2])>.0001) return '分区或姿态受限';
    const base=footprint(box),height=box.max[1]-box.min[1],y=position[1];
    if (!flatGround(map,base,y) || Math.abs(box.min[1]-y)>.01) return '未确认平整地面，需核对夹层边缘或坡面';
    foundations??=getMapObjectAabbs(map).filter(b=>objects.get(b.objectId)?.foundation).map(footprint);
    const obstacles=[...foundations,...boxes.filter(b=>b.objectId!==id && !objects.get(b.objectId)?.foundation)
      .map(b=>moved.get(b.objectId)??footprint(b))];
    const blocked=[...obstacles,...reserves,{x:plan.watch[0],z:plan.watch[2],dx:.65,dz:.65}];
    for (const clear of plan.zones) if (plan.clear?.includes(clear.id))
      blocked.push({x:clear.x,z:clear.z,dx:clear.width/2,dz:clear.depth/2});
    const canTurn=kind==='medium' && !origin.preserveHeading && asset.libraryMetadata?.rotation!=='fixed' &&
      Math.abs(base.dx-base.dz)>.01;
    for (const turn of canTurn ? [false,true] : [false]) {
      const probe=turn ? {...base,dx:base.dz,dz:base.dx} : base;
      const point=findLooseSite(map,probe,height,blocked,undefined,zone);
      if (!point) continue;
      const [x,z]=point, next={...probe,x,z};
      if (!flatGround(map,next,y)) return '附近候选处有坡面、落差或边界';
      if (map.sceneMode==='indoor' && map.room) {
        const starts=spawns.map(([a,,b]):[number,number]=>[a,b]);
        if(!preserveRoomAccess(map.room,obstacles,starts,[...reserves])([next])) return '附近位置会阻断入口或工作位';
      }
      moved.set(id,next);
      return {position:[x,y,z],rotationY:rotation[1]+(turn ? Math.PI/2 : 0)};
    }
    return canTurn ? '同区 3 米内原朝向及转向 90° 均无安全位置' : '同区 3 米内原朝向无安全位置';
  }
  roots.sort((a,b)=>a.min[0]-b.min[0]);
  for(let i=0;i<roots.length;i++){
    const a=roots[i], left=objects.get(a.objectId)!;
    for(let j=i+1;j<roots.length && roots[j].min[0]<a.max[0];j++){
      const b=roots[j], right=objects.get(b.objectId)!;
      if(moved.has(left.id)||moved.has(right.id)||
        ![left,right].some(o=>provenance.get(o.id)?.source==='place') ||
        [1,2].some(k=>Math.min(a.max[k],b.max[k])<=Math.max(a.min[k],b.min[k]))) continue;
      const aa=parts(left.id),bb=parts(right.id);
      let witness:[string,string]|undefined;
      search: for(const p of aa) for(const q of bb) if(p.box.intersectsOBB(q.box)){
        witness=[p.id,q.id];
        break search;
      }
      if (!witness) continue;
      const order=area(left.id)<area(right.id) ? [a,b] : [b,a];
      let move:Move|undefined;
      let reason=possibleJoint(left.id) || possibleJoint(right.id) ? '疑似结构连接' :
        Math.abs(a.min[1]-b.min[1])>=.01 ? '底面高度不同，需核对上下层连接' : '';
      if (!reason) for(const candidate of order) {
        const id=candidate.objectId, next=nearby(id,candidate);
        if (!next) continue;
        if (typeof next==='string') { reason=next; continue; }
        const from=objects.get(id)!.transform;
        move={objectId:id,against:id===left.id?right.id:left.id,from:[...from.position],fromRotationY:from.rotation[1],
          parts:id===left.id?witness:[witness[1],witness[0]],...next};
        moves.push(move);
        break;
      }
      const fmt=(v:Vec3)=>v.map(n=>+n.toFixed(2)).join(',');
      const detail=move ? objects.get(move.objectId)!.name+' 同区从 ('+fmt(move.from)+') 移至 ('+fmt(move.position)+')'+
        (move.rotationY!==move.fromRotationY?'，转向 90°':'') : '保留原位，'+(reason || '对象已受保护或属于成套设施');
      issues.push({objectIds:[left.id,right.id],repaired:!!move,
        message:left.name+' ('+fmt(left.transform.position)+') 与 '+right.name+' ('+fmt(right.transform.position)+') 的实体部件 '+witness.join('/')+' 相交。'+detail+'。'});
    }
  }
  return {moves,issues};
}
