import { describe, it, expect, vi } from 'vitest';
import * as model from '../src/server/modelApi';
import { runMapAgent } from '../src/server/mapAi';
import { createEmptyMap, normalizeMap, ROOM_WALLS } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { normalizeInteriorArtDirection } from '../src/shared/interiorArtDirection';
import { normalizeFinishChoice, roomLook, roomLookBrief } from '../src/shared/roomFinishLibrary';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { manduckIndoorLighting } from '../src/server/manduckRoomFinish';
import { renderRoomSurfaceFinishEditor, bindRoomSurfaceFinishEditor } from '../src/client/interiorFinishPanel';

const room = () => createEmptyMap('新场景', 'test', [60, 13.5, 28.32], 'voxel', 'indoor', [60, 13.5, 28.32]);
const program = (options: string) => `function plan(api){${options}
    api.foundation({name:'低展台',position:[-9,0],width:2,depth:3,height:1});
  }`;
const build = (m: ReturnType<typeof room>, pick: string, choice?: { look?: string; wall?: string; floor?: string }) => {
  const s = executeMapCodePlan(program(pick), m, [], {
    scope: 'scene',
    promptMode: 'main',
    levelDesign: '展览',
    manduckIntent: '布展',
    legacyApis: false,
    requestMode: 'generate',
    mode: 'final',
    roomFinishes: choice
  });
  return normalizeMap(JSON.parse(JSON.stringify(applyMapOperations(m, s.operations))));
};
const walls = (m: ReturnType<typeof room>) => ROOM_WALLS.map((k) => m.interiorArtDirection!.surfaces[k].materialId);
const expectPair = (m: ReturnType<typeof room>, w: string, f: string) => {
  expect(walls(m)).toEqual(Array(4).fill(roomLook(w)!.wall.id));
  expect(m.interiorArtDirection!.surfaces.floor.materialId).toBe(roomLook(f)!.floor.id);
  expect(m.interiorArtDirection!.finishSettings.uniformWalls).toBe(true);
};
function edit(m: ReturnType<typeof room>, surface: 'north' | 'floor', field: string, value: string) {
  const element = {
    dataset: { finishTarget: surface === 'north' ? 'wall' : 'floor', finishField: field },
    value,
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'change') cb();
    }
  };
  bindRoomSurfaceFinishEditor(
    { querySelector: () => null, querySelectorAll: () => [element] } as unknown as ParentNode,
    m,
    surface,
    { changed() {} }
  );
}
describe('wall and floor are independent choices', () => {
  it('retains compact keys only, filtering invalid choices before building a prompt', () => {
    expect(normalizeFinishChoice({ look: 'tea', floor: 'bay', wall: '__proto__', extra: 'x' })).toEqual({
      look: 'tea',
      floor: 'bay'
    });
    expect(normalizeFinishChoice({ look: 'no', wall: null, floor: 123 })).toBeUndefined();
    expect(roomLookBrief(1)).toContain('四面墙');
    expect(roomLookBrief(1)).toContain('wall');
    expect(roomLookBrief(1)).not.toContain('重点墙');
  });
  it('one kit gives the new room four matching walls, separate wall/floor keys override only those parts', () => {
    const m = build(room(), 'api.roomFinishes({look:"bay",floor:"tea"})');
    expectPair(m, 'bay', 'tea');
    expect(m.lighting.indoorPreset).toBe('clean-daylight');
    const manual = build(room(), 'api.roomFinishes({look:"bay",wall:"cedar",floor:"clay"})', {
      look: 'salon',
      floor: 'tea'
    });
    expectPair(manual, 'salon', 'tea');
    expect(manual.lighting.indoorPreset).toBe('gallery');
  });
  it('puts explicit individual picks ahead of the AI and preserves lighting including the sun', () => {
    const m = room(),
      initial = structuredClone(m.lighting);
    const a = build(m, 'api.roomFinishes({look:"tea"})', { wall: 'bay' });
    expectPair(a, 'bay', 'tea');
    expect(a.lighting).toEqual(initial);
    const b = build(m, 'api.roomFinishes({look:"tea"})', { floor: 'bay' });
    expectPair(b, 'tea', 'bay');
    expect(b.lighting).toEqual(initial);
    const c = build(m, '', { floor: 'oak', wall: 'mint' });
    expectPair(c, 'mint', 'oak');
    expect(c.lighting).toEqual(initial);
  });
  it('sends only known IDs and enforces the mix on the first pass even if the AI ignores it', async () => {
    const m = room();
    const chat = vi
      .spyOn(model, 'llmChat')
      .mockResolvedValueOnce('展览')
      .mockResolvedValueOnce(program('api.roomFinishes({look:"mint"})'));
    try {
      const result = await runMapAgent('室内', m, [], {
        gameplayProfile: 'manduck',
        codePromptMode: 'main',
        codeRevisionMode: 'first-pass',
        maxNewAssets: 0,
        roomFinishes: { look: 'salon', wall: 'bay', floor: 'tea' },
        createAsset: async () => {
          throw Error('not requested');
        }
      });
      expect(chat).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(chat.mock.calls[1][0])).toContain('用户已选择');
      expect(result.codePlan?.code).toBeTruthy();
      const first = applyMapOperations(m, result.operations);
      expectPair(first, 'bay', 'tea');
      expect(first.lighting.indoorPreset).toBe('gallery');
    } finally {
      chat.mockRestore();
    }
  });
  it('keeps user finishes intact on failed generation',async()=>{
    const m = room();
    edit(m,'north','look','bay');
    const initial=structuredClone(m);
    const chat=vi.spyOn(model,'llmChat').mockRejectedValue(new Error('chat_service_unreachable'));
    try {
      await expect(generateMapCodeSuggestion('图书馆',m,[],{gameplayProfile:'manduck',scope:'scene',
        promptMode:'main',revisionMode:'first-pass'})).rejects.toThrow('chat_service_unreachable');
      expect(m).toEqual(initial);
    } finally { chat.mockRestore(); }
  });
  it('manual kit, one face, whole room and independent floor survive reopening and keep existing lighting', () => {
    let m = room();
    expect(renderRoomSurfaceFinishEditor(m, 'north')).toContain('整套搭配');
    edit(m, 'north', 'look', 'bay');
    expectPair(m, 'bay', 'bay');
    const light = structuredClone(m.lighting);
    expect(light.indoorPreset).toBe('clean-daylight');
    edit(m, 'floor', 'recipe', 'room-floor-tea');
    expectPair(m, 'bay', 'tea');
    edit(m, 'north', 'recipe', 'room-wall-clay');
    expectPair(m, 'clay', 'tea');
    m.interiorArtDirection!.finishSettings.uniformWalls = false;
    edit(m, 'north', 'recipe', 'room-wall-bay');
    m = normalizeMap(JSON.parse(JSON.stringify(m)));
    expect(m.interiorArtDirection!.surfaces.north.materialId).toBe('room-wall-bay');
    expect(m.interiorArtDirection!.surfaces.east.materialId).toBe('room-wall-clay');
    expect(m.lighting).toEqual(light);
    edit(m, 'floor', 'look', 'tea');
    expectPair(m, 'tea', 'tea');
    expect(m.lighting).toEqual(light);
  });
  it('offers a standalone material before any kit, then recommends lights on the first kit only', () => {
    const m = room(), initial = structuredClone(m.lighting);
    expect(renderRoomSurfaceFinishEditor(m, 'north')).toContain('value="room-wall-bay"');
    expect(renderRoomSurfaceFinishEditor(m, 'floor')).toContain('value="room-floor-tea"');
    expect(m.interiorArtDirection).toBeNull();
    edit(m, 'north', 'recipe', 'room-wall-bay');
    expect(walls(m)).toEqual(Array(4).fill('room-wall-bay'));
    expect(m.interiorArtDirection!.finishSettings.floorEnabled).toBe(false);
    expect(m.lighting).toEqual(initial);
    edit(m, 'floor', 'recipe', 'room-floor-tea');
    expectPair(m, 'bay', 'tea');
    expect(m.interiorArtDirection!.finishSettings.floorEnabled).toBe(true);
    expect(m.lighting).toEqual(initial);
    edit(m, 'floor', 'look', 'salon');
    expect(m.lighting.indoorPreset).toBe('gallery');
    edit(m, 'north', 'look', 'bay');
    expect(m.lighting.indoorPreset).toBe('gallery');
  });

  it('keeps plain walls on a floor-only edit and leaves a manually aimed sun alone', () => {
    const m = room();
    m.lighting.sunPosition = [3, 12, 1];
    const before = structuredClone(m.lighting);
    edit(m, 'floor', 'recipe', 'room-floor-tea');
    expect(m.interiorArtDirection!.finishSettings.wallsEnabled).toBe(false);
    expect(m.lighting).toEqual(before);
    edit(m, 'north', 'recipe', 'room-wall-bay');
    expectPair(m, 'bay', 'tea');
    expect(m.interiorArtDirection!.finishSettings.wallsEnabled).toBe(true);
    edit(m, 'north', 'look', 'salon');
    expect(m.lighting).toEqual(before);
    const fresh = room();
    fresh.lighting.sunPosition = [3, 12, 1];
    expect(build(fresh, '', { look: 'salon' }).lighting).toEqual(before);
  });

  it('can start with a single feature wall, including after choosing only a floor', () => {
    for (const floorFirst of [false, true]) {
      const m = room();
      const before = structuredClone(m.lighting);
      if (floorFirst) edit(m, 'floor', 'recipe', 'room-floor-tea');
      expect(renderRoomSurfaceFinishEditor(m, 'north')).toContain('data-selected-wall-scope');
      const scope = { value: 'surface', addEventListener: (_: string, cb: (e: unknown) => void) => cb({ target: scope }) };
      const pick = {
        dataset: { finishTarget: 'wall', finishField: 'recipe' },
        value: 'room-wall-bay',
        addEventListener: (_: string, cb: () => void) => cb()
      };
      const host = { querySelector: () => scope, querySelectorAll: () => [pick] } as unknown as ParentNode;
      bindRoomSurfaceFinishEditor(host, m, 'north', { changed() {} });
      const saved = normalizeMap(JSON.parse(JSON.stringify(m)));
      const art = saved.interiorArtDirection!;
      expect(art.finishSettings.wallsEnabled).toBe(true);
      expect(art.finishSettings.uniformWalls).toBe(false);
      expect(art.finishSettings.floorEnabled).toBe(floorFirst);
      if (floorFirst) expect(art.surfaces.floor.materialId).toBe('room-floor-tea');
      expect(art.surfaces.north.materialId).toBe('room-wall-bay');
      for (const side of ['south', 'east', 'west', 'ceiling'] as const) {
        expect(art.surfaces[side].materialId).toBeUndefined();
        expect(art.surfaces[side].palette[0]).toBe(m.box.colors[side]);
      }
      expect(saved.lighting).toEqual(before);
    }
  });

  it('leaves a previously saved accent wall and user locks intact', () => {
    const m = room();
    m.interiorArtDirection = normalizeInteriorArtDirection({
      surfaces: { north: { materialId: 'room-wall-tea' }, east: { materialId: 'room-wall-lining-bay' } },
      finishSettings: { uniformWalls: false, locked: ['walls'] }
    });
    const old = normalizeMap(JSON.parse(JSON.stringify(m)));
    expect(old.interiorArtDirection!.surfaces.east.materialId).toBe('room-wall-lining-bay');
    expect(manduckIndoorLighting(old, '', [], 'bay')).toEqual([]);
  });
});
