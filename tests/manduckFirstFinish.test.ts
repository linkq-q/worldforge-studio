import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

it('keeps new automatic stone detail in the same proposal and respects a finish lock', () => {
  const map = createEmptyMap('露天剧场', 'out', [60, 16, 60]);
  const src =
    "function plan(api){api.surface({id:'plaza',surface:'paving',material:'brick-paver',materialId:'mandala-farm-stone-cobblestone',region:{kind:'polygon',points:[[-10,2],[11,2],[11,9],[-10,9]]}})}";
  const run = (preserveFinishes: boolean) => {
    const r = executeMapCodePlan(src, map, [], {
      scope: 'scene',
      requestMode: 'generate',
      promptMode: 'main',
      legacyApis: false,
      manduckIntent: '露天剧场',
      spatialPolicy: 'diagnose',
      preserveFinishes
    });
    return applyMapOperations(map, r.operations).visualSemantics.zones.find((z) => z.id.endsWith('plaza'));
  };
  expect(run(false)).toMatchObject({ marking: 'stone-paving' });
  expect(run(true)?.marking).toBeUndefined();
  expect(map.visualSemantics.zones).toEqual([]);
});
