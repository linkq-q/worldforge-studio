import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  MODEL_API_BASE,
  MODEL_PROVIDERS,
  type AgentProgressEvent,
  type ChatProvider,
  type ModelProvider,
  type ModelJobState
} from '../shared/protocol';
import materialTagVocabulary from '@voxel-studio/render-runtime/model/material-tags-v1.json';
import type { ModelGenerationMode } from '../shared/modelGenerationMode';
import { enforceReadableFoliageColors } from '../shared/modelColorPolicy';
import { bindGeneratedMaterialIds, MANDALA_MATERIALS, materialCatalogBrief } from '../shared/mandalaMaterials';
import { generationTraceId, recordGenerationTrace } from './generationTrace';
import { currentCodexRun, requestCodexCompletion } from './codexBridge';

const GENERATION_MATERIAL_TAG_FIELDS = [
  'mode', 'status', 'values', 'variantEnum', 'description', 'inherits', 'exclusiveRenderSlot'
] as const;
const generationMaterialTagVocabulary = compactMaterialTagVocabulary(materialTagVocabulary);

export interface ModelApiOptions {
  apiBase?: string;
  providers?: readonly ModelProvider[];
  mode?: ModelGenerationMode;
  materialTags?: unknown | false;
  preservePaint?: boolean;
  gameScope?: 'manduck-library';
  seeded?: boolean;
  seed?: number;
  fetchImpl?: typeof fetch;
  onStage?: (stage: Partial<ModelJobState>) => void;
  signal?: AbortSignal;
}

export interface ParsedSseResult {
  modelJson: unknown | null;
  error: string | null;
  stages: string[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | readonly ChatMessageContentPart[];
}

export type ChatMessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export interface ChatApiOptions {
  apiBase?: string;
  provider?: ChatProvider;
  temperature?: number;
  maxTokens?: number;
  thinking?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (event: AgentProgressEvent) => void;
  reasoningLogPath?: string | false;
  traceStage?: string;
  maxAttempts?: 1 | 2 | 3;
  retryConnectionOnly?: boolean;
  /** Map design/layout only. Replay the same request once on a broken stream or temporary gateway failure. */
  retryInterruptedStream?: boolean;
}

/** A failed chat transport that still delivered model output to the caller. */
export class ChatPartialResponseError extends Error {
  constructor(message: string, readonly partialContent: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ChatPartialResponseError';
  }
}

interface ChatApiResponse {
  ok?: boolean;
  content?: string;
  reasoning?: string;
  error?: string;
  streamEvents?: string[];
}

export function parseSseModel(text: string): ParsedSseResult {
  let modelJson: unknown | null = null;
  let error: string | null = null;
  const stages: string[] = [];
  const blocks = text.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (dataLines.length === 0) continue;

    const payload = dataLines.join('\n');
    try {
      const event = JSON.parse(payload) as { stage?: string; done?: boolean; modelJson?: unknown; error?: string; errorDetail?: { hint?: string } };
      if (event.stage) stages.push(event.stage);
      if (event.stage === 'error') {
        error = event.errorDetail?.hint ?? event.error ?? '模型生成失败';
      }
      if (event.done || event.stage === 'result') {
        modelJson = event.modelJson ?? null;
      }
    } catch {
      error = '模型生成返回了无法解析的数据';
    }
  }

  return { modelJson, error, stages };
}

