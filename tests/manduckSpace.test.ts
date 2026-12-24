import { describe, expect, it } from 'vitest';
import { buildModelColliderPlan } from '../src/shared/modelBounds';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import type { ManduckPlan, ManduckZone } from '../src/shared/manduckPlan';
import { compileManduckSpace, handoffScore, openingsFor, preserveRoomAccess, serviceTarget } from '../src/server/manduckSpace';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';

const box: Furnishing = {assetId:'case', dimensions:[2.2,2.1,.85],role:'screen'};
const table: Furnishing = {assetId:'desk', dimensions:[3,.9,1.5],role:'host'};
const left: ManduckZone = {id:'a',name:'收货',x:-6,z:0,width:12,depth:16,y:0,target:[8,5,0],cover:.25};
const right = {...left,id:'b',name:'打包',x:6};
const plan = (a=left,b=right,edge:'open'|'door'|'screen'='door') => ({
  idea:'分拣',zones:[a,b],routes:[],watch:[-8,0,-5],ignoredRoutes:[],links:[{a:a.id,b:b.id,edge}]
} satisfies ManduckPlan);
const indoor = () => createEmptyMap('分拣厅','test',[24,6,16],'voxel','indoor',[24,6,16]);

it('opens a service row across the shared edge even when the next hall has an offset centre',()=>{
  const a={...left,x:16,z:-7,width:28,depth:14}, b={...right,x:-2,z:7,width:32,depth:14};
  const face=serviceTarget(a,b);
  expect(face).toEqual([16,7]);
  expect(serviceTarget(b,a)).toEqual([-2,-7]);
  expect(serviceTarget({...a,x:7,z:16,width:14,depth:28},{...b,x:-7,z:-2,width:14,depth:32})).toEqual([-7,16]);
  for(const target of [{...b,x:-20},{...b,y:4},{...b,z:11}]) {
    expect(serviceTarget(a,target)).toEqual([target.x,target.z]);
  }
  const m=createEmptyMap('厅','service',[60,12,28],'voxel','indoor',[60,12,28]);
  const space=compileManduckSpace(plan(a,b,'open'),'indoor');
  const sites=furnishZone(m,a,[{...table,dimensions:[5.8,3.8,2.45],signature:true,series:true}],[],
    'stall',3,0,[-12,-5],0,undefined,undefined,{explicitCount:true,space,face,physical:[],limitRepeats:true,cadence:true});
  expect(sites).toHaveLength(3);
  expect(sites.every(s=>Math.cos(s.rotationY)>.99)).toBe(true);
  expect(new Set(sites.map(s=>s.position[1])).size).toBe(1);
});

it('reserves a shared crossing and pairs actual cabinets on its flanks, never inventing a door asset',()=>{
  const m = indoor(), space = compileManduckSpace(plan(),'indoor');
  m.guides=[{id:'rush',name:'rush',points:[[-8,1],[8,1]],width:2,closed:false,curve:'polyline',tags:[]}];
  const floor: FloorBox[] = [], work: FloorBox[]=[];
  const result=furnishZone(m,left,[table,{...box,backing:true}],floor,'island',3,0,[-8,1],2,b=>work.push(b),undefined,
    {explicitCount:true,space,physical:[],workAreas:[]});
  const backs=result.filter(item=>item.assetId==='case');
  expect(backs).toHaveLength(2);
  expect(backs.every(b=>b.backing&&b.position[0]<0&&b.position[0]>-1)).toBe(true);
  expect(backs.map(b=>Math.sign(b.position[1]-1)).sort()).toEqual([-1,1]);
  expect(floor.every(b=>Math.abs(b.z-1)>=b.dz+1)).toBe(true);
  expect(result.filter(r=>r.assetId==='desk').length).toBeGreaterThan(0);
  expect(space.brief).toContain('a');
});

