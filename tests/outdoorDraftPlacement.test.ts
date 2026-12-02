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
});
