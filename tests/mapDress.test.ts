import { describe, expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createEmptyMap, getMapObjectVisualAabbs, type MapAsset } from '../src/shared/map';
import { mapAssetSupportSurface } from '../src/shared/mapAttachment';
import { applyMapOperations } from '../src/shared/mapOperations';

function box(id: string, width: number, height: number, depth: number, x = 0, y = 0, z = 0) {
  return { id, transform: { pos: [x, y + height / 2, z] }, mesh: { type: 'box', params: { width, height, depth } } };
}
function asset(id: string, ...nodes: ReturnType<typeof box>[]): MapAsset {
  return {
    id, name: id, prompt: id, mode: 'voxel', modelJson: { nodes }, createdAt: 1, updatedAt: 1,
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: nodes.length, candidateCount: 0, fallbackUsed: false }
  };
}
const book = asset('book', box('cover', 0.28, 0.06, 0.4));
const jar = asset('jar', box('bottle', 0.2, 0.25, 0.2));
function arrange(table: MapAsset, statements: string, options = '') {
  const map = createEmptyMap('Stall', 'dress', [20, 8, 20], 'voxel', 'outdoor');
  map.seed = 606;
  const assets = [table, jar, book];
  const suggestion = executeMapCodePlan(`function plan(api) {
    const hostId = api.place({assetId:'table',position:[0,0],${options}});
    ${statements}
  }`, map, assets, { scope: 'scene', spatialPolicy: 'diagnose' });
  const preview = { ...applyMapOperations(map, suggestion.operations), assets };
  const children = preview.objects.slice(1);
  return { children, bounds: getMapObjectVisualAabbs(preview).slice(1), issues: suggestion.diagnostics };
}

describe('dresser on a partially occupied top', () => {
  it('keeps touching boards together but never bridges empty air between decorations', () => {
    const table = asset('table',
      box('left', 1.5, 1, 1.4, -0.75), box('right', 1.5, 1, 1.4, 0.75),
      box('lantern', 0.24, 0.21, 0.24, -1.2, 1, -0.45),
      box('vial', 0.22, 0.2, 0.16, 1.2, 1, 0.45));
    const surface = mapAssetSupportSurface(table)!;
    expect(surface.y).toBeCloseTo(1);
    expect(surface.min).toEqual([-1.5, -0.7]);
    expect(surface.max).toEqual([1.5, 0.7]);
    expect(surface.blocked).toHaveLength(2);
    const { bounds } = arrange(table, "api.dress({hostId,items:[{assetId:'jar'}],count:3});");
    expect(bounds).toHaveLength(3);
    for (const b of bounds) expect(b.min[1]).toBeCloseTo(1.02);
  });

  it('retries a blocked slot on the real tabletop and preserves repeat calls and gap', () => {
    const table = asset('table', box('top', 2, 1, 1), box('book', 0.66, 0.18, 0.6, 0, 1));
    const call = "api.dress({hostId,items:[{assetId:'jar'}],count:1,gap:0.1,edge:0.1});";
    const { children, bounds } = arrange(table, call + call);
    expect(children).toHaveLength(2);
    for (const b of bounds) {
      expect(b.min[1]).toBeCloseTo(1.02);
      expect(b.min[0] >= 0.43 - 1e-6 || b.max[0] <= -0.43 + 1e-6).toBe(true);
      expect(Math.max(-b.min[0], b.max[0])).toBeLessThanOrEqual(0.900001);
    }
    const [a,b] = bounds;
    expect(Math.max(...[0,2].map(i => Math.max(b.min[i]-a.max[i],a.min[i]-b.max[i])))).toBeGreaterThanOrEqual(0.09999);
  });

  it('finds the remaining corner for two stacked books without enlarging the surface or shrinking them', () => {
    const table = asset('table', box('top', 2.4, 0.66, 1.3),
      box('folio', 1.04, 0.09, 0.52, -0.27, 0.66), box('ink', 0.2, 0.11, 0.2, 0.47, 0.66, 0.28),
      box('strap', 0.62, 0.15, 0.34, 0.82, 0.66, -0.285));
    const code = "api.dress({hostId,items:[{assetId:'book',stack:2}],count:1,gap:0.14,edge:0.14});";
    const { bounds, children } = arrange(table, code);
    expect(bounds).toHaveLength(2);
    expect(children[1].parentId).toBe(children[0].id);
    expect(children[0].transform.scale).toEqual([1,1,1]);
    for (const b of bounds) {
      expect(b.min[0]).toBeGreaterThanOrEqual(0.71-1e-6);
      expect(b.max[0]).toBeLessThanOrEqual(1.06+1e-6);
      expect(b.min[2]).toBeGreaterThanOrEqual(0.025-1e-6);
      expect(b.max[2]).toBeLessThanOrEqual(0.51+1e-6);
    }
    expect(bounds[1].min[1]).toBeCloseTo(bounds[0].max[1]+0.02);
    expect(arrange(table, code).children.map(o=>o.transform)).toEqual(children.map(o=>o.transform));
  });

  it('keeps the horizontal Z offset even if a supported prop prompt mentions an entrance', () => {
    const table = asset('table', box('top', 1, 1, 1.2), box('roll', 0.7, 0.1, 0.4, 0, 1));
    const { bounds } = arrange(table, `api.dress({
      hostId,items:[{assetId:'jar',name:'local Z+ is the front, entrance, or forward direction'}],
      count:1,edge:0.05,gap:0.05
    });`);
    expect(bounds).toHaveLength(1);
    expect(bounds[0].min[2] >= 0.25 - 1e-6 || bounds[0].max[2] <= -0.25 + 1e-6).toBe(true);
  });

  it('respects an inset, offset top on a scaled host and reports an explicit shortfall', () => {
    const table = asset('table', box('foot', 2.4, 0.3, 1.5),
      box('surface', 1.4, 0.7, 0.9, 0.4, 0.3), box('lamp', 0.4, 0.2, 0.65, 0.4, 1));
    const { bounds, issues } = arrange(table,
      "api.dress({hostId,items:[{assetId:'jar'}],count:10,gap:0.1,edge:0.1});", 'dimensions:[4.8,1.2,0.9]');
    expect(bounds.length).toBeGreaterThan(0);
    expect(bounds.length).toBeLessThan(10);
    for (const b of bounds) {
      expect(b.min[0]).toBeGreaterThanOrEqual(-0.500001);
      expect(b.max[0]).toBeLessThanOrEqual(2.100001);
      expect(Math.max(-b.min[2],b.max[2])).toBeLessThanOrEqual(0.170001);
      expect(b.min[0]>=1.3-1e-6 || b.max[0]<=0.3+1e-6).toBe(true);
    }
    expect(issues?.some(i => !i.repaired && i.message.includes('10') && i.message.includes('桌面'))).toBe(true);
  });
});