it('keeps shared passages, entrances and earlier work positions connected after a placement',()=>{
  const m=indoor();
  m.room!.openings=[
    {id:'west',kind:'door',wall:'west',width:2,height:2.4,bottom:0,offset:0},
    {id:'east',kind:'door',wall:'east',width:2,height:2.4,bottom:0,offset:0}
  ];
  const attempt=preserveRoomAccess(m.room!,[],[[-8,0]], [{x:5,z:5,dx:.6,dz:.6}]);
  expect(attempt([{x:0,z:0,dx:.5,dz:7.5}])).toBe(false);
  expect(attempt([{x:0,z:0,dx:.5,dz:6}])).toBe(true);
  expect(attempt([{x:6,z:5,dx:2,dz:2}])).toBe(false);
  expect(attempt([{x:-6,z:4,dx:1,dz:1}],[{x:5,z:-5,dx:.6,dz:.6}])).toBe(true);
  expect(attempt([{x:5,z:-5,dx:2,dz:2}])).toBe(false);
});

it('states when a screen is unavailable instead of using detail or a unique landmark',()=>{
  const m=indoor(), space=compileManduckSpace(plan(left,right,'screen'),'indoor'), notes:string[]=[];
  const result=furnishZone(m,left,[table,{...box,role:'anchor'}],[],'yard',2,0,[-9,0],0,undefined,s=>notes.push(s),
    {explicitCount:true,space,physical:[]});
  expect(notes.join()).toContain('隔断');
  expect(result.every(s=>s.assetId==='desk')).toBe(true);
});

it('shares an unused narrow outdoor strip, leaves the authored centres untouched and supports an actual frontage',()=>{
  const m=createEmptyMap('院落','test',[36,8,24]);
  const a={...left,x:-7,width:10}, b={...right,x:7,width:10};
  const space=compileManduckSpace(plan(a,b,'open'),'outdoor');
  const aa=space.zones.get('a')!,bb=space.zones.get('b')!;
  expect(aa.x+aa.width/2).toBeCloseTo(bb.x-bb.width/2);
  expect(a.x).toBe(-7);
  const floor:FloorBox[]=[{x:-8,z:0,dx:4.5,dz:8}];
  const result=furnishZone(m,a,[table],floor,'yard',3,0,[8,8],0,undefined,undefined,{explicitCount:true,space});
  expect(result.some(s=>s.position[0]>-2)).toBe(true);
  m.waterBodies=[{id:'sea',name:'海',type:'ocean',level:1,depth:1,width:1,points:[[-18,-12],[18,-12],[18,12],[-18,12]]}];
  expect(furnishZone(m,a,[table],[], 'yard',3,0,undefined,0,undefined,undefined,{explicitCount:true,space})).toEqual([]);
});

it('keeps the planned handoff accessible on both sides of an already touching outdoor seam',()=>{
  const space=compileManduckSpace(plan(left,right,'open'),'outdoor');
  const lanes=[{line:[[-2,3],[2,3]] as [number,number][],radius:1.3}];
  const a=openingsFor(space,left,lanes), b=openingsFor(space,right,lanes);
  expect(a).toHaveLength(1);
  expect(a[0].opening).toEqual(b[0].opening);
  expect(a[0].opening).toMatchObject({x:0,z:3,dz:1.3});
  expect(space.zones.get('a')).toEqual(left);
  expect(compileManduckSpace({...plan(left,right,'open'),links:[]},'outdoor').links).toEqual([]);
});

