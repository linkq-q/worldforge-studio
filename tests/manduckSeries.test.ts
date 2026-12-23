import { expect, it } from 'vitest';
import { crossesFloorBox, furnishZone, type FloorBox } from '../src/server/manduckFurnish';
import { compileManduckSpace } from '../src/server/manduckSpace';
import { fanBlock, seatingBlock } from '../src/server/manduckSeating';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

function unit(id: string, name: string, w: number, h: number, d: number, tags: string[]): MapAsset {
  return {
    id,
    name,
    prompt: name,
    tags,
    createdAt: 1,
    updatedAt: 1,
    mode: 'voxel',
    modelJson: { nodes: [{ id: 'unit', mesh: { type: 'box', params: { width: w, height: h, depth: d } } }] },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
  };
}
it('keeps an audience on the sideline of opposed focal objects and preserves a usable bank',()=>{
  const size:[number,number,number]=[60,14,60];
  const map=createEmptyMap('场内对练','test',size,'voxel','outdoor',size);
  const assets=[unit('stand','候场排座',3.65,1.1,1.75,['role-seat','carry-seat','repeatable']),
    unit('marker','对练靶',1.8,3,1.6,['role-screen'])];
  const levelDesign=JSON.stringify({idea:'相向',zones:[
    ['a','活动场',[0,0,36,42],0,[24,10,1],20],['b','集合区',[0,-25,36,8],0,[4,1,0],12]],
    watch:[-22,0,0],routes:[['one','fast','a','b'],['two','hide','b','a']]});
  const {operations}=executeMapCodePlan(`function plan(api){
    api.place({assetId:'marker',position:[-12,8],groupId:'a',facing:{target:[12,8]}});
    const end=api.place({assetId:'marker',position:[12,8],groupId:'a',facing:{target:[-12,8]}});
    api.compose([{zone:'a',pattern:'aisle',series:true,face:end,signature:'stand',items:['stand'],count:6}])
  }`,map,assets,{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'对练',levelDesign});
  const seats=applyMapOperations({...map,assets},operations).objects.filter(o=>o.assetId==='stand');
  expect(seats.length).toBeGreaterThanOrEqual(4);
  for(const s of seats){
    expect(s.transform.position[2]).toBeLessThan(8-5.7);
    expect(Math.cos(s.transform.rotation[1])).toBeCloseTo(1);
  }
});

it('keeps the customer aisle open when a tall front is offered another cabinet as a companion',()=>{
  const size:[number,number,number]=[60,14,28];
  const map=createEmptyMap('器材室','test',size,'voxel','indoor',size);
  const assets=[unit('host','寄存柜',3.2,1.28,1.65,['role-host']),unit('case','运动器材柜',2.4,1.35,.55,['role-screen'])];
  const levelDesign=JSON.stringify({idea:'寄存',zones:[
    ['a','设备间',[0,0,32,22],0,[12,6,0],22],['b','接待区',[23,0,12,20],0,[4,1,0],12]],
    watch:[-22,0,0],routes:[['one','fast','a','b'],['two','hide','b','a']]});
  const {operations}=executeMapCodePlan(`function plan(api){
    api.compose([{zone:'a',pattern:'island',sets:[{host:'host',companions:['case']}],count:2}])
  }`,map,assets,{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'寄存',levelDesign});
  const os=applyMapOperations({...map,assets},operations).objects;
  expect(os.some(o=>o.assetId==='host')).toBe(true);
  expect(os.some(o=>o.assetId==='case')).toBe(true);
  for (const h of os.filter(o=>o.assetId==='host')) for(const c of os.filter(o=>o.assetId==='case')) {
    const x=c.transform.position[0]-h.transform.position[0],z=c.transform.position[2]-h.transform.position[2];
    expect(Math.hypot(x,z)).toBeGreaterThanOrEqual(2.39);
  }
});

it('limits a scattered perimeter clump including trees already placed by hand',()=>{
  const map=createEmptyMap('绿地','test',[60,14,60]);
  const zone:ManduckZone={id:'a',name:'休息区',x:-20,z:0,width:20,depth:24,y:0,target:[12,13,0],cover:.26};
  const old=[-4,4].map(z=>({x:-21,z,dx:1.4,dz:1.4,crown:true}));
  const sites=furnishZone(map,zone,[{assetId:'plant',dimensions:[2.6,4,2.6],repeatable:true}],old,'grove',12,2,
    undefined,0,undefined,undefined,{cadence:true,explicitCount:true,limitRepeats:true,grove:{scatter:true,width:0,points:[]}});
  expect(sites.length).toBeLessThanOrEqual(6);
  expect(sites.length).toBeGreaterThan(1);
});
it('uses the interior lawn for scatter after furniture consumed the medium count, excluding the painted walk',()=>{
  const map=createEmptyMap('绿地','test',[60,14,60]);
  map.visualSemantics.zones=[
    {id:'code:lane',center:[0,0],radius:30,intensity:1,tags:['soil'],region:{kind:'path',points:[[-28,0],[28,0]],width:4}},
    {id:'code:paving',center:[0,16],radius:30,intensity:1,tags:['paving'],region:{kind:'polygon',points:[[-30,8],[30,8],[30,30],[-30,30]]}}];
  const zone:ManduckZone={id:'a',name:'林下',x:0,z:0,width:44,depth:50,y:0,target:[12,2,0],cover:.18};
  const sites=furnishZone(map,zone,[{assetId:'plant',dimensions:[2.6,4,2.6],repeatable:true}],[],'grove',5,6,
    undefined,0,undefined,undefined,{cadence:true,explicitCount:true,limitRepeats:true,grove:{scatter:true,width:0,points:[]}});
  expect(sites).toHaveLength(5);
  expect(sites.some(s=>s.position.every(v=>Math.abs(v)<10))).toBe(true);
  for (const {position:[x,z]} of sites){
    expect(Math.abs(z)).toBeGreaterThan(2);
    expect(z).toBeLessThan(8);
    for(const other of sites){
      const [u,v]=other.position;
      if (u!==x || v!==z) expect(Math.hypot(u-x,v-z)).toBeGreaterThan(3.6);
    }
  }
});

it('allows explicit long seat runs in multiple outdoor areas and keeps real aisles',()=>{
  const size:[number,number,number]=[60,14,60];
  const m=createEmptyMap('码头','test',size,'voxel','outdoor',size);
  const bench=unit('strip','三联座',3.55,1.12,1.24,['role-seat','carry-seat','repeatable']);
  const levelDesign=JSON.stringify({idea:'两处候场',zones:[
    ['a','集合区',[-14,0,24,18],0,[24,10,1],26],['b','等候区',[14,0,24,18],0,[24,10,1],26]],
    watch:[0,0,0],routes:[['one','fast','a','b'],['two','hide','b','a']]});
  const {operations}=executeMapCodePlan(`function plan(api){
    api.compose(['a','b'].map(zone=>({zone,pattern:'field',series:true,signature:'strip',items:['strip'],count:8})))
  }`,m,[bench],{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'码头',levelDesign});
  const seats=applyMapOperations({...m,assets:[bench]},operations).objects.filter(o=>o.assetId==='strip');
  for(const dir of [1,-1]) {
    const bank=seats.filter(o=>o.transform.position[0]*dir>0);
    expect(bank.length).toBeGreaterThan(4);
    expect(bank.length).toBeLessThanOrEqual(8);
    // Opposite sides of an aisle can face each other on the same axis.
    for(const a of bank) {
      expect(Math.sin(a.transform.rotation[1]-bank[0].transform.rotation[1])).toBeCloseTo(0);
      for(const b of bank) if(a!==b)
        expect(Math.hypot(a.transform.position[0]-b.transform.position[0],a.transform.position[2]-b.transform.position[2])).toBeGreaterThan(1.24);
    }
  }
});

