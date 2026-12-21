import { expect, it } from 'vitest';
import { displayReserve } from '../src/shared/displayReserve';
import { inspectModelSpace } from '../src/shared/modelBounds';
import { libraryAssetBrief, packLibraryShelf } from '../src/server/manduckLibraryBuild';
import { arrangeShelfStock } from '../src/server/manduckShelves';

function block(id:string,x:number,y:number,w:number,h:number,d:number) {
  return {id,transform:{pos:[x,y,0]},mesh:{type:'box',params:{width:w,height:h,depth:d},color:0x267766}};
}
const frame={type:'lowpoly',format:2,name:'活动间储物架',nodes:[
  block('short',0,.10,4.2,.20,1.4),block('high',0,.85,4.2,.10,1.4),
  block('lid',0,2.18,4.2,.12,1.4),block('split',.22,1.51,.14,1.22,1.4)
]};
const goods=[.36,.39,.44,.92,1.01,.93,.35,.51,1.1,.74].map((h,i)=>({
  name:'item'+i, nodes:[
    block('core',0,h*.45,.45+(i%3)*.18,h*.9,.66),
    block('tip',.08,h*.95,.16+.06*i,h*.1,.56)
  ]
}));
const input={frame,goods,boards:['short','high']};

it('uses shelf height, preserves the opening and never stretches or tips a short piece to fill a tall bay',()=>{
  const original=JSON.stringify(input);
  const a=arrangeShelfStock(input,363);
  const b=arrangeShelfStock(input,363);
  expect(a).toEqual(b);
  expect(JSON.stringify(input)).toBe(original);
  expect(arrangeShelfStock(input,324).model.nodes).not.toEqual(a.model.nodes);
  const g=inspectModelSpace(a.model);
  expect(g.localBounds).toEqual(inspectModelSpace(frame).localBounds);
  expect(displayReserve(g,[1,1,1],'inside')).toBeDefined();
  const low=a.placed.filter(p=>p.board==='short'), high=a.placed.filter(p=>p.board==='high');
  expect(low.length).toBeGreaterThanOrEqual(2);
  expect(high.some(p=>p.max[1]-p.min[1]>.9)).toBe(true);
  expect(low.every(p=>p.max[1]<.8)).toBe(true);
  expect(high.every(p=>p.max[0]<.15 || p.min[0]>.29)).toBe(true);
  expect(new Set(a.placed.map(p=>p.name)).size).toBe(a.placed.length);
  for (const p of a.placed) {
    const s=inspectModelSpace(goods.find(x=>x.name===p.name)).localBounds!;
    const ratios=p.max.map((v,i)=>(v-p.min[i])/(s.max[i]-s.min[i]));
    expect(Math.max(...ratios)-Math.min(...ratios)).toBeLessThan(.0002);
    expect(Math.max(...ratios)).toBeLessThanOrEqual(1.18);
  }
});

it('does not fill a rack with copies or allow goods to replace the reserve',()=>{
  const clones=Array.from({length:6},(_,i)=>({...goods[4],name:'clone'+i}));
  const result=arrangeShelfStock({...input,goods:clones},924);
  expect(result.placed).toHaveLength(1);
  expect(()=>arrangeShelfStock({...input,boards:['missing']},3)).toThrow();
  expect(()=>arrangeShelfStock({...input,frame:{...frame,nodes:frame.nodes.slice(0,2)},boards:['short']},3)).toThrow();
});

it('keeps the step-in bay reachable when the higher gap only fits from inside the cabinet',()=>{
  const shelf=inspectModelSpace({nodes:[
    block('low',0,.12,4.2,.2,1.6),block('mid',0,1.29,4.2,.12,1.6),block('high',0,2.61,4.2,.12,1.6)
  ]});
  expect(displayReserve(shelf,[1,1,1],'inside')!.min[1]).toBeCloseTo(.204);
});

it('teaches the library generator to fit the actual openings without imposing cabinet rules on working surfaces',()=>{
  const spec={name:'教具',prompt:'分色',use:'school',size:[4,3,2] as [number,number,number]};
  expect(libraryAssetBrief({...spec,slot:'inside'})).toContain('净高');
  expect(libraryAssetBrief({...spec,slot:'top'})).not.toContain('高格');
});

it('packs a fresh shelf from an artist recipe without a model request, preserving the recipe and deterministic placement',()=>{
  const recipe={...input,frame:{...frame,name:'实验柜'},use:'workshop',seed:78};
  const before=JSON.stringify(recipe);
  const a=packLibraryShelf(recipe);
  expect(a).toEqual(packLibraryShelf(JSON.parse(before)));
  expect(a.assets).toHaveLength(1);
  expect(a.assets[0].tags).toEqual(expect.arrayContaining(['carry-inside','stocked','finish-voxel']));
  expect(JSON.stringify(recipe)).toBe(before);
  expect(()=>packLibraryShelf({...recipe,use:'../'})).toThrow();
  expect(()=>packLibraryShelf({...recipe,goods:[]})).toThrow();
  expect(()=>packLibraryShelf({...recipe,seed:Infinity})).toThrow();
});