it('prefers an unserved opening to crowding a second counter on the same side',()=>{
  const space=compileManduckSpace(plan(left,right,'open'),'indoor');
  const handoff=openingsFor(space,left,[])[0];
  const candidate={x:-3,z:0,dx:1,dz:1};
  const otherSide={...candidate,x:3};
  expect(handoffScore(left,[handoff],candidate,[otherSide])).toBeGreaterThan(0);
  expect(handoffScore(left,[handoff],candidate,[otherSide])).toBeGreaterThan(
    handoffScore(left,[handoff],candidate,[]));
  expect(handoffScore(left,[handoff],candidate,[{...otherSide,access:true}])).toEqual(
    handoffScore(left,[handoff],candidate,[]));
  expect(handoffScore(left,[handoff],candidate,[{...candidate,z:2}])).toBe(0);
  expect(handoffScore(left,[handoff],{...candidate,x:-10},[])).toBe(0);
});
it('does not join across floors, third-party clear strips, or already separated districts',()=>{
  const a={...left,x:-8}, b={...right,x:8};
  const base=plan(a,b,'open');
  for (const input of [
    {...base,clear:['b']},
    {...base,zones:[a,b,{...left,id:'lake',width:3,x:0}],clear:['lake']},
    plan(a,{...b,y:2},'open'),
    plan(a,{...b,x:27},'open')
  ]) expect(compileManduckSpace(input,'outdoor').zones.get('a')).toEqual(a);
});

it('tries unused designs before repeating a popular model within the same role and size',()=>{
  const m=indoor();
  const old={...table, priorUses:12}, recent={...table,assetId:'new',priorUses:0};
  const result=furnishZone(m,left,[old,recent],[],'island',1,0,[-7,0]);
  expect(result.map(v=>v.assetId)).toEqual(['new']);
  const fallback=furnishZone(m,left,[old,{...recent,remaining:0}],[],'island',1,0,[-7,0]);
  expect(fallback.map(v=>v.assetId)).toEqual(['desk']);
});

it('respects a protected opening even when no screen was requested',()=>{
  const m=indoor(),space=compileManduckSpace(plan(left,right,'open'),'indoor');
  const boxes:FloorBox[]=[];
  furnishZone(m,right,[table],boxes,'yard',5,0,[8,0],0,undefined,undefined,
    {explicitCount:true,space,physical:[]});
  expect(boxes.length).toBeGreaterThan(1);
  expect(boxes.every(b=>b.x-b.dx>=1.15 || Math.abs(b.z)-b.dz>=1)).toBe(true);
});

it('can use a small, upright screen among main items and carry the crossing reservation into another composition',()=>{
  const m=indoor(),space=compileManduckSpace(plan(left,right,'screen'),'indoor');
  const boxes:FloorBox[]=[],work:FloorBox[]=[];
  const result=furnishZone(m,left,[table,box],boxes,'yard',3,0,[-7,0],0,b=>work.push(b),undefined,
    {explicitCount:true,space,physical:[],workAreas:work});
  expect(result.some(b=>b.assetId==='case' && b.position[0]>-1)).toBe(true);
  expect(work.filter(b=>b.x===0)).toHaveLength(1);
  furnishZone(m,right,[table],boxes,'yard',3,0,[-7,0],0,b=>work.push(b),undefined,
    {explicitCount:true,space,physical:[...boxes],workAreas:work});
  expect(work.filter(b=>b.x===0)).toHaveLength(1);
});

it('keeps a useful full doorway where a guide clips the end of a short shared wall', () => {
  const space = compileManduckSpace(plan(left, {...right, z:13}), 'indoor');
  const [{opening}] = openingsFor(space, left, [{line:[[-6, 7.9], [6, 7.9]], radius:1.2}]);
  expect(opening.dz).toBeGreaterThanOrEqual(1);
  expect(opening.z - opening.dz).toBeGreaterThanOrEqual(5);
  expect(opening.z + opening.dz).toBeLessThanOrEqual(8);
});