async function readSseModelResponse(
  response: Response,
  onStage?: ModelApiOptions['onStage'],
  observe?: (type: string, value: unknown) => void
): Promise<ParsedSseResult> {
  if (!response.body) {
    const raw = await response.text();
    observe?.('sse', { raw });
    const parsed = parseSseModel(raw);
    for (const stage of parsed.stages) onStage?.({ status: 'stage', stage });
    return parsed;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let modelJson: unknown | null = null;
  let error: string | null = null;
  const stages: string[] = [];
  const consume = (block: string) => {
    if (!block.trim()) return;
    observe?.('sse', { raw: block });
    const parsed = parseSseModel(block);
    if (parsed.modelJson !== null) modelJson = parsed.modelJson;
    if (parsed.error) error = parsed.error;
    for (const stage of parsed.stages) {
      stages.push(stage);
      onStage?.({ status: 'stage', stage });
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      observe?.('chunk', { bytes: value?.byteLength ?? 0, done });
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) consume(block);
      if (done) break;
    }
    consume(buffer);
  } catch (error) {
    observe?.('stream.error', { error, unparsedTail: buffer });
    throw error;
  }
  return { modelJson, error, stages };
}

/** Existing Studio API: preserve the source asset; callers save the result as a new asset. */
export async function mountModel(primary: unknown, secondary: unknown, description: string, options: ModelApiOptions = {}): Promise<unknown> {
  options.signal?.throwIfAborted();
  const response = await (options.fetchImpl ?? fetch)(`${options.apiBase ?? MODEL_API_BASE}/api/mount`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ primary, secondary, description, provider: assetProviders(options)[0] }),
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(300_000)]) : AbortSignal.timeout(300_000)
  });
  const data = await response.json() as { ok?: boolean; modelJson?: { nodes?: unknown[] }; error?: string };
  if (!response.ok || !data.ok || !Array.isArray(data.modelJson?.nodes) || !data.modelJson.nodes.length) {
    throw new Error(`map_asset_generation_failed:mount:${data.error ?? response.status}`);
  }
  return bindGeneratedMaterialIds(data.modelJson);
}

export async function generateModel(description: string, options: ModelApiOptions = {}): Promise<unknown> {
  options.signal?.throwIfAborted();
  const fetcher = options.fetchImpl ?? fetch;
  const apiBase = options.apiBase ?? MODEL_API_BASE;
  const providers = assetProviders(options);
  const mode = options.mode ?? 'voxel';
  const materialTags = resolveMaterialTags(options.materialTags);
  const errors: string[] = [];

  for (const provider of providers) {
    options.signal?.throwIfAborted();
    options.onStage?.({ status: 'running', stage: `provider:${provider}` });
    const requestId = randomUUID();
    const started = Date.now();
    const body = {
      description, provider, mode,
      ...(mode === 'voxel-pro' && options.gameScope === 'manduck-library'
        ? { gameScope:options.gameScope, resilient:false, forceProvider:true } : {}),
      ...(options.seeded ? { seeded: true, ...(Number.isFinite(options.seed) ? { seed: Math.trunc(options.seed!) } : {}) } : {}),
      ...(materialTags ? { materialTags } : {})
    };
    recordGenerationTrace('model.request', { requestId, operation: 'generate', body });
    try {
      const resp = await fetcher(`${apiBase}/api/generate/model`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options.signal
      });
      recordGenerationTrace('model.headers', { requestId, status: resp.status, elapsedMs: Date.now() - started });
      if (!resp.ok) {
        recordGenerationTrace('model.response', { requestId, status: resp.status, raw: await resp.text() });
        errors.push(`${provider}: HTTP ${resp.status}`);
        continue;
      }
      const parsed = await readSseModelResponse(resp, options.onStage, (type, value) => recordGenerationTrace(`model.${type}`, { requestId, value }));
      recordGenerationTrace('model.response', { requestId, elapsedMs: Date.now() - started, response: parsed });
      if (parsed.error) {
        errors.push(`${provider}: ${parsed.error}`);
        continue;
      }
      if (parsed.modelJson) return bindGeneratedMaterialIds(enforceReadableFoliageColors(parsed.modelJson), options.preservePaint);
      errors.push(`${provider}: 未返回模型数据`);
    } catch (error) {
      recordGenerationTrace('model.error', { requestId, elapsedMs: Date.now() - started, error });
      if (options.signal?.aborted || isAbortError(error)) throw error;
      errors.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  throw new Error(errors.join(' | ') || '所有模型 provider 均失败');
}

export async function replayModel(
  modelJson: unknown,
  seed: number,
  options: Pick<ModelApiOptions, 'apiBase' | 'fetchImpl' | 'signal' | 'preservePaint'> = {}
): Promise<unknown> {
  options.signal?.throwIfAborted();
  const requestId = randomUUID();
  const started = Date.now();
  const body = { modelJson, seed: Math.trunc(seed) };
  recordGenerationTrace('model.request', { requestId, operation: 'replay', body });
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `${options.apiBase ?? MODEL_API_BASE}/api/generate/replay`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: options.signal }
    );
    const raw = await response.text();
    recordGenerationTrace('model.response', { requestId, status: response.status, elapsedMs: Date.now() - started, raw });
    const json = JSON.parse(raw) as { ok?: boolean; modelJson?: unknown; error?: string };
    if (response.ok && json.ok && json.modelJson) return bindGeneratedMaterialIds(enforceReadableFoliageColors(json.modelJson), options.preservePaint);
    throw new Error(json.error ?? `HTTP ${response.status}`);
  } catch (error) {
    recordGenerationTrace('model.error', { requestId, elapsedMs: Date.now() - started, error });
    throw error;
  }
}

