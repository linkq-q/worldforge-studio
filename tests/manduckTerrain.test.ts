import { expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createManduckNavigation } from '../src/shared/manduckNavigation';
import { manduckGroundBase, manduckRelief, manduckTerrainBrief, useDraftDaylight } from '../src/server/manduckTerrain';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { MAX_VISUAL_ZONES, visualZoneWeight } from '../src/shared/visualDirection';

const plain=()=>{
  const map=createEmptyMap('试验场','test',[60,16,52]);
  map.terrain.style='terrace';
  return map;
};
it('guides small level changes by grounded jump and flap costs instead of forcing every venue to have a tall cliff',()=>{
  const m=plain();
  for(const stage of ['plan','layout'] as const){
    expect(manduckTerrainBrief(m,'花园茶会',stage)).toContain('起跳');
    expect(manduckTerrainBrief(m,'花园茶会',stage)).toContain('扑腾');
    expect(manduckTerrainBrief(m,'雨后农庄',stage)).not.toContain('3–4 米');
    expect(manduckTerrainBrief(m,'山地茶园',stage)).toContain('9–10 米');
    expect(manduckTerrainBrief(m,'平地集市',stage)).not.toContain('扑腾');
  }
});

const upland={kind:'polygon',points:[[-30,-26],[30,-26],[30,-4],[4,1],[-30,-6]]};

it('creates lasting high and low playable ground from absolute shelf levels, without touching the source',()=>{
  const m=plain(), old=JSON.stringify(m);
  const op=manduckRelief(m,{baseY:.5,shelves:[
    {y:3.5,region:upland},{y:6.5,region:{kind:'circle',x:-12,z:-15,radius:8}}
  ]});
  const next=applyMapOperations(m,[op]);
  expect(sampleTerrainHeight(next,-12,-15)).toBe(6.5);
  expect(sampleTerrainHeight(next,12,-12)).toBe(3.5);
  expect(sampleTerrainHeight(next,10,13)).toBe(.5);
  expect(JSON.stringify(m)).toBe(old);
});

it('preserves unselected ground, rejects invalid levels and does not grade indoor maps',()=>{
  const m=plain();
  m.terrain.heights.fill(2);
  const op=manduckRelief(m,{shelves:[{y:4.5,region:upland}]});
  expect(sampleTerrainHeight(applyMapOperations(m,[op]),0,20)).toBe(2.5);
  for (const y of [20,2.3,NaN]) {
    expect(()=>manduckRelief(m,{shelves:[{y,region:upland}]})).toThrow();
  }
  m.sceneMode='indoor';
  expect(manduckGroundBase(m,'雪谷')).toEqual([]);
  expect(manduckTerrainBrief(m,'雪谷')).toBe('');
  expect(()=>manduckRelief(m,{shelves:[{y:3.5,region:upland}]})).toThrow();
});

it('distinguishes eroded dry land from a green valley or an explicit grass floor',()=>{
  for(const theme of ['红岩峡谷','红土采石营','风蚀观星营','戈壁前哨','赤色砂岩大峡谷']){
    const m=plain(),next=applyMapOperations(m,manduckGroundBase(m,theme));
    expect(next.visualSemantics.zones[0].tags,theme).toEqual(['sand']);
  }
  for(const theme of ['峡谷森林','峡谷茶园','红岩峡谷，底色用草坪','山谷公园']){
    const m=plain(),next=applyMapOperations(m,manduckGroundBase(m,theme));
    expect(next.visualSemantics.zones[0].tags,theme).toEqual(['grass']);
  }
});

it('inserts a theme underlay below existing finishes, even without relief, and keeps walk geometry',()=>{
  const m=applyMapOperations(plain(),[{type:'terrain.surface',surface:'soil',materialId:'mandala-farm-earth',
    zoneId:'yard', region:{kind:'circle',x:1,z:1,radius:5}}]);
  const old=structuredClone(m.visualSemantics.zones);
  const next=applyMapOperations(m,manduckGroundBase(m,'丰收农庄'));
  const [ground,...rest]=next.visualSemantics.zones;
  expect(ground.tags).toContain('grass');
  expect(ground.materialId).toBeTruthy();
  expect(rest).toEqual(old);
  for(const [x,z] of [[-29,25],[29,-25],[0,0]])expect(visualZoneWeight(ground,x,z)).toBeGreaterThan(.5);
  expect(next.box.colors.floor).not.toBe(m.box.colors.floor);
  expect(next.terrain).toEqual(m.terrain);
  expect(manduckGroundBase(next,'丰收农庄')).toEqual([]);
});

