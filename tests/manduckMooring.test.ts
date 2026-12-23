import { expect, it } from 'vitest';
import { createEmptyMap, sampleTerrainHeight, type MapWaterBody } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { waterBoundaryPoints, waterBoundaryContainsPoint, waterBoundaryDistance } from '../src/shared/mapWater';
import { manduckWaterTest, type ManduckZone } from '../src/shared/manduckPlan';
import { solveManduckMooring, type MooringPlacement } from '../src/server/manduckMooring';

const dock: ManduckZone = {id:'dock', name:'dock', x:0,z:0,width:24,depth:14,y:0,target:[0,0,0],cover:0};
const plan = {zones:[dock],clear:[]};
it('retains the exact shoreline and its inclusive edge when skipping distant polygons',()=>{
  const map=lake();
  const {boundaries:[edge],wet}=manduckWaterTest(map);
  for (const [x,z] of edge) for (const offset of [-10,-.0000005,0,.0000005,10]) {
    expect(wet(x+offset,z)).toBe(waterBoundaryContainsPoint(edge,x+offset,z));
    expect(wet(x,z+offset)).toBe(waterBoundaryContainsPoint(edge,x,z+offset));
  }
});
const dim = () => [4,1.5,2];
function item(name:string, x=0,z=0): MooringPlacement {
  return {name,assetId:name,referenceId:name,designGroupId:'dock',position:[x,4,z],rotationY:0,
    scale:[1,1,1],size:[1,1,1],heightMode:'fixed'};
}
function lake(patch:Partial<MapWaterBody>={}) {
  const map=createEmptyMap('test','test',[36,12,24]);
  map.spawnPoints=[[-14,0,-8]];
  return applyMapOperations(map,[{type:'water.add',water:{
    id:'port',name:'港口',type:'lake',width:2,depth:1.5,level:.2,shorelineSmoothness:0,
    shorelineIrregularity:0,points:[[-15,-4],[15,-4],[15,4],[-15,4]],...patch
  }}]);
}

it('recognises whole vessels and wheels only, honours explicit names and never invents missing water',()=>{
  const names=['装船吊架','木船模型','轮船玩具','船厂','码头划桨','水车仪器','洒水车','boat house','shipyard','toy boat','船桨','水轮机零件'];
  const map=lake();
  expect(solveManduckMooring(map,names.map(t=>item(t)),plan,dim).diagnostics).toHaveLength(0);
  const p=item('旧渡口');
  p.contact='float';
  p.waterId='missing';
  const r=solveManduckMooring(map,[p],plan,dim);
  expect(r.operations).toEqual([]);
  expect(r.changes).toEqual([]);
  expect(r.diagnostics[0]).toMatchObject({repaired:false,contact:'float'});
  const boat=solveManduckMooring({...map,waterBodies:[]},[item('水车轮船')],plan,dim);
  expect(boat.diagnostics[0]).toMatchObject({repaired:false,contact:'float'});
});

it('orients a scaled hull along the river and widens only the berth, keeping the old channel at either end',()=>{
  const map=lake({type:'river',points:[[-15,0],[15,0]],width:2,levels:[.2,.2]});
  const p=item('乌篷货船');
  p.rotationY=Math.PI/2;
  p.scale=[1.5,1,1.2];
  p.size=[1,1,1.1];
  const before=JSON.stringify([map,p]);
  const r=solveManduckMooring(map,[p],plan,dim);
  expect(JSON.stringify([map,p])).toBe(before);
  expect(r.operations.some(o=>o.type==='water.update')).toBe(true);
  expect(r.changes[0].position).toEqual([0,.2,0]);
  expect(Math.sin(r.changes[0].rotationY)).toBeCloseTo(0);
  const next=applyMapOperations(map,r.operations),w=next.waterBodies[0],edge=waterBoundaryPoints(w);
  expect(w.widths?.[0]).toBe(2);
  expect(w.widths?.at(-1)).toBe(2);
  for(const x of [-3,0,3])for(const z of [-1.32,1.32]){
    expect(waterBoundaryContainsPoint(edge,x,z)).toBe(true);
    expect(waterBoundaryDistance(edge,x,z)).toBeGreaterThanOrEqual(.24);
  }
});

