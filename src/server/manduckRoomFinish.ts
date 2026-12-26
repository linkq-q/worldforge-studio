import { DEFAULT_SUN_POSITION, ROOM_SURFACES, type EditableMap, type MapAsset, type ManduckIndoorPreset } from '../shared/map';
import type { MapOperation } from '../shared/mapOperations';
import { finishCollections, type RoomFinish, finishRecipe, normalizeFinishChoice, resolveFinishChoice, type RoomFinishChoice } from '../shared/roomFinishLibrary';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { INTERIOR_SURFACE_RECIPES, type InteriorArtDirectionInput, type SurfaceFinishRecipe } from '../shared/interiorArtDirection';

/** A prop swatch is an opaque colour, not a room-sized texture. Keep the
 * procedural finish underneath it. The two room paints are intentional solids. */
export function manduckRoomFinish(input: InteriorArtDirectionInput) {
  const changed: string[] = [];
  const surfaces = { ...input.surfaces };
  const locks = Array.isArray(input.finishSettings?.locked) ? input.finishSettings.locked : [];
  for (const side of ROOM_SURFACES) {
    if (locks.includes('master') || (side !== 'ceiling' && locks.includes(side === 'floor' ? 'floor' : 'walls'))) continue;
    const source = surfaces[side];
    const sample = getMandalaMaterial(source?.materialId);
    if (!source || sample?.method !== '原模型基色' || sample.category === '涂料') continue;
    const finish = { ...source };
    delete finish.materialId;
    if (!finish.recipe || !INTERIOR_SURFACE_RECIPES.includes(finish.recipe)) {
      if (side === 'floor') {
        finish.recipe = sample.category === '砖石' ? 'tile.stone' : sample.category === '木纹' ? 'wood.plank' : 'tile.ceramic';
      } else {
        finish.recipe = side === 'ceiling' ? 'paint.solid' : 'plaster.soft';
      }
    }
    finish.palette ??= input.palette ?? ['#ede6d5', '#c1b9a8', '#dbd4c3'];
    if (finish.recipe === 'tile.stone' || finish.recipe === 'tile.ceramic') {
      finish.scale ??= .9;
      finish.jointWidth ??= .01;
    }
    surfaces[side] = finish;
    changed.push(side);
  }
  return { input: changed.length ? { ...input, surfaces } : input, changed };
}

export function roomTheme(text: string): ManduckIndoorPreset | undefined {
  if (/医院|诊所|诊疗|医务|医疗|药房|疗养|实验室|洁净|卫生站|勘探舱|研究舱|水族馆|潜水|科研舱|转运站|中转站|车库|研究基地|行李转盘|检修|维修库|机库|车辆段|火车总站|装配线|maintenance|hangar|service bay|aquarium|clinic|hospital|laboratory|infirmary/i.test(text)) return 'clean-daylight';
  if (/博物馆|展厅|展馆|美术馆|画廊|展览|艺术馆|古物|文物|戏院|剧院|音乐厅|排演|排练|剧场|图书馆|书庭|天文馆|演出|stage|theatre|theater|library|gallery|museum|exhibition/i.test(text)) return 'gallery';
  if (/工坊|工房|工匠|酿酒|修道院|酒窖|木工|茶楼|茶馆|修复|锻造|炼金|陶艺|浴场|旅馆|织染|菜场|厂房|印刷厂|制版|作坊|花艺|餐厅|面包|工厂|车间|workshop|brewery|monastery|\bforge\b|tea ?house/i.test(text)) return 'warm-workshop';
}

/** Local finishes and light placement only. A confirmed render scheme remains
 * a separate choice. The gallery and workshop use different scans and metres
 * per tile; the clean room uses ceramic joints instead of a furniture swatch. */
