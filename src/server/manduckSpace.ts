import type { EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { ManduckPlan, ManduckZone } from '../shared/manduckPlan';
import { regionContains } from '../shared/mapDesignRelations';
import { roomContainsPoint } from '../shared/roomOutline';
import type { FloorBox } from './manduckFurnish';

type Point = [number,number];
type Room = NonNullable<EditableMap['room']>;
type Link = NonNullable<ManduckPlan['links']>[number];

interface Span extends Link {
  alongX: boolean;
  start: number;
  end: number;
  axis: number;
  facing: number;
  gap: number;
}
export interface ManduckSpace {
  zones: Map<string,ManduckZone>;
  routeStarts: Map<string,string>;
  links: Span[];
  notes: string[];
  brief: string;
}

// A boundary is an overlapping run of two parallel edges, never a diagonal
// between district centres. "facing" points from the first zone to the second.
function boundary(a: ManduckZone, b: ManduckZone, edge: Link['edge']): Span | undefined {
  if (Math.abs(a.y-b.y) > .15) return;
  for (const alongX of [true,false]) {
    const u = alongX ? 'x' : 'z', v = alongX ? 'z' : 'x';
    const w = alongX ? 'width' : 'depth', d = alongX ? 'depth' : 'width';
    const start = Math.max(a[u]-a[w]/2, b[u]-b[w]/2);
    const end = Math.min(a[u]+a[w]/2, b[u]+b[w]/2);
    const gap = Math.abs(a[v]-b[v])-(a[d]+b[d])/2;
    if (gap < -.5 || end-start < 2 || !Math.sign(a[v]-b[v])) continue;
    const facing = Math.sign(b[v]-a[v]);
    return {a:a.id,b:b.id,edge,alongX,start,end,gap,facing,axis:a[v]+facing*(a[d]+gap)/2};
  }
}

// The adjacent customer area can be offset enough that its centre would
// turn a whole service row sideways. Use the normal of the common edge.
export function serviceTarget(a:ManduckZone,b:ManduckZone):Point {
  const edge=boundary(a,b,'open');
  if (!edge || edge.gap>2) return [b.x,b.z];
  return edge.alongX ? [a.x,b.z] : [b.x,a.z];
}

/** Work on copies. Neither implicit route anchors nor authored centres move. */
export function compileManduckSpace(plan:ManduckPlan, mode:EditableMap['sceneMode']): ManduckSpace {
  const zones = new Map(plan.zones.map(z => [z.id,{...z}]));
  const outdoor = mode === 'outdoor';
  const routeStarts = new Map(plan.routes.map(route => [route.id,route.from]));
  const links:Span[] = [], notes:string[] = [], hints:string[] = [];
  if (mode === 'mixed') return {zones,routeStarts,links,notes,brief:''};
  const requested = [...(plan.links ?? [])];
  const free = (z:ManduckZone) => !plan.clear?.includes(z.id) && z.cover > 0;
  if (outdoor) {
    // Also catch old plans with conspicuous parallel strips but no named link.
    for (const [i,a] of plan.zones.entries()) for (const b of plan.zones.slice(i+1)) {
      if (!requested.some(l=>l.a===a.id&&l.b===b.id || l.a===b.id&&l.b===a.id))
        requested.push({a:a.id,b:b.id,edge:'open'});
    }
  }
  for (const [index,l] of requested.entries()) {
    const a=plan.zones.find(z=>z.id===l.a), b=plan.zones.find(z=>z.id===l.b);
    if (!a || !b || a===b) continue;
    const span = boundary(a,b,l.edge);
    if (!span || span.gap > (outdoor?6:2)) {
      if (index < (plan.links?.length ?? 0)) notes.push(a.name+' 与 '+b.name+' 没有可衔接的同层邻边，保留原分区。');
      continue;
    }
    const {alongX,start,end,gap,axis,facing}=span;
    if (!outdoor) {
      links.push(span);
      hints.push(l.a+'→'+l.b+' '+l.edge+' '+(alongX?'Z':'X')+'≈'+axis.toFixed(1)+' 可用边长'+(end-start).toFixed(1));
      continue;
    }
    if (!free(a)||!free(b)) continue;
    if (gap<=.01) {
      // A shared frontage is useful even when no gap needs reclaiming.
      // Do not create a portal on every coincident pair of zone bounds.
      if (index < (plan.links?.length ?? 0) && l.edge==='open') {
        links.push(span);
        hints.push(a.id+'↔'+b.id+' 共享前场 '+(alongX?'Z':'X')+'≈'+axis.toFixed(1)+
          '，'+(alongX?'X':'Z')+' 范围 '+start.toFixed(1)+' 到 '+end.toFixed(1));
      }
      continue;
    }
    const u=alongX?'x':'z', v=alongX?'z':'x';
    const w=alongX?'width':'depth', d=alongX?'depth':'width';
    if (end-start < Math.max(a[w],b[w])*.65 || gap > .5*Math.min(a[d],b[d])) continue;
    const za=zones.get(a.id)!, zb=zones.get(b.id)!;
    // Expanding a whole side must not cross a third district, including an
    // intentional lane or lake. Real shoreline and grade checks run at placement.
    const lo=Math.min(za[u]-za[w]/2,zb[u]-zb[w]/2), hi=Math.max(za[u]+za[w]/2,zb[u]+zb[w]/2);
    if ([...zones.values()].some(z=>z!==za&&z!==zb && Math.abs(z.y-a.y)<=.15 &&
      z[u]+z[w]/2>lo && z[u]-z[w]/2<hi && Math.abs(z[v]-axis)<(z[d]+gap)/2)) continue;
    if (Math.abs(za[v]+facing*za[d]/2-axis+facing*gap/2)>.01 ||
      Math.abs(zb[v]-facing*zb[d]/2-axis-facing*gap/2)>.01) continue;
    for (const [z,s] of [[za,facing],[zb,-facing]] as const) {
      z[v]+=s*gap/4;
      z[d]+=gap/2;
    }
    links.push(span);
    hints.push(a.id+'↔'+b.id+' '+(alongX?'Z':'X')+'≈'+axis.toFixed(1));
  }
  const prefix=outdoor?'相邻区布置范围相接，沿共同边过渡，保留水系和坡面。':
    '共享口由工具按路线留出，door/screen 前区用 items 或 backs 提供直立 role-screen 设施，不要再手排隔断。';
  return {zones,routeStarts,links,notes,brief:hints.length?prefix+hints.join('；'):''};
}

/** Ignore only the initial, proven upper-floor run of a route. Re-entering a
 * deck's projection after a descent is insufficient evidence to skip a segment.
 * Ceiling clearance is still checked against each actual partition's height. */
export function groundPortalLine(space: ManduckSpace, id: string, line: Point[], bodies: FloorBox[], floor: number) {
  const from = space.zones.get(space.routeStarts.get(id) ?? '');
  if (!from || from.y < floor + MANDUCK_STANDING.height) return line;
  const decks = bodies.flatMap(b => b.deck && Math.abs(b.deck.top - from.y) <= .15 &&
    b.ceiling !== undefined && b.ceiling >= floor + MANDUCK_STANDING.height ? [b.deck.outline] : []);
  if (!decks.length) return line;
  const inside = ([x,z]: Point) => Math.abs(x-from.x) <= from.width/2 && Math.abs(z-from.z) <= from.depth/2;
  const side = (a:Point, b:Point, p:Point) => (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]);
  const supported = (a:Point,b:Point) => inside(a) && inside(b) && decks.some(points => {
    const region = {kind:'polygon' as const, points};
    if (!regionContains(region,...a) || !regionContains(region,...b)) return false;
    // Endpoints on different sides of a notch can both be on the floor.
    return !points.some((c,i) => {
      const d = points[(i+1)%points.length];
      return side(a,b,c)*side(a,b,d) <= 0 && side(c,d,a)*side(c,d,b) <= 0;
    });
  });
  let start = 0;
  while (start + 1 < line.length && supported(line[start],line[start+1])) start++;
  return line.slice(start);
}

