import { framedRoof } from './roomRoof';
import * as THREE from 'three';
import type { EditableMap, ManduckIndoorPreset, RoomSurface } from '../shared/map';
import { roomContainsPoint, roomOutline } from '../shared/roomOutline';
import { activeInteriorSurfaceFinish } from '../shared/interiorArtDirection';

export function indoorDaylight(map?: EditableMap | null): ManduckIndoorPreset | undefined {
  if (!map?.lighting?.indoorDaylight || map.sceneMode !== 'indoor' || map.renderSchemeId ||
      (!map.room?.roof?.length && !map.room?.openings.some(o => o.kind === 'window')) ||
      activeInteriorSurfaceFinish(map.interiorArtDirection, 'ceiling')?.recipe === 'glass.panel') return;
  const preset = map.lighting.indoorPreset;
  return preset === 'workshop' ? undefined : preset;
}

// The shell blocks external sunlight. With no clear path from the sky,
// use that same shadow map for a broad light inside the room instead.
export function indoorKey(map?: EditableMap | null) {
  const id=map?.lighting?.indoorPreset;
  if (!map?.room || map.sceneMode!=='indoor' || map.renderSchemeId || !id || id==='workshop' ||
      indoorDaylight(map) || activeInteriorSurfaceFinish(map.interiorArtDirection,'ceiling')?.recipe==='glass.panel') return;
  return id;
}

// A small sky gradient per room. Avoid a panorama load and another render pass.
function daylightSky(warm: boolean, vertical = false) {
  const w = vertical ? 1 : 128, h = 64;
  const pixels = new Uint8Array(w*h*4);
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    const u = x/w, v = y/h;
    const haze = vertical ? 1-v :
      .06+.67*Math.exp(-((Math.sin(u*8+v*5)*.48+v-.45)**2)*32) + .2*(1-v);
    pixels.set([118+116*haze+(warm?9:0), 179+54*haze, 233-8*haze-(warm?8:0), 255], (y*w+x)*4);
  }
  const sky = new THREE.DataTexture(pixels,w,h);
  sky.colorSpace = THREE.SRGBColorSpace;
  sky.magFilter = sky.minFilter = THREE.LinearFilter;
  sky.needsUpdate = true;
  return sky;
}

// Semantic glazing already has its own batch, distinct from the frame and
// unattached furniture made from the same asset. Never mute the whole model.
export function indoorWindowPanes(preset: ManduckIndoorPreset, batches: THREE.Object3D[]) {
  const entries = batches.flatMap(object => {
    const mesh = object as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    const material = mesh.material;
    if (material?.userData?.roofGlass) {
      mesh.castShadow=false;
      return [];
    }
    if (!material?.userData?.manduckWindow && !material?.userData?.daylightTrim) return [];
    return [{mesh,material,cast:mesh.castShadow,colour:material.emissive.clone()}];
  });
  const sky = daylightSky(preset === 'warm-workshop', true);
  function update(enabled: boolean, intensity: number) {
    for (const {mesh,material,cast,colour} of entries) {
      if (material.userData.daylightTrim) {
        // The dark walnut texture multiplies an already-brown model swatch.
        // Simulate reflected light on the inset wooden reveal, not on the walls.
        material.emissive.setHex(0xffc18a);
        material.emissiveIntensity = enabled ? intensity * .19 : 0;
        continue;
      }
      mesh.castShadow = enabled ? false : cast;
      const map = enabled ? sky : null;
      if (material.emissiveMap !== map) {
        material.emissiveMap = map;
        material.needsUpdate = true;
      }
      material.emissive.copy(colour);
      if (enabled) material.emissive.lerp(new THREE.Color(0xffffff),.83);
      material.emissiveIntensity = enabled ? intensity*1.83 : intensity;
    }
  }
  return { update, dispose: () => sky.dispose() };
}

// The viewer has no exterior scenery. An arch or fanlight may not fill the
// rectangular wall opening. Back only the installed windows, never doorways.
// One inward-facing mesh per wall. It neither casts shadows nor enters picking.
export function indoorWindowSky(map: EditableMap, walls: Map<RoomSurface,THREE.Group>, preset: ManduckIndoorPreset) {
  const room = map.room!;
  const [cx,fy,cz] = room.position, [w,,d] = room.size;
  const installed = new Set(map.objects.filter(o=>o.visible && o.assetId).map(o=>o.roomOpeningId));
  const material = new THREE.MeshBasicMaterial({toneMapped:false});
  const windows = (['north','south','west','east'] as const).flatMap(side => {
    const panes = room.openings.filter(o=>o.kind==='window' && o.wall===side && installed.has(o.id));
    if (!panes.length) return [];
    const wall=walls.get(side)!;
    const horizontal=side==='north'||side==='south';
    const sign=side==='north'||side==='west' ? -1 : 1;
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(),material,panes.length);
    mesh.name='indoorWindowSky:'+side;
    panes.forEach(({offset,width,height,bottom},i) => {
      const x=horizontal ? offset : sign*(w*.5+.02);
      const z=horizontal ? sign*(d*.5+.02) : offset;
      const yaw=horizontal ? (sign<0 ? 0 : Math.PI) : -sign*Math.PI/2;
      const matrix=new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(width+.12,height+.12,1));
      mesh.setMatrixAt(i,matrix.setPosition(cx+x,fy+bottom+height/2,cz+z));
    });
    mesh.geometry.addEventListener('dispose',()=>mesh.dispose());
    wall.parent!.add(mesh);
    return [{mesh,wall}];
  });
  if (windows.length) material.map=daylightSky(preset==='warm-workshop',true);
  return (enabled:boolean,intensity:number,mode:string) => {
    material.color.setHex(intensity<.1 ? 0x354663 : intensity<.3 ? 0xe8ba9e : 0xffffff);
    for (const {mesh,wall} of windows) mesh.visible=enabled && wall.visible && mode!=='half';
  };
}

