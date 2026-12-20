import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { findCompanionSite } from '../src/server/manduckLoose';

function mock(id: string, width: number, height: number, depth: number): MapAsset {
  return {
    id,
    name: id,
    prompt: id,
    mode: 'voxel',
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    modelJson: {
      nodes: [{ id, transform: { pos: [0, height / 2, 0] }, mesh: { type: 'box', params: { width, height, depth } } }]
    },
    colliderPlan: { version: 1, sourceMeshCount: 1, candidateCount: 1, boxes: [], fallbackUsed: false }
  };
}

const room = createEmptyMap('展览', 'test', [30, 9, 24], 'voxel', 'indoor', [30, 9, 24]);
const host = { x: 3, z: -4, dx: 2, dz: 1 };
const size = { dx: 0.4, dz: 0.3 };
const zone = {
  id: 'nw',
  name: '装运台',
  x: 3,
  y: 0,
  z: -4,
  width: 9,
  depth: 6,
  target: [2, 1, 0] as [number, number, number],
  cover: 0.13
};
it('sits by the host without searching the rest of a full zone or the far side of a door', () => {
  const a = findCompanionSite(room, host, size, 1, [host], [-8, 8], zone)!;
  expect(a).toHaveLength(2);
  const b = findCompanionSite(room, host, size, 1, [host], a, zone)!;
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(1.3);
  expect(findCompanionSite(room, host, size, 1, [host, { ...host, dx: 3.5, dz: 2.5 }])).toBeUndefined();
  expect(findCompanionSite(room, host, size, 1, [host], undefined, { ...zone, width: 4, depth: 2 })).toBeUndefined();
});
function place(roomY = 0) {
  const models = [
    mock('asset-counter', 1, 2, 2),
    mock('asset-can', 0.55, 1, 0.45),
    mock('asset-tin', 0.65, 0.4, 0.35),
    mock('asset-truck', 5, 3, 3)
  ];
  const result = executeMapCodePlan(
    `function plan(api){
    const hostId=api.place({assetId:"asset-counter",position:[4,${roomY},-2],dimensions:[6,2,2],rotationY:Math.PI/2});
    api.dress({where:"beside",hostId,items:[{assetId:"asset-can"},{assetId:"asset-tin"},{assetId:"asset-truck"}]});
  }`,
    room,
    models,
    {
      mode: 'final',
      promptMode: 'main',
      scope: 'scene',
      legacyApis: false,
      requestMode: 'generate',
      spatialPolicy: 'diagnose',
      manduckIntent: '展厅'
    }
  );
  return { items: applyMapOperations(room, result.operations).objects, issues: result.diagnostics };
}
it('places independent, reachable props around a rotated fitted object only at ground level', () => {
  const { items, issues } = place();
  expect(items.map((o) => o.assetId)).toEqual(['asset-counter', 'asset-can', 'asset-tin']);
  for (const obj of items.slice(1)) {
    const [x, y, z] = obj.transform.position;
    expect(y).toEqual(0);
    expect(obj.parentId).toBeNull();
    const gap = Math.max(Math.abs(x - 4) - 1, Math.abs(z + 2) - 3);
    expect(gap).toBeGreaterThan(0.34);
    expect(gap).toBeLessThan(0.9);
  }
  expect(issues?.some((i) => i.message.includes('贴边'))).toBe(true);
  expect(place(4).items).toHaveLength(1);
});