export function openingsFor(space: ManduckSpace, zone: ManduckZone, lanes:{line:Point[];radius:number}[]) {
  return space.links.filter(l=>l.a===zone.id || l.b===zone.id).map(l=>{
    const {alongX,axis,start,end}=l;
    const u=alongX?0:1,v=alongX?1:0;
    let center=start+(end-start)*(l.edge==='screen'?.3:.5), radius=1;
    let best=Infinity;
    // Align with real crossings. Other crossings remain protected as guides.
    for(const lane of lanes) for(let i=1;i<lane.line.length;i++){
      const a=lane.line[i-1], b=lane.line[i];
      if (a[v]===b[v]) continue;
      const t=(axis-a[v])/(b[v]-a[v]);
      const x=a[u]+t*(b[u]-a[u]);
      if (t<0||t>1||x<start||x>end) continue;
      // A corner crossing still owns its guide clearance, but cannot centre a
      // complete passage here. Door jambs also need a legal 1 m panel + gap.
      const margin = Math.max(1,lane.radius) + (l.edge === 'door' ? 1.24 : 0);
      if (Math.min(x-start,end-x) < margin) continue;
      const distance=Math.abs(x-(start+end)/2);
      if (distance<best) {center=x;radius=Math.max(1,lane.radius);best=distance}
    }
    radius = Math.min(radius, (end - start) / 2);
    center = Math.min(end - radius, Math.max(start + radius, center));
    const half=1.15+Math.max(0,l.gap)/2;
    const opening=alongX?{x:center,z:axis,dx:radius,dz:half}:{x:axis,z:center,dx:half,dz:radius};
    return {...l,center,radius,opening};
  });
}