it('respects authored floor color and never drops a zone at the cap',()=>{
  const m=plain();
  m.box.colors.floor='#112244';
  expect(manduckGroundBase(m,'茶园')).toEqual([]);
  const n=plain();
  n.visualSemantics.zones=Array.from({length:MAX_VISUAL_ZONES},(_,i)=>({
    id:'use'+i,tags:['soil'],center:[0,0],radius:3,intensity:1
  }));
  const next=applyMapOperations(n,manduckGroundBase(n,'小镇'));
  expect(next.visualSemantics.zones.map(z=>z.id)).toEqual(n.visualSemantics.zones.map(z=>z.id));
});

it('varies the ground profile by terrain intent and keeps a low-relief request low',()=>{
  const m=plain();
  expect(manduckTerrainBrief(m,'高山滑雪场')).not.toEqual(manduckTerrainBrief(m,'街头滑板公园'));
  expect(manduckTerrainBrief(m,'平地滑板公园')).toContain('平地');
  const next=applyMapOperations(m,manduckGroundBase(m,'高山滑雪场'));
  expect(next.visualSemantics.zones[0].tags).toContain('snow');
  expect(next.box.colors.floor).not.toEqual('#3b4741');
});

it('keeps layout tool syntax separate from the plan and avoids green hardware on sports courts',()=>{
  const m=plain();
  expect(manduckTerrainBrief(m,'滑雪站','plan')).not.toContain('api.');
  expect(manduckTerrainBrief(m,'滑雪站')).toContain('api.relief');
  const next=applyMapOperations(m,manduckGroundBase(m,'街头滑板公园'));
  expect(next.visualSemantics.zones[0].materialId).not.toBe('mandala-alchemy-stone');
});

it('allocates space for each service group before routing the run, without imposing snow or sport on another scene', () => {
  const map = plain();
  for (const theme of ['山顶滑雪节','街头滑板公园','林间山地自行车赛']) {
    expect(manduckTerrainBrief(map,theme,'plan')).toContain('服务区一侧');
    expect(manduckTerrainBrief(map,theme)).toContain('地基外沿');
  }
  expect(manduckTerrainBrief(map,'麦田农庄','plan')).not.toContain('服务区一侧');
  expect(manduckTerrainBrief(map,'必须平坦的滑板场')).not.toContain('地基外沿');
});

it('does not spread a small local patch of snow across a whole garden',()=>{
  const m=applyMapOperations(plain(),[{type:'terrain.surface',surface:'snow',region:{kind:'circle',x:10,z:8,radius:2}}]);
  const next=applyMapOperations(m,manduckGroundBase(m,'梯田茶园'));
  expect(next.visualSemantics.zones.map(z=>z.tags[0])).toEqual(['grass','snow']);
});

