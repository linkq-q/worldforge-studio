import { calculateModelVisualBounds } from '../shared/modelBounds';

interface Part {
  id: string;
  parent?: string;
  mesh?: { type?: string; color?: number; params?: Record<string, number> };
  _obb?: unknown;
}

function sizes(model: unknown): number[] {
  const { min, max } = calculateModelVisualBounds(model);
  return max.map((v,i)=>v-min[i]);
}

// A missing box argument can shift a packed RGB color into a length. Only
// quarantine isolated leaves when the remaining model matches all three axes.
export function guardManduckModel(modelJson: unknown, expected: readonly number[]) {
  const original = { modelJson, omitted: [] as string[] };
  const model = modelJson as { nodes?: Part[]; _meta?: Record<string,unknown> } | null;
  if (!Array.isArray(model?.nodes) || expected.length !== 3 || !expected.every(v=>Number.isFinite(v) && v>0)) return original;
  const actual = sizes(model);
  if (actual.every((v,i)=>Number.isFinite(v) && v<=Math.max(1000, expected[i]*100))) return original;

  const parents = new Set(model.nodes.map(n=>n.parent));
  const meshes = model.nodes.filter(n=>n.mesh);
  const bad = meshes.filter(({id,mesh})=>{
    if (!id || parents.has(id) || mesh?.type !== 'box' || mesh.color !== 0xcccccc || !mesh.params) return false;
    const lengths = [mesh.params.width, mesh.params.height, mesh.params.depth];
    return lengths.filter(v=>Number.isInteger(v) && v>=1_000_000 && v<=0xffffff).length === 1
      && lengths.filter(v=>v>0 && v<=Math.max(...expected)).length === 2;
  });
  if (bad.length && bad.length<=meshes.length/10) {
    const nodes = model.nodes.filter(n=>!bad.includes(n)).map(({_obb,...node})=>node);
    const {semanticSnapshot, ...meta} = model._meta ?? {};
    const omitted = bad.map(n=>n.id);
    const cleaned = { ...model, nodes, _meta: { ...meta, omittedInvalidBoxes: omitted } };
    if (sizes(cleaned).every((v,i)=>Math.abs(v/expected[i]-1)<=0.05)) return { modelJson: cleaned, omitted };
  }
  throw new Error('map_asset_generation_failed:模型尺寸异常，无法确认主体完整，已隔离该资产');
}
