import { readManduckBrief } from '../shared/manduckPlan';
import type { MapAsset } from '../shared/map';
import { assetPlacementSize, footprintClass } from '../shared/assetPlacementSize';
import { isBuildingModule } from '../shared/manduckVariety';
import { MANDUCK_SCENE_LIBRARY } from '../shared/manduckLibrary';
import { assetKit, assetSpatialRole } from '../shared/mapAssetMetadata';
import activities from '../../assets/manduck/activities.json';

/** Catalogue titles can change. A vetted model may carry its original
 * commission, but a near name or a near requested size is never a match. */
export function fitsStockRequest(asset: MapAsset, name: string, size: readonly number[]) {
  const actual=assetPlacementSize(asset).dimensions;
  if (asset.name===name && actual.every((n,i)=>Math.abs(n-size[i])<.005)) return true;
  const source=asset.libraryMetadata?.sourceSpec;
  return source?.name===name && Array.isArray(source.dimensions) && source.dimensions.length===3 && size.length===3 && size.every((n,i)=>n===source.dimensions[i]
    && actual[i]<=n+.005 && actual[i]>=n*.97);
}

export function sceneEntry(asset: MapAsset) {
  return asset.libraryId === MANDUCK_SCENE_LIBRARY;
}
const family = (a: MapAsset) => a.tags?.find((t) => t.startsWith('use-'))?.slice(4) ?? 'common';

// A broad family is useful for finding furniture, but a purpose-built
// machine needs evidence of the activity. Generic pieces only get a boost.
const purposes = new Map<string, { matches: RegExp; specific: boolean }>();
for (const group of activities) {
  // Match English words, not fragments like "pet" in "carpet". A palette
  // description such as 蜂蜜木色 is not evidence of an activity.
  const matches=new RegExp(group.terms.map(term=>{
    const word=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return /^[a-z]/i.test(term) ? '\\b'+word+'\\b' : word+'(?!木?色|色调|纹理)';
  }).join('|'),'i');
  for (const id of [...Object.keys(group.specific ?? {}), ...(group.tags ?? [])])
    purposes.set(id, {matches, specific: true});
  for (const id of Object.keys(group.related ?? {}))
    purposes.set(id, {matches, specific: false});
}

// Shape and finish can rank a generic model but cannot establish the subject
// of a themed one. Keep short, meaningful subjects (夜诊, 双鹅, 乐席) eligible.
const descriptors = new Set(['实背','双联','双开','开间','穿堂','条纹','阶梯','弧形','弧顶','弧幕','扇形','实心','立式',
  '黄铜','金边','红边','玻璃','红漆','朱漆','蓝色','黄色','红白','薄荷','青绿','奶油','金黄','月牙',
  '托盘','短椅','矮台','柜台','门架','灯窗','吊灯','壁灯','挂架','箱堆','短台','小窗','小镇']);
function relevance(a: MapAsset, label: string, brief: string, activity = brief) {
  const subject=a.tags?.includes('subject-specific');
  const direct = affinity(label, subject ? activity : brief, subject);
  const purpose = purposes.get(a.id) ?? purposes.get(a.tags?.find(t=>purposes.has(t)) ?? '');
  if (!purpose || !activity.trim()) return direct;
  if (activity.includes(label) || activity.includes(a.name)) return 9;
  if (purpose.matches.test(activity)) return Math.max(5, direct);
  return purpose.specific ? -1 : direct;
}

// Standalone building sections have no kit slot. Their shared style prefix
// is not a useful search key (or a reason to deduplicate two different parts).
function exterior(a:MapAsset) {
  return a.tags?.includes('exterior');
}

function insideBuilding(a:MapAsset) {
  return !exterior(a) && a.tags?.includes('interior') && a.tags.includes('use-architecture');
}

function title(asset: MapAsset) {
  if (exterior(asset) || insideBuilding(asset) || asset.tags?.includes('building')) return asset.name.split('·').at(-1)!.trim();
  return asset.name
    .split(/[\/｜]/)
    .at(-1)!
    .split('·')[0]
    .trim()
    .replace(/\s*[A-D\d]$/, '');
}