const stock = [
  unit('trunk', '空收纳箱', 1.8, 1.4, 1.5, ['role-host','carry-inside']),
  unit('tool', '带轮工具斗', 1.1, 1.0, 2.15, ['role-prop','no-carry','cart']),
  unit('bench', '双人长凳', 2.6, .95, .75, ['role-seat','carry-seat']),
  unit('lead', '大会主台', 5, 3, 4, ['role-anchor']),
  unit('kiosk', '问询亭', 4.5, 3, 2.4, ['role-anchor','kiosk']),
  unit('pew', '旁听排椅', 4, 1.3, 1.6, ['role-host']),
  unit('sign', '独立灯牌', 3, 1.6, 1.6, ['role-screen']),
  unit('bar', '工作台', 3, 1, 1.8, ['role-host']),
  unit('chair', '红椅', 0.65, 0.9, 0.58, ['role-seat']),
  unit('show', '休息区', 3.2, 1, 1.8, ['role-host']),
  unit('car', '厢式卡车', 4.1, 2, 2.2, ['role-host', 'repeatable']),
  unit('big', '开放工棚', 7.6, 3.5, 5.2, ['role-screen']),
  unit('alt', '宽棚备选', 6, 3, 5, ['role-host']),
  unit('rare', '旧印刷机', 3.1, 1.9, 1.8, ['role-host', 'rare']),
  unit('bank', '举旗看台', 4.3, 3.2, 2.3, ['role-screen'])
];
type Group = Record<string, unknown>;
function run(group: Group, outdoor = false, budget = [20, 13, 1], options: Record<string, unknown> = {}, district = '活动区') {
  const size: [number, number, number] = outdoor ? [60, 16, 60] : [60, 13.5, 28.32];
  const map = createEmptyMap('场馆', 'spec', size, 'voxel', outdoor ? 'outdoor' : 'indoor', outdoor ? undefined : size);
  map.seed = 12;
  const levelDesign = JSON.stringify({
    idea: '面向焦点',
    zones: [
      ['z', district, [-9, 0, 32, group.pattern==='wall' ? 28.32 : 22], 0, budget, 22],
      ['v', '主舞台', [18, 0, 16, 22], 0, [6, 4, 0], 18]
    ],
    clear: ['v'],
    watch: [24, 0, 8],
    routes: [
      ['rush', 'fast', 'z', 'v'],
      ['back', 'hide', 'z', 'v']
    ]
  });
  const src =
    'function plan(api){api.compose(' + JSON.stringify([{ zone: 'z', pattern: 'aisle', count: 12, ...group }]) + ')}';
  const result = executeMapCodePlan(src, map, stock, {
    scope: 'scene',
    promptMode: 'main',
    legacyApis: false,
    requestMode: 'generate',
    manduckIntent: '展会',
    levelDesign,
    spatialPolicy: 'diagnose',
    ...options
  });
  const placed = applyMapOperations({ ...map, assets: stock }, result.operations).objects.filter((o) =>
    stock.some((a) => a.id === o.assetId)
  );
  return (id: string) => placed.filter((o) => o.assetId === id);
}
it.each(['pew', 'bank'])('recognizes a repeated viewing front %s even among unrelated alternatives', (id) => {
  const result = run({ face: 'v', signature: id, items: [id, 'sign', 'bar', 'show'] });
  const seats = result(id);
  expect(seats.length).toBeGreaterThanOrEqual(6);
  expect(seats.length).toBeGreaterThan(result('sign').length + result('bar').length + result('show').length);
  for (const s of seats) expect(s.transform.rotation[1]).toBeCloseTo(Math.PI / 2);
  const axis = seats.map((s) => s.transform.position[0].toFixed(1));
  const rows = new Set(axis);
  const columns = new Set(seats.map((s) => s.transform.position[2].toFixed(1)));
  expect(rows.size).toBeGreaterThanOrEqual(2);
  expect(columns.size).toBeGreaterThanOrEqual(2);
  expect(rows.size * columns.size).toBe(seats.length);
});
it('keeps explicitly mixed performers in a directed series without admitting unrelated fixtures',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const m=createEmptyMap('展示厅','test',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({idea:'两队',zones:[
    ['a','队列',[0,6.58,32,15.16],0,[40,8,0],21],
    ['b','主持区',[0,-6,32,10],0,[8,4,1],16]],
    watch:[2,0,-5],routes:[['one','fast','a','b'],['two','hide','b','a']]});
  const crowd=['role-screen','standing-crowd'];
  const assets=[unit('a1','甲队',3.72,2.24,1.58,crowd),unit('a2','乙队',3.84,2.13,1.62,crowd),
    unit('big','远景',8,4,5,crowd),unit('panel','布屏',3.72,2,1.58,['role-screen'])];
  const {operations}=executeMapCodePlan(`function plan(api){
    api.compose([{zone:'a',pattern:'aisle',arc:true,face:'b',series:true,
      signature:'a1',items:['a1','a2','big','panel'],count:14}])
  }`,m,assets,{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',
    manduckIntent:'展示厅',levelDesign,spatialPolicy:'diagnose'});
  const placed=applyMapOperations({...m,assets},operations).objects.filter(o=>o.assetId);
  expect(new Set(placed.map(o=>o.assetId))).toEqual(new Set(['a1','a2']));
  expect(placed.length).toBeGreaterThanOrEqual(8);
});

