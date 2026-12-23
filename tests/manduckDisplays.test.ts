import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fitsStockRequest } from '../src/server/manduckSelection';
import { counterOpening, furnishDisplays } from '../src/server/manduckDisplays';
import { createEmptyMap, createMapObject, normalizeMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { isAutomaticDetail, shuffleDressing } from '../src/shared/mapDressing';
import { displayReserve } from '../src/shared/displayReserve';
import { inspectModelSpace } from '../src/shared/modelBounds';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { MapStore } from '../src/server/mapStore';
import { bundledDisplaySet, bundledSceneAsset, manduckSceneLibrary } from '../src/server/manduckLibrary';

it('varies whole contents of repeated fixtures, keeping their frame, fixed children and saved versions', () => {
  const lib=manduckSceneLibrary();
  for (const key of ['ff345fd1','b8694637','398d82ec','0d2e0b26','22c55796','813fbfaf','85d05175','72ce11e0']) {
    const base=lib.find(a=>a.id.slice(6,14)===key)!;
    const stock=new Map([[base.id,base]]);
    const row=Array.from({length:6},(_,i)=>{
      const o=createMapObject('station',base.id);
      o.transform.position=[5*i,0,0];
      return o;
    });
    const child=createMapObject('fixed','child');
    child.parentId=row[4].id;
    const run=(s:string)=>furnishDisplays([...row,child],stock,[],43,s);
    const result=run('公共设施');
    expect(result.swaps.map(x=>x.host)).toEqual([1,2,3,5].map(i=>row[i].id));
    expect(result.swaps[0].to).not.toBe(result.swaps[1].to);
    expect(run('公共设施').swaps).toEqual(result.swaps);
    expect(run('要求一模一样').swaps).toHaveLength(0);
    expect(run('全部摆满').swaps).toHaveLength(0);
    for (const asset of result.assets) {
      expect(bundledSceneAsset(asset.id)).toEqual(asset);
      const nodes=(asset.modelJson as {nodes:{id:string;parent?:string}[]}).nodes;
      const ids=new Set(nodes.map(n=>n.id));
      expect(nodes.every(n=>!n.parent||ids.has(n.parent))).toBe(true);
      expect(nodes.length).toBeLessThan((base.modelJson as {nodes:unknown[]}).nodes.length);
      expect(asset.colliderPlan.boxes.length).toBeGreaterThan(0);
      if (base.colliderPlan.fallbackUsed) {
        expect(asset.colliderPlan.boxes.length).toBeGreaterThan(1);
        expect(asset.colliderPlan.boxes.every(b=>b.sourceNodeId && ids.has(b.sourceNodeId))).toBe(true);
      }
      if (key==='b8694637') {
        const freeSide=ids.has('cobalt') ? .55 : -.55;
        expect(asset.colliderPlan.boxes.some(b=>b.min[0]<freeSide && b.max[0]>freeSide &&
          b.min[1]<.85 && b.max[1]>.85 && b.min[2]<.42 && b.max[2]>.42)).toBe(false);
      }
    }
  }
});

async function shelves(seed: number, prompt = '社区图书馆') {
  const m = createEmptyMap('Library', 'test', [60, 12, 28], 'voxel', 'indoor', [60, 12, 28]);
  const lib = manduckSceneLibrary();
  const base = lib.find(a => a.tags?.includes('stocked') && a.tags.includes('use-classroom'))!;
  const levelDesign = JSON.stringify({
    idea:prompt, stock:['classroom'],
    zones:[['q','书架',[-12,0,24,22],0,[4,3,0],22],['r','通廊',[12,0,22,22],0,[5,3,0],20]],
    watch:[-22,0,-4], routes:[['one','fast','q','r'],['two','hide','q','r']]
  });
  let calls = 0;
  const result = await generateMapCodeSuggestion(prompt,m,lib,{
    approvedCode:`function plan(api) {
      for (let i=0; i<4; i++) api.place({assetId:'@${base.id.slice(6,14)}',position:[-21+6*i,0,0]});
    }`, levelDesign, reuseExistingAssets:true, gameplayProfile:'manduck', mode:'generate', promptMode:'main',
    scope:'scene', revisionMode:'first-pass', legacyApis:false, spatialPolicy:'diagnose', layoutPreferences:{ dressingSeed:seed },
    fetchImpl:async()=>{calls++;throw Error('unexpected planning');},
    createAsset:async()=>{calls++;throw Error('unexpected generation');}
  });
  expect(calls).toBe(0);
  expect(result.draftFallback).toBeUndefined();
  expect(result.generatedAssets).toHaveLength(0);
  const map = applyMapOperations({...m,assets:lib},result.operations);
  const rootDir = await mkdtemp(join(tmpdir(),'library-displays-'));
  try {
    const store = new MapStore({rootDir});
    return await store.hydrateMap(normalizeMap(JSON.parse(JSON.stringify({...map,assets:[]}))));
  } finally { await rm(rootDir,{force:true,recursive:true}); }
}

it('loads four distinct built-in arrangements by saved ID without buying models or moving the frame',async()=>{
  const map = await shelves(741,'防水图书馆，只有书怕水。');
  const hosts = map.objects.filter(o=>!o.parentId);
  expect(hosts).toHaveLength(4);
  expect(new Set(hosts.map(o=>o.assetId)).size).toBe(4);
  const displays = hosts.map(h=>map.assets!.find(a=>a.id===h.assetId)!);
  const g = displays.map(a=>inspectModelSpace(a.modelJson));
  for(const m of g) {
    expect(m.localBounds).toEqual(g[0].localBounds);
    expect(displayReserve(m,[1,1,1],'inside')).toBeDefined();
  }
  const byId = new Map(map.assets!.map(a=>[a.id,a]));
  expect(map.objects.every(o=>byId.has(o.assetId!))).toBe(true);
  const extra = map.objects.filter(isAutomaticDetail);
  expect(extra.length).toBeGreaterThan(0);
  expect(extra.length).toBeLessThanOrEqual(hosts.length*2);
  const rearranged = shuffleDressing(map,432);
  expect(rearranged.filter(o=>!o.parentId)).toEqual(hosts);
  expect(rearranged.filter(isAutomaticDetail).map(o=>o.transform)).not.toEqual(extra.map(o=>o.transform));
  const again = await shelves(741,'防水图书馆，只有书怕水。');
  expect(again.objects.map(o=>[o.assetId,o.transform])).toEqual(map.objects.map(o=>[o.assetId,o.transform]));
},30000);

it('varies the quantity of built-in shelf stock with a reproducible seed and preserves the saved frame',()=>{
  const base = manduckSceneLibrary().find(a=>a.tags?.includes('stocked') && a.tags.includes('use-classroom'))!;
  const hosts=Array.from({length:6},(_,i)=>{
    const h=createMapObject('shelf',base.id);h.transform.position=[5*i,0,0];return h;
  });
  const avail=new Map([[base.id,base]]);
  const picks=(seed:number,withPlan=false)=>{
    const plans=withPlan?[{hosts:hosts.map(h=>h.id),at:'inside' as const,items:['book']}]:[];
    const p=furnishDisplays(hosts,avail,plans,seed,'图书馆');
    return hosts.map(h=>p.swaps.find(t=>t.host===h.id)?.to??base.id);
  };
  const ids=picks(372);
  expect(picks(372)).toEqual(ids);
  expect(picks(372,true)).toEqual(ids);
  expect(picks(176)).not.toEqual(ids);
  const counts=ids.map(id=>{
    const a=bundledSceneAsset(id)!;
    const nodes=(a.modelJson as {nodes:{id:string;parent?:string}[]}).nodes;
    const keys=new Set(nodes.map(n=>n.id));
    expect(nodes.every(n=>!n.parent||keys.has(n.parent))).toBe(true);
    expect(a.colliderPlan.boxes.every(b=>!b.sourceNodeId||keys.has(b.sourceNodeId))).toBe(true);
    expect(inspectModelSpace(a.modelJson).localBounds).toEqual(inspectModelSpace(base.modelJson).localBounds);
    expect(displayReserve(inspectModelSpace(a.modelJson),[1,1,1],'inside')).toBeDefined();
    return nodes.filter(n=>/^stock_\d+$/.test(n.id)).length;
  });
  expect(Math.min(...counts)).toBeLessThan(Math.max(...counts)*.65);
  expect(furnishDisplays(hosts,avail,[],372,'所有陈列一致').swaps).toEqual([]);
});

it('only demands a front approach for stock with a real back across the worktop',()=>{
  const make=(width:number,height:number,y:number,z:number)=>({
    transform:{pos:[0,y,z]},mesh:{type:'box',params:{width,height,depth:.1}}
  });
  const base=manduckSceneLibrary().find(a=>a.tags?.includes('stocked')&&a.tags.includes('carry-top'))!;
  const stock=(width:number,y=.9)=>({...base,modelJson:{nodes:[
    {id:'top',transform:{pos:[0,.45,0]},mesh:{type:'box',params:{width:4,height:.9,depth:2}}},
    {id:'back',...make(width,1,y+.5,-.95)}
  ]}});
  expect(counterOpening(stock(4),1)).toBeCloseTo(-1.5);
  expect(counterOpening(stock(4),.75)).toBeCloseTo(-1);
  expect(counterOpening(stock(4),.36)).toBeUndefined();
  expect(counterOpening(stock(.3),1)).toBeUndefined();
  expect(counterOpening(stock(4,2),1)).toBeUndefined();
  expect(counterOpening({...stock(4),tags:['carry-top']},1)).toBeUndefined();
});

it('checks the final display size when explicit dimensions compensate for model scale',()=>{
  const base=manduckSceneLibrary().find(a=>a.tags?.includes('stocked')&&a.tags.includes('use-classroom'))!;
  const host=createMapObject('shelves',base.id);
  const arrange=()=>furnishDisplays([host],new Map([[base.id,base]]),[],12,'室内图书馆');
  const standard=arrange();
  expect(standard.optional[0].hosts).toEqual([host.id]);
  // The layout API represents a measured size with an inverse model scale.
  host.transform.size=[4,2,2];
  host.transform.scale=[.25,.5,.5];
  expect(arrange().optional).toEqual(standard.optional);
  host.transform.scale=[1,1,1];
  host.transform.size=[1,.18,.1];
  expect(arrange().optional).toEqual([]);
});

it('leaves a deliberately empty surface clear of optional accessories', async()=>{
  const map = await shelves(912,'社区图书馆，禁止添加额外小物');
  expect(map.objects.filter(isAutomaticDetail)).toHaveLength(0);
});

it('keeps the automatic structure lock but dresses newly generated stalls with the matching set',()=>{
  const a=manduckSceneLibrary().find(a=>a.tags?.includes('stocked')&&a.tags.includes('carry-top'))!;
  const group=Array.from({length:5},(_,i)=>{
    const o=createMapObject('food',a.id);
    o.id='stall-'+i;
    o.locked=true;
    o.transform.position=[-17+i*7,0,0];
    return o;
  });
  const {swaps,optional}=furnishDisplays(group,new Map([[a.id,a]]),[],456,'小摊连排，中间留空，只有面包怕雨');
  expect(new Set(swaps.map(d=>d.to)).size).toBe(3);
  expect(optional[0].hosts).toHaveLength(5);
  expect(group.every(o=>o.locked && o.assetId===a.id)).toBe(true);
});

it('bakes unique IDs with the same structural boxes, safe headroom and real editable extras for every family',()=>{
  const catalog=manduckSceneLibrary();
  const ids=new Set(catalog.map(a=>a.id));
  const displays=catalog.filter(a=>a.tags?.includes('stocked'));
  expect(displays.length).toBeGreaterThan(0);
  for (const base of displays) {
    const {versions,loose}=bundledDisplaySet(base.id)!;
    expect(versions).toHaveLength(3);
    expect(loose.length).toBeGreaterThanOrEqual(2);
    const frame=inspectModelSpace(base.modelJson);
    const at=base.tags?.includes('carry-top')?'top':'inside';
    // Include all load-bearing boards and side panels, not just outer bounds.
    const big=frame.parts.filter(p=>Math.max(...p.min.map((v,i)=>p.max[i]-v))>=2);
    expect(big.length).toBeGreaterThan(0);
    for (const a of [...versions,...loose]) {
      expect(ids.has(a.id)).toBe(false);
      ids.add(a.id);
      expect(bundledSceneAsset(a.id)).toEqual(a);
      expect(a.colliderPlan?.boxes?.length).toBeGreaterThan(0);
    }
    for (const a of versions) {
      const variant=inspectModelSpace(a.modelJson);
      expect(variant.localBounds).toEqual(frame.localBounds);
      expect(displayReserve(variant,[1,1,1],at),a.name).toBeDefined();
      const parts=new Map(variant.parts.map(p=>[p.nodeId,p]));
      for (const board of big) expect(parts.get(board.nodeId),a.name+' '+board.nodeId).toEqual(board);
    }
    // Neither repeated furniture nor its accessories inflate the AI catalogue.
    expect(catalog.filter(a=>a.name===base.name&&a.tags?.includes('stocked'))).toHaveLength(1);
  }
});

it('leaves explicit contents and mounted children intact and skips unrecognized assets',()=>{
  const a=manduckSceneLibrary().find(a=>a.tags?.includes('stocked'))!;
  const b=createMapObject('backdrop',a.id), c=createMapObject('attached',a.id);
  const item=createMapObject('hand-placed','child');
  item.parentId=c.id;
  const d=createMapObject('extra','not-an-asset');
  const result=furnishDisplays([b,c,item,d],new Map([[a.id,a]]),
    [{hosts:[b.id],at:'inside',items:['explicit']}],12,'社区展览');
  expect(result.swaps).toEqual([]);
  expect(result.optional).toEqual([]);
});

it('offers a loose companion at a usable default scale and keeps specific ingredients opt-in',()=>{
  const catalog=manduckSceneLibrary().filter(a=>a.tags?.includes('stocked'));
  for (const base of catalog) {
    const {loose}=bundledDisplaySet(base.id)!;
    // One reference within a factor of 1.35 of a 1 m ordinary disguise.
    const lengths=loose.map(a=>{
      const b=inspectModelSpace(a.modelJson).localBounds!;
      return Math.max(...b.max.map((v,k)=>v-b.min[k]));
    });
    expect(lengths.some(n=>n>=1/1.35 && n<=1.35),base.name).toBe(true);
    if (base.name==='餐馆备菜台') {
      // A prep bench is also chosen for pastry and fruit stands.
      expect(loose.map(a=>a.name).join(' ')).not.toMatch(/蒜|鱼|卷心菜/);
    }
  }
});

it('redraws extras on their original display when the sampled neighbour has a different interior',async()=>{
  const map=await shelves(741);
  // The four frames match, but collision geometry and visible gaps differ.
  // A reroll may exclude one of the currently dressed shelves.
  const children=map.objects.filter(isAutomaticDetail);
  const parents=new Set(children.map(c=>c.parentId));
  expect(parents.size).toBeGreaterThan(1);
  for (const seed of [1,65171,874012,2997746,9644184,123456789]) {
    const moved=shuffleDressing(map,seed);
    const byId=new Map(moved.map(o=>[o.id,o]));
    for(const id of parents){
      const group=children.filter(c=>c.parentId===id);
      expect(group.some(c=>JSON.stringify(byId.get(c.id)?.transform)!==JSON.stringify(c.transform)),String(seed)).toBe(true);
      expect(group.every(c=>byId.get(c.id)?.parentId===id)).toBe(true);
    }
  }
},15000);

it('reuses the workshop cubbies at the requested size and keeps a reachable bay clear in every edition',()=>{
  const cabinets=manduckSceneLibrary().filter(a=>a.name==='零件格柜');
  expect(cabinets).toHaveLength(1);
  const base=cabinets[0];
  expect(base.tags).toEqual(expect.arrayContaining(['use-workshop','carry-inside','stocked','subject-specific']));
  expect(fitsStockRequest(base,base.name,[4.35,2.85,1.52])).toBe(true);
  const kit=bundledDisplaySet(base.id)!;
  const editions=[base,...kit.versions];
  const signatures=new Set<string>();
  for (const a of editions) {
    const g=inspectModelSpace(a.modelJson);
    expect(displayReserve(g,[1,1,1],'inside')?.min[1]).toBeCloseTo(.15,2);
    const gap={min:[-.5,.16,-.28],max:[.5,1.16,.76]};
    for (const box of [...g.parts,...a.colliderPlan!.boxes]) {
      expect(box.min.some((v,i)=>v>=gap.max[i] || box.max[i]<=gap.min[i]),a.name).toBe(true);
    }
    const insides=g.parts.filter(p=>p.min[2]>-.58 && p.max[2]<.72 && p.min[1]>.14 && p.max[1]<2.71);
    expect(insides.length).toBeGreaterThan(16);
    signatures.add(JSON.stringify(insides.map(p=>[p.min,p.max]).sort()));
  }
  expect(signatures.size).toBe(4);
  const row=editions.map((_,i)=>{
    const obj=createMapObject('parts',base.id);
    obj.id='cabinet-'+i;
    obj.transform.position=[i*5,0,0];
    return obj;
  });
  const plan=furnishDisplays(row,new Map([[base.id,base]]),[],42,'工坊里的分拣区');
  expect(new Set(plan.swaps.map(s=>s.to)).size).toBe(3);
  expect(plan.optional[0].hosts).toHaveLength(4);
});

it('keeps older frames and variants resolvable while the planner only sees upgraded frames',()=>{
  const stock=JSON.parse(gunzipSync(readFileSync(new URL('../assets/manduck/displays-v1.json.gz',import.meta.url))).toString()).assets;
  const old=JSON.parse(gunzipSync(readFileSync(new URL('../assets/manduck/display-sets-v1.json.gz',import.meta.url))).toString()).sets;
  const current=manduckSceneLibrary().filter(t=>t.tags?.includes('stocked'));
  expect(current).toHaveLength(Object.keys(old).length);
  for (const a of stock) {
    const next=current.find(t=>t.name===a.name)!;
    expect(next).toBeDefined();
    expect(next.id).not.toBe(a.id);
    const versions=bundledDisplaySet(next.id)!.versions.map(t=>t.id);
    expect(bundledSceneAsset(a.id)?.modelJson).toEqual(a.modelJson);
    for (const id of old[a.id].versions) {
      expect(bundledSceneAsset(id)?.id).toBe(id);
      expect(versions).not.toContain(id);
    }
  }
});
