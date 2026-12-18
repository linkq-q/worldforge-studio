import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { manduckCases } from '../scripts/manduckCases';
import { evaluateManduckRuns } from '../scripts/manduckEvaluation';
import { createEmptyMap, createMapObject, type MapAsset } from '../src/shared/map';

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sample(index = 0, width = 2) {
  const dir = mkdtempSync(join(tmpdir(), 'wf-eval-'));
  temp.push(dir);
  const save = (file: string, data: unknown) => writeFileSync(join(dir, file), JSON.stringify(data));
  const { seed, size, request } = manduckCases[index];
  const base = createEmptyMap('test', 'empty', [...size], 'voxel', 'outdoor');
  base.terrain.style = 'terrace';
  base.seed = seed;
  const asset: MapAsset = {
    id: 'table', name: 'stall', prompt: 'stall', mode: 'voxel', createdAt: 1, updatedAt: 1,
    modelJson: { nodes: [{ id: 'block', mesh: { type: 'box', params: { width, height: 2, depth: 2 } } }] },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 0, fallbackUsed: false }
  };
  const preview = { ...base, assets: [asset], objects: [createMapObject('stall', asset.id)] };
  const body = { ...request, assetLibraryId: 'library-a' };
  save('base.json', base);
  save('preview.json', preview);
  save('request.json', body);
  const proof = () => {
    save('plan-1-request.json', { messages: [{ role: 'user', content: JSON.stringify({ seed, theme: request.prompt }) }] });
    writeFileSync(join(dir, 'plan-1.txt'), 'brief');
    writeFileSync(join(dir, 'plan-2.txt'), 'not executable code');
    save('result.json', { suggestion: { generatedAssets: [], generationTraceId: 'trace', codePlan: { repairAttempts: 0, levelDesign: 'brief' } } });
    save('ledger.json', [1, 2].map(n => ({ id: 'plan-' + n, status: 200, model: 'gpt-6.3-astra', finish: 'stop' })));
  };
  return { dir, body, save, proof, preview };
}