it('fits a shallow waiting row against a solid wall when a centre route leaves a narrow strip',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const m=createEmptyMap('等候厅','test',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({idea:'候车',zones:[
    ['a','等候',[0,11.08,28,6.16],0,[17,3,0],20],['b','出发',[0,0,28,16],0,[9,0,0],3]],
    watch:[0,0,0],routes:[['one','fast','a','b'],['two','hide','b','a']]});
  const assets=[unit('bank','三人长椅',3.8,1.4,1.754,['role-seat','carry-seat','repeatable']),
    unit('cart','小推车',1.95,1.65,1.12,['role-screen']),unit('helper','工作人员',1.12,1.72,.98,['role-screen'])];
  const {operations}=executeMapCodePlan(`function plan(api){
    api.route({id:'hall',points:[[-15,11.08],[15,11.08]],width:2.1,surface:'none'});
    api.compose([{zone:'a',pattern:'aisle',face:'b',series:true,signature:'bank',items:['bank'],count:4},
      {zone:'a',pattern:'island',sets:[{host:'cart',companions:['helper']}],count:3}])
  }`,m,assets,{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',
    manduckIntent:'等候厅',levelDesign,spatialPolicy:'diagnose'});
  const seats=applyMapOperations({...m,assets},operations).objects.filter(o=>o.assetId==='bank');
  expect(seats.length).toBeGreaterThanOrEqual(3);
  for(const s of seats) expect(s.transform.position[2]-.877).toBeGreaterThanOrEqual(12.13);
  const placed=applyMapOperations({...m,assets},operations).objects;
  const carts=placed.filter(o=>o.assetId==='cart');
  expect(carts.length).toBeGreaterThan(0);
  expect(placed.filter(o=>o.assetId==='helper')).toHaveLength(carts.length);
});

it('keeps a real walk behind free rows while fitted units stay at the wall',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const m=createEmptyMap('交流厅','test',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({idea:'展示',zones:[
    ['a','主厅',[0,-5.5,32,17.32],0,[40,10,0],25],
    ['b','演示区',[0,9,32,10],0,[8,4,1],16],
    ['c','储物区',[23,-6.16,14,16],0,[12,4,0],20]],
    watch:[0,0,10], routes:[['one','fast','a','b'],['two','hide','b','c']]});
  const assets=[unit('seat','双座',3.1,1.5,1.92,['role-seat','repeatable']),
    unit('case','矮柜',2.1,1.36,1.2,['role-host','carry-top'])];
  const {operations}=executeMapCodePlan(`function plan(api){api.compose([
    {zone:'a',pattern:'aisle',arc:true,face:'b',series:true,signature:'seat',items:['seat'],count:24},
    {zone:'a',pattern:'wall',items:['case'],count:2},
    {zone:'c',pattern:'wall',items:['case'],count:2}])}`,m,assets,
    {scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'交流厅',levelDesign,spatialPolicy:'diagnose'});
  const all=applyMapOperations({...m,assets},operations).objects;
  const seats=all.filter(o=>o.assetId==='seat');
  expect(all.filter(o=>o.assetId==='case').every(o=>o.transform.position[0]>16)).toBe(true);
  expect(seats.length).toBeGreaterThanOrEqual(8);
  for (const o of seats) {
    const yaw=o.transform.rotation[1];
    const dz=1.55*Math.abs(Math.sin(yaw))+.96*Math.abs(Math.cos(yaw));
    expect(14+o.transform.position[2]-dz).toBeGreaterThanOrEqual(1.64);
  }
  expect(all.filter(o=>o.assetId==='case').some(o=>Math.min(14-Math.abs(o.transform.position[2]),
    29.84-Math.abs(o.transform.position[0]))<.85)).toBe(true);
});
it('measures the wall walk and gaps between complete paired stations',()=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const m=createEmptyMap('多人工作室','test',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({idea:'分组',zones:[
    ['a','工作区',[0,8.16,30,12],0,[32,10,0],32],
    ['b','接待区',[0,-8,30,12],0,[8,4,1],16],
    ['c','储物区',[23,-6.16,14,16],0,[12,4,0],20]],
    watch:[0,0,10], routes:[['one','fast','a','b'],['two','hide','b','c']]});
  const assets=[unit('bench','坐凳',1.6,.6,.6,['role-seat','repeatable']),
    unit('desk','工作台',2.4,.85,1.2,['role-host','carry-top','repeatable'])];
  const {operations}=executeMapCodePlan(`function plan(api){api.compose([
    {zone:'a',pattern:'island',series:true,signature:'desk',sets:[{host:'desk',companions:['bench']}],count:9}])}`,m,assets,
    {scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'工作室',levelDesign,spatialPolicy:'diagnose'});
  const all=applyMapOperations({...m,assets},operations).objects;
  const desks=all.filter(o=>o.assetId==='desk');
  expect(desks.length).toBeGreaterThanOrEqual(5);
  expect(all.length).toBeGreaterThanOrEqual(2*desks.length);
  for(const o of all){
    const yaw=o.transform.rotation[1];
    const dz=(o.assetId==='desk' ? 1.2 : .8)*Math.abs(Math.sin(yaw))+(o.assetId==='desk' ? .6 : .3)*Math.abs(Math.cos(yaw));
    expect(14-o.transform.position[2]-dz).toBeGreaterThanOrEqual(1.64);
  }
  for (const a of desks) for(const b of desks) if(a!==b && Math.abs(a.transform.position[2]-b.transform.position[2])<.01 &&
    Math.abs(a.transform.rotation[1])<.01 && Math.abs(b.transform.rotation[1])<.01)
    expect(Math.abs(a.transform.position[0]-b.transform.position[0])).toBeGreaterThanOrEqual(3.99);
});

