import * as THREE from 'three';
import type { PlayingCourt } from '../shared/playingCourts';

/** All strokes share the net's local X and the play axis Z. No floor colliders. */
export function playingCourtPaint({x,y,z,yaw,sport,width,length,half}:PlayingCourt) {
  const canvas=document.createElement('canvas');
  canvas.height=2048;
  canvas.width=Math.round(canvas.height*width/length);
  const ctx=canvas.getContext('2d')!;
  const w=width/2,l=length/2;
  ctx.translate(canvas.width/2,canvas.height/2);
  ctx.scale(canvas.width/width,canvas.height/length);
  const net=sport==='volleyball'||sport==='badminton';
  ctx.fillStyle=({volleyball:'#bf6134',badminton:'#086851',football:'#358052',basketball:'#126589'})[sport];
  ctx.fillRect(-w,-l,width,length);
  const stripe=net?.085:.125;
  ctx.strokeStyle='#fff9df';ctx.lineWidth=stripe;
  const line=(a:number,b:number,u:number,v:number)=>{
    ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(u,v);ctx.stroke();
  };
  ctx.strokeRect(-w+stripe/2,-l+stripe/2,width-stripe,length-stripe);
  if(!half)line(-w,0,w,0);
  if (sport==='badminton') {
    for (const sign of [-1,1]) {
      const sideline=sign*w*5.18/6.1,serve=sign*l*1.98/6.7;
      line(sideline,-l,sideline,l);line(-w,serve,w,serve);
      line(-w,sign*l*5.94/6.7,w,sign*l*5.94/6.7);line(0,serve,0,l*sign);
    }
  } else if(sport==='volleyball') {
    for (const sign of [-1,1]) line(-w,sign*l/3,w,sign*l/3);
  } else {
    const hoop=sport==='basketball';
    const circle=(u:number,v:number,r:number,a=0,b=2*Math.PI)=>{
      ctx.beginPath();ctx.arc(u,v,r,a,b);ctx.stroke();
    };
    if(half)ctx.rotate(Math.PI);
    else circle(0,0,w*.24);
    for(let i=0;i<(half?1:2);i++){
      const u=w*.325,v=half?l-5.2:l*.58;
      ctx.fillStyle=hoop?'#b7553f':'#286842';
      ctx.fillRect(-u,v,2*u,l-v);ctx.strokeRect(-u,v,2*u,l-v);
      if(hoop){
        const arc=w*(half?.965:.88);
        circle(0,v,.24*w);circle(0,l*.89,arc,Math.PI,Math.PI*2);
        for(const sign of [-1,1])line(sign*arc,l*.89,sign*arc,l);
      } else ctx.strokeRect(-w*.58,l*.72,w*1.16,l*.28);
      ctx.rotate(Math.PI);
    }
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=8;
  const material=new THREE.MeshStandardMaterial({map:texture,roughness:.84,transparent:true,opacity:.88,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-3});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,length),material);
  mesh.name='court:'+sport;
  mesh.rotation.order='YXZ';mesh.rotation.set(-Math.PI/2,yaw,0);
  mesh.position.set(x,y+.003,z);
  mesh.receiveShadow=true;
  return mesh;
}
