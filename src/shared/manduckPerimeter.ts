import { getMapAssetLocalBounds, sampleTerrainHeight, type EditableMap, type MapAsset } from './map';
import type { Vec3 } from './protocol';
import { MAX_MAP_CODE_PLACEMENTS } from './mapLimits';

export interface PerimeterStyle {
  assetId: string;
  modelSize: Vec3;
  height: number;
}

const prefix = 'manduck-perimeter-';
export const isPerimeterId = (id?: string | null) => id?.startsWith(prefix) === true;

export function perimeterRequest(theme: string, mode: EditableMap['assetGenerationMode']) {
  return {
    name: '外围栏单体', mode, tags: ['manduck-perimeter'],
    prompt: `Design ONE seamless repeatable straight fence module for this scene: ${theme.slice(0, 1200)}.
Only model the fence. No terrain, floor, gate, corner, path or surrounding scene. Span exactly from end to end along local X, Y up, front +Z. About 6m wide, 2.4m tall, 0.45m deep. Make the base continuous to both ends with matching end profiles. Use a legible silhouette and a few chunky details in the theme's materials and colors. Keep geometry light for dozens of repeats.`
  };
}

export function perimeterStyle(asset: MapAsset, height = 2.4): PerimeterStyle {
  const { min, max } = getMapAssetLocalBounds(asset);
  return { assetId: asset.id, height, modelSize: [max[0]-min[0], max[1]-min[1], max[2]-min[2]] };
}

/** Persist ordinary instances for the game loader, but derive every transform from the one style. */
export function syncPerimeter(map: EditableMap): void {
  const style = map.perimeter;
  if (!style) return;
  map.objects = map.objects.filter(o => !isPerimeterId(o.id));
  if (map.sceneMode !== 'outdoor' || map.world) {
    delete map.perimeter;
    return;
  }
  const { assetId, modelSize } = style;
  if (!assetId || typeof assetId !== 'string' || !Array.isArray(modelSize) || modelSize.length !== 3
    || !modelSize.every(n => Number.isFinite(n) && n > 0) || !Number.isFinite(style.height) || style.height <= 0) {
    throw new Error('invalid_perimeter_style');
  }
  const [width, ceiling, depth] = map.box.size;
  if (2 * (Math.ceil(width / 6) + Math.ceil(depth / 6)) > MAX_MAP_CODE_PLACEMENTS) throw new Error('invalid_perimeter_size');
  const height = Math.min(style.height, ceiling);
  map.perimeter = { ...style, height };
  const thickness = 0.45;
  for (let side = 0; side < 4; side++) {
    const alongX = side % 2 === 0;
    const sign = side < 2 ? -1 : 1;
    const length = alongX ? width : depth;
    const count = Math.ceil(length / 6);
    const span = length / count;
    const edge = sign * (alongX ? depth : width) / 2;
    for (let i = 0; i < count; i++) {
      const middle = (i + 0.5) * span - length / 2;
      const [x,z] = alongX ? [middle,edge] : [edge,middle];
      let low = Infinity, high = -Infinity;
      for (let j = -6; j <= 6; j++) {
        const t = middle + span * j / 12;
        const y = sampleTerrainHeight(map, alongX ? t : edge, alongX ? edge : t);
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
      map.objects.push({
        id: prefix + side + '-' + i, name: '外围栏', parentId: null, assetId,
        visible: true, locked: true, heightMode: 'fixed',
        transform: {
          position: [x, low, z], rotation: [0, side * Math.PI / 2, 0],
          scale: [1/modelSize[0], 1/modelSize[1], 1/modelSize[2]],
          size: [span, height + (high-low), thickness]
        }
      });
    }
  }
}