describe('offline first-pass evaluation', () => {
  it('keeps one original and two additional seeds per topic, in fixed batches', () => {
    expect(manduckCases).toHaveLength(9);
    expect(manduckCases.slice(0, 3).map(c => c.seed)).toEqual([1171851993, 2878792640, 1416801179]);
    expect(new Set(manduckCases.map(c => c.seed)).size).toBe(9);
    for (const row of manduckCases) {
      expect(row.request).toMatchObject({ codeRevisionMode: 'first-pass', codeSpatialPolicy: 'diagnose', gameplayProfile: 'manduck' });
      expect(manduckCases.filter(c => c.request.prompt === row.request.prompt)).toHaveLength(3);
    }
  });

  it('keeps incomplete evidence visible but out of comparisons and does not alter sources', () => {
    const run = sample();
    const source = join(run.dir, 'preview.json');
    const before = readFileSync(source, 'utf8');
    const result = evaluateManduckRuns([source], [run.dir]);
    expect(result.runs[0]).toMatchObject({ verified: false, stats: { medium: 1, total: 1, dryM2: 3600 } });
    expect(result.runs[0].stats.coverage).toBeCloseTo(4 / 3600, 6);
    expect(result.runs[0].stats.mediumCoverage).toBeCloseTo(4 / 3600, 6);
    expect(result.runs[0].stats.mediumShare).toBe(1);
    expect(result.comparisons).toHaveLength(0);
    expect(result.missing).toHaveLength(8);
    expect(readFileSync(source, 'utf8')).toBe(before);
  });

  it('pairs only matching verified seeds and computes signed changes from the baseline', () => {
    const old = sample(0, 1), now = sample(0, 2), other = sample(3, 2);
    for (const item of [old, now, other]) item.proof();
    old.save('request.json', { ...old.body, codeRevisionMode: undefined });
    const report = evaluateManduckRuns([now.dir, other.dir], [old.dir]);
    expect(report.errors).toEqual([]);
    expect(report.comparisons).toHaveLength(1);
    expect(report.comparisons[0]).toMatchObject({ key: 'farm', seed: 1171851993, delta: { small: -1, medium: 1 } });
    expect(report.comparisons[0].delta.coverage).toBeCloseTo(2 / 3600, 6);
    expect(report.comparisons[0].delta.centerCoverage).toBeCloseTo(2 / 400, 6);
  });

  it('uses the existing 0.5 m grid and keeps cells exactly 3 m from an object out of the far patch', () => {
    const run = sample(0, 1.5);
    const { stats } = evaluateManduckRuns([run.dir]).runs[0];
    // Sampling includes the 1.5 m box edges at ±0.75. Its buffer covers 208 points, including 8 exactly 3 m away.
    expect(stats).toMatchObject({ centerDryM2: 400, centerCoverage: 4 / 400, centerFar: 348 / 400,
      largestFarM2: 3548, far: 3548 / 3600 });
  });

  it('separates diagonally touching dry areas and excludes water from the central denominator', () => {
    const run = sample();
    run.save('preview.json', { ...run.preview, objects: [], waterBodies: [
      { type: 'lake', points: [[-30,0],[0,0],[0,30],[-30,30]] },
      { type: 'lake', points: [[0,-30],[30,-30],[30,0],[0,0]] }
    ] });
    expect(evaluateManduckRuns([run.dir]).runs[0].stats).toMatchObject({
      dryM2: 1800, centerDryM2: 200, centerCoverage: 0, centerFar: 1, largestFarM2: 900, largestEmptyRadius: 14.75
    });
  });

  it('does not wrap across rows at the map edge or compare ratios when the centre is entirely wet', () => {
    const run = sample(), baseline = sample();
    run.proof();
    baseline.proof();
    run.save('preview.json', { ...run.preview, objects: [], waterBodies: [
      { type: 'lake', points: [[-10,-30],[10,-30],[10,30],[-10,30]] }
    ] });
    const report = evaluateManduckRuns([run.dir], [baseline.dir]);
    expect(report.runs[0].stats).toMatchObject({
      dryM2: 2400, centerDryM2: 0, centerCoverage: null, centerFar: null, largestFarM2: 1200, largestEmptyRadius: 9.75
    });
    expect(report.comparisons[0].delta).toMatchObject({ centerCoverage: null, centerFar: null, centerDryM2: -400 });
  });

  it('uses terrain height for an ocean and omits the circle if the shore has no polygon', () => {
    const run = sample();
    const terrain = { style: 'terrace', resolutionX: 61, resolutionZ: 61,
      heights: Array.from({ length: 61 * 61 }, (_, index) => index % 61 < 30 ? -1 : 0) };
    run.save('preview.json', { ...run.preview, terrain, objects: [], waterBodies: [
      { type: 'ocean', level: 0, points: [] }
    ] });
    const { stats } = evaluateManduckRuns([run.dir]).runs[0];
    expect(stats.dryM2).toBe(1830);
    expect(stats.largestFarM2).toBe(stats.dryM2);
    expect(stats.largestEmptyRadius).toBeNull();
  });

  it('measures zones on hydrated models and reports missing routes without requiring a new generation', () => {
    const run = sample();
    run.save('plan-1.txt', {
      idea: '两路上山',
      zones: [['a', '摊区', 0, 0, 6, 6, 0, 0, 1, 0, 10], ['b', '站区', 9, 0, 6, 6, 0, 0, 0, 0, 10]],
      routes: [['road', 'fast', 'a', 'b'], ['flank', 'hide', 'a', 'b']], watch: [0, 4, 1]
    });
    const result = evaluateManduckRuns([run.dir]);
    expect(result.errors).toEqual([]);
    const report = result.runs[0].manduckReport!;
    expect(report.zones[0].actual).toEqual([0, 1, 0]);
    expect(report.routes.map(r => r.linked)).toEqual([false, false]);
    expect(report.findings.length).toBeGreaterThan(0);
  });

  it('reports a second run instead of picking one, and rejects different libraries', () => {
    const a = sample(), b = sample();
    a.proof();
    b.proof();
    const duplicate = evaluateManduckRuns([a.dir, b.dir], [b.dir]);
    expect(duplicate.errors[0]).toContain('duplicate');
    expect(duplicate.comparisons).toEqual([]);
    b.save('request.json', { ...b.body, assetLibraryId: 'library-b' });
    const mismatched = evaluateManduckRuns([a.dir], [b.dir]);
    expect(mismatched.errors[0]).toContain('library');
    expect(mismatched.comparisons).toEqual([]);
  });

  it('keeps measured shortfalls when a draft used fewer new families than requested',()=>{
    const snow = sample(2);
    snow.proof();
    const row = evaluateManduckRuns([snow.dir]).runs[0];
    expect(row.verified).toBe(true);
    expect(row.assetBudget).toEqual({generated:0,min:16,max:20,met:false});
  });

  it.each([
    ['result.json', { suggestion: { codePlan: { repairAttempts: 1 } } }, 'repairAttempts'],
    ['plan-1-request.json', { messages: [{ role: 'user', content: '{"seed":2}' }] }, 'seed'],
    ['ledger.json', [1, 2, 3].map(n => ({ id: 'plan-' + n, status: 200 })), 'ledger'],
    ['preview.json', { seed: 1 }, 'seed'],
    ['request.json', { ...manduckCases[0].request, codeRevisionMode: 'repair' }, 'codeRevisionMode']
  ] as const)('rejects inconsistent %s', (file, data, message) => {
    const bad = sample();
    bad.proof();
    bad.save(file, data);
    const report = evaluateManduckRuns([bad.dir]);
    expect(report.errors[0]).toContain(message);
    expect(report.comparisons).toEqual([]);
  });
});
