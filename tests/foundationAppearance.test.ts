import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { renderFoundationAppearance } from '../src/client/mapEditor';

const assets = ['deck', 'platform', 'stairs', 'ramp'].map((slot): MapAsset => ({
  id: 'asset-' + slot, name: slot, tags: ['slot:' + slot], prompt: slot, mode: 'voxel',
  createdAt: 1, updatedAt: 1,
  modelJson: { nodes: [{ id: slot, mesh: { type: 'box', params: { width: 1, height: 1, depth: 2 } } }] },
  colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
}));

it('chooses the foundation top before the support and never auto-skins paths or off-axis flights', () => {
  const plan = executeMapCodePlan(`function plan(api) {
    api.foundation({name:'楼梯',top:'steps',position:[-12,0,0],rotationY:1.2});
    api.foundation({name:'架空斜坡',top:'slope',support:'deck',position:[-6,3,0]});
    api.foundation({name:'实心台',position:[0,0,0]});
    api.foundation({name:'夹层',support:'deck',position:[6,3,0]});
    api.foundation({name:'侧梯',top:'steps',slopeDirection:1.57,position:[12,0,0]});
    api.foundation({name:'反坡',top:'slope',slopeDirection:3.14,position:[-6,0,8]});
    api.foundation({name:'栈道',shape:'path',support:'deck',points:[[-2,0],[2,0]],position:[6,2,8]});
  }`, createEmptyMap('结构外观', 'skins', [36, 16, 36]), assets);
  const ids = Object.fromEntries(plan.operations.flatMap(op => op.type === 'object.add'
    ? [[op.object.name, op.object.assetId ?? null]] : []));
  expect(ids).toMatchObject({
    楼梯: 'asset-stairs', 架空斜坡: 'asset-ramp', 实心台: 'asset-platform', 夹层: 'asset-deck',
    侧梯: null, 反坡: null, 栈道: null
  });
});

it.each([
  { shape: 'rounded-rectangle', top: 'steps', slopeDirection: Math.PI / 2, hint: '坡向' },
  { shape: 'path', top: 'level', points: [[-2, 0], [2, 0]], hint: '路径' }
])('retains a legacy $shape binding and reset without offering incompatible assets', spec => {
  const foundation = normalizeMapFoundation(spec)!;
  const before = structuredClone(foundation);
  const html = renderFoundationAppearance(foundation, assets[1], [], assets);
  expect(html).toContain(spec.hint);
  expect(html).toContain('value="asset-platform" selected');
  expect(html).toContain('data-reset-foundation-appearance');
  expect(html).not.toContain('当前资产库');
  expect(html).not.toContain('asset-stairs');
  expect(foundation).toEqual(before);
});

it('offers a compatible stair appearance for a full turn in the editor', () => {
  const foundation = normalizeMapFoundation({ shape: 'rounded-rectangle', top: 'steps' })!;
  foundation.slopeDirection = 2 * Math.PI;
  const html = renderFoundationAppearance(foundation, undefined, [], assets);
  expect(html).toContain('asset-stairs');
  expect(html).not.toContain('asset-platform');
});