// The planning request sees the index and a few measured examples. Only
// the layout request receives handles. Keep the shortlist independent of library enumeration
// order to make discovery, approval and final execution agree.
export function libraryIndex(assets: readonly MapAsset[], indoor=false, intent='') {
  const names = new Map<string, Set<string>>();
  const displays = new Map<string, string>();
  const roomUses = new Map<string, string>();
  const scores = new Map<string,number>();
  for (const a of assets) {
    if (!sceneEntry(a) || assetKit(a) || (!indoor && insideBuilding(a)) ||
        (exterior(a) ? indoor : assetSpatialRole(a)==='structure')) continue;
    const key = family(a);
    const values = names.get(key) ?? new Set<string>();
    const label = title(a);
    if (intent) {
      const score = relevance(a,label,intent);
      if (score < 0) continue;
      scores.set(label,Math.max(score,scores.get(label) ?? 0));
    }
    values.add(label);
    // Four windows must not hide every stage, counter and partition from the brief.
    if (indoor && key==='architecture' && assetSpatialRole(a)!=='prop' &&
        (insideBuilding(a) || a.tags?.includes('place-structural'))) {
      // Reserve the four examples for usable construction roles. Decorative
      // scenery remains available by intent without displacing a real window.
      const use = [assetSpatialRole(a),a.tags?.find(t=>t.startsWith('place-')),a.tags?.includes('carry-top')].join('/');
      const prior=roomUses.get(use);
      if (!prior || label.length<prior.length || (label.length===prior.length && label<prior)) roomUses.set(use,label);
    }
    // One useful example in the existing four, even for a very large family.
    if (a.tags?.includes('stocked') && (!displays.has(key) || label < displays.get(key)!))
      displays.set(key, label);
    names.set(key, values);
  }
  return [...names]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => {
      const all = [...v].sort();
      const count = Math.min(4, all.length);
      const examples = Array.from({ length: count }, (_, j) => all[Math.floor((j * all.length) / count)]);
      if (k==='architecture' && roomUses.size) {
        examples.splice(0,count,...[...new Set([...roomUses.values()].sort().concat(examples,all))].slice(0,count));
      }
      const sample = displays.get(k);
      if (sample && !examples.includes(sample)) examples[0] = sample;
      // Spend one of the existing slots on the strongest match. The whole
      // catalogue is still available to the second pass, even for a new theme.
      if (intent && all.length>count) {
        let best=0, label='';
        for (const candidate of all) {
          const score=scores.get(candidate) ?? 0;
          if (score>best) {best=score;label=candidate}
        }
        if (label && !examples.includes(label)) examples[count-1]=label;
      }
      return [k, all.length, ...examples];
    });
}

/** Keep the planning examples small, but include real footprints from
 * the selected library. Do not let four colourways spend four slots. */
export function planningInventory(assets: readonly MapAsset[], indoor:boolean, intent:string) {
  // The complete prop tray is available to layout. In the concept pass,
  // show measured examples from the most relevant use families instead.
  const common=assets.filter(a=>!sceneEntry(a) &&
    (!a.id.endsWith('-stock-v1') || affinity(a.name,intent)>0));
  const uses=new Map<string,number>();
  for (const a of assets) {
    if (!sceneEntry(a) || assetKit(a) || (indoor && exterior(a)) || (!indoor && insideBuilding(a))) continue;
    const score=relevance(a,title(a),intent);
    if (score > 0) uses.set(family(a),Math.max(uses.get(family(a))??0,score));
  }
  const stock=[...uses].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,4).map(([k])=>k);
  if (!indoor && !stock.includes('architecture')) stock.push('architecture');
  const examples:MapAsset[]=[];
  const measured = selectSceneAssets(assets,indoor,intent,JSON.stringify({stock}))
    .flatMap(a=>{
      if (!sceneEntry(a) || isBuildingModule(a) || a.tags?.includes('wall-mounted') ||
          a.tags?.includes('door') || a.tags?.includes('place-wall')) return [];
      const [w,h,d]=assetPlacementSize(a).dimensions;
      const kind=footprintClass(w,d);
      if (h<.6 || (kind==='small' && (h<1.55 || w*d<1))) return [];
      const hit=relevance(a,title(a),intent);
      const relevant=stock.includes(family(a));
      if (!hit && !relevant && (stock.length || a.tags?.some(t=>t==='place-soil'||t==='place-water'))) return [];
      return [{a,kind,match:hit*2+Number(relevant)+Number(assetSpatialRole(a)==='host')}];
    }).sort((a,b)=>b.match-a.match);
  for (const kind of ['large','medium','small']) {
    const n=kind==='medium'?5:kind==='large'?3:2;
    examples.push(...measured.filter(v=>v.kind===kind).slice(0,n).map(v=>v.a));
  }
  return [...common,...examples];
}

