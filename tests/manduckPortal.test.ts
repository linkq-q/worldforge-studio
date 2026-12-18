import { expect, it } from 'vitest';
import { portalFor } from '../src/server/manduckPortal';
import type { ManduckZone } from '../src/shared/manduckPlan';
import type { EditableMap } from '../src/shared/map';
import { roomContainsPoint } from '../src/shared/roomOutline';

const zone: ManduckZone = { id:'a', name:'门厅', x:0, z:0, width:10, depth:8, y:0, cover:0.25, target:[0,0,1] };
const room: NonNullable<EditableMap['room']> = {position:[0,0,0],size:[20,8,16],wallThickness:.16,openings:[]};
const box = { x:0, z:0, dx:1, dz:1 };

it('keeps a free centre, even under an upper deck, but respects a low ceiling', () => {
  expect(portalFor(zone,[0,0],[5,0],[{...box,ceiling:1.8}],room)).toEqual([0,0]);
  expect(portalFor(zone,[0,0],[5,0],[{...box,ceiling:1.79}],room)?.[0]).toBeGreaterThanOrEqual(1.45);
});
it('prefers the corridor side and leaves the geometry untouched', () => {
  const occupied = [{...box}];
  const p = portalFor(zone,[0,0],[0,-7],occupied,room)!;
  expect(p[0]).toBe(0);
  expect(p[1]).toBeLessThanOrEqual(-1.45);
  expect(p[1]).toBeGreaterThanOrEqual(-1.6);
  expect(occupied).toEqual([box]);
  expect(portalFor(zone,[0,0],[0,-7],occupied,room)).toEqual(p);
});
it('respects room corners, zone bounds, floor and the three metre limit', () => {
  const cut = {...room,cuts:[{corner:'nw' as const,kind:'notch' as const,x:4,z:4}]};
  const p = portalFor({...zone,x:-7,z:-5},[-7,-5],[4,-5],[],cut)!;
  expect(roomContainsPoint(cut,...p,.45)).toBe(true);
  expect(portalFor({...zone,width:2,depth:2},[0,0],[5,0],[box],room)).toBeUndefined();
  expect(portalFor(zone,[0,0],[5,0],[{...box,dx:3,dz:3}],room)).toBeUndefined();
  expect(portalFor({...zone,y:3},[0,0],[5,0],[],room)).toBeUndefined();
});