export async function refineModel(modelJson: unknown, description: string, options: ModelApiOptions = {}): Promise<unknown> {
  options.signal?.throwIfAborted();
  const fetcher = options.fetchImpl ?? fetch;
  const apiBase = options.apiBase ?? MODEL_API_BASE;
  const providers = assetProviders(options);
  const materialTags = resolveMaterialTags(options.materialTags);
  const errors: string[] = [];

  for (const provider of providers) {
    options.signal?.throwIfAborted();
    options.onStage?.({ status: 'running', stage: `provider:${provider}` });
    const requestId = randomUUID();
    const started = Date.now();
    const body = { modelJson, description, provider, ...(materialTags ? { materialTags } : {}) };
    recordGenerationTrace('model.request', { requestId, operation: 'refine', body });
    try {
      const resp = await fetcher(`${apiBase}/api/refine/model`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options.signal
      });
      const raw = await resp.text();
      recordGenerationTrace('model.response', { requestId, status: resp.status, elapsedMs: Date.now() - started, raw });
      const json = JSON.parse(raw) as { ok?: boolean; modelJson?: unknown; error?: string };
      if (resp.ok && json.ok && json.modelJson) return bindGeneratedMaterialIds(enforceReadableFoliageColors(json.modelJson));
      errors.push(`${provider}: ${json.error ?? `HTTP ${resp.status}`}`);
    } catch (error) {
      recordGenerationTrace('model.error', { requestId, elapsedMs: Date.now() - started, error });
      if (options.signal?.aborted || isAbortError(error)) throw error;
      errors.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  throw new Error(errors.join(' | ') || '所有 refine provider 均失败');
}

// Only use this at the fetch boundary, before receiving a Response. A plain
// "fetch failed", a reset or a backend's 5xx can follow a billable generation.
const connectCodes = new Set(['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT']);
export function isConnectionFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object' || isAbortError(error) || error instanceof ChatPartialResponseError) return false;
  const cause = ('cause' in error && error.cause) || error;
  if (cause instanceof AggregateError) return cause.errors.length > 0 && cause.errors.every(isConnectionFailure);
  if (!cause || typeof cause !== 'object' || !('code' in cause)) return false;
  return connectCodes.has(String(cause.code)) ||
    // Node emits this specific reset before a TLS socket can send HTTP.
    // Other resets can happen after a billable request was accepted.
    (cause.code === 'ECONNRESET' && 'message' in cause &&
      cause.message === 'Client network socket disconnected before secure TLS connection was established') ||
    (cause.code === 'ETIMEDOUT' && 'syscall' in cause && cause.syscall === 'connect');
}