it('reserves multi-column seating around an offset through aisle before scattering accessories', () => {
  const size: [number, number, number] = [60, 13.5, 28.32];
  const map = createEmptyMap('听讲厅', 'spec', size, 'voxel', 'indoor', size);
  const zone: ManduckZone = {
    id: 'a',
    name: '坐席',
    x: -2,
    z: 5.16,
    width: 28,
    depth: 18,
    y: 0,
    target: [20, 8, 0],
    cover: 0.13
  };
  map.guides = [
    {
      id: 'axis',
      name: '过厅',
      curve: 'polyline',
      tags: [],
      closed: false,
      width: 2.4,
      points: [
        [-21, 4.5],
        [18, 4.5]
      ]
    }
  ];
  const space = compileManduckSpace(
    { idea: '活动', zones: [zone], routes: [], ignoredRoutes: [], watch: [-21, 0, 4.5] },
    'indoor'
  );
  const work: FloorBox[] = [];
  const seats = furnishZone(
    map,
    zone,
    [{ assetId: 'seat', role: 'host', signature: true, series: true, spacing: 0, dimensions: [4.15, 1.3, 1.68] }],
    [],
    'island',
    9,
    0,
    [-21, 4.5],
    0,
    (b) => work.push(b),
    undefined,
    { explicitCount: true, physical: [], space, face: [26, 0], limitRepeats: true }
  );
  expect(seats.length).toBeGreaterThanOrEqual(6);
  const rows = new Set(seats.map((s) => s.position[0]));
  const columns = new Set(seats.map((s) => s.position[1]));
  expect(columns.size).toBeGreaterThanOrEqual(2);
  expect(rows.size).toBeGreaterThanOrEqual(2);
  expect(rows.size * columns.size).toBe(seats.length);
  expect(seats.every((s) => Math.abs(s.position[1] - 4.5) > 3.27)).toBe(true);
  expect(work.length).toBeGreaterThanOrEqual(seats.length);
});
it.each([true, false])('makes the selected workstation repeat with matching seats, outdoor=%s', (outdoor) => {
  const result = run({ series: true, signature: 'bar', sets: [{ host: 'bar', companions: ['chair'] }] }, outdoor);
  expect(result('bar').length).toBeGreaterThanOrEqual(6);
  expect(result('chair').length).toBeGreaterThanOrEqual(result('bar').length);
  for (const desk of result('bar')) {
    const [x, , z] = desk.transform.position;
    expect(
      result('chair').some((s) => Math.hypot(x - s.transform.position[0], z - s.transform.position[2]) < 2.5)
    ).toBe(true);
  }
  for (const seat of result('chair')) {
    const [x, , z] = seat.transform.position;
    expect(result('bar').some((s) => Math.hypot(x - s.transform.position[0], z - s.transform.position[2]) < 2.5)).toBe(
      true
    );
  }
});
it('admits only a deliberate parking row in a dedicated area and honours uniqueness', () => {
  const row = { series:true, signature:'car', items:['car'], count:5 };
  const area = '泊车休整区';
  expect(run(row,true,undefined,{},area)('car').length).toBeGreaterThan(2);
  expect(run(row,true,undefined,{uniqueObjects:['厢式卡车']},area)('car')).toHaveLength(1);
  expect(run(row,true,undefined,{},'禁止停车的入口')('car').length).toBeLessThanOrEqual(1);
  expect(run({...row,series:false},true,undefined,{},area)('car').length).toBeLessThanOrEqual(1);
});
it('fits a requested run of benches against a wall without promoting loose chairs', () => {
  const row = (id:string) => run({ pattern:'wall', series:true, signature:id, items:[id], count:3 })(id);
  expect(row('bench').length).toBeGreaterThan(1);
  expect(() => row('chair')).toThrow('empty_map_code_plan');
});
it('uses one explicitly requested service booth as a station without promoting arbitrary landmarks', () => {
  const single=(host:string)=>run({pattern:'stall', face:'v',sets:[{host,companions:['chair']}],count:1})(host);
  expect(single('kiosk')).toHaveLength(1);
  expect(()=>single('lead')).toThrow('empty_map_code_plan');
});
it('leaves two bodies and a margin through the middle of a straight bank', () => {
  const district={x:0,z:0,width:18,depth:22} as ManduckZone;
  const bank=seatingBlock(district,[3.3,1.1,1.05],14,{rowX:true,sign:1,toward:-17},()=>true,()=>true)!;
  expect(bank.seats).toHaveLength(14);
  expect(Math.min(...bank.seats.map(b=>Math.abs(b.x)-b.dx))).toBeGreaterThanOrEqual(.99);
  expect(Math.max(...bank.seats.map(b=>b.z))-Math.min(...bank.seats.map(b=>b.z))).toBeGreaterThan(8);
});
it('keeps distinctive equipment, vehicles and the explicit uniqueness list protected', () => {
  const repeated = (id: string, options = {}) =>
    run({ series: true, signature: id, items: [id] }, true, undefined, options)(id);
  expect(repeated('car').length).toBeLessThanOrEqual(1);
  expect(repeated('rare').length).toBeLessThanOrEqual(2);
  expect(repeated('bar', { uniqueObjects: ['工作台'] })).toHaveLength(1);
  expect(run({ signature: 'sign', items: ['sign'], face: 'v' })('sign').length).toBeLessThanOrEqual(2);
});
it('uses a real wide shell as a secondary outdoor mass when budgeted, never scales the counter', () => {
  const result = run({ signature: 'bar', items: ['bar', 'big', 'show'] }, true);
  expect(result('big')).toHaveLength(1);
  expect(result('bar').length).toBeGreaterThan(0);
  for (const s of result('bar')) expect(s.transform.scale).toEqual([1, 1, 1]);
  expect(run({ signature: 'bar', items: ['bar', 'big'] }, true, [10, 8, 0])('big')).toHaveLength(0);
});

it('shares only explicitly repeated shells between two groups without releasing rare goods or vehicles', () => {
  const size: [number, number, number] = [60, 13.5, 28.32];
  const m = createEmptyMap('场馆', 'spec', size, 'voxel', 'indoor', size);
  const levelDesign = JSON.stringify({
    idea: '双翼同款',
    zones: [
      ['a', '西侧考场', [-14, 0, 24, 22], 0, [22, 14, 0], 22],
      ['b', '东侧考场', [14, 0, 24, 22], 0, [22, 14, 0], 22]
    ],
    clear: [],
    watch: [0, 0, 1],
    routes: [
      ['a1', 'fast', 'a', 'b'],
      ['a2', 'hide', 'b', 'a']
    ]
  });
  function groups(id: string, series: boolean, both = true) {
    const list = ['a', 'b'].map((zone, i) => ({
      zone,
      pattern: 'aisle',
      items: [id],
      signature: id,
      series: series && (i === 0 || both),
      count: 8
    }));
    const code = 'function plan(api){api.compose(' + JSON.stringify(list) + ')}';
    const { operations } = executeMapCodePlan(code, m, stock, {
      scope: 'scene',
      promptMode: 'main',
      legacyApis: false,
      requestMode: 'generate',
      manduckIntent: '考场',
      levelDesign,
      spatialPolicy: 'diagnose'
    });
    const os = applyMapOperations({ ...m, assets: stock }, operations).objects;
    return ['a', 'b'].map((z) => os.filter((o) => o.assetId === id && o.designGroupId === z).length);
  }
  expect(groups('bar', true).every((v) => v >= 4)).toBe(true);
  expect(groups('bar', false)[1]).toBe(0);
  expect(groups('bar', true, false)[1]).toBe(0);
  expect(groups('rare', true)[1]).toBe(0);
  expect(groups('car', true)[1]).toBe(0);
});

it('uses actual module footprints for a planned audience instead of a generic four-cabinet allowance', () => {
  const group = { face: 'v', signature: 'pew', items: ['pew'], series: true, count: 22 };
  const seats = run(group, false, [40, 4, 0])('pew');
  expect(seats.length).toBeGreaterThanOrEqual(12);
  expect(seats.length * 4 * 1.6).toBeLessThanOrEqual(32 * 22 * 0.22);
  const depths = new Set(seats.map((o) => o.transform.position[0]));
  expect(depths.size).toBeGreaterThanOrEqual(3);
  for (const x of depths) expect(seats.filter((o) => o.transform.position[0] === x).length).toBeGreaterThanOrEqual(2);
});

it('continues an audience on the far side of a cross aisle without losing the equal banks', () => {
  const zone = { x: 0, z: 0, width: 26, depth: 16 } as ManduckZone;
  const seats = seatingBlock(
    zone,
    [3.85, 1.65, 1.54],
    16,
    { rowX: true, sign: 1, toward: -12 },
    (b, _, work) => work || (Math.abs(b.x) > b.dx + 1.2 && Math.abs(b.z) > b.dz + 1.1),
    () => true
  )!;
  expect(seats.seats.length).toBeGreaterThanOrEqual(16);
  expect(seats.seats.filter((b) => b.x < 0)).toHaveLength(8);
  expect(seats.seats.some((b) => b.z < 0)).toBe(true);
  expect(seats.seats.some((b) => b.z > 0)).toBe(true);
  expect(seats.seats.every((b) => seats.seats.some((c) => c.z === b.z && Math.abs(c.x + b.x) < 0.05))).toBe(true);
  for (const seat of seats.seats)
    for (const box of seats.work)
      expect(Math.abs(seat.x - box.x) >= seat.dx + box.dx || Math.abs(seat.z - box.z) >= seat.dz + box.dz).toBe(true);
});

