import * as THREE from 'three';
import type { EditableMap } from '../shared/map';

/** Warm work surfaces + cooler window bounce, adapted from the game's
 * alchemyInteriorLighting. Use spare local light slots, never a second budget. */
export function workshopLighting(map: EditableMap, sparePoints: number, spareSpots: number) {
  const room=map.room;
  if (!room || map.sceneMode!=='indoor' || map.lighting.indoorPreset!=='workshop') return;
  const rig=new THREE.Group();
  rig.name='manduckWorkshop';
  const [cx,floor,cz]=room.position, [w,h,d]=room.size;
  const inside=([x,y,z]:number[])=>Math.abs(x-cx)<w/2-.3 && Math.abs(z-cz)<d/2-.3 && y>=floor-.1 && y<floor+h;
  const visible=map.objects.filter(o=>o.visible && !o.foundation && !o.light && inside(o.transform.position));
  const works=visible.filter(o=>/台|桌|柜|桌案|吧|摊|工作|书架|展架|bench|table|desk|counter/i.test(o.name));
  const areas=works.length ? works : visible;
  const slots=Math.min(sparePoints, Math.max(1,Math.ceil(w*d/210)),5);
  const targets=areas.map(o=>o.transform.position);
  if (!targets.length) targets.push([cx,floor,cz]);
  const chosen:THREE.Vector3[]=[];
  // Spread the pools across activity islands instead of adding a bulb per copy.
  for(let i=0;i<slots && targets.length;i++){
    let best=-Infinity, index=0;
    targets.forEach(([x,y,z],j)=>{
      const p=new THREE.Vector3(x,y,z);
      const score=i ? Math.min(...chosen.map(q=>q.distanceToSquared(p))) :
        -((x-cx)**2+(z-cz)**2+(y-floor)**2);
      if (score>best) {best=score;index=j}
    });
    if(i && best<30) break;
    const [x,y,z]=targets.splice(index,1)[0];
    chosen.push(new THREE.Vector3(x,y,z));
    const light=new THREE.PointLight('#ffcb89',46,11,2);
    light.position.set(x,Math.min(floor+h-.25,y+3.1),z);
    rig.add(light);
  }
  if(spareSpots>0 && !room.openings.some(o=>o.kind==='window')){
    const window=visible.find(o=>/窗|天井|天光|门厅/.test(o.name));
    const x=window?.transform.position[0]??cx+w*.26;
    const z=window?.transform.position[2]??cz+d*.43;
    const cool=new THREE.SpotLight('#aacff1',98,22,Math.PI/3,.8,2);
    cool.position.set(x,floor+Math.min(h*.75,7),z);
    cool.target.position.set(cx+(x-cx)*.46,floor+1,cz+(z-cz)*.25);
    rig.add(cool,cool.target);
  }
  return rig;
}
