import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/client/mapEditor.ts', import.meta.url), 'utf8');
const httpSource = readFileSync(new URL('../src/server/mapHttp.ts', import.meta.url), 'utf8');
const mapAiSource = readFileSync(new URL('../src/server/mapAi.ts', import.meta.url), 'utf8');

describe('map AI controls', () => {
  it('keeps map generation palette independent and disabled by default', () => {
    expect(source).toContain("private mapAiPaletteId = '';");
    expect(source).toContain('palette.id === this.mapAiPaletteId');
    expect(source).toContain('this.mapAiPaletteId = (event.target as HTMLSelectElement).value;');
    expect(source).toContain('paletteId: this.mapAiPaletteId || undefined');
    expect(source).not.toContain('paletteId: this.selectedPaletteId || undefined');
  });

  it('renders, persists and sends independent Scene Code modes', () => {
    expect(source).toContain("private mapAiCodePromptMode: MapCodePromptMode = 'main';");
    expect(source).toContain("this.revisionOverride ?? defaultMapCodeRevisionMode(this.mapAiCodePromptMode)");
    expect(source).toContain("private mapAiCodeSpatialPolicy: MapCodeSpatialPolicy = 'diagnose';");
    expect(source).toContain('id="map-ai-code-prompt-mode"');
    expect(source).toContain('value="main"');
    expect(source).toContain('value="coupled"');
    expect(source).toContain('id="map-ai-code-revision-mode"');
    expect(source).toContain('id="map-ai-code-spatial-policy"');
    expect(source.match(/codePromptMode: this\.mapAiCodePromptMode/g)).toHaveLength(3);
    expect(source.match(/codeRevisionMode: this\.mapAiCodeRevisionMode/g)).toHaveLength(2);
    expect(source).toContain("defaultMapCodeRevisionMode(this.mapAiCodePromptMode, mode)");
    expect(source.match(/codeSpatialPolicy: this\.mapAiCodeSpatialPolicy/g)).toHaveLength(3);
    expect(source).toContain('normalizeMapCodePromptMode(plan.options.codePromptMode)');
    expect(source).toContain('老师分支 · 原始 Code 实验');
    expect(source).toContain("this.revisionOverride = plan.options.codeRevisionMode");
    expect(source).toContain("plan.options.codeSpatialPolicy ?? 'diagnose'");
    expect(httpSource).toContain('normalizeMapCodePromptMode(body.codePromptMode)');
    expect(httpSource).toContain("body.codeRevisionMode === 'repair' ? body.codeRevisionMode : undefined");
    expect(httpSource).toContain("body.codeSpatialPolicy === 'repair' ? 'repair' : 'diagnose'");
    expect(mapAiSource).toContain('promptMode: options.codePromptMode');
    expect(mapAiSource).toContain('revisionMode: options.codeRevisionMode');
    expect(mapAiSource).toContain('spatialPolicy: options.codeSpatialPolicy');
  });

  it('limits the optional second library to initial Manduck requests and freezes the pair on approval', () => {
    expect(source).toContain("compositionAvailable && this.gameplayProfile(map) === 'manduck' && planReuse && planLibrary");
    expect(source).toContain('id="map-ai-structure-library"');
    expect(source).toContain('library.id !== planLibrary');
    expect(source).toContain('planAssetLibraries(plan.options, plan.options.gameplayProfile)');
    expect(source).toContain('structureLibraryId: pending.structureLibraryId');
    expect(source).toContain('this.pendingCode = { suggestion, prompt, ...libraries }');
    expect(source).toContain("planAssetLibraries(approved ?? this.mapAiLibraries(map), mode === 'generate' ? this.gameplayProfile(map) : undefined)");
    expect(source).toContain('this.mapAiUseSceneLibrary && this.sceneLibraryAvailable(map)');
    expect(source).toContain('assetLibraryId:MANDUCK_SCENE_LIBRARY,reuseExistingAssets:this.mapAiAllowSceneLibrary');
  });

  it('separates planning and asset-generation providers', () => {
    expect(source).toContain("private mapAiProvider: ChatProvider = 'gpt';");
    expect(source).toContain("private mapAiAssetProvider: ModelProvider | '' = '';");
    expect(source).toContain('id="map-ai-provider"');
    expect(source).toContain('id="map-ai-asset-provider"');
    expect(source).toContain('跟随规划模型');
    expect(source.match(/assetProvider: this\.mapAiAssetProvider/g)).toHaveLength(3);
    expect(source).toContain("plan.options.provider ?? 'gpt'");
    expect(source).toContain("plan.options.assetProvider ?? ''");
    expect(httpSource).toContain('isModelProvider(body.assetProvider)');
    expect(httpSource).toContain("body.assetProvider ?? (currentCodexRun() ? 'deepseek' : modelProviderForChatProvider(provider))");
  });
});