it('uses the planned footprint budget for multiple matching wide shelters and protects the first choice', () => {
  const matched = run({ series: true, signature: 'big', items: ['big'], count: 7 }, true, [12, 0, 3]);
  expect(matched('big').length).toBe(3);
  const single = run({ signature: 'big', items: ['big', 'alt', 'bar'], count: 5 }, true, [12, 4, 1]);
  expect(single('big')).toHaveLength(1);
  expect(single('alt')).toHaveLength(0);
});

it('plans a classroom as facing desk-and-chair units split by an aisle', () => {
  const result = run({
    series: true,
    face: 'v',
    signature: 'bar',
    sets: [{ host: 'bar', companions: ['chair'] }],
    count: 12
  });
  const desks = result('bar'),
    seats = result('chair');
  expect(desks.length).toBeGreaterThanOrEqual(8);
  expect(seats).toHaveLength(desks.length);
  const xs = new Set(desks.map((d) => d.transform.position[0]));
  const zs = new Set(desks.map((d) => d.transform.position[2]));
  expect(xs.size).toBeGreaterThanOrEqual(2);
  expect(zs.size).toBeGreaterThanOrEqual(2);
  expect(xs.size * zs.size).toBe(desks.length);
  for (const desk of desks) {
    const [x, , z] = desk.transform.position;
    const chair = seats.find(
      (c) =>
        Math.abs(c.transform.position[2] - z) < 0.01 && x > c.transform.position[0] && x - c.transform.position[0] < 1.7
    );
    expect(chair).toBeDefined();
    expect(Math.sin(chair!.transform.rotation[1])).toBeCloseTo(1);
  }
});

it('keeps several aligned columns and tapers the ends around a diagonal approach', () => {
  const zone = { x: 0, z: 1.16, width: 32, depth: 14 } as ManduckZone;
  const clear = (b: FloorBox) => {
    const cut: [number, number][] = [
      [-20, 1],
      [0, 1.16],
      [0, -8.625],
      [23, 0],
      [0, 11.16],
      [0, 1.16]
    ];
    return cut.slice(1).every((to, i) => !crossesFloorBox(b.x, b.z, b.dx + 0.8, b.dz + 0.8, cut[i], to));
  };
  const block = seatingBlock(
    zone,
    [3.85, 1.35, 1.55],
    17,
    { rowX: true, sign: 1, toward: -11 },
    (b, _, work) => work || clear(b),
    () => true
  )!;
  expect(block.seats.length).toBeGreaterThanOrEqual(16);
  expect(block.seats.length).toBeLessThanOrEqual(17);
  expect(block.rows).toBeGreaterThanOrEqual(3);
  expect(block.columns).toBeGreaterThanOrEqual(4);
  expect(block.seats.every(clear)).toBe(true);
  expect(block.seats.every((b) => block.seats.some((c) => b.z === c.z && b.x === -c.x))).toBe(true);
  expect(block.seats.every((b) => block.seats.some((c) => b.z !== c.z && b.x === c.x))).toBe(true);
  for (const b of block.seats)
    for (const t of block.work)
      expect(Math.abs(b.x - t.x) >= b.dx + t.dx || Math.abs(b.z - t.z) >= b.dz + t.dz).toBe(true);
});

it('allows explicitly ordered single seats to form their own banks, while loose accessories stay separate', () => {
  const group = { signature: 'chair', items: ['chair'], series: true, face: 'v', count: 20 };
  const seats = run(group, false, [24, 2, 0])('chair');
  expect(seats.length).toBeGreaterThanOrEqual(16);
  for (const axis of [0, 2]) expect(new Set(seats.map(s=>s.transform.position[axis])).size).toBeGreaterThanOrEqual(2);
  expect(run({ ...group, items: ['chair', 'bar'], series: false })('chair')).toHaveLength(0);
});

it('keeps the measured run after a planned medium bank resolves to a compact module', () => {
  const rows = run({ face: 'v', signature: 'chair', items: ['chair'], series: true, count: 20 }, false, [2, 20, 0]);
  expect(rows('chair').length).toBeGreaterThanOrEqual(16);
  expect(rows('chair').length).toBeLessThanOrEqual(20);
  expect(run({ face: 'v', signature: 'chair', items: ['chair'], series: true, count: 12 }, false, [0, 8, 0])('chair').length)
    .toBeGreaterThanOrEqual(10);
});

