import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import type { ManduckZone } from '../src/shared/manduckPlan';

const zone: ManduckZone = {
  id: 'a', name: '活动区', x: 0, z: 0, y: 0, width: 40, depth: 26, target: [0, 12, 0], cover: .14
};
const items: Furnishing[] = [
  { assetId: 'booth', dimensions: [3, 2, 2] },
  { assetId: 'screen', dimensions: [4, 1.8, 1.2] },
  { assetId: 'cart', dimensions: [2.4, 1.4, 2] }
];

it('uses explicitly offered compact stations when a booth is capped, never a loose stool or a crate', () => {
  const size: [number,number,number] = [60,13.5,28.32];
  const map = createEmptyMap('店堂','hall',size,'voxel','indoor',size);
  const main: Furnishing = { assetId:'booth', role:'host', dimensions:[3.6,2,2.4], signature:true, remaining:2 };
  const alternatives: Furnishing[] = [
    { assetId:'bench', role:'seat', dimensions:[2.8,1,1.4] },
    { assetId:'tea', role:'host', dimensions:[1.4,.85,.88] },
    { assetId:'stool', role:'seat', dimensions:[.72,.7,.66] },
    { assetId:'box', role:'prop', dimensions:[1.4,.85,.88] }
  ];
  function locate(small:number, offered=alternatives) {
    const district: ManduckZone = { ...zone, target:[small,8,0] };
    const space={zones:new Map([[zone.id,district]]),routeStarts:new Map(),links:[],notes:[],brief:''};
    return furnishZone(map,district,[main,...offered],[],'stall',8,0,undefined,0,undefined,undefined,
      {explicitCount:true,limitRepeats:true,space}).map(p=>p.assetId);
  }
  const ids=locate(10);
  expect(ids.filter(id=>id==='booth')).toHaveLength(2);
  expect(new Set(ids)).toEqual(new Set(['booth','tea','bench']));
  expect(locate(0)).toEqual(['booth','booth']);
  const table = {...alternatives[1], companion:true, hosts:['bench']};
  const repeated=locate(12,[alternatives[0],table]);
  expect(repeated.filter(id=>id==='bench').length).toBeLessThanOrEqual(3);
  expect(repeated.filter(id=>id==='tea').length).toBeLessThanOrEqual(3);
  expect(locate(1).filter(id=>id!=='booth')).toHaveLength(1);
});

function setting() {
  const map = createEmptyMap('巷口', 'lane', [60, 12, 40]);
  map.seed = 73;
  map.guides = normalizeMapGuides([{ id: 'lane', width: 3, points: [[-20, 0], [20, 0]] }], map.box.size);
  return map;
}

function gap(a: FloorBox, b: FloorBox) {
  return Math.hypot(Math.max(0, Math.abs(a.x - b.x) - a.dx - b.dx), Math.max(0, Math.abs(a.z - b.z) - a.dz - b.dz));
}

it('can use an interior pocket between four existing obstacles without reducing clearance', () => {
  const map = setting();
  map.guides = [];
  const room = { ...zone, width: 24, depth: 20 };
  const occupied: FloorBox[] = [
    { x: -4, z: 0, dx: 8.15, dz: 10 },
    { x: 10, z: 0, dx: 3.15, dz: 10 },
    { x: 0, z: -10, dx: 12, dz: 4.15 },
    { x: 0, z: 4, dx: 12, dz: 7.15 }
  ];
  const result = furnishZone(map, room, [{ assetId: 'crate', dimensions: [2, 2, 2] }], occupied, 'yard', 1, 0);
  expect(result).toHaveLength(1);
  const added = occupied.at(-1)!;
  for (const other of occupied.slice(0, 4)) expect(gap(added, other)).toBeGreaterThanOrEqual(.18);
});

it('follows a raised terrain floor if the planned lower ground is absent, never drops a high storey onto the ground', () => {
  const map = setting();
  map.terrain.heights.fill(2.5);
  const raised = furnishZone(map, { ...zone, y: .5 }, items, [], 'yard', 8, 0);
  expect(raised).toHaveLength(8);
  expect(furnishZone(map, { ...zone, y: 7 }, items, [], 'yard', 8, 0)).toEqual([]);
});

it('places staggered groups on the active side of a route instead of tracing the zone perimeter', () => {
  const map = setting();
  const placed: FloorBox[] = [];
  const hosts = furnishZone(map, zone, items, placed, 'yard', 12, 0);
  expect(hosts).toHaveLength(12);
  expect(furnishZone(map, zone, items, [], 'yard', 12, 0)).toEqual(hosts);
  const inside = placed.filter(p => Math.abs(p.x) + p.dx < 19 && Math.abs(p.z) + p.dz < 12);
  expect(inside.length).toBeGreaterThanOrEqual(8);
  expect(placed.filter(p => placed.some(q => p !== q && gap(p, q) <= 1.8)).length).toBeGreaterThanOrEqual(8);
  expect(hosts.filter(h => Math.abs(Math.sin(2 * h.rotationY)) > .1).length).toBeGreaterThanOrEqual(6);
  expect(hosts.filter(h => Math.cos(h.rotationY) * h.position[1] < 0).length).toBeGreaterThanOrEqual(8);
  for (const p of placed) {
    expect(Math.abs(p.z) - p.dz).toBeGreaterThanOrEqual(1.5);
    for (const q of placed) if (p !== q) expect(gap(p, q)).toBeGreaterThanOrEqual(.18 - 1e-6);
  }
});

