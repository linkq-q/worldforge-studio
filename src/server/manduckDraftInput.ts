import vm from 'node:vm';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';

// V8 must reject the original source at this exact token. Only a
// standalone scalar role at the end of a call may lose a dangling ']'.
export function normalizeDraftRoleCalls(source:string) {
  const line=/^(\s*["']role-(?:anchor|host|screen|seat|prop|detail|terrain|structure)["']\s*)\](\s*\)\s*;?\s*)$/;
  if (!source.includes('role-') || !source.includes(']')) return;
  const lines=source.split('\n');
  if (!lines.some(s=>line.test(s))) return;
  const changed:number[]=[];
  // Syntax checks only. Nothing in the VM is run here.
  for (;;) {
    const code=lines.join('\n');
    try {
      new vm.Script(code,{filename:'draft-role.js'});
      return changed.length ? {code,changed} : undefined;
    } catch (error) {
      if (!(error instanceof Error && error.name==='SyntaxError') || changed.length>=32) return;
      const match=error.stack?.match(/^draft-role\.js:(\d+)\r?\n[^\n]*\n([ \t]*)(\^+)/);
      if (!match) return;
      const n=Number(match[1]), text=lines[n-1];
      const role=line.exec(text);
      if (!role || !/,\s*$/.test(lines[n-2]??'')) return;
      const start=match[2].length, end=start+match[3].length;
      if (role[1].length!==start && role[1].trimEnd().length!==end) return;
      lines[n-1]=role[1]+role[2];
      changed.push(n);
    }
  }
}

// Only correct a bare property in a numeric placement call when V8 points at
// that token and the same property is already used unquoted in this script.
export function normalizeDraftReference(source:string) {
  const call=/^(\s*[A-Za-z_]\w*\(\s*([A-Za-z_]\w*\.[A-Za-z_]\w*))["'](\s*,[\s0-9.,+-]+\)\s*;?\s*)$/;
  const lines=source.split('\n');
  if (!lines.some(l=>call.test(l))) return;
  try {
    new vm.Script(source,{filename:'draft-call.js'});
  } catch(error) {
    if (!(error instanceof Error && error.name==='SyntaxError')) return;
    const marker=error.stack?.match(/^draft-call\.js:(\d+)\r?\n[^\n]*\n([ \t]*)(\^+)/);
    if (!marker) return;
    const line=Number(marker[1]), parts=call.exec(lines[line-1]);
    if (!parts || marker[2].length+marker[3].length!==parts[1].length) return;
    const other=new RegExp('\\b'+parts[2].replace('.','\\.')+'\\s*[,\\])]');
    if (!lines.some((s,i)=>i!==line-1 && other.test(s))) return;
    lines[line-1]=parts[1]+parts[3];
    const code=lines.join('\n');
    try { new vm.Script(code); } catch { return; }
    return {code,line};
  }
}

interface Rim { width:number; depth:number; highest:number }
type Shelf = {y:number;region?:{kind?:string;points?:number[][]}};

// Only a one-tier overflow on an unassigned cliff at the very edge. The
// landing tier must be absent or physically separated on the opposite side.
function outerCliff(shelves:Shelf[],y:number,rim:Rim) {
  const points=(s:Shelf)=>s.region?.kind==='polygon' && Array.isArray(s.region.points) ? s.region.points : [];
  const extreme=shelves.filter(s=>s.y===y);
  const lower=shelves.filter(s=>s.y===y-1);
  return extreme.length===1 && points(extreme[0]).length>=3 && [rim.width,rim.depth].some((size,axis)=>
    [1,-1].some(sign=>{
      const edge=points(extreme[0]).map(p=>sign*p?.[axis]);
      return edge.some(v=>v===size/2) && edge.every(v=>v>=size*.45 && v<=size/2)
        && lower.every(s=>points(s).length>=3 && points(s).every(p=>sign*p?.[axis]<0));
    }));
}

// Only new, empty terrain. Do not quantize free-form heights or merge
// distinct adjacent terraces. User elevations and occupied sites stay strict.
export function alignDraftShelves(input:unknown,intent:string,height:number,rim?:Rim) {
  if (/(?:标高|高度|地形|台地|地台|平台|高差|海拔|升高|抬高|height|elevation).{0,12}\d|\d+(?:\.\d+)?\s*(?:米|m\b)(?:高|台地|层|平台)/i.test(intent)) return;
  const form=input as {baseY?:number;shelves?:Shelf[];forms?:unknown};
  if (!Array.isArray(form?.shelves) || form.forms!==undefined || form.shelves.length>32) return;
  const levels=[form.baseY??.5,...form.shelves.map(s=>s?.y)];
  if (!levels.every(y=>Number.isFinite(y) && Number.isInteger(y*2))) return;
  const reserved=new Set(levels);
  const replacements=new Map<number,number>();
  const top=Math.floor(height-MANDUCK_STANDING.height-.5)+.5;
  const peak=Math.max(...levels);
  if (rim && peak===top+1 && rim.highest<top && (form.baseY??.5)<top && !reserved.has(top-.5)
      && outerCliff(form.shelves,peak,rim)) {
    replacements.set(peak,top);
    reserved.add(top);
  }
  for (const y of [...reserved].sort((a,b)=>a-b)) {
    if (!Number.isInteger(y)) continue;
    // Keep water and specified underwater levels under the normal strict contract.
    if (y<1 || y+MANDUCK_STANDING.height>height) return;
    const value=[y-.5,y+.5].find(v=>!reserved.has(v) && v+MANDUCK_STANDING.height<=height);
    if (value===undefined) return;
    replacements.set(y,value);
    reserved.add(value);
  }
  if (!replacements.size) return;
  return {
    form:{...form,baseY:form.baseY===undefined?undefined:replacements.get(form.baseY)??form.baseY,
      shelves:form.shelves.map(s=>({...s,y:replacements.get(s.y)??s.y}))},
    summary:[...replacements].map(([a,b])=>a+'→'+b).join('、')
  };
}
