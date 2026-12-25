import { ISLAND_SAND, type SiteMaterial } from '../shared/manduckGround';

type Channel = 'bump'|'roughness'|undefined;
type Tile = { kind:'leaf'|'soil'|'paver'; color:[number,number,number]; rough:number; courses?:number };
const tiles:Record<Exclude<SiteMaterial, typeof ISLAND_SAND>,Tile> = {
  'site-shade':      {kind:'leaf', color:[139,174,108],rough:218},
  'site-bank':       {kind:'leaf', color:[128,165,128],rough:214},
  'site-meadow':     {kind:'leaf', color:[134,166,98],rough:211},
  'site-sand':       {kind:'soil', color:[215,173,110],rough:225},
  'site-ochre':      {kind:'soil', color:[196,141,87],rough:217},
  'site-terracotta': {kind:'paver',color:[166,104,79],rough:205,courses:24},
  'site-cinder':     {kind:'paver',color:[151,136,112],rough:204,courses:18},
  'site-flagstone':  {kind:'paver',color:[164,145,113],rough:207,courses:12},
  'site-clay':       {kind:'paver',color:[190,135,94],rough:211,courses:16}
};

// Same metre scale and strokes in all channels. No baked shadows or pixel noise.
export function sitePattern(ctx:CanvasRenderingContext2D,id:SiteMaterial,scale:[number,number],channel:Channel) {
  // The island relief is evaluated in metres in the sand shader. A flat
  // fallback here also keeps a previous pavement out of the height texture.
  if (id===ISLAND_SAND) return channel==='bump' ? '#808080' : channel==='roughness' ? '#ebebeb' : '#d8c291';
  const recipe=tiles[id], size=576, cell=document.createElement('canvas');
  cell.width=cell.height=size;
  const c=cell.getContext('2d');
  if(!c) return;
  let seed=317;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const color=(t:number,h=0)=>{
    const v=channel==='bump'?128+h:recipe.rough-Math.round(t*.6);
    return 'rgb('+(channel?[v,v,v]:recipe.color.map(x=>x+t)).join(',')+')';
  };
  c.fillStyle=color(0);
  c.fillRect(0,0,size,size);
  if(recipe.kind==='paver'){
    const h=size/recipe.courses!,w=h*2;
    for(let j=0;j<recipe.courses!;j++) for(let i=0;i<size/w;i++){
      const x=i*w-(j%2)*w/2,y=j*h,t=Math.round(random()*14)-7;
      const top=Math.round(random()*10)-5;
      for(const u of x<0?[x,x+size]:[x]){
        c.fillStyle=color(t,top); c.fillRect(u,y,w,h);
        c.fillStyle=color(t-16,-60);
        c.fillRect(u,y,w,1.2);c.fillRect(u,y,1.2,h);
        c.fillStyle=color(t+6,top+12);c.fillRect(u+1,y+1.2,w-2,.9);
      }
    }
  }
  // Small, broken leaf clusters or worn pebble chips. Wrap the entire
  // group so the repeat seam has exactly the same density as its middle.
  const leaf=recipe.kind==='leaf',soil=recipe.kind==='soil';
  for(let i=0;i<(leaf?225:soil?310:105);i++){
    const broad=i<44 && (leaf||soil);
    const x=random()*size,y=random()*size,n=broad?5:leaf?3:2;
    const tint=random()<.47?-1:1;
    for(let j=0;j<n;j++){
      const s=broad?13+random()*21:leaf?3+random()*5:2+random()*4;
      const u=x+random()*s*2,v=y+random()*s*1.6;
      c.fillStyle=color(tint*Math.round((broad?3:leaf?13:soil?15:5)*(.6+random()*.65)),broad?0:Math.round(s*4));
      const w=s*(leaf?.7:1.4),h=s*(leaf?1:.7);
      for(const a of u+w>size?[u,u-size]:[u])for(const b of v+h>size?[v,v-size]:[v]){
        c.fillRect(a,b+h*.28,w,h*.50);
        c.fillRect(a+w*.2,b,w*.6,h);
      }
    }
  }
  const pattern=ctx.createPattern(cell,'repeat');
  pattern?.setTransform(new DOMMatrix().scale(scale[0]*10/size,scale[1]*10/size));
  return pattern??undefined;
}

/** Soften the inside corners of the union, not each road in isolation.
 * Only the painted silhouette changes. Collision and guide widths stay intact. */
export function streetMask(brush:CanvasRenderingContext2D, ppm:number, paint:(c:CanvasRenderingContext2D,n:number)=>void) {
  const cell=document.createElement('canvas'),size=brush.canvas.width;
  const n=Math.min(1024,size);
  cell.width=cell.height=n;
  const c=cell.getContext('2d',{willReadFrequently:true});
  if(!c || !('filter' in c)){paint(brush,size);return;}
  paint(c,n);
  // Blur in world units, then restore a short anti-aliased shoulder.
  c.filter='blur('+Math.min(12,ppm*n/size*.42)+'px)';
  c.globalCompositeOperation='copy';
  c.drawImage(cell,0,0);
  const pixels=c.getImageData(0,0,n,n);
  for(let i=3;i<pixels.data.length;i+=4) pixels.data[i]=(pixels.data[i]-107)*7;
  c.putImageData(pixels,0,0);
  brush.drawImage(cell,0,0,size,size);
}
