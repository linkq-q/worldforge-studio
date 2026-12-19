import { expect, it } from 'vitest';
import { createEmptyMap, createMapObject, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { isSpawnPositionSafe } from '../src/shared/mapSpawnSafety';
import { manduckDraft } from '../src/server/manduckDraft';

function terrace() {
  const map = createEmptyMap('新草稿', 'test', [60,16,60], 'voxel', 'outdoor');
  map.terrain.style = 'terrace';
  map.terrain.heights.fill(0);
  map.spawnPoints = [[0,0,0]];
  map.playerHeight = 1.8;
  map.playerRadius = .45;
  return map;
}

it('persists the sampled terrace elevation in the template instead of relying on the viewer to lift a buried spawn', () => {
  const map = terrace();
  const draft = manduckDraft(map, '策划请求未能连接到生成服务');
  const placed = applyMapOperations(map, draft.operations);
  const y = sampleTerrainHeight(placed,0,0);
  expect(y).toBeCloseTo(.5);
  expect(placed.spawnPoints).toEqual([[0,y,0]]);
  expect(placed.objects).toHaveLength(16);
  expect(isSpawnPositionSafe(placed,0,0,y)).toBe(true);
  expect(map.spawnPoints).toEqual([[0,0,0]]);
});

it('leaves existing, explicitly positioned and multi-spawn scenes untouched', () => {
  const plans = [
    {...terrace(), objects:[createMapObject('已布置')]},
    {...terrace(), confirmedAt:123},
    {...terrace(), spawnPoints:[[3,0,2]] as [number,number,number][]},
    {...terrace(), spawnPoints:[[0,2,0]] as [number,number,number][]},
    {...terrace(), spawnPoints:[[0,0,0],[6,0,8]] as [number,number,number][]},
    createEmptyMap('室内','room',[24,6,18],'voxel','indoor'),
    createEmptyMap('平地','test',[24,6,18],'voxel','outdoor')
  ];
  for (const plan of plans) {
    const draft = manduckDraft(plan, '测试');
    expect(draft.operations.some(op=>op.type==='reference.set')).toBe(false);
  }
});
