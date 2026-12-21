import type {MapRoom} from '../shared/map';
import type {ManduckPlan} from '../shared/manduckPlan';
import {roomContainsPoint} from '../shared/roomOutline';
import type {Vec3} from '../shared/protocol';

type Point=[number,number];
export interface GalleryRequest {
  zone:string;
  form:'straight'|'L'|'U';
  openTo?:string;
}
type Plate = {name:string; position:Vec3; points:Point[]} | {issue:string};

/** The zone is an envelope, not permission to fill the entire room.
 * Clip away outside corners before opening a bay towards the lower activity.
 * All dimensions are in metres. The result uses the ordinary editable deck. */
export function galleryPlate(room:MapRoom,plan:ManduckPlan,input:GalleryRequest):Plate {
  const zone=plan.zones.find(z=>z.id===input?.zone);
  if (!zone || plan.clear?.includes(zone.id)) return {issue:'夹层分区缺失或指定留空。'};
  const {y,name}=zone;
  const fail=(reason:string)=>({issue:name+' 夹层未铺设，'+reason});
  if (y-room.position[1]<2.5 || room.position[1]+room.size[1]-room.wallThickness-y<2.2)
    return fail('楼板上下净高不足。');
  const {form}=input;
  if (!['straight','L','U'].includes(form)) return fail('需要指定 straight、L 或 U 板形。');
  const target=plan.zones.find(z=>z.id===input.openTo);
  if (form!=='straight' && (!target || target.y>=y)) return fail('缺口需朝向明确的下层分区。');

  const gap=room.wallThickness+.025;
  const left=room.position[0]-room.size[0]/2,right=left+room.size[0];
  const top=room.position[2]-room.size[2]/2,bottom=top+room.size[2];
  let x0=Math.max(zone.x-zone.width/2,left+gap),x1=Math.min(zone.x+zone.width/2,right-gap);
  let z0=Math.max(zone.z-zone.depth/2,top+gap),z1=Math.min(zone.z+zone.depth/2,bottom-gap);
  // MapRoom cuts only remove outer corners. Prefer trimming the shorter strip,
  // never spanning a recessed wall or changing the shell to fit the gallery.
  for (const cut of room.cuts??[]) {
    const west=cut.corner.endsWith('w'), north=cut.corner.startsWith('n');
    if (roomContainsPoint(room,west?x0:x1,north?z0:z1)) continue;
    const x=west ? left+cut.x+gap : right-cut.x-gap;
    const z=north ? top+cut.z+gap : bottom-cut.z-gap;
    const dx=west ? x-x0 : x1-x, dz=north ? z-z0 : z1-z;
    if (dx*(z1-z0)<dz*(x1-x0)) {
      if (west) x0=x; else x1=x;
    } else {
      if (north) z0=z; else z1=z;
    }
  }
  if (x1-x0<3 || z1-z0<3) return fail('房间切角后无法保留可用宽度。');
  const x=(x0+x1)/2,z=(z0+z1)/2;
  const tx=(target?.x??x)-x,tz=(target?.z??z)-z;
  const across=Math.abs(tz)*(x1-x0)>=Math.abs(tx)*(z1-z0);
  const sign=(across?tz:tx)<0?-1:1;
  const u=(across?x1-x0:z1-z0)/2, v=(across?z1-z0:x1-x0)/2;
  const point=(a:number,b:number):Point=>across?[a,b*sign]:[b*sign,a];
  const finish=(outline:Point[]):Plate=>({name,position:[x,y,z],points:outline.map(([a,b])=>point(a,b))});
  if (form==='straight') return finish([[-u,-v],[u,-v],[u,v],[-u,v]]);
  if (Math.abs(tx)+Math.abs(tz)<.1) return fail('上下分区同心，无法判断开口朝向。');
  // A bay needs a landing and at least one useable work strip on the sides.
  const arm=3.2, bay=2.8;
  if (2*v<arm+bay || 2*u<(form==='U'?2:1)*arm+bay)
    return fail('开敞处与侧廊无法同时放下。');
  const aim=across?tx:tz;
  const [wx,wy,wz]=plan.watch;
  const watch=Math.abs(wy-y)<.1 && Math.abs(wx-zone.x)<=zone.width/2 && Math.abs(wz-zone.z)<=zone.depth/2;
  const wu=across?wx-x:wz-z, wv=sign*(across?wz-z:wx-x);
  if (watch && (Math.abs(wu)>u || Math.abs(wv)>v)) return fail('切角后将失去观察点。');
  const edge=(a:number,b:number)=>Math.max(-v+arm,0,watch && wu>=a-.65 && wu<=b+.65 ? wv+.65 : -v);
  if (form==='L') {
    // Trimming a corner can move the centreline onto the watch point.
    // Keep the form and opening direction. Only if neither original elbow
    // works, let the side strip extend just past the watch clearance.
    for (const offset of watch ? [false,true] : [false]) {
      for (const s of aim>=0?[1,-1]:[-1,1]) {
        const elbow=Math.max(-u+arm,0,offset ? s*wu+.66 : 0);
        if (u-elbow<bay) continue;
        const lip=s>0?edge(elbow,u):edge(-u,-elbow);
        if (v-lip>=bay) return finish([[-s*u,-v],[s*u,-v],[s*u,lip],[s*elbow,lip],[s*elbow,v],[-s*u,v]]);
      }
    }
  } else {
    for (const half of [Math.min(u-arm,Math.max(bay/2,u*.46)),bay/2]) {
      const reach=u-arm-half;
      const center=Math.min(reach,Math.max(-reach,aim));
      for (const middle of [center,-reach,reach]) {
        const a=middle-half,b=middle+half,lip=edge(a,b);
        if (v-lip>=bay) return finish([[-u,-v],[u,-v],[u,v],[b,v],[b,lip],[a,lip],[a,v],[-u,v]]);
      }
    }
  }
  return fail('观察点与挑空冲突，保留原策划并报告缺口。');
}

/** Provide real operands for an optional tool, not an abstract catalogue of options.
 * The script can still use a custom outline. Recheck after authored room cuts. */
export function galleryGuide(room:MapRoom,plan:ManduckPlan) {
  const calls:string[]=[];
  for (const upper of plan.zones) {
    if (upper.y<room.position[1]+2.5) continue;
    const lower=plan.zones.filter(z=>z.y<upper.y && !plan.clear?.includes(z.id))
      .sort((a,b)=>b.target[2]-a.target[2] || b.cover-a.cover);
    const forms:('U'|'L')[]=/观演|观赛|剧场|看台|观众|听书|看戏|围观/.test(upper.name) ? ['U','L'] : ['L','U'];
    for (const form of forms) {
      const dst=lower.find(z=>!('issue' in galleryPlate(room,plan,{zone:upper.id,form,openTo:z.id})));
      if (!dst) continue;
      const input={zone:upper.id,form,openTo:dst.id};
      calls.push('api.gallery('+JSON.stringify(input)+')');
      break;
    }
    if (calls.length>=2) break;
  }
  if (!calls.length) return '';
  return '初始轮廓下可用的挑空方案，按用途每个上层区最多选一条。优先让开口朝向需要观察的下层活动，留出连续直边接楼梯，先做楼板再做家具。切角会改变可用面积。'+
    calls.join('；');
}
