import catalog from './mandalaMaterials.catalog.json';

export type MandalaScene = 'room' | 'alchemy' | 'farm';

export interface MandalaMaterial {
  id: string;
  name: string;
  scene: MandalaScene;
  category: string;
  colors: string[];
  url: string;
  tileMeters: [number, number];
  roughness?: number;
  metalness?: number;
  source: string;
  method: '原图' | '原程序烘焙' | '平铺转译' | '原模型基色';
}

export const MANDALA_MATERIALS = catalog as MandalaMaterial[];
const materialById = new Map(MANDALA_MATERIALS.map(material => [material.id, material]));

export function getMandalaMaterial(id: unknown): MandalaMaterial | undefined {
  return typeof id === 'string' ? materialById.get(id) : undefined;
}

export const materialCatalogBrief = MANDALA_MATERIALS.map(m => `${m.id}=${m.name}`).join(', ');
export const mapMaterialInstruction = `Use the full shared material catalog while composing the map. Source scenes are provenance only. Reuse suitable finishes across indoor and outdoor settings.
Ground surfaces read as place when their region follows the landform, a path or a use area rather than a bare rectangle. Assign materialId beside the native recipe on each matching ground area, path, room surface and rug. Specify intended finishes per part in asset prompts (e.g. shed boards, masonry, roof tiles, hardware). Leave unmatched surfaces unassigned. Foundations, decks and ramps are walking surfaces: choose slab finishes such as mandala-farm-stone-cobblestone, mandala-alchemy-floorboards, mandala-alchemy-gallery-timber or mandala-farm-earth, never roof tiles or wall coverings. Route finishes separate from open ground by value: mandala-farm-earth matches soil, so keep it on rock or pale ground; across soil, sand and grass prefer mandala-farm-stone-cobblestone, mandala-alchemy-stone-marble or mandala-alchemy-gallery-timber. Never paint one surface across the whole site: keep cliffs, cut slopes and the outer plateau on the native landform, and edge a yard, court or plaza with kerbs, walls or planting instead of a second flat colour.
Catalog: ${materialCatalogBrief}`;

/** Resolve the model author's selection while node IDs, group ancestry and physical tags are still present. */
export function bindGeneratedMaterialIds(model: unknown, preservePaint = false): unknown {
  type Node = { id: string; parent?: string; tags?: Array<{tag?: string; value?: unknown}>; mesh?: {color?: number; material?: Record<string, unknown>} };
  const nodes = (model as {nodes?: Node[]} | null)?.nodes;
  if (!Array.isArray(nodes)) return model;
  const byId = new Map(nodes.filter(node => node && typeof node.id === 'string').map(node => [node.id, node]));
  let changed = false;
  const swatches = new Map<string, { colors: Set<number>; indices: number[] }>();
  const result = nodes.map((node, index) => {
    if (!node?.mesh) return node;
    let current: Node | undefined = node;
    let id: string | undefined;
    const seen = new Set<Node>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const tags = Array.isArray(current.tags) ? current.tags : [];
      const selected = tags.find(t => t?.tag === 'catalog-material');
      if (selected) { id = getMandalaMaterial(selected.value)?.id; break; }
      if (current === node && getMandalaMaterial(node.mesh.material?.materialId)) break;
      if (tags.some(t => t?.tag === 'base' || t?.tag === 'water')) break;
      current = current.parent ? byId.get(current.parent) : undefined;
    }
    const material = node.mesh.material;
    if (!id) return node;
    // Inspect the effective tag while we can still distinguish group inheritance
    // from an explicit material on the child. A flat swatch replaces all paint.
    if (preservePaint && typeof node.mesh.color === 'number' &&
        Object.keys(material ?? {}).every(k => k === 'materialId')) {
      const finish = getMandalaMaterial(id);
      if (finish?.method === '原模型基色' && finish.category !== '玻璃' &&
          finish.metalness === undefined && finish.roughness === undefined) {
        const group = swatches.get(id) ?? { colors: new Set<number>(), indices: [] as number[] };
        group.colors.add(node.mesh.color);
        group.indices.push(index);
        swatches.set(id, group);
      }
    }
    if (id === material?.materialId) return node;
    changed = true;
    return { ...node, mesh: { ...node.mesh, material: { ...material, materialId: id } } };
  });
  for (const { colors, indices } of swatches.values()) {
    if (colors.size < 2) continue;
    for (const i of indices) {
      const n = result[i];
      result[i] = { ...n, mesh: { ...n.mesh, material: {} } };
    }
    changed = true;
  }
  return changed ? { ...model as object, nodes: result } : model;
}