// Prefer one medium fixture near each side of a real exchange. Once its
// own side is served, another row gets no benefit for crowding the opening.
export function handoffScore(zone:ManduckZone, links:ReturnType<typeof openingsFor>, candidate:FloorBox,
  occupied:FloorBox[]) {
  let score=0;
  for(const {edge,alongX,axis,center} of links){
    if(edge!=='open') continue;
    const v=alongX?'z':'x',u=alongX?'x':'z';
    const side=Math.sign(zone[v]-axis);
    const distance=(p:FloorBox)=>Math.hypot(Math.max(0,Math.abs(p[u]-center)-(alongX?p.dx:p.dz)),
      Math.max(0,Math.abs(p[v]-axis)-(alongX?p.dz:p.dx)));
    const d=distance(candidate);
    if (d>=4 || candidate.dx*candidate.dz<.4 || (candidate[v]-axis)*side<=0) continue;
    const nearby=occupied.filter(p=>!p.access && !p.crown && !p.deck && p.ceiling===undefined &&
      p.dx*p.dz>=.4 && distance(p)<4);
    if(nearby.some(p=>(p[v]-axis)*side>0)) continue;
    // Two facilities reached from one landing are worth more than two
    // unrelated counters at opposite ends of a long boundary.
    const across=nearby.some(p=>(p[v]-axis)*side<0 &&
      Math.abs(p[u]-candidate[u])<(alongX?p.dx+candidate.dx:p.dz+candidate.dz)+1.5);
    score=Math.max(score,Math.min(6,(4-d)*3)+(across?4:0));
  }
  return score;
}

/** Compare placements that already passed collision and door clearance. A tall
 * cabinet in front of a low window loses daylight. A low stool can stay there. */
export function indoorFrontage(room:Room) {
  const [x,,z]=room.position, [width,,depth]=room.size;
  const windows=room.openings.filter(o=>o.kind==='window').map(o=>{
    const along=o.wall==='north'||o.wall==='south';
    const dir=o.wall==='north'||o.wall==='west'?-1:1;
    return {
      x:x+(along ? o.offset : dir*width/2), z:z+(along ? dir*depth/2 : o.offset),
      dx:along ? o.width/2 : 1.5, dz:along ? 1.5 : o.width/2, sill:o.bottom
    };
  });
  return (b:FloorBox,height:number)=>{
    const wall=Math.min(width/2-Math.abs(x-b.x)-b.dx,depth/2-Math.abs(z-b.z)-b.dz);
    const shades=windows.some(w=>height>w.sill+.15 && Math.abs(w.x-b.x)<b.dx+w.dx && Math.abs(w.z-b.z)<b.dz+w.dz);
    return Math.min(0,wall-1.6)*1.5-(shades ? 4 : 0);
  };
}

