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
      uv.push(.5+(p.x-cx)/w,.5-(p.z-cz)/d+p.y/h*.14);
    }
  }
  for(const {outline,rise} of roof){
    if(full==='open')break;
    if(!full)shape.holes.push(new THREE.Path(loop(outline)));
    const rim=outline.map(([x,z])=>new THREE.Vector3(x,y,z));
    const centre=rim.reduce((m,p)=>m.add(p),new THREE.Vector3()).multiplyScalar(1/rim.length);
    const top=rim.map(p=>p.clone().lerp(centre,rise?.54:0).setY(y+rise));
    for(let i=0;i<rim.length;i++){
      const j=(i+1)%rim.length;
      const a=rim[i],b=rim[j],c=top[i],e=top[j];
      beam(a,b,rim.length>12?.16:.25);
      if(!rise)continue;
      beam(c,e,.18);
      triangle(a,b,c);triangle(c,b,e);
      const ribs=Math.max(1,Math.round(a.distanceTo(b)/2.6));
      for(let k=0;k<ribs;k++) beam(a.clone().lerp(b,k/ribs),c.clone().lerp(e,k/ribs),k?.1:.19);
      const rails=Math.ceil(a.distanceTo(c)/2.3);
      for(let k=1;k<rails;k++)beam(a.clone().lerp(c,k/rails),b.clone().lerp(e,k/rails),.09);
    }
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(loop(outline),[]))triangle(top[a],top[b],top[c]);
    if(top.length===4){
      for(const [a,b,c,e] of [[0,1,3,2],[1,2,0,3]]){
        const n=Math.max(2,Math.round(top[a].distanceTo(top[b])/2.65));
        for(let k=1;k<n;k++)beam(top[a].clone().lerp(top[b],k/n),top[c].clone().lerp(top[e],k/n),.11);
      }
    }else if(!full){
      const apex=centre.clone().setY(y+rise);
      top.forEach((a,i)=>{if(i%Math.max(1,Math.round(top.length/8))===0)beam(a,apex,.11);});
    }
  }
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