it('executes two groups from the planning text with eligible door flanks and private assets', () => {
  const m = indoor();
  m.seed = 901;
  const design = {
    idea:'分拣', zones:[left,right].map(z=>[z.id,z.name,[z.x,z.z,z.width,z.depth],0,z.target,25]),
    watch:[-8,0,-5], links:[['a','b','door']], routes:[['rush','fast','a','b'],['loop','hide','a','b']]
  };
  const assets = [table,box,{...table,assetId:'private'}].map(
    ({assetId:id,role,dimensions:[width,height,depth]}):MapAsset=>({
      id,name:id,prompt:id,mode:'voxel',createdAt:1,updatedAt:1,tags:['role-'+role],
      modelJson:{nodes:[{id:'node',mesh:{type:'box',params:{width,height,depth}}}]},
      colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
    })
  );
  const result = executeMapCodePlan(`function plan(api){
    api.route({id:'rush',points:[[-8,1],[8,1]],width:2,surface:'none'});
    api.compose([
      {zone:'a',pattern:'island',items:['desk','private'],backs:['case'],count:2},
      {zone:'b',pattern:'island',signature:'private',items:['desk'],count:2}
    ]);
  }`,m,assets,{promptMode:'main',scope:'scene',levelDesign:JSON.stringify(design)});
  const objects = result.operations.flatMap(op=>op.type==='object.add'?[op.object]:[]);
  expect(objects.filter(o=>o.assetId==='case')).toHaveLength(2);
  const owner = objects.filter(o=>o.assetId==='private');
  expect(owner.length).toBeGreaterThan(0);
  expect(owner.every(o=>o.transform!.position![0]>0)).toBe(true);
});

it('uses dedicated partitions for doors without spending the host budget or leaking a partition into a yard', () => {
  const m = indoor();
  const space = compileManduckSpace(plan(), 'indoor');
  const panel: Furnishing = {...box, assetId:'panel', dimensions:[2.2,2.6,.38], portalOnly:true};
  const result = furnishZone(m,left,[table,{...box,backing:true},panel],[], 'island', 1,0,[-7,0],2,
    undefined,undefined,{explicitCount:true,space,physical:[]});
  expect(result.map(s=>s.assetId).sort()).toEqual(['desk','panel','panel']);
  expect(furnishZone(m,right,[panel],[],'wall',3,0)).toEqual([]);
});

it('reports overlapping furniture in diagnose mode without claiming an automatic move', () => {
  const m = indoor();
  const modelJson = {nodes:[{id:'seat', transform:{pos:[0,.5,0]}, mesh:{type:'box',params:{width:1,height:1,depth:1}}}]};
  const seat: MapAsset = {id:'seat',name:'圆凳',prompt:'圆凳',mode:'voxel',createdAt:1,updatedAt:1,tags:['role-seat'],
    modelJson,colliderPlan:buildModelColliderPlan(modelJson)};
  const report = executeMapCodePlan(`function plan(api) {
    api.place({assetId:'seat',position:[-4,0],groupId:'a'});
    api.place({assetId:'seat',position:[-3.6,0],groupId:'a'});
  }`,m,[seat],{promptMode:'main',scope:'scene',spatialPolicy:'diagnose',levelDesign:JSON.stringify({
    idea:'分拣',zones:[['a','收货',[-4,0,6,6],0,[2,1,0],20],['b','打包',[5,0,8,8],0,[1,1,0],20]],
    routes:[['rush','fast','a','b'],['loop','hide','a','b']],watch:[10,0,0]
  })});
  expect(report.operations.some(o=>o.type==='object.update')).toBe(false);
  const note = report.diagnostics?.find(d=>d.code==='object.overlap');
  expect(note?.message).toContain('重叠');
  expect(note?.message).not.toContain('已将');
  expect(note?.repaired).toBe(false);
});