it.each([false,true])('keeps two banks facing separate stages on their own side in either order (%s)',reverse=>{
  const size:[number,number,number]=[60,13.5,28.32];
  const map=createEmptyMap('观演厅','twins',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({
    idea:'面向不同演示台分区',zones:[
      ['audience','两组观众',[0,3,34,17],0,[12,18,0],20],
      ['front','两个演示台',[0,-10,34,8],0,[2,2,0],15]
    ],watch:[-5,0,-10],routes:[['rush','fast','audience','front'],['back','hide','audience','front']]
  });
  const groups=['left','right'].map((face,i)=>{
    const id=i?'show':'pew';
    return '{zone:"audience",pattern:"aisle",series:true,items:["'+id+'"],signature:"'+id+'",face:'+face+',count:8}';
  });
  const code='function plan(api){ const left=api.place({assetId:"sign",groupId:"front",position:[-8,-10]});'+
    'const right=api.place({assetId:"bar",groupId:"front",position:[8,-10]});api.compose(['+
    (reverse?groups.reverse():groups).join(',')+']);}';
  const result=executeMapCodePlan(code,map,stock,{scope:'scene',promptMode:'main',legacyApis:false,
    requestMode:'generate',manduckIntent:'演示厅',levelDesign,spatialPolicy:'diagnose'});
  const objects=applyMapOperations({...map,assets:stock},result.operations).objects;
  for(const [i,id] of ['pew','show'].entries()){
    const bank=objects.filter(o=>o.assetId===id);
    expect(bank.length).toBeGreaterThanOrEqual(6);
    expect(bank.every(o=>(i?1:-1)*o.transform.position[0]>(i?1.6:2)+.65)).toBe(true);
    expect(new Set(bank.map(o=>o.transform.position[2])).size).toBeGreaterThan(1);
  }
});

it('accepts the final station when the whole row rounds to the requested integer coverage',async()=>{
  const { stationBudget }=await import('../src/server/manduckActivity');
  const map=createEmptyMap('分区','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const zone: ManduckZone={id:'fans',name:'座厅',x:0,z:0,width:32,depth:16,y:0,target:[0,18,0],cover:.18};
  const seats=[{assetId:'unit',series:true,dimensions:[3.4,1.48,1.52] as [number,number,number]}];
  expect(stationBudget(map,zone,seats,[],22,0,0)).toBe(18);
  expect(stationBudget(map,{...zone,cover:0},seats,[],22,0,0)).toBe(0);
});

// The same bench can be the main unit of a waiting area, not just the
// sidekick of a table. These are the measured dimensions of a shipped bench.
it('seats visitors at explicitly repeated islands without promoting loose chairs', () => {
  const benches = run({ pattern: 'island', series: true, signature: 'bench', items: ['bench'], count: 6 });
  expect(benches('bench').length).toBeGreaterThanOrEqual(4);
  const loose = ensemble(`
    api.place({assetId:"bar",position:[3,0,0],role:"functional"});
    api.compose([{zone:"z",pattern:"island",items:["chair"],count:6}]);
  `);
  expect(loose('chair')).toHaveLength(0);
});

function ensemble(plan: string) {
  const size: [number,number,number] = [60,13.5,28.32];
  const map = createEmptyMap('展厅','test',size,'voxel','indoor',size);
  const result = executeMapCodePlan('function plan(api){'+plan+'}', map, stock, {
    scope:'scene', promptMode:'main', legacyApis:false, requestMode:'generate', manduckIntent:'展演',
    levelDesign: JSON.stringify({
      idea:'分组展示',
      zones:[['z','合奏区',[0,0,32,12],0,[18,12,1],21],['v','休息区',[0,10,32,6],0,[6,4,0],15]],
      watch:[-12,0,10],
      routes:[['rush','fast','z','v'],['back','hide','z','v']]
    }), spatialPolicy:'diagnose'
  });
  const placed=applyMapOperations({...map,assets:stock},result.operations).objects;
  return (id:string)=>placed.filter(x=>x.assetId===id);
}

it('uses an explicitly named service counter for an island without promoting every counter to a landmark', () => {
  const placed=ensemble(`
    const ticket=api.place({assetId:"bar",position:[3,0,0],role:"functional"});
    api.compose([{zone:"z",around:ticket,pattern:"island",series:true,signature:"bench",items:["bench"],count:6}]);
  `);
  expect(placed('bench').length).toBeGreaterThanOrEqual(2);
  for(const obj of placed('bench')){
    const [x,,z]=obj.transform.position, yaw=obj.transform.rotation[1];
    expect(((3-x)*Math.sin(yaw)-z*Math.cos(yaw))/Math.hypot(3-x,z)).toBeGreaterThan(.68);
  }
});

it('keeps distinct sections facing a shared target when all their modules cannot fit', () => {
  const placed=ensemble(`
    const goal=api.place({assetId:"lead",position:[0,0,-4],role:"functional"});
    api.compose([
      {zone:"z",pattern:"aisle",series:true,signature:"pew",items:["pew"],count:13,face:goal},
      {zone:"z",pattern:"aisle",series:true,signature:"show",items:["show"],count:6,face:goal},
      {zone:"z",pattern:"island",around:goal,items:["bar"],count:2,face:goal}
    ]);
  `);
  expect(placed('pew').length).toBeGreaterThanOrEqual(4);
  expect(placed('show').length).toBeGreaterThanOrEqual(2);
  expect(placed('bar').length).toBeGreaterThanOrEqual(1);
  const area=placed('pew').length*6.4+placed('show').length*5.76+placed('bar').length*5.4+20;
  expect(area).toBeLessThanOrEqual(32*12*.215);
});

// A named outdoor bench can carry an island. Optional service props differ
// from a matching chair on each side of the same table.
it('keeps repeated low outdoor seating when a named island has no table', () => {
  const rows=run({pattern:'island',series:true,signature:'bench',items:['bench'],count:5},true);
  expect(rows('bench').length).toBeGreaterThanOrEqual(3);
});

it('avoids framing every workstation with a duplicate non-carrier while preserving paired chairs', () => {
  const series = (side:string) => run({pattern:'island', series:true, signature:'bar',
    sets:[{host:'bar',companions:[side]}],count:6},true);
  const equipment = series('tool');
  expect(equipment('bar').length).toBeGreaterThanOrEqual(4);
  expect(equipment('tool').length).toBeGreaterThan(0);
  expect(equipment('tool').length).toBeLessThanOrEqual(equipment('bar').length);
  const dining = series('chair');
  expect(dining('chair').length).toBeGreaterThan(dining('bar').length);
});

it('uses the same freestanding fixtures after a change of theme without promoting companions',()=>{
  const layout=(district:string)=>{
    const result=run({pattern:'yard',items:['trunk','bench'],count:5},true,[16,4,0],{},district);
    return ['trunk','bench'].flatMap(id=>result(id).map(o=>[id,...o.transform.position]));
  };
  const sites=layout('户外课程');
  expect(sites.length).toBeGreaterThanOrEqual(3);
  expect(layout('临时等候区')).toEqual(sites);
  expect(()=>run({pattern:'yard',items:['chair','tool'],count:5},true)).toThrow('empty_map_code_plan');
});

it('uses the chosen small outdoor carrier for its actual floor area even when no medium alternative was offered', () => {
  const rows = run({ pattern: 'yard', series: true, signature: 'trunk', items: ['trunk'], count: 4 }, true);
  expect(rows('trunk')).toHaveLength(4);
  expect(rows('trunk').every(x => x.transform.scale.every(v => v === 1))).toBe(true);
  expect(() => run({ pattern: 'yard', series: true, signature: 'tool', items: ['tool'], count: 6 }, true))
    .toThrow('empty_map_code_plan');
});

it('can use a repeated cabinet as an explicitly paired back in a different zone, never as a generic extra', () => {
  const size: [number, number, number] = [60, 13.5, 28.32];
  const m = createEmptyMap('场馆', 'spec', size, 'voxel', 'indoor', size);
  const levelDesign = JSON.stringify({
    idea: '两个服务区', zones: [
      ['a', '西侧考场', [-14, 0, 24, 22], 0, [22, 14, 0], 22],
      ['b', '另一侧寄存', [14, 0, 24, 22], 0, [22, 14, 0], 22]
    ], clear: [], watch: [0, 0, 1], routes: [['a1', 'fast', 'a', 'b'], ['a2', 'hide', 'b', 'a']]
  });
  const use = (back: string, series: boolean, explicit: boolean) => {
    const batch = [
      { zone:'a', pattern:'stall', series:true, signature:'bar', count:3,
        ...(explicit ? {sets:[{host:'bar',backs:[back]}]} : {items:['bar'],backs:[back]}) },
      { zone:'b', pattern:'aisle', items:[back], count:2, series, signature:back }
    ];
    const { operations } = executeMapCodePlan('function plan(api){api.compose(' + JSON.stringify(batch) + ')}', m, stock,
      {scope:'scene', promptMode:'main', legacyApis:false, requestMode:'generate', manduckIntent:'考场', levelDesign,
       spatialPolicy:'diagnose'});
    return applyMapOperations({ ...m, assets: stock }, operations).objects.filter(o => o.designGroupId === 'a' && o.assetId === back).length;
  };
  expect(use('sign',true,true)).toBeGreaterThan(0);
  expect(use('sign',false,true)).toBe(0);
  expect(use('sign',true,false)).toBe(0);
  expect(use('rare',true,true)).toBe(0);
  expect(use('car',true,true)).toBe(0);
});

it('does not charge a row of small workstations as entire rooms when budgeting its repeated wall storage', () => {
  const size: [number, number, number] = [60, 13.5, 28.32];
  const map = createEmptyMap('服务厅', 'spec', size, 'voxel', 'indoor', size);
  const levelDesign = JSON.stringify({
    idea: '成排工位和取物柜', zones: [
      ['front', '服务区', [0, 10.16, 24, 8], 0, [24, 2, 0], 14],
      ['rear', '舞台', [0, -7, 18, 12], 0, [5, 2, 1], 18]
    ], clear: [], watch: [0, 0, -4], routes: [['a', 'fast', 'front', 'rear'], ['b', 'hide', 'rear', 'front']]
  });
  const assets = [...stock, unit('pad', '票台', .86, .99, 1.19, ['role-host']),
    unit('rack', '开口取物柜', 2.76, 1.19, .88, ['role-host','carry-top'])];
  const batch = [
    {zone:'front', pattern:'aisle', face:'rear', series:true, signature:'pad', items:['pad'], count:8},
    {zone:'front', pattern:'wall', series:true, signature:'rack', sets:[{host:'rack'}], count:2}
  ];
  const {operations} = executeMapCodePlan('function plan(api){api.compose(' + JSON.stringify(batch) + ')}', map, assets,
    {scope:'scene', promptMode:'main', legacyApis:false, requestMode:'generate', manduckIntent:'服务厅', levelDesign,
     spatialPolicy:'diagnose'});
  const os = applyMapOperations({...map, assets},operations).objects;
  expect(os.filter(o=>o.assetId==='pad')).toHaveLength(8);
  const shelves = os.filter(o=>o.assetId==='rack');
  expect(shelves).toHaveLength(2);
  expect(shelves.every(o=>o.transform.position[2] > 12.5)).toBe(true);
});

it.each(['pew','bar'])('aims curved %s banks at the same real target with a clear centre and matched partners',id=>{
  const group={pattern:'aisle',arc:true,series:true,face:'v',signature:id,count:14,
    ...(id==='bar' ? {sets:[{host:id,companions:['chair']}]} : {items:[id]})};
  const rows=run(group);
  const hosts=rows(id);
  expect(hosts.length).toBeGreaterThanOrEqual(8);
  expect(hosts.length).toBeLessThanOrEqual(14);
  expect(new Set(hosts.map(t=>t.transform.rotation[1].toFixed(2))).size).toBeGreaterThan(3);
  const radii=new Set<number>();
  for (const a of hosts) {
    const [x,,z]=a.transform.position;
    const yaw=a.transform.rotation[1];
    const dx=18-x, dz=-z, dist=Math.hypot(dx,dz);
    expect(Math.sin(yaw)).toBeCloseTo(dx/dist,3);
    expect(Math.cos(yaw)).toBeCloseTo(dz/dist,3);
    radii.add(Math.round(dist*100));
    const side=(id==='pew'?2:1.5)*Math.abs(Math.sin(yaw))+(id==='pew'?.8:.9)*Math.abs(Math.cos(yaw));
    expect(Math.abs(z)-side).toBeGreaterThan(.6);
    if(id==='bar') {
      const chairs=rows('chair').filter(c=>{
        const [xx,,zz]=c.transform.position;
        return Math.abs(xx-x+1.43*Math.sin(yaw))<.002 && Math.abs(zz-z+1.43*Math.cos(yaw))<.002;
      });
      expect(chairs).toHaveLength(1);
      expect(chairs[0].transform.rotation[1]).toBeCloseTo(yaw);
    }
  }
  expect(radii.size).toBeGreaterThanOrEqual(2);
  if(id==='bar') expect(rows('chair')).toHaveLength(hosts.length);
  expect(run(group)(id).map(t=>t.transform)).toEqual(hosts.map(t=>t.transform));
});

it('keeps curved wings when an access lane cuts through the inner pair',()=>{
  const zone:ManduckZone={id:'q',name:'合练',x:0,z:4,y:0,width:36,depth:20,target:[24,16,0],cover:.2};
  const legal=(p:{x:number;z:number;dx:number;dz:number})=>Math.abs(p.x)-p.dx>=4.8 &&
    Math.abs(p.x)+p.dx<=18 && Math.abs(p.z-4)+p.dz<=10;
  const bank=fanBlock(zone,[2.4,1.6,1.72],12,[0,-.6],legal,()=>true)!;
  expect(bank?.seats.length).toBeGreaterThanOrEqual(6);
  expect([...bank.seats,...bank.work].every(legal)).toBe(true);
  expect(new Set(bank.seats.map(b=>b.z.toFixed(1))).size).toBeGreaterThanOrEqual(2);
  expect(bank.seats.every(b=>b.yaw===Math.atan2(-b.x,-.6-b.z))).toBe(true);
});

it('only admits a complete supported arc with its work strips, regardless of stage orientation',()=>{
  const zone:ManduckZone={id:'q',name:'半环',x:2,z:1,y:0,width:28,depth:18,target:[4,15,0],cover:.24};
  const target:[number,number]=[3,15];
  const clear=(a:FloorBox)=>Math.abs(a.x-zone.x)+a.dx<=zone.width/2 &&
    Math.abs(a.z-zone.z)+a.dz<=zone.depth/2 && Math.abs(a.z)>=a.dz+.6;
  const overlap=(a:FloorBox,b:FloorBox)=>Math.abs(a.x-b.x)<a.dx+b.dx &&
    Math.abs(a.z-b.z)<a.dz+b.dz;
  const make=(ok:boolean)=>fanBlock(zone,[2.65,1.55,1.17],16,target,clear,()=>ok);
  expect(make(false)).toBeUndefined();
  const result=make(true)!;
  expect(result.rows).toBeGreaterThanOrEqual(2);
  expect(result.seats.length).toBeGreaterThanOrEqual(8);
  expect(result.seats.length).toBe(result.work.length);
  for (const a of result.seats) {
    expect(clear(a)).toBe(true);
    expect(result.work.some(b=>overlap(a,b))).toBe(false);
    expect(result.seats.some(b=>a!==b && overlap(a,b))).toBe(false);
    expect(Math.sin(a.yaw)).toBeCloseTo((target[0]-a.x)/Math.hypot(target[0]-a.x,target[1]-a.z));
  }
  expect(fanBlock(zone,[2,1,1],16,[zone.x,zone.z],clear,()=>true)).toBeUndefined();
  expect(fanBlock(zone,[29,1,1],16,target,clear,()=>true)).toBeUndefined();
  expect(fanBlock(zone,[2,1,1],3,target,clear,()=>true)).toBeUndefined();
});

it.each([10,16])('fits a requested %i mixed seats in a curved bank across a protected crossing', (count) => {
  const size: [number, number, number] = [60,13.5,28.32];
  const map = createEmptyMap('合奏厅','spec',size,'voxel','indoor',size);
  const levelDesign=JSON.stringify({
    idea:'多声部面对主台',zones:[
      ['band','排练区',[0,.16,36,14],0,[54,4,0],18],
      ['stage','主台',[0,12.53,30,3],0,[0,1,0],20]
    ], clear:[], watch:[0,0,12.53],routes:[['rush','fast','band','stage'],['cut','hide','stage','band']]
  });
  const modules = [
    unit('first','甲乐席',2.28,1.71,1.631,['role-seat']),
    unit('second','乙乐席',2.5,1.8,1.595,['role-seat']),
    unit('third','丙乐席',3.08,2.48,2.049,['role-seat']),
    unit('fourth','丁乐席',2.689,2.32,1.744,['role-seat'])
  ];
  const {operations}=executeMapCodePlan(`function plan(api){
    api.route({id:"rush",points:[[-24,0],[0,.16],[24,0]],width:2.05,surface:"none"});
    api.route({id:"cut",points:[[0,8.5],[0,.16],[24,0]],width:1.8,surface:"none"});
    api.compose([{zone:"band",pattern:"aisle",face:"stage",arc:true,items:["first","second","third","fourth"],count:${count}}]);
  }`, map,modules,{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',
    manduckIntent:'排练',levelDesign,spatialPolicy:'diagnose'});
  const seats = applyMapOperations({...map,assets:modules},operations).objects;
  expect(new Set(seats.map(o=>o.assetId))).toEqual(new Set(modules.map(m=>m.id)));
  expect(seats.length).toBeGreaterThanOrEqual(count===16 ? 12 : 8);
  expect(seats.length).toBeLessThanOrEqual(count);
  if(count===16) expect(Math.max(...seats.map(s=>s.transform.position[0]))).toBeGreaterThan(11);
  for(const seat of seats){
    const [x,,z]=seat.transform.position, yaw=seat.transform.rotation[1];
    expect(Math.sin(yaw)).toBeCloseTo(-x/Math.hypot(x,12.53-z),3);
    expect(Math.cos(yaw)).toBeCloseTo((12.53-z)/Math.hypot(x,12.53-z),3);
    const dx=Math.abs(Math.sin(yaw))*1.025+Math.abs(Math.cos(yaw))*1.54;
    const dz=Math.abs(Math.cos(yaw))*1.025+Math.abs(Math.sin(yaw))*1.54;
    expect(Math.abs(z-.16)-dz).toBeGreaterThan(.84);
    if(z>0) expect(Math.abs(x)-dx).toBeGreaterThan(.88);
  }
});

it('opens a broad bank around crossing aisles without narrowing a route or losing the focal point',()=>{
  const zone:ManduckZone={id:'bank',name:'听众区',x:0,z:.84,y:0,width:32,depth:14,target:[32,20,0],cover:.25};
  const focus:[number,number]=[0,-7.65];
  const legal=({x,z,dx,dz}:FloorBox,_h:number,work:boolean)=>
    Math.abs(x)+dx<=16 && Math.abs(z-.84)+dz<=7 &&
    (work || (Math.abs(x)>=dx+.9 && !crossesFloorBox(x,z,dx+1.05,dz+1.05,[-23,0],[0,.8])
      && !crossesFloorBox(x,z,dx+1.05,dz+1.05,[0,.8],[23,0])));
  const bank=fanBlock(zone,[3.2,1.03,1.4],20,focus,legal,()=>true)!;
  expect(bank.seats.length).toBeGreaterThanOrEqual(10);
  expect(bank.seats.length).toBeLessThanOrEqual(20);
  expect(bank.work.length).toBe(bank.seats.length);
  expect(bank.seats.some(s=>Math.abs(s.x)>6)).toBe(true);
  for(const s of bank.seats){
    expect(legal(s,1.03,false)).toBe(true);
    expect(s.yaw).toBeCloseTo(Math.atan2(focus[0]-s.x,focus[1]-s.z));
    for(const t of [...bank.seats,...bank.work]) if(s!==t)
      expect(Math.abs(s.x-t.x)>=s.dx+t.dx || Math.abs(s.z-t.z)>=s.dz+t.dz).toBe(true);
  }
});

it('keeps usable seats on the open wing when a side aisle cuts the other wing short',()=>{
  const zone:ManduckZone={id:'bank',name:'侧厅',x:0,z:7,y:0,width:34,depth:14,target:[24,24,0],cover:.3};
  const legal=({x,z,dx,dz}:FloorBox)=>x-dx>=-17 && x+dx<=6 && z-dz>=0 && z+dz<=14-1.65;
  const bank=fanBlock(zone,[2.5,1.2,1.6],24,[0,0],legal,()=>true)!;
  expect(bank.seats.length).toBeGreaterThanOrEqual(10);
  expect(bank.seats.some(s=>s.x < -10)).toBe(true);
  expect([...bank.seats,...bank.work].every(legal)).toBe(true);
  for (const s of bank.seats) {
    expect(s.yaw).toBeCloseTo(Math.atan2(-s.x,-s.z));
    for (const t of [...bank.seats,...bank.work]) if (s!==t)
      expect(Math.abs(s.x-t.x)>=s.dx+t.dx || Math.abs(s.z-t.z)>=s.dz+t.dz).toBe(true);
  }
});

// A real side bank had a corridor both across the hall and along its centre.
// A fixed bisector only gave the opposite bank an arc.
it('turns a whole fan around its focus when the crossing aisles cut one wing',()=>{
  const zone:ManduckZone={id:'wing',name:'侧厅',x:20,z:-.16,y:0,width:20,depth:16,target:[23,5,0],cover:.17};
  const target:[number,number]=[0,-11.49];
  const lines:[number,number][][]=[
    [[-20,-.16],[20,-.16]],[[20,11],[20,-.16]],[[21,-11.16],[20,-.16]]
  ];
  const legal=({x,z,dx,dz}:FloorBox,_height:number,work:boolean)=>
    Math.abs(x-zone.x)+dx<=9.9 && Math.abs(z-zone.z)+dz<=7.97 &&
    (work || lines.every(([a,b])=>!crossesFloorBox(x,z,dx+.8,dz+.8,a,b)));
  const bank=fanBlock(zone,[3.2,1.13,1.4],12,target,legal,()=>true);
  expect(bank?.seats.length).toBeGreaterThanOrEqual(6);
  expect(bank!.rows).toBeGreaterThanOrEqual(2);
  for (const seat of bank!.seats) {
    expect(legal(seat,1.13,false)).toBe(true);
    expect(seat.yaw).toBeCloseTo(Math.atan2(target[0]-seat.x,target[1]-seat.z));
  }
});
