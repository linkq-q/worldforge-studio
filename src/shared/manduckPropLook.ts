import type { MapAsset, MapObject } from './map';

// IDs are stable in saved maps. Finishes use the same stock shaders and
// swatches as the library, independently of the instance's pigment.
export const propTones = {
  jade: ['松石',0x368977], marine: ['海蓝',0x416c96], ink: ['黛青',0x374e60],
  coral: ['砖红',0xc55942], honey: ['蜜黄',0xd69f3f], moss: ['苔绿',0x789153],
  plum: ['浆果',0x965579], cream: ['奶油',0xe7cc9a]
} as const;
export type PropTone = keyof typeof propTones;
export const toneIds = Object.keys(propTones) as PropTone[];
type Finish = { id:string; name:string; stockFinish:string; materialId?:string };
export const WORKSHOP_TIMBER = 'workshop-timber';
export const propFinishes: Finish[] = [
  {id:'paint',name:'哑光漆',stockFinish:'paint'},
  {id:'linen',name:'织物',stockFinish:'linen',materialId:'mandala-alchemy-fabric'},
  {id:'tile',name:'瓦面',stockFinish:'tile',materialId:'mandala-farm-stone'},
  {id:'ceramic',name:'素砖',stockFinish:'tile'},
  {id:WORKSHOP_TIMBER,name:'工坊刨木（仅木件）',stockFinish:'timber',materialId:'mandala-alchemy-gallery-timber'},
  ...['red','blue','green','purple'].map((key,i)=>({id:'cloth-'+key,name:['朱红布','靛蓝布','碧绿布','绛紫布'][i],
    stockFinish:'linen',materialId:'mandala-alchemy-fabric-'+key})),
  ...['metal','gold','silver'].map((key,i)=>({id:key,name:['搪瓷','黄铜','银饰'][i],
    stockFinish:'enamel',materialId:'mandala-alchemy-'+key})),
  ...['farm-wood-pine','farm-wood-walnut','alchemy-wood-dark','alchemy-wood-oak','alchemy-wood-birch','alchemy-gallery-timber']
    .map((key,i)=>({id:key,name:['松木','胡桃木','深木','橡木','桦木','廊架刨木'][i],stockFinish:'timber',materialId:'mandala-'+key}))
];
export interface PropLook { tone?:PropTone; finish?:string }
export function stockRecipeById(id:string) {
  const recipe=propFinishes.find(f=>f.id===id);
  if(!recipe)throw new Error('unknown_stock_finish');
  return {stockFinish:recipe.stockFinish,...(recipe.materialId?{materialId:recipe.materialId}:{})};
}
export type ZoneTones = { main:PropTone } & Record<string,PropTone>;
const validTone=(s:unknown):s is PropTone=>typeof s==='string' && Object.hasOwn(propTones,s);
export function zoneTones(value:unknown, zones:{id:string}[]):ZoneTones|undefined {
  const input=value as Record<string,unknown>;
  if(!validTone(input?.main)) return;
  const result:ZoneTones={main:input.main};
  const accents=new Set<PropTone>();
  for(const {id} of zones) {
    const accent=input[id];
    if(id==='main'||!validTone(accent)||accent===result.main)continue;
    if(accents.size<2 || accents.has(accent)){
      result[id]=accent;
      accents.add(accent);
    }
  }
  return result;
}
export function readPropLook(input?:{tone?:unknown;finish?:unknown}):PropLook|undefined {
  if(!input)return;
  const tone=validTone(input?.tone) ? input.tone : undefined;
  const finish=propFinishes.find(f=>f.id===input?.finish)?.id;
  return tone||finish ? { ...(tone?{tone}:{}), ...(finish?{finish}:{}) } : undefined;
}
export function differentTone(current?:PropTone, draw=Math.random()) {
  const options=toneIds.filter(id=>id!==current);
  return options[Math.floor(draw*options.length)];
}
export function applyPropLook(objects:MapObject[], target:MapObject, look:PropLook|undefined, linked:boolean) {
  let count=0;
  for(const o of objects) {
    if(!o.assetId || o.assetId!==target.assetId || o.locked || o.foundation || o.roomOpeningId || (!linked && o!==target)) continue;
    o.propLook=look ? readPropLook({...o.propLook,...look}) : undefined;
    count++;
  }
  return count;
}

