import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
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

it('grounds a rug on the final exhibit without ignoring an explicit preference or adding geometry', () => {
  const map = createEmptyMap('陶器展厅', 'in', [40, 9, 22], 'voxel', 'indoor', [40, 9, 22]);
  const centerpiece: MapAsset = {
    id: 'sculpt',
    name: '陶塑',
    prompt: '陶塑',
    tags: ['role-anchor'],
    mode: 'voxel',
    createdAt: 1,
    updatedAt: 1,
    modelJson: { nodes: [{ id: 'shape', mesh: { type: 'box', params: { width: 3, depth: 2.25, height: 2 } } }] },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
  };
  const levelDesign = JSON.stringify({
    idea: '看展、远望',
    zones: [
      ['hall', '展品区', [8, 0, 18, 18], 0, [8, 4, 1], 22],
      ['west', '参观区', [-10, 0, 14, 16], 0, [4, 3, 0], 18]
    ],
    clear: ['west'],
    watch: [0, 5, 7],
    routes: [
      ['main', 'fast', 'hall', 'west'],
      ['side', 'hide', 'hall', 'west']
    ]
  });
  const run = (prompt: string) => {
    const script =
      "function plan(api){api.place({assetId:'sculpt',position:[9,0,0],name:'陶塑',role:'functional',groupId:'hall',dimensions:[3,2,2.25]})}";
    return applyMapOperations(
      map,
      executeMapCodePlan(script, map, [centerpiece], {
        scope: 'scene',
        promptMode: 'main',
        legacyApis: false,
        requestMode: 'generate',
        manduckIntent: prompt,
        levelDesign,
        spatialPolicy: 'diagnose'
      }).operations
    );
  };
  const draft = run('陶器展厅');
  expect(draft.lighting.indoorPreset).toBe('gallery');
  expect(draft.objects).toHaveLength(1);
  expect(draft.interiorArtDirection?.rugs).toMatchObject([{ pattern: 'compass' }]);
  expect(run('陶器展厅，不铺地毯').interiorArtDirection?.rugs).toEqual([]);
});
