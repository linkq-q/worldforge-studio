import { mapGuidePolyline, type MapGuide } from '../shared/mapGuide';

type Point=[number,number];
export type PathSpec={points?:Point[]; closed?:boolean; curve?:MapGuide['curve']; routeId?:string};
export type SpanSpec=PathSpec & {step?:number; followGround?:boolean; count?:number; depth?:number; offset?:number};

export function pathSpans(guide:MapGuide, spec:SpanSpec, ground?:(x:number,z:number)=>number) {
  const raw=mapGuidePolyline(guide,2048);
  // On straight runs preserve authored corners. Curves and explicit counts
  // are divided by travelled distance, independent of control point density.
  const step=Number.isFinite(spec.step)?Math.max(.25,spec.step!):4;
  const offset=Number.isFinite(spec.offset)?spec.offset!:0;
  const count=Number.isFinite(spec.count)?Math.round(spec.count!):0;
  const spans:{a:Point;b:Point;x:number;z:number;width:number;rotationY:number;low?:number;high?:number;normal:Point}[]=[];
  // Refine only along a grade or tight turn. A caller's explicit bay
  // count still wins, and adjacent parts retain exactly shared endpoints.
  const original:[Point,Point,Point][]=[];
  let extra=0;
  function split(a:Point,b:Point,mid:Point,depth:number){
    if(spans.length>=512)return;
    const dx=b[0]-a[0],dz=b[1]-a[1],width=Math.hypot(dx,dz);
    if(width<=.01)return;
    const normal:Point=[-dz/width,dx/width];
    const x=(a[0]+b[0])/2+offset*normal[0],z=(a[1]+b[1])/2+offset*normal[1];
    const piece={a,b,x,z,width,rotationY:-Math.atan2(dz,dx),normal};
    if(!spec.followGround || !ground){spans.push(piece);return;}
    const h=[ground(a[0],a[1]),ground(x,z),ground(b[0],b[1])];
    const low=Math.min(...h),high=Math.max(...h);
    const bend=Math.hypot(mid[0]-(a[0]+b[0])/2,mid[1]-(a[1]+b[1])/2);
    if(extra>0 && !count && width>=3.6 && depth<4 && (high-low>.65 || bend>.25)){
      extra--;
      const quarter=(p:Point):Point=>[(p[0]+mid[0])/2,(p[1]+mid[1])/2];
      split(a,mid,quarter(a),depth+1);split(mid,b,quarter(b),depth+1);
    }else spans.push({...piece,low,high});
  }
  function divide(path:Point[]){
    const distances=[0];
    for(let i=1;i<path.length;i++)distances.push(distances[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]));
    const length=distances.at(-1)!;
    if(length<.01)return;
    const n=Math.min(512-original.length,Math.max(guide.closed && path===raw ? 3:1,count || Math.round(length/step)));
    let k=1,a=path[0];
    for(let i=1;i<=n;i++){
      const pointAt=(at:number):Point=>{
        while(k<path.length-1 && distances[k]<=at)k++;
        const u=(at-distances[k-1])/Math.max(1e-9,distances[k]-distances[k-1]);
        return [path[k-1][0]*(1-u)+path[k][0]*u,path[k-1][1]*(1-u)+path[k][1]*u];
      };
      const mid=pointAt(length*(i-.5)/n);
      const b=i===n?path.at(-1)!:pointAt(length*i/n);
      original.push([a,b,mid]);
      a=b;
    }
  }
  if(!count && guide.curve==='polyline') {
    for(let i=1;i<raw.length && original.length<512;i++)divide([raw[i-1],raw[i]]);
  }else divide(raw);
  extra=512-original.length;
  for(const [a,b,mid] of original)split(a,b,mid,0);
  // For a bend the chord fits only the centre. Cover the outer corner
  // of the joint, bounded so a hairpin never produces a giant wall.
  const depth=spec.depth;
  if(depth && Number.isFinite(depth) && depth>0){
    for(let i=0;i<spans.length;i++){
      const piece=spans[i];
      const joint=(other:typeof piece|undefined)=>other?
        Math.min(.4,Math.abs(Math.tan((piece.rotationY-other.rotationY)/2))):0;
      const turn=Math.max(joint(spans[i-1]??(guide.closed?spans.at(-1):undefined)),
        joint(spans[i+1]??(guide.closed?spans[0]:undefined)));
      piece.width+=Math.min(piece.width*.26,turn*depth);
    }
  }
  return spans;
}

export type PaintSpec=PathSpec & {id:string;width:number;color:string;edge?:string;dash?:number};
export function paintTags(spec:PaintSpec) {
  const hex=(s?:string)=>typeof s==='string' && /^#?[a-f0-9]{6}$/i.test(s) ? s.replace('#','').toLowerCase():undefined;
  const ink=hex(spec.color),edge=hex(spec.edge);
  if(!ink)return [];
  const dash=Number.isFinite(spec.dash)?Math.min(800,Math.max(0,Math.round(100*spec.dash!))):0;
  return ['ink-'+ink,...(edge?['edge-'+edge]:[]),...(dash?['dash-'+dash]:[])];
}
