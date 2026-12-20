import { expect, it } from 'vitest';
import { createEmptyMap, buildRoomShellSegments, getMapObjectVisualAabbs } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { manduckProps } from '../src/server/manduckProps';

const assets = manduckProps(true);
const size: [number, number, number] = [42, 9, 24];
function scene(props: string, wall = 'north') {
  const m = createEmptyMap('hall', 'spec', size, 'voxel', 'indoor', size);
  m.room!.cuts = [{ corner: 'nw', x: 5, z: 4, kind: 'chamfer' }];
  const levelDesign = JSON.stringify({
    idea: 'test',
    zones: [
      ['z', '接待', [-10, 0, 21, 24], 0, [6, 4, 0], 20],
      ['w', '后台', [11, 0, 20, 24], 0, [6, 4, 0], 21]
    ],
    watch: [12, 0, 5],
    routes: [
      ['front', 'fast', 'z', 'w'],
      ['back', 'hide', 'z', 'w']
    ]
  });
  const src = `function plan(api){
   api.hang({zone:'z',wall:'${wall}',assetId:'${props}',count:2});
   api.opening({id:'gap',kind:'door',wall:'north',offset:-10,bottom:0,width:4,height:5});
   api.place({assetId:'@da710206',position:[-1,0,3]});
 }`;
  const result = executeMapCodePlan(src, m, assets, {
    levelDesign,
    manduckIntent: '会场',
    promptMode: 'main',
    scope: 'scene',
    requestMode: 'generate',
    legacyApis: false
  });
  return applyMapOperations({ ...m, assets }, result.operations);
}
it('hangs a coherent pair in the chosen zone, on complete actual wall panels away from a later doorway and a corner cut', () => {
  const m = scene('@da710501'),
    shell = buildRoomShellSegments(m);
  const hung = m.objects.filter((o) => o.assetId?.includes('da710501'));
  expect(hung).toHaveLength(2);
  for (const o of hung) {
    expect(o.designGroupId).toBe('z');
    expect(o.transform.rotation[1]).toBeCloseTo(0);
    const b = getMapObjectVisualAabbs(m).find((b) => b.objectId === o.id)!;
    expect(b.min[1]).toBeGreaterThanOrEqual(2);
    expect(b.max[0]).toBeLessThan(1);
    expect(b.min[2]).toBeCloseTo(-12 + m.room!.wallThickness + 0.015);
    expect(
      shell.some(
        (s) => s.surface === 'north' && b.min[0] > s.uMin && b.max[0] < s.uMax && b.min[1] > s.yMin && b.max[1] < s.yMax
      )
    ).toBe(true);
    expect(Math.abs(o.transform.position[0] + 10)).toBeGreaterThan(2);
    expect(o.dressing).toBeUndefined();
  }
  expect(Math.abs(hung[1].transform.position[0] - hung[0].transform.position[0])).toBeGreaterThan(4);
});
it('does not project a wall accent across the room or hang a floor bin as a fallback', () => {
  expect(scene('@da710501', 'east').objects.some((o) => o.assetId?.includes('da710501'))).toBe(false);
  expect(scene('@da710102').objects.some((o) => o.assetId?.includes('da710102'))).toBe(false);
});

it('uses the visible silhouette of a tall display, even if only its base collides', () => {
  const m = createEmptyMap('hall', 'spec', size, 'voxel', 'indoor', size);
  const levelDesign = JSON.stringify({
    idea: '背景墙',
    zones: [
      ['z', '主厅', [-10, 0, 21, 24], 0, [8, 4, 1], 22],
      ['w', '侧厅', [11, 0, 20, 24], 0, [8, 3, 0], 22]
    ],
    routes: [
      ['front', 'fast', 'z', 'w'],
      ['back', 'hide', 'w', 'z']
    ],
    watch: [11, 0, 5]
  });
  const screen = {
    ...assets[0],
    name: '舞台背板',
    id: 'screen',
    tags: ['role-screen'],
    libraryMetadata: undefined,
    modelJson: { nodes: [{ id: 'panel', mesh: { type: 'box', params: { width: 11, height: 7, depth: 2 } } }] },
    colliderPlan: {
      ...assets[0].colliderPlan,
      boxes: [
        {
          min: [-0.1, 0, -0.1] as [number, number, number],
          max: [0.1, 0.25, 0.1] as [number, number, number],
          sourceNodeId: 'panel'
        }
      ]
    }
  };
  const models = [screen, ...assets];
  const code =
    "function plan(api){api.hang({zone:'z',wall:'north',assetId:'@da710501'});api.place({assetId:'screen',position:[-10,0,-10.72]})}";
  const result = executeMapCodePlan(code, m, models, {
    levelDesign,
    manduckIntent: '主厅',
    promptMode: 'main',
    scope: 'scene',
    requestMode: 'generate',
    legacyApis: false
  });
  const out = applyMapOperations({ ...m, assets: models }, result.operations);
  const hung = out.objects.find((o) => o.assetId?.includes('da710501'))!;
  expect(hung).toBeDefined();
  expect(Math.abs(hung.transform.position[0] + 10)).toBeGreaterThan(5.5);
});