/** Incremental floor-level check. Keep previously connected entrances and
 * access points reachable. Rejected groups leave the flood grid unchanged. */
export function preserveRoomAccess(room:Room, physical:FloorBox[], anchors:Point[], work:FloorBox[]) {
  const [cx,y,cz]=room.position;
  const [w,,d]=room.size;
  const {radius,height}=MANDUCK_STANDING;
  const step=Math.max(.22,w/192,d/192);
  const cols=Math.ceil(w/step)+2, rows=Math.ceil(d/step)+2;
  const x0=cx-w/2-step/2, z0=cz-d/2-step/2;
  const blocked=new Uint8Array(rows*cols);
  const queue=new Int32Array(blocked.length), seen=new Uint8Array(blocked.length);
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
    const x=x0+i*step, z=z0+j*step;
    if (Math.abs(x-cx)>w/2-room.wallThickness-radius || Math.abs(z-cz)>d/2-room.wallThickness-radius ||
        (room.cuts?.length&&!roomContainsPoint(room,x,z,radius))) blocked[j*cols+i]=1;
  }
  const changes:number[]=[];
  const block=({x,z,dx,dz,ceiling}:FloorBox)=>{
    if (ceiling!==undefined&&ceiling>=y+height) return;
    const i0=Math.max(0,Math.ceil((x-dx-radius-x0)/step)),i1=Math.min(cols-1,Math.floor((x+dx+radius-x0)/step));
    const j0=Math.max(0,Math.ceil((z-dz-radius-z0)/step)),j1=Math.min(rows-1,Math.floor((z+dz+radius-z0)/step));
    for (let j=j0;j<=j1;j++) for (let i=i0;i<=i1;i++) {
      const cell=j*cols+i;
      if (!blocked[cell]) {blocked[cell]=1;changes.push(cell)}
    }
  };
  physical.forEach(block);
  const flood=(root:number)=>{
    seen.fill(0);
    if (root < 0 || blocked[root]) return;
    let end=1;
    queue[0]=root;
    seen[root]=1;
    const visit=(i:number)=>{
      if (!blocked[i]&&!seen[i]) {seen[i]=1;queue[end++]=i}
    };
    for(let n=0;n<end;n++) {
      const i=queue[n];
      visit(i-1);visit(i+1);visit(i-cols);visit(i+cols);
    }
  };
  const cell=(x:number,z:number)=>{
    const i=Math.round((x-x0)/step),j=Math.round((z-z0)/step);
    return i>0&&i<cols-1&&j>0&&j<rows-1 ? j*cols+i : -1;
  };
  const goals:number[]=[];
  for(const door of room.openings) if(door.kind==='door' && door.bottom<=.35) {
    const south=door.wall==='north'||door.wall==='south';
    const sign=door.wall==='north'||door.wall==='west'?-1:1;
    const inset=room.wallThickness+1;
    goals.push(cell(cx+(south?door.offset:sign*(w/2-inset)),cz+(south?sign*(d/2-inset):door.offset)));
  }
  goals.push(...anchors.map(([x,z])=>cell(x,z)),...work.map(b=>cell(b.x,b.z)));
  const origin=goals.find(i=>i>=0&&!blocked[i]);
  if (origin!==undefined) flood(origin);
  const targets=goals.filter(i=>seen[i]);
  let attempts=0;
  return (bodies:FloorBox[],uses:FloorBox[]=[]):boolean=>{
    if (++attempts>160) return false;
    changes.length=0;
    bodies.forEach(block);
    const added=uses.map(b=>cell(b.x,b.z));
    const root=targets[0]??added[0];
    if (root===undefined) return true;
    flood(root);
    if (targets.some(i=>!seen[i])||added.some(i=>!seen[i])) {
      for(const i of changes) blocked[i]=0;
      return false;
    }
    targets.push(...added);
    return true;
  };
}
