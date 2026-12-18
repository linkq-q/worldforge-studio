import { expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';

const main = { scope: 'scene', promptMode: 'main', legacyApis: false } as const;
const pit = `api.modifyTerrain({ modifier: 'terrace', region: {kind:'circle', x:0, z:0, radius:12},
  amplitude:-1, softness:0, access:'walkable' });`;

function field() {
  const map = createEmptyMap('夜市', 'market-terraces', [60, 16, 60], 'voxel', 'outdoor');
  map.terrain.style = 'terrace';
  return map;
}

it('lowers a courtyard by one terrace in the new outdoor main mode and persists the direction in the operation', () => {
  const base = field();
  const script = `function plan(api) {
    api.terrain('plain');
    api.modifyTerrain('terrace', {kind:'polygon',points:[[-30,-30],[30,-30],[30,30],[-30,30]]}, {amplitude:1, softness:0});
    ${pit}
  }`;
  const result = executeMapCodePlan(script, base, [], main);
  const map = applyMapOperations(base, JSON.parse(JSON.stringify(result.operations)));
  expect(sampleTerrainHeight(map, 0, 3)).toBe(0.5);
  expect(sampleTerrainHeight(map, 0, 22)).toBe(1.5);
  const edits = result.operations.filter(o => o.type === 'terrain.modify');
  expect(edits[0]).not.toHaveProperty('lowerTerrace');
  expect(edits[1]).toMatchObject({ amplitude: 1, lowerTerrace: true });
  expect(sampleTerrainHeight(base, 0, 22)).toBe(0.5);
});

it('uses the true lowered surface during discovery and retains the width limit for signed amplitudes', () => {
  const base = field();
  const result = executeMapCodePlan(`function plan(api){
    api.modifyTerrain('terrace', {kind:'circle', x:0, z:0, radius:7}, {amplitude:-40, softness:0});
    if (api.environmentSample([0,0]).height >= 0) throw Error('terrace did not descend');
  }`, base, [], { ...main, mode: 'discovery' });
  const map = applyMapOperations(base, result.operations);
  expect(sampleTerrainHeight(map, 0, 0)).toBe(-1.5);
  expect(result.diagnostics?.some(i => i.code === 'terrain.bounds-limited')).toBe(true);
});

it('preserves historic scripts, non-main plans, unsigned operations and other terrain modifiers', () => {
  const base = field();
  const old = executeMapCodePlan(`function plan(api){ ${pit} }`, base, [], { ...main, legacyApis: true });
  const other = executeMapCodePlan(`function plan(api){ ${pit} }`, base, [], { scope: 'scene', legacyApis: false });
  for (const plan of [old, other]) {
    expect(plan.operations.find(o => o.type === 'terrain.modify')).not.toHaveProperty('lowerTerrace');
    expect(sampleTerrainHeight(applyMapOperations(base, plan.operations), 0, 0)).toBe(1.5);
  }
  const basin = executeMapCodePlan(`function plan(api){ ${pit.replace('terrace', 'basin')} }`, base, [], main);
  const edit = basin.operations.find(o => o.type === 'terrain.modify');
  expect(edit).toMatchObject({modifier: 'basin', amplitude: 1});
  expect(edit).not.toHaveProperty('lowerTerrace');
});
