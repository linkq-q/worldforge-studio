import { expect, it } from 'vitest';
import { manduckRugs } from '../src/server/manduckRugs';
import { createEmptyMap, createMapObject, type MapObjectAabb } from '../src/shared/map';
import { normalizeMapDesignSemantics } from '../src/shared/mapDesign';
import { normalizeInteriorArtDirection } from '../src/shared/interiorArtDirection';

function fixture() {
  const map = createEmptyMap('无主题', 'test', [40, 9, 22], 'voxel', 'indoor', [40, 9, 22]);
  map.room!.openings = [];
  map.spawnPoints = [];
  map.lighting.indoorPreset = 'gallery';
  map.interiorArtDirection = normalizeInteriorArtDirection({ rugs: [] });
  map.designSemantics = normalizeMapDesignSemantics(
    {
      groups: [
        {
          id: 'a',
          name: '主厅',
          region: {
            kind: 'polygon',
            points: [
              [-20, -11],
              [4, -11],
              [4, 11],
              [-20, 11]
            ]
          }
        },
        { id: 'b', name: '休息区', region: { kind: 'circle', x: 12, z: 0, radius: 7 } }
      ]
    },
    [40, 9, 22]
  );
  const boxes: MapObjectAabb[] = [];
  function add(name: string, zone: string, tag: string, x: number, z: number, w: number, d: number) {
    const o = createMapObject(name, name);
    o.designGroupId = zone;
    map.objects.push(o);
    (map.assets ??= []).push({
      id: name,
      name,
      prompt: '',
      tags: [tag],
      mode: 'voxel',
      modelJson: {},
      createdAt: 1,
      updatedAt: 1,
      colliderPlan: { version: 1, boxes: [], candidateCount: 0, sourceMeshCount: 0, fallbackUsed: true }
    });
    boxes.push({ objectId: o.id, min: [x - w / 2, 0, z - d / 2], max: [x + w / 2, 1, z + d / 2] });
    return o;
  }
  return { map, boxes, add, pick: () => manduckRugs(map, boxes) };
}

it('covers the entire linear reading group and avoids isolated decorative circles',()=>{
  const {map,add,pick}=fixture();
  map.lighting.indoorPreset='clean-daylight';
  map.designSemantics.groups[0].name='听故事 · 绘本毯';
  for (const x of [-14,-10,-6,-2]) add('软坐墩','a','role-seat',x,0,1,1);
  expect(pick()[0]).toMatchObject({shape:'rectangle',units:'m',center:[-.4,0]});
  expect(pick()[0].size[0]).toBeGreaterThan(14);
});

it('grounds a promised round rug among loose seats without needing a table or exhibition preset',()=>{
  const {map,add,pick,boxes}=fixture();
  map.lighting.indoorPreset='clean-daylight';
  map.designSemantics.groups[0].name='围谈 · 圆毯与坐墩';
  for(const x of [-10,-6]) add('软坐墩','a','role-seat',x,0,1,1);
  expect(pick()[0]).toMatchObject({shape:'round',units:'m'});
  expect(manduckRugs(map,boxes,'不要地毯')).toEqual([]);
  map.designSemantics.groups[0].name='湿区清洗 · 圆毯';
  expect(pick()).toEqual([]);
});

it('uses final grounded bounds and distinct groups for a large exhibit and a smaller seating island', () => {
  const { map, add, pick } = fixture();
  add('主件', 'a', 'role-anchor', -8, 0, 6, 4);
  add('木桌', 'b', 'role-host', 12, 0, 3, 2);
  add('座位', 'b', 'role-seat', 14, 0, 0.6, 0.6);
  const rugs = pick();
  expect(rugs).toHaveLength(2);
  expect(rugs[0]).toMatchObject({ layer: 0, pattern: 'compass', center: [-0.4, 0] });
  expect(rugs[1]).toMatchObject({ layer: 1, pattern: 'inlay' });
  expect(rugs[1].center[0]).toBeGreaterThan(0.5);
  expect(map.interiorArtDirection!.rugs).toEqual([]);
  expect(normalizeInteriorArtDirection({ rugs })!.rugs).toEqual(rugs);
  map.name = '改名';
  expect(pick()).toEqual(rugs);
  map.designSemantics.groups[1].name = '厨房';
  expect(pick()).toEqual([rugs[0]]);
});

