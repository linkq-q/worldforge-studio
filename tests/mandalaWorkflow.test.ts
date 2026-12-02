import { describe, expect, it, vi } from 'vitest';
import { withMandalaMaterial } from '../src/client/mandalaMaterialPanel';
import { MANDALA_MATERIALS } from '../src/shared/mandalaMaterials';
import { createEmptyMap } from '../src/shared/map';
import { compileSceneArt } from '../src/shared/sceneArt';
import { normalizeRenderPlan, type RenderPlan } from '../src/shared/renderPlan';
import { BUILTIN_RENDER_SCHEMES } from '../src/shared/renderScheme';
import { createRenderSceneProfile } from '../src/shared/renderSceneProfile';
import { buildProjectExportPlan } from '../src/server/projectExport';
import { generateRenderSuggestion } from '../src/server/renderAi';
import { normalizeColorPalette } from '../src/shared/colorPalette';
import farmPalette from '../assets/starter-data/color-palettes/palette-mandala-farm.json';

const base = BUILTIN_RENDER_SCHEMES[0];
const blank = (): RenderPlan => ({ version: 2, baseSchemeId: base.id, modules: [] });
const [first, second] = MANDALA_MATERIALS;

describe('Mandala material workflow', () => {
  it('replaces and clears a tile without deleting other work on the surface or its parts', () => {
    const plan = blank();
    plan.modules.push({ id: 'runtime.surface-detail', key: 'surface', params: {
      config: JSON.stringify({objectId: 'bench', materialId: first.id, color: '#dddddd'})
    } }, { id: 'runtime.surface-detail', key: 'bench-feet', params: {
      config: JSON.stringify({objectId: 'bench', partId: 'feet', materialId: first.id})
    } });
    const replaced = withMandalaMaterial(plan, 'bench', second.id);
    expect(compileSceneArt(replaced).surfaces.map(rule => rule.materialId)).toEqual([second.id, first.id]);
    const cleared = withMandalaMaterial(replaced, 'bench');
    expect(compileSceneArt(cleared).surfaces).toEqual([
      {objectId: 'bench', color: '#dddddd'}, {objectId: 'bench', partId: 'feet', materialId: first.id}
    ]);
    expect(compileSceneArt(plan).surfaces[0].materialId).toBe(first.id);
    expect(withMandalaMaterial(withMandalaMaterial(blank(), 'chair', first.id), 'chair').modules).toEqual([]);
    const shell = withMandalaMaterial(blank(), '__room__:north', first.id);
    shell.modules[0].params.config = JSON.stringify({objectId: '__room__:north', materialId: first.id, color: '#dddddd'});
    expect(withMandalaMaterial(shell, '__room__:north').modules).toEqual([]);
  });

  it('leaves the preview intact when the surface budget is exhausted', () => {
    let plan = blank();
    for (let i = 0; i < 16; i++) plan = withMandalaMaterial(plan, `bench-${i}`, first.id);
    expect(() => withMandalaMaterial(plan, 'overflow', first.id)).toThrow('scene_art_budget_exceeded');
    expect(plan.modules).toHaveLength(16);
  });

  it('passes the catalog and real target to the render planner and exports the result to the game', async () => {
    const map = createEmptyMap('农庄贴材测试');
    const grass = 'mandala-farm-grass-clusters';
    const plan = withMandalaMaterial(blank(), '__terrain__', grass);
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ok: true,
      content: JSON.stringify({plan, explanation: '地表应用所选材质'})})));
    const palette = normalizeColorPalette(farmPalette as Parameters<typeof normalizeColorPalette>[0]);
    const result = await generateRenderSuggestion('沿用这个场景的配色和地面', BUILTIN_RENDER_SCHEMES,
      { fetchImpl, sceneProfile: createRenderSceneProfile(map), palette });
    const prompt = JSON.parse(fetchImpl.mock.calls[0][1].body).messages[0].content;
    expect(prompt).toContain(grass);
    expect(prompt).toContain('__terrain__');
    expect(prompt).toContain(palette.description);
    const exported = buildProjectExportPlan({ map, renderScheme: {...base, renderPlan: result.plan},
      profile: {version: 1, id: 'test', name: '测试', mode: 'browser', projectDirectory: 'test', mapsDirectory: 'maps',
        assetsDirectory: 'assets/worldforge', createdAt: 1, updatedAt: 1} });
    const scheme = exported.files.find(file => file.path.endsWith('/render-scheme.json'))!;
    const saved = normalizeRenderPlan(JSON.parse(new TextDecoder().decode(scheme.bytes)).renderPlan);
    expect(compileSceneArt(saved).surfaces).toContainEqual({objectId: '__terrain__', materialId: grass});
  });
});