it('compiles six metres of climb and two walkable sides through the actual main API',()=>{
  const m=createEmptyMap('梯田茶园','test',[60,18,60]);
  m.terrain.style='terrace';
  m.playerHeight=1.8;
  m.playerRadius=.45;
  const levelDesign=JSON.stringify({
    idea:'南侧低谷经东西坡登上北侧高地',
    zones:[
      ['base','低谷',[0,21,56,14],.5,[0,0,0],0], ['summit','高地',[0,-21,56,14],6.5,[0,0,0],0],
      ['west','西坡',[-12,6,8,4],2.5,[0,0,0],0], ['east','东坡',[12,6,8,4],2.5,[0,0,0],0]
    ],
    routes:[['rush','fast','base','summit',['west']],['back','hide','base','summit',['east']]],
    watch:[0,6.5,-21],clear:[]
  });
  const {operations}=executeMapCodePlan(`function plan(api){
    api.terrain("plain");
    api.relief({baseY:.5,shelves:[12,0,-12].map((z,i)=>({
      y:2.5+i*2,region:{kind:"polygon",points:[
        [-30,-30],[30,-30],[30,z+2],[18,z],[6,z],[-1,z-4],[-8,z],[-19,z],[-30,z+4]
      ]}
    }))});
    for(const x of [-12,12]) for(const z of [12.75,.75,-11.25])
      api.ramp({from:[x,z+3],to:[x,z-3],width:3.8});
  }`,m,[],{scope:'scene',promptMode:'main',legacyApis:false,levelDesign,executionTimeoutMs:10000});
  const next=applyMapOperations(m,operations);
  expect(next.visualSemantics.zones[0].id).toBe('manduck:ground-base');
  expect(next.objects.filter(o=>o.foundation?.walkSurface==='continuous')).toHaveLength(6);
  const result=createManduckNavigation(next).search([0,.5,21],[0,6.5,-21]);
  expect(result.routes.some(r=>r.path.some(p=>p[0]<-10))).toBe(true);
  expect(result.routes.some(r=>r.path.some(p=>p[0]>10))).toBe(true);
},20000);

it('accepts submerged shelves under pond water down to the normal terrain floor',()=>{
  const m=plain();
  const op=manduckRelief(m,{baseY:.5,shelves:[{y:-1.5,region:upland}]});
  expect(sampleTerrainHeight(applyMapOperations(m,[op]),12,-12)).toBe(-1.5);
  expect(()=>manduckRelief(m,{shelves:[{y:-16.5,region:upland}]})).toThrow();
});

it('keeps both sides when a signed iterator produces different surface IDs with the same slug',()=>{
  const m=plain();
  const {operations}=executeMapCodePlan(`function plan(api){
    for(const i of [-1,1]) api.surface({id:"yard-"+i,surface:"paving",region:{kind:"circle",center:[i*12,0],radius:5}});
    api.surface({id:"yard-1",surface:"paving",region:{kind:"circle",center:[11,0],radius:5}});
  }`,m,[],{scope:'scene',promptMode:'main',legacyApis:false,manduckIntent:'广场'});
  const zones=applyMapOperations(m,operations).visualSemantics.zones;
  expect(zones.map(z=>z.center[0]).sort((a,b)=>a-b)).toEqual([-12,11]);
});

it('uses a single pale wearing surface on a green field and straightens only nearly square paved yards',()=>{
  const m=plain();
  const yard={kind:'polygon' as const,points:[[-9,-10],[7,-10],[10,-8],[10,9],[8,10],[-10,10],[-10,-8]] as [number,number][]};
  const path={kind:'path' as const,points:[[0,2],[3,10],[3,20]] as [number,number][],width:2.5};
  const a={id:'code:yard',center:[0,0] as [number,number],radius:12,intensity:1,
    tags:['paving' as const],region:yard,material:'concrete' as const,materialId:'mandala-alchemy-stone-marble'};
  const locked={...a,id:'code:locked',locks:{tags:true as const}};
  const timber={...a,id:'code:deck',materialId:'mandala-farm-wood-oak'};
  const L={...a,id:'code:garden',region:{...yard,points:[[-4,-4],[5,-4],[5,-1],[-1,-1],[-1,5],[-4,5]] as [number,number][]}};
  const axis={...a,id:'code:axis',region:path,material:'cobblestone' as const,materialId:'mandala-farm-stone-cobblestone'};
  m.visualSemantics.zones=[a,axis,locked,timber,L];
  const run=(intent?:string)=>applyMapOperations(m,manduckGroundBase(m,'展区',[],intent)).visualSemantics.zones;
  const [base,square,lane,preserved,deck,garden]=run('户外校庆');
  expect(base.materialId).toBe('mandala-farm-grass-fine');
  expect(base.intensity).toBe(1);
  expect(square.materialId).toBe('mandala-farm-earth');
  expect(lane.materialId).toBe(square.materialId);
  expect(lane.tags).toContain('clear');
  expect(square.tags).toContain('clear');
  expect(preserved.tags).not.toContain('clear');
  expect(lane.region).toEqual(path);
  expect(square.region).not.toEqual(yard);
  expect(garden.region).toEqual(L.region);
  expect(preserved.materialId).toBe(locked.materialId);
  expect(deck.materialId).toBe(timber.materialId);
  expect(run()[1].region).toEqual(yard);
  for(const intent of ['水泥广场', '高山滑雪场', '沙漠星球','滑板大赛']) expect(run(intent)[1].materialId).toBe(a.materialId);
  expect(m.visualSemantics.zones[0]).toEqual(a);
});

