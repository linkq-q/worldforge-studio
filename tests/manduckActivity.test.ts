import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { furnishZone, type Furnishing, type FloorBox } from '../src/server/manduckFurnish';
import { stationBudget, streetAxes } from '../src/server/manduckActivity';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

it('does not cut across a street corner when the first segment is short',()=>{
  const axes=streetAxes([[9,28],[9,24],[9,21],[1,0]],4.4);
  expect(axes.map(a=>[a.a,a.b])).toEqual([[[9,28],[9,21]],[[9,21],[1,0]]]);
});

const zone: ManduckZone = {
  id: 'court',
  name: '集市',
  x: 0,
  z: 0,
  width: 50,
  depth: 42,
  y: 0,
  target: [12, 24, 2],
  cover: 0.22
};
const bazaar = () => {
  const map = createEmptyMap('街市', 'street', [60, 16, 60]);
  map.guides = [
    {
      id: 'walkway',
      name: '步道',
      points: [
        [-21, -7],
        [21, -7]
      ],
      width: 4,
      curve: 'polyline',
      closed: false,
      tags: []
    },
    {
      id: 'exit',
      name: '出口',
      points: [
        [15, 8],
        [15, 24]
      ],
      width: 3,
      curve: 'polyline',
      closed: false,
      tags: []
    }
  ];
  return map;
};

