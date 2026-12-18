import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { footprintClass } from '../src/shared/assetPlacementSize';
import { MANDUCK_STANDING, measureManduckGameplay } from '../src/shared/manduckGameplay';
import { measureManduckPlan, parseManduckPlan } from '../src/shared/manduckPlan';
import { isPerimeterId } from '../src/shared/manduckPerimeter';
import {
  getMapAssetLocalBounds, getMapObjectVisualAabbs, getObjectWorldTransforms, sampleTerrainHeight, type EditableMap
} from '../src/shared/map';
import { foundationWorldBoundary, measureFoundationAccess } from '../src/shared/mapFoundationAccess';
import type { MapAiSuggestion } from '../src/shared/mapOperations';
import { waterBoundaryContainsPoint, waterBoundaryDistance, waterBoundaryPoints } from '../src/shared/mapWater';
import { manduckCases } from './manduckCases';

interface Call {
  id: string;
  model: string;
  returned?: string;
  status: number;
  finish: string;
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
}

function readJson<T>(dir: string, file: string): T {
  try {
    return JSON.parse(readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Missing or invalid ' + file);
  }
}

// Consume the padded mask. Its zero border prevents row wrapping and diagonal joins.
function largestPatchCells(mask: Uint8Array, stride: number) {
  const pending: number[] = [];
  const offsets = [-1, 1, -stride, stride];
  let largest = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let count = 0;
    mask[start] = 0;
    pending.push(start);
    while (pending.length) {
      const current = pending.pop()!;
      count++;
      for (const offset of offsets) {
        const next = current + offset;
        if (!mask[next]) continue;
        mask[next] = 0;
        pending.push(next);
      }
    }
    largest = Math.max(largest, count);
  }
  return largest;
}

// Same dry-land and projection definitions as the first outdoor study. Keep terrain separate from props and decks.
function measureMap(map: EditableMap) {
  const objects = map.objects.filter(o => o.visible && o.assetId && !o.foundation && !isPerimeterId(o.id));
  const ids = new Set(objects.map(o => o.id));
  const boxes = getMapObjectVisualAabbs(map).filter(b => ids.has(b.objectId));
  const assets = new Map(map.assets?.map(a => [a.id, a]));
  const world = getObjectWorldTransforms(map);
  const mix = { small: 0, medium: 0, large: 0 };
  const mediumIds = new Set<string>();
  for (const o of objects) {
    const asset = assets.get(o.assetId!);
    const t = world.get(o.id);
    if (!asset || !t) throw new Error('Expected hydrated preview and world transforms');
    const { min, max } = getMapAssetLocalBounds(asset);
    const kind = footprintClass((max[0] - min[0]) * t.scale[0], (max[2] - min[2]) * t.scale[2]);
    mix[kind]++;
    if (kind === 'medium') mediumIds.add(o.id);
  }
  const medium = boxes.filter(b => mediumIds.has(b.objectId));
  const water = map.waterBodies.filter(w => w.type !== 'ocean').map(waterBoundaryPoints);
  const sea = Math.max(-Infinity, ...map.waterBodies.filter(w => w.type === 'ocean').map(w => w.level));
  const foundations = map.objects.filter(o => o.visible && o.foundation).map(foundationWorldBoundary);
  const [width, , depth] = map.box.size;
  const levels = new Map<number, number>();
  const stride = width * 2 + 2;
  const farMask = new Uint8Array(stride * (depth * 2 + 2));
  let centerDry = 0, centerCovered = 0, centerFar = 0, emptyRadius = 0;
  let dry = 0, covered = 0, mediumArea = 0, structural = 0, far = 0, minY = Infinity, maxY = -Infinity;
  for (let z = -depth / 2 + 0.25, row = 1; z < depth / 2; z += 0.5, row++) {
    for (let x = -width / 2 + 0.25, col = 1; x < width / 2; x += 0.5, col++) {
      const y = sampleTerrainHeight(map, x, z);
      const level = Math.floor(y + 1e-5);
      levels.set(level, (levels.get(level) ?? 0) + 1);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (y <= sea + 0.02 || water.some(p => waterBoundaryContainsPoint(p, x, z))) continue;
      dry++;
      let dist2 = Infinity;
      for (const { min, max } of boxes) {
        const dx = Math.max(0, min[0] - x, x - max[0]);
        const dz = Math.max(0, min[2] - z, z - max[2]);
        dist2 = Math.min(dist2, dx * dx + dz * dz);
        if (!dist2) break;
      }
      if (!dist2) {
        covered++;
        if (medium.some(b => b.min[0] <= x && b.max[0] >= x && b.min[2] <= z && b.max[2] >= z)) mediumArea++;
      }
      if (!dist2 || foundations.some(p => waterBoundaryContainsPoint(p, x, z))) structural++;
      if (dist2 > 9) {
        far++;
        farMask[row * stride + col] = 1;
      }
      if (Math.abs(x) < 10 && Math.abs(z) < 10) {
        centerDry++;
        if (!dist2) centerCovered++;
        if (dist2 > 9) centerFar++;
      }
      // The model distance is already known. Only check shorelines for a potential new maximum.
      let radius = Math.min(Math.sqrt(dist2), width / 2 - Math.abs(x), depth / 2 - Math.abs(z));
      if (radius > emptyRadius) {
        for (const p of water) radius = Math.min(radius, waterBoundaryDistance(p, x, z));
        emptyRadius = Math.max(emptyRadius, radius);
      }
    }
  }
  if (!dry) throw new Error('No dry terrain samples');
  const access = measureFoundationAccess(map);
  const gameplay = measureManduckGameplay(map, undefined, undefined, MANDUCK_STANDING);
  return {
    stats: {
      total: objects.length, ...mix, dryM2: dry / 4, coverage: covered / dry, withFoundations: structural / dry,
      mediumCoverage: mediumArea / dry, mediumShare: covered ? mediumArea / covered : 0,
      far: far / dry, largestFarM2: largestPatchCells(farMask, stride) / 4,
      centerDryM2: centerDry / 4, centerCoverage: centerDry ? centerCovered / centerDry : null,
      centerFar: centerDry ? centerFar / centerDry : null,
      // Oceans follow the height field and have no fixed shoreline polygon.
      largestEmptyRadius: minY <= sea + 0.02 ? null : emptyRadius,
      dominantMeter: Math.max(...levels.values()) / (width * depth * 4), terrainRange: maxY - minY,
      unreachable: access.unreachable.length, rampIntrusions: access.rampIntrusions.length,
      lowClearance: access.lowClearance.length
    },
    // Existing maps have no opt-in marker, so a zero warning count is not evidence of working stairs.
    continuousFlights: map.objects.filter(o => o.visible && o.foundation?.walkSurface === 'continuous').length,
    gameplay,
    access
  };
}

