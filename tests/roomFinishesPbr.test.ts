import { describe, expect, it } from 'vitest';
import {
  finishCollections,
  finishRecipe,
  roomLook,
  roomLookBrief,
  roomFinish,
  roomFinishColors,
  roomFinishStyle,
  recolorFinish
} from '../src/shared/roomFinishLibrary';
import { activeInteriorSurfaceFinish, normalizeInteriorArtDirection } from '../src/shared/interiorArtDirection';
import { createEmptyMap, normalizeMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { manduckIndoorLighting } from '../src/server/manduckRoomFinish';
import { renderRoomSurfaceFinishEditor, bindRoomSurfaceFinishEditor } from '../src/client/interiorFinishPanel';
import { roomMaterialMaps } from '../src/client/roomFinishRelief';

const make = () => {
  const room = createEmptyMap('墙地质感', 'test', [60, 13.5, 28.32], 'voxel', 'indoor', [60, 13.5, 28.32]);
  return applyMapOperations(room, manduckIndoorLighting(room, '', [], 'bay'));
};
describe('reusable architectural finishes', () => {
  it('offers only non-figurative walls and edited side walls', () => {
    const items = finishCollections.flatMap((g) => g.looks);
    expect(roomLookBrief(23)).not.toMatch(/团花|星环|马戏|蜜桃乐园|电波舞台|孔雀歌舞|柠檬汽水|菱格|纹章/);
    expect(
      items.some((r) =>
        ['medal', 'star', 'lotus', 'scales', 'orbit', 'willow', 'sprig', 'diamond'].includes(r.wall.pattern)
      )
    ).toBe(false);
    const m = make();
    const f = m.interiorArtDirection!;
    for (const key of ['north', 'south', 'east', 'west', 'floor'] as const)
      expect(roomFinish(f.surfaces[key].materialId)?.surface).toBe(key === 'floor' ? 'floor' : 'wall');
  });
  it('links all colour channels and preserves independent surface and user choices through a round trip', () => {
    const m = make(),
      before = structuredClone(m);
    for (const key of ['north', 'floor'] as const) {
      let saves = 0;
      const target = key === 'north' ? 'wall' : 'floor';
      function change(field: string, value: string, index?: number) {
        const listeners = new Map<string, () => void>();
        const el = {
          dataset: { finishTarget: target, finishField: field, finishIndex: '' + index },
          value,
          addEventListener: (e: string, callback: () => void) => listeners.set(e, callback)
        };
        bindRoomSurfaceFinishEditor(
          { querySelector: () => null, querySelectorAll: () => [el] } as unknown as ParentNode,
          m,
          key,
          {
            changed() {
              saves++;
            }
          }
        );
        listeners.get('change')!();
      }
      expect(renderRoomSurfaceFinishEditor(m, key)).toContain('表面质感');
      change('palette', '#9e6b48', 0);
      const f = m.interiorArtDirection!.surfaces[key];
      expect(f.palette[0]).toBe('#9e6b48');
      for (const i of [1, 2]) expect(f.palette[i]).not.toBe(before.interiorArtDirection!.surfaces[key].palette[i]);
      change('palette', '#6f4038', 1);
      change('finishStyle', 'glaze');
      change('relief', '0.42');
      const saved = normalizeMap(JSON.parse(JSON.stringify(m)));
      expect(saved.interiorArtDirection!.surfaces[key]).toMatchObject({
        palette: ['#9e6b48', '#6f4038', f.palette[2]],
        finishStyle: 'glaze',
        relief: 0.42
      });
      expect(saved.interiorArtDirection!.finishSettings.locked).toContain(key === 'north' ? 'walls' : 'floor');
      expect(saves).toBe(4);
    }
    expect(m.interiorArtDirection!.surfaces.east.palette).toEqual(m.interiorArtDirection!.surfaces.north.palette);
  });
  it('restores each of the supporting wall colours with one action after saving', () => {
    let room = make();
    expect(renderRoomSurfaceFinishEditor(room, 'floor')).toContain('篮编拼木 · 松烟镶板');
    const original = room.interiorArtDirection!.surfaces.west.palette;
    function press(field: string) {
      const events = new Map<string, () => void>();
      const button = {
        dataset: { finishTarget: 'wall', finishField: field, finishIndex: '0' },
        tagName: 'BUTTON',
        value: '#753b43',
        addEventListener: (evt: string, callback: () => void) => events.set(evt, callback)
      };
      bindRoomSurfaceFinishEditor(
        { querySelector: () => null, querySelectorAll: () => [button] } as unknown as ParentNode,
        room,
        'west',
        { changed() {} }
      );
      events.get('click')!();
      room = normalizeMap(JSON.parse(JSON.stringify(room)));
    }
    press('palette');
    expect(room.interiorArtDirection!.surfaces.west.palette[0]).toBe('#753b43');
    press('original');
    expect(room.interiorArtDirection!.surfaces.west.palette).toEqual(original);
  });
  it('keeps the base colour, handles extremes, and never edits reusable source colours', () => {
    for (const { looks } of finishCollections)
      for (const { wall, floor } of looks)
        for (const s of [wall, floor]) {
          const f = { ...finishRecipe(s), rotation: 0 as const, seed: 1 };
          const old = structuredClone(s);
          for (const color of ['#000000', '#ffffff', '#007b9e', ...roomFinishColors.map((c) => c[1])]) {
            const p = recolorFinish(f, color);
            expect(p[0]).toBe(color);
            expect(new Set(p).size).toBe(3);
            expect(p.every((c) => /^#[a-f0-9]{6}$/i.test(c))).toBe(true);
          }
          expect(s).toEqual(old);
        }
  });
  it('keeps invalid effect names, NaN and out-of-range strengths out of saved maps', () => {
    const mat = roomLook('bay')!.floor;
    const f = normalizeInteriorArtDirection({
      surfaces: { floor: { ...finishRecipe(mat), finishStyle: 'bad' as never, relief: 9000 } }
    })!.surfaces.floor;
    expect(roomFinishStyle(f)).toBe('glaze');
    expect(f.relief).toBeLessThanOrEqual(2);
    const old = normalizeInteriorArtDirection({ surfaces: { floor: { recipe: 'wood.plank' } } })!;
    expect(activeInteriorSurfaceFinish(old, 'floor')).not.toHaveProperty('relief');
  });
  it('stores distinct real normal and roughness data, independent of a new tint', () => {
    const a = new Uint8Array(64 * 64).fill(211);
    for (let i = 0; i < 64; i++) {
      a[i * 64 + 14] = a[i * 64 + 15] = 60;
    }
    const f = make().interiorArtDirection!.surfaces.floor;
    const p = roomMaterialMaps(a, 64, 64, f),
      q = roomMaterialMaps(a, 64, 64, { ...f, palette: ['#bb7d55', '#3b1b19', '#ccc3aa'] });
    expect(p.normal).toEqual(q.normal);
    expect(p.roughness).toEqual(q.roughness);
    expect(p.normal.length).toBe(64 * 64 * 4);
    expect(new Set(p.roughness.filter((v, i) => i % 4 === 1)).size).toBeGreaterThan(8);
    expect(p.normal[13 * 4]).toBeGreaterThan(130);
    expect(p.normal[16 * 4]).toBeLessThan(125);
    expect(roomMaterialMaps(a, 64, 64, { ...f, finishStyle: 'timber' }).normal).not.toEqual(p.normal);
  });
});
