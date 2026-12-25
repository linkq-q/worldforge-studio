import { applyTerrainSurfaceInPlace } from '../src/shared/terrainGeneration';
import { expect, it } from 'vitest';
import { ribbonWindows } from '../src/server/manduckRibbonWindows';
import { createEmptyMap, createMapObject, getMapObjectVisualAabbs, normalizeMap, placeRoomOpeningObjectInPlace, type MapAsset } from '../src/shared/map';
import { calculateModelVisualBounds } from '../src/shared/modelBounds';
import { isSiteMaterial } from '../src/shared/manduckGround';
import { choosePropLooks, paintedAsset, readPropLook } from '../src/shared/manduckPropLook';

it('keeps island sand through placement and reload, rejecting unknown site finishes',()=>{
  const map=createEmptyMap();
  for(const materialId of ['site-island-sand','site-missing']){
    applyTerrainSurfaceInPlace(map,{surface:'sand',zoneId:materialId,materialId,region:{kind:'circle',center:[0,0],radius:3}});
  }
  expect(normalizeMap(map).visualSemantics.zones.map(z=>z.materialId)).toEqual(['site-island-sand',undefined]);
});

it('keeps the selected island sand ID on reload without changing unassigned sand', () => {
  const map = createEmptyMap();
  map.visualSemantics.zones = [
    { id:'beach', tags:['sand'], center:[0,0], radius:4, intensity:1, materialId:'site-island-sand' },
    { id:'old', tags:['sand'], center:[0,0], radius:4, intensity:1 }
  ];
  expect(isSiteMaterial('site-island-sand')).toBe(true);
  expect(normalizeMap(map).visualSemantics.zones.map(z => z.materialId)).toEqual(['site-island-sand', undefined]);
});

it('finishes inherited wood, direct tags and old wood samples without affecting metal, glazing or older maps', () => {
  const wood = [{tag:'base',value:'wood',variant:'oak'}];
  const mesh = {type:'box',color:0xb48a50,params:{width:2,height:.3,depth:1}};
  const nodes = [
    {id:'frame',tags:wood}, {id:'panel',parent:'frame',mesh}, {id:'leg',mesh,tags:wood},
    {id:'brace',parent:'frame',tags:[{tag:'base',value:'metal'}],mesh},
    {id:'pane',parent:'frame',mesh:{...mesh,material:{transparent:true,opacity:.24}}},
    {id:'ledge',mesh:{...mesh,material:{materialId:'mandala-farm-wood-pine'}}},
    {id:'bar',mesh,tags:[{tag:'catalog-material',value:'mandala-alchemy-wood-dark'}]},
    {id:'cork',mesh:{...mesh,material:{materialId:'mandala-alchemy-wood-cork'}}},
    {id:'glass',mesh,parent:'frame',tags:[{tag:'catalog-material',value:'mandala-room-glass'}]}
  ];
  const asset = {id:'oak',name:'test',modelJson:{nodes}} as unknown as MapAsset;
  const saved = JSON.stringify(asset);
  const finish = 'workshop-timber';
  expect(readPropLook({tone:'jade',finish})).toEqual({tone:'jade',finish});
  const output = (paintedAsset(asset,{finish}).modelJson as {nodes:typeof nodes}).nodes;
  for (const i of [1,2,5,6]) {
    expect(output[i].mesh).toMatchObject({color:mesh.color,material:{
      materialId:'mandala-alchemy-gallery-timber',stockFinish:'timber'
    }});
  }
  expect(output[0].tags ?? []).toHaveLength(0);
  expect(output[2].tags ?? []).toHaveLength(0);
  expect(output[6].tags ?? []).toHaveLength(0);
  expect(output.slice(3,5)).toEqual(nodes.slice(3,5));
  expect(output.slice(7)).toEqual(nodes.slice(7));
  expect(JSON.stringify(asset)).toBe(saved);
  expect(paintedAsset(asset)).toBe(asset);
  const tree = {...asset,tags:['tree']};
  expect(paintedAsset(tree,{finish})).toBe(tree);
});

it('layers automated row tints on opted-in timber and keeps an authored look unchanged', () => {
  const a = {id:'desk',tags:['role-host']} as MapAsset;
  const objects = Array.from({length:12},()=>({...createMapObject('desk','desk'),designGroupId:'a'}));
  for (const o of objects) o.propLook={finish:'workshop-timber'};
  objects[0].propLook={finish:'linen'};
  objects[1].propLook={tone:'honey',finish:'workshop-timber'};
  choosePropLooks(objects,new Map([[a.id,a]]),{main:'jade',a:'marine'},33);
  expect(objects[0].propLook).toEqual({finish:'linen'});
  expect(objects[1].propLook).toEqual({tone:'honey',finish:'workshop-timber'});
  expect(objects.slice(2).some(o=>o.propLook?.tone==='jade')).toBe(true);
  expect(objects.slice(2).every(o=>o.propLook?.finish==='workshop-timber')).toBe(true);
});

it('uses clear glazing within the actual measured opening on each wall', () => {
  for (const [i,a] of ribbonWindows().entries()) {
    const b = calculateModelVisualBounds(a.modelJson);
    const [width,height] = [[7.2,2.4],[10.8,3.2],[14.4,3.6]][i];
    expect(b.max[0]-b.min[0]).toBeCloseTo(width);
    expect(b.max[1]-b.min[1]).toBeCloseTo(height);
    const panes = (a.modelJson as {nodes:{mesh:{material:{transparent?:boolean;opacity?:number}}}[]}).nodes
      .filter(n=>n.mesh.material.transparent);
    expect(panes).toHaveLength(4+2*i);
    expect(panes.every(n=>(n.mesh.material.opacity ?? 1)<.3)).toBe(true);
    const map = createEmptyMap('room','room',[60,14,60],'voxel','indoor',[40,10,32]);
    map.assets = [a];
    for (const wall of ['north','south','west','east'] as const) {
      map.room!.openings = [{id:'window',kind:'window',wall,bottom:2,offset:1,width,height}];
      map.objects = [{...createMapObject(a.name,a.id), roomOpeningId:'window'}];
      const normalized = normalizeMap(map);
      expect(normalized.room!.openings[0]).toMatchObject({width,height});
      expect(normalized.objects[0].roomOpeningId).toBe('window');
      placeRoomOpeningObjectInPlace(normalized,normalized.objects[0]);
      const axis = wall==='north' || wall==='south' ? 0 : 2;
      const box = getMapObjectVisualAabbs(normalized)[0];
      expect(box.max[axis]-box.min[axis]).toBeCloseTo(width);
      expect((box.max[axis]+box.min[axis])/2).toBeCloseTo(normalized.room!.position[axis]+1);
      expect(box.min[1]).toBeCloseTo(normalized.room!.position[1]+2);
      expect(box.max[1]-box.min[1]).toBeCloseTo(height);
    }
  }
});
