import { describe, expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { compareOutdoorDraftCirculation, measureOutdoorDraftCirculation, needsOutdoorCirculationReview } from '../src/server/outdoorDraftCirculation';
import type { DraftFootprint } from '../src/server/outdoorDraftPlacement';

const yard = () => {
  const m = createEmptyMap('船坞', 'yard', [60, 12, 60]);
  m.spawnPoints = [[0, 0, -25]];
  return m;
};
const road = (id: string, points: [number, number][], width = 2) =>
  ({ id, name: id, width, curve: 'polyline' as const, closed: false, tags: ['route'], points });
const shed = (name: string, x: number, z: number): DraftFootprint =>
  ({ name, x, z, width: 6, depth: 5, yaw: 0, structure: true });

describe('outdoor draft circulation', () => {
  it('requires the spur beside a doorway to join the network from the spawn', () => {
    const m = yard(), buildings = [shed('repair', 12, 6), shed('store', -8, 5)];
    m.guides.push(road('lane', [[0, -26], [0, 20]]), road('repair-spur', [[6, 10], [12, 10]]), road('store-spur', [[0, 10], [-8, 10]]));
    const before = measureOutdoorDraftCirculation(m, buildings)!;
    expect(before.disconnectedRoutes).toContain('repair-spur');
    expect(before.unreachableDestinations.map(d => d.name)).toContain('repair');
    m.guides[1].points.unshift([0, 10]);
    const after = measureOutdoorDraftCirculation(m, buildings)!;
    expect(after.unreachableCount).toBe(0);
    expect(compareOutdoorDraftCirculation(before, after)).toBe('improved');
    expect(compareOutdoorDraftCirculation(after, before)).toBe('regressed');
  });
  it('uses the play camera forward axis at an edge entrance and leaves an interior two-way start undecided', () => {
    const m = yard(), buildings = [shed('store', 8, 0)];
    m.guides.push(road('lane', [[0, -30], [0, 25]]), road('entry', [[0, 4], [8, 4]]));
    m.spawnPoints = [[0, 0, -28]];
    m.spawnYaw = 0;
    const outward = measureOutdoorDraftCirculation(m, buildings)!;
    expect(outward.spawnFacesAway).toBe(true);
    expect(outward.entryHeading!.facingDot).toBeCloseTo(-1, 1);
    expect(outward.entryHeading!.expectedYawDegrees).toBe(180);
    m.spawnYaw = Math.PI;
    const inward = measureOutdoorDraftCirculation(m, buildings)!;
    expect(inward.spawnFacesAway).toBe(false);
    expect(inward.entryHeading!.facingDot).toBeCloseTo(1, 1);
    expect(compareOutdoorDraftCirculation(outward, inward)).toBe('improved');
    expect(compareOutdoorDraftCirculation(inward, outward)).toBe('regressed');
    m.spawnPoints = [[0, 0, -8]];
    expect(measureOutdoorDraftCirculation(m, buildings)!.entryHeading).toBeNull();
  });
  it('finds a delayed first choice and a reachable activity branch, without requiring a loop', () => {
    const m = yard(), buildings = [shed('shed', -10, 1), shed('shop', 9, 9)];
    m.guides.push(road('lane', [[0, -26], [0, 20]]), road('shed-spur', [[0, 5], [-10, 5]]), road('shop-spur', [[0, 13], [9, 13]]));
    const late = measureOutdoorDraftCirculation(m, buildings)!;
    expect(late.firstDecision!.distanceMeters).toBeGreaterThan(23);
    expect(needsOutdoorCirculationReview(late)).toBe(true);
    m.guides.push(road('empty-spur', [[0, -20], [6, -20]]));
    expect(measureOutdoorDraftCirculation(m, buildings)!.firstDecision).toEqual(late.firstDecision);
    m.guides.pop();
    m.guides[1].points = [[0, -17], [-10, -17], [-15, -11], [-15, 5], [-10, 5]];
    const early = measureOutdoorDraftCirculation(m, buildings)!;
    expect(early.firstDecision!.distanceMeters).toBeLessThan(12);
    expect(early.hasReturnLoop).toBe(false);
    expect(needsOutdoorCirculationReview(early)).toBe(false);
    expect(compareOutdoorDraftCirculation(late, early)).toBe('improved');
    m.guides.push(road('return', [[-15, -11], [-22, -11], [-22, 13], [0, 13]]));
    expect(measureOutdoorDraftCirculation(m, buildings)!.hasReturnLoop).toBe(true);
  });
  it('can create the first useful route, ignoring an ornamental line that serves no destination', () => {
    const m = yard(), buildings = [shed('shed', -10, 1), shed('shop', 9, 9)];
    const blank = measureOutdoorDraftCirculation(m, buildings)!;
    expect(blank.missingRoutePlan).toBe(true);
    m.guides.push(road('ornament', [[0, -26], [0, -19]]));
    expect(compareOutdoorDraftCirculation(blank, measureOutdoorDraftCirculation(m, buildings)!)).toBe('retained');
    m.guides[0].points = [[0, -26], [0, 5], [-10, 5]];
    expect(compareOutdoorDraftCirculation(blank, measureOutdoorDraftCirculation(m, buildings)!)).toBe('improved');
  });
  it('honors short yard approaches but cannot cross a solid obstacle to reach an entrance', () => {
    const m = yard(), buildings = [shed('shed', 8, 0)];
    m.guides.push(road('lane', [[0, -25], [0, 6], [5.5, 4]]));
    expect(measureOutdoorDraftCirculation(m, buildings)!.unreachableCount).toBe(0);
    const wall = { name: 'wall', x: 7, z: 4, width: 1.2, depth: 6, yaw: 0, structure: false };
    expect(measureOutdoorDraftCirculation(m, [...buildings, wall])!.unreachableCount).toBe(1);
  });
  it('allows an isolated duplicate facility to move to a served position while preserving its connected sibling', () => {
    const m = yard();
    m.guides.push(road('lane', [[0, -25], [0, 18]]), road('yard', [[-12, 5], [12, 5]]));
    const connected = shed('workshop', -10, 1);
    const old = measureOutdoorDraftCirculation(m, [shed('workshop', 20, -5), connected])!;
    const repaired = measureOutdoorDraftCirculation(m, [shed('workshop', 11, 1), connected])!;
    const lost = measureOutdoorDraftCirculation(m, [shed('workshop', 11, 1)])!;
    expect(compareOutdoorDraftCirculation(old, repaired)).toBe('improved');
    expect(compareOutdoorDraftCirculation(repaired, lost)).toBe('regressed');
  });
});
