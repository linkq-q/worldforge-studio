import { inspectModelSpace, calculateModelVisualFrame, type Aabb } from '../shared/modelBounds';
import { displayReserve } from '../shared/displayReserve';
import type { Vec3 } from '../shared/protocol';

type Node = { id:string; parent?:string; name?:string; mesh?:unknown; transform?:unknown };
type Model = { name:string; nodes:Node[]; format?:number; type?:string };
type Input = { frame:Model; boards:string[]; goods:Model[] };
type Placement = Aabb & { name:string; board:string };
const span = (p:Aabb,i:number) => p.max[i]-p.min[i];
const xyz = (f:(k:number)=>number):Vec3 => [f(0),f(1),f(2)];
const touches = (a:Aabb,b:Aabb,pad:number) => a.min.every((x,i)=> x<b.max[i]+pad && a.max[i]+pad>b.min[i]);

function product(model:Model) {
  const {parts,localBounds:b}=inspectModelSpace(model);
  if (!b || !parts.length || parts.some(p=>!p.flatBoxTop) || !model.name || model.nodes.length>128) return;
  const [w,h,d]=xyz(k=>span(b,k));
  if (Math.min(w,h,d)<.025) return;
  // Compare normalised profiles, so changing the colour or the size
  // cannot turn two identical silhouettes into different products.
  const cells=new Set<number>();
  for (const p of parts) {
    const edge=(i:number,v:number)=>Math.round(16*(v-b.min[i])/span(b,i));
    for(let x=edge(0,p.min[0]);x<edge(0,p.max[0]);x++)
      for(let y=edge(1,p.min[1]);y<edge(1,p.max[1]);y++) cells.add(x+y*16);
  }
  return {model,w,h,d,cells,origin:calculateModelVisualFrame(model).rootOffset};
}
type Good=NonNullable<ReturnType<typeof product>>;
function similar(a:Good,b:Good) {
  if (a.model.name===b.model.name) return true;
  const ratio=a.w*b.h/(a.h*b.w);
  if (ratio<.75 || ratio>1.33) return false;
  let overlap=0;
  for (const p of a.cells) if (b.cells.has(p)) overlap++;
  return overlap>.84*(a.cells.size+b.cells.size-overlap);
}

