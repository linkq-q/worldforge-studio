import * as THREE from 'three';
import type { ProceduralRug } from '../shared/interiorArtDirection';

type Point = [number,number];

function mix(a:string,b:string,amount:number):string {
  const channels=[1,3,5].map(i=>Math.round(
    parseInt(a.slice(i,i+2),16)*(1-amount)+parseInt(b.slice(i,i+2),16)*amount));
  return 'rgb('+channels.join(',')+')';
}

/** Draw in short-edge units. Long runners gain bays, never stretched rosettes.
 * CircleGeometry has a square UV envelope regardless of its requested bounds. */
export function ornamentedRugTexture(rug:ProceduralRug, width:number, depth:number, random:()=>number) {
  const round = rug.shape==='round';
  const short = Math.min(width,depth);
  const ratio = round ? 1 : Math.max(width,depth)/short;
  const pixels = Math.min(Math.max(short*132,768), 1536/ratio, 1152/Math.sqrt(ratio));
  const tall = !round && depth>width;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(96,Math.round(pixels*(tall ? 1 : ratio)));
  canvas.height = Math.max(96,Math.round(pixels*(tall ? ratio : 1)));
  const context=canvas.getContext('2d');
  if (context) {
    const ctx=context;
    const [field,trim,accent=trim] = rug.palette;
    const shadow=mix(field,'#130e1b',.36);
    const low=mix(field,trim,.36), quiet=mix(field,trim,.15);
    const pale=mix(accent,'#fff7db',.23);
    const half=500*ratio;
    ctx.fillStyle=field;
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.save();
    ctx.translate(canvas.width/2,canvas.height/2);
    if (tall) ctx.rotate(Math.PI/2);
    ctx.scale((tall?canvas.height:canvas.width)/(2*half),(tall?canvas.width:canvas.height)/1000);
    ctx.lineJoin='round';

    const around=(count:number,draw:(index:number)=>void)=>{
      ctx.save();
      for(let i=0;i<count;i++){draw(i);ctx.rotate(Math.PI*2/count)}
      ctx.restore();
    };
    const stroke=(color:string,weight:number)=>{
      ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.stroke();
    };
    const poly=(pts:Point[],color:string,weight=0)=>{
      ctx.beginPath();
      for(const [x,y] of pts) ctx.lineTo(x,y);
      if (weight) stroke(color,weight);
      else {ctx.fillStyle=color;ctx.fill()}
    };
    const line=(inset:number,color:string,weight:number)=>{
      ctx.beginPath();
      if(round) ctx.arc(0,0,500-inset,0,2*Math.PI);
      else ctx.rect(inset-half,inset-500,2*(half-inset),2*(500-inset));
      stroke(color,weight);
    };
    const disc=(r:number,color:string,weight=0)=>{
      ctx.beginPath();ctx.arc(0,0,r,0,2*Math.PI);
      if(weight) stroke(color,weight);
      else {ctx.fillStyle=color;ctx.fill()}
    };
    const diamond=(x:number,y:number,r:number,color:string)=>{
      poly([[x,y-r],[x+r,y],[x,y+r],[x-r,y]],color);
    };
    // Bound edges, a broad darker guard and a fine running stitch.
    line(36,shadow,72);
    line(8,trim,8);
    line(39,low,28);
    line(22,trim,4);
    line(56,trim,5);
    line(71,accent,6);
    line(87,low,3);
    ctx.setLineDash(rug.pattern==='inlay' ? [16,8,4,8] : [5,9]);
    line(39,accent,rug.pattern==='inlay' ? 8 : 5);
    ctx.setLineDash([]);

    function compass() {
      disc(165,quiet);disc(165,low,4);disc(151,trim,6);disc(140,accent,2);
      around(32,i=>poly([[0,-128],[0,i%4?-137:-148]],trim,i%4?3:6));
      around(8,i=>{
        const r=i%2 ? 133 : 218;
        poly([[0,-r],[-32,-30],[0,0]],accent);
        poly([[0,-r],[32,-30],[0,0]],trim);
        poly([[0,-r],[0,-40]],field,3);
      });
      disc(33,shadow);disc(28,trim,4);diamond(0,0,17,pale);
    }

    // A split ginkgo fan, with veins running down into its stem.
    function leaf(tone:string) {
      ctx.beginPath();
      ctx.moveTo(0,0);
      ctx.bezierCurveTo(-12,-36,-22,-50,-46,-64);
      ctx.bezierCurveTo(-39,-80,-20,-91,-6,-91);
      ctx.lineTo(0,-77);ctx.lineTo(6,-91);
      ctx.bezierCurveTo(20,-91,39,-80,46,-64);
      ctx.bezierCurveTo(22,-50,12,-36,0,0);
      ctx.fillStyle=tone;ctx.fill();
      for (const s of [-1,1]) {
        ctx.beginPath();ctx.moveTo(0,-12);ctx.quadraticCurveTo(s*7,-48,s*24,-76);stroke(field,2.7);
      }
    }
    function blossom() {
      ctx.scale(1.1,1.1);
      disc(163,quiet);disc(164,low,4);
      around(8,i=>{
        ctx.save();ctx.translate(0,-53);leaf(i%2 ? trim : accent);ctx.restore();
        ctx.save();ctx.rotate(Math.PI/8);
        poly([[0,-60],[0,-171]],low,4);
        diamond(0,-181,11,trim);diamond(0,-206,5,pale);
        ctx.restore();
        diamond(0,-39,10,trim);
      });
      disc(21,trim);disc(13,shadow);disc(6,pale);
    }
    function inlay() {
      around(4,()=>{
        const stair:Point[]=[[0,-179],[40,-179],[40,-133],[86,-133],[86,-86],[133,-86],[133,-40],[179,-40],[179,0]];
        poly(stair,low,12);
        ctx.save();ctx.scale(.78,.78);poly(stair,trim,7);ctx.restore();
        diamond(0,-213,12,accent);
      });
      diamond(0,0,85,low);diamond(0,0,65,field);diamond(0,0,29,trim);diamond(0,0,14,field);
    }
    const motif = rug.pattern==='compass' ? compass : rug.pattern==='blossom' ? blossom : inlay;
    const bays = rug.shape==='runner' ? Math.max(1,Math.min(7,Math.floor(ratio))) : 1;
    for(let i=0;i<bays;i++) {
      const size=round ? 1.25 : bays>1 ? .85 : 1;
      ctx.save();ctx.translate(((i+.5)/bays-.5)*2*half,0);ctx.scale(size,size);
      motif();ctx.restore();
    }

    function spray() {
      if(rug.pattern==='blossom') {
        for (const i of [-1,1,0]) {
          ctx.save();ctx.rotate(i*.86);const size=i ? .66 : 1;ctx.scale(size,size);leaf(i?trim:accent);ctx.restore();
        }
        diamond(0,0,7,pale);
      } else if(rug.pattern==='compass') {
        poly([[0,-92],[-14,-17],[0,3],[14,-17]],accent);
        poly([[0,-92],[0,-4],[14,-17]],trim);
        for(const s of [-1,1]) diamond(s*29,-36,10,trim);
      } else {
        poly([[-65,-5],[-40,-30],[-40,-46],[-24,-46],[0,-70],[24,-46],[40,-46],[40,-30],[65,-5]],trim,8);
        diamond(0,-31,11,accent);
      }
    }
    if(round) {
      around(12,i=>{
        ctx.save();ctx.translate(0,-402);ctx.rotate(Math.PI);
        if(i%2===1){ctx.scale(.64,.64)}
        spray();ctx.restore();
      });
    } else {
      for(const sx of [-1,1]) for(const sy of [-1,1]) {
        ctx.save();ctx.scale(sx,sy);ctx.translate(half-87,413);
        if (rug.pattern==='blossom') {
          ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,142,Math.PI,Math.PI*1.5);ctx.fillStyle=quiet;ctx.fill();
          for(const r of [142,159]) {
            ctx.beginPath();ctx.arc(0,0,r,Math.PI,Math.PI*1.5);stroke(r===142 ? trim : low,5);
          }
          diamond(-115,-115,10,accent);
          ctx.translate(-35,-35);ctx.rotate(-Math.PI/4);ctx.scale(.91,.91);
          spray();
        } else {
          const corner: Point[] = rug.pattern==='compass'
            ? [[0,-183],[-29,-183],[-29,-132],[-132,-29],[-183,-29],[-183,0]]
            : [[0,-185],[-40,-185],[-40,-132],[-82,-132],[-82,-82],[-132,-82],[-132,-40],[-185,-40],[-185,0]];
          poly([...corner,[0,0]],quiet);poly(corner,trim,6);
          diamond(-29,-29,14,accent);
          ctx.translate(-97,-97);ctx.rotate(-Math.PI/4);spray();
        }
        ctx.restore();
      }
      for(const sy of [-1,1]) {
        ctx.save();ctx.scale(1,sy);ctx.translate(0,403);
        poly([[-154,0],[-72,0],[-49,-23],[49,-23],[72,0],[154,0]],trim,5);
        for(const x of [-86,86])diamond(x,0,10,accent);
        diamond(0,-24,17,accent);diamond(0,-24,8,field);
        ctx.restore();
      }
    }
    ctx.restore();
    // Low-contrast warp and weft. Avoid additional geometry or a second map.
    for(let i=0;i<canvas.height;i+=3) {
      ctx.globalAlpha=.027+random()*.036;
      ctx.fillStyle=random()>.45 ? pale : shadow;
      ctx.fillRect(0,i,canvas.width,1);
    }
    ctx.globalAlpha=.07;
    ctx.fillStyle=shadow;
    for(let i=0;i<canvas.width;i+=3)ctx.fillRect(i,0,1,canvas.height);
    ctx.globalAlpha=1;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
