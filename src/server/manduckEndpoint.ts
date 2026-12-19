import type { EditableMap } from '../shared/map';
import type { MapOperation } from '../shared/mapOperations';
import { mapGuidePolyline } from '../shared/mapGuide';
import { createManduckNavigation } from '../shared/manduckNavigation';
import type { ManduckPlan, ManduckZone } from '../shared/manduckPlan';

type Point = [number, number];
type Layers = (x: number, z: number) => number[];

// A point mentioned in free text may not have a numeric representation.
// Prefer declining a correction over moving an authored position.
export function explicitEndpoints(text: string) {
  return /起点|终点|出发点|出生|重生|复活|落点|路线端|入口|出口|固定点|坐标|指定点|端点|\b(spawn|start|end|finish|entrance|exit|endpoint|reference point)\b|[-+]?\d+(?:\.\d+)?\s*[,，、]\s*[-+]?\d/i.test(text);
}

const offsets: Point[] = [];
for (let i=-20;i<=20;i++) for (let j=-20;j<=20;j++) {
  if (i*i+j*j<=400 && (i || j)) offsets.push([i/10,j/10]);
}
offsets.sort(([x,z],[u,v])=>x*x+z*z-u*u-v*v);

export function endpointOffset([x,z]: Point, zone: ManduckZone, layers: Layers): Point | undefined {
  const inside = (a: number,b: number) => Math.abs(a-zone.x)<=zone.width/2 && Math.abs(b-zone.z)<=zone.depth/2;
  const level = (a: number,b: number) => layers(a,b).some(y=>Math.abs(y-zone.y)<.025);
  if (!inside(x,z) || level(x,z)) return;
  for (const [u,v] of offsets) {
    const a=x+u,b=z+v;
    if (inside(a,b) && level(a,b) && level(a+.1,b) && level(a-.1,b) && level(a,b+.1) && level(a,b-.1)) return [a,b];
  }
}

export function alignAutomaticEndpoints(
  map: EditableMap, plan: ManduckPlan, routes: ReadonlyMap<MapOperation,string>, operations: MapOperation[], requestedSpawn: Point | undefined,
  report: (key: string, message: string, repaired: boolean) => void
) {
  const { layers } = createManduckNavigation(map);
  const assigned = new Map<string, {from:Point; to:Point; y:number}>();
  for (const [op,id] of routes) {
    if (op.type!=='guide.upsert' || op.guide.closed || !operations.includes(op)) continue;
    const run = plan.routes.find(r=>r.id===id);
    if (!run) continue;
    const guide = op.guide;
    const points = [...guide.points];
    let changed = false;
    for (const i of [0,points.length-1]) {
      // A cut begins at the protected observation point.
      if (!i && run.kind==='cut') continue;
      const zone = plan.zones.find(z=>z.id===(i===0 ? run.from : run.to));
      if (!zone) continue;
      const from = points[i], [x,z]=from;
      if (layers(x,z).some(y=>Math.abs(y-zone.y)<.025)) continue;
      const key = zone.id+':'+from.join(',');
      const to = assigned.get(key)?.to ?? endpointOffset(from,zone,layers);
      const info = zone.name+' 自动端点 ['+from.join(',')+']';
      if (!to) {
        report(key,info+' 无同层落脚面，区内 2 米内找不到安全位置，保留原点。',false);
        continue;
      }
      points[i] = to;
      changed = true;
      assigned.set(key,{from,to,y:zone.y});
      report(key,info+' 被占或缺少支撑，移至 ['+to.map(n=>+n.toFixed(3)).join(',')+']，标高 '+zone.y+' 米。',true);
    }
    if (!changed) continue;
    op.guide={...guide,points};
    for (const [surface,owner] of routes) {
      if (owner===id && surface.type==='terrain.surface' && surface.region.kind==='path') {
        surface.region={...surface.region, points:mapGuidePolyline(op.guide,64)};
      }
    }
  }
  for (const op of operations) {
    if (op.type!=='reference.set') continue;
    for (const {from,to,y} of assigned.values()) {
      if (requestedSpawn && requestedSpawn[0]===from[0] && requestedSpawn[1]===from[1] && Math.abs(op.point[1]-y)<.025) {
        op.point=[to[0],y,to[1]];
        break;
      }
    }
  }
}
