import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, type MapAsset } from '../src/shared/map';
import { changeStructureKit, structureKits, structureKitBrief, matchStructureKit } from '../src/shared/structureKit';
import { renderFoundationAppearance } from '../src/client/mapEditor';
import { applyMapOperations } from '../src/shared/mapOperations';
import { assetSlots, withAssetSlots } from '../src/shared/mapAssetMetadata';
import { foundationSkinBox, foundationVisualSkinBox, foundationDeckPanels } from '../src/shared/mapFoundation';
import { buildMapMeshCollisionWorld } from '../src/client/mapMeshCollision';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

function family(id:string, name:string): MapAsset[] {
  const box=(width:number,height:number,depth:number)=>({type:'box',params:{width,height,depth}});
  const base={mode:'voxel' as const, prompt:name, createdAt:1, updatedAt:1,
    colliderPlan:{version:1 as const,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
  return ['stairs','deck','rail','post'].map((slot,i)=>({
    ...base, id:'asset-'+id+'-'+i, name:name+slot, tags:['kit-'+id,'slot:'+slot,'role-structure'],
    modelJson:{nodes:i===0 ? [
      ...Array.from({length:12},(_,n)=>({id:'tread'+n,transform:{pos:[0,n*.25,n*.5-2.75]},mesh:box(2.4,.25,.5)})),
      {id:'leftRail',transform:{pos:[-1.15,1.9,.25]},mesh:box(.1,1,.25)}
    ] : [{id:slot,mesh:i===1?box(4,.3,3):i===2?box(3,1,.12):box(.28,3,.28)}]}
  }));
}
const wood=family('oak','木质书屋');
const iron=family('iron','钢铁车间');
const assets=[...wood,...iron];
const deck="api.foundation({position:[0,3,4],width:10,depth:4,cornerRadius:0,thickness:.3,support:'deck',posts:'corners'});";
const stair="api.ramp({from:[0,0,-4],to:[0,3,2],width:2.4,stairs:true});";
function plan(code=deck+stair, legacyApis=false, library=assets) {
  const map=createEmptyMap('钢铁车间','test',[26,10,24],'voxel','indoor',[26,10,24]);
  map.assets=library;
  const suggestion=executeMapCodePlan('function plan(api){'+code+'}',map,library,
    {scope:'scene',promptMode:'main',legacyApis});
  return normalizeMap(applyMapOperations(map,suggestion.operations));
}
describe('structure kits',()=>{
  it('prefers dedicated finish sets only when both the scene and the complete kit match',()=>{
    const library=[...family('stone','石宫'),...family('loft','谷仓'),...family('day','薄荷白瓷'),
      ...family('spa','汤泉竹庭'),...family('stage','绛绒剧院')];
    const choose=(theme:string)=>matchStructureKit(structureKits(library),theme)?.id;
    expect(choose('小小宠物医院，有木质接待台')).toBe('kit-day');
    expect(choose('温泉旅馆浴场')).toBe('kit-spa');
    expect(choose('雨夜旧戏院')).toBe('kit-stage');
    expect(choose('小小宠物医院，指定 kit-stone')).toBe('kit-stone');
    expect(choose('酿酒修道院')).toBe('kit-loft');
    expect(choose('古典博物馆')).toBe('kit-stone');
    expect(matchStructureKit(structureKits(library.filter(a=>a.id!=='asset-day-1')),'诊所')?.id).toBe('kit-stone');
  });

  it('chooses the room palette before the first library row and treats script posts as optional',()=>{
    const library=[...family('foundry','铸造厂'),...family('stone','石宫'),...family('loft','谷仓')];
    const run=(manduckIntent:string,name='旧戏院')=>{
      const map=createEmptyMap(name,'t',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
      map.assets=library;
      const result=executeMapCodePlan('function plan(api){'+deck+'}',map,library,
        {scope:'scene',promptMode:'main',legacyApis:false,manduckIntent});
      return applyMapOperations(map,result.operations);
    };
    const theatre=run('红绒舞台和包厢');
    expect(theatre.objects.find(o=>o.foundation)?.foundation?.kit).toBe('kit-loft');
    expect(theatre.objects.some(o=>o.assetId?.endsWith('-3'))).toBe(false);
    expect(run('请给夹层加四根柱子').objects.some(o=>o.assetId?.endsWith('-3'))).toBe(true);
    expect(run('请不要立柱','宠物医院').objects.find(o=>o.foundation)?.foundation?.kit).toBe('kit-stone');
    const brief=structureKitBrief(library,'宠物医院');
    expect(brief).toContain('深蓝钢');
    expect(brief).not.toContain('kit:"kit-foundry"');
    expect(brief).not.toContain('posts:"corners"');
  });

  it('keeps the author’s kit and accessory slot during semantic retagging',()=>{
    expect(withAssetSlots(iron[2],['rail','kit-wrong'])).toEqual(['role-structure','slot:rail','kit-iron','rail']);
    expect(assetSlots(iron[3])).toEqual(['post']);
  });
  it('selects a whole family by scene, fits the stair surface, keeps side rails and dresses the deck',()=>{
    const map=plan();
    const flight=map.objects.find(o=>o.foundation?.top==='steps')!;
    const upper=map.objects.find(o=>o.foundation?.support==='deck')!;
    expect(flight.assetId).toBe(iron[0].id);
    expect(upper.assetId).toBe(iron[1].id);
    expect(foundationVisualSkinBox(upper.foundation!)).toBeDefined();
    expect(flight.foundation?.walkSurface).toBe('continuous');
    expect(foundationSkinBox(flight.foundation!)).toBeUndefined();
    const attached=map.objects.filter(o=>o.parentId===upper.id);
    expect(attached.some(o=>o.assetId===iron[2].id)).toBe(true);
    expect(attached.some(o=>o.assetId===iron[3].id)).toBe(true);
    const world=buildMapMeshCollisionWorld(map);
    const [x,y,z]=flight.transform.position;
    expect(world.raycastFirst([x,y+5,z],[0,-1,0],6)?.point[1]).toBeCloseTo(1.5);
    expect(world.raycastFirst([x,y+2.1,z+.25],[-1,0,0],2)?.meshId).toBe('map:'+flight.id);
  });
  it('honours the explicit family on later flights, leaves old collisions untouched',()=>{
    const map=plan(deck.replace('width:10',"kit:'kit-oak',width:10")+stair);
    expect(map.objects.filter(o=>o.foundation).map(o=>o.assetId)).toEqual([wood[1].id,wood[0].id]);
    const old=plan(deck+stair,true);
    expect(old.objects.find(o=>o.foundation?.top==='steps')?.foundation).not.toHaveProperty('walkSurface');
  });
  it('never fills a notch with a rectangular skin or revives disabled posts',()=>{
    const map=plan("api.foundation({position:[0,3,3],shape:'polygon',support:'deck',posts:'none',points:[[-4,-3],[4,-3],[4,3],[2,3],[1,0],[-4,0]]});");
    const deck=map.objects.find(o=>o.foundation)!;
    expect(deck.assetId).toBe(iron[1].id);
    expect(foundationSkinBox(deck.foundation!)).toBeUndefined();
    expect(foundationSkinBox({...deck.foundation!,kit:undefined})).toBeDefined();
    const world=buildMapMeshCollisionWorld(map,new Set(['scene']));
    const at=(x:number,z:number)=>world.raycastFirst([x,3.2,z],[0,-1,0],.8)?.meshId;
    expect(at(-2,4)).toBeUndefined();
    expect(at(1.5,3.5)).toBe('map:'+deck.id);
    expect(at(1.5,5.5)).toBeUndefined();
    expect(at(2.1,5.5)).toBe('map:'+deck.id);
    expect(at(-2,2)).toBe('map:'+deck.id);
    expect(map.objects.some(o=>o.assetId===iron[3].id)).toBe(false);
  });
});

it('shows only complete kits and swaps linked rail and post assets alongside the floor and stair',()=>{
  const map=plan();
  const flight=map.objects.find(o=>o.foundation?.top==='steps')!;
  const menu=renderFoundationAppearance(flight.foundation!,iron[0],[],[...assets,...family('bad','broken').slice(0,1)]);
  expect(menu).toContain('data-structure-kit="kit-oak"');
  expect(menu).not.toContain('kit-bad');
  expect(structureKitBrief(assets)).toContain('kit-iron');
  const old=map.objects.map(o=>o.transform.position);
  const applied=changeStructureKit(map,assets,'kit-iron',structureKits(assets)[0]);
  expect(applied).toBe(map.objects.length);
  expect(map.objects.map(o=>o.transform.position)).toEqual(old);
  expect(map.objects.every(o=>o.assetId?.startsWith('asset-oak-'))).toBe(true);
  expect(normalizeMap(map).objects.find(o=>o.foundation?.top==='steps')!.foundation).toMatchObject({kit:'kit-oak',walkSurface:'continuous'});
});
it('keeps all members when a requested accessory is missing',()=>{
  const map=plan(), before=JSON.stringify(map);
  const target=structureKits(wood.slice(0,2))[0];
  expect(()=>changeStructureKit(map,assets,'kit-iron',target)).toThrow(/缺少/);
  expect(JSON.stringify(map)).toBe(before);
});

it('fits a tilted kit ramp by the top face of its thick board without changing the legacy box',()=>{
  const angle=-Math.atan(.5), h=.2;
  const modelJson={nodes:[{id:'plank',transform:{quat:[Math.sin(angle/2),0,0,Math.cos(angle/2)]},
    mesh:{type:'box',params:{width:2.4,height:h,depth:Math.hypot(3,6)}}}]};
  const incline={...iron[0],id:'asset-iron-ramp',tags:['kit-iron','slot:ramp'],modelJson};
  const map=plan(deck+stair.replace('stairs:true','stairs:false'),false,[...iron,incline]);
  const flight=map.objects.find(o=>o.foundation?.top==='slope')!;
  expect(flight.assetId).toBe(incline.id);
  const f=flight.foundation!;
  const visual=foundationVisualSkinBox(f,modelJson)!;
  expect(visual.min[1]).toBeCloseTo(-1.5-h*Math.cos(angle),4);
  expect(visual.max[1]).toBeCloseTo(1.5,4);
  expect(visual.min[2]).toBeCloseTo(-flight.foundation!.depth/2,4);
  expect(foundationVisualSkinBox({...f,kit:undefined},modelJson)!.min[1]).toBeCloseTo(-1.5,4);
  expect(foundationSkinBox(f)).toBeUndefined();
});

it('keeps the family when the layout sends both a kit and explicit asset references',()=>{
  const scripted=deck.replace('width:10',"kit:'kit-oak',assetId:'asset-oak-1',width:10")
    +stair.replace('width:2.4',"assetId:'asset-oak-0',width:2.4")
    +stair.replaceAll('[0,','[3,');
  const map=plan(scripted);
  expect(map.objects.filter(o=>o.foundation).map(o=>o.foundation!.kit)).toEqual(['kit-oak','kit-oak','kit-oak']);
  expect(map.objects.some(o=>o.parentId&&o.assetId===wood[2].id)).toBe(true);
  changeStructureKit(map,assets,'kit-oak',structureKits(assets)[1]);
  expect(map.objects.every(o=>o.assetId?.startsWith('asset-iron-'))).toBe(true);
});

it('tiles long bays at authored scale, leaves older decks as a single model',()=>{
  const map=plan(deck.replace('width:10','width:24').replace('depth:4','depth:6'));
  const f=map.objects.find(o=>o.foundation)!.foundation!;
  const sizes={min:[-2,0,-1.5] as [number,number,number],max:[2,.3,1.5] as [number,number,number]};
  const panels=foundationDeckPanels(f,sizes)!;
  expect(panels).toHaveLength(12);
  expect(panels.every(p=>Math.abs(p.box.max[0]-p.box.min[0]-4)<.001)).toBe(true);
  expect(foundationDeckPanels({...f,kit:undefined},sizes)).toBeUndefined();
});

it('uses each panel’s actual mesh gaps while a historic bound model remains a single piece',()=>{
  const slotted={...iron[1],modelJson:{nodes:[-1,1].map(side=>({
    id:'half'+side,transform:{pos:[side*1.25,0,0]},mesh:{type:'box',params:{width:1.5,height:.3,depth:3}}
  }))}};
  const map=plan("api.foundation({position:[0,3,4],width:8,depth:3,cornerRadius:0,support:'deck'});",
    false,[iron[0],slotted]);
  const occupied=()=>{
    const world=buildMapMeshCollisionWorld(map,new Set(['scene']));
    return [-2,.1,2].map(x=>!!world.raycastFirst([x,3.2,4],[0,-1,0],.8));
  };
  expect(foundationSkinBox(map.objects[0].foundation!)).toBeUndefined();
  expect(occupied()).toEqual([false,true,false]);
  delete map.objects[0].foundation!.kit;
  expect(occupied()).toEqual([true,false,true]);
});

it('routes the shared walk entry around an open atrium even where the outer polygon spans the entire width',()=>{
  const map=plan("api.foundation({position:[0,3,0],shape:'polygon',support:'deck',posts:'none',points:[[-8,-6],[8,-6],[8,6],[-8,6],[-8,3],[4,3],[4,-3],[-8,-3]]});");
  const slab=map.objects.find(o=>o.foundation)!;
  expect(foundationSkinBox(slab.foundation!)).toBeUndefined();
  expect(foundationVisualSkinBox(slab.foundation!)).toBeDefined();
  const world=buildMapMeshCollisionWorld({...map,objects:[slab]},new Set(['scene']));
  const hit=(x:number,z:number)=>world.raycastFirst([x,3.4,z],[0,-1,0],1)?.meshId;
  expect([hit(0,-4),hit(0,0),hit(0,4),hit(6,0)]).toEqual(['map:'+slab.id,undefined,'map:'+slab.id,'map:'+slab.id]);
});
