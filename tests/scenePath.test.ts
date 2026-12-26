import {expect,it} from 'vitest';
import {pathSpans,paintTags} from '../src/server/scenePath';
import {shoreStations,crossesAccess} from '../src/server/shoreStations';
import {createEmptyMap} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import type { MapGuide } from '../src/shared/mapGuide';
import {needsBays} from '../src/server/manduckSelection';
import {studyParts,prepareStudyRoom,studyStock} from '../scripts/manduckSceneStudy';

it('shares corners, obtains the facing from the tangent and closes the curved outside seam',()=>{
  const guide:MapGuide={id:'test',name:'',width:1,tags:[],closed:true,curve:'catmull-rom',
    points:[[10,0],[0,10],[-10,0],[0,-10]]};
  const original=pathSpans(guide,{count:24});
  const wall=pathSpans(guide,{count:24,depth:1.5});
  expect(wall).toHaveLength(24);
  wall.forEach((span,i)=>{
    expect(span.b).toEqual(wall[(i+1)%wall.length].a);
    expect(span.width).toBeGreaterThan(original[i].width);
    expect(span.x).toBeCloseTo(original[i].x);
    expect(span.normal[0]).toBeCloseTo(Math.sin(span.rotationY));
    expect(span.normal[1]).toBeCloseTo(Math.cos(span.rotationY));
  });
  expect(paintTags({id:'s',width:2,color:'banana'})).toEqual([]);
  expect(pathSpans(guide,{count:90000}).length).toBeLessThanOrEqual(512);
});

it('uses only real accessible banks and measures waist-deep stations on either winding',()=>{
  for(const reverse of [false,true]){
    const points:[number,number][]=[[-30,-30],[30,-30],[30,3],[-30,3]];
    const site=createEmptyMap('sea','a',[60,16,60]);
    site.terrain.style='terrace';
    const map=applyMapOperations(site,[{
      type:'water.add',water:{id:'bay',type:'lake',level:.45,depth:3.1,shorelineSmoothness:0,shorelineIrregularity:0,points:reverse?points.reverse():points}
    }]);
    const samples=shoreStations(map,'bay');
    expect(samples.length).toBeGreaterThan(8);
    expect(samples.every(p=>p.land[1]>3 && p.wade[1]<3 && p.depth>2)).toBe(true);
    expect(samples.filter(p=>p.access).every(p=>crossesAccess(samples,...p.edge,.3))).toBe(true);
    expect(crossesAccess(samples,0,-12,1)).toBe(false);
    expect(shoreStations(map,'unknown')).toEqual([]);
  }
});

