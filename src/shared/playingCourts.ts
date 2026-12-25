import { getMapAssetLocalBounds, sampleTerrainHeight,type EditableMap } from './map';
import { roomContainsPoint } from './roomOutline';

export type CourtSport = 'badminton'|'volleyball'|'basketball'|'football';
export function courtSport(alias:string,description:string,brief:string,assetName=''): CourtSport|undefined {
  const name=assetName+' '+alias;
  if (/球网袋|网袋|玩具|奖杯|纪念|迷你|收纳|挂画|toy|miniature/i.test(name)) return;
  if (/篮球架|篮板架|篮球框|篮球筐|篮球柱|basketball (?:stand|hoop)/i.test(name)) return 'basketball';
  if (/足球门|足球球门|soccer goal|football goal/i.test(name)) return 'football';
  if (!/球网|网架|网柱|(?:badminton|volleyball) net/i.test(name) || /乒乓/.test(name)) return;
  for (const text of [name,description,brief]) {
    if (/羽毛球|badminton/i.test(text)) return 'badminton';
    if (/排球|volleyball/i.test(text)) return 'volleyball';
  }
}
export interface PlayingCourt {
  sport:CourtSport; half?:boolean; x:number; y:number; z:number; yaw:number; width:number; length:number;
}

export function netEnvelope(sport:'volleyball'|'badminton',a:number,b:number) {
  if (Math.max(a,b)<4 || Math.min(a,b)>2) return;
  const w=sport==='volleyball'?9:6.1;
  const d=sport==='volleyball'?18:13.4;
  const scale=Math.max(.65,Math.min(sport==='volleyball'?1.05:1.48,
    (Math.max(a,b)-(sport==='volleyball'?.8:.15))/w));
  return {width:w*scale,length:d*scale};
}

/** The marking belongs to a fixture, so the stored map needs no duplicate coordinates. */
export function playingCourts(map:EditableMap) {
  const fixtures=map.objects.filter(o=>o.courtSport && o.visible && !o.parentId);
  const result:PlayingCourt[]=[];
  if (!fixtures.length) return result;
  const used=new Set<string>();
  const [w,,d]=map.box.size;
  for (const o of fixtures) {
    if (used.has(o.id)) continue;
    const sport=o.courtSport!,t=o.transform;
    let [x,y,z]=t.position,yaw=t.rotation[1],width:number,length:number;
    const half=sport==='basketball' && o.halfCourt;
    if(half) {
      length=11; width=13.5;
      x+=Math.sin(yaw)*(length/2-.6);
      z+=Math.cos(yaw)*(length/2-.6);
    } else if (sport==='basketball'||sport==='football') {
      const opposed=fixtures.flatMap(other=>{
        if (other===o || other.halfCourt || used.has(other.id) || other.courtSport!==sport) return [];
        const {position:p,rotation:r}=other.transform;
        const u=p[0]-x,v=p[2]-z,span=Math.hypot(u,v);
        const dot=(a:number)=>Math.sin(a)*u+Math.cos(a)*v;
        return span>=10 && span<=50 && Math.abs(p[1]-y)<.1 &&
          dot(yaw)>.98*span && dot(r[1])<-.98*span ? [{other,u,v,span}] : [];
      }).sort((a,b)=>a.span-b.span)[0];
      if (!opposed) continue;
      used.add(opposed.other.id);
      x+=opposed.u/2;z+=opposed.v/2;yaw=Math.atan2(opposed.u,opposed.v);
      length=opposed.span; width=length*(sport==='basketball'?15/28:.63);
    } else {
      // Unscaled assets use unit size. With explicit dimensions both size
      // and the normalizing scale are present. Match the renderer in both.
      const asset=map.assets?.find(a=>a.id===o.assetId);
      const bounds=asset && getMapAssetLocalBounds(asset);
      const span=(i:0|2)=>bounds ? (bounds.max[i]-bounds.min[i])*Math.abs(t.scale[i]*t.size[i]) : t.size[i];
      const a=span(0),b=span(2);
      const net=netEnvelope(sport,a,b);
      if (!net) continue;
      if (b>a) yaw+=Math.PI/2;
      width=net.width;length=net.length;
    }
    const floor=map.room?.position[1]??sampleTerrainHeight(map,x,z);
    if (Math.abs(y-floor)>.25 || map.visualSemantics.zones.some(s=>s.marking==='chalk' ||
      s.region?.kind==='path' && s.region.width<.6 && s.material==='concrete')) continue;
    const c=Math.cos(yaw),s=Math.sin(yaw);
    const fits=(q:number)=>{
      for (const i of [-1,0,1]) for (const j of [-1,0,1]) {
        const u=x+(c*i*width+s*j*length)*q/2,v=z+(c*j*length-s*i*width)*q/2;
        if (map.room ? !roomContainsPoint(map.room,u,v,.23) :
          (Math.abs(u)>w/2-.3 || Math.abs(v)>d/2-.3 || Math.abs(sampleTerrainHeight(map,u,v)-floor)>.01)) return false;
      }
      for(const prev of result) {
        const dx=x-prev.x,dz=z-prev.z;
        if ([yaw,prev.yaw].every(angle=>[angle,angle+Math.PI/2].every(a=>{
          const span=(r:number,b:number,l:number)=>Math.abs(Math.cos(a-r))*b+Math.abs(Math.sin(a-r))*l;
          return Math.abs(dx*Math.cos(a)-dz*Math.sin(a))*2<span(yaw,width,length)*q+span(prev.yaw,prev.width,prev.length);
        }))) return false;
      }
      return true;
    };
    const scale=(sport==='football'||sport==='basketball'?[1]:[1,.96,.92,.86,.8,.74]).find(fits);
    if (scale) result.push({sport,...(half?{half:true}:{}),x,y:floor,z,yaw,width:width*scale,length:length*scale});
  }
  return result;
}
