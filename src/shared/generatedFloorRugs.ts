import type { ProceduralRug } from './interiorArtDirection';
import { getMandalaMaterial } from './mandalaMaterials';

/** Model sizes are room fractions. The editor stores signed centres and a 1.4x size control.
 * Only infer positive UV coordinates for a group that would spill with signed centres. */
export function normalizedFloorRugs(rugs: readonly ProceduralRug[], room: readonly number[]): ProceduralRug[] {
  const uv = rugs.length > 1 && rugs.every(r=>r.center.every(n=>n>=0)) &&
    rugs.some(r=>r.center.some((v,i)=>v+r.size[i]*1.4>1));
  const width=room[0], depth=room[2];
  return rugs.map((rug,index)=>{
    if(rug.units==='m')return {...rug,layer:index};
    const size: [number,number] = [rug.size[0]/1.4, rug.size[1]/1.4];
    const center: [number,number] = [0,0];
    for(const i of [0,1]){
      const axis=rug.rotation===90 ? 1-i : i;
      const extent=i===0?width:depth, other=axis===0?width:depth;
      size[axis]=Math.max(.12,Math.min(size[axis],(extent-.4)/(1.4*other)));
      const limit=Math.max(0,1-(size[axis]*1.4*other+.4)/extent);
      center[i]=Math.max(-limit,Math.min(limit,uv ? rug.center[i]*2-1 : rug.center[i]));
    }
    const next: ProceduralRug={...rug,size,center,layer:index};
    const recipe=getMandalaMaterial(rug.materialId);
    if (recipe && recipe.category!=='织物' && recipe.category!=='绒面') delete next.materialId;
    return next;
  });
}