it('offers load-bearing modules by construction style, keeps the passage open and preserves locked sites',()=>{
  const kit=studyParts('中式城墙与门楼');
  const gate=kit.find(a=>a.name==='城阙门洞')!;
  expect(gate.colliderPlan!.boxes.some(b=>b.max[0]>-.65 && b.min[0]<.65 && b.min[1]<2.4)).toBe(false);
  expect(kit.some(a=>a.tags?.includes('heritage-stone'))).toBe(false);
  expect(studyParts('石拱廊').some(a=>a.tags?.includes('heritage-stone'))).toBe(true);
  expect(studyParts('草地散步').some(a=>a.tags?.includes('role-structure'))).toBe(false);
  const m=createEmptyMap('room','s',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  expect(prepareStudyRoom(m,'小型书店').room!.size).toEqual([28,7.56,18]);
  expect(prepareStudyRoom(m,'小型书店，40×22米')).toBe(m);
});

it('identifies large enclosures from a short brief and avoids a sill across a walk-through bay',()=>{
  for(const prompt of ['古罗马竞技场','古代宫城','斗兽场'])expect(needsBays(prompt)).toBe(true);
  const kit=studyParts('古罗马斗兽场');
  for(const name of ['主入口拱门','石拱廊·可承重平顶']){
    const portal=kit.find(a=>a.name===name)!;
    expect(portal.colliderPlan!.boxes.filter(b=>b.max[0]>-.65 && b.min[0]<.65 && b.min[1]<2.4)).toEqual([]);
  }
});

it('omits underwater filler from outdoor choices without filtering unrelated materials or shore life',()=>{
  const prop=studyParts('古城')[0];
  const props=['海藻丛 1','海草岩丛','碎石堆','珊瑚白遮阳伞','小鱼群','芦苇丛'].map((name,i)=>({...prop,name,id:'test'+i}));
  const stock=studyStock(props,false,'海边浴场');
  expect(stock.filter(a=>a.id.startsWith('test')).map(a=>a.name)).toEqual(['珊瑚白遮阳伞','小鱼群','芦苇丛']);
});

it('keeps the bottom of a deep prop inside a tread after turning and scaling it',async()=>{
  const {fitFoot}=await import('../src/server/sceneBearing');
  const fit=fitFoot({min:[-1.6,2,-.55],max:[1.6,2,.55]},[1.2,0,.41],
    {min:[-1.5,0,-.61],max:[1.5,.2,.27]},0);
  expect(fit!.z).toBeCloseTo(.26);
  expect(fit!.x).toBeCloseTo(.08);
  expect(fit!.factor).toBe(1);
  expect(fitFoot({min:[-1,2,-.5],max:[1,2,.5]},[0,0,0],
    {min:[-1.5,0,-.61],max:[1.5,.2,.27]},Math.PI/2)).toBeUndefined();
});
it('reports accessible banks of a river in downstream order, without phantom end caps',()=>{
  const map=applyMapOperations(createEmptyMap('fork','a',[60,16,60]),[{
    type:'water.add',water:{id:'river',type:'river',level:-.05,width:8,depth:2,points:[[0,-22],[0,0],[0,22]]}
  }]);
  const all=shoreStations(map,'river');
  for(const bank of ['left','right']){
    const samples=all.filter(p=>p.bank===bank);
    expect(samples.length).toBeGreaterThan(6);
    expect(samples.every((p,i)=>Math.abs(p.land[0])>4 && Math.abs(p.wade[0])<4 &&
      p.depth>1.2 && (i===0 || p.edge[1]>samples[i-1].edge[1]))).toBe(true);
  }
});

it('distinguishes a front-only shop from a through arcade by the actual building section',async()=>{
  const {approachHint}=await import('../src/server/sceneBearing');
  type Box=import('../src/shared/modelBounds').Aabb;
  const shell:Box={min:[-4,0,-3],max:[4,4,3]};
  const back:Box={min:[-4,0,-3],max:[4,3,-2.7]};
  const beam:Box={min:[-4,3,-3],max:[4,4,3]};
  const post:Box={min:[-.3,0,-3],max:[.3,4,3]};
  const shape=(parts:Box[])=>approachHint({localBounds:shell,parts},[8,4,6]);
  expect(shape([back,beam,post])).toContain('入口+Z');
  expect(shape([beam,post])).toContain('穿通Z');
  expect(shape([beam,post])).not.toContain('x=0米');
  expect(shape([back,beam,{min:[-4,0,.5],max:[4,4,2.8]}])).toBe('');
});

it('keeps a long level span, shortens a climb and reports real footing elevations',()=>{
  const guide:MapGuide={id:'run',name:'',width:1,tags:[],closed:false,curve:'polyline',points:[[0,0],[8,0],[16,0]]};
  const spans=pathSpans(guide,{step:8,followGround:true},x=>Math.max(0,(x-8)*.35));
  expect(spans[0].width).toBe(8);
  expect(spans.length).toBeGreaterThan(3);
  expect(spans.at(-1)!.b).toEqual([16,0]);
  expect(spans.at(-1)!.high).toBeCloseTo(2.8);
  for(const [i,s] of spans.entries()){
    if(i)expect(s.a).toEqual(spans[i-1].b);
    expect(s.high!-s.low!).toBeLessThan(.9);
  }
  expect(pathSpans(guide,{count:2,followGround:true},x=>x)).toHaveLength(2);
});

it('keeps actual openings clear when a building is turned and stretched',async()=>{
  const {buildingApproach}=await import('../src/server/sceneBearing');
  const front=buildingApproach({localBounds:{min:[-2,0,-2],max:[2,4,2]},parts:[
    {min:[-2,0,-2],max:[2,4,-1.5]},{min:[-2,0,-2],max:[-.5,4,2]}
  ]},[8,4,6],[4,10],Math.PI/2);
  expect(front.through).toBe(false);
  expect(front.back).toBeUndefined();
  expect(front.front![0]).toBeGreaterThan(7);
  expect(front.front![1]).toBeCloseTo(8.5);
});
