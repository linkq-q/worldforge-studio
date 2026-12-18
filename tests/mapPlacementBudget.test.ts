import { describe, expect, it } from 'vitest';
import { requestedObjectCount } from '../src/server/mapPlacementBudget';

describe('whole-map model budget', () => {
  it.each([
    ['露天市集，约 200–240 件。只用现有资产。', { min: 200, max: 240 }],
    ['每张桌放 3 件，全图 200–220 件。', { min: 200, max: 220 }],
    ['先摆 5 个物件组成摊位，总共 180 至 220 件。', { min: 180, max: 220 }],
    ['全图约 205–235 件，桌上放 3 件。', { min: 205, max: 235 }],
    ['每张桌都放书，全图最多 180 件', { min: 0, max: 180 }],
    ['每 100㎡ 7 件，合计 210 个物体', { min: 210, max: 210 }],
    ['最多 150 件', { min: 0, max: 150 }],
    ['全图不超过 150 个道具', { min: 0, max: 150 }],
    ['至少 120 件', { min: 120 }],
    ['全图不少于 90 个物件', { min: 90 }],
    ['3 props per table, at most 90 instances in total', { min: 0, max: 90 }],
    ['200 objects', { min: 200, max: 200 }]
  ] as const)('reads %s', (request, count) => {
    expect(requestedObjectCount(request)).toEqual(count);
  });

  it.each([
    '桌面上放 3 件', '桌子上放 3 件', '东区摆 5 个物件', '每个摊位最多 6 件',
    '全图每 100 平方米 7 件', '7 件 / 100㎡', '3 件一组，贴墙陈列', '每张柜台放 4 件',
    '7 props per 100 m²', '每组 3 个模型', '生成 3 个模型变体', '书房三件套，餐具 4 件套',
    '约 220–100 件', '全图共 120 件，总计 220 件', '东区 90 件，西区 80 件'
  ])('does not invent a total for %s', request => {
    expect(requestedObjectCount(request)).toBeUndefined();
  });
});
