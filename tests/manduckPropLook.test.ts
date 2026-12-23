import { expect, it } from 'vitest';
import { createEmptyMap, createMapObject, normalizeMap, type MapAsset } from '../src/shared/map';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { applyPropLook, paintedAsset, choosePropLooks, readPropLook, differentTone, propFinishes } from '../src/shared/manduckPropLook';
import { getMandalaMaterial } from '../src/shared/mandalaMaterials';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';

const node=(id:string,color:number,material={})=>({id,mesh:{type:'box',params:{width:2,height:1,depth:1},color,material}});
const stock={id:'desk',name:'接待桌',tags:['role-host'],modelJson:{nodes:[
  node('front',0xe84821,{stockFinish:'timber',materialId:'mandala-alchemy-wood-oak'}),
  node('leg',0xb93318),node('label',0xe84821),node('glass',0xe84821,{opacity:.7}),
  node('lamp',0xe84821,{emissive:0xee9988}),node('brass',0xebbd63,{materialId:'mandala-alchemy-gold'}),
  node('handle',0x253783)
]}} as unknown as MapAsset;
it('tints the body, retains detail, relief, and separate original, paint and finish variants',()=>{
  const blue=paintedAsset(stock,{tone:'marine'});
  const sample=stock.modelJson as {nodes:ReturnType<typeof node>[]};
  const model=blue.modelJson as typeof sample;
  expect(model.nodes[0].mesh.color).not.toBe(0xe84821);
  expect(model.nodes[0].mesh.color).not.toEqual(model.nodes[1].mesh.color);
  expect(model.nodes[0].mesh.material).toEqual(sample.nodes[0].mesh.material);
  expect(model.nodes.slice(2)).toEqual(sample.nodes.slice(2));
  expect(sample.nodes[0].mesh.color).toBe(0xe84821);
  expect(paintedAsset(stock,undefined)).toBe(stock);
  const fabric=paintedAsset(stock,{finish:'linen',tone:'marine'});
  expect((fabric.modelJson as typeof sample).nodes[0].mesh.material).toMatchObject({stockFinish:'linen'});
  expect(fabric.id).not.toBe(blue.id);
  for(const f of propFinishes) if(f.materialId)expect(getMandalaMaterial(f.materialId)).toBeDefined();
});
it('keeps saturated produce, lettering and silver trays intact beside a muted green body',()=>{
  const nodes=[node('m1',0x69876a),node('m2',0x91ad87),node('m3',0x689449),
    node('m4',0xf4ead5),node('m5',0x687777,{stockFinish:'enamel'})];
  const model=paintedAsset({...stock,modelJson:{nodes}},{tone:'marine',finish:'farm-wood-walnut'}).modelJson as {nodes:typeof nodes};
  expect(model.nodes[1].mesh.color).not.toBe(nodes[1].mesh.color);
  expect(model.nodes.slice(2)).toEqual(nodes.slice(2));
});
it('only touches unlocked matching instances on request and round trips through the map',()=>{
  const map=createEmptyMap('房间');
  const [a,b,c,d]=map.objects=['desk','desk','desk','other'].map(id=>createMapObject('桌',id));
  c.locked=true;
  expect(applyPropLook(map.objects,a,{tone:'jade'},false)).toBe(1);
  expect(b.propLook).toBeUndefined();
  expect(applyPropLook(map.objects,a,{tone:'marine'},true)).toBe(2);
  expect([c.propLook,d.propLook]).toEqual([undefined,undefined]);
  expect(normalizeMap(JSON.parse(JSON.stringify(map))).objects.slice(0,2).map(o=>o.propLook)).toEqual([{tone:'marine'},{tone:'marine'}]);
  expect(readPropLook({finish:'bogus',tone:'<html>'})).toBeUndefined();
  expect(differentTone('jade',0)).not.toBe('jade');
  applyPropLook(map.objects,a,undefined,true);
  expect(a.propLook).toBeUndefined();
});
it('keeps optional palette hints inside known zones and preserves old drafts',()=>{
  const design={idea:'多区',zones:[['a','接待',[-8,0,14,14],0,[6,3,1],20],['b','展览',[8,0,14,14],0,[6,3,1],20]],
    routes:[['f','fast','a','b'],['r','hide','a','b']],watch:[0,0,0]};
  const plan=parseManduckPlan(JSON.stringify({...design,tones:{main:'jade',a:'marine',nope:'coral',b:77}}))!;
  expect(plan.tones).toEqual({main:'jade',a:'marine'});
  expect(parseManduckPlan(JSON.stringify(design))?.tones).toBeUndefined();
  const objects=Array.from({length:12},()=>({...createMapObject('a','desk'),designGroupId:'a'}));
  const run=()=>choosePropLooks(objects,new Map([['desk',stock]]),plan.tones!,31);
  run(); const initial=objects.map(o=>o.propLook?.tone);
  expect(initial.some(Boolean)).toBe(true);
  expect(initial.every(t=>!t||t==='jade'||t==='marine')).toBe(true);
  run();expect(objects.map(o=>o.propLook?.tone)).toEqual(initial);
});
it('carries the brief through real scene operations and respects a user-specified finish',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const map=createEmptyMap('会议室','hall',size,'voxel','indoor',size);
  const desk={...stock,modelJson:{nodes:[node('table',0xb65327)]}};
  const design={idea:'会议室',tones:{main:'marine',a:'honey'},
    zones:[['a','工作区',[-9,0,32,22],0,[20,13,1],22],['b','演讲区',[18,0,16,22],0,[6,4,0],18]],
    routes:[['rush','fast','a','b'],['back','hide','a','b']],watch:[24,0,8]};
  const run=(preserveFinishes:boolean)=>{
    const suggestion=executeMapCodePlan("function plan(api){api.compose([{zone:'a',pattern:'aisle',series:true,signature:'desk',items:['desk'],count:10}])}",
      map,[desk],{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',
        manduckIntent:'会议室',levelDesign:JSON.stringify(design),preserveFinishes,spatialPolicy:'diagnose'});
    return applyMapOperations({...map,assets:[desk]},suggestion.operations).objects.filter(o=>o.assetId===desk.id);
  };
  const auto=run(false),original=run(true);
  expect(auto.some(o=>o.propLook)).toBe(true);
  expect(auto.map(o=>o.transform)).toEqual(original.map(o=>o.transform));
  expect(original.every(o=>!o.propLook)).toBe(true);
});
