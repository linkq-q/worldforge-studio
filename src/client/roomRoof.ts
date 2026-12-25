import * as THREE from 'three';
import type { MapRoom } from '../shared/map';
import { roomOutline } from '../shared/roomOutline';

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
  let panesCount=0;
  for(const {outline,rise} of roof){
    if(full==='open')break;
    if(!full)shape.holes.push(new THREE.Path(loop(outline)));
    const rim=outline.map(([x,z])=>new THREE.Vector3(x,y,z));
    const centre=rim.reduce((m,p)=>m.add(p),new THREE.Vector3()).multiplyScalar(1/rim.length);
    const top=rim.map(p=>p.clone().lerp(centre,rise ? (full ? .46 : .32) : 0).setY(y+rise));
    const quad=top.length===4;
    const major=quad && rim[0].distanceTo(rim[1])<rim[1].distanceTo(rim[2]) ? 1:0;
    const divide=quad ? Math.min(full ? 7 : 4,Math.max(2,Math.ceil(rim[major].distanceTo(rim[major+1])/(full?10:8)))):1;
    const ribs=Math.min(rim.length,8);
    const bars=new Set(Array.from({length:ribs},(_,k)=>Math.floor(k*rim.length/ribs)));
    for(let i=0;i<rim.length;i++){
      const j=(i+1)%rim.length;
      const a=rim[i],b=rim[j],c=top[i],e=top[j];
      beam(a,b,full ? .34 : .22);
      if(!rise)continue;
      beam(c,e,full ? .28 : .15);
      // On a conservatory only, tie the long rafters together at the same
      // height all around. A single light band keeps the ridge sky open.
      if (full && rise >= 2) {
        beam(a.clone().lerp(c,.44),b.clone().lerp(e,.44),.115);
        panesCount+=quad && i%2===major ? divide : 1;
      }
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
      panesCount+=divide+(rise?2*divide+2:0);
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
    if(m===glass)continue;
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