function roomFinishes(theme: ManduckIndoorPreset, description: string) {
  const warm = theme === 'warm-workshop', clean = theme === 'clean-daylight';
  const floor: Partial<SurfaceFinishRecipe> = clean
    ? {recipe:'tile.ceramic', palette:['#73998f','#537770','#80a599'], scale:1.18, jointWidth:.013, roughness:.58}
    : {recipe:'wood.plank', materialId:warm ? 'mandala-alchemy-floorboards-stained' : 'mandala-alchemy-floorboards',
       palette:warm ? ['#8e7863','#705c46','#a08b70'] : ['#bb8659','#865b41','#dcc193'], roughness:warm ? .89 : .62};
  const ceiling: Partial<SurfaceFinishRecipe> = warm
    ? {recipe:'wood.plank',materialId:'mandala-alchemy-roof-boards-stained',palette:['#624231','#916d50'],roughness:.92}
    : clean ? {recipe:'ceiling.panel',palette:['#c8d6d0','#91a69e'],scale:2.3,jointWidth:.015,roughness:.8}
    : {recipe:'ceiling.panel',palette:['#ede2c8','#bbad91'],scale:1.8,jointWidth:.022};
  const north: Partial<SurfaceFinishRecipe> = warm
    ? {recipe:'wallpaper.geometric',materialId:'mandala-alchemy-element-paper',palette:['#84583c','#c09968','#95714e']}
    : clean ? {recipe:'wallpaper.geometric',materialId:'mandala-room-day-clover',palette:['#8dbfa2','#86b69b']}
    : {recipe:'wallpaper.geometric',palette:['#536d68','#6a8078','#bac1a2'],scale:1.3,jointWidth:.014};
  const wall: Partial<SurfaceFinishRecipe> = {recipe:'plaster.soft', variation:.1,
    palette: warm ? ['#d4b687','#b79268','#eed8b6'] : clean ? ['#9cb5a7','#699183','#acc6b5'] : ['#e6d2af','#bfa582','#f1e0c5']};
  // Technical work bays use the same daylight rig as clean rooms. Keep
  // the pale equipment legible against a darker enamel shell.
  if (clean && /勘探舱|研究舱|科研舱|工程舱|潜艇|潜水舱|水族馆|aquarium|空间站|潜水实验室|检修|维修库|机库|车辆段|装配线|maintenance|hangar|service bay|research pod|submarine|dive lab/i.test(description)) {
    floor.palette=['#91b3b7','#42666f','#7dabae'];
    floor.scale=1.35;
    wall.palette=['#427385','#295365','#90c3c8'];
    return {floor, south:wall, east:wall, west:wall,
      ceiling:{recipe:'ceiling.panel',palette:['#809fa9','#385661'],scale:2.1,jointWidth:.04} as Partial<SurfaceFinishRecipe>,
      north:{recipe:'tile.ceramic',palette:['#224558','#447782','#1f3848'],scale:2.8,jointWidth:.031} as Partial<SurfaceFinishRecipe>};
  }
  return {floor,ceiling,north,south:wall,east:wall,west:wall};
}

// A ceiling aperture needs a daylight brief and at least one genuine exterior opening.
// Keep theatre, underwater and explicit night settings intact even if the generated
// script supplied ornamental windows. "Slightly dim" alone is not a veto.
function wantsDaylight(map: EditableMap, prompt: string, operations: readonly MapOperation[]) {
  // An earlier function mentioned in a conversion brief need not dictate
  // lighting for the current occupants. Keep every explicit light constraint.
  const description=(map.name+' '+prompt).replace(/(?:剧院|剧场|戏院|电影院|天文馆)(?=改成|改造为|改造的|改建为|改建的|变成)/g,'');
  if (/(?:无|禁(?:止)?|不要|不设|不开|不留|没有|不加|不允许|封死|封闭)(?:任何|设置|开|加|留)?(?:天|侧|外|高|顶|落地)?窗|无自然光|无日照|不要阳光|避光|夜景|深夜|雨夜|夜晚|夜间|夜幕|午夜|星夜|夜场|黑夜|暗厅|黑箱|全封闭|地下室|地窖|酒窖|潜水舱|海底|深海|水下|太空|空间站|星舰|剧院|剧场|戏院|电影院|天文馆|windowless|no (?:skylights?|windows?|sunlight)|\b(?:night|midnight|underwater|submarine|cellar|theater|theatre)\b/i.test(description)) return false;
  if (operations.some(op=>op.type==='sun.set') || map.lighting.sunPosition.some((v,i)=>v!==DEFAULT_SUN_POSITION[i])) return false;
  let openings=map.room!.openings;
  for (const op of operations) if (op.type==='room.set' && op.room.openings) openings=op.room.openings;
  return openings.some(o=>o.kind==='window') || operations.some(op=>op.type==='room.set' && !!op.room.roof?.length);
}

