import { describe, expect, it } from 'vitest';
import { createEmptyMap, createMapObject, getMapObjectVisualAabbs, normalizeMap, type MapAsset } from '../src/shared/map';
import { foundationSkinBox, foundationVisualSkinBox, normalizeMapFoundation } from '../src/shared/mapFoundation';
import { measureFoundationAccess } from '../src/shared/mapFoundationAccess';
import { applyMapOperations } from '../src/shared/mapOperations';
import { lintMap } from '../src/shared/mapLint';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { buildMapMeshCollisionWorld } from '../src/client/mapMeshCollision';

const appearance: MapAsset = {
  id:'asset-11223344-7890', name:'木梯', prompt:'木梯', tags:['slot:stairs','slot:ramp'],
  mode:'voxel', createdAt:1, updatedAt:1,
  modelJson:{nodes:[{id:'tread',mesh:{type:'box',params:{width:1,height:1,depth:2}}}]},
  colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
};
const landing = "api.foundation({position:[0.1,3,-19],width:3.8,depth:3.6,cornerRadius:0,support:'solid'});";
const stairs = "api.ramp({from:[9,0.5,-19],to:[1,3,-19],width:3.2,stairs:true});";
function plan(lines:string, legacyApis=false) {
  const base = createEmptyMap('坡梯', 'ramp-main', [68,16,64]);
  base.playerHeight = 1.8;
  base.playerRadius = 0.45;
  base.terrain.style = 'terrace';
  base.assets = [appearance];
  const { operations, diagnostics } = executeMapCodePlan(`function plan(api){${lines}}`, base, [appearance],
    {scope:'scene', promptMode:'main', legacyApis});
  const map = normalizeMap(applyMapOperations(base, operations));
  const flight = map.objects.find(o=>o.foundation?.top && o.foundation.top!=='level')!;
  return {map,flight,diagnostics};
}