it('meters a second activity by used floor when shallow fittings spend the nominal hall count',()=>{
  const room=bazaar(); room.sceneMode='indoor';
  const central={...zone,width:10,depth:15,cover:.23,target:[12,5,0] as [number,number,number]};
  const bench:FloorBox[]=Array.from({length:4},(_,i)=>({x:3,z:i*3-5,dx:.35,dz:1.4}));
  const table:Furnishing={assetId:'counter',role:'host',dimensions:[2,1,2]};
  const after=(boxes:FloorBox[],explicit=true)=>stationBudget(room,central,[table],boxes,4,4,4,undefined,'island',undefined,explicit);
  expect(after(bench)).toBeGreaterThanOrEqual(2);
  expect(after(bench,false)).toBe(0);
  expect(after(bench.map(b=>({...b,dx:1.75,dz:1.5})))).toBe(0);
});
const stall: Furnishing = { assetId: 'host', dimensions: [3, 2, 2], role: 'host' };
it('budgets a compact companion set by its remaining footprint after a bank in a shallow room',()=>{
  const map=bazaar();
  map.sceneMode='indoor';
  const bay={...zone,width:28,depth:6.16,cover:.2,target:[10,3,0] as [number,number,number]};
  const fronts:FloorBox[]=[-10,-5,5,10].map(x=>({x,z:1.9,dx:1.8,dz:.95}));
  const pair:Furnishing[]=[{...stall,dimensions:[1.6,1,.85]},
    {assetId:'visitor',dimensions:[1,1.7,1],companion:true,hosts:['host']}];
  const budget=(boxes:FloorBox[],explicit=true)=>stationBudget(map,bay,pair,boxes,3,4,4,undefined,'island',undefined,explicit);
  expect(budget(fronts)).toBeGreaterThan(0);
  expect(budget(fronts,false)).toBe(0);
  expect(budget([...fronts,{x:0,z:-1,dx:5,dz:1}])).toBe(0);
});
it('charges additional distinct workstations by actual area when small fixtures exhaust the rough count', () => {
  const area={...zone,width:30,depth:20};
  const more=(stock:Furnishing[],n=4,used:FloorBox[]=[],explicit=true)=>
    stationBudget(bazaar(),area,stock,used,6,n,9,undefined,'island',undefined,explicit);
  const newSet={...stall,priorUses:0};
  expect(more([newSet])).toBeGreaterThan(0);
  expect(more([newSet],23)).toBe(1);
  expect(more([newSet],24)).toBe(0);
  expect(more([{...newSet,priorUses:2}])).toBe(0);
  expect(more([newSet],4,[],false)).toBe(0);
  const filled=Array.from({length:9},(_,i)=>({x:(i%3-1)*7,z:(Math.floor(i/3)-1)*5,dx:3,dz:2}));
  expect(more([newSet],4,filled)).toBe(0);
});
const back: Furnishing = { assetId: 'wall', dimensions: [2.5, 1.8, 1], backing: true, hosts: ['host'] };
const seat: Furnishing = {
  assetId: 'seat',
  dimensions: [0.65, 0.95, 0.7],
  companion: true,
  role: 'seat',
  hosts: ['host']
};
const checks = { explicitCount: true, limitRepeats: true, cadence: true };
it('reserves headroom around a narrow circulation guide even for an explicitly dense island',()=>{
  const hall=createEmptyMap('通廊','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  hall.guides=[{...bazaar().guides[0],width:1.6,tags:['route','circulation'],points:[[-20,0],[0,0],[0,11]]}];
  const tall={...stall,series:true,signature:true};
  const boxes:FloorBox[]=[];
  const sites=furnishZone(hall,{...zone,width:30,depth:20},[tall],boxes,'island',24,0,undefined,23,undefined,undefined,checks);
  expect(sites.length).toBeGreaterThan(6);
  for(const b of boxes) {
    if(b.x-b.dx<=0) expect(Math.abs(b.z)-b.dz).toBeGreaterThanOrEqual(1.19);
    if(b.z+b.dz>=0) expect(Math.abs(b.x)-b.dx).toBeGreaterThanOrEqual(1.19);
  }
});
it('keeps the service side and backing of a repeated counter facing a neighbouring district',()=>{
  const hall=createEmptyMap('中转厅','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const row={...stall,series:true,signature:true};
  for(const sign of [1,-1]){
    const placed:FloorBox[]=[];
    const work:FloorBox[]=[];
    const sites=furnishZone(hall,{...zone,width:28,depth:16,target:[16,5,0]},[row,back],placed,
      'stall',5,0,undefined,6,b=>work.push(b),undefined,{...checks,face:[0,13*sign]});
    expect(work).toHaveLength(10);
    const hosts=sites.filter(o=>o.assetId==='host'),shelves=sites.filter(o=>o.assetId==='wall');
    expect(hosts).toHaveLength(5);
    expect(shelves).toHaveLength(hosts.length);
    for(const h of hosts){
      expect(Math.cos(h.rotationY)*sign).toBeCloseTo(1);
      expect(sign*h.position[1]).toBeGreaterThan(4.4);
      expect(shelves.some(s=>Math.abs(s.position[0]-h.position[0])<.01 && (h.position[1]-s.position[1])*sign>2.65)).toBe(true);
    }
  }
});

it('faces a named street with a complete shop, skips an infeasible set and never falls back to random spots', () => {
  const reports: string[] = [],
    work: FloorBox[] = [];
  const run = (along: string, goods: Furnishing[], stock = 12) =>
    furnishZone(
      bazaar(),
      { ...zone, name: '葡萄园商街' },
      goods,
      [],
      'street',
      8,
      0,
      [28, 28],
      stock,
      (b) => work.push(b),
      (m) => reports.push(m),
      { ...checks, along }
    );
  const placed = run('walkway', [stall, back, seat]);
  const fronts = placed.filter((s) => s.assetId === 'host');
  expect(fronts.length).toBeGreaterThanOrEqual(2);
  expect(placed.filter((s) => s.assetId === 'seat')).toHaveLength(fronts.length);
  expect(placed.filter((s) => s.assetId === 'wall')).toHaveLength(fronts.length);
  expect(work).toHaveLength(fronts.length);
  for (const {
    position: [, z],
    rotationY
  } of fronts) {
    expect(Math.abs(z + 7)).toBeGreaterThan(3);
    expect(Math.abs(z + 7)).toBeLessThan(6);
    expect(Math.cos(rotationY)).toBeCloseTo(Math.sign(-7 - z));
  }
  expect(run('unknown', [stall])).toEqual([]);
  expect(run('walkway', [stall, back], 0)).toEqual([]);
  expect(run('walkway', [stall, { ...back, role: 'structure' }])).toEqual([]);
  expect(run('walkway', [stall, { ...seat, remaining: 0 }])).toEqual([]);
  expect(reports.join('')).toContain('街');
});
it('uses the real AABBs for a diagonal street, preserving the front work spot', () => {
  const map = bazaar();
  map.guides[0].points = [
    [-20, -14],
    [20, 6]
  ];
  const bounds: FloorBox[] = [],
    work: FloorBox[] = [];
  const placed = furnishZone(
    map,
    zone,
    [stall, { ...seat, dimensions: [0.8, 0.8, 1.2], role: 'prop' }],
    bounds,
    'street',
    5,
    0,
    [28, 28],
    0,
    (b) => work.push(b),
    undefined,
    { ...checks, along: 'walkway' }
  );
  const hosts = placed.filter((s) => s.assetId === 'host');
  expect(hosts.length).toBeGreaterThanOrEqual(1);
  expect(work).toHaveLength(hosts.length);
  for (const { rotationY } of hosts) expect(Math.abs(Math.sin(rotationY))).toBeCloseTo(1 / Math.sqrt(5));
  for (const [i, b] of bounds.entries())
    for (const c of [...bounds.slice(i + 1), ...work]) {
      expect(Math.abs(b.x - c.x) >= b.dx + c.dx - 0.001 || Math.abs(b.z - c.z) >= b.dz + c.dz - 0.001).toBe(true);
    }
});
it('keeps repeated crops in contiguous rows, does not turn a spare cart into a crop', () => {
  const map = bazaar();
  const vine = { ...stall, dimensions: [5, 2, 1.5] as [number, number, number], planting: true };
  const other = { ...stall, assetId: 'cart' };
  const run = (goods: Furnishing[]) =>
    furnishZone(map, zone, goods, [], 'field', 8, 0, [28, 28], 0, undefined, undefined, checks);
  const placed = run([vine, other]);
  expect(placed.length).toBeGreaterThanOrEqual(2);
  expect(placed.length).toBeLessThanOrEqual(4);
  expect(new Set(placed.map((s) => s.assetId))).toEqual(new Set(['host']));
  const steps = placed
    .slice(1)
    .map((s, i) => Math.hypot(s.position[0] - placed[i].position[0], s.position[1] - placed[i].position[1]));
  expect(steps.every((n) => Math.abs(n - 2.7) < 0.01)).toBe(true);
  expect(run([{ ...vine, remaining: 1 }, other])).toEqual([]);
  expect(run([other])).toEqual([]);
});
it('budgets the whole floor across compose calls, keeps one truck and protects the reserved district', () => {
  const map = createEmptyMap('田间节', 'farm', [60, 16, 60]);
  const items = ['拖拉机', '农具架', '打谷机', '菜摊', '棚架', '小木亭'].map(
    (name, i): MapAsset => ({
      id: 'f' + i,
      name,
      tags: [],
      prompt: name,
      mode: 'voxel',
      createdAt: 1,
      updatedAt: 1,
      modelJson: { nodes: [{ id: 'item', mesh: { type: 'box', params: { width: 3, depth: 2, height: 2 } } }] },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
    })
  );
  const levelDesign = JSON.stringify({
    idea: '展示场和空坝',
    zones: [
      ['hall', '展示场', [7, 4, 22, 18], 0, [5, 34, 1], 24],
      ['open', '休息', [-17, 4, 18, 18], 0, [3, 8, 0], 18]
    ],
    clear: ['open'],
    watch: [0, 5, 7],
    routes: [['main', 'fast', 'hall', 'open'], ['side', 'hide', 'hall', 'open']]
  });
  const src =
    "function plan(api){const items=['f0','f1','f2','f3','f4','f5'];for(let n=0;n<3;n++)api.compose([{zone:'hall',items,pattern:'yard',count:30},{zone:'open',items,pattern:'yard',count:4}])}";
  const r = executeMapCodePlan(src, map, items, {
    scope: 'scene',
    promptMode: 'main',
    legacyApis: false,
    requestMode: 'generate',
    manduckIntent: '田间节',
    levelDesign,
    spatialPolicy: 'diagnose'
  });
  const objects = applyMapOperations(map, r.operations).objects;
  expect(objects.length).toBeGreaterThan(2);
  expect(objects.every((o) => o.transform.position[0] >= -4)).toBe(true);
  expect(objects.filter((o) => o.assetId === 'f0').length).toBeLessThanOrEqual(1);
  expect(objects.length).toBeLessThanOrEqual(11);
  expect(r.diagnostics?.some((d) => d.message.includes('预留空间'))).toBe(true);
});

it('can tighten a setback for a complete booth on a wide marked street while preserving both walkways', () => {
  const map = bazaar();
  map.guides[0].points = [[-21.5, 24], [-21.5, -14]];
  map.guides[0].width = 4.4;
  const work: FloorBox[] = [];
  const place = (wallDepth: number) => furnishZone(
    map, { ...zone, x: -23, z: 6, width: 14, depth: 48 },
    [
      { ...stall, dimensions: [3.7, 2.85, 1.95], series: true, signature: true },
      { ...back, dimensions: [3.4, 3.35, wallDepth] },
      { ...seat, role: 'prop', dimensions: [.7, .8, .8] }
    ], [], 'street', 5, 0, [0, 20], 6, b => work.push(b), undefined, { ...checks, along: 'walkway' }
  );
  const all = place(.75);
  const shops = all.filter(x => x.assetId === 'host');
  expect(shops.length).toBeGreaterThanOrEqual(3);
  expect(new Set(shops.map(x => x.position[0])).size).toBe(1);
  expect(all.filter(x => x.backing)).toHaveLength(shops.length);
  expect(all.filter(x => x.companion)).toHaveLength(shops.length);
  expect(work).toHaveLength(shops.length);
  for (const site of work) expect(site.x + site.dx).toBeLessThanOrEqual(-21.5 - 1 + 1e-6);
  for (const site of shops) expect(site.position[0] + 1.95 / 2).toBeLessThan(-21.5 - 2.2);
  for (const site of all.filter(x => x.backing)) expect(site.position[0] - .375).toBeGreaterThanOrEqual(-30 + 1.65);
  expect(place(2)).toHaveLength(0);
});

it('steps a shared, portable supply cabinet behind a narrow booth at the side, keeping the entire set on the same street', () => {
  const map = bazaar();
  map.guides = [{...map.guides[0], points:[[-23,23],[-5,23]], width:3.4}];
  const work: FloorBox[] = [];
  const front: Furnishing = {...stall, dimensions:[3.65,2.65,1.81], series:true, signature:true};
  const place = (storage: Furnishing) => furnishZone(map,
    {...zone, x:0, z:24, width:60, depth:12},
    [front, storage, seat], [], 'street', 4, 0, [0,26], 5, b=>work.push(b), undefined,
    {...checks, along:'walkway'});
  const cabinet: Furnishing = {...back, dimensions:[3.35,2.16,1.32], role:'host'};
  expect(place({...cabinet, fixed:true})).toEqual([]);
  expect(place({...cabinet, role:'screen'})).toEqual([]);
  const sites = place(cabinet);
  const fronts = sites.filter(s=>s.assetId==='host');
  expect(fronts.length).toBeGreaterThan(0);
  expect(sites.filter(s=>s.companion)).toHaveLength(fronts.length);
  expect(sites.filter(s=>s.backing)).toHaveLength(fronts.length);
  expect(work).toHaveLength(fronts.length);
  for (const s of fronts) {
    const [x,z] = s.position;
    const c = sites.find(b=>b.backing && Math.abs(Math.abs(b.position[0]-x)-3.74)<0.01);
    expect(c).toBeDefined();
    expect(c!.rotationY).toBe(s.rotationY);
    expect((z - c!.position[1]) * Math.cos(s.rotationY)).toBeGreaterThan(0.9);
    expect(z).toBeGreaterThanOrEqual(18.905);
    expect(z).toBeLessThanOrEqual(27.445);
  }
  expect(work.every(w=>Math.abs(w.z-23)-w.dz >= .99)).toBe(true);
});


it('budgets stations on the actual upper floor without charging the whole stair flight as upstairs furniture',()=>{
  const m=createEmptyMap('室内','test',[60,12,28],'voxel','indoor',[60,12,28]);
  const upstairs:ManduckZone={...zone,x:0,z:0,y:5,width:20,depth:20,cover:.16,target:[16,8,0]};
  const unit:Furnishing={assetId:'desk',dimensions:[4,1,2],role:'host'};
  const stair={x:5,z:5,dx:4.5,dz:2,access:true};
  const deck:[number,number][]=[[-10,-10],[10,-10],[10,0],[0,0],[0,10],[-10,10]];
  const reserve=(b:FloorBox[],outline=deck)=>stationBudget(m,upstairs,[unit],b,8,0,0,undefined,'island',undefined,true,[outline]);
  expect(reserve([stair])).toBe(4);
  expect(reserve([])).toBe(4);
  expect(reserve([{...stair,x:-5,z:-5,access:false}])).toBeLessThan(2);
  expect(reserve([], [[-10,-10],[10,-10],[10,-6],[-10,-6]])).toBe(1);
});

it('uses the planned footprint for a small set around a real focus without spending the same area twice',()=>{
  const room=createEmptyMap('展台','room',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const area:ManduckZone={...zone,x:0,z:0,width:28,depth:6.32,y:0,cover:.24,target:[12,2,1]};
  const anchor={x:0,z:0,dx:3.75,dz:2};
  const display:Furnishing={assetId:'cabinet',role:'screen',dimensions:[5.4,3.82,1.67]};
  const count=(active:boolean,cover=.24,other:FloorBox[]=[])=>stationBudget(room,{...area,cover},
    [display,seat],[anchor,...other],2,1,0,undefined,'island',undefined,true,undefined,active?anchor:undefined);
  expect(count(true)).toBe(1);
  expect(count(false)).toBe(0);
  expect(count(true,.16)).toBe(0);
  expect(count(true,.24,[{x:9,z:0,dx:3,dz:1.5}])).toBe(0);
});

it('budgets an explicit fitted wall after a bank by available area, keeping low coverage requests open',()=>{
  const m=createEmptyMap('排练室','test',[60,12,28],'voxel','indoor',[60,12,28]);
  const rack:Furnishing={assetId:'rack',dimensions:[2.8,3.4,.75],role:'screen'};
  const row=Array.from({length:12},(_,i)=>({x:3*(i%4)-4.5,z:4*Math.floor(i/4)-4,dx:1.2,dz:.8}));
  const count=(cover:number,explicit=true)=>stationBudget(m,{...zone,x:0,z:0,width:20,depth:17,cover},
    [rack],row,3,0,12,undefined,'wall',undefined,explicit);
  expect(count(.23)).toBe(3);
  expect(count(.12)).toBe(0);
  expect(count(.23,false)).toBe(0);
});

it('keeps a medium series agreed by both plans when there is space within a small cover margin',()=>{
  const m=createEmptyMap('阅览室','test',[60,12,28],'voxel','indoor',[60,12,28]);
  const district:ManduckZone={...zone,name:'阅览室',width:20,depth:24,target:[22,8,0],cover:.17};
  const bench:Furnishing={assetId:'longtable',dimensions:[6,1,2.1],role:'host',series:true,signature:true};
  const test=(front=bench,explicit=true,room=m,area=district,stock:FloorBox[]=[]) =>
    stationBudget(room,area,[front],stock,8,0,0,undefined,'stall',undefined,explicit);
  expect(test()).toBe(8);
  // The furniture list can be shorter than the district's total medium
  // allowance. A real floor obstruction still consumes space.
  expect(test(bench,true,m,{...district,target:[22,9,0]})).toBe(8);
  // A short secondary group may be a set of service counters with a
  // dedicated approach. Don't let it borrow the full bank allowance.
  const small={...district,target:[22,7,0] as [number,number,number],width:10,depth:18};
  expect(stationBudget(m,small,[bench],[],3,0,0,undefined,'stall',undefined,true)).toBe(2);
  expect(test(bench,false)).toBe(6);
  expect(test({...bench,signature:false})).toBe(6);
  expect(test(bench,true,m,{...district,target:[22,6,0]})).toBe(6);
  expect(test(bench,true,bazaar())).toBe(6);
  expect(test(bench,true,m,district,[{x:3,z:3,dx:3,dz:2}])).toBeLessThan(8);
  expect(test({...bench,dimensions:[6,1,2.9]},true,m,{...district,cover:.26})).toBeLessThan(8);
  const side:Furnishing={...bench,assetId:'cabinet',dimensions:[2,1,1]};
  const occupied:FloorBox[]=Array.from({length:8},(_,i)=>({x:i%2?4:-4,z:6*Math.floor(i/2)-9,dx:3,dz:1.05}));
  const support=(n:number)=>stationBudget(m,district,[side],occupied,2,n,n,undefined,'wall',undefined,true);
  expect(support(8)).toBe(2);
  expect(support(7)).toBe(0);
});
