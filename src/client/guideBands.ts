import type { EditableMap } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';

// Draw from the editable guide in metres. Strokes share a centreline so
// both the bends and stagger marks remain registered when it is edited.
export function paintGuideBands(ctx:CanvasRenderingContext2D, map:EditableMap, size:number) {
  for (const guide of map.guides) {
    const track=guide.tags.find(t=>/^running-[1-8]$/.test(t));
    const ink=guide.tags.find(t=>/^ink-[0-9a-f]{6}$/.test(t));
    if ((!track && !ink) || guide.points.length<2 || guide.width<=0) continue;
    const points=mapGuidePolyline(guide,512);
    const [w,,d]=map.box.size;
    ctx.save();
    ctx.translate(size/2,size/2);
    ctx.scale(size/w,-size/d);
    ctx.lineCap='butt';
    ctx.lineJoin='round';
    ctx.beginPath();
    points.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));
    if(guide.closed)ctx.closePath();
    const stroke=(width:number,color:string)=>{
      ctx.lineWidth=width;
      ctx.strokeStyle=color;
      ctx.stroke();
    };
    if(!track){
      const edge=guide.tags.find(t=>/^edge-[0-9a-f]{6}$/.test(t));
      const dash=Number(guide.tags.find(t=>/^dash-\d{1,3}$/.test(t))?.slice(5))/100;
      if(dash)ctx.setLineDash([dash,dash*.68]);
      if(edge)stroke(guide.width+Math.min(.28,guide.width*.28),'#'+edge.slice(5));
      stroke(guide.width,'#'+ink!.slice(4));
      ctx.restore();
      continue;
    }
    const lanes=Number(track.at(-1)), pitch=guide.width/lanes;
    const paint=guide.tags.includes('track-blue')?['#377494','#4287a7']:['#ae4839','#bd5241'];
    stroke(guide.width+.26,'#653e39');
    stroke(guide.width+.14,'#fff1cc');
    stroke(guide.width,paint[0]);
    // Draw alternating bands from both edges inward. This keeps the
    // kerbs round and avoids seams between successive rectangular stamps.
    for(let i=1;i*2<lanes;i++){
      stroke(guide.width-2*i*pitch+.09,'#ffefd7');
      stroke(guide.width-2*i*pitch,paint[i%2]);
    }
    if(lanes%2===0)stroke(.09,'#fff5dd');
    // Finish across the longest straight, with short stagger marks on
    // the individual lanes. Free jogging paths need no finish clutter.
    if(lanes>1 && guide.tags.includes('track-oval')){
      let best=0,x=0,z=0,a=0;
      for(let i=0;i<points.length;i++){
        const p=points[i],q=points[(i+1)%points.length];
        const len=Math.hypot(q[0]-p[0],q[1]-p[1]);
        if(len<=best)continue;
        best=len;x=p[0]*.27+q[0]*.73;z=p[1]*.27+q[1]*.73;
        a=Math.atan2(q[1]-p[1],q[0]-p[0]);
      }
      if(best>4){
        ctx.translate(x,z);ctx.rotate(a);
        ctx.fillStyle='#fff6df';
        ctx.fillRect(0,-guide.width/2,.15,guide.width);
        ctx.fillRect(.28,-guide.width/2,.06,guide.width);
        for(let j=0;j<lanes;j++){
          const y=-guide.width/2+pitch*(j+.5);
          ctx.save();
          ctx.translate(-1.08,y);ctx.rotate(Math.PI/2);
          ctx.font='bold '+Math.min(.84,.73*pitch)+'px Arial';
          ctx.textAlign='center';ctx.textBaseline='middle';
          ctx.fillText(String(lanes-j),0,0);
          ctx.restore();
          ctx.fillRect(-Math.min(best*.54,2.6+j*.76),y-.27*pitch,.12,.54*pitch);
        }
      }
    }
    ctx.restore();
  }
}
