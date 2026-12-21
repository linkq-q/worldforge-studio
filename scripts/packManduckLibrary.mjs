// Pack trusted, reviewed WorldForge v1 exports. Keep runtime data, original IDs,
// dates and generation parameters out of the built-in scene library.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const sources = process.argv.slice(2);
const displays = sources[0] === '--displays';
if (displays) sources.shift();
if (sources.length < (displays ? 1 : 2))
  throw Error('Usage: node scripts/packManduckLibrary.mjs active.json architecture.json [supplement.json ...] | --displays reviewed.json [...]');
const libraryId = 'library-manduck-scene-v1';
const slots = new Map([
  ['595c8b60', 'deck'],
  ['43019f2e', 'rail'],
  ['a42634b0', 'stairs']
]);
const packed = [],
  seen = new Set(),
  aliases = new Set();
for (const [index, source] of sources.entries()) {
  const file = JSON.parse(readFileSync(source, 'utf8'));
  if (file.kind !== 'worldforge-asset-library' || file.version !== 1 || !file.assets?.length)
    throw Error('Expected a WorldForge v1 export');
  for (const a of file.assets) {
    if (!a.modelJson?.nodes?.length || !a.name || !a.colliderPlan) throw Error('Unusable asset ' + a.name);
    const modelJson = a.modelJson;
    const hash = createHash('sha256')
      .update(JSON.stringify([a.name, modelJson]))
      .digest('hex');
    if (seen.has(hash)) continue;
    seen.add(hash);
    const alias = hash.slice(0, 8);
    if (aliases.has(alias)) throw Error('Nonunique short handle');
    aliases.add(alias);
    const id = 'asset-' + alias + '-' + hash.slice(8, 16) + '-md1';
    const slot = !displays && index === 0 && slots.get(a.id.slice(6, 14));
    const tags = [
      ...new Set([
        ...(slot ? ['kit-museum', 'slot:' + slot] : []),
        ...(a.tags?.includes('place-wall') ? ['wall-mounted'] : []),
        ...(a.tags ?? []),
        ...(a.libraryMetadata?.tags ?? [])
      ])
    ].slice(0, 16);
    if (displays && (!tags.includes('stocked') || !tags.includes('finish-voxel') ||
      !tags.some(t => t === 'carry-top' || t === 'carry-inside')))
      throw Error('Expected a reviewed display with fixed contents and a support surface');
    const { name, mode, colliderPlan, footprintRadius, sizeClass, light } = a;
    const libraryMetadata = { ...a.libraryMetadata, tags };
    delete libraryMetadata.analysisError;
    packed.push({
      id,
      libraryId,
      name,
      mode,
      modelJson,
      colliderPlan,
      footprintRadius,
      sizeClass,
      light,
      tags,
      libraryMetadata,
      prompt: '',
      createdAt: 0,
      updatedAt: 0
    });
  }
}
const data = JSON.stringify({
  kind: 'worldforge-asset-library',
  version: 1,
  library: {
    id: libraryId,
    name: '曼德鸭 · 场景与建筑',
    createdAt: 0,
    updatedAt: 0,
    assetIds: packed.map((a) => a.id)
  },
  assets: packed
});
if (/https?:\/\/|file:\/|[a-zA-Z]:[\\\/]|apiKey|credentials|authorization|(?:^|[^a-z])sk-[A-Za-z0-9_-]{10}/i.test(data))
  throw Error('External reference or non-asset data in input');
mkdirSync('assets/manduck', { recursive: true });
const archive = gzipSync(data, { level: 9 });
writeFileSync(displays ? 'assets/manduck/displays-v1.json.gz' : 'assets/manduck/scene-v1.json.gz', archive);
console.log(packed.length + ' assets, ' + archive.length + ' bytes');
