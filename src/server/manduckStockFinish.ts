// Offline stock only. Resolve the nearest material family before the generator
// drops authoring names. Hand-painted parts keep their colour under the finish.
type Part = {
  id:string; name?:string; label?:string; parent?:string;
  tags?:{tag:string;value?:string;variant?:string}[];
  mesh?:{type:string;color?:number;params?:Record<string,number>;material?:Record<string,unknown>};
};

function stockRecipe(base:string, color:number) {
  const r=color>>16 & 255, g=color>>8 & 255, b=color & 255;
  if (base==='wood') {
    // Stained green or blue wood wants the workshop's neutral grain.
    const species=r-g<14 || g<b-4 ? 'alchemy-gallery-timber' :
      r<102 ? 'alchemy-wood-dark' : r<148 ? 'farm-wood-walnut' :
      r>201 && g>160 ? 'farm-wood-pine' : g>137 ? 'alchemy-wood-birch' : 'alchemy-wood-oak';
    return {stockFinish:'timber',materialId:'mandala-'+species};
  }
  if (base==='fabric') {
    const dye=b>r*1.16 && b>g ? 'blue' : g>r && g>b ? 'green' :
      b>g*1.25 && r>g ? 'purple' : r>g*1.24 ? 'red' : '';
    return {stockFinish:'linen',materialId:'mandala-alchemy-fabric'+(dye?'-'+dye:'')};
  }
  if (base==='metal') {
    const warm=r>135 && r>b*1.5 && g>b*1.2 && g>r*.54;
    const type=warm?'gold':Math.min(r,g,b)>150 && Math.max(r,g,b)-Math.min(r,g,b)<46?'silver':'metal';
    return {stockFinish:'enamel',materialId:'mandala-alchemy-'+type};
  }
}

export function finishStockNodes<T extends {id:string}>(nodes:T[], largest:number, building=false):T[] {
  const parts=nodes as Part[];
  const byId=new Map(parts.map(n=>[n.id,n]));
  return parts.map(n=>{
    const m=n.mesh;
    if (!m || m.type!=='box' || typeof m.color!=='number') return n;
    const mat=m.material ?? {};
    if (Object.keys(mat).some(k=>!['roughness','metalness'].includes(k))) return n;
    let base='', parent:Part|undefined=n, label='';
    const seen=new Set<Part>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const tags=Array.isArray(parent.tags)?parent.tags:[];
      if (tags.some(t=>t?.tag!=='base'||t.variant)) return n;
      label+=' '+(parent.label||parent.name||parent.id);
      const tag=tags.find(t=>t.tag==='base');
      if (tag) {base=tag.value??'';break;}
      parent=parent.parent?byId.get(parent.parent):undefined;
    }
    if (base && !['wood','metal','fabric'].includes(base)) return n;
    const dims=['width','height','depth'].map(k=>Number(m.params?.[k]??1)).sort((a,b)=>b-a);
    // Ignore fine inlays and glyphs. Even a tiny prop can have one broad body.
    if (dims[0]<.14 || dims[1]<.045 || (largest<1 && dims[0]*dims[1]<.035)) return n;
    if (!base) {
      if (/玻璃|透光|灯芯|顶灯|字样|图标|叶簇|glass|\bpane\b|leaf|glow/i.test(label)) return n;
      if (building && dims[0]*dims[1]>3 && dims[1]>1 && /屋面|屋顶|瓦片|roof|tile/i.test(label)
        && !/布|膜|底板|天窗|顶灯|钢板|封边|下口|awning|canvas|glass/i.test(label)) {
        return {...n,mesh:{...m,material:{...mat,stockFinish:'tile',materialId:'mandala-farm-stone'}}};
      }
      if (/帆布|帆面|篷布|织布|绒面|坐垫|软垫|布帘|fabric|canvas|cushion|curtain/i.test(label)) base='fabric';
      else if (/木板|木条|木柱|木构|木箱|竹板|木架|木梁|木框|木纹|承重板面|窗扇与窗台|timber|planks?|wood|\bboards?\b/i.test(label)) base='wood';
      else if (building && /砌块|素瓦与压脊/.test(label) && dims[1]>.22) {
        return {...n,mesh:{...m,material:{...mat,stockFinish:'tile',materialId:'mandala-farm-stone'}}};
      }
      else if (/钢架|铁架|钢板|铜箍|把手|金属|黄铜|钢梁|brass|steel|metal|hinge/i.test(label)) base='metal';
      else if (largest<1.4 || dims[0]<.5 || dims[1]<.14) return n;
    }
    const finish=stockRecipe(base,m.color)??{stockFinish:'paint'};
    return {...n,mesh:{...m,material:{...mat,...finish}}};
  }) as T[];
}
