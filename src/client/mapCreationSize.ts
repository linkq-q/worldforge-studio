import { MAP_SIZE_PRESETS, superMapSizeFromMediumCount, type MapSceneMode, type MapSizePresetKey } from '../shared/map';
import type { Vec3 } from '../shared/protocol';

export interface MapCreationChoice {
  preset?: MapSizePresetKey | 'manduck';
  roomSize?: Vec3;
}

// The farm and workshop sizes apply only to new maps. The shared terrain presets are indexed by other editors.
export function mapCreationSize(
  profile: 'manduck' | 'generic',
  mode: MapSceneMode,
  choice: MapCreationChoice = {},
  mediumCount = 16
) {
  const preset = choice.preset ?? (profile === 'manduck' && mode === 'outdoor' ? 'manduck' : 'medium');
  const roomSize: Vec3 = choice.roomSize ? [...choice.roomSize]
    : profile === 'manduck' && mode === 'indoor' ? [60, 13.5, 28.32] : [10, 3, 8];
  const size: Vec3 = mode === 'indoor' ? [...roomSize]
    : preset === 'manduck' ? [60, 16, 60]
    : preset === 'super' ? superMapSizeFromMediumCount(mediumCount)
    : (MAP_SIZE_PRESETS.find(item => item.key === preset) ?? MAP_SIZE_PRESETS[1]).size;
  return { preset, roomSize, size };
}
