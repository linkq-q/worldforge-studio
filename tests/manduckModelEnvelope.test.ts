import { describe, expect, it } from 'vitest';
import { guardManduckModel } from '../src/server/manduckModelEnvelope';
import { calculateModelVisualBounds } from '../src/shared/modelBounds';

const dims = [3.4, 1.95, 2.15] as const;
const box = (id: string, width: number, height: number, depth: number, color = 0xcccccc) => ({
  id,
  parent: 'screen',
  mesh: { type: 'box', color, params: { width, height, depth } }
});
function makeModel() {
  return {
    _aiCode: 'keep source',
    _meta: { ai: true, semanticSnapshot: { old: true } },
    nodes: [
      { id: 'screen', _obb: { old: true } },
      box('base', ...dims, 0x709cad),
      ...Array.from({ length: 8 }, (_, i) => box('button' + i, 0.1, 0.01, 0.02)),
      box('label', 0.11, 15265003, 0.02)
    ]
  };
}

describe('Manduck first-pass model dimensions', () => {
  it('isolates a missing argument that put RGB into a leaf dimension before building collision', () => {
    const input = makeModel(),
      before = structuredClone(input);
    const result = guardManduckModel(input, dims);
    expect(result.omitted).toEqual(['label']);
    expect(calculateModelVisualBounds(result.modelJson).max).toEqual([1.7, 1.95, 1.075]);
    expect(result.modelJson).toMatchObject({ _aiCode: 'keep source', _meta: { ai: true } });
    expect(result.modelJson).not.toHaveProperty('_meta.semanticSnapshot');
    expect(result.modelJson).not.toHaveProperty('nodes.0._obb');
    expect(input).toEqual(before);
  });

  it('leaves normal gray geometry and ordinary size variation unchanged', () => {
    const m = makeModel();
    m.nodes.splice(-1, 1, box('detail', 0.11, 0.06, 0.02));
    expect(guardManduckModel(m, [1, 1, 1]).modelJson).toBe(m);
  });

  it('refuses to guess a missing structural part, unknown outlier, or badly sized remainder', () => {
    const parent = makeModel();
    parent.nodes.push({ ...box('child', 0.1, 0.1, 0.1), parent: 'label' });
    const wrong = makeModel();
    wrong.nodes.push(box('unknown', 1875, 0.1, 0.1, 0xffcc00));
    const many = makeModel();
    many.nodes.push(box('bad', 9211085, 0.2, 0.2));
    for (const m of [parent, wrong, many]) {
      expect(() => guardManduckModel(m, dims)).toThrow('map_asset_generation_failed:');
    }
    expect(() => guardManduckModel(makeModel(), [10, 1, 1])).toThrow('map_asset_generation_failed:');
  });
});

function displaced() {
  const offset = 0xf58823 / 2;
  const nodes: Array<{
    id: string;
    parent?: string;
    transform?: { pos: number[] };
    mesh?: ReturnType<typeof box>['mesh'];
  }> = [
    { id: 'root' },
    { ...box('hull', ...dims, 0x336688), parent: 'root' },
    { id: 'case', parent: 'root', transform: { pos: [0.3, 0.2, offset] } },
    ...Array.from({ length: 8 }, (_, i) => ({
      ...box('strip' + i, 0.1, 0.1, 0.1, i ? 0xab0123 : 0xcccccc),
      parent: 'case',
      transform: { pos: [0.2, 0.25, i * 0.05 - offset] }
    })),
    { ...box('fruit', 0.12, 0.12, 0.12), parent: 'case', transform: { pos: [0, 0.25, offset] } }
  ];
  return { nodes };
}

it('isolates a missing Z argument after group centering without leaving million-metre pivots or shifting siblings', () => {
  const source = displaced(),
    before = structuredClone(source);
  const result = guardManduckModel(source, dims);
  expect(result.omitted).toEqual(['fruit']);
  expect(source).toEqual(before);
  const nodes = (result.modelJson as typeof source).nodes;
  const at = (id: string) => nodes.find((n) => n.id === id)?.transform?.pos ?? [0, 0, 0];
  for (const node of nodes) expect(Math.max(...at(node.id).map(Math.abs))).toBeLessThan(4);
  for (let i = 0; i < 8; i++) expect(at('case')[2] + at('strip' + i)[2]).toBeCloseTo(i * 0.05, 5);
  expect(calculateModelVisualBounds(result.modelJson).max).toEqual([1.7, 1.95, 1.075]);
});

it('never guesses on rotated pivots, coloured structural parts, broken bodies or ordinary grey details', () => {
  const rotated = displaced(),
    painted = displaced(),
    damaged = displaced();
  Object.assign(rotated.nodes[2].transform!, { rot: [0, 0.4, 0] });
  painted.nodes.at(-1)!.mesh!.color = 0x456789;
  damaged.nodes[1].mesh!.params.width = 0.4;
  for (const m of [rotated, painted, damaged])
    expect(() => guardManduckModel(m, dims)).toThrow('map_asset_generation_failed:');
});