export function matchesStockIntent(asset:MapAsset,intent:string) {
  return relevance(asset,title(asset),intent)>=2;
}

export function requestedStockUses(text?: string): string[] {
  const input = readManduckBrief(text);
  return Array.isArray(input?.stock) ? input.stock.filter((v: unknown) => typeof v === 'string').slice(0, 5) : [];
}

function affinity(label: string, brief: string, subject=false) {
  if (label.length < 2) return 0;
  if (brief.includes(label)) return 9;
  // Exact phrases only. A single character like 车 or 木 is too ambiguous.
  let best = 0;
  for (let n = 2; n <= Math.min(label.length, 5); n++) {
    let found = false;
    for (let j = 0; j + n <= label.length; j++) {
      const token=label.slice(j, j+n);
      if ((!subject || !descriptors.has(token)) && brief.includes(token)) {
        found = true;
        break;
      }
    }
    if (!found) {
      if (!subject) break;
      continue;
    }
    best = n;
  }
  return best;
}

export function selectSceneAssets(assets: readonly MapAsset[], indoor: boolean, intent: string, design?: string) {
  const incoming = assets.filter((a) => !sceneEntry(a) || assetKit(a));
  const choices = requestedStockUses(design);
  const brief = intent + ' ' + (design ?? '');
  const plan = readManduckBrief(design);
  const zones = Array.isArray(plan?.zones) ? plan.zones.map((zone:unknown) => Array.isArray(zone) ? zone[1] : '') : [];
  const activity = plan ? [intent, plan.idea, typeof plan.layout==='string' ? plan.layout : '', ...zones].join(' ') : brief;
  const ranked = assets
    .flatMap((a) => {
      if (!sceneEntry(a) || assetKit(a)) return [];
      const role = assetSpatialRole(a),
        tags = a.tags ?? [],
        group = family(a);
      // Exterior door leaves are placeable inserts. Treating every structure
      // as a kit hid the game's closed doors even in rooms with openings.
      const entrance = indoor && tags.includes('door') && tags.includes('interior');
      const windowInsert = indoor && tags.includes('interior') && tags.includes('inset') && tags.includes('window');
      if (
        (exterior(a) ? indoor : role === 'structure' && !entrance && !windowInsert) ||
        role === 'terrain' ||
        (tags.includes('place-ceiling') && !indoor) ||
        (!indoor && (tags.includes('place-wall') || insideBuilding(a)))
      )
        return [];
      const label = entrance || windowInsert ? a.name : title(a);
      const k = choices.indexOf(group);
      let match = relevance(a, label, brief, activity);
      // A fixture in the requested family can still be chosen by finish or
      // mounting type. Keep it below actual subject and activity matches.
      if (match===0 && k>=0 && tags.includes('lamp') && tags.includes('subject-specific')) {
        if (tags.includes('wall-mounted') && activity.includes('壁灯')) match=2;
        else if (k===0 && affinity(label,activity)>0) match=1;
      }
      if (match < 0) return [];
      // A venue tag alone is too broad for a named act or other unique subject.
      if (tags.includes('subject-specific') && !match) return [];
      const portable =
        entrance || windowInsert ||
        role === 'host' ||
        role === 'seat' ||
        role === 'screen' ||
        tags.some((t) => t.startsWith('carry-') || t === 'wall-mounted');
      // Fully furnished stock carries a specific activity. An ordinary screen
      // or table can cross themes more freely than the contents built into it.
      const stocked = tags.includes('stocked');
      if (k < 0 && !match && (!portable || stocked || exterior(a))) return [];
      if (indoor && tags.some((t) => t === 'place-soil' || t === 'place-water') && match === 0) return [];
      // Keep a neutral closed leaf available when the brief gives no style.
      const entryScore = entrance ? (tags.includes('entrance') ? 9 : 8) : windowInsert ? 9 : 0;
      const score = entryScore + match * 2 + (k < 0 ? 0 : 8 - k * 0.65) + (stocked ? 2 : portable ? 1 : 0) + (a.libraryMetadata?.priority ?? 0.5);
      return [{ a, role, label, group, score, match, entrance, windowInsert }];
    })
    .sort((a, b) => b.score - a.score ||
      // When no name matched, keep broadly reusable tools and furnishings
      // ahead of very specific one-off variants. Never depend on pack order.
      a.label.length - b.label.length || a.a.id.localeCompare(b.a.id));
  const counts = new Map<string, number>(),
    labels = new Set<string>();
  const selected: MapAsset[] = [];
  for (const { a, role, label, group, match, entrance, windowInsert } of ranked) {
    if (labels.has(label)) continue;
    const key = entrance ? 'entry' : windowInsert ? 'window' : group + '.' + role;
    const count = counts.get(key) ?? 0;
    const budget = entrance ? 3 : windowInsert ? 4 : match >= 3 ? 10 : role === 'detail' ? 8 : role === 'anchor' ? 4 : 6;
    if (count >= budget) continue;
    counts.set(key, count + 1);
    labels.add(label);
    selected.push(a);
    if (selected.length >= 72) break;
  }
  return [...incoming, ...selected];
}

