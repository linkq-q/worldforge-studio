import type { MapAsset } from '../shared/map';
import type { DressingPlan } from '../shared/mapDressing';
import { assetPlacementSize } from '../shared/assetPlacementSize';

// Interchangeable loose props, independent of the venue. The left side is
// evidence from the planner's offer. Never infer contents from a host alone.
const families: [RegExp,RegExp][] = [
  [/果筐|果篮|鲜果|水果|果盘|fruit/, /^(一串葡萄|一个苹果|单根香蕉|验果浅盘|柠檬网袋)$/],
  [/菜筐|蔬菜|菜箱|vegetable/, /^(一根黄瓜|西红柿|大白菜|包菜)/],
  [/保温杯|汽水|水杯|水壶|矿泉水|饮料|运动水|果汁|茶杯|水瓶|drink/, /^(带青柠的水杯|柑橘汽水罐|矿泉水|果汁瓶|青柠果汁杯|山楂汁)/],
  [/笔记本(?!电脑)|练习册|文件|单据|签字|文具|钢笔|记录本|stationery/, /^(钢笔|异形笔)/],
  [/点心|甜品|蛋糕|甜点|甜品盘|dessert/, /^(果冻|布丁|叉烧菠萝包|抹茶草莓卷蛋糕)/],
  [/工具箱|扳手|机修|维修包|修理包|toolbox/, /^扳手/],
  [/毛巾|浴巾|towel/, /毛巾$/],
  [/书本|杂志|诗集|读物|reading/, /^(合上.+杂志|诗集)$/],
  [/遮阳帽|渔夫帽|草帽|太阳帽/, /遮阳帽|渔夫帽|草帽/],
  [/盆栽|花盆|盆花|多肉|potted-plant/, /小盆多肉|手捏蓝白胖花瓶/],
];
const shortName=(a:MapAsset)=>a.name.split('｜').at(-1)!.trim();
export function offerDetailAlternatives(
  plans:DressingPlan[], available:ReadonlyMap<string,MapAsset>, stock:readonly MapAsset[], intent:string, seed:number
) {
  if (!stock.length || /只放|只要|只有|不要|不得|不放|不许|禁止|全是|限定|仅有|仅限|指定|一模一样|完全相同|整齐划一|留空|\b(only|exactly|identical|without|exclude|avoid|no)\b/i.test(intent)) return [];
  const uses=new Map<string,number>();
  for(const plan of plans)for(const id of plan.items)uses.set(id,(uses.get(id)??0)+plan.hosts.length);
  const candidates=stock.filter(a=>a.libraryMetadata?.enabled!==false &&
    a.libraryMetadata?.analysisStatus!=='pending' && a.tags?.includes('place-surface') &&
    !a.tags.some(t=>['wall-mounted','place-ground','place-wall','place-ceiling','subject-specific'].includes(t)));
  const pool=new Map<number,MapAsset[]>();
  const extras=new Map<string,MapAsset>();
  for(const [index,plan] of plans.entries()){
    if(plan.accessory || plan.part || !['inside','top','seat'].includes(plan.at) ||
      plan.items.length<2 || plan.items.length>=8) continue;
    const lists:MapAsset[][]=[];
    for(const [i,[cue,match]] of families.entries()){
      if(!plan.items.some(id=>(uses.get(id)??0)>=3 && cue.test(available.get(id)?.name??''))) continue;
      if(!pool.has(i))pool.set(i,candidates.filter(a=>match.test(shortName(a)) &&
        Math.max(...assetPlacementSize(a).dimensions)<=1.05).sort((a,b)=>a.id.localeCompare(b.id)));
      const options=pool.get(i)!.filter(a=>!plan.items.includes(a.id) &&
        (plan.at!=='seat' || !a.tags?.includes('use-food') || /瓶|罐|矿泉水/.test(a.name)));
      if (!options.length)continue;
      const first=Math.abs((seed|0)+index+i)%options.length;
      lists.push([...options.slice(first),...options.slice(0,first)]);
    }
    // Rotate within each function. Do not turn the same two spare choices
    // into another identical kit in every district.
    const added:string[]=[];
    for(let k=0;k<3 && added.length<Math.min(4,8-plan.items.length);k++){
      for(const list of lists){
        const next=list[k];
        if(!next || added.includes(next.id))continue;
        added.push(next.id);
        extras.set(next.id,next);
        if(added.length>=Math.min(4,8-plan.items.length))break;
      }
    }
    if(added.length) {
      plan.alternatives=added;
      plan.items=plan.items.concat(added);
    }
  }
  return [...extras.values()];
}