it('covers the full hull along a pinched shore and keeps the opposite shore fixed',()=>{
  const map=lake({points:[[-15,-4],[-2,-4],[.8,-.6],[2,-4],[15,-4],[15,4],[-15,4]]});
  const r=solveManduckMooring(map,[item('载货船')],plan,dim);
  const edge=waterBoundaryPoints(applyMapOperations(map,r.operations).waterBodies[0]);
  expect(r.changes[0].position).toEqual([0,.2,0]);
  expect(waterBoundaryContainsPoint(edge,.8,-1.24)).toBe(true);
  expect(edge).toContainEqual([15,4]);
});

it('supports the mill on dry land with a wet edge, but leaves a distant one in its own zone',()=>{
  const map=lake();
  const near=solveManduckMooring(map,[item('水轮磨坊',0,5.7)],plan,dim);
  expect(near.changes).toHaveLength(1);
  const [x,y,z]=near.changes[0].position;
  const fitted=near.operations.length?applyMapOperations(map,near.operations):map,edge=waterBoundaryPoints(fitted.waterBodies[0]);
  expect(waterBoundaryContainsPoint(edge,x,z)).toBe(false);
  expect(waterBoundaryContainsPoint(edge,x,z-.99)).toBe(true);
  expect(y).toBeCloseTo(sampleTerrainHeight(fitted,x,z));
  const far=solveManduckMooring(map,[item('水轮磨坊',0,9)],{zones:[{...dock,z:9,depth:6}]},dim);
  expect(far.changes).toHaveLength(0);
  expect(far.operations).toHaveLength(0);
  expect(far.diagnostics[0]).toMatchObject({repaired:false,contact:'bank'});
});

it('does not flood a nearby landmark, a route or a reserved area to widen a narrow basin',()=>{
  const map=lake({points:[[-15,-.65],[15,-.65],[15,.65],[-15,.65]]});
  const p=item('货船');
  const blocked=solveManduckMooring(map,[p,item('锚楼',0,1.9)],{zones:[{...dock,width:5}]},dim);
  expect(blocked.changes).toHaveLength(0);
  expect(blocked.operations).toHaveLength(0);
  const reserved=solveManduckMooring(map,[p],{zones:[dock],clear:['dock']},dim);
  expect(reserved.operations).toHaveLength(0);
  expect(reserved.changes).toHaveLength(0);
  map.guides=[{id:'road',name:'road',points:[[-12,1.55],[12,1.55]],curve:'polyline',closed:false,width:1,tags:[]}];
  const route=solveManduckMooring(map,[p],plan,dim);
  expect(route.operations).toHaveLength(0);
  expect(route.changes).toHaveLength(0);
});

it('checks actual terrain below a lake instead of trusting a wet polygon',()=>{
  const map=lake({level:.35,depth:.2});
  map.terrain.style='terrace';
  expect(sampleTerrainHeight(map,0,0)).toBe(.5);
  const r=solveManduckMooring(map,[item('渡船')],plan,dim);
  expect(r.changes).toHaveLength(1);
  const next=applyMapOperations(map,r.operations);
  expect(sampleTerrainHeight(next,0,0)).toBeLessThan(.35);
  expect(sampleTerrainHeight(next,0,6)).toBe(.5);
});

it('moves an explicit float off the map boundary without changing its full-scale footprint or creating water',()=>{
  const map=lake({points:[[-14,6],[14,6],[14,12],[-14,12]]});
  const p=item('运货甲',0,11.2);
  p.contact='float';
  p.waterId='port';
  p.scale=[1,1,1.25];
  const before=JSON.stringify(p);
  const district={zones:[{...dock,z:9,depth:6}]};
  const r=solveManduckMooring(map,[p],district,dim);
  expect(r.changes).toHaveLength(1);
  expect(r.changes[0].position[2]+1.25).toBeLessThanOrEqual(12-.28);
  expect(r.changes[0].position[2]-1.25).toBeGreaterThan(6);
  expect(r.operations).toEqual([]);
  expect(JSON.stringify(p)).toBe(before);
});

