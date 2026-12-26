import { roofReveal } from './roofReveal';
import * as THREE from 'three';
import type { MapRoom } from '../shared/map';
import { roomOutline } from '../shared/roomOutline';

// Sample a distant sky through the real aperture. Reproject only the glass
// vertices when the camera moves, so the sky does not move with the frame.
export function projectRoofSky(glass:THREE.Mesh) {
  const eye=new THREE.Vector3(),last=new THREE.Vector3(Infinity,Infinity,Infinity);
  const p=new THREE.Vector3();
  glass.onBeforeRender=(_renderer,_scene,camera,geometry)=>{
    eye.setFromMatrixPosition(camera.matrixWorld);
    if(last.equals(eye))return;
    last.copy(eye);
    const position=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(glass.matrixWorld).sub(eye);
      // The slight height bias keeps a broad expanse of sky in low apertures.
      const k=.52/(p.length()+Math.max(0,p.y)*.32+3);
      uv.setXY(i,.5+p.x*k,.5-p.z*k);
    }
    uv.needsUpdate=true;
  };
}

// The visible shell and its shadow proxy share one triangulation. Raised lights
// project above the original ceiling plane, so the player sees the real ribs.
export function framedRoof(room:MapRoom, ceiling:THREE.Group, slab:THREE.Mesh,
  sky:THREE.Texture, colour:number) {
  const [cx,fy,cz]=room.position,[w,h,d]=room.size;
  const y=fy+h-room.wallThickness;
  const group=new THREE.Group();
  group.name='indoorSkylights';
  const roof=room.roof!;
  const full=roof[0].full;
  const loop=(outline:number[][])=>outline.map(([x,z])=>new THREE.Vector2(x,-z));
  const shape=new THREE.Shape(loop(roomOutline(room)));
  const frames:THREE.Matrix4[]=[];
  const beam=(a:THREE.Vector3,b:THREE.Vector3,width:number)=>{
    const tangent=b.clone().sub(a);
    const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),tangent.clone().normalize());
    frames.push(new THREE.Matrix4().compose(a.clone().lerp(b,.5),q,new THREE.Vector3(width,tangent.length()+.04,width)));
  };
  const panes:number[]=[],uv:number[]=[];
  function triangle(...points:THREE.Vector3[]){
    for(const p of points){
      panes.push(p.x,p.y+.045,p.z);
      uv.push(.5+(p.x-cx)/w,.5-(p.z-cz)/d);
    }
  }
  // Budget bays per opening, not cells per square metre. A truss spans both
  // pitches and the crown. Faceting an oval must not multiply its mullions.
  const edges:[THREE.Vector3,THREE.Vector3][]=[];
  let panesCount=0;
  for(const {outline,rise,profile} of roof){
    if(full==='open')break;
    if(!full)shape.holes.push(new THREE.Path(loop(outline)));
    const rim=outline.map(([x,z])=>new THREE.Vector3(x,y,z));
    rim.forEach((v,i)=>edges.push([v,rim[(i+1)%rim.length]]));
    const centre=rim.reduce((m,p)=>m.add(p),new THREE.Vector3()).multiplyScalar(1/rim.length);
    const top=rim.map(p=>p.clone().lerp(centre,rise ? (full ? .46 : .32) : 0).setY(y+rise));
    const quad=top.length===4;
    const major=quad && rim[0].distanceTo(rim[1])<rim[1].distanceTo(rim[2]) ? 1:0;
    const divide=quad ? Math.min(full ? 7 : 4,Math.max(2,Math.ceil(rim[major].distanceTo(rim[major+1])/(full?10:8)))):1;
    // Curvature uses small invisible triangles. Visible ribs have a separate
    // budget and follow the entire section from one eave to the other.
    if(rise>0 && profile) {
      for(let i=0;i<rim.length;i++)beam(rim[i],rim[(i+1)%rim.length],full ? .34 : .23);
      if(profile==='vault') {
        const [a,b,c,e]=[0,1,2,3].map(k=>rim[(k+major)%4]);
        const at=(u:number,v:number)=>a.clone().lerp(b,u).lerp(e.clone().lerp(c,u),v)
          .setY(y+rise*4*v*(1-v));
        const spans=Math.min(full?7:4,Math.max(2,Math.round(a.distanceTo(b)/(full?9:7))));
        const steps=16;
        for(let j=0;j<steps;j++) {
          const v=j/steps,end=(j+1)/steps;
          triangle(at(0,v),at(1,v),at(0,end));
          triangle(at(0,end),at(1,v),at(1,end));
          for(let k=0;k<=spans;k++){
            const u=k/spans;
            beam(at(u,v),at(u,end),full ? .24 : .135);
            if(k===0 || k===spans)triangle(at(u,0),at(u,v),at(u,end));
          }
        }
        const ties=full ? [.25,.5,.75] : [.5];
        for(const v of ties)beam(at(0,v),at(1,v),full ? .135 : .09);
        panesCount+=spans*(ties.length+1)+2;
      } else {
        const at=(i:number,t:number)=>rim[i].clone().lerp(centre,1-Math.cos(t))
          .setY(y+rise*Math.sin(t));
        const steps=9;
        const ribs=new Set(Array.from({length:8},(_,i)=>Math.floor(rim.length*i/8)));
        for(let i=0;i<rim.length;i++) {
          const j=(i+1)%rim.length;
          for(let k=0;k<steps;k++){
            const v=k*Math.PI/(2*steps),end=(k+1)*Math.PI/(2*steps);
            triangle(at(i,v),at(j,v),at(i,end));
            if(k<steps-1)triangle(at(j,v),at(i,end),at(j,end));
            if(ribs.has(i) && k<6)beam(at(i,v),at(i,end),.14);
            if(k===6)beam(at(i,v),at(j,v),.125);
          }
        }
        panesCount+=ribs.size+1;
      }
      continue;
    }
    const ribs=Math.min(rim.length,8);
    const bars=new Set(Array.from({length:ribs},(_,k)=>Math.floor(k*rim.length/ribs)));
    for(let i=0;i<rim.length;i++){
      const j=(i+1)%rim.length;
      const a=rim[i],b=rim[j],c=top[i],e=top[j];
      beam(a,b,full ? .34 : .22);
      if(!rise)continue;
      beam(c,e,full ? .28 : .15);
      triangle(a,b,c);triangle(c,b,e);
      if(bars.has(i))beam(a,c,full ? .34 : .16);
      if(quad && i%2===major){
        for(let k=1;k<divide;k++)beam(a.clone().lerp(b,k/divide),c.clone().lerp(e,k/divide),full ? .22 : .12);
      }
    }
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(loop(outline),[]))triangle(top[a],top[b],top[c]);
    if(quad){
      const [a,b,c,e]=[0,1,2,3].map(k=>top[(k+major)%4]);
      for(let k=1;k<divide;k++)beam(a.clone().lerp(b,k/divide),e.clone().lerp(c,k/divide),full ? .19 : .12);
      const centreBar=!rise && b.distanceTo(c)>4;
      if(centreBar)beam(a.clone().lerp(e,.5),b.clone().lerp(c,.5),.1);
      panesCount+=divide*(centreBar?2:1)+(rise?2*divide+2:0);
    }else panesCount+=1+(rise?ribs:0);
  }
  group.userData.panes=panesCount;
  const base=ceiling.children[0] as THREE.Mesh;
  if(!full) {
    const g=new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);
    const pos=g.getAttribute('position');
    for(let i=0;i<pos.count;i++)g.getAttribute('uv').setXY(i,.5+(pos.getX(i)-cx)/w,.5-(pos.getZ(i)-cz)/d);
    const mask=new THREE.Mesh(g,base.material);
    mask.name='indoorSkylightMask';
    mask.castShadow=mask.receiveShadow=true;
    mask.position.y=y;
    group.add(mask);
  }
  const glassMaterial=new THREE.MeshBasicMaterial({map:sky,side:THREE.DoubleSide,toneMapped:false});
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(panes,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  const glass=new THREE.Mesh(geometry,glassMaterial);
  glass.name='indoorSkylightGlass';
  if (full==='open') {
    // Sky backdrop viewed through the asset's own glazing. No slab, extra
    // pane, collision, depth-write or shadow over a prefabricated roof.
    // Only the upper aperture sees sky. Looking down from outside or
    // over the wall must never reveal the edge of a room-sized sky dome.
    glass.geometry.dispose();
    glass.geometry=new THREE.PlaneGeometry(w,d,18,9).rotateX(Math.PI/2);
    glass.position.set(cx,y+.02,cz);
    glass.name='indoorOpenSky';
    glassMaterial.side=THREE.FrontSide;
    glassMaterial.depthWrite=false;
    glass.renderOrder=-10;
  }
  projectRoofSky(glass);
  roofReveal(group,edges,colour);
  group.add(glass);
  if(frames.length){
    const grid=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({
      color:colour,roughness:.69,metalness:.12}),frames.length);
    frames.forEach((m,i)=>grid.setMatrixAt(i,m));
    grid.geometry.addEventListener('dispose',()=>grid.dispose());
    grid.castShadow=grid.receiveShadow=true;
    group.add(grid);
  }
  ceiling.parent!.add(group);
  // Keep the occluders in cutaway views to match the lighting in player view.
  // The invisible shadow shell remains active when ceiling meshes are hidden.
  const shadow=new THREE.Group();
  for(const m of group.children){
    if(!m.castShadow)continue;
    const proxy=m.clone() as THREE.Mesh;
    proxy.material=slab.material;
    if(proxy instanceof THREE.InstancedMesh)proxy.geometry.addEventListener('dispose',()=>proxy.dispose());
    shadow.add(proxy);
  }
  slab.parent!.add(shadow);
  return (enabled:boolean,intensity:number)=>{
    group.visible=ceiling.visible;
    base.visible=slab.visible=false;
    shadow.visible=enabled && !group.visible;
    glassMaterial.color.setHex(intensity<.1?0x213157:intensity<.3?0xd88c74:0xffffff);
  };
}
