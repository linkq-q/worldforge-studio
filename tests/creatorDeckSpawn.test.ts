import { expect, it } from 'vitest';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { createEmptyMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';

function spawn(x: number, z: number, waterLevel = 1, extra = '') {
  const map = createEmptyMap('spawn', 'deck-spawn', [48, 16, 48]);
  const plan = executeMapCodePlan(`function plan(api) {
    ${waterLevel ? "api.water('sea',{type:'ocean',level:"+waterLevel+",depth:1,points:[[-24,-24],[24,-24],[24,24],[-24,24]]});" : ''}
    api.spawn([${x},${z}],90);
    api.foundation({ shape:'rounded-rectangle', support:'deck', position:[0,4,0], width:12, depth:8, cornerRadius:0 });
    ${extra}
  }`, map, [], {scope:'scene', spatialPolicy:'diagnose'});
  return applyMapOperations(map, plan.operations);
}

it('pins the spawn to a dry deck above an ocean even when spawn precedes the deck call', () => {
  const map = spawn(1,2);
  expect(map.spawnPoints[0]).toEqual([1,4,2]);
  expect(map.spawnYaw).toBeCloseTo(Math.PI / 2);
});

it('never forces a dry underpass, narrow rim, flooded or obstructed surface onto a deck', () => {
  expect(spawn(0,0,0).spawnPoints[0][1]).toBeLessThan(1);
  expect(spawn(5.95,0).spawnPoints[0]).not.toEqual([5.95,4,0]);
  expect(spawn(0,0,5).spawnPoints[0][1]).not.toBe(4);
  expect(spawn(0,0,1,"api.foundation({shape:'rounded-rectangle',support:'deck',position:[0,5,0],width:8,depth:6,cornerRadius:0});").spawnPoints[0][1]).not.toBe(4);
});

it('falls back to the nearest clear deck when only water surrounds a requested location', () => {
  const map = spawn(0, 17, 1, "api.foundation({shape:'rounded-rectangle',support:'deck',position:[0,5,11],width:8,depth:6,cornerRadius:0});");
  expect(map.spawnPoints[0]).toEqual([0,5,11]);
});
