import * as THREE from 'three';

// A deep reveal and a narrow return catch light at different heights.
// Both follow the aperture, without introducing more bars across the glass.
export function roofReveal(parent:THREE.Group,edges:[THREE.Vector3,THREE.Vector3][],colour:number){
  const spans=edges.filter(([a,b])=>a.distanceToSquared(b)>1e-10);
  if(!spans.length)return;
  const trim=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({
    color:0xffffff,roughness:.55,metalness:.13}),spans.length*3);
  trim.name='indoorRoofLiner';
  const frame=new THREE.Color(colour);
  const accent=frame.clone().lerp(new THREE.Color(colour===0x627a80?0xc1eee7:0xffd692),.6);
  const mat=new THREE.Matrix4(),scale=new THREE.Vector3();
  spans.forEach(([a,b],i)=>{
    const dir=b.clone().sub(a),mid=a.clone().lerp(b,.5);
    const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(
      0,-Math.atan2(dir.z,dir.x),Math.atan2(dir.y,Math.hypot(dir.x,dir.z)),'YXZ'));
    const band=(slot:number,width:number,h:number,down:number,tint:THREE.Color)=>{
      mat.makeRotationFromQuaternion(rotation).scale(scale.set(dir.length()+width*.43,h,width))
        .setPosition(mid.x,mid.y-down,mid.z);
      trim.setMatrixAt(i*3+slot,mat);
      trim.setColorAt(i*3+slot,tint);
    };
    band(0,.28,.34,.18,frame.clone().multiplyScalar(.63));
    band(1,.44,.095,.36,frame);
    band(2,.34,.055,.432,accent);
  });
  trim.receiveShadow=true;
  trim.geometry.addEventListener('dispose',()=>trim.dispose());
  parent.add(trim);
  return trim;
}
