import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, type EditableMap } from '../src/shared/map';
import { buildMapMeshCollisionWorld } from '../src/client/mapMeshCollision';
import { stepPlayMotion, type PlayMotionState } from '../src/client/playModeController';
import type { InputState } from '../src/shared/protocol';
import { isSpawnPositionSafe } from '../src/shared/mapSpawnSafety';
import { measureFoundationAccess } from '../src/shared/mapFoundationAccess';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

const FORWARD = { forward: true, backward: false, left: false, right: false, up: false, down: false, sprint: false, yaw: 0, pitch: 0 } as InputState;

// L-shaped deck at 3.2 m; its notch (x 0..6, z 0..6) is open air. The ramp climbs -Z from z=14 to the deck edge at z=6.
function deckWithRamp(withRamp = true): EditableMap {
  const base = createEmptyMap('vertical');
  const object = (id: string, position: [number, number, number], foundation: Record<string, unknown>) => ({
    id, name: id, parentId: null, assetId: null, visible: true, locked: false, heightMode: 'fixed',
    transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1], size: [1, 1, 1] },
    foundation: {
      cornerRadius: 0, curve: 'polyline', closed: true, slope: 0, slopeDirection: 0, stepHeight: 0.25,
      stepCount: 3, material: 'wood', linkedObjectIds: [], points: [], thickness: 0.4, maxThickness: 4, ...foundation
    }
  });
  return normalizeMap({
    ...base,
    objects: [
      object('deck', [0, 3.2, 0], {
        shape: 'polygon', top: 'level', support: 'deck', width: 12, depth: 12,
        points: [[-6, -6], [6, -6], [6, 0], [0, 0], [0, 6], [-6, 6]]
      }),
      ...(withRamp ? [object('ramp', [-3, 1.6, 10], {
        shape: 'rounded-rectangle', top: 'slope', width: 2, depth: 8, slope: 0.4, slopeDirection: Math.PI
      })] : [])
    ] as unknown as EditableMap['objects']
  });
}

function walk(map: EditableMap, start: [number, number, number], steps: number): PlayMotionState {
  const world = buildMapMeshCollisionWorld(map);
  let state: PlayMotionState = { position: start, velocityY: 0, grounded: true, wading: false, waterBodyId: null };
  for (let step = 0; step < steps; step += 1) state = stepPlayMotion(state, FORWARD, 0.05, false, map, world);
  return state;
}

describe('elevated deck foundations', () => {
  it('persists deck support through normalization', () => {
    expect(deckWithRamp().objects[0].foundation?.support).toBe('deck');
    expect(deckWithRamp().objects[1].foundation?.support).toBe('solid');
  });

  it('lets the player climb the ramp onto the deck', () => {
    const end = walk(deckWithRamp(), [-3, 0, 15.5], 60);
    expect(end.position[2]).toBeLessThan(5);
    expect(end.position[1]).toBeCloseTo(3.2, 1);
  });

  it('walks through the concave notch and under the deck at ground level', () => {
    const end = walk(deckWithRamp(), [3, 0, 8], 50);
    expect(end.position[2]).toBeLessThan(-2);
    expect(end.position[1]).toBeCloseTo(0, 1);
    expect(end.grounded).toBe(true);
  });

  it('accepts a spawn under the deck and on top of it', () => {
    const map = deckWithRamp();
    expect(isSpawnPositionSafe(map, 3, -3)).toBe(true);
    expect(isSpawnPositionSafe(map, -3, -3, 3.2)).toBe(true);
    expect(isSpawnPositionSafe(map, -3, -3, 1)).toBe(false);
  });

  it('reports the deck reachable only while the ramp connects it to the ground', () => {
    expect(measureFoundationAccess(deckWithRamp()).unreachable).toEqual([]);
    expect(measureFoundationAccess(deckWithRamp(false)).unreachable).toEqual(['deck']);
  });
});

describe('map code decks and ramps', () => {
  const plan = (rampLine: string) => {
    const map = createEmptyMap('vertical code', 'vertical-code', [48, 16, 48]);
    const result = executeMapCodePlan(`function plan(api) {
      api.foundation({name:'观景台', shape:'rounded-rectangle', support:'deck', position:[0,3.2,0], width:8, depth:8, cornerRadius:0, thickness:0.4});
      ${rampLine}
    }`, map, [], { scope: 'scene' });
    return { map: applyMapOperations(map, result.operations), diagnostics: result.diagnostics ?? [] };
  };

  it.each([
    ['ramp', "api.ramp({from:[0,14], to:[0,3.2,4], width:2});"],
    ['stairs', "api.ramp({from:[0,14], to:[0,3.2,4], width:2, stairs:true});"]
  ])('connects a deck to the ground with a walkable %s', (_, line) => {
    const { map } = plan(line);
    const ramp = map.objects.find((object) => object.foundation?.support === 'solid')!;
    expect(Math.atan(ramp.foundation!.slope) * 180 / Math.PI).toBeLessThanOrEqual(28.01);
    expect(measureFoundationAccess(map).unreachable).toEqual([]);
    const end = walk(map, [0, 0, 15], 70);
    expect(end.position[2]).toBeLessThan(3);
    expect(end.position[1]).toBeCloseTo(3.2, 1);
  });

  it('stretches a too-steep ramp instead of emitting an unclimbable one', () => {
    const { map, diagnostics } = plan("api.ramp({from:[0,6], to:[0,3.2,4], width:2});");
    const ramp = map.objects.find((object) => object.foundation?.support === 'solid')!;
    expect(ramp.foundation!.depth).toBeGreaterThan(5.9);
    expect(diagnostics.some((issue) => issue.message.includes('坡度过陡'))).toBe(true);
    expect(measureFoundationAccess(map).unreachable).toEqual([]);
  });

  it('reports a deck without access and rejects a deck without a top height', () => {
    expect(measureFoundationAccess(plan('').map).unreachable).toHaveLength(1);
    expect(() => executeMapCodePlan(`function plan(api) {
      api.foundation({shape:'rounded-rectangle', support:'deck', position:[0,0], width:8, depth:8});
    }`, createEmptyMap('bad deck'), [], { scope: 'scene' })).toThrow(/deck_requires/);
  });
});