it('ignores the upper guide only over a proven continuous high deck and only for partitions', () => {
  const m = indoor();
  m.guides = [0,2.75].map((z,i) => ({
    id:i?'up':'rush', name:'route', points:[[-6,z],[6,z]], width:2, closed:false, curve:'polyline', tags:[]
  }));
  const panel: Furnishing = {...box, assetId:'panel', dimensions:[2.2,2.6,.38], portalOnly:true};
  const deck: FloorBox = {x:0,z:0,dx:8,dz:5,ceiling:3.8,
    deck:{top:4,outline:[[-8,-5],[8,-5],[8,5],[-8,5]]}};
  function count(slab: FloorBox, y=4) {
    const loft = {...left, id:'loft', x:0, width:16, y};
    const space = compileManduckSpace({...plan(), zones:[left,right,loft],
      routes:[{id:'up',kind:'cut',from:'loft',to:'b'}]}, 'indoor');
    const result = furnishZone(m,left,[table,panel],[slab], 'island',3,0,[-7,0],0,
      undefined,undefined,{explicitCount:true,space,physical:[slab]});
    expect(result.filter(s=>s.assetId==='desk').every(s=>Math.abs(s.position[1]-2.75)>1.7)).toBe(true);
    return result.filter(s=>s.assetId==='panel').length;
  }
  expect(count({...deck,deck:undefined})).toBe(1);
  expect(count(deck,0)).toBe(1);
  expect(count({...deck,ceiling:2.6})).toBe(0);
  expect(count({...deck,deck:{top:4,outline:[[-8,-5],[8,-5],[8,5],[1,5],[1,2],[-1,2],[-1,5],[-8,5]]}})).toBe(1);
  expect(count(deck)).toBe(2);
});

it('keeps a second doorway useful when a diagonal path grazes a corner', () => {
  const m = indoor();
  m.guides = [{id:'diagonal',name:'diagonal',points:[[-6,7.1],[6,7.8]],width:2,closed:false,curve:'polyline',tags:[]}];
  const space = compileManduckSpace(plan(), 'indoor');
  const panel:Furnishing = {...box,assetId:'panel',dimensions:[2.2,2.6,.38],portalOnly:true};
  const result = furnishZone(m,left,[table,panel],[],'island',2,0,[-4,1],0,undefined,undefined,
    {explicitCount:true,space,physical:[]});
  const sides = result.filter(s=>s.assetId==='panel');
  expect(sides).toHaveLength(2);
  expect(sides.every(s=>s.position[1]<5)).toBe(true);
});

describe('planned indoor work groups', () => {
  const m = createEmptyMap('Workshop','workshop',[36,8,22],'voxel','indoor',[36,8,22]);
  m.seed = 247;
  const zone:ManduckZone = {...left,x:0,width:30,depth:14,target:[20,9,0]};
  const space = compileManduckSpace(plan(zone,{...right,x:26},'open'),'indoor');
  const desk:Furnishing = {...table,dimensions:[4.5,1,1.5],signature:true,remaining:2};
  const short:Furnishing = {...table,assetId:'secondary',dimensions:[2.5,.9,1.2]};
  const stool:Furnishing = {assetId:'chair',dimensions:[.75,.9,.6],role:'seat',companion:true};
  const checks = {explicitCount:true,space,physical:[]};
  it('keeps the limited signature, then lets practical smaller desks complete an aligned table group', () => {
    const floor:FloorBox[]=[],work:FloorBox[]=[];
    const sites = furnishZone(m,zone,[desk,short,stool],floor,'island',8,0,[-16,0],0,b=>work.push(b),undefined,checks);
    const hosts=sites.filter(s=>!s.companion && !s.backing);
    expect(hosts.filter(s=>s.assetId===desk.assetId)).toHaveLength(2);
    expect(hosts.filter(s=>s.assetId===short.assetId).length).toBeGreaterThanOrEqual(3);
    expect(sites.filter(s=>s.companion).length).toBeGreaterThanOrEqual(hosts.length);
    expect(new Set(hosts.map(h=>h.position[1])).size).toBeLessThanOrEqual(3);
    expect(work).toHaveLength(hosts.length);
    expect(work.every(w=>floor.every(b=>Math.abs(w.x-b.x)>=w.dx+b.dx-.001 || Math.abs(w.z-b.z)>=w.dz+b.dz-.001))).toBe(true);
  });
  it.each(['yard','stall','aisle'] as const)('faces a coherent row toward an actual long indoor route for %s',pattern=>{
    const map=structuredClone(m);
    const strip={...zone,depth:6.8};
    const space=compileManduckSpace(plan(strip,{...right,x:26},'open'),'indoor');
    map.guides=[{id:'run',name:'run',curve:'polyline',closed:false,points:[[-16,0],[16,0]],width:2,tags:[]}];
    const floor:FloorBox[]=[],work:FloorBox[]=[];
    const sites=furnishZone(map,strip,[table,stool],floor,pattern,8,0,[-15,0],0,b=>work.push(b),undefined,{...checks,space});
    const hosts=sites.filter(s=>!s.companion&&!s.backing);
    expect(hosts.length).toBeGreaterThanOrEqual(6);
    expect(hosts.every(s=>Math.abs(Math.sin(s.rotationY))<.001)).toBe(true);
    expect(new Set(hosts.map(s=>s.position[1])).size).toBeLessThanOrEqual(2);
    expect(work).toHaveLength(hosts.length);
    expect(floor.every(b=>Math.abs(b.z)-b.dz>=1)).toBe(true);
  });
  it('reserves one place for a real compact signature without converting every small prop into a host',()=>{
    const small={...short,assetId:'desk-scale',dimensions:[.9,1.2,.65] as [number,number,number],signature:true,remaining:1};
    const sites=furnishZone(m,zone,[table,stool,small],[],'island',4,0,[-16,0],0,undefined,undefined,checks);
    expect(sites.filter(s=>s.assetId===small.assetId)).toHaveLength(1);
    expect(sites.filter(s=>s.assetId===table.assetId)).toHaveLength(3);
  });
});

