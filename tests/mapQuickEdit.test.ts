import { describe, expect, it, vi } from 'vitest';
import { createEmptyMap, createMapObject, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { buildModelColliderPlan } from '../src/shared/modelBounds';
import { quickEdit } from '../src/server/mapQuickEdit';
import { llmChat } from '../src/server/modelApi';

vi.mock('../src/server/modelApi', () => ({ llmChat: vi.fn() }));
const chat = vi.mocked(llmChat);

const model = { format: 2, nodes: [{ id: 'part', mesh: { type: 'box', params: { width: 1, height: 1, depth: 1 } } }] };
function asset(id: string, name: string, tags?: string[]): MapAsset {
  return { id, name, tags, prompt: 'private-model-prompt', modelJson: model, colliderPlan: buildModelColliderPlan(model), mode: 'voxel', createdAt: 0, updatedAt: 0 };
}
function fixture() {
  const map = createEmptyMap();
  map.assets = [
    asset('birch', '白桦树'), asset('apple', '桃树'), asset('door', '白桦木板'), asset('house', '树屋'),
    asset('pine', '常绿1', ['tree']), asset('chair', '木椅'), asset('rest', '软垫躺椅'), asset('twigs', '枯树枝')
  ];
  map.objects = [...map.assets, map.assets[5], map.assets[1]].map((a, i) => {
    const object = createMapObject(a.name, a.id);
    object.id = 'obj-' + i;
    object.transform.position = [-10 + 2 * i, 0, 6];
    return object;
  });
  map.objects[9].locked = true;
  return map;
}

describe('short map edit intents', () => {
  it('moves only selected objects and omits unrelated context', async () => {
    const map = fixture();
    chat.mockResolvedValueOnce('{"op":"move","delta":[1,0,0]}');
    const result = await quickEdit('把选中的椅子向右移一米', map, [], { selectedObjectIds: ['obj-5'] });
    expect(result.operations).toHaveLength(1);
    const after = applyMapOperations(map, result.operations);
    expect(after.objects[5].transform.position).toEqual([1, 0, 6]);
    expect(after.objects[8].transform.position).toEqual(map.objects[8].transform.position);
    expect(JSON.stringify(chat.mock.calls.at(-1)?.[0])).not.toMatch(/private-model-prompt|软垫躺椅|obj-5|modelJson/);
  });

  it('resolves an entire category locally across tags, untagged subtypes and locked objects', async () => {
    const map = fixture();
    chat.mockResolvedValueOnce('{"op":"swap","asset":0}');
    const result = await quickEdit('把所有树木换成马桶', map, [asset('wc', '马桶')], {});
    const after = applyMapOperations(map, result.operations);
    expect(after.objects.filter(o => o.assetId === 'wc').map(o => o.id)).toEqual(['obj-0', 'obj-1', 'obj-4']);
    expect(result.summary).toContain('跳过 1');
    expect(result.generatedAssets).toEqual([]);
    expect(map.objects[0].assetId).toBe('birch');
  });

  it.each([
    ['把它换成箱子', [5]],
    ['把所有同款的换成箱子', [5, 8]],
    ['把所有类似的椅子换成箱子', [5, 6, 8]],
    ['把所有的椅子都换成箱子', [5, 6, 8]]
  ] as const)('distinguishes selection, exemplar and family for %s', async (prompt, expected) => {
    const map = fixture();
    chat.mockResolvedValueOnce('{"op":"swap","asset":0}');
    const result = await quickEdit(prompt, map, [asset('crate', '材料箱')], { selectedObjectIds: ['obj-5'] });
    expect(result.operations.map(op => op.type === 'object.update' && op.objectId)).toEqual(expected.map(i => 'obj-' + i));
  });

  it('filters a region before and after, with no implicit expansion to child objects', async () => {
    const map = fixture();
    map.visualSemantics.zones = [{ id: 'zone', center: [0, 6], radius: 3, tags: [], intensity: 1, locks: {} }];
    map.objects[0].parentId = 'obj-5';
    chat.mockResolvedValueOnce('{"op":"move","delta":[0.5,0,0]}');
    const result = await quickEdit('把所有椅子向右移半米', map, [], { targetVisualZoneId: 'zone' });
    expect(result.operations).toMatchObject([{ objectId: 'obj-6' }]);
    chat.mockResolvedValueOnce('{"op":"move","delta":[2,0,0]}');
    await expect(quickEdit('向右移两米', map, [], { selectedObjectIds: ['obj-6'], targetVisualZoneId: 'zone' })).rejects.toThrow();
  });

  it('does not allow a model to expand a selection, inject operations, or invent asset handles', async () => {
    const map = fixture();
    for (const response of ['{"op":"move","delta":[1,2],"ids":["obj-1"]}', '{"op":"remove"}', '{"op":"swap","asset":800}', '{"op":"move","delta":[1,0,0],"scope":"all"}']) {
      chat.mockResolvedValueOnce(response);
      await expect(quickEdit('把它换成箱子', map, [asset('crate', '材料箱')], { selectedObjectIds: ['obj-5'] })).rejects.toThrow();
    }
  });

  it('never submits an unscoped or all-locked edit to a model', async () => {
    const map = fixture();
    chat.mockClear();
    for (const selectedObjectIds of [[], ['obj-9'], ['unknown']]) {
      await expect(quickEdit('向右移一米', map, [], { selectedObjectIds })).rejects.toThrow();
    }
    expect(chat).not.toHaveBeenCalled();
  });

  it('never sends an unavailable toilet request to a model with a misleading barrel candidate', async () => {
    chat.mockClear();
    await expect(quickEdit('把所有树换成马桶', fixture(), [asset('barrel', '木桶')], {})).rejects.toThrow('马桶');
    expect(chat).not.toHaveBeenCalled();
  });

  it('does not widen a selection or confuse desk-chair tags with a seat', async () => {
    const map = fixture();
    map.assets!.push(asset('desk', '异形书桌', ['desk', 'chair']), asset('set', '秘术桌椅 3', ['desk-chair']));
    map.objects.push(createMapObject('书桌', 'desk'), createMapObject('桌椅', 'set'));
    for (const [prompt, count] of [['把选中的椅子都换成箱子', 1], ['把所有椅子换成箱子', 3]] as const) {
      chat.mockResolvedValueOnce('{"op":"swap","asset":0}');
      const result = await quickEdit(prompt, map, [asset('crate', '材料箱')], { selectedObjectIds: ['obj-5'] });
      expect(result.operations).toHaveLength(count);
    }
  });
});
