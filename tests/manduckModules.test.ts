import { expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { roomContainsPoint } from '../src/shared/roomOutline';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import type { ManduckZone } from '../src/shared/manduckPlan';

const zone: ManduckZone = {
  id: 'study', name: '船舱', x: 2, z: -1, y: 1, width: 24, depth: 20, target: [8, 4, 0], cover: .2
};
const host: Furnishing = {assetId: 'table', dimensions: [3, .9, 1.6], role:'host'};
const chair: Furnishing = {assetId: 'seat', dimensions: [.8, 1, .7], role:'seat', companion:true};
const cabinet: Furnishing = {assetId: 'case', dimensions: [2.4, 2.2, 1], role:'screen'};
function room() {
  const map = createEmptyMap('客厅', 'custom', [30, 10, 24], 'voxel', 'indoor', [24, 5, 20]);
  map.seed = 811;
  map.room!.position = [2, 1, -1];
  map.room!.cuts = [{corner:'nw',kind:'notch',x:5,z:5}];
  map.room!.openings = [{id:'front',kind:'door',width:3,height:2.6,offset:1,bottom:0,wall:'south'}];
  map.guides = normalizeMapGuides([{id:'lane',width:2,points:[[-9, -1],[13, -1]]}],map.box.size);
  return map;
}

it('places whole islands with inward facing chairs and keeps the entrance, guide and stair landing free', () => {
  const map = room();
  const stair = {x: 9, z:-6, dx:3, dz:2};
  const occupied: FloorBox[] = [stair];
  const aisles: FloorBox[] = [];
  const sites = furnishZone(map, zone, [host, chair], occupied, 'island', 4, 0, [3,8], 0, b => aisles.push(b));
  const tables = sites.filter(p => !p.companion);
  const seats = sites.filter(p => p.companion);
  expect(tables).toHaveLength(4);
  expect(aisles).toHaveLength(4);
  expect(seats.length).toBeGreaterThanOrEqual(6);
  for (const seat of seats) {
    expect(tables.some(({position:[x,z]}) => {
      const dx = x - seat.position[0], dz = z - seat.position[1];
      return Math.hypot(dx,dz) <= 2.5 && Math.abs(Math.atan2(dx,dz)-seat.rotationY) % (Math.PI*2) < .01;
    })).toBe(true);
  }
  for (const b of occupied.slice(1)) {
    expect(Math.abs(b.z+1)-b.dz).toBeGreaterThanOrEqual(1);
    for (const sx of [-1,1]) for (const sz of [-1,1])
      expect(roomContainsPoint(map.room!,b.x+sx*b.dx,b.z+sz*b.dz)).toBe(true);
    for (const o of [...occupied, ...aisles]) if (o!==b)
      expect(Math.max(Math.abs(b.x-o.x)-b.dx-o.dx,Math.abs(b.z-o.z)-b.dz-o.dz)).toBeGreaterThanOrEqual(-.0001);
  }
  expect(furnishZone(map, zone, [host,chair], [stair], 'island', 4, 0, [3,8])).toEqual(sites);
});

it('faces a wall row into the room, clears door approaches and reports the true sub-medium size', () => {
  const map = room();
  const logs:string[]=[];
  const row = furnishZone(map, zone, [cabinet], [], 'wall', 4,0,[0,0],0,undefined, m=>logs.push(m));
  expect(row).toHaveLength(4);
  expect(logs.join()).toMatch(/中型/);
  for(const item of row) {
    const [x,z]=item.position;
    expect((2-x)*Math.sin(item.rotationY)+(-1-z)*Math.cos(item.rotationY)).toBeGreaterThan(8);
    expect(z<7 || Math.abs(x-3)>2.7).toBe(true);
  }
  const inner = {...zone,width:5,depth:5};
  expect(furnishZone(map,inner,[cabinet],[],'wall',1,0)).toEqual([]);
});

it('preserves fixed yaw, rejects anchors, and reports unavailable pairs without silently moving a group out of zone', () => {
  const map = room();
  map.guides = [];
  const compact = {...zone, width:3.4,depth:3.1};
  const logs:string[]=[];
  const sites = furnishZone(map,compact,[{...host,fixed:true},chair],[],'island',3,0,[8,8],0,undefined,m=>logs.push(m));
  expect(sites.length).toBeLessThan(3);
  expect(sites.every(s=>s.companion || s.rotationY===0)).toBe(true);
  expect(logs.length).toBeGreaterThan(0);
  expect(furnishZone(map,zone,[{...host,role:'anchor'},chair],[],'yard',3,0)).toEqual([]);
  expect(furnishZone(map,zone,[{...host,dimensions:[3,5,2]}],[],'yard',3,0)).toEqual([]);
  expect(furnishZone(map,zone,[{...host,fixed:true}],[],'yard',3,0).map(p=>p.rotationY)).toEqual([0,0,0]);
});

it('works in open air and keeps a blocked secondary from displacing the table', () => {
  const map = createEmptyMap('露台', 'outside', [40, 12, 40]);
  const logs:string[]=[];
  const result = furnishZone(map, {...zone,y:0}, [host,{...chair,dimensions:[2,6,8]}],[], 'island',4,0,undefined,0,undefined,m=>logs.push(m));
  expect(result.map(p=>p.assetId)).toEqual(Array(4).fill('table'));
  expect(logs.join()).toMatch(/配件/);
});

it('binds real indoor program calls with an authored role, route, protected void and dynamic door', () => {
  const map = room();
  map.room!.openings = [];
  map.guides = [];
  const design = {
    idea:'围桌与两条走廊',
    zones:[
      ['study','客厅',[2,-1,24,20],1,[8,4,0],20],
      ['door','入口',[3,7,4,3],1,[0,0,0],0],
      ['void','舞池',[6,-5,5,5],1,[0,0,0],0]
    ],
    routes:[['fast','fast','study','door'],['hide','hide','study','door']],
    watch:[2,1,7],clear:['void']
  };
  const assets = [host,chair,{...host,assetId:'landmark',role:'anchor'}].map(
    ({assetId:id,role,dimensions:[width,height,depth]}):MapAsset=>({
      id,name:id,prompt:id,mode:'voxel',createdAt:1,updatedAt:1,tags:['role-'+role],
      modelJson:{nodes:[{id:'node',mesh:{type:'box',params:{width,height,depth}}}]},
      colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
    })
  );
  const result = executeMapCodePlan(`function plan(api){
    api.opening({id:'entry',wall:'south',kind:'door',offset:1,width:3,height:2.6});
    api.connect({id:'fast'});
    api.route({id:'hide',points:[[2,-1],[-2,3],[3,7]],width:1.6,surface:'none'});
    api.furnish({zone:'study',pattern:'island',items:['landmark','table'],companions:['seat']});
  }`,map,assets,{promptMode:'main',scope:'scene',levelDesign:JSON.stringify(design)});
  const added = result.operations.flatMap(o=>o.type==='object.add'?[o.object]:[]);
  expect(added.some(o=>o.assetId==='landmark')).toBe(false);
  expect(added.filter(o=>o.assetId==='table').length).toBeGreaterThanOrEqual(3);
  expect(added.filter(o=>o.assetId==='seat').length).toBeGreaterThanOrEqual(4);
  for (const o of added) {
    const [x,y,z] = o.transform!.position!;
    expect(y).toBe(1);
    expect(Math.abs(x-6)>2.5 || Math.abs(z+5)>2.5).toBe(true);
    expect(Math.abs(x-3)>1.95 || z<7).toBe(true);
  }
});

it('reports unsuitable sub-medium props for open yards rather than using tiny props to pad the budget', () => {
  const logs:string[]=[];
  const result=furnishZone(room(),zone,[cabinet,chair],[],'yard',4,0,undefined,0,undefined,m=>logs.push(m));
  expect(result).toEqual([]);
  expect(logs.join()).toContain('2.40');
});

it('reserves a contiguous wall run before using scarce frontage for secondary pieces', () => {
  const map = createEmptyMap('洗衣房', 'wash', [25, 5, 18], 'voxel', 'indoor');
  map.seed = 460;
  const bank = {...zone, width:15,depth:5,x:0,z:6.5,y:0,target:[4,4,0] as [number,number,number]};
  const washer:Furnishing = {assetId:'wash',dimensions:[2.86,1.38,1.76]};
  const basket:Furnishing = {assetId:'basket',dimensions:[.82,.76,.61],companion:true};
  const strip = {x:5.6,z:7,dx:2.4,dz:2};
  const sites = furnishZone(map,bank,[washer,basket],[strip],'wall',4,0);
  const row=sites.filter(p=>!p.companion);
  expect(row).toHaveLength(3);
  expect(row.every(p=>p.rotationY===Math.PI)).toBe(true);
  expect(Math.abs(row[1].position[0]-row[0].position[0])).toBeCloseTo(3.08, 2);
});

it.each(['aisle','stall'] as const)('uses actual shallow furniture at its natural dimensions in a %s', pattern => {
  const map = room();
  const wing = {...zone, target: [20, 2, 0] as [number, number, number]};
  const logs: string[] = [];
  const blocked: FloorBox[] = [];
  const item = pattern === 'aisle' ? cabinet : {...host,dimensions:[2.6,.9,1] as [number,number,number]};
  const sites = furnishZone(map,wing,[item],blocked,pattern,9,0,undefined,0,undefined,m=>logs.push(m));
  expect(sites).toHaveLength(9);
  expect(logs.join()).toContain('未计入中型');
  for (const [i,b] of blocked.entries()) {
    const [w,,d] = item.dimensions;
    const yaw = sites[i].rotationY;
    expect(b.dx*2).toBeCloseTo(w*Math.abs(Math.cos(yaw))+d*Math.abs(Math.sin(yaw)));
    expect(Math.abs(b.z+1)-b.dz).toBeGreaterThanOrEqual(1);
  }
  const book:Furnishing={assetId:'book',dimensions:[.3,.12,.4]};
  expect(furnishZone(map,wing,[book],[],pattern,9,0)).toEqual([]);
});

it('limits a distinctive object before reserving its footprint or producing dependent seats',()=>{
  const occupied:FloorBox[]=[];
  const sites=furnishZone(room(),zone,[{...host,remaining:1}],occupied,'island',5,0);
  expect(sites).toHaveLength(1);
  expect(occupied).toHaveLength(1);
});

it('accepts up to two further explicitly requested indoor hosts if the complete composition fits its cover budget', () => {
  const map = room();
  const section = {...zone, target: [8, 2, 1] as [number, number, number]};
  const run = (request:number, existing:number, explicitCount:boolean) => {
    const taken: FloorBox[] = [], messages: string[] = [];
    const sites = furnishZone(map, section, [host, chair], taken, 'island', request, existing,
      [3,8], 0, undefined, m=>messages.push(m), {explicitCount});
    expect(taken).toHaveLength(sites.length);
    return {hosts:sites.filter(s=>!s.companion).length,messages};
  };
  expect(run(9,0,false).hosts).toBe(2);
  expect(run(9,0,true).hosts).toBe(4);
  expect(run(3,0,true).hosts).toBe(3);
  expect(run(1,0,true).hosts).toBe(1);
  expect(run(3,2,true).hosts).toBe(2);
  expect(run(3,3,true).hosts).toBe(1);
  expect(run(3,4,true).hosts).toBe(0);
  expect(run(3,2,true).messages.join()).toContain('覆盖');
  map.sceneMode='outdoor';
  expect(run(9,0,true).hosts).toBe(2);
});

it('counts rotated fronts and companions as a group, discards rejected reservations and excludes high ceilings', () => {
  const map = createEmptyMap('工作室', 'inside', [30, 9, 24], 'voxel', 'indoor');
  const section = {...zone,x:0,y:0,z:0,width:20,depth:16,cover:.1,target:[4,2,0] as [number,number,number]};
  const run = (ceiling?:number, items = [host,chair]) => {
    // 32 m² target minus 17 m² of ground furniture leaves 15 m². Three
    // bare 4.8 m² tables fit that budget, but three furnished islands do not.
    const taken: FloorBox[] = [{x:-5.75,z:0,dx:4.25,dz:1,ceiling}];
    const work: FloorBox[] = [];
    const sites = furnishZone(map,section,items,taken,'island',6,0,[13,10],0,
      b=>work.push(b),undefined,{explicitCount:true});
    const hosts = sites.filter(s=>!s.companion).length;
    expect(work).toHaveLength(hosts);
    expect(taken).toHaveLength(1+sites.length);
    return hosts;
  };
  expect(run()).toBe(2);
  expect(run(0)).toBe(2);
  expect(run(5)).toBe(4);
  expect(run(0, [host])).toBe(3);
});

it('keeps explicit open zones and compact furniture on their original limits', () => {
  const map=room();
  for (const [section,item] of [[{...zone,cover:.04},host],[zone,cabinet]] as const) {
    const sites=furnishZone(map,section,[item],[],'island',10,0,undefined,0,undefined,undefined,{explicitCount:true});
    expect(sites.length).toBeLessThanOrEqual(4);
  }
});

it.each([false, true])('recovers an empty indoor stall on one side with a continuous two-metre apron, rotated=%s', rotated => {
  const map = createEmptyMap('街机', 'arcade', [37,7,37], 'voxel','indoor');
  const line = {...zone,x: rotated?16:0,z:rotated?0:16,width:rotated?5:37,depth:rotated?37:5,y:0};
  const asset: Furnishing = { assetId:'cabinet', dimensions:[2.86,2.32,1.52] };
  map.room!.openings = [{id:'entry',wall:rotated?'east':'south',kind:'door',offset:0,width:3.6,height:3.2,bottom:0}];
  map.guides = normalizeMapGuides([{id:'rush',width:2.2,points:rotated?[[18,0],[0,0]]:[[0,18],[0,0]]}], map.box.size);
  const taken: FloorBox[] = [], work: FloorBox[] = [], notes: string[] = [];
  const sites = furnishZone(map,line,[asset,chair],taken,'stall',5,0,rotated?[16,0]:[0,16],0,
    b=>work.push(b),s=>notes.push(s));
  expect(sites.length).toBeGreaterThanOrEqual(3);
  expect(sites.every(s=>s.assetId==='cabinet')).toBe(true);
  expect(notes.join()).toContain('单侧');
  expect(work).toHaveLength(1);
  const [aisle] = work;
  expect(rotated?aisle.dx:aisle.dz).toBeGreaterThanOrEqual(1);
  expect(new Set(sites.map(s=>s.rotationY)).size).toBe(1);
  for (const [i,b] of taken.entries()) {
    expect(Math.abs(rotated?b.z:b.x) - (rotated?b.dz:b.dx)).toBeGreaterThanOrEqual(2.25);
    expect(rotated?Math.abs(aisle.z-b.z)+b.dz:Math.abs(aisle.x-b.x)+b.dx).toBeLessThanOrEqual((rotated?aisle.dz:aisle.dx)+1e-6);
    expect(rotated?Math.abs(aisle.x-b.x):Math.abs(aisle.z-b.z)).toBeGreaterThanOrEqual(1.76-1e-6);
    const angle = sites[i].rotationY;
    expect((aisle.x-b.x)*Math.sin(angle)+(aisle.z-b.z)*Math.cos(angle)).toBeGreaterThan(1.7);
  }
});

it('does not displace a real route, use a low apron, relax outdoor or replace a working two-sided stall', () => {
  const map = createEmptyMap('厅', 'hall', [26,7,24], 'voxel','indoor');
  const line = {...zone,x:0,z:0,width:24,depth:5,y:0};
  const asset: Furnishing = {assetId:'cabinet',dimensions:[2.86,2.3,1.52]};
  const low = {x:0,z:0,dx:12,dz:.4,ceiling:1.6};
  expect(furnishZone(map,line,[asset],[low],'stall',6,0,[10,8])).toEqual([]);
  map.guides = normalizeMapGuides([{id:'through',width:2.4,points:[[-12,0],[12,0]]}],map.box.size);
  expect(furnishZone(map,line,[asset],[],'stall',6,0,[10,8])).toEqual([]);
  map.guides = [];
  const notes: string[] = [];
  const placed = furnishZone(map,{...line,depth:13},[asset],[],'stall',4,0,[10,8],0,undefined,s=>notes.push(s));
  expect(placed).toHaveLength(4);
  expect(notes.join()).not.toContain('单侧');
  map.sceneMode = 'outdoor';
  expect(furnishZone(map,line,[asset],[],'stall',6,0,[10,8])).toEqual([]);
});
