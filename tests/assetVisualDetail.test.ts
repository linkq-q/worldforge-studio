import { expect, it } from 'vitest';
import { normalizeAssetLibraryMetadata } from '../src/shared/assetLibrary';
import { assetVisualDetail } from '../src/shared/assetVisualDetail';
import type { MapAsset } from '../src/shared/map';

function block(id: string, x: number, y: number, z: number, width: number, height: number, depth: number) {
  return { id, transform: { pos: [x, y, z] }, mesh: { type: 'box', params: { width, height, depth } } };
}
const base = block('base', 0, 0.5, 0, 3, 1, 2);
const knobs = Array.from({ length: 36 }, (_, i) =>
  block('knob' + i, (i % 6 - 2.5) * 0.4, 1.1, (Math.floor(i / 6) - 2.5) * 0.3, 0.12, 0.2, 0.12));

function asset(nodes: unknown[], overrides: Partial<MapAsset> = {}): MapAsset {
  return {
    id: 'station', name: 'station', prompt: '', sizeClass: 'medium', modelJson: { nodes }, mode: 'voxel',
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: nodes.length, candidateCount: 0, fallbackUsed: false },
    createdAt: 1, updatedAt: 1, ...overrides
  };
}

it('counts only visible top pieces, excluding groups and buried or duplicated parts', () => {
  const buried = knobs.map(n => ({ ...n, transform: { pos: [0, 0.2, 0] } }));
  const shrouded = asset([base, ...buried, { id: 'group' }]);
  const plain = assetVisualDetail(asset([base]));
  const complex = assetVisualDetail(asset([base, ...knobs]));
  expect(assetVisualDetail(shrouded)).toMatchObject({ detail: plain.detail, visibleParts: 1, meshCount: 37, scaleHint: 1 });
  expect(complex.visibleParts).toBe(37);
  expect(complex.fineParts).toBe(36);
  expect(complex.detail).toBeGreaterThan(plain.detail);
  expect(complex.detail).toBeLessThanOrEqual(1);
  expect(complex.scaleHint).toBeGreaterThan(1);
  expect(complex.scaleHint).toBeLessThanOrEqual(1.20);
  expect(assetVisualDetail(asset([]))).toMatchObject({ detail: 0, scaleHint: 1 });
});

it('uses world dimensions, inherits nested transforms and treats a supplied scale as absolute', () => {
  const source = asset([base, ...knobs]);
  const larger = assetVisualDetail(source, 2);
  const sized = asset([base, ...knobs], { libraryMetadata: normalizeAssetLibraryMetadata({ recommendedScale: 2 }) });
  const nested = asset([{ id: 'root', transform: { scale: [2, 2, 2] } },
    ...[base, ...knobs].map(n => ({ ...n, parent: 'root' }))]);
  expect(larger.detail).toBeLessThan(assetVisualDetail(source).detail);
  expect(larger.fineParts).toBe(0);
  expect(assetVisualDetail(sized).detail).toBeCloseTo(larger.detail);
  expect(assetVisualDetail(sized, 1).detail).toBeCloseTo(assetVisualDetail(source).detail);
  expect(assetVisualDetail(nested).detail).toBeCloseTo(larger.detail);
  expect(assetVisualDetail(sized, 1).scaleHint).toBe(1);
});

it('respects explicit artist dimensions and structural slots without freezing a class-only recommendation', () => {
  const nodes = [base, ...knobs];
  const meta = (recommended: Parameters<typeof normalizeAssetLibraryMetadata>[0]) =>
    assetVisualDetail(asset(nodes, { libraryMetadata: normalizeAssetLibraryMetadata(recommended) }));
  expect(meta({ recommendedScale: 1 }).scaleHint).toBe(1);
  expect(meta({ recommendedSizeClass: 'medium' }).scaleHint).toBeGreaterThan(1);
  expect(meta({ scaleRange: [0.8, 1.05] }).scaleHint).toBeCloseTo(1.05);
  expect(meta({ tags: ['slot:stairs'] }).scaleHint).toBe(1);
  expect(assetVisualDetail(asset(nodes), 0.3).scaleHint).toBe(1);
  expect(assetVisualDetail(asset(nodes), 3).scaleHint).toBe(1);
  expect(assetVisualDetail(asset(nodes), 2).scaleHint ** 2 * 24).toBeLessThanOrEqual(25);
});

it('distinguishes a roof from exposed details, independent of node order and extra transforms', () => {
  const roof = block('roof', 0, 1.25, 0, 3, 0.08, 2);
  const hidden = assetVisualDetail(asset([base, ...knobs, roof]));
  const exposed = assetVisualDetail(asset([base, ...knobs, { ...roof, transform: { pos: [0, 0, 0] } }]));
  expect(hidden.meshCount).toBe(exposed.meshCount);
  expect(hidden).toMatchObject({ visibleParts: 1, fineParts: 0, detail: 0, scaleHint: 1 });
  expect(exposed.detail).toBeGreaterThan(0.5);
  expect(assetVisualDetail(asset([roof, ...knobs, base]))).toEqual(hidden);
});
