import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, type EditableMap } from '../src/shared/map';
import { indoorLevelFindings, measureIndoorLevel } from '../src/shared/indoorLevelMetrics';

// 8 x 8 m mezzanine at 3.2 m in a 30 x 30 m hall, with a ramp on its north edge and optionally its south edge.
function mezzanine(ramps: Array<'north' | 'south'>): EditableMap {
  const base = createEmptyMap('hall', 'indoor-level', [30, 8, 30], 'voxel', 'indoor', [30, 8, 30]);
  const object = (id: string, position: [number, number, number], foundation: Record<string, unknown>) => ({
    id, name: id, parentId: null, assetId: null, visible: true, locked: false, heightMode: 'fixed',
    transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1], size: [1, 1, 1] },
    foundation: {
      cornerRadius: 0, curve: 'polyline', closed: true, slope: 0, slopeDirection: 0, stepHeight: 0.25,
      stepCount: 3, material: 'wood', linkedObjectIds: [], points: [], thickness: 0.4, maxThickness: 4, ...foundation
    }
  });
  return normalizeMap({
    ...base,
    spawnPoints: [[10, 0, 10]],
    objects: [
      object('deck', [0, 3.2, 0], { shape: 'rounded-rectangle', top: 'level', support: 'deck', width: 8, depth: 8 }),
      ...ramps.map((side) => object(`ramp-${side}`, [0, 1.6, side === 'north' ? -8 : 8], {
        shape: 'rounded-rectangle', top: 'slope', width: 2.4, depth: 8, slope: 0.4, slopeDirection: side === 'north' ? 0 : Math.PI
      }))
    ] as unknown as EditableMap['objects']
  });
}

describe('indoor level metrics', () => {
  it('flags a single-access mezzanine as a dead end and its ramp as the only route', () => {
    const metrics = measureIndoorLevel(mezzanine(['north']))!;
    expect(metrics.regions).toBe(3);
    expect(metrics.loops).toBe(0);
    expect(metrics.deadEnds).toEqual(['deck']);
    expect(metrics.cutRegions).toEqual(['ramp-north']);
    expect(indoorLevelFindings(metrics).join('\n')).toContain('没有环路');
  });

  it('counts a second connector as a cross-level loop and measures overlook from the deck edge', () => {
    const metrics = measureIndoorLevel(mezzanine(['north', 'south']))!;
    expect(metrics.loops).toBe(1);
    expect(metrics.deadEnds).toEqual([]);
    expect(metrics.cutRegions).toEqual([]);
    const [deck] = metrics.sightlines;
    expect(deck.id).toBe('deck');
    // An empty hall is fully visible from the edge: the finding asks for occluders below.
    expect(deck.overlook).toBeGreaterThan(0.4);
    expect(deck.exposure).toBeGreaterThan(0.4);
    expect(indoorLevelFindings(metrics).join('\n')).toContain('下层缺少遮挡');
  });
});
