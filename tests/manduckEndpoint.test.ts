import { expect, it } from 'vitest';
import { endpointOffset, explicitEndpoints } from '../src/server/manduckEndpoint';
import { furnishingSets } from '../src/server/manduckSets';
import { buildModelColliderPlan } from '../src/shared/modelBounds';
import { createEmptyMap } from '../src/shared/map';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';

const zone = {id:'arrival', name:'入口', x:0,z:0,width:6,depth:6,y:1,target:[0,1,0] as [number,number,number],cover:10};
it('moves a blocked automatic point by at most two metres on the same floor inside the same zone',()=>{
  const near = endpointOffset([0,0],zone,(x,z)=>x>=.3 ? [1,4]:[4]);
  expect(near?.[0]).toBeCloseTo(.4);
  expect(near?.[1]).toBeCloseTo(0);
  expect(endpointOffset([0,0],zone,(x,z)=>x>2?[1]:[2])).toBeUndefined();
  expect(endpointOffset([2.95,0],zone,(x,z)=>x>3?[1]:[])).toBeUndefined();
  expect(endpointOffset([0,0],zone,()=>[1])).toBeUndefined();
});
it('protects authored positions in prose and numeric sketches',()=>{
  for(const s of ['出生点放在山站下','出口在正东','不要移动起点','A=(2,6)','start at the west door','[-1.5，-3]']) expect(explicitEndpoints(s)).toBe(true);
  expect(explicitEndpoints('从缆车山站回到谷底售票处，沿途有租板训练场、急救屋与热饮街。')).toBe(false);
});
it('keeps partner sets local to the named hosts, resolves aliases and supports sharing',()=>{
  const c=furnishingSets({zone:'cafe',sets:[
    {host:'@A',companions:['@seat','box'],backs:['shelf']},
    {host:'B',companions:['seat']}
  ],companions:['plant']},id=>id.replace('@',''));
  expect(c.items).toEqual(['A','B']);
  expect(c.companions).toEqual(expect.arrayContaining(['box','plant','seat']));
  expect(c.partners.get('seat')).toEqual(['A','B']);
  expect(c.partners.get('box')).toEqual(['A']);
  expect(c.partners.has('plant')).toBe(false);
  expect(c.backings.get('shelf')).toEqual(['A']);
});


const modelJson={nodes:[{id:'top',transform:{pos:[0,.9,0]},mesh:{type:'box',params:{width:2,height:1.8,depth:2}}}]};
const host={id:'table',name:'工作台',prompt:'木台',modelJson,mode:'voxel' as const,createdAt:1,updatedAt:1,colliderPlan:buildModelColliderPlan(modelJson)};
const levelDesign=JSON.stringify({idea:'南北分流',zones:[
  ['start','出发厅',[0,7,18,6],0,[3,4,1],25],['end','终点廊',[0,-7,16,7],0,[3,4,1],22]],
  routes:[['rush','fast','start','end',[]],['back','hide','start','end',[]]],watch:[4,0,3],clear:[]});
const map=createEmptyMap('车站','test',[26,10,24]);
const options={scope:'scene' as const,promptMode:'main' as const,legacyApis:false,levelDesign};
it('moves only generated endpoints, their spawn and their paint together, retaining the authored via points',()=>{
  const run=(automaticEndpoints:boolean)=>executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.route({id:'rush',points:[[0,7],[1,0],[0,-7]]});
    api.route({id:'back',points:[[0,7],[6,1],[0,-7]]});
    api.spawn([0,7],90);
    api.place({assetId:'table',position:[0,0,7],terrain:false});
  }`,map,[host],{...options,automaticEndpoints});
  const protectedMap=run(false), next=run(true);
  const start=(s:typeof next)=>s.operations.flatMap(o=>o.type==='guide.upsert'?[o.guide.points[0]]:[]);
  expect(start(protectedMap)).toEqual([[0,7],[0,7]]);
  const [a,b]=start(next);
  expect(a).toEqual(b);
  expect(a).not.toEqual([0,7]);
  expect(Math.hypot(a[0],a[1]-7)).toBeLessThanOrEqual(2);
  expect(next.operations.some(o=>o.type==='reference.set' && o.point[0]===a[0] && o.point[2]===a[1])).toBe(true);
  expect(next.operations.filter(o=>o.type==='terrain.surface' && o.region.kind==='path' &&
    o.region.points[0][0]===a[0] && o.region.points[0][1]===a[1])).toHaveLength(2);
  expect(next.diagnostics?.some(i=>i.repaired && i.message.includes('[0,7]'))).toBe(true);
});
it('uses sets without items, and flags a reserved primary that never made it to the zone',()=>{
  const run=(count:number)=>executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.compose([{zone:"start",signature:"table",sets:[{host:"table"}],count:${count}}]);
  }`,map,[host],options);
  const issue=(s:ReturnType<typeof run>)=>s.diagnostics?.some(i=>i.message.includes('专属主体') && !i.repaired);
  expect(issue(run(0))).toBe(true);
  const ok=run(2);
  expect(ok.operations.some(o=>o.type==='object.add' && o.object.designGroupId==='start' && o.object.assetId==='table')).toBe(true);
  expect(issue(ok)).toBeFalsy();
});