// Offline only. Supply reviewed, upright, independent products and the load-bearing
// board IDs of an empty cabinet. This never reorganises a player's map.
export function arrangeShelfStock(
  {frame,boards,goods}:Input, seed:number, prior:ReadonlyMap<string,number>=new Map()
) {
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const geometry=inspectModelSpace(frame);
  const bounds=geometry.localBounds;
  const gap=displayReserve(geometry,[1,1,1],'inside');
  if (!bounds || !gap) throw Error('shelf_missing_disguise_volume');
  const levels=geometry.parts.filter(p=>p.flatBoxTop && p.nodeId && boards.includes(p.nodeId));
  if (!levels.length || levels.length!==boards.length) throw Error('shelf_missing_board');
  const reserve=levels.find(p=>Math.abs(p.max[1]+.004-gap.min[1])<.001 && gap.min[0]>=p.min[0] && gap.max[0]<=p.max[0]);
  if (reserve) {
    // Vary the position of the open bay as well as the objects around it.
    const choices=[gap];
    for(let i=0;i<16;i++) {
      const x=reserve.min[0]+(span(reserve,0)-1)*rand();
      const patch:Aabb={min:[x,gap.min[1],gap.min[2]],max:[x+1,gap.max[1],gap.max[2]]};
      if (!geometry.parts.some(q=>touches(patch,q,.002))) choices.push(patch);
    }
    const choice=choices[Math.floor(rand()*choices.length)];
    gap.min[0]=choice.min[0];
    gap.max[0]=choice.max[0];
  }
  const occupied:Aabb[]=[...geometry.parts,gap];
  const origin=calculateModelVisualFrame(frame).rootOffset;
  const nodes=frame.nodes.slice(),placed:Placement[]=[];
  const supply=goods.map(product).filter((p):p is Good=>!!p);
  const used:Good[]=[];
  const rows=levels.map(board=>{
    const floor=board.max[1];
    const ceiling=Math.min(bounds.max[1],...geometry.parts.filter(p=>
      p.min[1]>floor+.025 && span(p,0)>.5*span(board,0) &&
      span(p,2)>.3*span(board,2) && p.min[0]<board.max[0] && p.max[0]>board.min[0] &&
      p.max[2]>board.min[2] && p.min[2]<board.max[2]).map(p=>p.min[1]));
    return {board,floor,head:ceiling-floor,side:rand()<.5?1:-1,filled:0,count:0,coverage:.64+rand()*.09};
  }).sort((a,b)=>b.head-a.head);
  // Give each tier one well-proportioned group before filling the gaps.
  for (let pass=0;pass<8;pass++) for (const row of rows) {
    const {board,floor:y,head}=row;
    if (row.filled>=span(board,0)*row.coverage || row.count<pass) continue;
    const ideal=pass===0 ? .8+rand()*.095 : pass===1 ? .69+rand()*.14 : .45+rand()*.24;
    const options=supply.flatMap(p=>{
      if (used.some(q=>similar(p,q))) return [];
      const scale=Math.min(1.14,(head-.055)/p.h,(span(board,2)-.075)/p.d,Math.max(.89,head*(ideal+.06)/p.h));
      if(scale<.78) return [];
      const w=p.w*scale,h=p.h*scale,d=p.d*scale;
      const ratio=h/head;
      const score=2.1*Math.abs(ideal-ratio)+.15*Math.abs(1-scale)+.16*(prior.get(p.model.name)??0)
        -.16*Math.min(1,w)+rand()*.21;
      return [{p,w,h,d,scale,score}];
    }).sort((a,b)=>a.score-b.score);
    for (const {p,w,h,d,scale} of options) {
      const freeDepth=span(board,2)-d-.075;
      const edge=.05+rand()*.08;
      const l=board.min[0]+edge+w/2,r=board.max[0]-edge-w/2;
      const pad=.052+rand()*.065;
      const front=board.max[2]-.035-d/2;
      let x:number | undefined,z=front;
      // A lip or handle often projects just above the support. Try the space
      // behind the lip before giving up on the whole shelf. Keep stock visible.
      for (const setback of [rand()*.14,.2,.38]) {
        z=front-Math.min(setback,freeDepth);
        const offsets=occupied.filter(b=>b.max[1]>y+.001 && b.min[1]<y+h+.025 &&
          b.min[2]<z+d/2+.025 && b.max[2]>z-d/2-.025);
        const xs=[l,r,...offsets.flatMap(b=>[b.min[0]-w/2-pad,b.max[0]+w/2+pad])];
        x=xs.filter(v=>v>=l && v<=r && offsets.every(b=>v+w/2<b.min[0]-.026 || v-w/2>b.max[0]+.026))
          .sort((a,b)=>row.side*(a-b))[0];
        if (x!==undefined) break;
      }
      if(x===undefined) continue;
      const id='stock_'+(101+used.length);
      const pos=xyz(k=>[x,y,z][k]-origin[k]+p.origin[k]*scale);
      nodes.push({id,name:p.model.name,transform:{pos,scale:[scale,scale,scale]}});
      for(const n of p.model.nodes) nodes.push({...n,id:id+'_'+n.id,parent:n.parent?id+'_'+n.parent:id});
      const here={min:[x-w/2,y,z-d/2],max:[x+w/2,y+h,z+d/2],board:board.nodeId!,name:p.model.name} as Placement;
      occupied.push(here);
      placed.push(here);
      used.push(p);
      row.count++;
      row.filled+=w;
      if (pass===1 || rand()<.47) row.side*=-1;
      break;
    }
  }
  const model={...frame,nodes};
  const result=inspectModelSpace(model);
  if (!displayReserve(result,[1,1,1],'inside') || !result.localBounds ||
      bounds.min.some((v,i)=>Math.abs(result.localBounds!.min[i]-v)>.0001 ||
        Math.abs(result.localBounds!.max[i]-bounds.max[i])>.0001)) throw Error('shelf_envelope_changed');
  if (!placed.length || new Set(nodes.map(n=>n.id)).size!==nodes.length) throw Error('shelf_invalid_stock');
  return {model,placed};
}
