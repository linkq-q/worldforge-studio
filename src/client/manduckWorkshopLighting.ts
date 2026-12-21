import * as THREE from 'three';
import { getMapObjectVisualAabbs, type EditableMap, type ManduckIndoorPreset } from '../shared/map';
import { foundationContainsLocalPoint } from '../shared/mapFoundation';
import { roomContainsPoint } from '../shared/roomOutline';

/** Small, shared reflection probe adapted from the game's museumSurfaces.
 * In a room without a sky, dark metal would otherwise reflect black. */
export function createIndoorReflection(): THREE.DataTexture {
  const width=128, height=64;
  const pixels=new Uint16Array(width*height*4);
  const half=THREE.DataUtils.toHalfFloat;
  for(let y=0;y<height;y++) {
    const elevation=((y+.5)/height-.5)*Math.PI;
    const row=Math.exp(-(((elevation-.62)/.17)**2));
    const wall=.58*Math.exp(-(((elevation-.06)/.27)**2));
    const base=.13+.21*Math.max(0,Math.sin(elevation));
    for(let x=0;x<width;x++) {
      const azimuth=((x+.5)/width-.5)*Math.PI*2;
      const lamp=5.8*row*Math.cos(3*azimuth+.48)**12;
      pixels.set([half(base+wall+lamp),half(base*.79+wall*.73+lamp*.78),
        half(base*.65+wall*.54+lamp*.53),half(1)],4*(y*width+x));
    }
  }
  const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.HalfFloatType);
  texture.mapping=THREE.EquirectangularReflectionMapping;
  texture.colorSpace=THREE.LinearSRGBColorSpace;
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

interface LightProfile {
  focus: RegExp;
  bounce: string;
  lift: number;
  point: string;
  intensity: number;
  height: number;
  fill: string;
}

// Three.js light units in this renderer differ from the game's sun and HDRI.
// Only the local colour, relative height and placement strategy are shared.
export const indoorLightProfiles: Record<ManduckIndoorPreset, LightProfile> = {
  'warm-workshop': {
    focus:/工作台|炉|酿|缸|茶灶|长桌|案|工台|counter|bench|kettle/i,
    bounce:'#ffdfba', lift:.33, point:'#ffbd75', intensity:42, height:2.85, fill:'#9dcced'
  },
  'clean-daylight': {
    focus:/诊|观察|化验|护理|候|接待|泊座|器械|柜|reception|exam|lab/i,
    bounce:'#f5fbff', lift:.36, point:'#fff3da', intensity:39, height:3.9, fill:'#c0e5ff'
  },
  gallery: {
    focus:/展台|陈列|标本|雕|石像|画框|展柜|博物|鉴定|plinth|exhibit|sculpture/i,
    bounce:'#fff1d7', lift:.36, point:'#ffe2b5', intensity:35, height:3.55, fill:'#ffdfa3'
  }
};

/** Wall lamps keep their short throw even when hung high in a tall hall. */
export function wallLampIds(map: EditableMap) {
  const ids = new Set(map.assets?.filter(a => a.light && a.tags?.some(t =>
    t === 'wall-mounted' || t === 'place-wall' || t === 'use-wall')).map(a => a.id));
  return new Set(map.objects.filter(o => o.assetId && ids.has(o.assetId)).map(o => o.id));
}

/** Warm work surfaces + cooler window bounce, adapted from the game's
 * alchemyInteriorLighting. Use spare local light slots, never a second budget. */
