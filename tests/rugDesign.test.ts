import { it, expect } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { applyRugPreset, duckWeave, rugDimensions, rugLayouts, rugPresets } from '../src/shared/rugDesign';
import { normalizeInteriorArtDirection, type ProceduralRug } from '../src/shared/interiorArtDirection';
import { renderInteriorFinishPanel } from '../src/client/interiorFinishPanel';

const base: ProceduralRug = {
  id: 'asset-free',
  shape: 'runner',
  seed: 417,
  center: [0, 0],
  rotation: 90,
  size: [0.3, 0.12],
  palette: ['#ffffff', '#888888'],
  pattern: 'woven'
};
function room() {
  return createEmptyMap('长厅', 'long', [60, 13.5, 28.32], 'voxel', 'indoor', [60, 13.5, 28.32]);
}
function restore(rug: ProceduralRug) {
  return normalizeInteriorArtDirection({ rugs: [rug] })!.rugs[0];
}
it('leaves old fraction sizing intact while fitting templates in actual metres', () => {
  const m = room();
  const r = restore(base);
  expect(r.units).toBeUndefined();
  expect(rugDimensions(r, m.room!)[0]).toBeCloseTo(25.2);
  expect(rugDimensions(r, m.room!)[1]).toBeCloseTo(4.75776);
  for (const [i, template] of rugPresets.entries()) {
    const rug = restore(base);
    applyRugPreset(rug, i);
    expect(restore(rug)).toMatchObject({ ...template.rug, id: base.id, center: [0, 0], units: 'm', rotation: 90 });
    expect(rugDimensions(rug, m.room!)).toEqual(template.rug.size);
  }
});
it('round trips the cut-out shape and the independently painted motif, keeping bad saves bounded', () => {
  for (const { cells } of rugLayouts) expect(cells).toMatch(/^[01]{64}$/);
  const pixels = '3' + duckWeave.slice(1);
  const rug = restore({ ...base, pixels, tiles: rugLayouts[1].cells, pattern: 'pixels' });
  expect(rug).toMatchObject({ pixels, tiles: rugLayouts[1].cells });
  expect(restore({ ...rug, pixels: '0'.repeat(65) }).pixels).toBeUndefined();
  expect(restore({ ...rug, tiles: '0'.repeat(64) }).tiles).toBeUndefined();
  expect(restore({ ...rug, tiles: 'x'.repeat(64) }).tiles).toBeUndefined();
  const m = room();
  m.interiorArtDirection = normalizeInteriorArtDirection({ rugs: [rug] });
  const html = renderInteriorFinishPanel(m, true);
  expect(html.match(/data-rug-cell=/g)).toHaveLength(64);
  expect(html.match(/data-rug-preset=/g)).toHaveLength(rugPresets.length);
  expect(html).toContain('像素画');
});
