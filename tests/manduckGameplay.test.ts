import { describe, expect, it } from 'vitest';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { formatManduckGameplay, measureManduckGameplay } from '../src/shared/manduckGameplay';
import type { Vec3 } from '../src/shared/protocol';

describe('Manduck eye-level and disguise evidence', () => {
  it('distinguishes low and tall greyboxes at identical coverage without changing the preview', () => {
    const map = createEmptyMap('农庄', 'farm', [60, 16, 60]);
    map.spawnPoints = [[0, 0, 0]];
    const shed = createMapObject('棚', 'code-asset://shed/0');
    shed.transform.position = [0, 0, 6];
    map.objects = [shed];
    const dimensions = new Map<string, Vec3>([[shed.assetId!, [8, 3, 2]]]);
    const tall = measureManduckGameplay(map, dimensions)!;
    expect(tall.spawn?.meanMeters).toBeLessThan(measureManduckGameplay(map)!.spawn!.meanMeters);
    expect(shed.transform.size).toEqual([1, 1, 1]);
    expect(measureManduckGameplay(map, dimensions, new Set([shed.id]))).toEqual(measureManduckGameplay(map));
    shed.transform.size = [8, 0.5, 2];
    expect(measureManduckGameplay(map, dimensions)).toEqual(measureManduckGameplay(map));
    expect(formatManduckGameplay(tall)).toContain('眼高');
  });

  it('uses the actual replay collider and counts nearby visible peers, independent of object order', () => {
    const map = createEmptyMap('宿舍', 'room', [26, 5.2, 18], 'voxel', 'indoor');
    map.spawnPoints = [[0, 0, 0]];
    map.objects = [2, 4, -10, -9].map((x, i) => {
      const prop = createMapObject('柜子', 'cabinet');
      prop.visible = i !== 3;
      prop.transform.position = [x, 0, 0];
      return prop;
    });
    const low = measureManduckGameplay(map)!;
    map.assets = [{
      name: '柜子', id: 'cabinet', prompt: '', modelJson: {}, mode: 'voxel', createdAt: 1, updatedAt: 1,
      colliderPlan: { version: 1, boxes: [{ min: [-0.5, 0, -1], max: [0.5, 2, 1] }],
        sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
    }];
    const result = measureManduckGameplay(map)!;
    expect(result.spawn!.meanMeters).toBeLessThan(low.spawn!.meanMeters);
    expect(result.nearbySameAsset).toBe(2);
    expect(result.visibleModels).toBe(3);
    map.objects.reverse();
    expect(measureManduckGameplay(map)).toEqual(result);
    map.spawnPoints = [[2, 0, 0]];
    expect(measureManduckGameplay(map)?.spawn).toBeNull();
  });
});
