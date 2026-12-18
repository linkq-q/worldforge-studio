import { describe, expect, it } from 'vitest';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { lintMap } from '../src/shared/mapLint';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

// A terraced embankment crosses the middle of an otherwise well-connected flight.
function embankment() {
  const map = createEmptyMap('坡道穿坡', 'ramp-ground', [24, 12, 24]);
  const { resolutionX } = map.terrain;
  map.terrain.style = 'terrace';
  map.terrain.heights = map.terrain.heights.map((_, index) => (
    (index % resolutionX) / (resolutionX - 1) * 24 - 12 >= 2 ? 2 : 0
  ));
  map.spawnPoints = [[-5, 0.5, -2]];
  return map;
}

describe('outdoor ramp terrain diagnostics', () => {
  it.each(['slope', 'steps'])('reports one world-space warning for a rotated %s without moving the ramp or ground', (top) => {
    const map = embankment();
    const object = createMapObject('东坡');
    object.transform.position = [2, top === 'steps' ? 0.5 : 1.5, -2];
    object.transform.rotation = [0, Math.PI / 2, 0];
    object.foundation = normalizeMapFoundation({
      shape: 'rounded-rectangle', width: 2, depth: 8, slope: 0.25, top, stepCount: 11, stepHeight: 0.2
    });
    map.objects = [object];
    const original = structuredClone(map);
    const { issues, repairOperations } = lintMap(map);
    const warnings = issues.filter(i => i.code === 'foundation.ramp-terrain');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ objectIds: [object.id], severity: 'warning', repaired: false });
    expect(warnings[0].message).toMatch(/东坡.*X.*2\.\d.*Z.*-\d\.\d.*米/);
    expect(map).toEqual(original);
    expect(repairOperations).toEqual([]);

    object.transform.position[1] += 1.2;
    expect(lintMap(map).issues.some(i => i.code === 'foundation.ramp-terrain')).toBe(false);
    object.visible = false;
    object.transform.position[1] -= 1.2;
    expect(lintMap(map).issues.some(i => i.code === 'foundation.ramp-terrain')).toBe(false);
  });

  it('surfaces the finding on the generated outdoor plan without any revision turn', () => {
    const suggestion = executeMapCodePlan(`function plan(api) {
      api.ramp({from: [-2, 0.5, -2], to: [6, 2.5, -2], width: 2, stairs: true});
    }`, embankment(), [], { scope: 'scene', legacyApis: false });
    expect(suggestion.diagnostics?.filter(i => i.code === 'foundation.ramp-terrain')).toHaveLength(1);
  });

  it('ignores a bank clipping only the edge of a wide ramp, and the indoor floor', () => {
    const map = embankment();
    const ramp = createMapObject('侧坡');
    ramp.transform.position = [0, 1.5, 0];
    ramp.foundation = normalizeMapFoundation({
      shape: 'rounded-rectangle', width: 8, depth: 8, slope: 0.25, top: 'slope'
    });
    map.objects = [ramp];
    expect(lintMap(map).issues.some(i => i.code === 'foundation.ramp-terrain')).toBe(false);
    ramp.transform.position[0] = 3;
    expect(lintMap(map).issues.some(i => i.code === 'foundation.ramp-terrain')).toBe(true);
    map.sceneMode = 'indoor';
    expect(lintMap(map).issues.some(i => i.code === 'foundation.ramp-terrain')).toBe(false);
  });
});