it.each(['sand','snow'] as const)('keeps a local %s patch separate from surrounding work yards and paths',tag=>{
  const m=plain();
  const spec={center:[0,0] as [number,number],radius:7,intensity:1};
  const patch={...spec,id:'code:bed',tags:[tag],region:{kind:'circle' as const,x:0,z:0,radius:4}};
  const soil={...spec,id:'code:yard',tags:['soil' as const],material:'compacted-earth' as const,
    region:{kind:'polygon' as const,points:[[-7,-8],[7,-8],[7,-4],[-7,-4]] as [number,number][]}};
  const path={...soil,id:'code:path',region:{kind:'path' as const,points:[[0,-6],[0,-10]] as [number,number][],width:2}};
  m.visualSemantics.zones=[patch,soil,path];
  const worn=()=>applyMapOperations(m,manduckGroundBase(m,'活动场',[],'铺面活动场')).visualSemantics.zones;
  const [base,bed,yard,line]=worn();
  expect(yard.materialId).toBe('mandala-farm-earth');
  expect(line.materialId).toBe(yard.materialId);
  expect(base.tags).toContain('grass');
  expect(bed.tags).toEqual([tag]);
  expect(bed.materialId).toBeUndefined();
  m.visualSemantics.zones[0]={...patch,radius:60,region:{...patch.region,radius:60}};
  const wide=worn();
  expect(wide[0].tags).toContain(tag);
  expect(wide[2].materialId).toBeUndefined();
});

