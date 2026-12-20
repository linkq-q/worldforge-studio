import { describe, expect, it } from 'vitest';
import { mapCreationSize } from '../src/client/mapCreationSize';
import { createEmptyMap, MAP_SIZE_PRESETS, superMapSizeFromMediumCount } from '../src/shared/map';

describe('new map size controls', () => {
  it('uses the farm footprint for a new Manduck outdoor map', () => {
    const { preset, size } = mapCreationSize('manduck', 'outdoor');
    expect(preset).toBe('manduck');
    expect(size).toEqual([60, 16, 60]);
    expect(createEmptyMap('农场', 'farm', size).box.size).toEqual(size);
  });

  it('preserves the workshop box and exact room depth through normalization', () => {
    const { size, roomSize } = mapCreationSize('manduck', 'indoor');
    const map = createEmptyMap('工坊', 'room', size, 'voxel', 'indoor', roomSize);
    expect(map.box.size).toEqual([60, 13.5, 28.32]);
    expect(map.room?.size).toEqual(map.box.size);
  });

  it('retains the original generic and mixed defaults', () => {
    expect(mapCreationSize('generic', 'outdoor').size).toEqual([96, 16, 96]);
    expect(mapCreationSize('generic', 'indoor').size).toEqual([10, 3, 8]);
    expect(mapCreationSize('manduck', 'mixed')).toMatchObject({
      preset: 'medium', size: [96, 16, 96], roomSize: [10, 3, 8]
    });
  });

  it('honors manual choices without changing the shared preset indices', () => {
    expect(mapCreationSize('manduck', 'outdoor', { preset: 'large' }).size).toEqual([192, 24, 192]);
    expect(mapCreationSize('manduck', 'indoor', { roomSize: [47.5, 12.5, 28.32] }).size).toEqual([47.5, 12.5, 28.32]);
    expect(mapCreationSize('generic', 'mixed', { preset: 'super' }, 12).size).toEqual(superMapSizeFromMediumCount(12));
    expect(MAP_SIZE_PRESETS.map(p => p.key)).toEqual(['small', 'medium', 'large', 'super']);
  });
});
