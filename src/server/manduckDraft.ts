import { createMapObject, getMapAssetLocalBounds, getMapObjectVisualAabbs, getRoomShellAabbs, getSpawnPoints, sampleTerrainHeight, type EditableMap, type MapAsset } from '../shared/map';
import { assetKit, assetSpatialRole } from '../shared/mapAssetMetadata';
import { parseManduckPlan } from '../shared/manduckPlan';
import { roomContainsPoint } from '../shared/roomOutline';
import { manduckGroundBase, useDraftDaylight } from './manduckTerrain';
import { matchesStockIntent, requestedStockUses, sceneEntry } from './manduckSelection';
import { isSpawnPositionSafe } from '../shared/mapSpawnSafety';
import { isPointInsideWaterBody } from '../shared/mapWater';
import type { MapAiSuggestion, MapOperation } from '../shared/mapOperations';
import { normalizeFinishChoice, type RoomFinishChoice } from '../shared/roomFinishLibrary';
import { manduckIndoorLighting, roomTheme } from './manduckRoomFinish';
import { validateMapSuggestion } from './mapSuggestionValidation';

/** Only place already approved floor furniture. Its native silhouette must fit
 * the spare cell. Wall inserts, roofs and freestanding hero props are unsafe
 * to infer when there is no executable layout. */
function draftFurniture(pool:readonly MapAsset[], indoor:boolean, prompt:string, brief?:string) {
  // The layout shortlist includes portable items for many unrelated uses.
  // Follow the brief's first two represented families, not every portable prop.
  const uses=requestedStockUses(brief);
  const compatible=pool.filter(sceneEntry).flatMap(asset=>{
    const tags=asset.tags??[];
    const use=tags.find(t=>t.startsWith('use-'))?.slice(4);
    if (!use || uses.length && !uses.includes(use)) return [];
    const matched=uses.length>0 || matchesStockIntent(asset,prompt);
    // If the service failed before a brief existed, a small amount of
    // ordinary seating can accompany a real match. No match means blockout.
    if (!matched && !(use==='lounge' && assetSpatialRole(asset)==='seat')) return [];
    if (assetKit(asset) || asset.light || !tags.some(t=>t.startsWith('carry-')) ||
        !['host','seat','screen'].includes(assetSpatialRole(asset)) ||
        tags.some(t=>['building','door','wall-mounted','subject-specific','place-water','place-surface',
          'place-wall','place-ceiling',indoor?'exterior':'indoor'].includes(t))) return [];
    const {min,max}=getMapAssetLocalBounds(asset);
    const scale=asset.libraryMetadata?.recommendedScale??1;
    const hx=Math.max(Math.abs(min[0]),Math.abs(max[0]))*scale;
    const hz=Math.max(Math.abs(min[2]),Math.abs(max[2]))*scale;
    const height=(max[1]-min[1])*scale;
    if (!(hx>=.55 && hz>=.28 && height>=.7 && Number.isFinite(height))) return [];
    return [{asset,scale,hx,hz,height,base:min[1]*scale,used:0,use,matched}];
  });
  if (!compatible.some(t=>t.matched)) return [];
  const families=uses.filter(u=>compatible.some(t=>t.use===u)).slice(0,2);
  return families.length ? compatible.filter(t=>families.includes(t.use)) : compatible;
}

