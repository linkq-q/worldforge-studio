import { createHash } from 'node:crypto';
import { normalizeAssetLibrary, normalizeAssetLibraryMetadata, type AssetLibraryPack } from '../shared/assetLibrary';
import { assetFootprintRadius, assetSizeClass } from '../shared/mapAssetMetadata';
import { buildModelColliderPlan, inspectModelSpace } from '../shared/modelBounds';
import type { Vec3 } from '../shared/protocol';
import { arrangeShelfStock } from './manduckShelves';
import { finishStockNodes } from './manduckStockFinish';
import { generateModel, type ModelApiOptions } from './modelApi';

export interface LibrarySpec {
  name: string;
  prompt: string;
  size: Vec3;
  use: string;
  slot: 'inside' | 'top' | 'plain';
}

export function libraryAssetBrief(spec: LibrarySpec) {
  const { name, prompt, size, use, slot } = spec;
  if (!name.trim() || !prompt.trim() || !/^[a-z][a-z0-9-]{0,28}$/.test(use)
    || !['inside','top','plain'].includes(slot) || size.length !== 3
    || !size.every(n => Number.isFinite(n) && n > 0)) throw Error('invalid_library_spec');
  return [
    name + '。宽×高×深约 ' + size.join('×') + ' 米。' + prompt,
    '单件体素地图资产，按题目分色，正背面完整。按实际材料分组，木、布、金属写 base，并给部件取名，入库时按部件配材质。大面用拼接、框芯、收边交代做法，小件优先清楚轮廓。',
    slot === 'inside' ? '按物品的真实摆法分配层板净高。高格以立放的高件、成组器具或自然叠放为主，矮件集中在矮格。柜内保留可见的背板和局部空位，连续层板前沿可接近。' :
      slot === 'top' ? '台面有在用的物品，留一块可从前侧接近的连续平面。' : '',
    slot !== 'plain' && size[0] >= 2.5 && size[2] >= 1.22
      ? '在伸手够得着的高度，留一处宽深各 1.1 米、上方净高至少 1.1 米的空位，足以藏下普通伪装。不可用大空格代替陈列。' : ''
  ].filter(Boolean).join('\n');
}

// Store only renderable model data. Never ship draft code, endpoint data,
// upstream diagnostics or prompts in a reusable library pack.
export function packLibraryModel(spec: LibrarySpec, source: unknown): AssetLibraryPack {
  type Part = { id: string; parent?: string; mesh?: unknown; [key: string]: unknown };
  const model = source as { nodes?: Part[]; format?: number; type?: string };
  if (!Array.isArray(model?.nodes) || !model.nodes.length) throw Error('missing_library_geometry');
  const nodes = model.nodes.map(({ id, name, parent, description, transform, tags, mesh, label, with: link }) =>
    ({ id, name, parent, description, transform, tags, mesh, label, with: link }));
  const modelJson = { name: spec.name, type: model.type, format: model.format,
    nodes: finishStockNodes(nodes, Math.max(...spec.size),
      spec.use==='architecture' && !/充气|纸|帐篷|气膜/.test(spec.name)) };
  if (/https?:\/\/|file:\/|[a-zA-Z]:[\\\/]|apiKey|credentials|authorization|(?:^|[^a-z])sk-[A-Za-z0-9_-]{10}/i.test(JSON.stringify(modelJson)))
    throw Error('unexpected_library_data');
  const { localBounds } = inspectModelSpace(modelJson);
  if (!localBounds) throw Error('missing_library_geometry');
  const sizes = localBounds.max.map((v,i)=>v-localBounds.min[i]);
  if (sizes.some((v,i) => !(v > 0) || !Number.isFinite(v) || v > 2*spec.size[i] || v < .5*spec.size[i]))
    throw Error('library_dimensions_out_of_range');
  const colliderPlan = buildModelColliderPlan(modelJson);
  const footprintRadius = assetFootprintRadius(colliderPlan);
  const sizeClass = assetSizeClass(footprintRadius);
  const role = spec.slot === 'inside' ? 'screen' : spec.slot === 'top' ? 'host' : 'prop';
  const tags = ['use-'+spec.use, 'role-'+role, 'finish-voxel', spec.slot === 'plain' ? 'no-carry' : 'carry-'+spec.slot];
  // A named but empty group is not evidence of built-in contents.
  const parents = new Map(nodes.map(n => [n.id, n.parent]));
  const occupied = new Set<string>();
  for (const node of nodes) {
    if (!node.mesh) continue;
    for (let id = node.parent; id && !occupied.has(id); id = parents.get(id)) occupied.add(id);
  }
  if (nodes.some(n => !n.mesh && /^stock_\d+/.test(n.id) && occupied.has(n.id))) tags.push('stocked');
  const hash = createHash('sha256').update(JSON.stringify([tags, modelJson])).digest('hex');
  const id = 'asset-'+hash.slice(0,8)+'-'+hash.slice(8,16);
  const library = normalizeAssetLibrary({ id:'library-'+hash.slice(0,12), name:spec.name, assetIds:[id], createdAt:0, updatedAt:0 });
  return {
    kind:'worldforge-asset-library', version:1, library,
    assets:[{ id, libraryId:library.id, name:spec.name, tags, modelJson, mode:'voxel-pro', prompt:'',
      colliderPlan, footprintRadius, sizeClass, createdAt:0, updatedAt:0,
      libraryMetadata:normalizeAssetLibraryMetadata({tags, recommendedScale:1, recommendedSizeClass:sizeClass}) }]
  };
}

// Artist tooling only. Reuse a reviewed shell and reviewed product models.
export function packLibraryShelf(recipe: Parameters<typeof arrangeShelfStock>[0] & {use:string;seed:number}) {
  if (!recipe?.frame?.name?.trim() || !Array.isArray(recipe.frame.nodes) ||
      !Array.isArray(recipe.boards) || !recipe.boards.length ||
      !Array.isArray(recipe.goods) || !recipe.goods.length || !Number.isSafeInteger(recipe.seed) ||
      typeof recipe.use!=='string' || !/^[a-z][a-z0-9-]{0,28}$/.test(recipe.use)) throw Error('invalid_shelf_recipe');
  const {model}=arrangeShelfStock(recipe,recipe.seed);
  const b=inspectModelSpace(model).localBounds!;
  const size:Vec3=[b.max[0]-b.min[0],b.max[1]-b.min[1],b.max[2]-b.min[2]];
  return packLibraryModel({name:model.name,prompt:'',size,slot:'inside',use:recipe.use},model);
}

export async function createLibraryAsset(spec: LibrarySpec, options: Pick<ModelApiOptions,'apiBase'|'fetchImpl'|'signal'> = {}) {
  const model = await generateModel(libraryAssetBrief(spec), {
    ...options, mode:'voxel-pro', providers:['gpt'], gameScope:'manduck-library', preservePaint:true,
    materialTags:{version:'material-tags-v1',tags:{base:{mode:'enum',status:'implemented',inherits:true,
      values:['wood','fabric','metal','stone'],description:'保留各部位的原有分色，仅指定实际材质。'}}}
  });
  return packLibraryModel(spec, model);
}
