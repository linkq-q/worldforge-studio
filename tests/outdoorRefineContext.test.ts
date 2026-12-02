import { describe, expect, it } from 'vitest';
import { createEmptyMap, createMapObject, type MapAsset } from '../src/shared/map';
import { generateMapCodeSuggestion, type MapCodePlannerOptions } from '../src/server/mapCodePlanner';

describe('existing outdoor scene adjustments', () => {
  const title = 'Measured existing outdoor layout';
  async function request(overrides: Partial<MapCodePlannerOptions> = {}) {
    const map = createEmptyMap('果园', 'orchard', [40, 12, 40]);
    const asset: MapAsset = { id: 'crate', name: '木箱', prompt: 'crate', tags: [], mode: 'voxel',
      createdAt: 1, updatedAt: 1, colliderPlan: { version: 1, candidateCount: 1, sourceMeshCount: 1, fallbackUsed: false, boxes: [] },
      modelJson: { format: 2, nodes: [{ id: 'crate', mesh: { type: 'box', params: { width: 1, depth: 1, height: 1 } } }] } };
    for (let i = 0; i < 24; i++) {
      const o = createMapObject('木箱', asset.id);
      o.transform.position = [-14 + i % 6 * 2, 0, 3 + Math.floor(i / 6) * 2];
      map.objects.push(o);
    }
    map.guides.push({ id: 'orchard-lane', name: '果园道', curve: 'polyline', closed: false, width: 2,
      points: [[10,-18],[10,18]], tags: ['route'] });
    map.visualSemantics.zones.push({ id: 'beds', center: [0,0], radius: 4, tags: ['soil'], intensity: 1 });
    const messages: string[] = [];
    await generateMapCodeSuggestion('改善动线、缩小空地', map, [asset], {
      mode: 'refine', scope: 'scene', discoveryOnly: true, ...overrides,
      fetchImpl: async (_url, init) => {
        messages.push(JSON.parse(String(init?.body)).messages.at(-1).content);
        return Response.json({ ok: true, content: "function plan(api) { api.noChange('keep'); }" });
      }
    });
    return messages;
  }

  it('sends bounded gap and route evidence with the first refinement request', async () => {
    const messages = await request();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(title);
    expect(messages[0]).toContain('"sparseAreas":[');
    expect(messages[0]).toContain('"spawnConnected":false');
    expect(messages[0]).toContain('orchard-lane');
    expect(messages[0].length).toBeLessThan(2400);
  });

  it.each([{ targetVisualZoneId: 'beds' }, { selectedObjectIds: ['selected'] }, { revisionMode: 'first-pass' as const }])(
    'leaves global layout advice out of a scoped or raw request', async options => {
      expect((await request(options))[0]).not.toContain(title);
    }
  );
});