function readRun(dir: string) {
  const request = readJson<Record<string, unknown>>(dir, 'request.json');
  const map = readJson<EditableMap>(dir, 'preview.json');
  const found = manduckCases.find(c => c.seed === map.seed && c.request.prompt === request.prompt);
  if (!found) throw new Error('Unknown prompt or seed');
  const { key, seed, size } = found;
  // Old recordings omitted this switch. The ledger and repair count still have to agree.
  const settings = { codeRevisionMode: 'first-pass', ...request } as Record<string, unknown>;
  for (const [name, value] of Object.entries(found.request)) {
    if (settings[name] !== value) throw new Error('Mismatched ' + name);
  }
  const library = request.assetLibraryId;
  if (request.reuseExistingAssets && (typeof library !== 'string' || !library)) throw new Error('Missing library ID');
  const has = (file: string) => existsSync(join(dir, file));
  const base = has('base.json') ? readJson<EditableMap>(dir, 'base.json') : undefined;
  for (const source of base ? [base, map] : [map]) {
    if (source.id !== map.id || source.seed !== seed) throw new Error('Mismatched map ID or seed');
    if (source.sceneMode !== 'outdoor' || source.terrain.style !== 'terrace' ||
        source.assetGenerationMode !== 'voxel' || size.some((n, i) => n !== source.box.size[i])) {
      throw new Error('Expected outdoor terrace voxel map with the fixed dimensions');
    }
  }
  if (base?.objects.length) throw new Error('Expected empty base');
  if (has('plan-1-request.json')) {
    const messages = readJson<{ messages: Array<{ role: string; content: string }> }>(dir, 'plan-1-request.json').messages;
    let design;
    try { design = JSON.parse(messages.find(m => m.role === 'user')?.content ?? '{}'); }
    catch { throw new Error('Missing design context'); }
    if (design.seed !== seed || design.theme !== request.prompt) throw new Error('Mismatched design seed or prompt');
  }
  const suggestion = has('result.json') ? readJson<{ suggestion: MapAiSuggestion }>(dir, 'result.json').suggestion : undefined;
  const plan = suggestion?.codePlan;
  if (has('result.json') && (suggestion?.blocked || plan?.repairAttempts !== 0)) {
    throw new Error('Expected an unblocked first pass with repairAttempts=0');
  }
  const rawDesign = has('plan-1.txt') ? readFileSync(join(dir, 'plan-1.txt'), 'utf8').trim().slice(0, 2000) : undefined;
  if (rawDesign && plan?.levelDesign && rawDesign !== plan.levelDesign) throw new Error('Mismatched first design');
  const ledger = has('ledger.json') ? readJson<Call[]>(dir, 'ledger.json') : [];
  if (has('ledger.json')) {
    const models = ledger.length - 2;
    const expected = ['plan-1', 'plan-2', ...Array.from({ length: models }, (_, i) => 'asset-' + (i + 1))];
    const valid = expected.every(id => ledger.some(c => c.id === id && c.status === 200 && c.finish === 'stop' &&
      (c.returned === undefined || c.returned === c.model) &&
      c.model === (id.startsWith('plan-') ? 'gpt-6.3-astra' : 'gpt-6-sol')));
    if (!valid || models > found.request.maxNewAssets ||
        (suggestion && suggestion.generatedAssets.length !== models)) {
      throw new Error('Unexpected calls or incomplete responses in ledger');
    }
  }
  const missingEvidence = ['base.json', 'plan-1-request.json', 'plan-1.txt', 'plan-2.txt', 'result.json', 'ledger.json']
    .filter(name => !has(name) || !statSync(join(dir, name)).size);
  if (!suggestion?.generationTraceId) missingEvidence.push('generationTraceId');
  // A skipped family is a measured outcome. Keep the failed quota in the sample.
  const generated = ledger.length - 2, min = found.request.minNewAssets, max = found.request.maxNewAssets;
  const assetBudget = has('ledger.json') ? {generated,min,max,met:generated>=min && generated<=max} : undefined;
  const standingMap = { ...map, playerHeight: MANDUCK_STANDING.height, playerRadius: MANDUCK_STANDING.radius };
  const brief = parseManduckPlan(plan?.levelDesign ?? rawDesign);
  return {
    dir, key, seed, assetBudget, mapId: map.id, library, verified: !missingEvidence.length, missingEvidence,
    generationTraceId: suggestion?.generationTraceId, repairAttempts: plan?.repairAttempts,
    calls: ledger.map(({ id, model, usage }) => ({ id, model, input: usage?.prompt_tokens,
      cached: usage?.prompt_tokens_details?.cached_tokens, output: usage?.completion_tokens })),
    // Always measure against the actual hydrated preview, not provisional dimensions from a discovery pass.
    manduckReport: brief ? measureManduckPlan(standingMap, brief) : plan?.manduckReport ?? null,
    ...measureMap(standingMap)
  };
}

