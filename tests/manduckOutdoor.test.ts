import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { crossesFloorBox, furnishZone, type Furnishing, type FloorBox } from '../src/server/manduckFurnish';
import { furnishOutdoorZone } from '../src/server/manduckOutdoor';

const zone: ManduckZone = {
  id:'shop', name:'码头交换站', x:0, y:0, z:0, width:32, depth:18, cover:.25, target:[20,12,1]
};
const fronts: Furnishing[] = [.75,.67,.04,.18].map((detail,i) => ({
  assetId:String(i), dimensions:[2.8,1.2,1.6], detail
}));
const crate: Furnishing = { assetId:'box', dimensions:[.8,.7,.75], companion:true, detail:.65 };
function outside() {
  const map = createEmptyMap('码头','custom',[42,8,32],'voxel','outdoor');
  map.seed = 13;
  return map;
}

it('separates different high-detail families without losing planned frontages or changing the map seed', () => {
  const map = outside();
  const layout = (solve: typeof furnishZone) => solve(map, zone, [...fronts,crate], [], 'stall', 12, 0, [18,14]);
  function nearby(sites: ReturnType<typeof furnishZone>) {
    const fine = sites.filter(s => fronts.some(f => f.assetId===s.assetId && f.detail! > .5));
    return fine.reduce((n, {position:[x,z]}, i) =>
      n + fine.slice(i+1).filter(s => Math.hypot(s.position[0]-x,s.position[1]-z)<5.4).length, 0);
  }
  const sites = layout(furnishOutdoorZone);
  expect(nearby(sites)).toBeLessThan(nearby(layout(furnishZone)));
  expect(sites.filter(s=>!s.companion)).toHaveLength(12);
  expect(new Set(sites.map(s=>s.assetId)).size).toBe(5);
  expect(sites).toEqual(layout(furnishOutdoorZone));
  expect(map.seed).toBe(13);
});

it('avoids piling detailed secondary props around busy stalls and reserves only the selected footprints', () => {
  const occupied: FloorBox[] = [], notes: string[] = [];
  const items = [...fronts.map(f=>({...f,detail:.7})),crate];
  const sites = furnishOutdoorZone(outside(), zone, items, occupied, 'stall', 12, 0, [18,14], 0, undefined, s=>notes.push(s));
  const sides = sites.filter(s=>s.companion);
  expect(sites.length-sides.length).toBe(12);
  expect(sides.length).toBeGreaterThanOrEqual(4);
  expect(sides.length).toBeLessThan(12);
  expect(notes.join('')).toContain('配件');
  expect(occupied).toHaveLength(sites.length);
  for (const {position:[x,z]} of sites) expect(occupied.some(b=>b.x===x && b.z===z)).toBe(true);
});

it('keeps signatures, blockers, service strips and the open aisle in the selected proposal only', () => {
  const map=outside(), work:FloorBox[]=[], notes:string[]=[];
  const landmark={x:4,z:3,dx:2,dz:1};
  const occupied:FloorBox[]=[landmark];
  const items: Furnishing[] = [{...fronts[0],signature:true,remaining:1},...fronts.slice(1),
    {assetId:'cabinet',dimensions:[2.4,2,.9],backing:true}, crate];
  const sites=furnishOutdoorZone(map,zone,items,occupied,'stall',12,0,[18,14],4,b=>work.push(b),s=>notes.push(s));
  expect(sites.filter(s=>s.assetId==='0')).toHaveLength(1);
  expect(work.length).toBeGreaterThan(0);
  expect(work).toHaveLength(sites.filter(s=>s.backing).length);
  expect(occupied[0]).toBe(landmark);
  expect(occupied).toHaveLength(sites.length+1);
  for (const box of occupied.slice(1)) {
    expect(Math.abs(box.z)-box.dz).toBeGreaterThanOrEqual(1);
    expect(Math.abs(box.z)+box.dz).toBeLessThanOrEqual(zone.depth/2);
    expect(Math.abs(box.x)+box.dx).toBeLessThanOrEqual(zone.width/2);
    expect([landmark,...work].some(o=>Math.abs(o.x-box.x)<o.dx+box.dx-1e-6 && Math.abs(o.z-box.z)<o.dz+box.dz-1e-6)).toBe(false);
  }
  expect(new Set(notes).size).toEqual(notes.length);
});

it('does not replace an impossible group or leak warnings from rejected trials', () => {
  const occupied=[{x:0,z:0,dx:16,dz:9}], notes:string[]=[];
  const sites=furnishOutdoorZone(outside(),zone,fronts,occupied,'yard',8,0,[18,14],0,undefined,s=>notes.push(s));
  expect(sites).toEqual([]);
  expect(occupied).toHaveLength(1);
  expect(notes).toHaveLength(1);
});