it('preserves repeated fits and keeps declared assemblies, missing geometry and neighbouring zones undisturbed',()=>{
  const map=lake({points:[[-14,-1],[14,-1],[14,1],[-14,1]]});
  const p=item('货船');
  const first=solveManduckMooring(map,[p],plan,dim);
  expect(first.operations.some(o=>o.type==='water.update')).toBe(true);
  const next=applyMapOperations(map,first.operations);
  const second=solveManduckMooring(next,[{...p,...first.changes[0]}],plan,dim);
  expect(second.operations).toEqual([]);
  expect(solveManduckMooring(map,[{...p,assemblyId:'blue'}],plan,dim).changes).toEqual([]);
  expect(solveManduckMooring(map,[p],plan,()=>undefined).diagnostics[0].repaired).toBe(false);
  const tight=solveManduckMooring(map,[p],{zones:[{...dock,depth:2.5}]},dim);
  expect(tight.changes).toEqual([]);
  expect(tight.operations).toEqual([]);
});

it('does not mistake a water polygon with a dry elevated bed for a flotation surface',()=>{
  const map=lake({carveTerrain:false,level:.05});
  map.terrain.heights.fill(1);
  const r=solveManduckMooring(map,[item('木筏')],plan,dim);
  expect(r.changes).toHaveLength(0);
  expect(r.operations).toHaveLength(0);
  expect(r.diagnostics[0].repaired).toBe(false);
});

it('can first align an off-centre hull, then widen a short berth on the specified river without a distant relocation',()=>{
  const map=lake({type:'river',points:[[-15,0],[15,0]],width:1.7,levels:[.2,.2]});
  const p=item('摆渡船',0,1.6);
  p.waterId='port';
  const r=solveManduckMooring(map,[p],plan,dim);
  expect(r.changes[0]?.position).toEqual([0,.2,0]);
  expect(r.operations.some(o=>o.type==='water.update')).toBe(true);
  const far=solveManduckMooring(map,[item('小船',0,6)],plan,dim);
  expect(far.changes).toHaveLength(0);
  expect(far.operations).toHaveLength(0);
});

function wheel(low:number) {
  const map=lake({points:[[-15,0],[15,0],[15,8],[-15,8]]});
  const p=item('水车',0,.4);
  p.contact='bank';
  p.waterId='port';
  p.position[1]=0;
  const shore={zones:[{...dock,z:-4,depth:8}]};
  const node=(id:string,pos:number[],width:number,height:number,depth:number)=>({
    id,transform:{pos},mesh:{type:'box',params:{width,height,depth}}
  });
  const model={nodes:[
    node('trestle',[0,.1,-.85],1,.2,.3),
    {id:'wheel',name:'水轮'},
    {...node('rim',[0,low+1,.6],.8,2,.8),parent:'wheel'}
  ]};
  const solve=()=>solveManduckMooring(map,[p],shore,()=>[1,2+low,2],undefined,()=>model);
  return {map,p,solve};
}

it('keeps a correctly seated waterwheel straddling its paired shoreline, even with a small centre overhang',()=>{
  const {p,solve}=wheel(.08);
  const before=JSON.stringify(p),r=solve();
  expect(r.diagnostics[0].repaired).toBe(true);
  expect(r.changes[0].position).toEqual(p.position);
  expect(r.operations).toHaveLength(0);
  expect(JSON.stringify(p)).toBe(before);
});

it('does not substitute a wet footprint for a wheel above water or bury its support to fake contact',()=>{
  const {solve}=wheel(.6);
  const r=solve();
  expect(r.changes).toHaveLength(0);
  expect(r.diagnostics[0].repaired).toBe(false);
  expect(r.diagnostics[0].message).toContain('0.40');
});

it('returns an overhanging mill to its named dry zone only when the real wheel can touch the same water',()=>{
  const {p,solve}=wheel(.08);
  p.position[2]=.85;
  const r=solve();
  expect(r.changes).toHaveLength(1);
  expect(r.changes[0].position[2]).toBeLessThanOrEqual(0);
  expect(r.changes[0].position[2]).toBeGreaterThan(-1);
  p.position[2]=2;
  expect(solve().changes).toHaveLength(0);
});

it('does not waive map headroom for an otherwise valid riverwheel',()=>{
  const {map,solve}=wheel(.08);
  map.box.size[1]=1.9;
  expect(solve().changes).toHaveLength(0);
});

it('keeps roads and explicit pairing intact when the visible wheel crosses the district boundary',()=>{
  const {map,p,solve}=wheel(.08);
  map.guides=[{id:'quay',name:'quay',points:[[-14,0],[14,0]],curve:'polyline',closed:false,width:2,tags:[]}];
  expect(solve().changes).toEqual([]);
  map.guides=[];
  p.waterId='another-inlet';
  expect(solve().changes).toEqual([]);
  p.waterId=undefined;
  expect(solve().changes).toEqual([]);
});

