import { setTimeout as delay } from 'node:timers/promises';
import type { EditableMap, MapAsset } from '../shared/map';
import type { ModelProvider, AgentProgressEvent } from '../shared/protocol';
import type { ColorPalette } from '../shared/colorPalette';
import { applyPaletteToModelJson, paletteGenerationBrief } from '../shared/colorPalette';
import { getMandalaMaterial, materialCatalogBrief } from '../shared/mandalaMaterials';
import { generateModel, isConnectionFailure, mountModel, replayModel } from './modelApi';
import { generateMapAssetWithRetry } from './mapAssetGenerationRetry';
import { recordGenerationTrace } from './generationTrace';
import { guardManduckModel, RETAINED_PANEL_METRES } from './manduckModelEnvelope';
import type { MapStore } from './mapStore';
import type { MapAgentOptions } from './mapAi';

export function createMapAssetGenerator(store: MapStore, planningMap: EditableMap, assets: readonly MapAsset[], modelProvider: ModelProvider, colorPalette: ColorPalette | null, signal: AbortSignal, retryConnectionOnly = false): MapAgentOptions['createAsset'] {
  const seededModelSources = new Map<string, Promise<unknown>>();
  return async (request, report) => {
    recordGenerationTrace('asset.request', request);
    const generationPrompt = colorPalette
      ? `${request.prompt}\nChoose matching finishes for ${colorPalette.name}. ${paletteGenerationBrief(colorPalette, request.prompt)}`
      : request.prompt;
    // Retry only the transport, never the whole model job or a consumed SSE stream.
    const fetchImpl: typeof fetch | undefined = retryConnectionOnly ? async (url, init) => {
      try {
        return await fetch(url,init);
      } catch (error) {
        const requestSignal = init?.signal ?? signal;
        if (requestSignal.aborted || !isConnectionFailure(error)) throw error;
        recordGenerationTrace('asset.connection.retry', { name:request.name, attempt:2, error });
        report({status:'retrying', detail:'模型服务连接失败，重试一次'});
        await delay(300, undefined, {signal:requestSignal});
        return fetch(url,init);
      }
    } : undefined;
    const retryOptions = {
      attempts: retryConnectionOnly ? 1 : 3,
      signal,
      onProgress: (event: AgentProgressEvent) => report({
        status: event.phase === 'asset-retrying' ? 'retrying' as const : 'running' as const,
        detail: event.detail ?? event.label
      })
    };
    const variantIndex = request.variantIndex ?? 0;
    const seededFamily = request.seedFamilyKey && (request.variantCount ?? 0) > 1;
    let generatedModelJson: unknown;
    if (request.mountOnAssetId) {
      const primary = assets.find((asset) => asset.id === request.mountOnAssetId);
      if (!primary) throw new Error('map_asset_generation_failed:mount_source_missing');
      report({ status: 'running', detail: '通过现有 Mount 接口添加固定配件（一次装配请求）' });
      recordGenerationTrace('asset.mount.request', { sourceAssetId: primary.id, name: request.name });
      const accessory = `${generationPrompt}\nWhile building the accessory, put a catalog-material tag with the matching ID on each applicable part. Omit unmatched finishes. ${materialCatalogBrief}`;
      generatedModelJson = await mountModel(primary.modelJson, accessory, request.prompt, {
        providers: [modelProvider], fetchImpl, signal
      });
    } else if (seededFamily) {
      let source = seededModelSources.get(request.seedFamilyKey!);
      if (!source) {
        source = generateMapAssetWithRetry(request.name, () => generateModel(generationPrompt, {
          mode: request.mode,
          providers: [modelProvider], fetchImpl,
          seeded: true,
          seed: mapAssetVariantSeed(planningMap.seed, request.seedFamilyKey!, 0),
          signal,
          onStage: (stage) => report({ status: 'running', detail: stage.stage })
        }), retryOptions);
        seededModelSources.set(request.seedFamilyKey!, source);
      }
      generatedModelJson = variantIndex === 0
        ? await source
        : await generateMapAssetWithRetry(
            request.name,
            async () => replayModel(
              await source,
              mapAssetVariantSeed(planningMap.seed, request.seedFamilyKey!, variantIndex),
              { signal, fetchImpl }
            ),
            retryOptions
          );
    } else {
      generatedModelJson = await generateMapAssetWithRetry(request.name, () => generateModel(generationPrompt, {
        mode: request.mode,
        providers: [modelProvider], fetchImpl,
        signal,
        onStage: (stage) => report({ status: 'running', detail: stage.stage })
      }), retryOptions);
    }
    if (request.plannedDimensions && !request.mountOnAssetId) {
      const checked = guardManduckModel(generatedModelJson, request.plannedDimensions);
      generatedModelJson = checked.modelJson;
      if (checked.thinBoxes.length) {
        recordGenerationTrace('asset.thin-panels', { name: request.name, ids: checked.thinBoxes, metres: RETAINED_PANEL_METRES });
      }
      if (checked.omitted.length) {
        recordGenerationTrace('asset.invalid-boxes', { name: request.name, omitted: checked.omitted });
        report({ status: 'running', detail: '主体尺寸正常，已隔离异常装饰 ' + checked.omitted.join('、') });
      }
      generatedModelJson = keepPaintedDetails(generatedModelJson);
    }
    const modelJson = colorPalette
      ? applyPaletteToModelJson(generatedModelJson, colorPalette)
      : generatedModelJson;
    return store.saveAsset({
      name: request.name,
      prompt: request.prompt,
      tags: request.tags,
      light: request.light,
      modelJson,
      mode: request.mode,
      provider: modelProvider
    });
  };
}

// A plain swatch replaces every vertex colour at render time. Treat repeated
// colours on generated panels as paint, leaving the physical tags and any
// real texture, reflectance, glass or manually authored finish in place.
function keepPaintedDetails(modelJson: unknown): unknown {
  type Node = {
    tags?: Array<{ tag?: string; value?: string }>;
    mesh?: { color?: number; material?: Record<string, unknown> };
  };
  const nodes = (modelJson as { nodes?: Node[] } | null)?.nodes;
  if (!Array.isArray(nodes)) return modelJson;
  const groups = new Map<string, { colors: Set<number>; members: Node[] }>();
  for (const node of nodes) {
    const color = node?.mesh?.color;
    const mat = node?.mesh?.material;
    if (typeof color !== 'number' || !mat || Object.keys(mat).length !== 1 || !Array.isArray(node.tags)) continue;
    const finish = getMandalaMaterial(mat.materialId);
    if (!finish || finish.method !== '原模型基色' || finish.category === '玻璃' ||
      finish.metalness !== undefined || finish.roughness !== undefined ||
      !node.tags.some(t => t?.tag === 'catalog-material' && t.value === finish.id)) continue;
    const group = groups.get(finish.id) ?? { colors: new Set<number>(), members: [] as Node[] };
    group.colors.add(color);
    group.members.push(node);
    groups.set(finish.id, group);
  }
  const painted = new Set([...groups.values()].flatMap(g => g.colors.size > 1 ? g.members : []));
  if (!painted.size) return modelJson;
  return {
    ...modelJson as object,
    nodes: nodes.map(node => painted.has(node) ? { ...node, mesh: { ...node.mesh, material: {} } } : node)
  };
}

function mapAssetVariantSeed(mapSeed: number, familyKey: string, variantIndex: number): number {
  let hash = Math.trunc(mapSeed) >>> 0;
  for (const character of `${familyKey}:${variantIndex}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  return hash;
}