/** Label the blockout. Never execute a partial script or clear an existing scene. */
export function manduckDraft(map: EditableMap, reason: string, choice?: RoomFinishChoice, prompt='',
  pool:readonly MapAsset[]=[], brief?:string): MapAiSuggestion {
  const room=map.sceneMode==='indoor' ? map.room : null;
  const [cx,floor,cz]=room?.position??[0,0,0];
  const [w,h,d]=room?.size??map.box.size;
  const solids=[...getMapObjectVisualAabbs(map),...(room?getRoomShellAabbs(map):[])];
  const spawn=getSpawnPoints(map);
  const operations: MapOperation[]=[];
  const empty=map.confirmedAt===null && !map.world && !map.objects.length && !map.guides.length &&
    !map.paintStrokes.length && !map.waterBodies.length && !map.grassLayers.length;
  const furniture=empty ? draftFurniture(pool,!!room,prompt,brief) : [];
  const plan=parseManduckPlan(brief);
  const open=plan?.zones.filter(z=>plan.clear?.includes(z.id))??[];
  const useStock=furniture.some(t=>t.height<h-.3 && t.hx<=w*.13 && t.hz<=d*.09);
  // Two offset runs, a central spine and a perimeter loop.
  const nx=useStock && w>=48?3:w>32?2:1, nz=useStock && d>=46?6:d>24?4:3;
  const cellW=w/(2*nx+1), cellD=d/(nz+1);
  let placed=0;
  for (const side of [-1,1]) for(let i=1;i<=nx;i++) for(let j=0;j<nz;j++){
    const x=cx+side*(i-(useStock ? .5 : 0))*cellW, z=cz+(j-(nz-1)/2+side*.14)*cellD;
    const y=room?floor:sampleTerrainHeight(map,x,z);
    const tall=j===0 || j===nz-1;
    const fits=furniture.filter(t=>(!t.used || t.asset.libraryMetadata?.repeatable!==false) && t.hx<=cellW/2-1 && t.hz<=cellD*.35 && t.height+y<floor+h-.25);
    const rank=(p:typeof furniture[number])=>Math.abs(p.height-(tall?3.6:1.15))-.16*p.hx;
    const band=fits.filter(p=>(p.height>1.85)===tall);
    const group=(!brief ? fits : band.length ? band : fits)
      .sort((a,b)=>!brief ? a.used-b.used || Number(b.matched)-Number(a.matched) || rank(a)-rank(b) : rank(a)-rank(b))
      .slice(0,3);
    const item=useStock ? group.sort((a,b)=>a.used-b.used)[0] : undefined;
    const dx=item?.hx??Math.min(j%2?1.3:2,cellW*.27), dz=item?.hz??Math.min(j%2?1.45:.78,cellD*.24);
    if(Math.min(dx,dz)<.2 || y>=floor+h-1) continue;
    if(room && [-dx,dx].some(a=>[-dz,dz].some(b=>!roomContainsPoint(room,x+a,z+b,.15)))) continue;
    if(open.some(o=>Math.abs(o.x-x)<dx+o.width*.5 && Math.abs(o.z-z)<dz+o.depth*.5)) continue;
    if(spawn.some(p=>Math.abs(p[0]-x)<dx+1.1 && Math.abs(p[2]-z)<dz+1.1)) continue;
    if(solids.some(b=>b.max[1]>y+.01 && b.min[1]<y+(item?.height??1.95) && b.max[0]>x-dx-.65 && b.min[0]<x+dx+.65 && b.max[2]>z-dz-.65 && b.min[2]<z+dz+.65)) continue;
    if(!room && [-dx,0,dx].some(a=>[-dz,0,dz].some(b=>
      Math.abs(y-sampleTerrainHeight(map,x+a,z+b))>.08 ||
      map.waterBodies.some(body=>isPointInsideWaterBody(body,x+a,z+b,map))))) continue;
    if (item) {
      const obj=createMapObject(item.asset.name+' · 模板 '+(++placed),item.asset.id);
      obj.heightMode='fixed';
      obj.transform.position=[x,y-item.base,z];
      obj.transform.scale=[item.scale,item.scale,item.scale];
      obj.transform.rotation[1]=z>cz ? Math.PI : 0;
      item.used++;
      operations.push({type:'object.add',object:obj});
      continue;
    }
    const object=createMapObject((j%2?'高掩体':'矮工作台')+' · 模板 '+(++placed));
    object.transform.position=[x,y,z];
    object.transform.size=[dx*2,Math.min(j%2?1.95:1.12,floor+h-y-.2),dz*2];
    operations.push({type:'object.add',object});
  }
  // getSpawnPoints lifts the viewer onto the terrain but leaves the serialized
  // point buried. Only persist that lift for an untouched outdoor template.
  // reference.set replaces the entire list, so inspect the raw points first.
  if (placed && map.sceneMode==='outdoor' && !map.world && map.confirmedAt===null &&
      !map.objects.length && !map.guides.length && !map.paintStrokes.length &&
      !map.waterBodies.length && !map.grassLayers.length && map.spawnYaw===0 &&
      map.spawnPoints.length===1 && map.spawnPoints[0].every(n=>n===0) &&
      spawn[0][1]>0 && isSpawnPositionSafe(map,0,0,spawn[0][1])) {
    operations.push({type:'reference.set',point:spawn[0]});
  }
  if (!room && empty && !map.renderSchemeId && !map.visualSemantics.zones.length) {
    operations.push(...manduckGroundBase(map,map.name+' '+prompt));
    if (useDraftDaylight(map,prompt)) operations.push({type:'map.update',outdoorDaylight:true});
  }
  const used=furniture.filter(t=>t.used);
  if (room && empty && placed) {
    const automatic=used.length && !normalizeFinishChoice(choice) && !roomTheme(map.name+' '+prompt) ? 'salon' : undefined;
    operations.push(...manduckIndoorLighting(map,prompt,operations,automatic,choice,
      new Map(used.map(t=>[t.asset.id,t.asset]))));
  }
  const summary='模板草稿 · '+reason+'。'+(placed?'保留可编辑的通道与 '+placed+' 处掩体，尚未完成主题布置。':'场地不足，保留原场景，未放置掩体。');
  const preview=used.length ? {...map,assets:used.map(t=>t.asset)} : map;
  return validateMapSuggestion(preview,{summary,draftFallback:{kind:'template',reason},operations,renderPromptSuggestions:[],generatedAssets:[],
    diagnostics:[{code:'scene.object-budget',message:summary,severity:'warning',repaired:false}]},{repair:false}).suggestion;
}
