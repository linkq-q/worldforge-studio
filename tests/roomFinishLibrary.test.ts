import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap } from '../src/shared/map';
import { activeInteriorSurfaceFinish, normalizeInteriorArtDirection } from '../src/shared/interiorArtDirection';
import { finishCollections, roomFinish, roomLook, roomLookBrief } from '../src/shared/roomFinishLibrary';
import { manduckIndoorLighting } from '../src/server/manduckRoomFinish';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

const hall = () => createEmptyMap('新展览', 'test', [60, 13.5, 28.32], 'voxel', 'indoor', [60, 13.5, 28.32]);
describe('editable finish library', () => {
  it('lists coordinated lighting, feature walls and floors at actual repeat sizes', () => {
    const entries = finishCollections.flatMap((g) => g.looks);
    expect(entries.length).toBeGreaterThanOrEqual(50);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect(new Set(entries.flatMap((e) => [e.wall.id, e.floor.id])).size).toBe(entries.length * 2);
    for (const e of entries)
      for (const s of [e.wall, e.floor]) {
        expect(s.palette.every((c) => /^#[a-f0-9]{6}$/i.test(c))).toBe(true);
        expect(s.scale).toBeGreaterThanOrEqual(0.25);
        expect(s.scale).toBeLessThanOrEqual(3);
        expect(roomFinish(s.id)).toEqual(s);
      }
    expect(roomFinish('toString')).toBeUndefined();
    expect(roomLook('__proto__')).toBeUndefined();
    expect(roomLookBrief(123)).toEqual(roomLookBrief(123));
    expect(roomLookBrief(123)).not.toEqual(roomLookBrief(456));
    const brief = roomLookBrief(123);
    for (const e of entries) expect(brief).toContain(e.id + '=' + e.label);
    expect(brief.length).toBeLessThan(1000);
  });
  it('keeps the room preset in the first transaction even for familiar venue names, including save and reload', () => {
    const m = hall();
    const result = executeMapCodePlan(
      `function plan(api){
    api.roomFinishes({look:"bay"});
    api.opening({id:"sky",wall:'north',kind:'window',bottom:4,offset:2,width:5,height:3});
    api.foundation({position:[-9,0],width:2,depth:3,height:1});
  }`,
      m,
      [],
      {
        promptMode: 'main',
        scope: 'scene',
        legacyApis: false,
        requestMode: 'generate',
        levelDesign: '室内',
        manduckIntent: '展览',
        mode: 'final'
      }
    );
    const saved = normalizeMap(JSON.parse(JSON.stringify(applyMapOperations(m, result.operations))));
    const f = saved.interiorArtDirection!;
    expect(f.surfaces.north.materialId).toBe(roomLook('bay')!.wall.id);
    expect(f.surfaces.floor.materialId).toBe(roomLook('bay')!.floor.id);
    expect(f.surfaces.west.palette).toEqual(f.surfaces.north.palette);
    expect(f.finishSettings.uniformWalls).toBe(true);
    expect(saved.lighting).toMatchObject({ indoorPreset: 'clean-daylight', indoorDaylight: true });
    expect(saved.renderSchemeId).toBeNull();
    expect(activeInteriorSurfaceFinish(f, 'floor')?.palette[0]).toBe('#91b3b7');
    expect(m.interiorArtDirection).toBeFalsy();
  });
  it('uses existing protections and rejects unsuitable swatches', () => {
    const m = hall(),
      s = roomLook('bay')!.wall;
    expect(manduckIndoorLighting({ ...m, confirmedAt: 123 }, '房间', [], 'bay')).toEqual([]);
    expect(manduckIndoorLighting(m, '保留原有墙纸和灯光', [], 'bay')).toEqual([]);
    const f = normalizeInteriorArtDirection({
      surfaces: { north: { materialId: s.id }, floor: { materialId: s.id } },
      finishSettings: { uniformWalls: false }
    })!;
    expect(f.surfaces.north.materialId).toBe(s.id);
    expect(f.surfaces.floor.materialId).toBeUndefined();
    expect(f.surfaces.north.palette).toEqual(s.palette);
    const bad = normalizeInteriorArtDirection({ surfaces: { floor: { materialId: 'finish-invented' } } })!;
    expect(bad.surfaces.floor.materialId).toBeUndefined();
    expect(manduckIndoorLighting(m, '新展览', [], 'not-a-look')).toEqual(manduckIndoorLighting(m, '新展览', []));
  });
});
