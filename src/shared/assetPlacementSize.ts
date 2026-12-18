import { getMapAssetLocalBounds, type MapAsset } from './map';
import { assetFootprintRadius, assetSizeClass, type MapAssetSizeClass } from './mapAssetMetadata';
import type { Vec3 } from './protocol';

/** Physical plan area, independent of the asset's intended role in a composition. */
export function footprintClass(width: number, depth: number): MapAssetSizeClass {
  const area = Math.abs(width * depth);
  return area >= 25 ? 'large' : area >= 4 ? 'medium' : 'small';
}

/** Recommended visual dimensions in metres. Never change the asset or its collision data. */
export function assetPlacementSize(asset: MapAsset) {
  const { min, max } = getMapAssetLocalBounds(asset);
  const scale = asset.libraryMetadata?.recommendedScale ?? 1;
  const dimensions = max.map((v, i) => (v - min[i]) * scale) as Vec3;
  const sizeClass = asset.libraryMetadata?.recommendedSizeClass
    ?? (scale === 1 ? asset.sizeClass : undefined)
    ?? assetSizeClass((asset.footprintRadius ?? assetFootprintRadius(asset.colliderPlan)) * scale);
  return { sizeClass, scale, dimensions };
}
