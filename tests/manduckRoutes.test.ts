import { expect, it } from 'vitest';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { normalizeMapGuides } from '../src/shared/mapGuide';
import { measureManduckPlan, type ManduckPlan } from '../src/shared/manduckPlan';

function chase() {
  const map = createEmptyMap('追逃', 'routes', [32, 16, 32]);
  map.guides = normalizeMapGuides([
    { id: 'fast', points: [[-9, 0], [9, 0]] },
    { id: 'hide', points: [[-9, 0], [-9, 5], [9, 5], [9, 0]] },
    { id: 'extra', points: [[9, 0], [-9, 0]] }
  ], map.box.size);
  const plan: ManduckPlan = {
    idea: '沿街直跑或从后巷绕行', ignoredRoutes: [], watch: [0, 0, -10],
    zones: [
      { id: 'a', name: '入口', x: -8, z: 0, width: 6, depth: 14, y: 0, target: [0, 0, 0], cover: 0 },
      { id: 'b', name: '出口', x: 8, z: 0, width: 6, depth: 14, y: 0, target: [0, 0, 0], cover: 0 }
    ],
    routes: [
      { id: 'extra', kind: 'hide', from: 'b', to: 'a' },
      { id: 'fast', kind: 'fast', from: 'a', to: 'b' },
      { id: 'hide', kind: 'hide', from: 'a', to: 'b' }
    ]
  };
  const fast = () => measureManduckPlan(map, plan).routes.find(r => r.id === 'fast')!;
  return { map, plan, fast };
}

function deckAt(height: number) {
  const deck = createMapObject('高台');
  deck.foundation = normalizeMapFoundation({
    shape: 'rounded-rectangle', support: 'deck', width: 4, depth: 6, cornerRadius: 0, posts: 'none', thickness: .3
  });
  deck.transform.position = [8, height, 0];
  return deck;
}

it('matches detours by their directed endpoints independently of declaration order', () => {
  const { map, plan } = chase();
  const { findings } = measureManduckPlan(map, plan);
  expect(findings.join('')).not.toContain('缺少同起终点');
  expect(findings.join('')).toContain('绕行线没有减少');
  plan.routes.reverse();
  expect(measureManduckPlan(map, plan).findings).toEqual(findings);
  plan.routes = plan.routes.filter(r => r.id !== 'hide');
  expect(measureManduckPlan(map, plan).findings.join('')).toContain('缺少同起终点');
});

it('distinguishes a path under a high deck from a solid ramp onto the deck', () => {
  const { map, plan, fast } = chase();
  map.objects.push(deckAt(3));
  expect(fast()).toMatchObject({ linked: true, rise: 0, blocked: 0 });
  plan.zones[1].y = 3;
  expect(fast()).toMatchObject({ linked: false, rise: 0 });
  const slope = createMapObject('坡道');
  slope.foundation = normalizeMapFoundation({
    shape: 'rounded-rectangle', support: 'solid', top: 'slope', width: 12, depth: 3,
    cornerRadius: 0, slope: .25, slopeDirection: Math.PI / 2
  });
  slope.transform.position = [0, 1.5, 0];
  map.objects.push(slope);
  expect(fast()).toMatchObject({ linked: true, rise: 3, blocked: 0 });
  expect(measureManduckPlan(map, plan).routes.find(r => r.id === 'hide')?.linked).toBe(false);
});

it('flags inadequate standing clearance below a deck', () => {
  const { map, fast } = chase();
  map.objects.push(deckAt(1.4));
  expect(fast().blocked).toBeGreaterThan(0);
});

it('accounts for an intervening terrain ridge even in a map without colliders', () => {
  const { map, fast } = chase();
  expect(fast().exposed).toBe(1);
  const { resolutionX: cols, resolutionZ: rows, heights } = map.terrain;
  for (let j = 0; j < rows; j++) {
    const z = (j / (rows - 1) - .5) * 32;
    if (Math.abs(z + 5) < 1.2) heights.fill(3, j * cols, (j + 1) * cols);
  }
  expect(fast()).toMatchObject({ exposed: 0, blocked: 0, rise: 0 });
});
