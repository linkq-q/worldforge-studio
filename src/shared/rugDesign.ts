import type { ProceduralRug } from './interiorArtDirection';
import type { MapRoom } from './map';

export const rugSide = 8;
export const fullCloth = '1'.repeat(rugSide * rugSide);
export const rugLayouts = [
  { label: '整块', cells: fullCloth },
  { label: '转角', cells: '00011000'.repeat(3) + '00011111'.repeat(2) + '00000000'.repeat(3) },
  { label: '工字', cells: '11111111'.repeat(2) + '00011000'.repeat(4) + '11111111'.repeat(2) },
  { label: '十字', cells: '00011000'.repeat(3) + '11111111'.repeat(2) + '00011000'.repeat(3) }
];
export const duckWeave = [
  '00000000',
  '00022200',
  '00021200',
  '00022330',
  '22022000',
  '02222200',
  '00222000',
  '00000000'
].join('');
export const rugPresets: {
  label: string;
  rug: Pick<ProceduralRug, 'pattern' | 'palette' | 'size' | 'shape' | 'tiles' | 'pixels'>;
}[] = [
  {
    label: '礼堂红毯',
    rug: { pattern: 'ribbon', shape: 'runner', size: [12, 1.95], palette: ['#973039', '#681f32', '#e7c179'] }
  },
  {
    label: '青松长廊',
    rug: { pattern: 'ribbon', shape: 'runner', size: [10, 2.3], palette: ['#22615b', '#143e44', '#e6ba72'] }
  },
  {
    label: '杏金方毯',
    rug: { pattern: 'inlay', shape: 'rectangle', size: [6, 6], palette: ['#67483e', '#b5683d', '#f0d293'] }
  },
  {
    label: '星盘圆毯',
    rug: { pattern: 'compass', shape: 'round', size: [5, 5], palette: ['#25465f', '#bf894d', '#eee1b6'] }
  },
  {
    label: '拼块转角',
    rug: {
      pattern: 'patchwork',
      shape: 'rectangle',
      size: [9, 9],
      palette: ['#364768', '#334260', '#ecc680'],
      tiles: rugLayouts[1].cells
    }
  },
  {
    label: '像素小鸭',
    rug: {
      pattern: 'pixels',
      shape: 'rectangle',
      size: [4, 4],
      palette: ['#355356', '#192735', '#ffe283', '#f47c40'],
      pixels: duckWeave
    }
  }
];

export function applyRugPreset(rug: ProceduralRug, index: number) {
  const preset = rugPresets[index];
  if (!preset) return;
  delete rug.materialId;
  delete rug.tiles;
  delete rug.pixels;
  Object.assign(rug, structuredClone(preset.rug), { units: 'm' });
}

export function rugDimensions(rug: ProceduralRug, room: MapRoom): [number, number] {
  if (rug.units === 'm') {
    const limits = [room.size[0], room.size[2]].map((span, i) =>
      Math.max(0.05, span * (1 - Math.abs(rug.center[i])) - room.wallThickness * 2)
    );
    if (rug.rotation === 90) limits.reverse();
    return [Math.min(rug.size[0], limits[0]), Math.min(rug.size[1], limits[1])];
  }
  return [0, 2].map((axis, index) =>
    Math.min(Math.max(0.4, room.size[axis] - room.wallThickness * 4) * 0.94, room.size[axis] * rug.size[index] * 1.4)
  ) as [number, number];
}