// Roof daylight is visual only. The editable slab, collision and room outline
// stay intact. The existing sun casts through real apertures in its shadow
// proxy, so stairs, beams, objects and the mezzanine can still block the light.
// A few broad, layered clouds on the same plane across every aperture.
// Keep the clear upper sky between them. No extra scene pass or panorama.
function roofSky(warm: boolean) {
  const w=512,h=256;
  const pixels=new Uint8Array(w*h*4);
  const lobes=[
    [.03,.25,.15,.11],[.16,.25,.11,.16],[.26,.22,.10,.09],[.34,.21,.10,.045],
    [.41,.69,.08,.043],[.50,.70,.095,.094],[.61,.68,.12,.062],
    [.82,.36,.10,.052],[.96,.38,.13,.12],[.88,.34,.18,.042],
    [.07,.84,.16,.064],[.94,.85,.16,.08]
  ];
  const zenith=warm?[110,155,202]:[89,165,213];
  const horizon=warm?[255,210,166]:[209,233,241];
  const lit=warm?[255,244,214]:[255,251,235];
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const u=x/w,v=y/h;
    let light=0,shade=0;
    for (const [cx,cy,rx,ry] of lobes) {
      const dx=Math.abs(u-cx)/rx;
      if (dx>1.04) continue;
      const dy=(v-cy)/ry;
      const alpha=(d:number)=>Math.min(1,Math.max(0,(1-dx*dx-d*d)*12));
      light=Math.max(light,alpha(dy));
      shade=Math.max(shade,alpha(dy+.34));
    }
    const i=(y*w+x)*4;
    for(let k=0;k<3;k++) {
      const clear=zenith[k]+(horizon[k]-zenith[k])*(1-v)**1.7;
      const base=clear+(horizon[k]-clear)*shade*.66;
      pixels[i+k]=base+(lit[k]-base)*light*.93;
    }
    pixels[i+3]=255;
  }
  const tex=new THREE.DataTexture(pixels,w,h);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.magFilter=tex.minFilter=THREE.LinearFilter;
  tex.needsUpdate=true;
  return tex;
}

