import type { EditableMap } from '../shared/map';
import type { MapOperation } from '../shared/mapOperations';
import { waterBoundaryPoints } from '../shared/mapWater';
import { nearbyBoatSpace } from './manduckMooring';

const farm=/农场|农庄|田园|farm\b/i;
const river=/河|江|溪|运河|river|canal|creek/i;
const edgeRequest=/靠边|贴边|沿边|边界|边缘|边沿|edge|boundary/i;
export function waterPlanningBrief(theme:string, stage:'plan'|'layout') {
  const tips=[];
  if(farm.test(theme)||/池塘|湖泊|pond/i.test(theme))tips.push('若有农庄式主湖，参考占图 5–7%，给岸边留约 2 米连续干地，别围满物件；竞速水域、小水景和用户要求另算。');
  if(river.test(theme)) {
    if(!edgeRequest.test(theme)) tips.push('河穿场内，两岸留活动与过河点。');
    tips.push('指定河形按用户要求。自然河流随地形偏转，在活动处放宽、桥头收束，保留能伸向水面的岸地。直航段只留活动所需长度。');
    if(stage==='layout') tips.push('用 points 定中线，widths 按点给全宽，分区宽度包含岸地。');
  }
  if(river.test(theme)||/船|渡口|舟|码头|boat|dock/i.test(theme))tips.push('有船时只在停泊处按实船宽、长和吃水局部留并排双船位，空一位给变身。');
  return tips.join('');
}

export function reviewManduckWaterAndSnow(map:EditableMap,intent='',floating?:ReadonlySet<string>) {
  const operations:MapOperation[]=[],warnings:string[]=[];
  const outdoor=map.sceneMode==='outdoor'&&!map.world&&map.waterBodies.length>0;
  const berths=outdoor?nearbyBoatSpace(map,floating):[];
  if(!outdoor)return {operations,warnings,berths};
  const [width,,depth]=map.box.size;
  const theme=intent||map.name;
  const ponds=map.waterBodies.filter(w=>w.type==='lake').map(w=>{
    const p=waterBoundaryPoints(w);
    const area=Math.abs(p.reduce((sum,[x,z],i)=>{
      const [u,v]=p[(i+1)%p.length];return sum+x*v-u*z;
    },0))/2;
    const shore=Math.min(...p.map(([x,z])=>Math.min(width/2-Math.abs(x),depth/2-Math.abs(z))));
    return {area,shore};
  }).sort((a,b)=>b.area-a.area);
  const main=ponds[0];
  if(main&&farm.test(theme)&&!/赛艇|赛舟|龙舟|小水景|小水塘|小池|%/.test(theme)){
    const pct=main.area*100/(width*depth);
    if(pct<5)warnings.push(`主湖面占图 ${pct.toFixed(1)}%，低于农庄参考 5–7%，建议在规划时先留水面再配设施。`);
    if(main.shore<1.8&&!edgeRequest.test(theme))warnings.push(`主湖最窄岸距 ${Math.max(0,main.shore).toFixed(1)}m，建议留约 2m 干地。`);
  }
  for(const w of map.waterBodies){
    if(w.type!=='river'||edgeRequest.test(theme)||w.points.length<2)continue;
    const p=w.points;
    const interior=p.slice(1,-1).concat(p.slice(1).map(([x,z],i):[number,number]=>[(p[i][0]+x)/2,(p[i][1]+z)/2]));
    if(interior.every(([x,z])=>Math.min(width/2-Math.abs(x),depth/2-Math.abs(z))<w.width/2+2))
      warnings.push(`河道「${w.name}」主要贴着边界，未测到两岸均有 2m 余地的内段。`);
  }
  for(const b of berths)if(!b.candidate){
    const name=map.objects.find(o=>o.id===b.id)?.name;
    const size=b.width&&b.length?`实物 ${b.width.toFixed(2)}×${b.length.toFixed(2)}m`:'实物尺寸不确定';
    warnings.push(`「${name}」${size}，相邻水面未核到同尺寸空船位，检查船宽、吃水、岸距和其他占用。`);
  }
  return {operations,warnings,berths};
}