// A long row of pale hosts can disappear against a pale wall. Estimate broad
// faces rather than counting voxels: screws and trim often outnumber the body.
function repeatedLightHosts(operations: readonly MapOperation[], assets: ReadonlyMap<string,MapAsset>) {
  const counts=new Map<string,number>();
  for (const op of operations) {
    if (op.type!=='object.add') continue;
    const ob=op.object;
    if (!ob.assetId || ob.visible===false || ob.dressing || ob.parentId || ob.roomOpeningId || ob.foundation || ob.light) continue;
    counts.set(ob.assetId,(counts.get(ob.assetId) ?? 0)+1);
  }
  let pale=0, total=0;
  for (const [id,count] of counts) {
    if (count<4) continue;
    const asset=assets.get(id);
    if (!asset || asset.light || asset.tags?.some(t=>/^(?:role-)?(?:wall|light|decor|detail)$/.test(t))) continue;
    type Face = {mesh?:{type?:string;color?:number;params?:Record<string,number>}};
    const nodes=(asset.modelJson as {nodes?:Face[]}|null)?.nodes;
    if (!Array.isArray(nodes)) continue;
    let light=0, area=0;
    for (const node of nodes) {
      const mesh=node?.mesh;
      if (mesh?.type!=='box' || typeof mesh.color!=='number' || !mesh.params) continue;
      const {width:w,height:h,depth:d}=mesh.params;
      const weight=w*h+w*d+h*d;
      if (!Number.isFinite(weight) || weight<=0) continue;
      area+=weight;
      if (brightness(mesh.color)>=180) light+=weight;
    }
    if (area>0) {
      total+=count;
      if (light>area*.5) pale+=count;
    }
  }
  return pale>=6 && pale>total*.5;
}

function brightness(rgb: number) {
  return ((rgb>>16)&255)*.213 + ((rgb>>8)&255)*.715 + (rgb&255)*.072;
}

function contrastWall(wall: RoomFinish, operations: readonly MapOperation[], assets: ReadonlyMap<string,MapAsset>) {
  const value=(sample: RoomFinish)=>brightness(parseInt(sample.palette[0].slice(1),16));
  if (value(wall)<180 || !repeatedLightHosts(operations,assets)) return wall;
  const group=finishCollections.find(c=>c.looks.some(l=>l.wall.id===wall.id));
  return group?.looks.map(l=>l.wall).filter(s=>s.finishStyle===wall.finishStyle && value(s)<135)
    .sort((a,b)=>value(a)-value(b))[0] ?? wall;
}