function interruptedTransport(error: unknown): boolean {
  for (let depth=0; depth<4 && error && typeof error==='object'; depth++) {
    if ('code' in error && ['ECONNRESET','EPIPE','UND_ERR_SOCKET','UND_ERR_BODY_TIMEOUT'].includes(String(error.code))) return true;
    if (error instanceof Error && /response stream (?:was )?interrupted|^chat_stream_failed$|^terminated$/i.test(error.message)) return true;
    error='cause' in error ? error.cause : undefined;
  }
  return false;
}

export async function llmChat(messages: readonly ChatMessage[], options: ChatApiOptions = {}): Promise<string> {
  if (currentCodexRun()) {
    const stage = options.traceStage ?? 'chat';
    recordGenerationTrace('chat.codex.request', { stage, messages });
    const content = await requestCodexCompletion(messages, stage, options.signal);
    recordGenerationTrace('chat.codex.response', { stage, content });
    return content;
  }
  const fetcher = options.fetchImpl ?? fetch;
  const url = `${options.apiBase ?? MODEL_API_BASE}/api/chat`;
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Connection: 'close'
    },
    body: JSON.stringify({
      messages,
      temperature: options.temperature ?? 0.2,
      maxTokens: options.maxTokens ?? 1000,
      provider: options.provider ?? 'gpt',
      stream: true,
      thinking: options.thinking ?? true
    }),
    signal: options.signal
  };
  const requestId = randomUUID();
  const startedAt = new Date().toISOString();
  const reasoningLogPath = resolveReasoningLogPath(options);
  const trace = (type: string, data: Record<string, unknown>) => recordGenerationTrace(type, {
    requestId, stage: options.traceStage ?? 'chat', ...data
  });
  trace('chat.request', { startedAt, body: JSON.parse(String(init.body)) });
  let lastError: unknown;
  const maxAttempts = Math.min(options.maxAttempts ?? 3, options.retryConnectionOnly || options.retryInterruptedStream ? 2 : 3);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    options.signal?.throwIfAborted();
    const attemptStartedAt = Date.now();
    trace('chat.attempt.start', { attempt });
    options.onProgress?.({
      phase: 'consulting',
      label: '正在连接上游模型流',
      detail: `请求 ${attempt}/${maxAttempts}`
    });
    let response: Response;
    let receivedHeaders = false;
    let accepted = false;
    let data: ChatApiResponse;
    try {
      response = await fetcher(url, init);
      receivedHeaders = true;
      accepted = response.ok;
      const streaming = String(response.headers.get('content-type')).includes('text/event-stream');
      trace('chat.headers', { attempt, status: response.status, contentType: response.headers.get('content-type'), elapsedMs: Date.now() - attemptStartedAt });
      if (response.ok) options.onProgress?.({
        phase: 'consulting',
        label: streaming ? '上游模型流已连接' : '上游未返回流式日志',
        detail: streaming ? '等待推理摘要' : '本次使用兼容 JSON 响应'
      });
      else options.onProgress?.({ phase: 'consulting', label: `模型服务返回 HTTP ${response.status}` });
      if (options.retryInterruptedStream && attempt < maxAttempts && [502, 503, 504].includes(response.status)) {
        trace('chat.gateway.retry', { attempt, status: response.status });
        await response.body?.cancel().catch(() => {});
        await abortableDelay(500, options.signal);
        continue;
      }
      data = await readChatApiResponse(response, options.onProgress, (type, value) => trace(`chat.${type}`, { attempt, value }), options.retryInterruptedStream);
      trace('chat.response', { attempt, status: response.status, elapsedMs: Date.now() - attemptStartedAt, response: data });
      if (reasoningLogPath) {
        try {
          await appendReasoningLog(reasoningLogPath, {
            requestId,
            ...(generationTraceId() ? { generationTraceId: generationTraceId() } : {}),
            startedAt,
            completedAt: new Date().toISOString(),
            provider: options.provider ?? 'gpt',
            attempt,
            transport: streaming ? 'sse' : 'json',
            events: data.streamEvents ?? [],
            reasoning: data.reasoning ?? '',
            reasoningAvailable: Boolean(data.reasoning?.trim()),
            ok: response.ok && data.ok === true,
            ...(data.error ? { error: data.error } : {})
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          console.warn(`[modelApi] reasoning log write failed: ${detail}`);
          options.onProgress?.({ phase: 'consulting', label: '思考日志保存失败', detail });
        }
      }
    } catch (error) {
      trace('chat.attempt.error', { attempt, elapsedMs: Date.now() - attemptStartedAt, error, cancelled: options.signal?.aborted || isAbortError(error) });
      if (options.signal?.aborted || isAbortError(error)) throw error;
      if (options.retryInterruptedStream && attempt < maxAttempts && (!receivedHeaders || accepted) && interruptedTransport(error)) {
        options.onProgress?.({phase:'consulting',label:'连接中断，重试当前步骤'});
        await abortableDelay(500,options.signal);
        continue;
      }
      if (options.retryConnectionOnly && receivedHeaders) throw error;
      if (attempt === maxAttempts || (options.retryConnectionOnly && !isConnectionFailure(error))) {
        if (error instanceof ChatPartialResponseError) throw error;
        throw new Error('chat_service_unreachable');
      }
      lastError = error;
      await abortableDelay(300, options.signal);
      continue;
    }

    if (response.ok && data.ok && typeof data.content === 'string' && data.content.trim()) {
      return data.content;
    }
    const message = data.error || (typeof data.content === 'string' ? 'Empty AI response' : `chat_http_${response.status}`);
    const error = typeof data.content === 'string' && data.content.trim()
      ? new ChatPartialResponseError(message, data.content)
      : new Error(message);
    trace('chat.attempt.rejected', { attempt, error });
    if (options.retryInterruptedStream && response.ok && attempt < maxAttempts && interruptedTransport(error)) {
      options.onProgress?.({phase:'consulting',label:'响应中断，重试当前步骤'});
      await abortableDelay(500,options.signal);
      continue;
    }
    if (options.retryConnectionOnly || !isRetryableChatResponse(data, response.status) || attempt === maxAttempts) throw error;
    lastError = error;
    await abortableDelay(/overload|rate.?limit|server busy/i.test(data.error ?? '') ? attempt * 1000 : 300, options.signal);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'chat_fetch_failed'));
}

