import { getMapObjectAabbs, PLAYER_MAX_WALKABLE_SLOPE, type EditableMap } from './map';
import { buildModelColliderPlan, MAP_ASSET_COLLIDER_PROFILE, modelSideRailBoxes } from './modelBounds';
import { fitBoundsToBox, foundationVisualSkinBox } from './mapFoundation';
import { buildTerraceMesh, isTerraceTerrain } from './terrainTerrace';
import { buildManduckProbe, type WalkObstacle } from './manduckCirculation';
import { MANDUCK_STANDING } from './manduckGameplay';
import { manduckWaterTest } from './manduckPlan';
import type { Vec3 } from './protocol';

export interface WalkRoute {
  path: Vec3[];
  length: number;
}
export interface WalkResult {
  state: 'candidate' | 'blocked' | 'unknown';
  reason?: string;
  routes: WalkRoute[];
  bottleneck?: { at: Vec3; centreSpan: number };
  sharedFlight?: { at: Vec3; kind: 'ramp' | 'stairs' };
}

const { radius } = MANDUCK_STANDING;
const slope = Math.tan(PLAYER_MAX_WALKABLE_SLOPE * Math.PI / 180);
const step = .4;
const axes = [0, 2] as const;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
type Vertex = { p: Vec3; stair: boolean; flight: boolean; neighbours: number[] };
type Crossing = { axis: 0 | 2; vertices: number[] };
type Seed = { id: number; cost: number };

// Two distance fields let all passages compete for the same pair of endpoints.
// A regular heap avoids rescanning an entire frontier for every step.
function distances(vertices: Vertex[], seeds: Seed[]) {
  const cost = new Float64Array(vertices.length).fill(Infinity);
  const prev = new Int32Array(vertices.length).fill(-1);
  const heap: Seed[] = [];
  function push(item: Seed, from: number) {
    if (item.cost >= cost[item.id]) return;
    cost[item.id] = item.cost;
    prev[item.id] = from;
    let i = heap.length;
    while (i > 0) {
      const parent = (i-1) >> 1;
      if (heap[parent].cost <= item.cost) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = item;
  }
  for (const seed of seeds) push(seed,-1);
  while (heap.length) {
    const next = heap[0], tail = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (2*i+1 < heap.length) {
        let j = 2*i+1;
        if (j+1 < heap.length && heap[j+1].cost < heap[j].cost) j++;
        if (heap[j].cost >= tail.cost) break;
        heap[i] = heap[j];
        i = j;
      }
      heap[i] = tail;
    }
    if (next.cost > cost[next.id]) continue;
    const node = vertices[next.id];
    for (const id of node.neighbours) push({ id, cost: next.cost + dist(node.p,vertices[id].p) },next.id);
  }
  return { cost, prev };
}

// The editor's compact plan keeps twelve large boxes. For navigation, include
// small posts and trim too, without filling a whole building with one blocker.
function walkObstacles(map: EditableMap) {
  const used = new Set(map.objects.filter(o=>o.visible && !o.foundation).map(o=>o.assetId));
  const assets = map.assets?.map(asset=>{
    if (!used.has(asset.id)) return asset;
    const plan=buildModelColliderPlan(asset.modelJson,{...MAP_ASSET_COLLIDER_PROFILE,
      maxBoxes: Number.MAX_SAFE_INTEGER, minExtent:0, minVolume:0, minHeight:0, minPlanArea:0, fallbackToBounds:false});
    return plan.boxes.length ? {...asset,colliderPlan:plan} : asset;
  });
  const boxes: WalkObstacle[] = getMapObjectAabbs({...map,assets});
  // Terrace wall quads have two triangles. The first and third vertices of
  // each first triangle give opposite corners, including diagonal chamfers.
  if (map.sceneMode==='outdoor' && isTerraceTerrain(map)) {
    const {walls}=buildTerraceMesh(map);
    for (let i=0; i<walls.length; i+=18) {
      const x=walls[i],y=walls[i+1],z=walls[i+2],u=walls[i+6],low=walls[i+7],v=walls[i+8];
      boxes.push({objectId:'__terrain__',min:[Math.min(x,u),low,Math.min(z,v)],
        max:[Math.max(x,u),y,Math.max(z,v)],wall:[[x,y,z],[u,y,v]]});
    }
  }
  // Continuous flights use the fitted model rails in addition to their walk mesh.
  for (const o of map.objects) {
    if (!o.visible || o.foundation?.walkSurface!=='continuous' || !o.assetId) continue;
    const model=assets?.find(a=>a.id===o.assetId)?.modelJson;
    const rail=modelSideRailBoxes(model);
    const skin=rail && foundationVisualSkinBox(o.foundation,model);
    if (!rail || !skin) continue;
    const fit=fitBoundsToBox(rail.bounds,skin);
    const {position,scale,size,rotation}=o.transform;
    const cos=Math.cos(rotation[1]),sin=Math.sin(rotation[1]);
    for (const corners of rail.parts) {
      const min:Vec3=[Infinity,Infinity,Infinity], max:Vec3=[-Infinity,-Infinity,-Infinity];
      for (const p of corners) {
        const [x,y,z]=p.map((v,i)=>(v*fit.scale[i]+fit.offset[i])*scale[i]*size[i]);
        const q=[x*cos+z*sin,y,z*cos-x*sin];
        for (let i=0;i<3;i++) {
          min[i]=Math.min(min[i],q[i]+position[i]);
          max[i]=Math.max(max[i],q[i]+position[i]);
        }
      }
      boxes.push({objectId:o.id+'#rail',min,max});
    }
  }
  return boxes;
}