function runDirs(path: string) {
  if (statSync(path).isFile()) {
    if (basename(path) !== 'preview.json') throw new Error('Expected preview.json or run directory');
    return [dirname(path)];
  }
  const isRun = (dir: string) => existsSync(join(dir, 'preview.json')) || existsSync(join(dir, 'request.json'));
  if (isRun(path)) return [path];
  const dirs = readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(path, e.name)).filter(isRun);
  if (!dirs.length) throw new Error('No runs found');
  return dirs;
}

export function evaluateManduckRuns(paths: string[], baselinePaths: string[] = []) {
  const errors: string[] = [];
  const record = (path: string, e: unknown) => errors.push(path + ' — ' + (e instanceof Error ? e.message : String(e)));
  const collect = (inputs: string[]) => {
    const rows = new Map<number, ReturnType<typeof readRun>>();
    const duplicates = new Set<number>();
    for (const path of inputs) {
      try {
        for (const dir of runDirs(path)) {
          try {
            const row = readRun(dir);
            if (rows.has(row.seed) || duplicates.has(row.seed)) {
              rows.delete(row.seed);
              duplicates.add(row.seed);
              throw new Error('duplicate ' + row.key + ' seed ' + row.seed);
            }
            rows.set(row.seed, row);
          } catch (e) { record(dir, e); }
        }
      } catch (e) { record(path, e); }
    }
    return rows;
  };
  const current = collect(paths), baseline = collect(baselinePaths);
  const comparisons = Array.from(current.values()).flatMap(row => {
    const prev = baseline.get(row.seed);
    if (!prev?.verified || !row.verified) return [];
    if (row.library !== prev.library) {
      errors.push(row.dir + ' — mismatched library');
      return [];
    }
    const keys = Object.keys(row.stats) as Array<keyof typeof row.stats>;
    const delta = Object.fromEntries(keys.map(k => {
      const current = row.stats[k], previous = prev.stats[k];
      return [k, current === null || previous === null ? null : current - previous];
    })) as typeof row.stats;
    return [{ key: row.key, seed: row.seed, delta }];
  });
  return {
    scope: 'Offline geometry estimates only. Ratios in [0,1], distances in metres. No game physics, pathfinding or player sessions.',
    body: MANDUCK_STANDING,
    runs: [...current.values()], baseline: [...baseline.values()], comparisons,
    missing: manduckCases.filter(c => !current.has(c.seed)).map(({ key, seed }) => ({ key, seed })),
    errors
  };
}
