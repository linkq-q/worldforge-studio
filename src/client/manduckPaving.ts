import * as THREE from 'three';
import type { EditableMap } from '../shared/map';
import { pointInPolygon } from '../shared/mapLayout';
import { isStonePaving, type VisualZoneRegion } from '../shared/visualDirection';
import type { RuntimeTerrainMaterialStyle } from '../shared/renderPlan';
import { SNOW_LAYER_THICKNESS } from './terrainSnow';

function insideDistance(r: VisualZoneRegion, x: number, z: number) {
  if (r.kind === 'circle') return r.radius - Math.hypot(x - r.x, z - r.z);
  let nearest = Infinity;
  const points = r.points;
  for (let i = r.kind === 'polygon' ? 0 : 1; i < points.length; i++) {
    const [a,b] = points[(i + points.length - 1) % points.length];
    const dx = points[i][0] - a, dz = points[i][1] - b;
    const t = THREE.MathUtils.clamp(((x-a)*dx + (z-b)*dz) / (dx*dx + dz*dz || 1), 0, 1);
    nearest = Math.min(nearest, (x-a-t*dx)**2 + (z-b-t*dz)**2);
  }
  if (r.kind === 'path') return r.width / 2 - Math.sqrt(nearest);
  return (pointInPolygon(x,z,points) ? 1 : -1) * Math.sqrt(nearest);
}

// One low-frequency field for the whole union, not a second road mesh.
// R,G: signed shoulder distances (all paving, narrow paths). B: adjacent
// snow sampled from its actual coverage. A: strength and edited cutouts.
function laneMask(map: EditableMap, snow: THREE.DataTexture) {
  const [w,,h] = map.box.size;
  const nx = Math.min(640, Math.ceil(w*10)), ny = Math.min(640, Math.ceil(h*10));
  const data = new Uint8Array(nx*ny*4);
  const zones = map.visualSemantics.zones;
  const active = zones.filter(isStonePaving);
  const protectedAreas = zones.filter(z => z.region && z.tags.includes('paving') && !isStonePaving(z));
  const snowData = snow.image.data as Uint8Array, size = snow.image.width;
  for (const zone of [...active,...protectedAreas]) {
    const r = zone.region!;
    const points = r.kind === 'circle' ? [[r.x,r.z]] : r.points;
    const padding = 1.3 + (r.kind === 'path' ? r.width/2 : r.kind === 'circle' ? r.radius : 0);
    const range = (i:number,n:number,k:number) => [
      Math.max(0,Math.floor((.5+(Math.min(...points.map(p=>p[i]))-padding)/k)*n)),
      Math.min(n,Math.ceil((.5+(Math.max(...points.map(p=>p[i]))+padding)/k)*n))
    ];
    const [left,right] = range(0,nx,w), [top,bottom] = range(1,ny,h);
    const protect = !isStonePaving(zone);
    for (let v=top; v<bottom; v++) for (let u=left; u<right; u++) {
      const i=(v*nx+u)*4;
      if (protect && !data[i]) continue;
      const x=((u+.5)/nx-.5)*w, z=((v+.5)/ny-.5)*h;
      const d=insideDistance(r,x,z);
      if (protect) {
        if (d>-.14) data[i+3]*=THREE.MathUtils.smoothstep(-d,0,.14);
        continue;
      }
      if (d < -1.2) continue;
      const value=Math.min(255,Math.round(255*(.5+d/2.4)));
      data[i]=Math.max(data[i],value);
      if (r.kind==='path') data[i+1]=Math.max(data[i+1],value);
      data[i+3]=Math.max(data[i+3],255*zone.intensity);
      if (size<=1) continue;
      // A small snow patch must never frost an unrelated road.
      for (const [dx,dz] of snowSamples) {
        const a=THREE.MathUtils.clamp(Math.floor((.5+(x+dx)/w)*size),0,size-1);
        const b=THREE.MathUtils.clamp(Math.floor((.5+(z+dz)/h)*size),0,size-1);
        if (snowData[(b*size+a)*4]>128) { data[i+2]=255; break; }
      }
    }
  }
  const t=new THREE.DataTexture(data,nx,ny);
  t.minFilter=t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}

const snowSamples=[[0,0],[1,0],[-1,0],[0,1],[0,-1],[.8,.8],[.8,-.8],[-.8,.8],[-.8,-.8]];

// The repeat unit is independent of map dimensions. Staggered cuts, a
// warm face and a small bevel survive close-ups without an 8K ground atlas.
function stoneTile() {
  const c=document.createElement('canvas'), size=768;
  c.width=c.height=size;
  const g=c.getContext('2d');
  if (!g) return;
  let seed=379;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  g.fillStyle='#665d53';
  g.fillRect(0,0,size,size);
  const rows=11, cell=size/rows;
  for (let j=0; j<rows; j++) {
    const count=6+Math.floor(random()*3), step=size/count;
    const offset=(random()-.5)*step;
    const seams=Array.from({length:count},(_,i)=>i*step+(random()-.5)*step*.36+offset);
    for (let i=0; i<count; i++) {
      const y=j*cell+1.5, h=cell-3;
      const x=seams[i]+2, w=(seams[i+1]??(seams[0]+size))-seams[i]-4;
      const b=4+random()*9;
      const points=[[b,0],[w-b,0],[w,b],[w,h-b],[w-b,h],[b,h],[0,h-b],[0,b]]
        .map(([u,v])=>[u+(random()-.5)*4,v+(random()-.5)*4]);
      const tone=127+random()*30, warm=random()*7;
      for (const off of [-size,0,size]) {
        if (x+off>=size || x+w+off<0) continue;
        g.save();
        g.translate(x+off,y);
        g.beginPath();
        for (const [u,v] of points) g.lineTo(u,v);
        g.closePath();
        g.fillStyle='rgb('+(tone+warm)+','+(tone-3)+','+(tone-9-warm)+')';
        g.fill();
        g.clip();
        g.lineWidth=5;
        g.strokeStyle='rgba(245,238,220,.24)';
        g.stroke();
        g.beginPath();
        for (const [u,v] of points.slice(3,7)) g.lineTo(u,v);
        g.strokeStyle='rgba(50,36,23,.34)';
        g.stroke();
        for (let f=0; f<8; f++) {
          g.fillStyle=random()>.5?'rgba(255,250,227,.07)':'rgba(62,41,20,.067)';
          g.fillRect(random()*w,random()*h,4+random()*w*.2,3+random()*h*.13);
        }
        g.restore();
      }
    }
  }
  const tex=new THREE.CanvasTexture(c);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
  tex.anisotropy=8;
  return tex;
}

