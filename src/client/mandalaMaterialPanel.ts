import { ROOM_SURFACES, roomSurfaceObjectId, type EditableMap } from '../shared/map';
import { getMandalaMaterial, MANDALA_MATERIALS } from '../shared/mandalaMaterials';
import { compileSceneArt, type SurfaceDetail } from '../shared/sceneArt';
import type { RenderPlan } from '../shared/renderPlan';
import type { ColorPalette } from '../shared/colorPalette';
import { mandalaMaterialUrl } from './mandalaMaterialUrls';

const scenes = { room: '房间', alchemy: '炼金工坊', farm: '农庄' };
const roomLabels = { floor: '地板', ceiling: '天花板', north: '北墙', south: '南墙', east: '东墙', west: '西墙' };

/** Preserve other surface parameters, including rules authored by the render AI. */
export function withMandalaMaterial(plan: RenderPlan, objectId: string, materialId?: string): RenderPlan {
  const next = structuredClone(plan);
  next.version = 2;
  let found = false;
  next.modules = next.modules.filter(module => {
    if (module.id !== 'runtime.surface-detail' || !module.params.config) return true;
    const rule: SurfaceDetail = JSON.parse(String(module.params.config));
    if (rule.objectId !== objectId || rule.partId || !rule.materialId) return true;
    found = true;
    if (materialId) rule.materialId = materialId;
    else {
      // The shell and terrain support this rule as a catalog finish, including its tint.
      if (objectId === '__terrain__' || objectId.startsWith('__room__:')) return false;
      delete rule.materialId;
    }
    module.params.config = JSON.stringify(rule);
    return Object.keys(rule).length > 1;
  });
  if (materialId && !found) next.modules.push({
    id: 'runtime.surface-detail', key: `mandala-${crypto.randomUUID()}`,
    params: { config: JSON.stringify({ objectId, materialId }) }
  });
  compileSceneArt(next);
  return next;
}

export interface MaterialPanelState {
  scene: keyof typeof scenes;
  materialId?: string;
  target?: string;
}

export function bindMandalaMaterialPanel(host: HTMLElement, map: EditableMap, plan: RenderPlan | undefined,
  state: MaterialPanelState, selectedObjectId: string | null, apply: (objectId: string, materialId?: string) => void,
  save: () => void, dirty: boolean, palettes: readonly ColorPalette[], applyPalette: (id: string) => void): void {
  const body = host.querySelector<HTMLElement>('[data-mandala-body]')!;
  body.innerHTML = `
    <label class="field compact"><span>来源地图</span><select data-mandala-scene></select></label>
    <div class="mandala-material-grid" role="group" aria-label="材质样本"></div>
    <div class="mandala-material-info"><strong></strong><div class="mandala-swatches" aria-label="材质颜色"></div><small></small></div>
    <label class="field compact"><span>应用表面</span><select data-mandala-target></select></label>
    <small data-mandala-current></small>
    <div class="map-ai-controls"><button type="button" data-mandala-apply>试贴材质</button><button type="button" class="secondary" data-mandala-clear>移除贴材</button></div>
    <button type="button" class="secondary" data-mandala-palette></button>
    <small data-mandala-palette-note></small>
    <button type="button" data-mandala-save>保存为新渲染方案</button>
    <p class="empty" data-mandala-message aria-live="polite"></p>`;
  const sceneSelect = body.querySelector<HTMLSelectElement>('[data-mandala-scene]')!;
  for (const [id, name] of Object.entries(scenes)) sceneSelect.add(new Option(name, id));
  sceneSelect.value = state.scene;
  const target = body.querySelector<HTMLSelectElement>('[data-mandala-target]')!;
  if (map.room && map.sceneMode !== 'outdoor') for (const side of ROOM_SURFACES) target.add(new Option(roomLabels[side], roomSurfaceObjectId(side)));
  if (map.sceneMode !== 'indoor') target.add(new Option('室外地表', '__terrain__'));
  for (const object of map.objects) if (object.visible && (object.assetId || object.foundation)) {
    target.add(new Option(`${object.name} · ${object.id}`, object.id));
  }
  const preferred = state.target ?? selectedObjectId;
  if (preferred && Array.from(target.options).some(option => option.value === preferred)) target.value = preferred;
  const info = body.querySelector<HTMLElement>('.mandala-material-info')!;
  const grid = body.querySelector<HTMLElement>('.mandala-material-grid')!;
  const current = body.querySelector<HTMLElement>('[data-mandala-current]')!;
  const applyButton = body.querySelector<HTMLButtonElement>('[data-mandala-apply]')!;
  const clearButton = body.querySelector<HTMLButtonElement>('[data-mandala-clear]')!;
  const saveButton = body.querySelector<HTMLButtonElement>('[data-mandala-save]')!;
  const paletteButton = body.querySelector<HTMLButtonElement>('[data-mandala-palette]')!;
  const rules = compileSceneArt(plan).surfaces.reverse();
  function updateSelection(): void {
    const material = getMandalaMaterial(state.materialId);
    const applied = rules.find(rule => rule.objectId === target.value && !rule.partId && rule.materialId);
    current.textContent = applied ? `当前贴材 · ${getMandalaMaterial(applied.materialId)?.name}` : '当前使用表面原材质';
    clearButton.disabled = !applied;
    applyButton.disabled = !target.value || !material || applied?.materialId === material.id;
    if (!material) return;
    grid.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.id === material.id)));
    info.querySelector('strong')!.textContent = `${material.category} · ${material.name}`;
    const meters = material.tileMeters.map(size => Number(size.toFixed(2)));
    info.querySelector('small')!.textContent = `${material.method} · ${meters.join(' × ')} m`;
    info.querySelector('small')!.title = material.source;
    info.querySelector('.mandala-swatches')!.replaceChildren(...material.colors.map(color => {
      const chip = document.createElement('span');
      chip.style.backgroundColor = color;
      chip.title = color;
      return chip;
    }));
  }
  function showScene(): void {
    const entries = MANDALA_MATERIALS.filter(entry => entry.scene === state.scene);
    const palette = palettes.find(entry => entry.id === `palette-mandala-${state.scene}`);
    paletteButton.hidden = !palette;
    body.querySelector('[data-mandala-palette-note]')!.textContent = palette?.description ?? '';
    if (palette) {
      paletteButton.textContent = `预览${scenes[state.scene]}配套色卡 · ${palette.colors.length} 色`;
      paletteButton.onclick = () => applyPalette(palette.id);
    }
    if (!entries.some(entry => entry.id === state.materialId)) state.materialId = entries[0]?.id;
    grid.replaceChildren(...entries.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.id = entry.id;
      button.title = `${entry.category} · ${entry.name}`;
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = mandalaMaterialUrl(entry.url);
      const name = document.createElement('span');
      name.textContent = entry.name;
      button.append(img, name);
      button.onclick = () => { state.materialId = entry.id; updateSelection(); };
      return button;
    }));
    updateSelection();
  }
  sceneSelect.onchange = () => { state.scene = sceneSelect.value as keyof typeof scenes; showScene(); };
  target.onchange = () => { state.target = target.value; updateSelection(); };
  applyButton.onclick = () => apply(target.value, state.materialId);
  clearButton.onclick = () => apply(target.value);
  saveButton.disabled = !dirty;
  saveButton.onclick = save;
  showScene();
}
