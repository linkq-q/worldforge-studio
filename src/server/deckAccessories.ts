import { createMapObject, getMapObjectAabbs, getRoomShellAabbs, getSpawnPoints, sampleTerrainHeight,
  type EditableMap, type MapAsset, type MapObject } from '../shared/map';
import { deckPostCenters, foundationBoundary, foundationContainsLocalPoint } from '../shared/mapFoundation';
import { mapGuidePolyline } from '../shared/mapGuide';
import { accessorySize, type StructureKit } from '../shared/structureKit';
import type { ManduckPlan } from '../shared/manduckPlan';
import { crossesFloorBox } from './manduckFurnish';

type Point = [number,number];

/** Dress only new decks, after the authored furniture and stair landings are known.
 * The original polygon stays intact. The kit never closes a whole edge or adds a
 * support the layout didn't request. Local child transforms keep the parts editable. */
export function deckAccessories(map:EditableMap, ids:string[], kits:StructureKit[], budget:number,
  spawn?:Point, plan?:ManduckPlan, reserveRails=false) {
  const objects: MapObject[] = [];
  const boxes = [...getMapObjectAabbs(map),...getRoomShellAabbs(map)];
  const guides = map.guides.map(g=>({line:mapGuidePolyline(g), radius:g.width/2+.15}));
  const protectedAreas = plan?.zones.filter(z=>plan.clear?.includes(z.id)) ?? [];
  const starts:Point[] = spawn ? [spawn] : getSpawnPoints(map).map(([x,,z])=>[x,z]);
  if (plan) starts.push([plan.watch[0],plan.watch[2]]);
  const byId = new Map(map.objects.map(o=>[o.id,o]));
  for (const id of ids) {
    if (objects.length >= budget) break;
    const deck = byId.get(id), f = deck?.foundation;
    if (!deck || !f || deck.parentId || f.top!=='level' || f.support!=='deck') continue;
    const kit = kits.find(k=>k.id===f.kit);
    if (!kit) continue;
    const {position:[cx,cy,cz], rotation:[,yaw]}=deck.transform;
    const c=Math.cos(yaw), s=Math.sin(yaw);
    const world=(x:number,z:number):Point=>[cx+c*x+s*z,cz-s*x+c*z];
    const append=(asset: MapAsset, kind:string, local:Point, y:number, angle:number, w:number,h:number,d:number) => {
      if (objects.length>=budget || h<.3) return false;
      const [x,z]=world(...local);
      const a=Math.abs(Math.cos(yaw+angle)), b=Math.abs(Math.sin(yaw+angle));
      const dx=(a*w+b*d)/2, dz=(b*w+a*d)/2;
      if (Math.abs(x)+dx>map.box.size[0]/2 || Math.abs(z)+dz>map.box.size[2]/2 ||
          cy+y+h>map.box.size[1] ||
          protectedAreas.some(area=>Math.abs(area.x-x)<dx+area.width/2 && Math.abs(area.z-z)<dz+area.depth/2) ||
          starts.some(([u,v])=> Math.abs(u-x)<dx+1 && Math.abs(v-z)<dz+1) ||
          guides.some(g=>g.line.some((p,i)=> i>0 && crossesFloorBox(x,z,dx+g.radius,dz+g.radius,g.line[i-1],p))) ||
          boxes.some(box=>box.objectId!==id && box.min[1]<cy+y+h-.03 && box.max[1]>cy+y+.03 &&
            box.min[0]<x+dx+.2 && box.max[0]>x-dx-.2 && box.min[2]<z+dz+.2 && box.max[2]>z-dz-.2)) return false;
      const [sx,sy,sz]=accessorySize(asset);
      if (Math.min(sx,sy,sz)<.01) return false;
      const obj=createMapObject(deck.name+' · '+kind,asset.id);
      obj.parentId=id;
      obj.heightMode='fixed';
      obj.transform.position=[local[0],y,local[1]];
      obj.transform.rotation[1]=angle;
      obj.transform.scale=[w/sx,h/sy,d/sz];
      objects.push(obj);
      boxes.push({objectId:obj.id,min:[x-dx,cy+y,z-dz],max:[x+dx,cy+y+h,z+dz]});
      return true;
    };
    // Match at most two short spans. Furniture, existing guards, stairs and
    // reserved lanes always have priority over decorative parts.
    const rail=kit.parts.rail;
    if (rail && !reserveRails) {
      const ring=foundationBoundary(f);
      const edges=ring.map(([x,z],i)=>{
        const [u,v]=ring[(i+1)%ring.length];
        return {x,z,length:Math.hypot(u-x,v-z),angle:Math.atan2(z-v,u-x)};
      }).filter(edge=>edge.length>=2.7).sort((a,b)=>b.length-a.length);
      let fitted=0;
      for (const {x,z,length,angle} of edges) {
        if (fitted===2) break;
        const w=Math.min(3.2,length*.55);
        const at=(along:number,offset:number):Point=>[
          x+Math.cos(angle)*along+Math.sin(angle)*offset, z-Math.sin(angle)*along+Math.cos(angle)*offset
        ];
        const offset=foundationContainsLocalPoint(f,...at(length/2,.15)) ? .15 : -.15;
        for (const fraction of [.5,.27,.73]) {
          const u=length*fraction;
          if (![u-w/2,u,u+w/2].every(l=>foundationContainsLocalPoint(f,...at(l,offset)))) continue;
          if (append(rail,'临边栏杆',at(u,offset),0,angle,w,1,.12)) { fitted++; break; }
        }
      }
    }
    const post=kit.parts.post;
    if (post && f.posts && f.posts!=='none') {
      for (const point of deckPostCenters(f).slice(0,8)) {
        const floor=map.room?.position[1] ?? sampleTerrainHeight(map,...world(...point));
        append(post,'边柱',point,floor-cy,0,.28,cy-f.thickness-floor,.28);
      }
    }
  }
  return objects;
}
