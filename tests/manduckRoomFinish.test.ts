import { expect, it } from 'vitest';
import { normalizeInteriorArtDirection, type InteriorArtDirectionInput } from '../src/shared/interiorArtDirection';
import { manduckRoomFinish } from '../src/server/manduckRoomFinish';

const marble = 'mandala-alchemy-stone-marble';

it('keeps a generated stone floor procedural when the chosen marble is just a cabinet colour', () => {
  // A first-pass script can supply a recipe alias even though the editor uses canonical keys.
  const input = { surfaces: {
    floor: { recipe: 'stone', materialId: marble },
    ceiling: { recipe: 'paint', materialId: 'mandala-room-day-ceiling' },
    north: { recipe: 'wallpaper', materialId: 'mandala-room-day-clover' }
  }} as unknown as InteriorArtDirectionInput;
  const before = normalizeInteriorArtDirection(input)!.surfaces.floor;
  expect(before).toMatchObject({ recipe: 'wood.plank', materialId: marble });
  const result = manduckRoomFinish(input);
  expect(result.changed).toEqual(['floor']);
  const after = normalizeInteriorArtDirection(result.input)!.surfaces;
  expect(after.floor.recipe).toBe('tile.stone');
  expect(after.floor.materialId).toBeUndefined();
  expect(after.floor.scale).toBeGreaterThan(.5);
  expect(after.floor.jointWidth).toBeLessThan(.018);
  expect(after.ceiling.materialId).toBe('mandala-room-day-ceiling');
  expect(after.north.materialId).toBe('mandala-room-day-clover');
  expect(input.surfaces!.floor!.materialId).toBe(marble);
  expect(manduckRoomFinish(result.input).changed).toEqual([]);
});

it('preserves explicit recipes, surface colours, scales, and rugs when removing swatches', () => {
  const floor = { recipe:'tile.ceramic' as const, palette:['#f1f3da','#ccc6b7'], scale:.6, jointWidth:.009 };
  const rugs = normalizeInteriorArtDirection({})!.rugs;
  const result = manduckRoomFinish({surfaces:{
    floor: {...floor,materialId:marble},
    west: {materialId:'mandala-room-metal'},
    ceiling: {recipe:'glass.panel',materialId:'mandala-alchemy-glass'}
  },rugs});
  expect(result.changed.sort()).toEqual(['ceiling','floor','west']);
  expect(result.input.surfaces!.floor).toMatchObject(floor);
  expect(result.input.surfaces!.west!.recipe).toBe('plaster.soft');
  expect(result.input.surfaces!.ceiling!.recipe).toBe('glass.panel');
  expect(result.input.rugs).toBe(rugs);
});

it('leaves authored textures, unknown assets and locked finishes intact', () => {
  const input:InteriorArtDirectionInput={surfaces:{
    floor:{materialId:'mandala-alchemy-floorboards-stained'},
    west:{materialId:'mandala-alchemy-metal'},
    east:{materialId:'third-party'},
    ceiling:{materialId:'mandala-room-sunset-ceiling'}
  },finishSettings:{locked:['walls']}};
  expect(manduckRoomFinish(input)).toEqual({input,changed:[]});
  expect(manduckRoomFinish({})).toEqual({input:{},changed:[]});
  for (const lock of ['master','floor'] as const) {
    const locked = {surfaces:{floor:{materialId:marble}},finishSettings:{locked:[lock]}};
    expect(manduckRoomFinish(locked)).toEqual({input:locked,changed:[]});
  }
});
