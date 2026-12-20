import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MapAsset } from '../shared/map';
import { MANDUCK_SCENE_LIBRARY } from '../shared/manduckLibrary';

let cached: Map<string, MapAsset> | undefined;
function catalog() {
  if (cached) return cached;
  const compressed = readFileSync(new URL('../../assets/manduck/scene-v1.json.gz', import.meta.url));
  const { assets }: { assets: MapAsset[] } = JSON.parse(gunzipSync(compressed).toString('utf8'));
  if (!assets.length || assets.some((a) => a.libraryId !== MANDUCK_SCENE_LIBRARY || !a.modelJson))
    throw new Error('manduck_library_invalid');
  cached = new Map(assets.map((a) => [a.id, a]));
  return cached;
}

export function bundledSceneAsset(id: string): MapAsset | undefined {
  if (!/^asset-[a-f0-9]{8}-[a-f0-9]{8}-md1$/.test(id)) return;
  const entry = catalog().get(id);
  return entry && structuredClone(entry);
}

export function manduckSceneLibrary(): MapAsset[] {
  return structuredClone([...catalog().values()]);
}