type Surface = THREE.MeshStandardMaterial;

// Bind once per mesh, keep uniforms stable while the editor swaps terrain
// data or render schemes. The snow layer shares both textures with terrain.
export function createStonePaving(terrain: Surface) {
  const uniforms = {
    uLane:{value:null as THREE.DataTexture | null}, uPaver:{value:null as THREE.CanvasTexture | null},
    uLaneInv:{value:new THREE.Vector2()}, uPaverScale:{value:1}
  };
  let field: THREE.DataTexture | undefined;
  let cap: Surface | undefined;
  const bind = (material: Surface, snow: boolean) => {
    const previous=material.onBeforeCompile, key=material.customProgramCacheKey();
    material.customProgramCacheKey=()=>key+(uniforms.uLane.value ? '-stone-paving' : '');
    material.onBeforeCompile=(shader,renderer)=>{
      previous.call(material,shader,renderer);
      if (!uniforms.uLane.value) return;
      Object.assign(shader.uniforms,uniforms);
      const shared='varying vec2 vLane; uniform vec2 uLaneInv; uniform sampler2D uLane;\n';
      shader.vertexShader=shared+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        vLane=position.xz;
        ${snow ? `vec4 edge=texture2D(uLane,vLane*uLaneInv+.5);
        transformed.y-=${SNOW_LAYER_THICKNESS*.93}*edge.a*smoothstep(-.42,.13,(edge.r-.5)*2.4);` : ''}
      `);
      shader.fragmentShader=shared+'uniform sampler2D uPaver; uniform float uPaverScale;\n'+
        shader.fragmentShader.replace('#include <lights_physical_fragment>',pavingFragment);
    };
  };
  bind(terrain,false);
  function dispose() {
    uniforms.uLane.value?.dispose();
    uniforms.uPaver.value?.dispose();
    uniforms.uLane.value=uniforms.uPaver.value=null;
    field=undefined;
  }
  function update(map: EditableMap, style: RuntimeTerrainMaterialStyle, snow: THREE.DataTexture, layer?: Surface) {
    if (layer && layer!==cap) bind(layer,true);
    cap=layer;
    const enabled=map.sceneMode==='outdoor' && !map.world && (style.roadDetailStrength??.45)>0
      && map.visualSemantics.zones.some(isStonePaving);
    if (!enabled && !field) return;
    if (!enabled) dispose();
    else {
      uniforms.uPaverScale.value=style.roadTextureScale??1;
      if (field===snow) return;
      uniforms.uPaver.value??=stoneTile()??null;
      if (!uniforms.uPaver.value) return;
      uniforms.uLane.value?.dispose();
      uniforms.uLane.value=laneMask(map,snow);
      uniforms.uLaneInv.value.set(1/map.box.size[0],1/map.box.size[2]);
      field=snow;
    }
    terrain.needsUpdate=true;
    if (cap) cap.needsUpdate=true;
  }
  return { update, dispose };
}

const pavingFragment = `
  vec4 lane=texture2D(uLane,vLane*uLaneInv+.5);
  float distanceRoad=(lane.r-.5)*2.4;
  float walkway=smoothstep(.0,.4,lane.g);
  vec2 pavUv=mat2(.999,.044,-.044,.999)*vLane/uPaverScale;
  vec3 pav=mix(texture2D(uPaver,pavUv/4.8).rgb,texture2D(uPaver,pavUv/3.65).rgb,walkway);
  float warpRoad=sin(vLane.x*3.11+vLane.y*2.7)+sin(vLane.x*9.73-vLane.y*4.9)+sin(vLane.x*21.+vLane.y*23.);
  float roadEdge=distanceRoad+warpRoad*.033+walkway*(.058*sin(vLane.y*3.21+vLane.x*2.)+.042*sin(vLane.x*7.3-vLane.y*4.2));
  float roadAmount=lane.a*mix(smoothstep(-.25,.15,roadEdge),smoothstep(-.76,-.13,roadEdge),lane.b);
  vec3 roadColor=pav*mix(vec3(.73,.9,1.22),vec3(.86,.77,.74),walkway);
  roadColor*=.82+.18*smoothstep(.04,.34,roadEdge)+.013*warpRoad;
  roadColor=mix(roadColor,vec3(.86,.89,.92),lane.b*(1.-smoothstep(.19,.73,roadEdge)));
  diffuseColor.rgb=mix(diffuseColor.rgb,roadColor,roadAmount);
  roughnessFactor=mix(roughnessFactor,.87,roadAmount);
  #include <lights_physical_fragment>
`;