export function manduckIndoorLighting(map: EditableMap, prompt: string, operations: readonly MapOperation[],
  automatic?: string | RoomFinishChoice, selected?: RoomFinishChoice, assets?: ReadonlyMap<string,MapAsset>): MapOperation[] {
  if (map.sceneMode !== 'indoor' || !map.room || map.confirmedAt != null || map.objects.length ||
      map.renderSchemeId || map.interiorArtDirection) return [];
  const manual=normalizeFinishChoice(selected);
  const existingLight=map.lighting.indoorPreset || operations.some(op=>op.type==='map.update' && op.lighting?.indoorPreset);
  if (existingLight && !manual) return [];
  const explicitSurface = /mandala-|#[0-9a-f]{6}|墙纸|壁纸|墙色|墙面|[白灰红黄蓝绿黑粉紫色]墙|地板|地砖|地面(?:材质|颜色|铺|用|刷)|天花板|顶棚|保留.*材质|wallpaper|flooring|floor finish|ceiling finish|(?:white|dark|blue|wood|oak|painted) (?:walls?|floor)/i;
  // A description of visible light is not an instruction to skip the rig.
  const explicitLight = /(?:保留|沿用|保持|锁定|勿改|不要|不改|不调|关闭|原有|手动|自定义)[^，。]{0,9}(?:灯光|灯位|布光|照明)|(?:灯光|灯位|布光|照明)[^，。]{0,6}(?:不变|保持|不动|关闭|手动|自定义)|开灯|关灯|无灯|[冷暖白红蓝黄]光|明暗|昏暗|lighting|no lights/i;
  const prior = [...operations].reverse().find(op=>op.type==='interior.art-direction.set')?.artDirection;
  if (prior?.finishSettings?.locked?.length || (!manual && explicitLight.test(prompt))) return [];
  const keepLight=existingLight || explicitLight.test(prompt) || (manual && !manual.look)
    || operations.some(op=>op.type==='sun.set')
    || map.lighting.sunPosition.some((n,i)=>n!==DEFAULT_SUN_POSITION[i]);
  // Explicit controls win even if the script forgot the call or picked a different kit.
  const ai = typeof automatic==='string' ? {look:automatic} : automatic;
  const {look,wall:proposedWall,floor}=resolveFinishChoice(explicitSurface.test(prompt) ? undefined : ai,manual);
  const wall=proposedWall && assets && !manual && !/纯白|雪白|全白|白色为主|浅色调|浅墙|白瓷墙|white walls?|all[- ]white/i.test(prompt)
    ? contrastWall(proposedWall,operations,assets) : proposedWall;
  const selectedTheme=look?.light ?? roomTheme(map.name) ?? roomTheme(prompt);
  // Unknown topics and surface-only instructions still need lighting. Don't
  // substitute a wall/floor scheme when only the rig was missing.
  const theme=selectedTheme ?? 'gallery';
  const lighting=(glass:boolean): MapOperation[]=>{
    if (keepLight) return [];
    const daylight=!glass && wantsDaylight(map,prompt,operations);
    const changes:MapOperation[]=[{type:'map.update',lighting:{
      indoorPreset:theme,...(daylight ? {indoorDaylight:true} : {})
    }}];
    if (daylight) changes.push({type:'sun.set',point:[-8.55,31+map.room!.size[1]*.35,theme==='clean-daylight' ? 7.6 : 8.85]});
    return changes;
  };
  if ((!selectedTheme && !wall && !floor) || (!manual && explicitSurface.test(prompt)))
    return lighting(prior?.surfaces?.ceiling?.recipe==='glass.panel');
  const surfaces = roomFinishes(theme, look ? '' : map.name+' '+prompt);
  if (manual && !manual.look && prior?.surfaces) Object.assign(surfaces,prior.surfaces);
  if (floor) surfaces.floor=finishRecipe(floor);
  if (wall) surfaces.north=surfaces.south=surfaces.east=surfaces.west=finishRecipe(wall);
  if (look) {
    if (theme === 'warm-workshop') surfaces.ceiling = {
      recipe:'ceiling.panel',palette:['#cdb99c','#948470'],scale:2.45,jointWidth:.015,roughness:.9
    };
    if (look.id === 'bay') surfaces.ceiling = {
      recipe:'ceiling.panel',palette:['#809fa9','#385661'],scale:2.1,jointWidth:.04
    };
  }
  if (prior?.surfaces?.ceiling?.recipe === 'glass.panel') surfaces.ceiling=prior.surfaces.ceiling;
  // The editor multiplies procedural colours by the box tint; avoid applying
  // the empty scene's brown tint a second time to the ceramic or plaster.
  const colors = Object.fromEntries(ROOM_SURFACES.filter(side=>!surfaces[side].materialId).map(side=>[side,'#ffffff']));
  const [update,...sun]=lighting(surfaces.ceiling.recipe==='glass.panel');
  return [
    {type:'map.update', ...(update?.type==='map.update' ? {lighting:update.lighting} : {}), colors},
    ...sun,
    {type:'interior.art-direction.set',artDirection:{
      ...prior, surfaces, palette:surfaces.west.palette, finishSettings:{...prior?.finishSettings,uniformWalls:!!wall}
    }}
  ];
}
