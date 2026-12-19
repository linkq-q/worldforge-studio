import { expect, it } from 'vitest';
import { flightSample } from '../src/client/manduckFlightReference';
import { walkFlightReference } from '../src/client/manduckRouteView';
import type { Vec3 } from '../src/shared/protocol';

const a:Vec3=[0,0,0];
const pin=(point:Vec3)=>({point,levels:[point[1]]});
const project=([x,,z]:Vec3)=>x+','+z;
const none={state:'unknown',routes:[]} as const;
const ref=(b:Vec3)=>walkFlightReference([pin(a),pin(b)],{...none,routes:[]},project);

it('matches six level-ground, no-sprint samples measured with both teams at 120 Hz',()=>{
  // Empty arena at normal speed. Flap every 0.4s and hold glide after the final flap.
  const range=[5.915,10.885,15.89,20.86,25.83,30.8];
  const times=[1.408,2.592,3.783,4.967,6.15,7.333];
  for(const [flaps,metres] of range.entries()){
    const sample=flightSample(metres,0);
    expect(sample?.flaps).toBe(flaps);
    expect(sample?.seconds).toBeCloseTo(times[flaps],3);
    expect(sample?.hiderCost).toBe(5*(1+flaps));
    expect(flightSample(metres+.01,0)?.flaps).not.toBe(flaps);
  }
});

it('uses signed elevation and horizontal distance together, without extrapolating beyond the six samples',()=>{
  expect(flightSample(3,1)?.flaps).toBe(0);
  expect(flightSample(4,3)?.flaps).toBe(1);
  expect(flightSample(7,6)?.flaps).toBe(3);
  expect(flightSample(5,1.5)?.flaps).toBeGreaterThan(0);
  expect(flightSample(8,-3)?.flaps).toBe(0);
  expect(flightSample(31,0)).toBeUndefined();
  expect(flightSample(1,10.5)).toBeUndefined();
  expect(flightSample(0,-Infinity)).toBeUndefined();
});

it('annotates an untested straight estimate without certifying a route, timing or visibility',()=>{
  const hint=ref([3,3,0]);
  expect(hint.guide).toContain('stroke-dasharray');
  expect(hint.panel).toContain('上升 3 米');
  expect(hint.panel).toContain('最少振翅 1 次');
  expect(hint.panel).toContain('躲鸭 10');
  expect(hint.panel).toContain('猎鸭 0');
  expect(hint.panel).toContain('未测碰撞');
  expect(hint.panel).toContain('实际用时、暴露未知');
  expect(ref([8,-3,0]).panel).toContain('下降 3 米');
  expect(ref([8,-3,0]).panel).toContain('滑翔');
  const beyond=ref([32,0,0]).panel;
  expect(beyond).toContain('超出样本');
  expect(beyond).not.toMatch(/不可达|最少振翅|可通行/);
});

it('adds no guide over a walking candidate and never treats a missing layer as zero metres',()=>{
  const b=pin([4,2,0]);
  expect(walkFlightReference([pin(a),b],{state:'candidate',routes:[{path:[a,b.point],length:7}]},project).guide).toBe('');
  const invalid={point:a,levels:[]};
  for(const ends of [[invalid,b],[pin(a),undefined],[pin(a),pin(a)]]){
    expect(walkFlightReference(ends,{state:'unknown',routes:[]},project).panel).toBe('');
  }
  expect(walkFlightReference([pin(a),b],{state:'blocked',routes:[]},project).panel).toBe('');
  expect(walkFlightReference([pin(a),b],undefined,project).panel).toBe('');
});