it('keeps explicitly assigned companion sets complete, even around dense stalls', () => {
  const items = [...fronts.map(f=>({...f,detail:.7})),{...crate,hosts:fronts.map(f=>f.assetId)}];
  const sites = furnishOutdoorZone(outside(),zone,items,[],'stall',12,0,[18,14]);
  expect(sites.filter(s=>s.companion)).toHaveLength(12);
});

it('keeps deliberate crop rows intact, including their secondary planting', () => {
  const items = [...fronts.map(f=>({...f,detail:.7})),crate];
  const rows = (solve:typeof furnishZone) => solve(outside(),zone,items,[],'aisle',12,0,[18,14]);
  expect(rows(furnishOutdoorZone)).toEqual(rows(furnishZone));
});

it('counts a cabinet and its frontage together when checking for crowded stall details', () => {
  const items: Furnishing[] = [...fronts.map(f=>({...f,detail:.15})),
    {assetId:'rack',dimensions:[2.4,2,.9],backing:true,detail:.62}, crate];
  const sites = furnishOutdoorZone(outside(),zone,items,[],'stall',12,0,[18,14],10);
  const sides = sites.filter(s=>s.companion);
  expect(sides.length).toBeGreaterThan(2);
  for (const s of sides) {
    const near = sites.filter(o=>o!==s && Math.hypot(s.position[0]-o.position[0],s.position[1]-o.position[1])<5.4);
    if (near.some(o=>o.backing) && near.filter(o=>!o.companion).length>=2)
      expect(near.some(o=>o.companion)).toBe(false);
  }
});
it('keeps the first few metres ahead of an authored arrival clear of automatically furnished carts',()=>{
  const stock:Furnishing[]=[{assetId:'van',dimensions:[3.2,2.55,2.4]},{assetId:'stall',dimensions:[2.8,1.9,2.2]},crate];
  const origin:[number,number]=[0,0];
  for(const yaw of [0,Math.PI/2,Math.PI,-Math.PI/2,.61]){
    const boxes:FloorBox[]=[];
    const end:[number,number]=[-Math.sin(yaw)*3.6,-Math.cos(yaw)*3.6];
    const sites=furnishOutdoorZone(outside(),zone,stock,boxes,'yard',12,0,origin,0,undefined,undefined,
      {explicitCount:true,limitRepeats:true,arrivalYaw:yaw});
    expect(sites.filter(s=>!s.companion).length).toBeGreaterThanOrEqual(10);
    expect(boxes.filter(b=>crossesFloorBox(b.x,b.z,b.dx+.8,b.dz+.8,origin,end))).toEqual([]);
  }
});

it('prefers a clear sightline beyond the entry, preserving low benches and the sole legal work site', () => {
  const origin: [number, number] = [0, 0];
  const strip = {...zone, x: 0, z: -6, depth: 4, width: 20};
  const solve = (height: number, width: number, yaw?: number, seed = 13, rack = false) => {
    const boxes: FloorBox[] = [];
    const sites = furnishOutdoorZone({...outside(), seed}, {...strip, width, depth:rack ? 3.4 : 4},
      [{assetId: 'shed', dimensions: rack ? [3.8, height, 2.1] : [2.6, height, 2.2]}], boxes, 'yard',
      1, 0, origin, 0, undefined, undefined, {explicitCount:true, limitRepeats:true, arrivalYaw:yaw});
    expect(sites).toHaveLength(1);
    const {x,z,dx,dz} = boxes[0];
    return crossesFloorBox(x,z,dx,dz,origin,[0,-6]);
  };
  expect(solve(2.4, 3.5, 0)).toBe(true);
  expect(solve(1.05, 20, 0)).toBe(solve(1.05, 20));
  for (let i = 0; i < 24; i++) {
    expect(solve(2.4, 20, 0, i)).toBe(false);
    // A narrow yard can leave only the fine, axis-aligned fallback search.
    expect(solve(2.4, 18, 0, i, true)).toBe(false);
  }
});

it('frames an automatic arrival between repeated tall stands, including thin ones beyond the first few steps', () => {
  const origin: [number, number] = [0, 26];
  const end: [number, number] = [0, 16];
  const gate = { ...zone, x: 0, z: 21, width: 48, depth: 14 };
  for (const pattern of ['stall', 'yard'] as const) {
    for (const dimensions of [[2.8,1.65,.85], [3.5,1.95,1.85]] as const) {
      const boxes: FloorBox[] = [];
      const scene = createEmptyMap('露天集会','custom',[60,12,60],'voxel','outdoor');
      scene.seed = 13;
      const sites = furnishOutdoorZone(scene, gate, [{
        assetId: 'rack', role: 'screen', signature: true, series: true, dimensions: [...dimensions]
      }], boxes, pattern, 10, 0, origin, 0, undefined, undefined,
      {explicitCount:true, limitRepeats:true, arrivalYaw: 0, cadence:true});
      expect(sites.length).toBeGreaterThanOrEqual(4);
      expect(boxes.filter(b => crossesFloorBox(b.x,b.z,b.dx+.75,b.dz+.75,origin,end))).toEqual([]);
    }
  }
});
