import { expect, it } from 'vitest';
import { bundledProp, manduckProps } from '../src/server/manduckProps';
import { calculateModelVisualBounds } from '../src/shared/modelBounds';
import { MapStore } from '../src/server/mapStore';
import { createEmptyMap } from '../src/shared/map';
import { buildMapCodePlannerSystemPrompt, executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';

it('ships independent, reloadable, grounded props with real geometry, collision and short, unique handles', async () => {
  const pack = manduckProps(true);
  const store = new MapStore({ rootDir: 'no-file-needed-for-stock' });
  expect(pack.length).toBeGreaterThanOrEqual(20);
  expect(new Set(pack.map((p) => p.id.slice(6, 14))).size).toBe(pack.length);
  for (const a of pack) {
    const bounds = calculateModelVisualBounds(a.modelJson);
    expect(bounds.min[1], a.name).toBeCloseTo(0, 3);
    expect(bounds.max[1], a.name).toBeLessThan(3.2);
    expect(bounds.max[0] - bounds.min[0], a.name).toBeGreaterThan(0.22);
    expect(a.colliderPlan?.boxes.length, a.name).toBeGreaterThan(0);
    expect(a.modelJson).toEqual((await store.loadAsset(a.id)).modelJson);
    expect(JSON.stringify(a.modelJson)).not.toContain('_prompt');
  }
  expect(bundledProp('asset-unknown')).toBeUndefined();
  expect(manduckProps(false).some((a) => a.tags?.includes('wall-mounted'))).toBe(false);
});
it('offers genuinely compact items for seat pads and small counters without changing existing stock dimensions',()=>{
 const all=manduckProps(true);
 const compact=all.filter(a=>{
   const b=calculateModelVisualBounds(a.modelJson);
   return b.max[0]-b.min[0]<=.5 && b.max[2]-b.min[2]<=.5 && b.max[1]<.75 && !a.light;
 });
 expect(compact.length).toBeGreaterThanOrEqual(5);
 expect(compact.some(a=>a.name.includes('爆米花'))).toBe(true);
 expect(compact.some(a=>a.name.includes('卷'))).toBe(true);
 expect(calculateModelVisualBounds(bundledProp('asset-da710105-stock-v1')!.modelJson).max[0]).toBeCloseTo(.4);
});

it('keeps every block connected by a face, including narrow hardware and the feet', () => {
  for (const prop of manduckProps(true)) {
    const { nodes } = prop.modelJson as {
      nodes: { transform: { pos: number[] }; mesh: { params: { width: number; height: number; depth: number } } }[];
    };
    const parts = nodes.map((n) => {
      const { width, height, depth } = n.mesh.params;
      return { center: n.transform.pos, radius: [width / 2, height / 2, depth / 2] };
    });
    const linked = new Set([parts[0]]);
    for (const a of linked)
      for (const b of parts) {
        const overlap = a.center.map((v, i) => a.radius[i] + b.radius[i] - Math.abs(v - b.center[i]));
        if (Math.min(...overlap) >= -1e-5 && overlap.filter((n) => n > 1e-5).length >= 2) linked.add(b);
      }
    expect(linked.size, prop.name).toBe(parts.length);
  }
});

it('offers a suitable set by use without inserting props into an unrelated first draft', () => {
  const m = createEmptyMap('展厅', 'hall', [50, 10, 32], 'voxel', 'indoor', [50, 10, 32]);
  const pack = manduckProps(true);
  const prompt = buildMapCodePlannerSystemPrompt(m, pack, 0, 24, 'scene', 'generate', '大厅', [], 'main', true);
  expect(prompt).toContain('搋');
  expect(prompt).toContain('壁灯');
  expect(prompt).toContain('wall-mounted');
  const use = executeMapCodePlan(
    `function plan(api){
    const lamp=api.stock('service.Sprop','搋')[0];
    api.place({assetId:lamp,position:[2,0,-4]});
  }`,
    m,
    pack,
    {
      mode: 'final',
      promptMode: 'main',
      scope: 'scene',
      requestMode: 'generate',
      legacyApis: false,
      manduckIntent: '展厅'
    }
  );
  const next = applyMapOperations(m, use.operations);
  expect(next.objects).toHaveLength(1);
  expect(bundledProp(next.objects[0].assetId!)?.name).toContain('搋');
});
