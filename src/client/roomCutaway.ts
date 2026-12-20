import type * as THREE from 'three';
import { getMapAssetLocalBounds, type MapAsset, type MapObject, type MapRoom, type RoomSurface } from '../shared/map';
import { roomOutlineEdges, type RoomOutlineEdge } from '../shared/roomOutline';

type GroupMap = ReadonlyMap<string,THREE.Group>;

// A sign without an opening must be thin, suspended, parallel to its wall
// and physically touch the inner face of a real edge (including corner cuts).
function mountedOn(group: THREE.Group, asset: MapAsset, room: MapRoom, edges: RoomOutlineEdge[]) {
  const label=[group.name,asset.name,...asset.tags??[]].join(' ');
  const clock=/挂钟|壁钟|大钟|钟盘|wall[-_ ]?clock/i.test(label);
  const wall=clock || /灯牌|标牌|招牌|牌匾|挂画|壁画|海报|救生圈|挂匾|楼匾|挂旗|垂旗|旗幡|看板|wall[-_ ]?(sign|mounted|banner)|poster|lifebuoy/i.test(label);
  const ceiling=!!asset.light || /吊灯|顶灯|环灯|宫灯|吸顶|通梁|屋梁|斗拱|桥架|pendant|chandelier|ceiling[-_ ]?(lamp|light|beam)/i.test(label);
  if (!wall && !ceiling) return;
  const {position,rotation,scale}=group;
  if (position.y<room.position[1]+.25 || Math.abs(rotation.x)+Math.abs(rotation.z)>.01) return;
  const {min,max}=getMapAssetLocalBounds(asset);
  if (ceiling) {
    const roof=room.position[1]+room.size[1]-room.wallThickness;
    const top=position.y+Math.max(min[1]*scale.y,max[1]*scale.y);
    if (Math.abs(top-roof)<.08 && position.y>room.position[1]+room.size[1]/2) return 'ceiling' as const;
  }
  if (!wall) return;
  const width=(max[0]-min[0])*Math.abs(scale.x);
  const depth=(max[2]-min[2])*Math.abs(scale.z);
  if (depth>(clock?.45:.28) || width<2*depth) return;
  return edges.find(({start,end,inward:[nx,nz]})=>{
    if (Math.abs(Math.sin(rotation.y)*nx+Math.cos(rotation.y)*nz)<.9998) return false;
    const dx=position.x-start[0], dz=position.z-start[1];
    if (Math.abs(dx*nx+dz*nz-room.wallThickness)>depth/2+.03) return false;
    const u=end[0]-start[0], v=end[1]-start[1], length=Math.hypot(u,v);
    const along=(dx*u+dz*v)/length;
    return along>=width/2-.03 && along<=length-width/2+.03;
  })?.surface;
}

export function createRoomCutaway(
  room:MapRoom, objects:readonly MapObject[], assets:ReadonlyMap<string,MapAsset>,
  groups:GroupMap, surfaces:ReadonlyMap<string,THREE.Group>, upload:(id:string)=>void
) {
  const openings=new Map(room.openings.map(o=>[o.id,o.wall]));
  const edges=roomOutlineEdges(room);
  const attached=new Map<string,RoomSurface>();
  for (const object of objects) {
    const group=groups.get(object.id);
    if (!object.visible || !group || object.foundation || object.parentId) continue;
    const asset=object.assetId && assets.get(object.assetId);
    const surface=object.roomOpeningId ? openings.get(object.roomOpeningId)
      : asset && object.heightMode==='fixed' && mountedOn(group,asset,room,edges);
    if (surface) attached.set(object.id,surface);
  }
  const hidden=new Map<string,boolean>();
  const masks=new Map<THREE.Object3D,number>();

  function sync(id:string) {
    if (!hidden.has(id)) return upload(id);
    // Shared batches live outside the group. Collapse only the submitted
    // instance, never the editable transform or its selection bounds.
    const group=groups.get(id)!;
    const scale=group.scale.clone();
    try {
      group.scale.setScalar(0);
      upload(id);
    } finally {
      group.scale.copy(scale);
      group.updateWorldMatrix(true,true);
    }
  }

  let previous='';
  function update(cutaway:boolean) {
    const walls=new Set([...surfaces].filter(([,g])=>cutaway&&!g.visible).map(([s])=>s));
    const key=[...walls].join(',');
    if (key===previous) return;
    previous=key;
    // THREE.Raycaster ignores parent visibility. Skip hidden near faces so
    // the opposite wall remains selectable, restoring each original mask.
    for (const [o,mask] of masks) o.layers.mask=mask;
    masks.clear();
    const mask=(g:THREE.Group)=>g.traverse(o=>{masks.set(o,o.layers.mask);o.layers.disableAll()});
    for (const wall of walls) mask(surfaces.get(wall)!);
    for (const [id,wall] of attached) {
      const group=groups.get(id)!;
      const hide=walls.has(wall);
      if (hide) mask(group);
      if (hide===hidden.has(id)) continue;
      if (hide) {
        hidden.set(id,group.visible);
        group.visible=false;
      } else {
        group.visible=hidden.get(id)!;
        hidden.delete(id);
      }
      sync(id);
    }
  }
  return {sync,update};
}
