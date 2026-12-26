import * as THREE from 'three';
import { addMaterialShaderPatch, removeMaterialShaderPatch } from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';
import { getObjectWorldTransforms, type EditableMap, type WorldTransform } from '../shared/map';
import { foundationBoundary } from '../shared/mapFoundation';
import { pointInPolygon } from '../shared/mapLayout';
import { wallLampIds } from './manduckWorkshopLighting';
import { indoorDaylight, indoorKey } from './manduckIndoorDaylight';

const PATCH = 'wf-indoor-spill';
const clamp = THREE.MathUtils.clamp;
const sq = (n: number) => n*n;

/** Low-frequency light from the room's own fixtures. A single filtered volume
 * keeps distant pools stable when a nearer lamp wins a live light slot. RGB
 * stores spill, A stores access to the room's key. No extra lights or passes. */
export function buildIndoorBounce(map: EditableMap, root: THREE.Object3D,
  groups?: ReadonlyMap<string, THREE.Group>) {
  const room = map.room, daylight = !!indoorDaylight(map);
  if (!room || !(daylight || indoorKey(map))) return;
  // A mixed room may use a hand-aimed light on the dark side. Do not mask it.
  if (map.objects.some(o => o.visible && o.light?.enabled)) return;
  const assets = new Map((map.assets ?? []).map(a => [a.id,a]));
  const objects = map.objects.filter(o => o.visible && !o.parentId && !o.behavior?.animation);
  const sconces = wallLampIds(map);
  const lamps = objects.flatMap(object => {
    const light = object.assetId && assets.get(object.assetId)?.light;
    if (object.light !== undefined || !light || light.intensity <= 0 || light.range <= 0) return [];
    return [{object, light, color:new THREE.Color(light.color)}];
  });
  // An exceptionally crowded ceiling should not turn into a large bake or
  // illuminate only the first half of a room.
  if ((!lamps.length && !daylight) || lamps.length > 64) return;
  const decks = objects.filter(o => o.foundation?.support==='deck' && o.foundation.top==='level');
  const sources = new Set([...decks,...lamps.map(l => l.object)].map(o => o.id));
  const [w,h,d] = room.size, [cx,fy,cz] = room.position;
  // Approximate how much sky a point can see through the side walls. Only
  // indirect light uses this. The real shadow map still cuts out the sun.
  const openings = daylight ? room.openings.filter(o=>o.kind==='window').map(o=>{
    const northSouth=o.wall==='north' || o.wall==='south';
    return {
      x:cx+(northSouth ? o.offset : o.wall==='east' ? w/2 : -w/2),
      y:fy+o.bottom+o.height/2,
      z:cz+(!northSouth ? o.offset : o.wall==='north' ? -d/2 : d/2),
      area:o.width*o.height
    };
  }) : [];
  const origin = new THREE.Vector3(cx-w/2,fy,cz-d/2);
  const nx = clamp(Math.ceil(w/.72)+1,6,100), ny = clamp(Math.ceil(h/.72)+1,6,24),
    nz = clamp(Math.ceil(d/.72)+1,6,100);
  const sx = w/(nx-1), sy = h/(ny-1), sz = d/(nz-1);
  const rgba = new Uint8Array(4*nx*ny*nz);
  const texture = new THREE.Data3DTexture(rgba,nx,ny,nz);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  const mix = {value:1};
  let dirty = true;

  function bake() {
    const saved = groups ? null : getObjectWorldTransforms(map);
    const pose = (id:string):WorldTransform => {
      const group = groups?.get(id);
      if (!group) return saved?.get(id) ?? map.objects.find(o=>o.id===id)!.transform;
      const {position:p,rotation:r,scale:s} = group;
      return {position:[p.x,p.y,p.z],rotation:[r.x,r.y,r.z],scale:[s.x,s.y,s.z]};
    };
    const slabs = decks.map(o => {
      const {position:[x,y,z],rotation:[,yaw]} = pose(o.id);
      return {x,y,z,c:Math.cos(yaw),s:Math.sin(yaw),bottom:y-o.foundation!.thickness*.5,ring:foundationBoundary(o.foundation!)};
    });
    const lights = lamps.map(({object,light,color}) => {
      const {position:p,rotation:r,scale:s} = pose(object.id);
      const v = new THREE.Vector3(...light.offset).multiply(new THREE.Vector3(...s))
        .applyEuler(new THREE.Euler(...r)).add(new THREE.Vector3(...p));
      const overhead = !sconces.has(object.id) && p[1]-fy >= Math.max(4,h*.59);
      const aim = light.kind==='spot' && light.direction
        ? new THREE.Vector3(...light.direction).applyEuler(new THREE.Euler(...r)).normalize() : null;
      if (overhead) v.y=Math.min(v.y,p[1]-.16);
      const radius = clamp(light.range*.52,4.7,8);
      const power = clamp(light.intensity/5,.16,1.4);
      return {v,overhead,radius,power,color,aim};
    });
    for (let iz=0; iz<nz; iz++) for (let ix=0; ix<nx; ix++) {
      const x=origin.x+ix*sx, z=origin.z+iz*sz;
      const decksHere:number[]=[];
      for (const {x:px,z:pz,c,s,bottom,ring} of slabs) {
        if (pointInPolygon(c*(x-px)-s*(z-pz),s*(x-px)+c*(z-pz),ring)) decksHere.push(bottom);
      }
      decksHere.sort((a,b)=>a-b);
      let level=0;
      const sky=openings.map(v=>({y:v.y,area:v.area,r2:sq(v.x-x)+sq(v.z-z)}));
      const nearby=lights.flatMap(({v,overhead,radius,power,color,aim})=>{
        const r2=sq(x-v.x)+sq(z-v.z);
        return aim || r2<radius*radius ? [{r2,x:x-v.x,z:z-v.z,y:v.y,overhead,radius,power,color,aim}]:[];
      });
      for (let iy=0; iy<ny; iy++) {
        const y=fy+iy*sy;
        while(level<decksHere.length && decksHere[level]<=y)level++;
        const floor=decksHere[level-1]??-Infinity, ceiling=decksHere[level]??Infinity;
        const below=ceiling!==Infinity;
        let red=0, green=0, blue=0, strongest=0;
        for (const light of nearby) {
          if (light.y<floor || light.y>=ceiling) continue;
          const dy=light.y-y, dist2=light.r2+dy*dy;
          const strength=light.power*sq(Math.max(0,1-dist2/sq(light.radius)))/(1+dist2*.26);
          // Pendants also throw a wider, softer footprint down to table height.
          let offset=light.r2;
          if (light.aim) {
            if (light.aim.y>=-.45) continue;
            offset=sq(light.x+dy*light.aim.x/light.aim.y)+sq(light.z+dy*light.aim.z/light.aim.y);
          }
          // Soften overlapping fixture footprints. The live spotlights supply
          // the tight beam, the baked part only fills the neighbouring faces.
          const cone=light.overhead && dy>0
            ? sq(Math.max(0,1-offset/sq(Math.min(light.radius*1.27,2+dy*.62))))*light.power : 0;
          const lampShade=light.overhead && dy<0 ? .52 : 1;
          // A high lamp loses its point contribution long before it reaches
          // the tables. Restore the lit centre, not the grey wash between lamps.
          const pool=cone*(daylight ? .145 : .32)*Math.min(1,5/Math.max(1,dy));
          const spill=strength*1.5*lampShade+pool;
          red+=spill*light.color.r;
          green+=spill*light.color.g;
          blue+=spill*light.color.b;
          strongest=Math.max(strongest,strength*2,cone);
        }
        const i=4*(ix+nx*(iy+ny*iz));
        rgba[i]=Math.min(255,red*255);
        rgba[i+1]=Math.min(255,green*255);
        rgba[i+2]=Math.min(255,blue*255);
        let access=below ? .31 : .35;
        if (daylight) {
          let area=0;
          for (const p of sky) {
            if (p.y<floor || p.y>=ceiling) continue;
            area+=p.area/(p.area+p.r2+sq(p.y-y));
          }
          access=(below ? .32 : .36)+.55*Math.min(1,area*.95);
        }
        rgba[i+3]=255*Math.min(1,access+strongest*(daylight ? .22 : .60));
      }
    }
    texture.needsUpdate=true;
    dirty=false;
  }
  bake();

  const materials = new Set<THREE.Material>();
  root.traverse(node=>{
    const mesh=node as THREE.Mesh;
    if (!mesh.isMesh || node.userData.skipShaderApply) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      if ((m as THREE.MeshStandardMaterial)?.isMeshStandardMaterial && !m.transparent) materials.add(m);
  });
  for (const material of materials) {
    addMaterialShaderPatch(material,PATCH,shader=>{
      Object.assign(shader.uniforms,{
        wfRoomSpill:{value:texture},wfRoomMix:mix,wfRoomOrigin:{value:origin},
        wfRoomSize:{value:new THREE.Vector3(w,h,d)},wfRoomGrid:{value:new THREE.Vector3(nx,ny,nz)}
      });
      shader.fragmentShader=`uniform highp sampler3D wfRoomSpill;
        uniform float wfRoomMix;
        uniform vec3 wfRoomOrigin,wfRoomSize,wfRoomGrid;
      `+shader.fragmentShader.replace('#include <lights_fragment_end>',`
        vec3 wfRoomPos=cameraPosition-vViewPosition*mat3(viewMatrix);
        vec3 wfRoomUv=clamp((wfRoomPos-wfRoomOrigin)/wfRoomSize,0.0,1.0);
        vec4 wfSpill=texture(wfRoomSpill,(wfRoomUv*(wfRoomGrid-1.0)+0.5)/wfRoomGrid);
        vec3 wfRoomN=inverseTransformDirection(geometryNormal,viewMatrix);
        float wfAccess=mix(1.0,wfSpill.a,wfRoomMix);
        ${daylight ? '' : 'reflectedLight.directDiffuse*=mix(.59,1.,wfAccess);'}
        #if defined(RE_IndirectDiffuse)
          // A little scattered light reaches the back of a high gallery.
          // Restrict it to shaded faces so the lit floor keeps its contrast.
          float wfAmbient=mix(${daylight ? '.07' : '.36'},1.,wfAccess);
          float wfShade=1.-smoothstep(.02,.28,dot(reflectedLight.directDiffuse,vec3(.213,.715,.072)));
          wfAmbient+=wfShade*(1.-wfAmbient)*.33;
          irradiance=irradiance*wfAmbient+wfSpill.rgb*wfRoomMix*(5.6+1.6*wfRoomN.y);
          iblIrradiance*=wfAmbient;
        #endif
        #include <lights_fragment_end>`);
    },{order:280,cacheKey:()=>PATCH+(daylight ? '-day' : '-fixture')});
  }
  return {
    texture,
    enable(on:boolean) { mix.value=on?1:0; },
    changed(id:string) { if (sources.has(id)) dirty=true; },
    update() { if (dirty && mix.value) bake(); },
    dispose() {
      for (const material of materials) removeMaterialShaderPatch(material,PATCH);
      texture.dispose();
    }
  };
}