it('declines empty space, a lone table, hidden or floating seats and a host across the boundary', () => {
  const { add, boxes, pick } = fixture();
  expect(pick()).toEqual([]);
  add('木桌', 'b', 'role-host', 12, 0, 3, 2);
  expect(pick()).toEqual([]);
  const chair = add('座位', 'b', 'role-seat', 14, 0, 0.6, 0.6);
  expect(pick()).toHaveLength(1);
  chair.visible = false;
  expect(pick()).toEqual([]);
  chair.visible = true;
  boxes[1].min[1] = 0.5;
  expect(pick()).toEqual([]);
  add('跨区主件', 'a', 'role-anchor', 3, 0, 6, 4);
  expect(pick()).toEqual([]);
});

it('uses available apron space around a backdrop without carpeting its rear divider', () => {
  const { map, add, pick } = fixture();
  map.designSemantics.groups[0].region = {
    kind: 'polygon',
    points: [
      [-20, -1.84],
      [4, -1.84],
      [4, 11],
      [-20, 11]
    ]
  };
  add('幕台', 'a', 'role-anchor', -8, 0.3, 10.8, 2.25);
  add('隔断', 'a', 'role-screen', -8, -1.55, 2, 0.38);
  const [rug] = pick();
  expect(rug.shape).toBe('runner');
  const edge = (rug.center[1] - rug.size[1] * 1.4) * 11;
  expect(edge).toBeGreaterThan(-1.36);
  expect(edge).toBeLessThan(-0.825);
  map.spawnPoints = [[-8, 0, 1]];
  expect(pick()).toEqual([]);
});

it('does not override authors, full carpet, disabled rugs, locked floors, clean rooms or saved schemes', () => {
  const { map, add, pick } = fixture();
  add('主件', 'a', 'role-anchor', -8, 0, 6, 4);
  const art = map.interiorArtDirection!,
    rugs = pick();
  expect(rugs).toHaveLength(1);
  art.rugs = rugs;
  expect(pick()).toEqual([]);
  art.rugs = [];
  for (const option of [
    { locked: ['floor'] },
    { locked: ['rugs'] },
    { carpetEnabled: true },
    { rugsEnabled: false },
    { enabled: false }
  ]) {
    const before = art.finishSettings;
    art.finishSettings = Object.assign({}, before, option);
    expect(pick()).toEqual([]);
    art.finishSettings = before;
  }
  map.renderSchemeId = 'custom';
  expect(pick()).toEqual([]);
  map.renderSchemeId = null;
  map.confirmedAt = 1;
  expect(pick()).toEqual([]);
  map.confirmedAt = null;
  map.lighting.indoorPreset = 'clean-daylight';
  expect(pick()).toEqual([]);
});

it('sizes a runner from both actual seating banks, skips obstructed aisles and respects an opt-out', () => {
  const { map, add, pick, boxes } = fixture();
  map.lighting.indoorPreset = 'clean-daylight';
  for (const x of [-10, -6]) for (const z of [-3, 0, 3]) add('听讲座', 'a', 'role-seat', x, z, 2, 1.3);
  const [runner] = pick();
  expect(runner).toMatchObject({ pattern: 'ribbon', shape: 'runner', rotation: 90, units: 'm', center: [-0.4, 0] });
  expect(runner.size[1]).toBeGreaterThan(1.4);
  expect(runner.size[1]).toBeLessThan(2);
  expect(manduckRugs(map, boxes, '活动室不要地毯')).toHaveLength(0);
  add('设备车', 'a', 'role-prop', -8, 0, 1, 1);
  expect(pick()).toHaveLength(0);
});

it('locates the shared aisle between differently painted seat banks, not a secondary gap inside one team', () => {
  const { map, add, pick } = fixture();
  map.lighting.indoorPreset='clean-daylight';
  for (const x of [-16,-12,-4,0]) for(const z of [-3,0,3]) {
    add(x < -8 ? '青组连座' : '橙组连座', 'a', 'role-seat', x,z,2,1.3);
  }
  const [runner]=pick();
  expect(runner?.center).toEqual([-.4,0]);
  expect(runner?.size[1]).toBeGreaterThan(2);
});
