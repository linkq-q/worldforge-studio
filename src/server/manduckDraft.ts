import { createMapObject, getMapObjectVisualAabbs, getRoomShellAabbs, getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { isSpawnPositionSafe } from '../shared/mapSpawnSafety';
import { isPointInsideWaterBody } from '../shared/mapWater';
import type { MapAiSuggestion, MapOperation } from '../shared/mapOperations';
import { normalizeFinishChoice, type RoomFinishChoice } from '../shared/roomFinishLibrary';
import { manduckIndoorLighting } from './manduckRoomFinish';
import { validateMapSuggestion } from './mapSuggestionValidation';

/** Label the blockout. Never execute a partial script or clear an existing scene. */
export function manduckDraft(map: EditableMap, reason: string, choice?: RoomFinishChoice, prompt=''): MapAiSuggestion {
  const room=map.sceneMode==='indoor' ? map.room : null;
  const [cx,floor,cz]=room?.position??[0,0,0];
  const [w,h,d]=room?.size??map.box.size;
  const solids=[...getMapObjectVisualAabbs(map),...(room?getRoomShellAabbs(map):[])];
  const spawn=getSpawnPoints(map);
  const operations: MapOperation[]=[];
  if(room && normalizeFinishChoice(choice)) operations.push(...manduckIndoorLighting(map,prompt,[],undefined,choice));
  else if(room) operations.push({type:'map.update',lighting:{indoorPreset:'workshop'}});
  // Two offset runs, a central spine and a perimeter loop.
  const nx=w>32?2:1, nz=d>24?4:3;
  const cellW=w/(2*nx+1), cellD=d/(nz+1);
  let placed=0;
  for (const side of [-1,1]) for(let i=1;i<=nx;i++) for(let j=0;j<nz;j++){
    const x=cx+side*i*cellW, z=cz+(j-(nz-1)/2+side*.14)*cellD;
    const y=room?floor:sampleTerrainHeight(map,x,z);
    const dx=Math.min(j%2?1.3:2,cellW*.27), dz=Math.min(j%2?1.45:.78,cellD*.24);
    if(Math.min(dx,dz)<.2 || y>=floor+h-1) continue;
    if(spawn.some(p=>Math.abs(p[0]-x)<dx+1.1 && Math.abs(p[2]-z)<dz+1.1)) continue;
    if(solids.some(b=>b.max[1]>y+.01 && b.min[1]<y+1.95 && b.max[0]>x-dx-.65 && b.min[0]<x+dx+.65 && b.max[2]>z-dz-.65 && b.min[2]<z+dz+.65)) continue;
    if(!room && [-dx,0,dx].some(a=>[-dz,0,dz].some(b=>
      Math.abs(y-sampleTerrainHeight(map,x+a,z+b))>.08 ||
      map.waterBodies.some(body=>isPointInsideWaterBody(body,x+a,z+b,map))))) continue;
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
  const summary='模板草稿 · '+reason+'。'+(placed?'保留可编辑的通道与 '+placed+' 处掩体，尚未完成主题布置。':'场地不足，保留原场景，未放置掩体。');
  return validateMapSuggestion(map,{summary,draftFallback:{kind:'template',reason},operations,renderPromptSuggestions:[],generatedAssets:[],
    diagnostics:[{code:'scene.object-budget',message:summary,severity:'warning',repaired:false}]},{repair:false}).suggestion;
}
