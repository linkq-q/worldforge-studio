import { describe, expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { improvesOutdoorDraft, measureOutdoorDraft, type DraftFootprint } from '../src/server/outdoorDraftPlacement';

const box = (x: number, z: number, width = 1, depth = 1): DraftFootprint =>
  ({ name: 'planter', x, z, width, depth, yaw: 0, structure: false });

describe('outdoor draft gaps', () => {
  it('reports usable empty patches outside planned clearings, water and access lanes', () => {
    const map = createEmptyMap('苗圃', 'nursery', [30, 12, 30]);
    map.visualSemantics.zones.push({ id: 'harvest-court', tags: ['clear'], intensity: 1,
      center: [-8, 0], radius: 1, region: { kind: 'polygon', points: [[-15,-15],[0,-15],[0,15],[-15,15]] } });
    map.guides.push({ id: 'lane', name: '通道', points: [[0,0],[15,0]], width: 3, tags: ['route'], curve: 'polyline', closed: false });
    const models = Array.from({ length: 12 }, (_, i) => box(2 + i % 4 * 2, -3 - Math.floor(i / 4) * 2));
    const dry = measureOutdoorDraft(map, models, models.length)!;
    expect(dry.gaps[0].side).toBeGreaterThan(7);
    expect(dry.gaps.every(g => g.x - g.side / 2 >= 0 && Math.abs(g.z) - g.side / 2 >= 1.5)).toBe(true);
    map.waterBodies.push({ id: 'pond', name: '塘', type: 'lake', depth: 1, width: 1, level: 0,
      points: [[0,1.5],[15,1.5],[15,15],[0,15]] });
    const withPond = measureOutdoorDraft(map, models, models.length)!;
    expect(withPond.gaps.every(g => g.z < 0)).toBe(true);
    expect(withPond.unassignedFraction).toBeLessThan(dry.unassignedFraction);
    expect(withPond.openFraction).toBe(dry.openFraction);
  });

  it('requires material reduction of excess open ground even when a size deficit improves', () => {
    const map = createEmptyMap('农场', 'plots', [40, 12, 40]);
    const models = Array.from({ length: 40 }, (_, i) => box(-16 + i % 8 * 2, -16 + Math.floor(i / 8) * 2));
    const before = measureOutdoorDraft(map, models, models.length)!;
    const moreMedium = { ...before, deficits: { ...before.deficits, medium: before.deficits.medium - 1 } };
    expect(improvesOutdoorDraft(before, moreMedium)).toBe(false);
  });

  it('detects sparse ground even when tiny objects put the entire field within two metres of a prop', () => {
    const map = createEmptyMap('育苗场', 'tiny-grid', [24, 12, 24]);
    const tiny = Array.from({ length: 100 }, (_, i) => box(-10.8 + i % 10 * 2.4, -10.8 + Math.floor(i / 10) * 2.4, 0.4, 0.4));
    const before = measureOutdoorDraft(map, tiny, tiny.length)!;
    expect(before.unassignedFraction).toBeLessThan(0.01);
    expect(before.sparseGroundFraction).toBeGreaterThan(0.8);
    expect(before.sparseAreas.length).toBeGreaterThan(0);
    const beds = tiny.map(o => ({ ...o, name: '育苗盘', width: 1.4, depth: 1.4 }));
    expect(measureOutdoorDraft(map, beds, beds.length)!.sparseGroundFraction).toBeLessThan(0.05);
  });

  it('allows a verified circulation improvement at equal furnishing but rejects paving away a yard', () => {
    const map = createEmptyMap('船坞', 'causeway', [40, 12, 40]);
    const models = Array.from({ length: 24 }, (_, i) => box(-15 + i % 6 * 2, -14 + Math.floor(i / 6) * 2));
    const before = measureOutdoorDraft(map, models, models.length)!;
    map.guides.push({ id: 'work-access', name: '工作通道', points: [[4,-18],[4,18]], width: 2, tags: ['route'], curve: 'polyline', closed: false });
    const narrow = measureOutdoorDraft(map, models, models.length)!;
    expect(narrow.usableAreaM2).toBeLessThan(before.usableAreaM2);
    expect(improvesOutdoorDraft(before, narrow)).toBe(false);
    expect(improvesOutdoorDraft(before, narrow, true)).toBe(true);
    map.guides[0].width = 10;
    expect(improvesOutdoorDraft(before, measureOutdoorDraft(map, models, models.length)!, true)).toBe(false);
  });
});
