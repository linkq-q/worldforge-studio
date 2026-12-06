import { describe, expect, it } from 'vitest';
import { buildRoomShellSegments, createEmptyMap, getRoomShellAabbs, normalizeMapRoom } from '../src/shared/map';
import { clampPointIntoRoom, roomContainsPoint, roomOutline } from '../src/shared/roomOutline';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

describe('irregular room outline', () => {
  const room = normalizeMapRoom({
    position: [0, 0, 0], size: [20, 7.5, 16], wallThickness: 0.2,
    openings: [{ id: 'door', kind: 'door', wall: 'north', offset: 9, bottom: 0, width: 1.4, height: 2.2 }],
    cuts: [{ corner: 'ne', kind: 'notch', x: 6, z: 5 }, { corner: 'sw', kind: 'chamfer', x: 4, z: 4 }, { corner: 'nw', kind: 'notch', x: 3, z: 3 }]
  }, [24, 10, 20]);

  it('caps the outline at seven sides and keeps openings on the straight wall remainder', () => {
    // notch (+2) + chamfer (+1) = 7 sides; the second notch would make 9 and is dropped.
    expect(room.cuts).toEqual([{ corner: 'ne', kind: 'notch', x: 6, z: 5 }, { corner: 'sw', kind: 'chamfer', x: 4, z: 4 }]);
    expect(roomOutline(room)).toHaveLength(7);
    // North wall now ends at x = 10 - 6 = 4; the door must fit before it.
    expect(room.openings[0].offset + room.openings[0].width / 2).toBeLessThanOrEqual(4 - room.wallThickness + 1e-6);
  });

  it('treats cut corners as outside the room and pulls points back in', () => {
    expect(roomContainsPoint(room, 8, -6)).toBe(false);
    expect(roomContainsPoint(room, -9.5, 7.5)).toBe(false);
    expect(roomContainsPoint(room, 0, 0)).toBe(true);
    const [x, z] = clampPointIntoRoom(room, 8, -6, 0.5);
    expect(roomContainsPoint(room, x, z, 0.5)).toBe(true);
  });

  it('builds polygon slabs, a rotated chamfer wall and stepped collision for it', () => {
    const map = createEmptyMap('Hall', 'hall', [24, 10, 20], 'voxel', 'indoor', [20, 7.5, 16]);
    map.room = room;
    const segments = buildRoomShellSegments(map);
    expect(segments.find((segment) => segment.surface === 'floor')?.outline).toHaveLength(7);
    const diagonal = segments.filter((segment) => segment.rotationY !== undefined);
    expect(diagonal).toHaveLength(1);
    // Notch inner walls exist: one north-facing wall at z = -8 + 5 between x = 4 and 10.
    expect(segments.some((segment) => segment.surface === 'north' && Math.abs(segment.center[2] - (-3 + 0.1)) < 1e-6)).toBe(true);
    const boxes = getRoomShellAabbs(map);
    expect(boxes.length).toBeGreaterThan(segments.length + 5);
    // No collision box intrudes deep into the floor near the chamfer.
    expect(boxes.some((box) => box.min[0] < -6 && box.max[0] > -6 && box.min[2] < 5 && box.max[2] > 5 && box.min[1] < 1 && box.max[1] > 1)).toBe(false);
  });

  it('lets Code cut corners first and keeps floor points inside the outline', () => {
    const map = createEmptyMap('Hall', 'hall-code', [24, 10, 20], 'voxel', 'indoor', [20, 7.5, 16]);
    const result = executeMapCodePlan(`function plan(api) {
      api.roomShape([{corner:'ne', kind:'notch', x:6, z:5}]);
      const p = api.roomPoint(8, -6, 0);
      api.place({name:'箱子', position:p, size:[1,1,1]});
    }`, map);
    const roomSet = result.operations.find((operation) => operation.type === 'room.set');
    if (roomSet?.type !== 'room.set') throw new Error('missing room.set');
    expect(roomSet.room.cuts).toEqual([{ corner: 'ne', kind: 'notch', x: 6, z: 5 }]);
    const box = result.operations.find((operation) => operation.type === 'object.add');
    if (box?.type !== 'object.add') throw new Error('missing box');
    const [x, , z] = box.object.transform!.position!;
    expect(roomContainsPoint(roomSet.room as typeof room, x, z)).toBe(true);
    expect(() => executeMapCodePlan(`function plan(api) {
      api.place({name:'箱子', position:api.roomPoint(0,0,0), size:[1,1,1]});
      api.roomShape([{corner:'ne', kind:'notch', x:6, z:5}]);
    }`, map)).toThrow();
  });
});
