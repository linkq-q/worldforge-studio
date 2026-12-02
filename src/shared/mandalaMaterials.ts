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