// Read-only, one map snapshot per dialog. No AI guides or authored route counts are used.
export function createManduckNavigation(map: EditableMap) {
  const boxes = walkObstacles(map), wet = manduckWaterTest(map).wet;
  const { probe: exact } = buildManduckProbe(map, boxes, wet);
  // Reserve 3 cm along the walk for steering around object corners. Never reject
  // an endpoint as physically occupied just for falling within this margin.
  const { probe: sample } = buildManduckProbe(map, boxes, wet, .03);
  // A landing overlapping the last tread masks that part of the flight.
  function probe(x:number,z:number,endpoint=false) {
    const test = endpoint ? exact(x,z) : sample(x,z);
    if (test.layers.length>1) test.layers = test.layers.filter(l=>!l.flight ||
      !test.layers.some(t=>!t.flight && t.y>l.y+.05 && t.y-l.y<MANDUCK_STANDING.height));
    return test;
  }
  const [width,,depth] = map.box.size;
  const nx = Math.floor((width/2-radius)/step), nz = Math.floor((depth/2-radius)/step);
  const stride = 2*nx+1;
  const index = (x: number, z: number) => (z+nz)*stride+x+nx;
  const cells: number[][] = [];
  const vertices: Vertex[] = [];
  const spans: Crossing[] = [];
  const spanIds = new Map<0|2, Int32Array>();
  const layers = (x: number,z: number) => probe(x,z,true).layers.map(l=>l.y).sort((a,b)=>a-b);
  function passes(a: Vertex,b: Vertex) {
    const rise = Math.abs(a.p[1]-b.p[1]);
    const run = Math.hypot(a.p[0]-b.p[0],a.p[2]-b.p[2]);
    // Allow a seam only at a flight's landing. Also check each half of the step.
    const seam = a.flight!==b.flight ? .0625 : .012;
    return rise <= slope*run+seam || ((a.stair || b.stair) && rise<=.35);
  }
  function connect(a: Vertex,b: Vertex) {
    if (!passes(a,b)) return false;
    const x=(a.p[0]+b.p[0])/2, z=(a.p[2]+b.p[2])/2;
    return probe(x,z).layers.some(l=>{
      const m: Vertex = {p:[x,l.y,z],stair:l.stair,flight:l.flight,neighbours:[]};
      return passes(a,m) && passes(m,b);
    });
  }
  function build() {
    if (cells.length) return;
    for (let z=-nz; z<=nz; z++) for (let x=-nx; x<=nx; x++) {
      const px = x*step, pz = z*step;
      const cell = cells[index(x,z)] = probe(px,pz).layers.map(l=>
        vertices.push({p:[px,l.y,pz],stair:l.stair,flight:l.flight,neighbours:[]})-1);
      const left = x>-nx ? cells[index(x-1,z)] : [];
      const above = z>-nz ? cells[index(x,z-1)] : [];
      for (const i of cell) {
        const a = vertices[i];
        for (const j of [...left,...above]) {
          if (connect(a,vertices[j])) {
            a.neighbours.push(j);
            vertices[j].neighbours.push(i);
          }
        }
      }
    }
    // At each section along X or Z find contiguous spans of walkable centres.
    // Stacked floors sharing XZ cannot be in the same span without a walkable link.
    for (const axis of axes) {
      const ids = new Int32Array(vertices.length).fill(-1);
      spanIds.set(axis,ids);
      for (const [i,v] of vertices.entries()) {
        if (ids[i] !== -1) continue;
        const row = [i];
        const id = spans.push({axis, vertices: row})-1;
        ids[i] = id;
        for (const k of row) for (const j of vertices[k].neighbours) {
          if (ids[j] !== -1 || vertices[j].p[axis] !== v.p[axis]) continue;
          ids[j] = id;
          row.push(j);
        }
      }
    }
    // A diagonal needs both orthogonal ways around its corner on the same layers.
    for (let z=-nz+1; z<=nz; z++) for (let x=-nx+1; x<=nx; x++) {
      const a=cells[index(x-1,z-1)], b=cells[index(x,z-1)], c=cells[index(x-1,z)], d=cells[index(x,z)];
      const diagonal = (p:number[],q:number[],r:number[],s:number[]) => {
        for (const i of p) for (const j of q) {
          const both = (k:number)=>vertices[i].neighbours.includes(k) && vertices[j].neighbours.includes(k);
          if (!r.some(both) || !s.some(both) || !passes(vertices[i],vertices[j])) continue;
          vertices[i].neighbours.push(j);
          vertices[j].neighbours.push(i);
        }
      };
      diagonal(a,d,b,c);
      diagonal(b,c,a,d);
    }
  }
  function seeds(point: Vertex) {
    const [x,,z] = point.p;
    const cx=Math.round(x/step), cz=Math.round(z/step), result:Seed[]=[];
    for (let j=Math.max(-nz,cz-1);j<=Math.min(cz+1,nz);j++)
      for (let i=Math.max(-nx,cx-1);i<=Math.min(cx+1,nx);i++)
        for (const id of cells[index(i,j)]) {
          const cost=dist(point.p,vertices[id].p);
          if (cost<=step*1.5 && connect(point,vertices[id])) result.push({id,cost});
        }
    return result;
  }
  // Parity across a span removes backtracking and sub-metre shifts in the same hall.
  function signature(path:number[], a:Vec3, b:Vec3) {
    const odd=new Set<number>();
    for (let i=1;i<path.length;i++) for (const axis of axes) {
      const u=path[i-1],v=path[i];
      const x=vertices[u].p[axis], y=vertices[v].p[axis];
      if (x===y) continue;
      const plane=(x+y)/2;
      if (Math.abs(plane-a[axis])<step || Math.abs(plane-b[axis])<step) continue;
      const id=spanIds.get(axis)![x<y?u:v];
      if (!odd.delete(id)) odd.add(id);
    }
    return [...odd].sort((a,b)=>a-b).join('/');
  }
  // Compare actual supporting surfaces along the displayed walks. A nearby
  // bridge or two separated touches of the same ramp are not a shared climb.
  function sharedClimb(routes: WalkRoute[]): WalkResult['sharedFlight'] {
    if (routes.length < 2) return;
    type Climb = {id:string; low:number; high:number; path:Vec3[]};
    const climbs = routes.map(route=>{
      const segments: Climb[] = [];
      let last: Climb | undefined;
      for (const p of route.path) {
        const [x,y,z]=p;
        const id=probe(x,z,true).layers.find(l=>l.flight && Math.abs(l.y-y)<.001)?.id;
        if (!id) { last=undefined; continue; }
        if (last?.id!==id) {
          last={id,low:y,high:y,path:[]};
          segments.push(last);
        }
        last.low=Math.min(last.low,y);
        last.high=Math.max(last.high,y);
        last.path.push(p);
      }
      return segments.filter(s=>s.high-s.low>=2*radius);
    });
    for (const first of climbs[0]) {
      const common=climbs.map(group=>group.find(s=>s.id===first.id));
      if (!common.every((s): s is Climb=>s!==undefined)) continue;
      const low=Math.max(...common.map(s=>s.low)), high=Math.min(...common.map(s=>s.high));
      if (high-low<2*radius) continue;
      const mid=(low+high)/2;
      const at=first.path.reduce((a,b)=>Math.abs(a[1]-mid)<Math.abs(b[1]-mid)?a:b);
      const kind=map.objects.find(o=>o.id===first.id)?.foundation?.top==='steps'?'stairs':'ramp';
      return {at,kind};
    }
  }

  function search(a: Vec3,b: Vec3): WalkResult {
    const unknown=(reason:string):WalkResult=>({state:'unknown',reason,routes:[]});
    if (stride*(2*nz+1)>100000) return unknown('地图超出 0.4 米采样预算');
    const ends:Vertex[]=[];
    for (const p of [a,b]) {
      const test=probe(p[0],p[2],true);
      const match=test.layers.find(l=>Math.abs(l.y-p[1])<.025);
      if (!match) return {state:'blocked',reason:(ends.length?'B':'A')+' 点'+(test.layers.length?'所选楼层无落脚面':test.reason),routes:[]};
      ends.push({p,stair:match.stair,flight:match.flight,neighbours:[]});
    }
    if (dist(a,b)<.01) return unknown('请选择不同的起点和终点');
    build();
    const from=distances(vertices,seeds(ends[0])), to=distances(vertices,seeds(ends[1]));
    const via=(i:number)=>from.cost[i]+to.cost[i];
    const passesBySlice = new Map<string, Crossing[]>();
    const pivots: number[]=[];
    let best = -1;
    for (const span of spans) {
      let j=-1;
      for (const i of span.vertices) if (Number.isFinite(via(i)) && (j<0 || via(i)<via(j))) j=i;
      if (j<0) continue;
      if (best<0 || via(j)<via(best)) best=j;
      const k=span.axis+':'+vertices[j].p[span.axis];
      const list=passesBySlice.get(k) ?? [];
      list.push(span);
      passesBySlice.set(k,list);
      pivots.push(j);
    }
    if (best<0) return unknown('采样层没有连通。窄口、陡坡、跳落或缺少可识别的楼面需要实走确认');
    const keys = new Set<string>();
    const choices: WalkRoute[] = [];
    const chain = (i:number, prev:Int32Array) => {
      const row:number[]=[];
      for (; i!==-1; i=prev[i]) row.push(i);
      return row;
    };
    for (const pivot of [...new Set(pivots)].sort((i,j)=>via(i)-via(j))) {
      const ids=[...chain(pivot,from.prev).reverse(),...chain(to.prev[pivot],to.prev)];
      if (new Set(ids).size!==ids.length) continue;
      const key=signature(ids,a,b);
      if (keys.has(key)) continue;
      keys.add(key);
      const path=[a,...ids.map(i=>vertices[i].p),b].filter((p,i,l)=>!i || dist(p,l[i-1])>1e-6);
      choices.push({path,length:via(pivot)});
    }
    // Keep the shortest route first. Prefer new stretches of floor over a fourth
    // shortcut on the same side of the map. Do not count micro-detours around props.
    if (!choices.length) return unknown('仅找到折返路径，请实走确认');
    const routes = [choices[0]];
    const covered = choices.map(r=>new Uint8Array(r.path.length));
    while (routes.length<4) {
      const last=routes.at(-1)!;
      let winner=-1, score=0;
      for (const [i,option] of choices.entries()) {
        if (routes.includes(option)) continue;
        let novel=0;
        for (const [j,p] of option.path.entries()) {
          if (covered[i][j]) continue;
          if (last.path.some(q=>(p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2 < (4*radius)**2)) covered[i][j]=1;
          else novel++;
        }
        const value=novel / option.path.length / option.length;
        if (value>score) { winner=i; score=value; }
      }
      if (winner<0) break;
      routes.push(choices[winner]);
    }
    // Every continuous walk between A and B must cross each separating section.
    // A unique narrow span is evidence about this sampled graph only.
    let bottleneck:WalkResult['bottleneck'];
    for (const list of passesBySlice.values()) {
      if (list.length!==1) continue;
      const [{axis,vertices:row}]=list, at=vertices[row[Math.floor(row.length/2)]].p;
      if (Math.min(a[axis],b[axis])+1>=at[axis] || Math.max(a[axis],b[axis])-1<=at[axis]) continue;
      const centreSpan=row.length*step;
      if (centreSpan<1.8 && centreSpan<(bottleneck?.centreSpan??Infinity)) bottleneck={at,centreSpan};
    }
    return {state:'candidate',routes,bottleneck,sharedFlight:sharedClimb(routes)};
  }
  return { layers, search };
}
