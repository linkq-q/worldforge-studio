import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { foundationWorldBoundary } from '../shared/mapFoundationAccess';
import { waterBoundaryContainsPoint, waterBoundaryPoints } from '../shared/mapWater';
import { polygonArea } from '../shared/roomOutline';

type ObjectBudget = { min: number; max?: number };

/** Only an unambiguous map-wide quantity should override the density setting. */
export function requestedObjectCount(prompt: string): ObjectBudget | undefined {
  const count = /(?<![\d.])(\d{1,5})(?:\s*(?:-|–|—|~|～|至|到)\s*(\d{1,5}))?\s*(?:件(?!套)|个(?:物件|物体|道具|模型|物品)|(?:objects|instances|props)\b)/giu;
  const totals: ObjectBudget[] = [], unqualified: ObjectBudget[] = [];
  for (const clause of prompt.split(/[，,。；;！？!?\n]/u)) {
    let offset = 0;
    for (const match of clause.matchAll(count)) {
      const before = clause.slice(offset, match.index).trimEnd();
      offset = match.index + match[0].length;
      const after = clause.slice(offset).trimStart();
      if (/每|各放|各摆|桌面|桌子?上|柜台上|台面上|[东西南北]区|\b(?:each|per)\b/iu.test(before)
        || /^(?:[/／]|每|变体|组成|一组|\b(?:per|each)\b)/iu.test(after)) continue;
      const total = /全图|全场|整张图|整张地图|整个场景|总共|总计|合计|一共|总数|总量|\btotal\b/iu.test(before)
        || /^(?:in )?total\b/iu.test(after);
      const n = Number(match[1]), max = Number(match[2] ?? n);
      if (n === 0 || max < n) continue;
      const budget = !match[2] && /(?:最多|不超过|至多|at most|up to)$/iu.test(before) ? { min: 0, max }
        : !match[2] && /(?:至少|不少于|at least)$/iu.test(before) ? { min: n }
        : { min: n, max };
      (total ? totals : unqualified).push(budget);
    }
  }
  const candidates = totals.length ? totals : unqualified;
  const [first] = candidates;
  if (first && candidates.every(c => c.min === first.min && c.max === first.max)) return first;
}

/** Estimate dry, walkable terrain after the layout exists. Elevated decks add separate usable floors. */
export function outdoorPlacementArea(map: EditableMap): number {
  const [width,,depth] = map.box.size;
  const levels = map.waterBodies.filter(w=>w.type === 'ocean').map(w=>w.level);
  const sea = Math.max(...levels);
  const boundaries = map.waterBodies.filter(w=>w.type !== 'ocean').map(waterBoundaryPoints);
  const n = 64;
  let dry = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = ((i + .5) / n - .5) * width;
      const z = ((j + .5) / n - .5) * depth;
      const y = sampleTerrainHeight(map,x,z);
      if (y <= sea + .02 || boundaries.some(b => waterBoundaryContainsPoint(b,x,z))) continue;
      const dx = sampleTerrainHeight(map,x+.5,z) - sampleTerrainHeight(map,x-.5,z);
      const dz = sampleTerrainHeight(map,x,z+.5) - sampleTerrainHeight(map,x,z-.5);
      if (Math.hypot(dx,dz) <= Math.tan(Math.PI/6)) dry++;
    }
  }
  const decks = map.objects.filter(o=>o.visible && o.foundation?.support === 'deck' &&
    o.foundation.top === 'level' && o.transform.position[1] > sea);
  return width * depth * (dry / (n*n)) + decks.reduce((total,o)=>total+polygonArea(foundationWorldBoundary(o)),0);
}