type Part = {id:string; parent?:string; name?:string; label?:string; tags?:{tag:string;value?:unknown}[]; mesh?:{
  type:string; params?:Record<string,number>; color?:number; material?:Record<string,unknown>
}};
const rgb=(n:number)=>[n>>16&255,n>>8&255,n&255];
const light=([r,g,b]:number[])=>.299*r+.587*g+.114*b;
const tint=(color:number)=>{const c=rgb(color),v=light(c);return c.map(n=>n-v)};
const protectedPart=/玻璃|窗格|灯光|灯芯|标识|招牌|文字|标签|图标|眼睛|眼白|瞳孔|皮肤|叶片|花瓣|水面|透明|glass|pane\b|emissive|glow|lamp|sign|label|logo|text|glyph|digit|pupil|eyes?|skin|leaf|foliage|flame|light|brass|gold|silver/i;
function body(model:unknown) {
  const {nodes}=(model??{}) as {nodes?:Part[]};
  if(!Array.isArray(nodes))return;
  const parents=new Map(nodes.map(n=>[n.id,n]));
  const weights=new Map<number,number>(),parts=new Map<Part,number>();
  for(const n of nodes) {
    const mesh=n.mesh, m=mesh?.material, color=m?.color??mesh?.color;
    if(!mesh || mesh.type!=='box'||typeof color!=='number'||!Number.isFinite(color)||
      m?.transparent || m?.emissive || Number(m?.opacity)<1 || protectedPart.test(String(m?.materialId??''))) continue;
    let p:Part|undefined=n, protectedNode=false;
    for(let i=0;p&&i<10;i++,p=p.parent?parents.get(p.parent):undefined){
      if(protectedPart.test([p.id,p.name,p.label].join(' '))){protectedNode=true;break}
    }
    const l=light(rgb(color));
    if(protectedNode || l<36 || l>243)continue;
    const [w,h,d]=['width','height','depth'].map(k=>Math.abs(mesh.params?.[k]??1));
    if(!Number.isFinite(w+h+d)||!w||!h||!d)continue;
    weights.set(color,(weights.get(color)??0)+w*h+w*d+h*d);
    parts.set(n,color);
  }
  if(!parts.size)return;
  const main=[...weights].sort((a,b)=>b[1]-a[1])[0][0],base=tint(main);
  const chroma=Math.hypot(...base), strength=weights.get(main)!;
  for(const [n,color] of parts){
    if(color===main)continue;
    const dye=tint(color), saturation=Math.hypot(...dye);
    // Small inlays, warm whites, and similarly hued food or signage are not
    // paint variations. Compare hue AND chroma, independent of brightness.
    const related=chroma<13 ? saturation<13 && Math.abs(light(rgb(color))-light(rgb(main)))<38 :
      saturation>=chroma*.55 && saturation<=chroma*1.48 &&
      dye.reduce((sum,v,i)=>sum+v*base[i],0)>.91*saturation*chroma;
    if(!related || weights.get(color)!<strength*.055)parts.delete(n);
  }
  return {nodes,main,parts};
}
function pigment(source:number,base:number,tone:PropTone) {
  const target=rgb(propTones[tone][1]);
  const offset=(light(rgb(source))-light(rgb(base)))*.84;
  return target.map((c,i)=>Math.max(10,Math.min(248,Math.round(c+offset+(rgb(source)[i]-c)*.12))))
    .reduce((n,c)=>n*256+c,0);
}
// A legacy base:wood can live on an ancestor and trigger another triplanar
// grain after the stock shader. Strip only that layer on the render copy.
function workshopTimber(asset:MapAsset):MapAsset {
  const {nodes}=(asset.modelJson??{}) as {nodes?:Part[]};
  if(!Array.isArray(nodes)||asset.tags?.some(t=>t==='plant'||t==='tree'||t==='animal'||t==='character'))return asset;
  const index=new Map(nodes.map(n=>[n.id,n]));
  const recipe=stockRecipeById(WORKSHOP_TIMBER);
  const boards=(id:unknown)=>typeof id==='string'&&/-(wood|timber)(-|$)/.test(id)&&!/(?:bark|cork)$/.test(id);
  const wood=(t:{tag:string;value?:unknown})=>t.tag==='base'&&t.value==='wood'||t.tag==='catalog-material'&&boards(t.value);
  const wooden=(n:Part)=>{
    const m=n.mesh?.material;
    if(!n.mesh || n.mesh.type!=='box' || m?.transparent || m?.emissive || Number(m?.opacity)<1)return false;
    if(m?.stockFinish)return m.stockFinish==='timber';
    if(m?.materialId)return boards(m.materialId);
    let p:Part|undefined=n;
    for(let i=0;p&&i<32;i++,p=p.parent?index.get(p.parent):undefined){
      const tag=Array.isArray(p.tags) && (p.tags.find(t=>t.tag==='catalog-material')??p.tags.find(t=>t.tag==='base'||t.tag==='water'));
      if(tag)return wood(tag);
    }
    return false;
  };
  if(!nodes.some(wooden))return asset;
  const selected=nodes.map(n=>{
    let result=n;
    if(Array.isArray(n.tags)&&n.tags.some(wood))result={...n,tags:n.tags.filter(t=>!wood(t))};
    if(n.mesh && wooden(n)){
      result={...result,mesh:{...n.mesh,material:{...n.mesh.material,...recipe}}};
    }
    return result;
  });
  return {...asset,id:asset.id+'#'+WORKSHOP_TIMBER,modelJson:{...asset.modelJson as object,nodes:selected}};
}