describe('first-pass outdoor ramps', () => {
  it('fits visible treads to the walked rise without squashing rails into the steps', () => {
    const {map, flight} = plan(stairs + landing);
    const model = { nodes: [
      ...Array.from({length:10}, (_,i) => ({
        id:'tread'+i, transform:{pos:[0,i*0.25,-4.5+i]},
        mesh:{type:'box',params:{width:3,height:0.25,depth:1}}
      })),
      {id:'leftRail',transform:{pos:[-1.5,2.4,4.5]},mesh:{type:'box',params:{width:0.1,height:1,depth:0.1}}}
    ]};
    map.assets![0].modelJson = model;
    const slot = flight.foundation!;
    const skin = foundationVisualSkinBox(slot, model)!;
    expect(skin.max[1]).toBeGreaterThan(2.9);
    expect(skin.min[1]).toBeCloseTo(-0.125,1);
    expect(foundationVisualSkinBox({...slot,walkSurface:undefined},model)?.max[1]).toBeCloseTo(2.5);
    const bounds = getMapObjectVisualAabbs(map).find(b=>b.objectId===flight.id)!;
    expect(bounds.max[1]).toBeCloseTo(skin.max[1]+0.5);
    // Near the upper endpoint, the rail now stands above the continuous walk plane.
    const world = buildMapMeshCollisionWorld(map);
    expect(world.raycastFirst([2.35,3.25,-19],[0,0,-1],2)?.meshId).toBe('map:'+flight.id);
    expect(world.raycastFirst([5.5,5,-19],[0,-1,0],6)?.point[1]).toBeCloseTo(1.75);
  });

  it('retains only explicit side rail parts, their gaps, and removes them when the skin changes', () => {
    const {map,flight}=plan(stairs+landing);
    flight.transform.position=[0,0.5,0];
    flight.transform.rotation=[0,0,0];
    const asset = map.assets!.find(a=>a.id===flight.assetId)!;
    const mesh = {type:'box',params:{width:0.1,height:1.5,depth:0.2}};
    asset.modelJson={nodes:[
      {id:'steps',mesh:{type:'box',params:{width:3.2,height:1.8,depth:7}}},
      {id:'leftRail',name:'扶手',transform:{pos:[-1.5,0,0]}},
      {id:'support',parent:'leftRail',mesh,transform:{pos:[0,0.85,0]}},
      {id:'center',name:'扶手',mesh,transform:{pos:[0,0.85,0]}},
      {id:'timber',mesh,transform:{pos:[1.5,0.85,0]}}
    ]};
    const cast = (x:number,z:number)=>buildMapMeshCollisionWorld(map).raycastFirst([0,2.5,z],[x,0,0],2);
    expect(cast(-1,0)?.distance).toBeCloseTo(1.45);
    expect(cast(-1,1)).toBeNull();
    expect(cast(1,0)).toBeNull();
    flight.assetId=null;
    expect(cast(-1,0)).toBeNull();
  });

  it.each([true,false])('uses a continuous collider but still fits a skin on the slot (stairs=%s)', stairs => {
    const code = `api.ramp({from:[0,0.5,8], to:[0,2.5,2], width:2, stairs:${stairs}});`;
    const next = plan(code);
    const old = plan(code, true);
    expect(next.flight.assetId).toBe(appearance.id);
    expect(next.flight.foundation?.walkSurface).toBe('continuous');
    expect(foundationSkinBox(next.flight.foundation!)).toBeUndefined();
    expect(old.flight.foundation).not.toHaveProperty('walkSurface');
    expect(foundationSkinBox(old.flight.foundation!)).toBeDefined();
    const visual = (scene: typeof next) => getMapObjectVisualAabbs(scene.map).find(b=>b.objectId===scene.flight.id)!;
    expect(visual(next).min).toEqual(visual(old).min);
    expect(visual(next).max).toEqual(visual(old).max);
    const hit = (scene: typeof next) => buildMapMeshCollisionWorld(scene.map).raycastFirst([0,4,5],[0,-1,0],8);
    // The intentionally boxy skin used to place a full-height wall halfway up.
    expect(hit(old)?.point[1]).toBeCloseTo(2.5);
    expect(hit(next)?.point[1]).toBeCloseTo(1.5);
    expect(normalizeMapFoundation({...next.flight.foundation, top:'level'})).not.toHaveProperty('walkSurface');
  });

  it.each([stairs+landing,landing+stairs])('meets the solid landing regardless of declaration order', lines => {
    const {map,flight,diagnostics}=plan(lines);
    expect(flight.transform.position[0]).toBeCloseTo(5.5);
    expect(flight.foundation?.depth).toBeCloseTo(7);
    expect(measureFoundationAccess(map).unsafeLandings).toEqual([]);
    expect(diagnostics?.some(issue=>issue.code==='foundation.ramp-adjusted')).toBe(true);
  });

  it('does not move an old replay, a remote platform or a building plinth', () => {
    expect(plan(stairs+landing,true).flight.foundation?.depth).toBeCloseTo(8);
    expect(plan(stairs+landing.replace('0.1,3','0.1,2')).flight.foundation?.depth).toBeCloseTo(8);
    const plinth = "const id = api.place({assetId:'@11223344',position:[0.1,3,-19]});";
    expect(plan(stairs+plinth+landing.replace('position:', 'under:[id],position:')).flight.foundation?.depth).toBeCloseTo(8);
  });

  it('checks both landing pads with the player envelope and never moves blocking props', () => {
    const {map,flight} = plan(stairs);
    const box = createMapObject('低端挡箱');
    box.transform.position = [9.7,0.5,-19];
    box.transform.size = [1,2,4];
    map.objects.push(box);
    const before = structuredClone(map);
    expect(measureFoundationAccess(map).unsafeLandings).toEqual(expect.arrayContaining([
      expect.objectContaining({id:flight.id,end:'low',reason:'blocked'}),
      expect.objectContaining({id:flight.id,end:'high',reason:'unsupported'})
    ]));
    const warnings=lintMap(map).issues.filter(w=>w.code==='foundation.landing');
    expect(warnings).toHaveLength(2);
    expect(warnings.every(w=>!w.repaired)).toBe(true);
    expect(map).toEqual(before);
    box.visible=false;
    expect(measureFoundationAccess(map).unsafeLandings.map(e=>e.end)).toEqual(['high']);
  });

  it('checks net flight width and tolerates partial obstructions leaving a clear lane', () => {
    const {map,flight}=plan(stairs+landing);
    const box=createMapObject('偏置挡箱');
    box.transform.position=[9.7,0.5,-19];
    box.transform.size=[0.6,1,0.6];
    map.objects.push(box);
    expect(measureFoundationAccess(map).unsafeLandings).toEqual([]);
    flight.foundation!.width=.8;
    expect(measureFoundationAccess(map).unsafeLandings[0]?.reason).toBe('narrow');
  });
});

describe('quarter-turned outdoor decks', () => {
  const deck = (x:number) => `api.foundation({position:[${x},6,0],width:9.5,depth:20,rotationY:Math.PI/2,support:'deck'});`;
  const approach = (x:number,z=10) => `api.ramp({from:[${x},.5,24],to:[${x},6,${z}],width:3,stairs:true});`;
  const yaw = (lines:string,legacy=false) => plan(lines,legacy).map.objects
    .find(o=>o.foundation?.support==='deck')!.transform.rotation[1];

  it('restores the in-bounds direction only with a matching walkable stair end in either declaration order',()=>{
    for (const script of [deck(25)+approach(27),approach(27)+deck(25)]) {
      const {map,diagnostics}=plan(script);
      expect(map.objects.find(o=>o.foundation?.support==='deck')!.transform.rotation[1]).toBeCloseTo(0);
      expect(diagnostics?.some(d=>d.message.includes('转回'))).toBe(true);
    }
  });
  it('leaves in-bounds, still outside, mismatched, already connected and legacy layouts alone',()=>{
    const connected = 'api.ramp({from:[21,.5,-20],to:[21,6,-4.75],width:3,stairs:true});';
    for (const script of [deck(0)+approach(2),deck(31)+approach(31),deck(25)+approach(8),
        deck(25)+connected+approach(27),deck(25)+approach(25,14)]) {
      expect(yaw(script)).toBeCloseTo(Math.PI/2);
    }
    expect(yaw(deck(25)+approach(27),true)).toBeCloseTo(Math.PI/2);
  });
});