function assetProviders(options: ModelApiOptions): readonly ModelProvider[] {
  if (!currentCodexRun()) return options.providers ?? MODEL_PROVIDERS;
  const providers = options.providers ?? ['deepseek'];
  if (providers.includes('gpt')) throw new Error('codex_asset_gpt_provider_forbidden');
  return providers;
}

async function readChatApiResponse(
  response: Response,
  onProgress?: ChatApiOptions['onProgress'],
  observe?: (type: string, value: unknown) => void,
  checkCompletion = false
): Promise<ChatApiResponse> {
  if (!String(response.headers.get('content-type')).includes('text/event-stream')) {
    const raw = await response.text();
    observe?.('raw-json', { raw });
    let data: ChatApiResponse;
    try {
      data = JSON.parse(raw) as ChatApiResponse;
    } catch (error) {
      if (!response.ok) return { ok: false, error: `chat_http_${response.status}` };
      throw error;
    }
    const reasoning = data.reasoning?.trim();
    if (reasoning) onProgress?.({
      phase: 'consulting',
      label: '模型返回思考过程',
      detail: reasoning.slice(-4_000)
    });
    return data;
  }
  if (!response.body) return { ok: false, error: 'Empty AI response' };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  let error = '';
  const streamEvents = new Set<string>();
  let openAiChunks = false;
  let complete = false;
  // Reasoning deltas can arrive dozens of times per second; forwarding every
  // one floods the client progress panel and freezes its main thread. Coalesce
  // them into at most one summary per interval, flushed once at stream end.
  const REASONING_REPORT_MIN_INTERVAL_MS = 400;
  let lastReasoningReportAt = 0;
  let pendingReasoningReport = false;
  const reportReasoning = (label = '模型正在推理并返回摘要', force = false) => {
    const now = Date.now();
    if (!force && lastReasoningReportAt > 0 && now - lastReasoningReportAt < REASONING_REPORT_MIN_INTERVAL_MS) {
      pendingReasoningReport = true;
      return;
    }
    lastReasoningReportAt = now;
    pendingReasoningReport = false;
    onProgress?.({
      phase: 'consulting',
      label,
      detail: reasoning.slice(-4_000)
    });
  };
  const consume = (block: string) => {
    if (!block.trim()) return;
    observe?.('sse', { raw: block });
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    const data = dataLines.join('\n');
    if (data === '[DONE]') { complete=true; return; }
    const payload = JSON.parse(data) as {
      type?: string;
      delta?: string;
      text?: string;
      summary?: string;
      content?: string;
      stage?: string;
      reasoning?: string;
      error?: string | { message?: string };
      ok?: boolean;
      done?: boolean;
      choices?: Array<{
        finish_reason?: string | null;
        delta?: { content?: string; reasoning_content?: string };
        message?: { content?: string };
      }>;
    };
    const type = payload.type ?? event;
    const stage = payload.stage ?? event;
    if (payload.choices?.[0]?.delta || type==='response.output_text.delta') openAiChunks=true;
    if (payload.choices?.[0]?.finish_reason || type==='response.completed' || type==='response.output_text.done' ||
        stage==='result' || stage==='done' || payload.done) complete=true;
    streamEvents.add(payload.stage ?? payload.type ?? event);
    // Some relays finish an HTTP 200 stream with just {error:{message}}.
    // Keep the partial text for diagnosis but never pass it off as a complete plan.
    if (payload.error || event === 'error' || type === 'response.error' || type === 'response.failed' || payload.stage === 'error' || payload.ok === false) {
      error = (typeof payload.error === 'string' ? payload.error : payload.error?.message) || 'chat_stream_failed';
    }
    if (stage === 'thinking_start') {
      onProgress?.({ phase: 'consulting', label: '模型正在思考', detail: '等待思考结果' });
      return;
    }
    if (stage === 'thinking_done') {
      const returnedReasoning = payload.reasoning ?? payload.summary ?? payload.text;
      if (typeof returnedReasoning === 'string' && returnedReasoning.trim()) {
        reasoning = returnedReasoning;
        reportReasoning('模型返回思考过程', true);
      }
      onProgress?.({ phase: 'consulting', label: '模型思考完成', detail: '正在接收正式回复' });
      return;
    }
    if (stage === 'done' || event === 'done' || payload.done === true) {
      content = payload.content ?? payload.choices?.[0]?.message?.content ?? content;
      reasoning = payload.reasoning?.trim() || reasoning;
      if (reasoning) reportReasoning('模型返回思考过程', true);
      return;
    }
    if (stage === 'text' || event === 'text') {
      content += payload.text ?? payload.delta ?? '';
      return;
    }
    const chatDelta = payload.choices?.[0]?.delta;
    const reasoningDelta = chatDelta?.reasoning_content
      ?? payload.reasoning
      ?? ((payload.stage?.startsWith('thinking') || payload.stage?.startsWith('reasoning')) ? payload.text : undefined);
    if (reasoningDelta || type === 'response.reasoning_summary_text.delta' || event.startsWith('thinking') || event.startsWith('reasoning')) {
      reasoning += reasoningDelta ?? payload.delta ?? payload.text ?? payload.summary ?? '';
      reportReasoning();
      return;
    }
    if (type === 'response.reasoning_summary_text.done') {
      reasoning = payload.text ?? reasoning;
      reportReasoning();
      return;
    }
    if (type === 'response.output_text.delta' || event === 'content' || event === 'output_text' || event === 'text' || type === 'text') {
      content += payload.delta ?? payload.text ?? payload.content ?? '';
      return;
    }
    if (chatDelta?.content) {
      content += chatDelta.content;
      return;
    }
    if (type === 'response.output_text.done') {
      content = payload.text ?? content;
      return;
    }
    if (event === 'result' || type === 'result') {
      content = payload.content ?? payload.choices?.[0]?.message?.content ?? content;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      observe?.('chunk', { bytes: value?.byteLength ?? 0, done });
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) consume(block);
      if (done) break;
    }
    consume(buffer);
    if (checkCompletion && !error && openAiChunks && !complete) error='Upstream response stream was interrupted';
  } catch (error) {
    observe?.('stream.error', { error, partialContent: content, partialReasoning: reasoning, unparsedTail: buffer });
    if (!isAbortError(error) && content.trim()) throw new ChatPartialResponseError(
      error instanceof Error ? error.message : 'chat_stream_failed', content, { cause: error });
    throw error;
  }
  if (pendingReasoningReport) reportReasoning('模型正在推理并返回摘要', true);
  return content.trim()
    ? { ok: !error, content, reasoning, streamEvents: [...streamEvents], ...(error ? { error } : {}) }
    : { ok: false, reasoning, streamEvents: [...streamEvents], error: error || 'Empty AI response' };
}