it('accepts an explicit base with no terraces in a new flat draft without relaxing validation on existing ground',()=>{
  const m=plain();
  const options={scope:'scene' as const,promptMode:'main' as const,legacyApis:false,
    requestMode:'generate' as const,manduckIntent:'露天场馆',
    levelDesign:JSON.stringify({idea:'场馆',zones:[
      ['a','工作区',[0,12,50,24],.5,[12,4,1],20],['b','门厅',[0,-12,50,24],.5,[12,4,1],20]
    ],routes:[['rush','fast','a','b'],['back','hide','a','b']],watch:[0,.5,0],clear:[]})};
  const {operations}=executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.relief({baseY:.5,shelves:[]});
    api.surface({id:'square',surface:'soil',region:{kind:'circle',center:[0,0],radius:4}});
  }`,m,[],options);
  const draft=applyMapOperations(m,operations);
  expect(draft.terrain.heights.every(y=>y===0)).toBe(true);
  expect(draft.visualSemantics.zones.some(z=>z.id.includes('square'))).toBe(true);
  expect(()=>manduckRelief(m,{baseY:.5,shelves:[]})).toThrow();
  expect(()=>manduckRelief(m,{shelves:[]},'初稿')).toThrow();
  expect(()=>manduckRelief(m,{baseY:2,shelves:[]},'初稿')).toThrow();
  m.terrain.heights[5]=1;
  expect(()=>manduckRelief(m,{baseY:.5,shelves:[]},'初稿')).toThrow();
});

it('preserves a distinct route when contiguous paved courts occupy most of a new flat site',()=>{
  const m=plain();
  const yard=(id:string,left:number,right:number)=>({
    id:'code:'+id,center:[(left+right)/2,0] as [number,number],radius:24,intensity:1,
    tags:['paving' as const],material:'brick-paver' as const,
    region:{kind:'polygon' as const,points:[[left,-23],[right,-23],[right,23],[left,23]] as [number,number][]}
  });
  const lane={...yard('lane',-20,20),region:{kind:'path' as const,width:3,points:[[-20,0],[20,0]] as [number,number][]}};
  const east=yard('east',0,26),west=yard('west',-26,0);
  const build=(theme='露天集会')=>applyMapOperations(m,manduckGroundBase(m,theme,[],theme)).visualSemantics.zones;
  m.visualSemantics.zones=[west,east,lane];
  const [ground,left,right,road]=build();
  expect(ground?.materialId).toBe('mandala-farm-grass-fine');
  expect(road?.materialId).toBe('mandala-farm-earth');
  expect(left?.materialId).toMatch(/^room-floor-/);
  expect(right?.materialId).toBe(left.materialId);
  expect(road?.region).toEqual(lane.region);
  expect(build('水泥广场')[1].materialId).toBeUndefined();
  m.visualSemantics.zones=[west,{...east,tags:['soil'],material:'compacted-earth'},lane];
  const [, slab,earth,path]=build();
  expect(slab.materialId).toMatch(/^room-floor-/);
  expect(earth.materialId).toBe('mandala-farm-earth');
  expect(path.materialId).toBe(earth.materialId);
  m.visualSemantics.zones=[west,{...west,id:'code:overlap'},lane];
  expect(build()[1].materialId).toBe('mandala-farm-earth');
  m.visualSemantics.zones=[west,{...east,locks:{tags:true}},lane];
  expect(build()[1].materialId).toBe('mandala-farm-earth');
});

it('preserves markings and separates the centre of a joined court from its surrounding aprons', () => {
  const m = plain();
  const slab = (key: string, x: number, w: number) => ({
    id: 'code:' + key, center: [x,0] as [number,number], radius: 25, tags: ['soil' as const], intensity: 1,
    material: 'compacted-earth' as const,
    region: {kind: 'polygon' as const, points: [[x-w,-25],[x+w,-25],[x+w,25],[x-w,25]] as [number,number][]}
  });
  const west = slab('west',-18,9), middle = slab('centre',0,9), east = slab('east',18,9);
  const line = { ...middle, id: 'code:stripe', tags: ['paving' as const], material:'concrete' as const,
    region: {kind:'path' as const, width:.45, points:[[0,-20],[0,20]] as [number,number][]} };
  const run = (intent = '开阔活动场') => applyMapOperations(m, manduckGroundBase(m, intent, [], intent)).visualSemantics.zones;
  m.visualSemantics.zones = [west,middle,east,line];
  const [, l, mid, r, strip] = run();
  expect(l.materialId).toBe(r.materialId);
  expect(mid.materialId).not.toBe(l.materialId);
  expect(strip.material).toBe('concrete');
  expect(strip.materialId).toBeUndefined();
  expect(strip.marking).toBe('chalk');
  expect(run('山地自行车赛')[4].marking).toBeUndefined();
  expect(run('水泥广场')[4].marking).toBeUndefined();
  m.visualSemantics.zones=[west,east,{...middle,id:'code:play',material:'asphalt',tags:['paving']},line];
  expect(run()[3].coating).toBeUndefined();
  m.visualSemantics.zones.push({...line,id:'code:cross',region:{...line.region,points:[[-7,0],[7,0]]}});
  const marked=run('社区活动场，场外停自行车');
  expect(marked.find(z=>z.id===line.id)?.marking).toBe('chalk');
  expect(marked.find(z=>z.id==='code:play')).toMatchObject({material:'asphalt',coating:'#106297'});
  expect(run('铺沥青')[3].coating).toBeUndefined();
  m.visualSemantics.zones[2].locks={tags:true};
  expect(run()[3].coating).toBeUndefined();
  m.visualSemantics.zones = [west,middle,east,{...line,locks:{tags:true}}];
  expect(run()[4].marking).toBeUndefined();
  m.visualSemantics.zones = [west,middle,east,{...line,materialId:'mandala-farm-earth'}];
  expect(run()[4].marking).toBeUndefined();
  m.visualSemantics.zones = [west,middle,east,{...line,region:{...line.region,width:2}}];
  expect(run()[4].marking).toBeUndefined();
  m.visualSemantics.zones = [west,middle,east,line];
  expect(strip.region).toEqual(line.region);
  expect(run('整片都是黄土路和土场')[2].materialId).toBeUndefined();
  m.visualSemantics.zones = [west,middle,{...east, locks:{tags:true}}];
  expect(run()[2].materialId).toBe('mandala-farm-earth');
});

it('ties a marked floor, its surround and adjoining aprons together without filling a separate garden', () => {
  const m=plain();
  const slab=(id:string, x:number, w:number, d:number, material:'asphalt'|'concrete'|'compacted-earth') => ({
    id:'code:'+id,center:[x,0] as [number,number],radius:20,intensity:1,material,
    tags:material==='compacted-earth'?['soil' as const]:['paving' as const],
    region:{kind:'polygon' as const,points:[[x-w,-d],[x+w,-d],[x+w,d],[x-w,d]] as [number,number][]}
  });
  const a=slab('a',-10,5,9,'compacted-earth'), b=slab('b',10,5,9,'compacted-earth');
  a.region.points[1][0]-=1;
  const rim=slab('frame',0,5,9,'concrete'), main=slab('stage',0,4,7,'asphalt');
  const mark={...rim,id:'code:grid',region:{kind:'path' as const,width:.18,points:[[-3,-6],[3,-6],[3,6]] as [number,number][]}};
  const sub=slab('studio',9,3,4,'concrete');
  m.visualSemantics.zones=[a,b,rim,main,mark,sub];
  const run=()=>applyMapOperations(m,manduckGroundBase(m,'',[],'室外活动区','jade')).visualSemantics.zones;
  const zones=run(), get=(id:string)=>zones.find(z=>z.id===id)!;
  expect(get('manduck:shared-apron')).toBeUndefined();
  expect(zones.filter(z=>z.coating).every(z=>z.material==='asphalt')).toBe(true);
  expect(get(rim.id).coating).not.toBe(get(main.id).coating);
  expect(get(sub.id).coating).not.toBe(get(rim.id).coating);
  expect(get(mark.id).marking).toBe('chalk');
  expect(get(a.id).region).toEqual(a.region);
  // A tapered opening reaching the exterior is still lawn.
  expect(zones.filter(z=>z.region).some(z=>visualZoneWeight(z,-5.4,-8,.01)>.1)).toBe(false);
  const road={...mark,id:'code:route:walk',region:{...mark.region,width:2}};
  m.visualSemantics.zones.push(road);
  const next=run();
  expect(next.find(z=>z.id===road.id)?.region).toEqual(road.region);
  expect(next.find(z=>z.id===main.id)?.coating).toBe(get(main.id).coating);
});

it('keeps a single tiled finish, rounds exposed corners and connects through the farm earth network',()=>{
  const m=plain();
  const pad=(x:number, material:'brick-paver'|'compacted-earth')=>({
    id:'code:pad'+x,center:[x,0] as [number,number],radius:10,intensity:1,material,
    tags:material==='brick-paver'?['paving' as const]:['soil' as const],
    region:{kind:'polygon' as const,points:[[x-4,-4],[x+4,-4],[x+4,4],[x-4,4]] as [number,number][]}
  });
  const a=pad(-10,'brick-paver'), b=pad(0,'brick-paver'), c=pad(10,'compacted-earth');
  const path={...a,id:'code:route:walk',region:{kind:'path' as const,points:[[-7,0],[-3,0]] as [number,number][],width:2.8}};
  const plan={tones:{main:'jade',a:'honey'} as const,idea:'',watch:[0,0,0] as [number,number,number],ignoredRoutes:[],routes:[],
    zones:[{id:'a',name:'庭院',x:-10,z:0,y:0,width:8,depth:8,target:[4,2,0] as [number,number,number],cover:.2}]};
  m.visualSemantics.zones=[a,b,c,path];
  const result=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  const find=(id:string)=>result.find(z=>z.id===id)!;
  expect(find(path.id)).toMatchObject({materialId:'room-floor-chilli',region:path.region,edge:'round'});
  expect(find(path.id).coating).toBeUndefined();
  expect(find(a.id).materialId).toBe('room-floor-chilli');
  expect(find(a.id).materialId).toBe(find(b.id).materialId);
  expect(find(b.id).edge).toBe('round');
  expect(result.indexOf(find(path.id))).toBeLessThan(result.indexOf(find(a.id)));
  expect(find(c.id).materialId).toBe('mandala-farm-earth');
  const lane={...path,material:c.material,tags:c.tags,region:{...path.region,points:[[-15,0],[0,0],[15,0]] as [number,number][]}};
  const courts=[a,b,c].map(p=>({...p,tags:c.tags,material:c.material}));
  m.visualSemantics.zones=[lane,...courts];
  const plaza=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  const road=plaza.find(z=>z.id===lane.id)!;
  expect(road.materialId).toBe('mandala-farm-earth');
  for(const court of courts){
    const finish=plaza.find(z=>z.id===court.id)!;
    expect(finish.materialId).not.toBe(road.materialId);
    expect(plaza.indexOf(finish)).toBeLessThan(plaza.indexOf(road));
  }
  const arrival={...lane,region:{...lane.region,points:[[-10,0],[0,0],[10,0]] as [number,number][]}};
  m.visualSemantics.zones=[...courts,arrival];
  const joined=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  const index=(id:string)=>joined.findIndex(z=>z.id===id);
  expect(joined[index(arrival.id)].region).toEqual(arrival.region);
  expect(index(b.id)).toBeLessThan(index(arrival.id));
  expect(index(arrival.id)).toBeLessThan(Math.min(index(a.id),index(c.id)));
  m.visualSemantics.zones=[...courts.slice(0,1),courts[2],arrival];
  const pair=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  expect(pair.find(z=>z.id===a.id)?.materialId).toBe('room-floor-chilli');
  expect(pair.find(z=>z.id===arrival.id)?.materialId).toBe('mandala-farm-earth');
  // A grassy break must survive a compound plaza on uneven terrain.
  const wash={...courts[1],id:'code:wash',radius:18,region:{kind:'polygon' as const,
    points:[[-14,-5],[14,-5],[14,5],[-14,5]] as [number,number][]}};
  m.terrain.heights[1]+=1;
  m.visualSemantics.zones=[wash,...courts,arrival];
  const split=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  expect(split.find(z=>z.id===wash.id)).toMatchObject({materialId:'mandala-farm-grass-fine',tags:['grass']});
  expect(split.find(z=>z.id===arrival.id)?.region).toEqual(arrival.region);
  expect(split.filter(z=>z.materialId==='room-floor-chilli')).toHaveLength(3);
  // A raised pad elsewhere shouldn't erase the other yards or paint over a dirt walk.
  m.terrain.heights[0]+=1;
  const walk={...path,tags:c.tags,material:c.material};
  m.visualSemantics.zones=[a,b,c,walk];
  const raised=applyMapOperations(m,manduckGroundBase(m,'',[],'活动区','jade',plan)).visualSemantics.zones;
  expect(raised.find(z=>z.id===a.id)?.materialId).toBe(find(a.id).materialId);
  expect(raised.find(z=>z.id===walk.id)).toMatchObject({region:walk.region,material:'compacted-earth'});
});

it('closes only enclosed tapered seams and keeps intentional openings and outlines',()=>{
  const m=plain();
  const pad=(id:string,points:[number,number][])=>({
    id:'code:'+id,center:points[0],radius:12,intensity:1,tags:['paving' as const],
    material:'concrete' as const,region:{kind:'polygon' as const,points}
  });
  const low=pad('low',[[-9,0],[9,0],[9,8],[-9,8]]);
  const left=pad('left',[[-8,-8],[0,-8],[0,-3],[-2,0],[-8,0]]);
  const right=pad('right',[[0,-8],[8,-8],[8,0],[0,0]]);
  const run=()=>applyMapOperations(m,manduckGroundBase(m,'',[],'室外活动区')).visualSemantics.zones;
  m.visualSemantics.zones=[left,right,low];
  const seams=()=>run().filter(z=>z.id.startsWith('manduck:seam-'));
  expect(seams()).toHaveLength(1);
  expect(visualZoneWeight(seams()[0],-.5,-1,.01)).toBeGreaterThan(.9);
  expect(seams()[0].radius).toBeLessThan(4);
  const garden=pad('garden',[[-2,0],[0,-3],[0,0]]);
  m.visualSemantics.zones.push({...garden,tags:['grass']});
  expect(seams()).toHaveLength(0);
  m.visualSemantics.zones=[left,{...right,locks:{tags:true}},low];
  expect(seams()).toHaveLength(0);
  m.visualSemantics.zones=[left,right];
  expect(seams()).toHaveLength(0);
  m.visualSemantics.zones=[pad('notch',[[-8,-8],[0,-8],[0,-3],[-2,-3],[-2,0],[-8,0]]),right,low];
  expect(seams()).toHaveLength(0);
});

it('keeps joined hardstand on a multi-level site distinct from dirt even without a drawn road', () => {
  const m = plain();
  m.terrain.heights[0] += 1;
  const yard = (x:number) => ({
    id: 'code:pad-' + x, center:[x,0] as [number,number], radius:24, intensity:1,
    tags:['paving' as const], material:'concrete' as const,
    region:{kind:'polygon' as const, points:[[x-12,-25],[x+12,-25],[x+12,25],[x-12,25]] as [number,number][]}
  });
  const a = yard(-12), b = yard(12);
  m.visualSemantics.zones = [a,b];
  const [, west,east] = applyMapOperations(m,manduckGroundBase(m,'工业区',[],'装卸台')).visualSemantics.zones;
  expect(west.materialId).toMatch(/^room-floor-/);
  expect(east.materialId).toBe(west.materialId);
  expect(east.region).toEqual(b.region);
  expect(east.tags).toContain('paving');
});

it('keeps the outdoor default for everyday objects and times before sunset',()=>{
  const m=plain();
  for (const name of ['雨靴店','纸伞和雨衣','雨伞快递','收摊要赶在傍晚前','雨刷装配厂','放学后还没到黄昏'])
    expect(useDraftDaylight({...m,name},name),name).toBe(true);
  for (const name of ['雨夜码头','雨靴店，细雨','下雨前的明暗','黄昏后','雨后农庄','雨具店里雾蒙蒙','深夜还在营业'])
    expect(useDraftDaylight({...m,name},name),name).toBe(false);
});

it('retains major diagonals on a paved polygon even if it occupies most of its bounds',()=>{
  const m=plain();
  const points:[number,number][]=[[-28,-17],[-17,-28],[17,-28],[28,-17],[28,17],[17,28],[-17,28],[-28,17]];
  m.visualSemantics.zones=[{id:'code:plaza',center:[0,0],radius:28,intensity:1,tags:['paving'],
    region:{kind:'polygon',points},material:'concrete',materialId:'mandala-alchemy-stone-marble'},
    {id:'code:lane',center:[0,0],radius:10,intensity:1,tags:['soil'],
      region:{kind:'path',points:[[0,-20],[0,20]],width:3},material:'compacted-earth'}];
  const zones=applyMapOperations(m,manduckGroundBase(m,'户外广场',[],'街巷')).visualSemantics.zones;
  expect(zones.find(z=>z.id==='code:plaza')?.region).toEqual({kind:'polygon',points});
});

it('keeps visible routes legible across the interior of paved areas of different shapes',()=>{
  const m=plain();
  const points:[number,number][]=[[-12,-12],[12,-12],[12,12],[-12,12]];
  for(const region of [{kind:'circle' as const,x:0,z:0,radius:14},{kind:'polygon' as const,points}]){
    m.visualSemantics.zones=[
      {id:'code:plaza',center:[0,0],radius:14,intensity:1,tags:['paving'],region,material:'concrete'},
      ...[-3,3].map(x=>({id:'code:route:'+x,center:[x,0] as [number,number],radius:11,intensity:1,tags:['soil' as const],
        region:{kind:'path' as const,points:[[x,-11],[x,11]] as [number,number][],width:3},material:'compacted-earth' as const,materialId:'mandala-farm-earth'}))];
    const zones=applyMapOperations(m,manduckGroundBase(m,'户外广场',[],'街巷')).visualSemantics.zones;
    expect(zones.find(z=>z.id==='code:plaza')?.materialId).toBe('room-floor-marine');
    expect(zones.find(z=>z.id==='code:route:3')?.materialId).toBe('mandala-farm-earth');
  }
});