it('extends a lone kit screen along its explicit long boundary but stops before a real path', () => {
  const m = indoor();
  const space = compileManduckSpace(plan(left,right,'screen'),'indoor');
  const panel: Furnishing = {...box, assetId:'panel', dimensions:[2.2,2.6,.38], portalOnly:true};
  function panels() {
    return furnishZone(m,left,[table,panel],[], 'island',1,0,[-8,0],0,
      undefined,undefined,{explicitCount:true,space,physical:[]}).filter(s=>s.assetId==='panel');
  }
  const row=panels();
  expect(row).toHaveLength(2);
  expect(row[0].position[0]).toBe(row[1].position[0]);
  expect(Math.abs(row[0].position[1]-row[1].position[1])).toBeCloseTo(2.2,2);
  m.guides=[{id:'other',name:'other',points:[[-6,-3.2],[6,-3.2]],width:2,closed:false,curve:'polyline',tags:[]},
    {id:'cross',name:'cross',points:[[-6,1.75],[6,1.75]],width:2,closed:false,curve:'polyline',tags:[]}];
  expect(panels().every(p=>Math.abs(p.position[1]-1.75)>=2.1 && Math.abs(p.position[1]+3.2)>=2.1)).toBe(true);
});

it('lets explicitly listed benches form a waiting row and never promotes individual seats',()=>{
  const m=indoor(), space=compileManduckSpace(plan(left,right,'open'),'indoor');
  const bench:Furnishing={assetId:'bench',role:'seat',dimensions:[3.25,1.16,1.32],signature:true,remaining:2};
  const chair:Furnishing={assetId:'chair',role:'seat',dimensions:[.75,1,.6]};
  const work:FloorBox[]=[];
  const result=furnishZone(m,left,[bench,chair,box],[],'aisle',4,0,[-6,0],0,b=>work.push(b),undefined,
    {explicitCount:true,space,physical:[]});
  expect(result.filter(s=>s.assetId==='bench')).toHaveLength(2);
  expect(result.filter(s=>s.assetId==='chair')).toHaveLength(0);
  const compact=furnishZone(m,left,[chair,box,{...bench,dimensions:[2.4,.9,.6]}],[],'aisle',6,0,[-6,0],0,undefined,undefined,
    {explicitCount:true,space,physical:[]});
  expect(compact.filter(s=>s.assetId==='bench')).toHaveLength(2);
});
