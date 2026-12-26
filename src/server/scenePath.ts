import { mapGuidePolyline, type MapGuide } from '../shared/mapGuide';

type Point=[number,number];
export type PathSpec={points?:Point[]; closed?:boolean; curve?:MapGuide['curve']; routeId?:string};
export type SpanSpec=PathSpec & {step?:number; count?:number; depth?:number; offset?:number};

export function pathSpans(guide:MapGuide, spec:SpanSpec) {
  const raw=mapGuidePolyline(guide,2048);
  // On straight runs preserve authored corners. Curves and explicit counts
  // are divided by travelled distance, independent of control point density.
  const step=Number.isFinite(spec.step)?Math.max(.25,spec.step!):4;
  const offset=Number.isFinite(spec.offset)?spec.offset!:0;
  const count=Number.isFinite(spec.count)?Math.round(spec.count!):0;
  const spans:{a:Point;b:Point;x:number;z:number;width:number;rotationY:number;normal:Point}[]=[];
  function divide(path:Point[]){
    const distances=[0];
    for(let i=1;i<path.length;i++)distances.push(distances[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]));
    const length=distances.at(-1)!;
    if(length<.01)return;
    const n=Math.min(512-spans.length,Math.max(guide.closed && path===raw ? 3:1,count || Math.round(length/step)));
    let k=1,a=path[0];
    for(let i=1;i<=n;i++){
      const at=length*i/n;
      while(k<path.length-1 && distances[k]<=at)k++;
      const u=(at-distances[k-1])/Math.max(1e-9,distances[k]-distances[k-1]);
      const b:Point=i===n?path.at(-1)!:[path[k-1][0]*(1-u)+path[k][0]*u,path[k-1][1]*(1-u)+path[k][1]*u];
      const dx=b[0]-a[0],dz=b[1]-a[1],width=Math.hypot(dx,dz);
      if(width>.01){
        const normal:Point=[-dz/width,dx/width];
        spans.push({a,b,x:(a[0]+b[0])/2+offset*normal[0],z:(a[1]+b[1])/2+offset*normal[1],
          width,rotationY:-Math.atan2(dz,dx),normal});
      }
      a=b;
    }
  }
  if(!count && guide.curve==='polyline') {
    for(let i=1;i<raw.length && spans.length<512;i++)divide([raw[i-1],raw[i]]);
  }else divide(raw);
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
