import { roofReveal } from './roofReveal';
import { framedRoof, projectRoofSky } from './roomRoof';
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
function daylightSky(warm:boolean) {
  const h=64, pixels=new Uint8Array(h*4);
  for(let y=0;y<h;y++){
    const haze=1-y/h;
    pixels.set([118+116*haze+(warm?9:0),179+54*haze,233-8*haze-(warm?8:0),255],y*4);
  }
  const sky=new THREE.DataTexture(pixels,1,h);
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
  const sky = daylightSky(preset === 'warm-workshop');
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
  if(windows.length){
    material.map=roofSky(preset==='warm-workshop');
    projectRoofSky(material);
  }
  return (enabled:boolean,intensity:number,mode:string) => {
    material.color.setHex(intensity<.1 ? 0x354663 : intensity<.3 ? 0xe8ba9e : 0xffffff);
    for (const {mesh,wall} of windows) mesh.visible=enabled && wall.visible && mode!=='half';
  };
}

// Roof daylight is visual only. The editable slab, collision and room outline
// stay intact. The existing sun casts through real apertures in its shadow
// proxy, so stairs, beams, objects and the mezzanine can still block the light.
// A low bank of clouds with a cool underside and a sunlit rim. Once per
// texture, no extra pass or scrolling cloud layer above the player.
function roofSky(warm:boolean){
  const w=1024,h=256,pixels=new Uint8ClampedArray(w*h*4);
  const top=warm?[65,129,191]:[51,136,198],rim=warm?[255,212,161]:[215,238,243];
  const shadow=warm?[211,193,188]:[155,193,222];
  const banks=[
    [.03,.21,.11,.094],[.18,.53,.09,.11],[.33,.29,.095,.083],[.46,.43,.068,.093],
    [.61,.59,.13,.115],[.70,.24,.095,.061],[.83,.39,.12,.096],[.95,.18,.085,.074]
  ];
  const clouds=banks.flatMap(([x,z,width,height],i)=>
    [.42,.72,1.16,.83,.6,.31].map((k,n)=>{
      const offset=(n-2.5)*width*.30;
      const radius=k*height;
      return {x:x+offset,z:z+.55*radius+.017*Math.cos(n*11+i),
        rx:width*(n===2?.34:.28),rz:radius};
    }));
  for(let i=0;i<w;i++){
    const column=clouds.flatMap(c=>{
      const dx=Math.abs(i/w-c.x),u=Math.min(dx,1-dx)/c.rx;
      return u>1.1 ? [] : [{u,z:c.z,rz:c.rz}];
    });
    for(let j=0;j<h;j++){
      const y=j/h,haze=(1-y)**2.3;
      let body=0,cap=0;
      for(const c of column){
        const v=(y-c.z)/c.rz;
        const a=1-c.u*c.u-v*v;
        body=Math.max(body,Math.min(1,(a+.08)*6));
        cap=Math.max(cap,Math.min(1,(a*.22+v*.78+.37)*1.2)*Math.min(1,Math.max(0,(a+.12)*5)));
      }
      const index=4*(i+j*w);
      for(let c=0;c<3;c++){
        const base=top[c]+(rim[c]-top[c])*haze;
        const fill=shadow[c]+(255-shadow[c])*cap;
        pixels[index+c]=base+(fill-base)*body*.93;
      }
      pixels[index+3]=255;
    }
  }
  const tex=new THREE.DataTexture(new Uint8Array(pixels.buffer),w,h);
  tex.wrapS=THREE.RepeatWrapping;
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

  const edges:[THREE.Vector3,THREE.Vector3][]=[];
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
    const rimPoints=[[a,b],[a+width,b],[a+width,b+depth],[a,b+depth]].map(([u,v])=>new THREE.Vector3(u,y,v));
    rimPoints.forEach((v,i)=>edges.push([v,rimPoints[(i+1)%4]]));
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
    map:roofSky(warm),side:THREE.DoubleSide,toneMapped:false
  }));
  glass.name = 'indoorSkylightGlass';
  const grid = new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({color:clean ? 0xe6ede2 : warm ? 0x9f714f : 0xbc9a66,roughness:.8}),frames.length);
  frames.forEach((m,i) => grid.setMatrixAt(i,m));
  // The root disposer owns geometry, materials and textures. InstancedMesh
  // additionally owns a GPU matrix buffer not covered by geometry.dispose().
  grid.geometry.addEventListener('dispose', () => grid.dispose());
  group.add(glass,grid);
  projectRoofSky(glass.material);
  roofReveal(group,edges,clean ? 0x627a80 : warm ? 0x895936 : 0x916938);
  ceiling.parent!.add(group);

  return (enabled:boolean, intensity:number) => {
    group.visible = enabled && ceiling.visible;
    mask.visible = enabled && intensity>.1;
    slab.visible = !mask.visible;
    glass.material.color.setHex(intensity<.1 ? 0x213157 : intensity<.3 ? 0xd88c74 : 0xffffff);
  };
}