export function workshopLighting(map: EditableMap, sparePoints: number, spareSpots: number) {
  const room=map.room;
  const id=map.lighting.indoorPreset;
  if (!room || map.sceneMode!=='indoor' || !id) return;
  const profile=id==='workshop' ? undefined : indoorLightProfiles[id];
  const rig=new THREE.Group();
  rig.name=profile ? 'manduck:'+id : 'manduckWorkshop';
  const [cx,floor,cz]=room.position, [w,h,d]=room.size;
  const inside=([x,y,z]:number[])=>Math.abs(x-cx)<w/2-.3 && Math.abs(z-cz)<d/2-.3 && y>=floor-.1 && y<floor+h;
  const visible=map.objects.filter(o=>o.visible && !o.foundation && !o.light && inside(o.transform.position));
  const works=visible.filter(o=>/台|桌|柜|桌案|吧|摊|工作|书架|展架|bench|table|desk|counter/i.test(o.name));
  const emitters=new Set(map.assets?.filter(a=>a.light?.kind==='point').map(a=>a.id));
  const sconces=wallLampIds(map);
  const pendants=profile ? visible.filter(o=>o.light!==null && !sconces.has(o.id) && o.transform.position[1]-floor>=Math.max(2.5,h*.46)
    && (emitters.has(o.assetId??'') || /吊灯|顶灯|环灯|悬灯|工灯|pendant|chandelier|ceiling.?light/i.test(o.name))) : [];
  const focus=profile ? visible.filter(o=>profile.focus.test(o.name) && !/灯|lamp|light/i.test(o.name)) : [];
  // Geometry and role tags work for unfamiliar names too.
  const anchors=new Set((map.assets??[]).filter(a=>a.tags?.includes('role-anchor')).map(a=>a.id));
  const decorated=new Set(visible.map(o=>o.parentId).filter(Boolean));
  const stock=new Set((map.assets??[]).filter(a=>a.tags?.some(t=>/^carry-(inside|top|seat|under)$/.test(t))).map(a=>a.id));
  // A sparse focus list used to strand all lamps at one end of a large room.
  // Keep its first pick, then distribute the rest over other activity areas.
  const areas=profile ? [...new Set([...focus,...works,...visible.filter(o=>stock.has(o.assetId??'') || anchors.has(o.assetId??''))])]
    .filter(o=>!o.parentId && !o.roomOpeningId && o.light!==null && !emitters.has(o.assetId??'')) : works;
  if (!areas.length && profile) areas.push(...visible.filter(o=>!o.parentId && !o.roomOpeningId && o.light!==null));
  const slots=Math.min(sparePoints,Math.max(1,Math.ceil(w*d/210)),5);
  const subjects=areas.slice();
  const targets=subjects.map(o=>o.transform.position);
  if (!targets.length && !profile) targets.push([cx,floor,cz]);
  const volumes=profile && targets.length ? getMapObjectVisualAabbs(map) : [];
  const byId=new Map(volumes.map(b=>[b.objectId,b]));
  const focused=new Set(focus.map(o=>o.id));
  // Reserve one of the existing fills for a used bay below a mezzanine.
  // A lighting target on the upper floor must not steal the bay below it.
  const decks=profile && !map.renderSchemeId ? map.objects.filter(o=>o.visible && !o.parentId &&
    o.foundation?.top==='level' && o.foundation.support==='deck') : [];
  const cover=([x,y,z]:number[])=>decks.reduce((limit,o)=>{
    const {position:[u,v,r],rotation:[,yaw]}=o.transform, slab=o.foundation!;
    const roof=v-slab.thickness, c=Math.cos(yaw),s=Math.sin(yaw);
    return roof-y>=2.55 && roof<limit && foundationContainsLocalPoint(slab,c*(x-u)-s*(z-r),s*(x-u)+c*(z-r))
      ? roof : limit;
  },Infinity);
  const covered=new Map(areas.map(o=>[o.id,cover(o.transform.position)]));
  const chosen:THREE.Vector3[]=[];
  // Spread the pools across activity islands instead of adding a bulb per copy.
  for(let i=0;i<slots && targets.length;i++){
    let best=-Infinity, index=0;
    targets.forEach(([x,y,z],j)=>{
      const p=new THREE.Vector3(x,y,z);
      const score=i ? Math.min(...chosen.map(q=>q.distanceToSquared(p))) :
        -((x-cx)**2+(z-cz)**2+(y-floor)**2) + (focused.has(subjects[j]?.id) ? w*w+d*d : 0);
      // Prefer an occupied work surface in cover, then an unlit landmark.
      // Keep a minimum separation, including when a whole bank shares a tag.
      const subject=subjects[j];
      const sheltered=i===0 && Number.isFinite(covered.get(subject?.id));
      const lead=profile && anchors.has(subject?.assetId??'') && (!i || score>=30);
      const bonus=(w*w+d*d)*((sheltered ? 8 : 0) + (sheltered && decorated.has(subject.id) ? 4 : 0)
        + (lead ? 2 : 0));
      if (score+bonus>best) {best=score+bonus;index=j}
    });
    if(i && best<30) break;
    const [x,y,z]=targets.splice(index,1)[0];
    const subject=subjects.splice(index,1)[0];
    chosen.push(new THREE.Vector3(x,y,z));
    const light=new THREE.PointLight(profile?.point ?? '#ffcb89',profile?.intensity ?? 46,11,2);
    light.position.set(x,Math.min(floor+h-.25,y+(profile?.height ?? 3.1)),z);
    if (profile) {
      // Reflected light against a cabinet is useful. A point source within
      // centimetres of plaster blows out an entire wall at player height.
      const xMargin=Math.min(3,w*.27), zMargin=Math.min(3,d*.27);
      light.position.x=THREE.MathUtils.clamp(x,cx-w/2+xMargin,cx+w/2-xMargin);
      light.position.z=THREE.MathUtils.clamp(z,cz-d/2+zMargin,cz+d/2-zMargin);
      const b=byId.get(subject?.id);
      if (b && b.max[1]-b.min[1]>1.65 && !subject.parentId) {
        const angle=subject.transform.rotation[1],sn=Math.sin(angle),cs=Math.cos(angle);
        const depth=(Math.abs(sn)*(b.max[0]-b.min[0])+Math.abs(cs)*(b.max[2]-b.min[2]))/2;
        const height=Math.min(floor+h-Math.min(h*.3,2),Math.max(light.position.y,b.max[1]+.24));
        // A bulb in the cabinet or just above its lid never lights the contents.
        for (const side of [-1.2,1.2,0]) {
          const u=x+sn*(depth+2.15)+cs*side, v=z+cs*(depth+2.15)-sn*side;
          if (!roomContainsPoint(room,u,v) || Math.abs(u-cx)>w/2-xMargin || Math.abs(v-cz)>d/2-zMargin ||
              volumes.some(p=>p.min[1]<height+.45 && p.max[1]>height-.45 &&
                u>p.min[0]-.45 && u<p.max[0]+.45 && v>p.min[2]-.45 && v<p.max[2]+.45)) continue;
          light.position.set(u,height,v);
          break;
        }
      }
      const roof=covered.get(subject?.id) ?? Infinity;
      if (Number.isFinite(roof)) {
        const high=Math.min(roof-.78,Math.max(light.position.y,y+2.6));
        // Offset across the worktop instead of bleaching its exposed centre.
        const angle=subject.transform.rotation[1];
        for (const side of [-1,1,0]) {
          const u=light.position.x+Math.cos(angle)*side*1.1, v=light.position.z-Math.sin(angle)*side*1.1;
          if (cover([u,y,v])!==roof || !roomContainsPoint(room,u,v) ||
            volumes.some(p=>p.min[1]<high+.32 && p.max[1]>high-.32 &&
              u>p.min[0]-.4 && u<p.max[0]+.4 && v>p.min[2]-.4 && v<p.max[2]+.4)) continue;
          light.position.set(u,high,v);
          light.name='shelteredWorkLight';
          break;
        }
      }
      light.position.y=Math.min(light.position.y,floor+h-Math.min(h*.3,2));
      // Bound the incident energy on low ceilings and bright work surfaces.
      const top=b ? Math.min(b.max[1],light.position.y) : y;
      const dist=Math.hypot(light.position.x-x,light.position.y-top,light.position.z-z);
      light.intensity=Math.min(light.intensity,Math.max(6,(light.name==='shelteredWorkLight' ? 7.8 : 3.2)*dist*dist));
    }
    if (profile && anchors.has(subject?.assetId??'') && !light.name) light.name='activityLight';
    rig.add(light);
  }
  // The asset may be purely visual. Put remaining beams UNDER its shade
  // and pick nearby activity islands instead of lighting an arbitrary corner.
  if (profile && pendants.length && spareSpots>0) {
    const pools:THREE.Vector3[]=[];
    const area=areas.filter(o=>o.transform.position[1]<floor+h*.6 && !/灯|lamp|light/i.test(o.name));
    const free=area.filter(o=>!Number.isFinite(covered.get(o.id)));
    // Pair actual fittings with useful subjects. A central pendant over an
    // empty aisle is rarely the best key. A slanted beam lights the front.
    const aims:THREE.Vector3[]=[];
    for(let i=0;i<spareSpots && pendants.length;i++) {
      let best=-Infinity, index=-1;
      const target=new THREE.Vector3();
      for (let j=0;j<pendants.length;j++) {
        const [x,y,z]=pendants[j].transform.position;
        if (pools.some(p=>(p.x-x)**2+(p.z-z)**2<30)) continue;
        const rise=y-floor;
        if (index<0) {index=j;target.set(x,floor+.85,z)}
        for (const subject of free) {
          const [u,v,w]=subject.transform.position;
          const dy=y-v, distance=Math.hypot(u-x,w-z);
          if (dy<3 || distance>Math.min(12,dy*1.18) || aims.some(p=>(p.x-u)**2+(p.z-w)**2<42)) continue;
          const height=byId.get(subject.id)?.max[1] ?? v+1;
          const point=v+THREE.MathUtils.clamp((height-v)*.66,.78,dy*.56);
          const weight=(anchors.has(subject.assetId??'') ? 8 : 0) + (decorated.has(subject.id) ? 3 : 0)
            + (focused.has(subject.id) ? 1 : 0) - Math.abs(distance-rise*.54)/rise;
          if (weight>best) {index=j;best=weight;target.set(u,point,w)}
        }
      }
      if(index<0) break;
      const [x,y,z]=pendants.splice(index,1)[0].transform.position;
      const origin=new THREE.Vector3(x,y-.18,z);
      pools.push(origin);
      aims.push(target);
      const distance=origin.distanceTo(target);
      const reach=THREE.MathUtils.clamp(distance*.52,2.6,6.5);
      const power=(best>5 ? 8.4 : best>0 ? 5.6 : 3.4)*(map.lighting.indoorDaylight ? .6 : 1);
      const beam=new THREE.SpotLight(profile.point,Math.min(1650,power*distance**2),Math.max(9,distance*1.85),
        Math.atan2(reach,distance),.82,2);
      if (!i) beam.name='activityKey';
      beam.position.copy(origin);
      beam.target.position.copy(target);
      rig.add(beam,beam.target);
    }
  } else if(id==='gallery' && profile) {
    // Aim across rather than down through the exhibit. No independent light
    // budget: authored spotlights and points always retain their slots.
    if (!chosen.length) chosen.push(new THREE.Vector3(...(areas[0]?.transform.position ?? [cx,floor,cz])));
    const targets=chosen.filter(p=>!Number.isFinite(cover(p.toArray())));
    for (const target of targets.slice(0,spareSpots)) {
      const beam=new THREE.SpotLight(profile.fill,72,14,Math.PI/5,.77,2);
      beam.position.set(target.x+(cx-target.x)*.2, Math.min(floor+h-.3,target.y+5.15), target.z+(cz-target.z)*.22);
      beam.target.position.copy(target);
      beam.target.position.y=Math.min(beam.position.y-.1,target.y+.92);
      if (sconces.size && !map.renderSchemeId) {
        // Grazing light on the exhibit rather than a long beam from the wall.
        const dist=beam.position.distanceTo(beam.target.position);
        beam.intensity=Math.min(330,dist*dist*(map.lighting.indoorDaylight ? 4 : 7));
        if (target===targets[0]) beam.name='activityKey';
      }
      rig.add(beam,beam.target);
    }
  } else if(spareSpots>0 && !room.openings.some(o=>o.kind==='window')){
    const window=visible.find(o=>/窗|天井|天光|门厅/.test(o.name));
    const x=window?.transform.position[0]??cx+w*.26;
    const z=window?.transform.position[2]??cz+d*.43;
    const cool=new THREE.SpotLight(profile?.fill ?? '#aacff1',id==='clean-daylight'?124:98,22,Math.PI/3,.8,2);
    cool.position.set(x,floor+Math.min(h*.75,7),z);
    cool.target.position.set(cx+(x-cx)*.46,floor+1,cz+(z-cz)*.25);
    rig.add(cool,cool.target);
  }
  return rig;
}