export function buildIndoorSkylights(
  map: EditableMap, preset: ManduckIndoorPreset, ceiling: THREE.Group, slab: THREE.Mesh
) {
  const room = map.room!;
  const [cx,fy,cz] = room.position, [w,h,d] = room.size;
  if (Math.min(w,d)<8 || h<4.8) return;
  const warm = preset==='warm-workshop', clean = preset==='clean-daylight';
  if(room.roof?.length)return framedRoof(room,ceiling,slab,roofSky(warm),clean ? 0x627a80 : warm ? 0x895936 : 0x916938);
  const y = fy+h-room.wallThickness;
  const shape = new THREE.Shape(roomOutline(room).map(([x,z]) => new THREE.Vector2(x,-z)));
  shape.closePath();
  const panes:number[] = [], uv:number[] = [], frames:THREE.Matrix4[] = [];
  const box = (x:number,z:number,sx:number,sz:number,drop:number) =>
    frames.push(new THREE.Matrix4().makeScale(sx,drop,sz).setPosition(x,y-drop*.5,z));

  const alongX = w>=d;
  const long = Math.max(w,d), short = Math.min(w,d);
  const banks = long>=43 ? 3 : long>=26 ? 2 : 1;
  const span = Math.min(13,long/banks*.64), breadth = Math.min(9,short*(clean ? .26 : .3));
  const width = alongX ? span : breadth, depth = alongX ? breadth : span;
  const lamps = map.objects.filter(o => o.visible && /吊灯|顶灯|环灯|挂灯|悬灯|pendant|chandelier|ceiling.?light/i.test(o.name));
  const nx = Math.max(2,Math.round(width/(clean ? 2.7 : 2.9))), nz = Math.max(2, Math.round(depth/2.2));
  const bar = clean ? .11 : .125, rim = clean ? .16 : .225;
  // Keep the projected half-span of a split suspension bracket plus the
  // outside half of the rim clear, not just the central suspension point.
  const mountClearance = .30 + rim/2;
  // Project activity centres back to the roof. Count one root per occupied
  // patch: a dressed workbench should not outweigh an entire seating area.
  const [sx,sy,sz]=map.lighting.sunPosition;
  const features=new Map<string,[number,number]>();
  for (const o of map.objects) {
    if (!o.visible || o.parentId || o.roomOpeningId || o.light || o.foundation) continue;
    const [px,py,pz]=o.transform.position;
    if (py<fy-.1 || py>fy+h*.6 || !roomContainsPoint(room,px,pz)) continue;
    const rise=(y-py-.85)/Math.max(sy,1);
    const cell=[Math.floor((px-cx)/2),Math.floor((pz-cz)/2)].join(',');
    if (!features.has(cell)) features.set(cell,[px+sx*rise,pz+sz*rise]);
  }
  const targets=[...features.values()];
  const offsets=[0,-.8,.8,-1.6,1.6,-2.4,2.4,-short*.15,short*.15,-short*.24,short*.24];
  for (let i=0; i<banks; i++) {
    let best:{x:number; z:number; score:number}|undefined;
    const center = (i-(banks-1)/2)*long/banks*.89;
    // Keep each lantern in its bay and off chamfers, notches and pendant mounts.
    for (const u of [0,-.9,.9,-1.8,1.8]) for (const v of offsets) {
      if (Math.abs(u)+span/2+.3 > long/banks*.445) continue;
      const side = short*.066+v;
      const x = cx+(alongX ? center+u : side), z = cz+(alongX ? side : center+u);
      if ([-1,1].some(a => [-1,1].some(b =>
        !roomContainsPoint(room,x+a*(width/2+.5),z+b*(depth/2+.5))))) continue;
      const conflict = lamps.some(({transform:{position:[a,,b]}}) =>
        Math.abs(a-x)<width*.5+mountClearance && Math.abs(b-z)<depth*.5+mountClearance);
      const lit=targets.reduce((sum,[px,pz])=>{
        const r2=((px-x)/width)**2+((pz-z)/depth)**2;
        return sum+Math.max(0,1-2.5*r2);
      },0);
      const score = (Math.abs(u)+Math.abs(v)*1.15)*.12-lit;
      if (!conflict && (!best || score<best.score)) best={x,z,score};
    }
    if (!best) continue;
    const {x,z} = best, a=x-width/2, b=z-depth/2, sx=width/nx, sz=depth/nz;
    for (let u=0;u<=nx;u++) {
      const edge = u===0 || u===nx;
      box(a+u*sx,z,edge ? rim : bar,depth+rim,edge ? .3 : .17);
    }
    for (let v=0;v<=nz;v++) {
      const edge = v===0 || v===nz;
      box(x,b+v*sz,width-rim,edge ? rim : bar,edge ? .28 : .15);
    }
    for (let u=0;u<nx;u++) for (let v=0;v<nz;v++) {
      const left = a+u*sx+bar*.7, right = a+(u+1)*sx-bar*.7;
      const near = b+v*sz+bar*.7, far = b+(v+1)*sz-bar*.7;
      shape.holes.push(new THREE.Path([
        new THREE.Vector2(left,-near), new THREE.Vector2(left,-far),
        new THREE.Vector2(right,-far), new THREE.Vector2(right,-near)
      ]));
    }
    for (const [X,Z] of [[a,b],[a+width,b],[a+width,b+depth],[a,b],[a+width,b+depth],[a,b+depth]]) {
      panes.push(X,y-.035,Z);
      uv.push(.5+(X-cx)/w,.5-(Z-cz)/d);
    }
  }
  if (!frames.length) return;
  const mask = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2),slab.material);
  mask.position.y = slab.position.y;
  mask.castShadow = true;
  mask.name = 'indoorSkylightMask';
  slab.parent!.add(mask);

  const group = new THREE.Group();
  group.name = 'indoorSkylights';
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(panes,3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  const glass = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
    map:daylightSky(warm),side:THREE.DoubleSide,toneMapped:false
  }));
  glass.name = 'indoorSkylightGlass';
  const grid = new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({color:clean ? 0xe6ede2 : warm ? 0x9f714f : 0xbc9a66,roughness:.8}),frames.length);
  frames.forEach((m,i) => grid.setMatrixAt(i,m));
  // The root disposer owns geometry, materials and textures. InstancedMesh
  // additionally owns a GPU matrix buffer not covered by geometry.dispose().
  grid.geometry.addEventListener('dispose', () => grid.dispose());
  group.add(glass,grid);
  ceiling.parent!.add(group);

  return (enabled:boolean, intensity:number) => {
    group.visible = enabled && ceiling.visible;
    mask.visible = enabled && intensity>.1;
    slab.visible = !mask.visible;
    glass.material.color.setHex(intensity<.1 ? 0x213157 : intensity<.3 ? 0xd88c74 : 0xffffff);
  };
}
