import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { findLooseSite } from '../src/server/manduckLoose';

function setting() {
  const map = createEmptyMap('桌边', 'loose', [20, 10, 20]);
  map.spawnPoints = [[-8, 0, -8]];
  return map;
}

const box = { x: 0, z: 0, dx: .25, dz: .25 };
// A wall or service strip leaves only the +X side accessible.
const strip = { x: -2, z: 0, dx: 2.55, dz: 5 };

it('uses the closest free spot deterministically without changing the inputs', () => {
  const map = setting();
  const blocked = [strip];
  const before = structuredClone({ map, box, blocked });
  expect(findLooseSite(map, box, 1, blocked)).toEqual([1, 0]);
  expect(findLooseSite(map, box, 1, blocked)).toEqual([1, 0]);
  expect({ map, box, blocked }).toEqual(before);
});

it('can move exactly 3 m but cannot squeeze, cross a map edge or exceed the radius', () => {
  const map = setting();
  const wide = { ...strip, dx: 4.55 };
  expect(findLooseSite(map, box, 1, [wide])).toEqual([3, 0]);
  expect(findLooseSite(map, { ...box, dx: .3 }, 1, [wide])).toBeUndefined();
  expect(findLooseSite(map, { ...box, x: 7 }, 1, [{ ...wide, x: 5 }])).toBeUndefined();
});

it('reserves clearance under a deck, the full guide width and either active spawn', () => {
  const map = setting();
  const deck = { x: 0, z: 0, dx: 6, dz: 6, ceiling: 1.5 };
  expect(findLooseSite(map, box, 1, [strip, deck])).toEqual([1, 0]);
  expect(findLooseSite(map, box, 1.4, [strip, deck])).toBeUndefined();
  map.spawnPoints = [[1, 0, 0]];
  expect(Math.abs(findLooseSite(map, box, 1, [strip])![1])).toBeGreaterThanOrEqual(1.25);
  expect(findLooseSite(map, box, 1, [strip], [8, 8])).toEqual([1, 0]);
  map.guides = normalizeMapGuides([{ id: 'line', width: 2, points: [[-8, 0], [8, 0]] }], map.box.size);
  expect(Math.abs(findLooseSite(map, box, 1, [strip], [8, 8])![1])).toBeGreaterThanOrEqual(1.25);
});

it('checks the whole footprint against a shoreline, even if its center is dry', () => {
  const map = setting();
  map.waterBodies = [{ id: 'w', name: '沟', type: 'lake', level: .5, depth: 1, width: 1,
    points: [[1.05, -5], [1.15, -5], [1.15, 5], [1.05, 5]] }];
  expect(findLooseSite(map, box, 1, [strip])![0]).toBeGreaterThanOrEqual(1.4);
});

it('rejects a higher flat terrace and a steep footprint at the original center elevation', () => {
  const map = setting();
  const n = map.terrain.resolutionX;
  map.terrain.heights = map.terrain.heights.map((_, i) => i % n > (n - 1) / 2 ? 2 : 0);
  expect(findLooseSite(map, box, 1, [strip])).toBeUndefined();
  map.terrain.heights = map.terrain.heights.map((_, i) => 10 + (Math.floor(i / n) / (map.terrain.resolutionZ - 1) - .5) * 40);
  expect(findLooseSite(map, box, 1, [strip])).toBeUndefined();
});

const zone = { id: 'east', name: '东厅', x: 0, y: 1, z: 0, width: 4, depth: 4, target: [1,1,0] as [number, number, number], cover: .1 };
it('bounds local recovery to the full zone footprint instead of moving through a shared boundary', () => {
  const map = setting();
  expect(findLooseSite(map,box,1,[strip],undefined,zone)).toEqual([1,0]);
  expect(findLooseSite(map,box,1,[strip],undefined,{...zone,width:2})).toBeUndefined();
});

it('protects indoor door aprons, floor height, overhead clearance and notched walls', () => {
  const map=createEmptyMap('后台','inside',[26,10,22],'voxel','indoor',[20,6,16]);
  const room=map.room!;
  room.position=[1,1,-1];
  room.cuts=[{corner:'nw',kind:'notch',x:5,z:5}];
  room.openings=[{id:'stage',wall:'south',kind:'door',width:2,height:3,bottom:0,offset:1}];
  const props={ ...box,x:2,z:6 };
  const area={...zone,x:2,z:6,width:3,depth:3};
  expect(findLooseSite(map,props,1,[],[-8,0],area)).toBeUndefined();
  const nearby = findLooseSite(map,props,1,[],[-8,0],{...area,depth:6})!;
  expect(nearby[1]).toBeLessThanOrEqual(4.7);
  expect(findLooseSite(map,{...box,x:-8,z:-8},1,[],[-8,0])).toBeUndefined();
  const ceiling={x:0,z:0,dx:4,dz:4,ceiling:2.5};
  expect(findLooseSite(map,box,1.5,[ceiling],[-8,0],zone)).toBeUndefined();
  expect(findLooseSite(map,box,1.2,[ceiling],[-8,0],zone)).toEqual([0,0]);
});