// Render-only copy. No mutations of the library, collision model or object assetId.
export function paintedAsset(asset:MapAsset, input?:PropLook):MapAsset {
  const look=readPropLook(input);
  if(!look)return asset;
  if(look.finish===WORKSHOP_TIMBER)return workshopTimber(look.tone?paintedAsset(asset,{tone:look.tone}):asset);
  const group=body(asset.modelJson);
  if(!group)return asset;
  const {tone,finish}=look,recipe=propFinishes.find(f=>f.id===finish);
  const nodes=group.nodes.map(n=>{
    const source=group.parts.get(n);
    if(source===undefined||!n.mesh)return n;
    const color=tone?pigment(source,group.main,tone):source;
    const material={...n.mesh.material};
    if(material.color!==undefined)material.color=color;
    if(recipe){
      material.stockFinish=recipe.stockFinish;
      if(recipe.materialId)material.materialId=recipe.materialId;
      else delete material.materialId;
    }
    return {...n,mesh:{...n.mesh,color,material}};
  });
  return {...asset,id:asset.id+'#look/'+(tone??'')+'/'+(finish??''),modelJson:{...asset.modelJson as object,nodes}};
}
export function propRenderer(){
  const cache=new Map<string, MapAsset>();
  return (asset:MapAsset,look?:PropLook)=>{
    if(!look)return asset;
    const key=JSON.stringify([asset.id,look.tone,look.finish]);
    if(!cache.has(key))cache.set(key,paintedAsset(asset,look));
    return cache.get(key)!;
  };
}

// The planner owns the palette. Stable runs share a main pigment, with
// occasional accents or original colours. No random draw when reloading.
export function choosePropLooks(objects:Partial<Omit<MapObject,'transform'>>[],assets:Map<string,MapAsset>,tones:ZoneTones,seed:number) {
  const counts=new Map<string,number>();
  for(const o of objects){
    if(!o.assetId||!o.designGroupId||o.locked||o.foundation||o.roomOpeningId||o.dressing||o.parentId)continue;
    const asset=assets.get(o.assetId);
    if(!asset || !asset.tags?.some(t=>['role-host','role-seat','role-screen'].includes(t)) ||
      asset.tags.some(t=>['plant','tree','animal','food','character','fixed','rare'].includes(t)))continue;
    const key=o.designGroupId+'/'+asset.id;
    let hash=seed|0;
    for(const c of key)hash=(Math.imul(hash,31)+c.charCodeAt(0))|0;
    const i=counts.get(key)??0;
    counts.set(key,i+1);
    const slot=(Math.abs(hash)+i*3)%7;
    const tone=slot<3?tones.main:slot===3?tones[o.designGroupId]:undefined;
    if((!o.propLook || (o.propLook.finish===WORKSHOP_TIMBER && !o.propLook.tone)) && validTone(tone))
      o.propLook={...o.propLook,tone};
  }
}
