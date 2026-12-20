import * as THREE from 'three';
import { sampleTerrainHeight, type EditableMap } from '../shared/map';

type Point = [number, number];
type Trail = {points:Point[]; width:number; broad:boolean; strength:number};
type Sample = {x:number;z:number;distance:number};
const clamp = (x:number) => Math.max(0,Math.min(1,x));
const ease = (x:number) => clamp(x)**2*(3-2*clamp(x));

function samples(points:Point[]) {
  const path:Sample[] = [];
  let distance=0;
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1],[u,v]=points[i];
    const length=Math.hypot(u-x,v-z);
    if(length<.001)continue;
    const count=Math.min(100,Math.ceil(length/.47));
    for(let j=0;j<count;j++)path.push({x:x+(u-x)*j/count,z:z+(v-z)*j/count,distance:distance+length*j/count});
    distance+=length;
  }
  const [x,z]=points[points.length-1];
  path.push({x,z,distance});
  for(let j=0;j<7;j++){
    const old=path.slice();
    for(let i=1;i<path.length-1;i++) {
      const a=old[i-1],b=old[i],c=old[i+1];
      path[i]={x:(a.x+2*b.x+c.x)/4,z:(a.z+2*b.z+c.z)/4,distance:b.distance};
    }
  }
  return path;
}

// R is broad pressure, G and B a ski groove and its raised lip. Continuous
// edges and end caps are intentionally absent. Crop to the active snowfield.
function pisteField(trails:Trail[]){
  const points=trails.flatMap(r=>r.points);
  const left=Math.min(...points.map(p=>p[0]))-8, north=Math.min(...points.map(p=>p[1]))-8;
  const width=Math.max(...points.map(p=>p[0]))+8-left,depth=Math.max(...points.map(p=>p[1]))+8-north;
  const ppm=Math.min(32,1750/Math.max(width,depth));
  const w=Math.ceil(width*ppm),h=Math.ceil(depth*ppm);
  const data=new Uint8Array(w*h*4);
  function stroke(a:Sample,b:Sample,r:number,opacity:number,groove=false){
    if(opacity<=0)return;
    const dx=b.x-a.x,dz=b.z-a.z,len=dx*dx+dz*dz||1;
    const x0=Math.max(0,Math.floor((Math.min(a.x,b.x)-r-left)*ppm));
    const x1=Math.min(w,Math.ceil((Math.max(a.x,b.x)+r-left)*ppm));
    const z0=Math.max(0,Math.floor((Math.min(a.z,b.z)-r-north)*ppm));
    const z1=Math.min(h,Math.ceil((Math.max(a.z,b.z)+r-north)*ppm));
    // A broad soft field does not need ski-edge resolution.
    const stride=groove?1:4;
    for(let j=z0-z0%stride;j<z1;j+=stride)for(let i=x0-x0%stride;i<x1;i+=stride){
      const u=left+(i+.5)/ppm-a.x,v=north+(j+.5)/ppm-a.z;
      const t=clamp((u*dx+v*dz)/len),d=Math.sqrt((u-dx*t)**2+(v-dz*t)**2);
      const index=(j*w+i)*4;
      if(groove){
        data[index+1]=Math.max(data[index+1],255*opacity*ease((.058-d)/.055));
        data[index+2]=Math.max(data[index+2],255*opacity*ease(1-Math.abs(d-.068)/.043));
      } else {
        data[index]=Math.max(data[index],255*opacity*ease((1-d/r)*1.4));
      }
    }
  }

  for(const {points,width,broad,strength} of trails){
    const path=samples(points),end=path[path.length-1].distance;
    if(end<4)continue;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],d=(a.distance+b.distance)/2;
      const fade=ease(d/Math.min(10,end*.3))*ease((end-d)/Math.min(10,end*.3));
      const radius=Math.min(7.6,width*(broad?.87:.95))*(.92+.075*Math.sin(d*.31));
      stroke(a,b,radius,fade*strength*(broad?1:.84));
    }
    const passes=broad?[[.13,-.48,.51],[.39,.4,.54],[.55,-.29,.29]]:[[.29,-.4,.51],[.56,.37,.23]];
    for(const [start,bias,portion] of passes)for(const side of [-.112,.112]){
      let prev:Sample|undefined;
      for(let i=1;i<path.length-1;i++){
        const p=path[i],alpha=(p.distance/end-start)/portion;
        if(alpha<0||alpha>1)continue;
        const dx=path[i+1].x-path[i-1].x,dz=path[i+1].z-path[i-1].z;
        const lateral=(width*.36*(bias*.68+.45*Math.sin(p.distance*.46+bias*2.73))+side)/(Math.hypot(dx,dz)||1);
        const q={x:p.x-dz*lateral,z:p.z+dx*lateral,distance:p.distance};
        if(prev)stroke(prev,q,.13,.88*strength*ease(alpha*4)*ease((1-alpha)*4),true);
        prev=q;
      }
    }
  }
  for(let z=0;z<h;z++)for(let x=0;x<w;x++){
    const i=(z*w+x)*4;
    const a=x-x%4,b=z-z%4,c=a+4<w?a+4:a,d=b+4<h?b+4:b;
    const level=(j:number)=>data[(j*w+a)*4]*(1-x%4/4)+data[(j*w+c)*4]*(x%4/4);
    data[i]=level(b)*(1-z%4/4)+level(d)*(z%4/4);
    data[i+3]=255;
  }
  const texture=new THREE.DataTexture(data,w,h);
  texture.anisotropy=8;
  texture.generateMipmaps=true;
  texture.magFilter=THREE.LinearFilter;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.needsUpdate=true;
  return {texture,data,rect:new THREE.Vector4(left,north,w/ppm,h/ppm)};
}