it.each(['aisle', 'stall'] as const)('keeps rotated footprints out of the whole 2m %s, routes and low ceilings', pattern => {
  const map = setting();
  const placed: FloorBox[] = [{ x: -10, z: -7, dx: 10, dz: 7, ceiling: 1.1 }];
  const hosts = furnishZone(map, zone, items, placed, pattern, 12, 0);
  expect(hosts).toHaveLength(12);
  for (const [i, host] of hosts.entries()) {
    const [w, , d] = items.find(item => item.assetId === host.assetId)!.dimensions;
    const c = Math.abs(Math.cos(host.rotationY)), s = Math.abs(Math.sin(host.rotationY));
    const { x, z, dx, dz } = placed[i + 1];
    expect(dx).toBeCloseTo((c * w + s * d) / 2);
    expect(dz).toBeCloseTo((s * w + c * d) / 2);
    expect(Math.abs(z) - dz).toBeGreaterThanOrEqual(1.5);
    if (pattern === 'aisle') expect(Math.abs(x) - dx).toBeGreaterThanOrEqual(1);
    expect(x - dx > 0 || z - dz > 0).toBe(true);
  }
});

it('treats a stocked bench and its side table as a station, without promoting loose stools or ordinary companions', () => {
  const map=setting();
  const lounger:Furnishing={ assetId:'lounger', role:'seat', dimensions:[.9,.82,2.15] };
  const stool:Furnishing={ assetId:'stool', role:'seat', dimensions:[.7,.72,.6] };
  const side:Furnishing={ assetId:'cooler', role:'prop', companion:true, dimensions:[1.1,.85,.84] };
  const sit=(pick:Furnishing[], cadence=true, small=12) => furnishZone(map,{...zone,target:[small,8,0]},
    pick,[],'island',5,0,undefined,0,undefined,undefined,{explicitCount:true,cadence,limitRepeats:true});
  const stations=sit([lounger,side]);
  const main=stations.filter(t=>!t.companion);
  expect(main.length).toBeGreaterThan(0);
  expect(main.length).toBeLessThanOrEqual(5);
  expect(main.every(t=>t.assetId==='lounger')).toBe(true);
  expect(stations.filter(t=>t.companion&&t.assetId==='cooler')).toHaveLength(main.length);
  expect(sit([lounger,side],true,2)).toHaveLength(2);
  expect(sit([lounger,{...side,remaining:1}])).toHaveLength(2);
  // A rectangular partner can fit when turned. This square one is wider
  // than either side of the host, while still in the small-item category.
  expect(sit([{...lounger,dimensions:[.9,.8,1.8]},{...side,dimensions:[1.95,.8,1.95]}])).toHaveLength(0);
  expect(sit([lounger])).toHaveLength(0);
  expect(sit([lounger,side],false)).toHaveLength(0);
  expect(sit([lounger,side],true,0)).toHaveLength(0);
  expect(sit([lounger,{...side,hosts:['elsewhere']}])).toHaveLength(0);
  expect(sit([stool,side])).toHaveLength(0);
  expect(sit([items[0],lounger,side]).every(t=>t.assetId!=='lounger')).toBe(true);
});

it('keeps the working side of a closed-back counter usable in rotated rows',()=>{
  const map=setting();
  const counter:Furnishing={assetId:'meter',role:'host',dimensions:[4.6,2,2.1],displayOffset:1.15};
  const chair:Furnishing={assetId:'chair',role:'seat',companion:true,dimensions:[.76,.95,.72],hosts:[counter.assetId]};
  for (const [width,depth,offset] of [[36,18,1.15],[18,34,-.35],[36,18,.35],[18,34,0]]) {
    counter.displayOffset=offset;
    const work:FloorBox[]=[];
    const occupied:FloorBox[]=[];
    const sites=furnishZone({...map,guides:[]},{...zone,width,depth},[counter,chair],occupied,
      'island',4,0,undefined,0,b=>work.push(b),undefined,{explicitCount:true,cadence:true,limitRepeats:true});
    const counters=sites.filter(s=>s.assetId===counter.assetId);
    expect(counters).toHaveLength(4);
    expect(sites.filter(s=>s.assetId===chair.assetId).length).toBeGreaterThanOrEqual(4);
    for (const {position:[x,z],rotationY:yaw} of counters) {
      const c=Math.cos(yaw),s=Math.sin(yaw);
      const u=x+c*offset+s*1.65, v=z-s*offset+c*1.65;
      expect(work.some(b=>Math.abs(u-b.x)+.45<=b.dx && Math.abs(v-b.z)+.45<=b.dz)).toBe(true);
      expect(occupied.some(b=>Math.abs(u-b.x)<.45+b.dx && Math.abs(v-b.z)<.45+b.dz)).toBe(false);
      const chairs=sites.filter(s=>s.companion).map(chair=>{
        const dx=chair.position[0]-x, dz=chair.position[1]-z;
        return {lateral:c*dx-s*dz,forward:s*dx+c*dz};
      }).filter(p=>Math.abs(p.lateral)<2.3 && Math.abs(p.forward)<2.25);
      expect(chairs).toHaveLength(1);
      expect(chairs[0].forward).toBeGreaterThan(1.05);
    }
  }
});

it('keeps a self-service stall and its loose supplies independent of the seated work strip',()=>{
  const map=setting();
  const props:Furnishing={assetId:'crate',role:'prop',companion:true,dimensions:[.86,.62,.55]};
  const run=(displayOffset?:number)=>{
    const work:FloorBox[]=[];
    const table:Furnishing={assetId:'stall',role:'host',dimensions:[4.7,2.12,2.1],displayOffset};
    const sites=furnishZone(map,zone,[table,props],[],'yard',3,0,undefined,0,
      b=>work.push(b),undefined,{explicitCount:true,cadence:true,limitRepeats:true});
    return {work,sites};
  };
  const loose=run();
  expect(loose.sites.some(s=>s.assetId==='crate')).toBe(true);
  expect(run(.95)).toEqual(loose);
});
