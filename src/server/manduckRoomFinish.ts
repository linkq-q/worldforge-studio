import { ROOM_SURFACES } from '../shared/map';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { INTERIOR_SURFACE_RECIPES, type InteriorArtDirectionInput } from '../shared/interiorArtDirection';

/** A prop swatch is an opaque colour, not a room-sized texture. Keep the
 * procedural finish underneath it. The two room paints are intentional solids. */
export function manduckRoomFinish(input: InteriorArtDirectionInput) {
  const changed: string[] = [];
  const surfaces = { ...input.surfaces };
  const locks = Array.isArray(input.finishSettings?.locked) ? input.finishSettings.locked : [];
  for (const side of ROOM_SURFACES) {
    if (locks.includes('master') || (side !== 'ceiling' && locks.includes(side === 'floor' ? 'floor' : 'walls'))) continue;
    const source = surfaces[side];
    const sample = getMandalaMaterial(source?.materialId);
    if (!source || sample?.method !== '原模型基色' || sample.category === '涂料') continue;
    const finish = { ...source };
    delete finish.materialId;
    if (!finish.recipe || !INTERIOR_SURFACE_RECIPES.includes(finish.recipe)) {
      if (side === 'floor') {
        finish.recipe = sample.category === '砖石' ? 'tile.stone' : sample.category === '木纹' ? 'wood.plank' : 'tile.ceramic';
      } else {
        finish.recipe = side === 'ceiling' ? 'paint.solid' : 'plaster.soft';
      }
    }
    finish.palette ??= input.palette ?? ['#ede6d5', '#c1b9a8', '#dbd4c3'];
    if (finish.recipe === 'tile.stone' || finish.recipe === 'tile.ceramic') {
      finish.scale ??= .9;
      finish.jointWidth ??= .01;
    }
    surfaces[side] = finish;
    changed.push(side);
  }
  return { input: changed.length ? { ...input, surfaces } : input, changed };
}
