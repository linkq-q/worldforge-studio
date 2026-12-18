import { CODE_PLAN_MODE_OPTIONS, type CodePlanMode } from './codePlanModes';

export type Vec3 = [number, number, number];

export const PLAYER_MOVE_SPEED = 4.2;
export const PLAYER_SPRINT_MULTIPLIER = 1.6;
export const SPECTATOR_MOVE_SPEED = 8;
export const PLAYER_JUMP_HEIGHT_MULTIPLIER = 1.5;
export const PLAYER_JUMP_SPEED = 6.5 * Math.sqrt(PLAYER_JUMP_HEIGHT_MULTIPLIER);
export const PLAYER_GRAVITY = 18;

export const DEFAULT_INPUT: InputState = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  up: false,
  down: false,
  sprint: false,
  yaw: 0,
  pitch: 0
};

export const MODEL_API_BASE = 'https://voxelstudio.site';
export const MODEL_PROVIDERS = ['fireworks', 'glm', 'gpt', 'deepseek'] as const;
export type ModelProvider = typeof MODEL_PROVIDERS[number];
export const CHAT_PROVIDER_OPTIONS = [
  { key: 'gpt', label: 'GPT', disabled: false },
  { key: 'glm', label: 'GLM 5', disabled: true },
  { key: 'fireworks', label: 'GLM 5.1', disabled: true },
  { key: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', disabled: true }
] as const;
export type ChatProvider = typeof CHAT_PROVIDER_OPTIONS[number]['key'];
export type MapCodePromptMode = 'main' | 'standard' | 'minimal' | 'coupled' | `teacher-${CodePlanMode}`;
export type MapCodeRevisionMode = 'repair' | 'first-pass';
export type MapCodeSpatialPolicy = 'repair' | 'diagnose';

export function defaultMapCodeRevisionMode(prompt: MapCodePromptMode | undefined, mode: 'generate' | 'refine' = 'generate'): MapCodeRevisionMode {
  return prompt === 'main' && mode === 'generate' ? 'first-pass' : 'repair';
}

export function normalizeMapCodePromptMode(value: unknown): MapCodePromptMode {
  if (value === 'main' || value === 'standard' || value === 'minimal' || value === 'coupled') return value;
  if (typeof value === 'string' && value.startsWith('teacher-')
    && CODE_PLAN_MODE_OPTIONS.some((option) => option.key === value.slice(8))) {
    return value as MapCodePromptMode;
  }
  return 'standard';
}

export function teacherCodePlanMode(value: MapCodePromptMode): CodePlanMode | null {
  return value.startsWith('teacher-') ? value.slice(8) as CodePlanMode : null;
}

export function isModelProvider(value: unknown): value is ModelProvider {
  return typeof value === 'string' && MODEL_PROVIDERS.some((provider) => provider === value);
}

export function modelProviderForChatProvider(provider: ChatProvider): ModelProvider {
  return provider === 'deepseek-v4-pro' ? 'deepseek' : provider;
}

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  sprint: boolean;
  yaw: number;
  pitch: number;
}

export interface ModelJobState {
  status: 'queued' | 'running' | 'stage' | 'success' | 'error' | 'cancelled';
  stage?: string;
  message?: string;
}

export interface AgentAssetProgress {
  key: string;
  name: string;
  status: 'queued' | 'running' | 'retrying' | 'success' | 'failed';
  slot?: number;
  detail?: string;
}

export const MAP_ASSET_GENERATION_CONCURRENCY = 6;

export interface AgentProgressEvent {
  phase:
    | 'planning'
    | 'composing'
    | 'consulting'
    | 'checking-assets'
    | 'resolving-assets'
    | 'generating-asset'
    | 'asset-retrying'
    | 'replanning'
    | 'compiling'
    | 'reviewing'
    | 'validating'
    | 'repairing'
    | 'complete'
    | 'failed';
  label: string;
  current?: number;
  total?: number;
  detail?: string;
  assets?: AgentAssetProgress[];
}