// Reserve complete building bays separately from freestanding furniture.
// Short panels are easy to lose when a description only names the whole building.
export const needsBays=(text:string)=>/建筑|粮仓|仓库|引水渠|高架|田径|运动会|校运会|接力|长城|城垣|关隘|堡垒|烽火台|城楼|门楼|广场|剧场|看台|街区|商业街|渔村|村落|港口|车站|浴场|驿站|码头|集市|神庙|竞技场|斗兽场|宫城|殿堂|门楼|墙|柱|廊|拱|庭院|园林|楼阁|城堡|宫殿|街道|巷|寺庙|亭|楼宇|立面|城门|围合|古城|遗址|colonnade|arcade|courtyard|castle/i.test(text);
export function studyInventory(assets:readonly MapAsset[],indoor:boolean,intent:string) {
  const choices=selectSceneAssets(assets,indoor,intent);
  const assembly=!indoor && needsBays(intent);
  // Match the activity as well as the location. The same actions can
  // call for an ancillary building, its fixtures and a few loose props.
  const needs:RegExp[]=[];
  if(!indoor){
    if(/更衣|冲洗|淋浴|戏水|浴场|泳|水上乐园/.test(intent))needs.push(/更衣|澡票|冲洗|寄包|衣篓|躺椅|洗衣棚|布帘通道/);
    if(/港口|渔|鲜鱼|鱼市|捕捞|水产/.test(intent))needs.push(/收鱼|鱼筐|鱼市|渔|维修艇|木船台|木仓|农舍/);
    if(/街|市集|小镇|村|码头|园林|湖畔/.test(intent))needs.push(/骑楼|三间铺|店铺|凉棚|转角柱|木亭|街铺|茶棚|交接亭|报刊亭/);
    if(/学校|校园|宿舍|校运|大学/.test(intent))needs.push(/书包|条幅|公告栏|告示|借还|灰瓦|时钟|装车檐/);
    if(/比赛|运动会|竞赛|接力|田径|赛场|竞技|运动场|助威/.test(intent))needs.push(/举牌|计时员|接力|助威|裁判|空座木看台/);
    if(/码头|渡船|车站|进站|乘客|换乘|候车|乘船/.test(intent))needs.push(/验票|候车|售票|木船|维修艇|行李车|等候|穿堂|寄包/);
  }
  const extra=assets.filter(a=>{
    if(!sceneEntry(a) || a.libraryMetadata?.enabled===false || a.libraryMetadata?.analysisStatus==='pending')return false;
    const tags=a.tags??[];
    if(needs.some(match=>match.test(a.name)) && !insideBuilding(a) && !tags.includes('place-wall'))return true;
    if(!indoor && /运输|搬运|推车|运货|车队|战车|车轮|拉车/.test(intent) && tags.includes('cart') && !tags.includes('cleaning'))return true;
    if(assembly && exterior(a) && tags.includes('role-structure') && !tags.includes('door'))
      return tags.some(t=>['wall','garden','arch','bridge','column','passage','corridor','covered-walk','roof','entrance'].includes(t));
    // Multi-use buildings must still have props for their secondary activities.
    if(!indoor || !/百货|服装|换装|穿搭|试衣|试穿|衣服/.test(intent))return false;
    return /挂衣|试衣|折衣|模特|衣帽|鞋架|衣架|衣柜|换衣/.test(a.name) && !/晾衣|救生|洗衣/.test(a.name);
  });
  return [...new Map([...extra,...choices].map(a=>[a.id,a])).values()];
}
