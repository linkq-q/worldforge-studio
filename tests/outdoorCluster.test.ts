import { describe, expect, it } from 'vitest';
import { createEmptyMap, type MapObjectAabb } from '../src/shared/map';
import { solveCluster, type ClusterInput } from '../src/server/mapCluster';

const tire = { dimensions: [0.96, 0.96, 0.35] as [number, number, number] };
const box = { dimensions: [1.24, 0.765, 0.8] as [number, number, number] };
const herb = { dimensions: [0.88, 0.695, 0.572] as [number, number, number] };

function verify(input: ClusterInput, blockers: MapObjectAabb[], seed: number) {
  const map = { ...createEmptyMap('test', 'map', [60, 16, 60]), seed };
  const notes: string[] = [];
  const result = solveCluster(input, map, blockers, () => 0, (note: string) => notes.push(note));
  expect(result).toEqual(solveCluster(input, map, blockers, () => 0));
  expect(result).toHaveLength(input.items.length);
  for (const [i,p] of result.entries()) {
    const dimensions = input.items[i].dimensions;
    if (!dimensions) throw new Error('Outdoor fixtures must provide their reference sizes');
    const [w,,d] = dimensions;
    expect(p.r).toBeCloseTo(Math.hypot(w,d)/2);
    expect(Math.abs(p.x) + p.r).toBeLessThanOrEqual(30);
    expect(Math.abs(p.z) + p.r).toBeLessThanOrEqual(30);
    for (const q of result.slice(0, i)) expect(Math.hypot(p.x-q.x,p.z-q.z)).toBeGreaterThanOrEqual(p.r+q.r+input.passage-1e-8);
    for (const b of blockers) expect(Math.hypot(Math.max(b.min[0]-p.x,0,p.x-b.max[0]),Math.max(b.min[2]-p.z,0,p.z-b.max[2]))).toBeGreaterThanOrEqual(p.r+input.passage);
  }
  return { result, notes };
}

describe('outdoor cluster preflight and bounded recovery', () => {
  it('moves the farm tire group off the shed foundation', () => {
    const { notes } = verify({ formation: 'cluster', center: [-21.6,7.6], radius: 1.8, passage: 0.22,
      items: [tire, { dimensions: [1.06,0.545,0.48] }, tire]
    }, [{objectId:'foundation',min:[-29,1.33,0.88],max:[-19,3.58,10.52]}],1171851993);
    expect(notes).toHaveLength(1);
  });

  it('rounds up the museum seating clearance without moving the anchor', () => {
    const { result, notes } = verify({ formation: 'cluster', center: [-25.4,23.55], radius: 2.35, passage: 0.35,
      items: [{ dimensions: [0.96,0.74,0.96] }, {dimensions:[0.934,1,0.94]}, {dimensions:[0.934,1,0.94]}, {dimensions:[0.9,1.199,0.9]}]
    }, [],2197500547);
    expect(result[0]).toMatchObject({x:-25.4,z:23.55});
    expect(notes).toHaveLength(1);
  });

  it('fits every market crate despite existing instruments and desk', () => {
    verify({ formation: 'cluster', center: [-10.7,-25.1], radius: 3.25, passage: 0.72,
      items: [box,herb,{dimensions:[0.735,1.094,0.752]},herb,box]
    }, [{ objectId:'instrument',min:[-14.281,0.5,-22.514],max:[-11.071,0.66,-19.927] },
        { objectId:'desk',min:[-7.759,1.02,-26.747],max:[-5.036,1.16,-24.362] }],2878792640);
  });

  it('uses the ground beneath a high deck but keeps its supports, headroom and tall items clear', () => {
    const map = createEmptyMap('two floors', 'market', [60, 16, 60]);
    const input: ClusterInput = { formation:'cluster', center:[0,0], radius:3, passage:.4, items:[box,herb] };
    const deck = (y: number): MapObjectAabb => ({ objectId:'deck', min:[-30,y,-30], max:[30,y+.4,30] });
    const post: MapObjectAabb = { objectId:'post', min:[-.2,-1,-.2], max:[.2,6,.2] };
    const result = solveCluster(input, map, [deck(6), post], () => 0);
    expect(Math.hypot(result[0].x, result[0].z)).toBeGreaterThan(1.15);
    expect(() => solveCluster(input, map, [deck(1.6)], () => 0)).toThrow(/cluster_no_fit/);
    const tall = { ...input, items:[box, {dimensions:[1,7,1] as [number,number,number]}] };
    expect(() => solveCluster(tall, map, [deck(6)], () => 0)).toThrow(/cluster_no_fit/);
  });

  it('stops on a completely blocked map and identifies the blocking cause', () => {
    expect(() => verify({ formation:'cluster', center:[0,0], radius:2, passage:0.3, items:[box,box] },
      [{objectId:'block',min:[-30,0,-30],max:[30,3,30]}], 4)).toThrow(/cluster_no_fit:.*occupied/);
  });
});