it('only turns a mobile medium prop when the original heading has no free site beside a stair',()=>{
  const narrow={nodes:[{id:'top',transform:{pos:[0,.9,0]},mesh:{type:'box',params:{width:4,height:1.8,depth:1.5}}}]};
  const code=`function plan(api){
    api.terrain('plain');
    api.ramp({from:[0,0,10],to:[0,2,4],width:2,stairs:true});
    api.place({assetId:'table',position:[0,0,7],terrain:false,groupId:'start'});
  }`;
  const run=(fixed:boolean,tags:string[]=[])=>executeMapCodePlan(code,map,[{...host,modelJson:narrow,
    colliderPlan:buildModelColliderPlan(narrow),libraryMetadata:{tags,rotation:fixed?'fixed':'free'} as never}],
    {...options,levelDesign:levelDesign.replace('18,6','7,6')});
  const transform=(fixed:boolean)=>run(fixed).operations.flatMap(o=>o.type==='object.add'&&o.object.assetId==='table'?[o.object.transform]:[])[0];
  expect(transform(false)!.rotation![1]).toBeCloseTo(Math.PI/2);
  expect(transform(true)!.rotation![1]).toBe(0);
  for (const tag of ['signature','landmark','rare','fixed']) {
    const asset=run(false,[tag]).operations.find(o=>o.type==='object.add' && o.object.assetId==='table');
    expect(asset?.type==='object.add' && asset.object.transform?.position).toEqual([0,0,7]);
  }
  expect(run(false).diagnostics?.some(d=>d.repaired&&d.message.includes('90°'))).toBe(true);
});

it('keeps the interception origin on the watch point',()=>{
  const plan=JSON.parse(levelDesign);
  plan.watch=[0,0,7];
  plan.routes.push(['block','cut','start','end',[]]);
  const s=executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.connect({id:'block'});
    api.place({assetId:'table',position:[0,0,7],terrain:false});
  }`,map,[host],{...options,levelDesign:JSON.stringify(plan),automaticEndpoints:true});
  const g=s.operations.find(o=>o.type==='guide.upsert');
  expect(g?.type==='guide.upsert'&&g.guide.points[0]).toEqual([0,7]);
});

it('carries authored points through a library-only discovery with no asset replay',async()=>{
  const room=createEmptyMap('大厅','test',[26,10,24],'voxel','indoor',[26,10,24]);
  const run=(prompt:string)=>generateMapCodeSuggestion(prompt,room,[host],{...options,gameplayProfile:'manduck',
    revisionMode:'first-pass',maxNewAssets:0,reuseExistingAssets:true,approvedCode:`function plan(api){
      api.connect({id:'rush'}); api.connect({id:'back'});
      api.place({assetId:'table',position:[0,0,7],terrain:false});
    }`});
  const start=async(text:string)=>(await run(text)).operations.flatMap(o=>o.type==='guide.upsert'?[o.guide.points[0]]:[]);
  expect(await start('起点固定在 [0,7]')).toEqual([[0,7],[0,7]]);
  expect((await start('请设计车站'))[0]).not.toEqual([0,7]);
});