function resolveReasoningLogPath(options: ChatApiOptions): string | null {
  if (options.reasoningLogPath === false) return null;
  if (typeof options.reasoningLogPath === 'string') return options.reasoningLogPath;
  if (options.fetchImpl) return null;
  if (process.env.WORLDFORGE_REASONING_LOG_PATH) return process.env.WORLDFORGE_REASONING_LOG_PATH;
  const dataDir = process.env.WORLDFORGE_DATA_DIR ?? path.join(process.cwd(), 'data', 'map-editor');
  return path.join(dataDir, 'logs', `model-reasoning-${new Date().toISOString().slice(0, 10)}.jsonl`);
}

async function appendReasoningLog(filePath: string, record: Record<string, unknown>): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await appendFile(filePath, `${JSON.stringify(record)}\n`, 'utf8');
}

function isRetryableChatResponse(data: { ok?: boolean; content?: string; error?: string }, status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504
    || /overload|rate.?limit|server busy/i.test(data.error ?? '')
    || /empty ai response/i.test(data.error ?? '')
    || /terminated/i.test(data.error ?? '')
    || (data.ok === true && typeof data.content === 'string' && !data.content.trim());
}

function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function resolveMaterialTags(value: unknown | false | undefined): unknown | null {
  if (value === false) return null;
  if (value && typeof value === 'object') return value;
  return generationMaterialTagVocabulary;
}

function compactMaterialTagVocabulary(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const vocabulary = value as Record<string, unknown>;
  const sourceTags = vocabulary.tags;
  if (!sourceTags || typeof sourceTags !== 'object' || Array.isArray(sourceTags)) return value;
  const tags = Object.fromEntries(Object.entries(sourceTags as Record<string, unknown>)
    .filter(([, definition]) => (
      definition && typeof definition === 'object' && !Array.isArray(definition)
      && (definition as Record<string, unknown>).status !== 'notImplemented'
    ))
    .map(([name, definition]) => {
      const source = definition as Record<string, unknown>;
      const compact = Object.fromEntries(GENERATION_MATERIAL_TAG_FIELDS
        .filter((field) => source[field] !== undefined)
        .map((field) => [field, source[field]]));
      return [name, compact];
    }));
  return { version: vocabulary.version, tags: { ...tags, 'catalog-material': {
    mode: 'enum', status: 'implemented', inherits: true, values: MANDALA_MATERIALS.map(m => m.id),
    description: `Assign a fitting finish alongside each part's physical base tag. Reuse indoor and outdoor sources freely by surface and color. Group only identical surfaces. Omit if unmatched. ${materialCatalogBrief}`
  } } };
}