export function applyPisteSnow(mesh:THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>,map:EditableMap) {
  const zones=map.visualSemantics.zones;
  if(map.world||map.sceneMode!=='outdoor'||!zones.some(z=>z.id==='manduck:ground-base'&&z.tags.includes('snow')))return;
  const trails=zones.flatMap(z=>z.region?.kind==='path'&&z.tags.includes('snow')&&z.intensity>0&&
    (z.marking==='ski-sport'||z.marking==='ski-cruise')?[{points:z.region.points,width:z.region.width,broad:z.marking==='ski-cruise',strength:z.intensity}]:[]).slice(0,12);
  if(!trails.length)return;
  const {texture,data,rect}=pisteField(trails);
  // Orient the fine comb across the dominant fall line, even for a slope that runs east–west.
  const guide=trails.reduce((a,b)=>b.width>a.width?b:a).points;
  const [x0,z0]=guide[0],[x1,z1]=guide[guide.length-1];
  const across=new THREE.Vector2(z1-z0,x0-x1).normalize();
  const color=mesh.geometry.getAttribute('color'),position=mesh.geometry.getAttribute('position');
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),z=position.getZ(i),mid=sampleTerrainHeight(map,x,z);
    const u=(x-rect.x)/rect.z,v=(z-rect.y)/rect.w;
    if(u<0||u>1||v<0||v>1)continue;
    const {width,height}=texture.image;
    const pressure=data[4*(Math.min(height-1,Math.floor(v*height))*width+Math.min(width-1,Math.floor(u*width)))]/255;
    if(!pressure)continue;
    let shade=0;
    for(const r of [1.7,3.2,5]){
      const a=sampleTerrainHeight(map,x-r,z),b=sampleTerrainHeight(map,x+r,z);
      const c=sampleTerrainHeight(map,x,z+r),d=sampleTerrainHeight(map,x,z-r);
      const hollow=((a+b+c+d)*.25-mid)/r,grade=(a-b+.25*(c-d))/(2*r);
      shade+=clamp(hollow*3.3+grade*.38)*Math.sqrt(pressure)/3;
    }
    color.setXYZ(i,color.getX(i)*(1-.61*shade),color.getY(i)*(1-.55*shade),color.getZ(i)*(1-.48*shade));
  }
  color.needsUpdate=true;
  const m=mesh.material,prior=m.onBeforeCompile,key=m.customProgramCacheKey();
  m.customProgramCacheKey=()=>key+'-piste-snow';
  m.onBeforeCompile=(shader,renderer)=>{
    prior.call(m,shader,renderer);
    shader.uniforms.uAcross={value:across};shader.uniforms.uPiste={value:texture};shader.uniforms.uPisteRect={value:rect};
    shader.vertexShader='varying vec2 vPisteWorld;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvPisteWorld=position.xz;');
    shader.fragmentShader='varying vec2 vPisteWorld; uniform vec2 uAcross; uniform sampler2D uPiste; uniform vec4 uPisteRect;\n'+shader.fragmentShader
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec2 gUv=(vPisteWorld-uPisteRect.xy)/uPisteRect.zw;
        vec3 pressure=texture2D(uPiste,gUv).rgb;
        vec2 g=vec2(dot(vPisteWorld,uAcross),dot(vPisteWorld,vec2(-uAcross.y,uAcross.x)));
        float sweep=g.x-.36*sin(g.y*.42+g.x*.18)-1.3*sin(.143*g.y);
        float freq=sweep*11.;
        float fine=1.-smoothstep(.14,.52,fwidth(freq));
        float aerial=smoothstep(14.,34.,length(vViewPosition));
        float irregular=sin(g.x*1.36+g.y*.33)+sin(g.x*.82-g.y*.69);
        float ribbon=pressure.r*(.78+.08*irregular);
        vec3 pressed=mix(vec3(1.),mix(vec3(.57,.635,.69),vec3(.36,.417,.474),aerial),ribbon);
        pressed*=1.+.056*cos(freq*6.2831853)*fine*ribbon;
        pressed*=1.-pressure.g*(.435+.23*aerial)+pressure.b*.125;
        diffuseColor.rgb*=pressed;
      `)
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,.42,clamp(ribbon*.85+pressure.g*.27,0.,1.));
      `)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        normal=normalize(normal+vec3(ribbon*fine*sin(freq*6.2831853)*.034+.036*pressure.g,0.,0.));
      `);
  };
  m.addEventListener('dispose',()=>texture.dispose());
  m.needsUpdate=true;
}
