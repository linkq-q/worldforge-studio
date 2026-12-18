import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { foundationWorldBoundary } from '../shared/mapFoundationAccess';
import { waterBoundaryContainsPoint, waterBoundaryPoints } from '../shared/mapWater';
import { polygonArea } from '../shared/roomOutline';

export function requestedObjectCount(prompt: string) {
  const match = /(?:^|[^\d.])(\d{1,5})(?:\s*(?:-|–|—|~|～|至|到)\s*(\d{1,5}))?\s*(?:件(?!套)|个(?:物件|物体|道具|模型|物品)|(?:objects|instances|props)\b)/iu.exec(prompt);
  if (!match) return;
  const min = Number(match[1]), max = Number(match[2] ?? match[1]);
  return min > 0 && max >= min ? {min, max} : undefined;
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
