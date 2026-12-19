import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import { createManduckNavigation } from '../shared/manduckNavigation';
import { manduckWaterTest, zoneContains, type ManduckPlan } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import { isTerraceTerrain } from '../shared/terrainTerrace';

const { radius, height } = MANDUCK_STANDING;
const apron = .7;
const span = (a: Vec3, b: Vec3) => Math.hypot(b[0]-a[0], b[2]-a[2]);

// Generation-only api.ramp candidate. Do not mutate terrain, grade a bridge,
// reinterpret an elevated walkway, or move either endpoint into another zone.
export function proposeLevelFlight(
  map: EditableMap, plan: ManduckPlan | undefined, from: Vec3, to: Vec3, width: number, maxDegrees: number
): {target?: Vec3; note: string} | undefined {
  if (!plan || map.sceneMode !== 'outdoor' || !isTerraceTerrain(map) ||
      Math.abs(from[1]-to[1]) > .01 || span(from,to) < .5) return;
  const [w,h,depth] = map.box.size;
  if ([from,to].some(p=>!p.every(Number.isFinite) || Math.abs(p[0])>w/2 || Math.abs(p[2])>depth/2)) return;
  const [x,y,z] = to;
  const run = span(from,to), dx = (x-from[0])/run, dz = (z-from[2])/run;
  const floor = (d: number) => sampleTerrainHeight(map,x+d*dx,z+d*dz);
  if (Math.abs(floor(0)-y) > .05 || Math.abs(floor(-run)-y) > .05) return;
  const reject = (reason: string) => ({note:`平坡保留原状（${x.toFixed(2)}, ${z.toFixed(2)}）：${reason}`});
  const wet = manduckWaterTest(map).wet;
  const dry = (d: number) => !wet(x+d*dx,z+d*dz);
  // A level span over a depression or water may be an intentional crossing.
  for (let d=-run; d<0; d+=.2) if (!dry(d) || Math.abs(floor(d)-y)>.05) return;
  const zones = plan.zones.filter(zone=>zoneContains(zone,x,z) && zone.y > y && !plan.clear?.includes(zone.id));
  if (!zones.length) return reject('原端点没有同区高台');
  if (width < 2*radius) return reject('宽度不足');
  const cell = Math.max(w/(map.terrain.resolutionX-1),depth/(map.terrain.resolutionZ-1));
  // Renderer terrace smoothing can insert intermediate levels. Search up to
  // three local cells for the planned landing, never across the whole zone.
  const limit = Math.min(3*cell, 4.5);
  let previous = y;
  for (let i=1; i<=Math.ceil(limit*10); i++) {
    const d = Math.min(i/10,limit), top = floor(d);
    if (!dry(d) || top < previous) return reject('沿线经过水域或凹地');
    if (top === previous) continue;
    previous = top;
    const zone = zones.find(a=>Math.abs(a.y-top)<.05 && zoneContains(a,x+d*dx,z+d*dz));
    if (!zone) continue;
    // Align with the actual lip, not the first sampled point inside the wall.
    let lo = (i-1)/10, hi = d;
    for (let j=0; j<14; j++) {
      const mid = (lo+hi)/2;
      if (floor(mid) >= top) hi=mid;
      else lo=mid;
    }
    const target: Vec3 = [x+hi*dx,top,z+hi*dz];
    if (!zoneContains(zone,target[0],target[2])) return reject('高端超出同区边界');
    if (top-y > (run+hi)*Math.tan(maxDegrees*Math.PI/180)) return reject('坡度超过上限');
    if (top+height > h || !dry(hi+apron) || floor(hi+apron)!==top || floor(hi+apron+radius)!==top)
      return reject('高端没有可站立的平台');
    return {target,note:`平坡沿原方向延长 ${hi.toFixed(2)} 米，接入同区「${zone.name}」${top} 米台地`};
  }
  return reject('沿原方向没有找到同区高台');
}

// Validate the intended walk on the final snapshot, not an unrelated path
// found by a detour. Shared navigation layers include walls, rails and props.
export function validateLevelFlight(
  map: EditableMap, from: Vec3, target: Vec3, width: number, nav = createManduckNavigation(map)
): string | undefined {
  const run = span(from,target), rise = target[1]-from[1];
  if (!Number.isFinite(run) || run > Math.hypot(map.box.size[0],map.box.size[2]) ||
      run < .5 || rise <= 0 || width < 2*radius) return '坡段几何尺寸无效';
  const dx = (target[0]-from[0])/run, dz = (target[2]-from[2])/run;
  const steps = Math.ceil((run+2*apron)/.1);
  for (let i=0; i<=steps; i++) {
    const d = (run+2*apron)*i/steps-apron;
    const x = from[0]+d*dx, z = from[2]+d*dz;
    const expected = from[1]+rise*Math.max(0,Math.min(1,d/run));
    if (!nav.layers(x,z).some(y=>Math.abs(y-expected)<.025))
      return `坡段在（${x.toFixed(2)}, ${z.toFixed(2)}）净空不足或步行面不连续`;
  }
}
