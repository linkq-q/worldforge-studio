import { calculateModelVisualBounds } from '../shared/modelBounds';

interface Part {
  id: string;
  parent?: string;
  transform?: { pos?: number[] };
  mesh?: { type?: string; color?: number; params?: Record<string, number> };
  _obb?: unknown;
}

function sizes(model: unknown): number[] {
  const { min, max } = calculateModelVisualBounds(model);
  return max.map((v, i) => v - min[i]);
}

// A dropped position argument can also put the colour into Z. The modeller
// then splits the bad offset across a group and its children. Only translate
// a pure pivot if all surviving siblings cancel its offset on that axis.
function foldPivots(nodes: Part[], axes: Map<string, number>) {
  for (const [id, axis] of axes) {
    const parent = nodes.find((n) => n.id === id);
    const siblings = nodes.filter((n) => n.parent === id);
    const delta = parent?.transform?.pos?.[axis];
    if (
      !parent ||
      !delta ||
      !siblings.length ||
      !siblings.every((n) => Math.abs((n.transform?.pos?.[axis] ?? 0) + delta) < 1000)
    )
      return false;
    for (const node of [parent, ...siblings]) {
      const pos = node.transform?.pos?.slice();
      if (!pos || pos.length !== 3 || !pos.every(Number.isFinite)) return false;
      pos[axis] += node === parent ? -delta : delta;
      node.transform = { ...node.transform, pos };
    }
  }
  return true;
}

export const RETAINED_PANEL_METRES = .0025;

// The corner-based box builder rounds widths and depths to 1 cm. A positive
// sub-5 mm panel can reach us as zero, which the mesh template reads as 1 m.
// Keep valid measurements verbatim. Use the midpoint of the lost interval
// only for an isolated zero axis on a new, planned box.
function retainThinPanels(model: { nodes?: Part[]; _meta?: Record<string, unknown> }, thinBoxes: string[]) {
  if (!model.nodes) return model;
  const sides = ['width', 'height', 'depth'];
  const nodes = model.nodes.map(node => {
    const mesh = node.mesh, params = mesh?.params;
    if (mesh?.type !== 'box' || !params) return node;
    const axis = sides.find(key => params[key] === 0);
    if (!axis || !sides.every(key => key === axis || (Number.isFinite(params[key]) && params[key] > 0))) return node;
    thinBoxes.push(node.id);
    return { ...node, mesh: { ...mesh, params: { ...params, [axis]: RETAINED_PANEL_METRES } } };
  });
  if (!thinBoxes.length) return model;
  const { semanticSnapshot, ...meta } = model._meta ?? {};
  return { ...model, nodes: nodes.map(({ _obb, ...node }) => node), _meta: { ...meta, thinBoxes } };
}

// A missing box argument can shift a packed RGB color into a length. Only
// quarantine isolated leaves when the remaining model matches all three axes.
export function guardManduckModel(modelJson: unknown, expected: readonly number[]) {
  const thinBoxes: string[] = [];
  const original = { modelJson, omitted: [] as string[], thinBoxes };
  const model = modelJson as { nodes?: Part[]; _meta?: Record<string, unknown> } | null;
  if (!Array.isArray(model?.nodes) || expected.length !== 3 || !expected.every((v) => Number.isFinite(v) && v > 0))
    return original;
  const actual = sizes(model);
  if (actual.every((v, i) => Number.isFinite(v) && v <= Math.max(1000, expected[i] * 100)))
    return { ...original, modelJson: retainThinPanels(model, thinBoxes) };

  const parents = new Set(model.nodes.map((n) => n.parent));
  const meshes = model.nodes.filter((n) => n.mesh);
  const lookup = new Map(model.nodes.map((n) => [n.id, n]));
  const axes = new Map<string, number>();
  const bad = meshes.filter(({ id, mesh, parent, transform }) => {
    if (!id || parents.has(id) || mesh?.type !== 'box' || mesh.color !== 0xcccccc || !mesh.params) return false;
    const lengths = [mesh.params.width, mesh.params.height, mesh.params.depth];
    const ordinary = lengths.filter((v) => v > 0 && v <= Math.max(...expected)).length;
    if (ordinary === 2 && lengths.some((v) => Number.isInteger(v) && v >= 1_000_000 && v <= 0xffffff)) return true;
    const pivot = parent && lookup.get(parent);
    if (
      ordinary !== 3 ||
      !pivot ||
      pivot.mesh ||
      !Array.isArray(pivot.transform?.pos) ||
      Object.keys(pivot.transform).length !== 1 ||
      !Array.isArray(transform?.pos)
    )
      return false;
    const offset = pivot.transform.pos;
    const axis = transform.pos.findIndex(
      (v, i) => v > 100_000 && offset[i] > 100_000 && v + offset[i] >= 1_000_000 && v + offset[i] <= 0xffffff + 100
    );
    if (axis < 0 || (axes.has(pivot.id) && axes.get(pivot.id) !== axis)) return false;
    axes.set(pivot.id, axis);
    return true;
  });
  if (bad.length && bad.length <= meshes.length / 10) {
    const nodes = model.nodes.filter((n) => !bad.includes(n)).map(({ _obb, ...node }) => node);
    const { semanticSnapshot, ...meta } = model._meta ?? {};
    const omitted = bad.map((n) => n.id);
    const cleaned = { ...model, nodes, _meta: { ...meta, omittedInvalidBoxes: omitted } };
    if (foldPivots(nodes, axes) && sizes(cleaned).every((v, i) => Math.abs(v / expected[i] - 1) <= 0.05))
      return { modelJson: retainThinPanels(cleaned, thinBoxes), omitted, thinBoxes };
  }
  throw new Error('map_asset_generation_failed:模型尺寸异常，无法确认主体完整，已隔离该资产');
}