it('checks the scaled bottom of the paddle rather than the unscaled source mesh',()=>{
  const {p,solve}=wheel(.15);
  p.scale[1]=2;
  const r=solve();
  expect(r.changes).toEqual([]);
  expect(r.diagnostics[0].message).toContain('0.10');
});

const boxNode=(id:string,pos:number[],width:number,height:number,depth:number)=>({
  id,transform:{pos},mesh:{type:'box',params:{width,height,depth}}
});

it('以真实平底检查缓流水位差，翘起的船头仍受岸距与陡流限制',()=>{
  const paired = {...item('乌篷货船'),contact:'float' as const,waterId:'port',heightMode:'terrain' as const};
  const boat = (bottom: number) => ({nodes:[
    boxNode('base',[0,.125,0],bottom,.25,2.49),
    boxNode('deck',[0,.45,0],10.4,.36,3.25)
  ]});
  const river = (rise:number,width=9.4) => lake({
    type:'river',points:[[-15,0],[15,0]],width,levels:[.2+rise,.2]
  });
  const solve = (rise:number,bottom=8.56) =>
    solveManduckMooring(river(rise),[paired],plan,()=>[10.4,1,3.25],undefined,()=>boat(bottom));
  const r=solve(.75);
  expect(r.changes).toHaveLength(1);
  expect(r.changes[0].position[1]).toBeCloseTo(.45,2);
  expect(r.operations).toEqual([]);
  expect(solve(.75,10.4).changes).toEqual([]);
  expect(solve(1.4).changes).toEqual([]);
  expect(solveManduckMooring(river(.75),[paired],{zones:[{...dock,width:10}]},
    ()=>[10.4,1,3.25],undefined,()=>boat(8.56)).changes).toEqual([]);
});

it('泊位在紧邻但未划区的河道内，按真实船底留浅吃水，保留岸距和指定配对',()=>{
  const map=lake({type:'river',points:[[-15,6],[15,6]],width:8,levels:[.2,.2]});
  const p={...item('乌篷货船',0,6),contact:'float' as const,waterId:'port',heightMode:'terrain' as const};
  const quay={...dock,z:-3,depth:10};
  const model={nodes:[boxNode('hull',[0,.15,0],4,.3,2),boxNode('cabin',[0,.9,0],2,1.2,1)]};
  const solve=(zones:ManduckZone[])=>solveManduckMooring(map,[p],{zones},dim,undefined,()=>model);
  const r=solve([quay]);
  expect(r.changes[0].position[1]).toBeGreaterThan(.04);
  expect(r.changes[0].position[1]).toBeLessThan(.18);
  expect(r.diagnostics[0].message).toContain('吃水');
  p.rotationY=.12;
  expect(solve([quay]).changes[0].rotationY).toBe(.12);
  expect(r.operations).toEqual([]);
  expect(solve([quay,{...quay,id:'other',z:7}]).changes).toEqual([]);
  expect(solve([{...quay,z:-8,depth:6}]).changes).toEqual([]);
  expect(solveManduckMooring(map,[{...p,waterId:undefined}],{zones:[quay]},dim,undefined,()=>model).changes).toEqual([]);
});

it('允许只画出陆地的码头把船和浮台放在紧邻的指定湖泊，避开相邻分区并保留朝向',()=>{
  const map=lake({points:[[-15,2],[15,2],[15,12],[-15,12]]});
  const ferry={...item('湖畔客船',0,7),contact:'float' as const,waterId:'port',heightMode:'terrain' as const};
  const pontoon={...ferry,name:'浮台',referenceId:'dock-raft',position:[0,0,5.5] as [number,number,number]};
  const quay={...dock,z:-3,depth:10};
  const solve=(zones:ManduckZone[])=>solveManduckMooring(map,[ferry,pontoon],{zones},dim);
  const before=structuredClone(map);
  const result=solve([quay]);
  expect(result.changes).toHaveLength(2);
  for(const {position,rotationY} of result.changes) {
    expect(position[1]).toBeCloseTo(.2,4);
    expect(rotationY).toBe(0);
  }
  expect(result.changes[0].position[2]-result.changes[1].position[2]).toBeGreaterThanOrEqual(2);
  expect(result.operations).toEqual([]);
  expect(map).toEqual(before);
  expect(solve([quay,{...quay,id:'other',z:7}]).changes).toEqual([]);
  expect(solve([{...quay,z:-8,depth:6}]).changes).toEqual([]);
  expect(solveManduckMooring(map,[{...ferry,waterId:undefined}],{zones:[quay]},dim).changes).toEqual([]);
});

it('在指定湖面为相邻的浮台预留一个能同时靠近固定码头的泊位',()=>{
  const map=lake({points:[[-15,0],[15,0],[15,12],[-15,12]]});
  const boat={...item('船',0,7.35),contact:'float' as const,waterId:'port',heightMode:'terrain' as const};
  const raft={...boat,referenceId:'raft',name:'浮台',assetId:'raft',position:[0,0,4.95] as [number,number,number]};
  const pier={...item('岸台',0,1.45),foundation:{width:7.8,depth:6.2}};
  const plan={zones:[{...dock,z:-5,depth:10}]};
  const sizes=(id:string)=>id==='raft'?[6.8,.78,1.15]:[10.4,3.65,4.4];
  const r=solveManduckMooring(map,[pier,boat,raft],plan,sizes);
  expect(r.changes).toHaveLength(2);
  const [a,b]=r.changes;
  expect(b.position[2]-.575).toBeGreaterThanOrEqual(4.55+.28);
  expect(a.position[2]-2.2).toBeGreaterThanOrEqual(b.position[2]+.575+.28);
  expect(r.operations).toEqual([]);
});
it('接岸石驳不按水轮处理，已有护岸设施不挪动',()=>{
  const p={...item('河岸石驳',0,4),contact:'bank' as const,waterId:'port'};
  const r=solveManduckMooring(lake(),[p],plan,dim);
  expect(r.changes).toEqual([]);
  expect(r.diagnostics.every(d=>!d.message.includes('轮'))).toBe(true);
});

it('真实水轮双支架允许浅埠安装，轮缘入水而脚不埋土，保留原朝向和实际分区',()=>{
  const map=lake({type:'river',points:[[-15,5],[15,5]],width:10,levels:[.2,.2]});
  const p={...item('水车',0,.5),contact:'bank' as const,waterId:'port',heightMode:'terrain' as const};
  const zones=[{...dock,z:-4,depth:8},{...dock,id:'water',z:5,depth:10}];
  const model={nodes:[boxNode('frame',[-.6,.5,0],.3,1,1.4),boxNode('frame2',[.6,.5,0],.3,1,1.4),
    boxNode('waterwheel',[0,2.1,0],.9,3.2,3.2)]};
  const solve=()=>solveManduckMooring(map,[p],{zones},()=>[1.5,3.7,3.2],undefined,()=>model);
  const r=solve();
  expect(r.changes).toHaveLength(1);
  const [x,y,z]=r.changes[0].position;
  expect(Math.hypot(x,z-.5)).toBeLessThanOrEqual(3.001);
  expect(z).toBeGreaterThanOrEqual(0);
  expect(r.changes[0].rotationY).toBe(0);
  expect(y+.5).toBeLessThan(.2);
  const next=applyMapOperations(map,r.operations);
  for(const side of [-.6,.6])expect(Math.abs(sampleTerrainHeight(next,x+side,z)-y)).toBeLessThan(.04);
  expect(r.diagnostics[0].message).toContain('water');
  const repeated=solveManduckMooring(next,[{...p,...r.changes[0],heightMode:'fixed'}],{zones},()=>[1.5,3.7,3.2],undefined,()=>model);
  expect(repeated.operations).toEqual([]);
  expect(repeated.changes).toEqual(r.changes);
  expect(repeated.diagnostics[0].repaired).toBe(true);
  expect(solveManduckMooring(map,[p],{zones,clear:['water']},()=>[1.5,3.7,3.2],undefined,()=>model).changes).toEqual([]);
  expect(sampleTerrainHeight(next,-12,4)).toBe(sampleTerrainHeight(map,-12,4));
  map.guides=[{id:'航道',name:'航道',points:[[-12,1],[12,1]],curve:'polyline',closed:false,width:4,tags:[]}];
  expect(solve().changes).toEqual([]);
});
