import {
  finishCollections, finishRecipe, isRoomFinishStyle, recolorFinish, floorLabels,
  roomLook, normalizeFinishChoice, type RoomFinishChoice,
  roomFinish, roomFinishColors, roomFinishStyle, roomFinishStyles
} from '../shared/roomFinishLibrary';
import { bindRugControls, rugControls } from './rugControls';
import { drawRoomPattern } from './roomFinishPatterns';
import { DEFAULT_SUN_POSITION, ROOM_WALLS, type EditableMap, type RoomSurface } from '../shared/map';
import {
  normalizeInteriorArtDirection,
  type InteriorArtDirection,
  type InteriorFinishLock,
  type InteriorSurfaceRecipe,
  type ProceduralRug,
  type SurfaceFinishRecipe
} from '../shared/interiorArtDirection';

const WALL_RECIPES: InteriorSurfaceRecipe[] = [
  'paint.solid', 'plaster.soft', 'wallpaper.stripe', 'wallpaper.geometric'
];
const FLOOR_RECIPES: InteriorSurfaceRecipe[] = [
  'paint.solid', 'wood.plank', 'wood.herringbone', 'tile.ceramic', 'tile.stone'
];

export interface InteriorFinishPanelCallbacks {
  changed(message: string): void;
}

export function renderInteriorFinishPanel(map: EditableMap, open: boolean): string {
  if (!map.room) return '';
  const art = map.interiorArtDirection;
  const settings = art?.finishSettings;
  const locked = settings?.locked.length ?? 0;
  return `
    <details class="inspector-disclosure" data-inspector-section="interior-finishes" ${open ? 'open' : ''}>
      <summary><span><b>墙面、地板与地毯</b><small>${art && settings?.enabled ? '已开启' : '已关闭'} · ${locked} 项手调锁定</small></span></summary>
      <section class="editor-section inspector-body">
        <label class="field compact"><span>室内表面装饰总开关</span><input data-interior-master type="checkbox" ${settings?.enabled ? 'checked' : ''} /></label>
        <fieldset class="asset-library-zones" ${settings?.enabled ? '' : 'disabled'}><legend>独立开关</legend>
          <label><input data-interior-feature="walls" type="checkbox" ${settings?.wallsEnabled ? 'checked' : ''} />墙面装饰</label>
          <label><input data-interior-feature="floor" type="checkbox" ${settings?.floorEnabled ? 'checked' : ''} />硬质地板</label>
          <label><input data-interior-feature="carpet" type="checkbox" ${settings?.carpetEnabled ? 'checked' : ''} />满铺地毯</label>
          <label><input data-interior-feature="rugs" type="checkbox" ${settings?.rugsEnabled ? 'checked' : ''} />独立地毯</label>
        </fieldset>
        <label class="field compact"><span>墙面应用范围</span><select data-interior-wall-scope ${settings?.enabled && settings.wallsEnabled ? '' : 'disabled'}>
          <option value="room" ${settings?.uniformWalls !== false ? 'selected' : ''}>整个房间</option>
          <option value="surface" ${settings?.uniformWalls === false ? 'selected' : ''}>仅当前墙面</option>
        </select></label>
        <p class="empty">满铺地毯开启时覆盖硬质地板；关闭后恢复已经保存的硬质地板配置。天花板不在本期控制范围内。</p>
        ${renderRugEditor(art)}
        <button type="button" class="secondary small" data-interior-follow-ai ${locked === 0 ? 'disabled' : ''}>重新跟随 AI</button>
      </section>
    </details>
  `;
}

export function bindInteriorFinishPanel(
  host: ParentNode,
  map: EditableMap,
  callbacks: InteriorFinishPanelCallbacks
): void {
  host.querySelector<HTMLInputElement>('[data-interior-master]')?.addEventListener('change', (event) => {
    commit(map, 'master', '已更新室内表面装饰总开关', (art) => {
      art.finishSettings.enabled = (event.target as HTMLInputElement).checked;
    }, callbacks);
  });
  host.querySelectorAll<HTMLInputElement>('[data-interior-feature]').forEach((input) => {
    input.addEventListener('change', () => {
      const feature = input.dataset.interiorFeature as 'walls' | 'floor' | 'carpet' | 'rugs';
      commit(map, feature, `已更新${featureLabel(feature)}开关`, (art) => {
        if (feature === 'walls') art.finishSettings.wallsEnabled = input.checked;
        else if (feature === 'floor') art.finishSettings.floorEnabled = input.checked;
        else if (feature === 'carpet') art.finishSettings.carpetEnabled = input.checked;
        else art.finishSettings.rugsEnabled = input.checked;
      }, callbacks);
    });
  });
  host.querySelector<HTMLSelectElement>('[data-interior-wall-scope]')?.addEventListener('change', (event) => {
    commit(map, 'walls', '已更新墙面应用范围', (art) => {
      art.finishSettings.uniformWalls = (event.target as HTMLSelectElement).value === 'room';
      if (art.finishSettings.uniformWalls) copyFinishToWalls(art, art.surfaces.north);
    }, callbacks);
  });
  host.querySelector<HTMLButtonElement>('[data-interior-follow-ai]')?.addEventListener('click', () => {
    const art = map.interiorArtDirection;
    if (!art) return;
    art.finishSettings.locked = [];
    map.interiorArtDirection = normalizeInteriorArtDirection(art, map.seed);
    callbacks.changed('表面配置已重新跟随 AI');
  });
  const revealRug=(id?:string)=>{
    const section=host.querySelector<HTMLDetailsElement>('[data-rug-section]');
    if(section)section.open=true;
    host.querySelectorAll<HTMLDetailsElement>('[data-rug-row]').forEach(row=>{row.open=row.dataset.rugRow===id});
  };
  bindRugControls(host,map.interiorArtDirection?.rugs??[],(id,change)=>{
    commit(map,'rugs','已更新地毯图案',art=>{
      const rug=art.rugs.find(r=>r.id===id);
      if(rug)change(rug);
    },callbacks);
    revealRug(id);
  });
  host.querySelector<HTMLButtonElement>('[data-add-procedural-rug]')?.addEventListener('click', () => {
    commit(map, 'rugs', '已添加独立地毯', (art) => {
      if (art.rugs.length >= 4) return;
      art.rugs.push(createRug(art));
      art.finishSettings.rugsEnabled = true;
    }, callbacks);
    revealRug(map.interiorArtDirection?.rugs.at(-1)?.id);
  });
  host.querySelectorAll<HTMLButtonElement>('[data-remove-procedural-rug]').forEach((button) => {
    button.addEventListener('click', () => {
      commit(map, 'rugs', '已删除独立地毯', (art) => {
        art.rugs = art.rugs.filter((rug) => rug.id !== button.dataset.removeProceduralRug);
      }, callbacks);
      revealRug();
    });
  });
  host.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-rug-field]').forEach((input) => {
    input.addEventListener('change', () => {
      commit(map, 'rugs', '已更新独立地毯', (art) => {
        const rug = art.rugs.find((item) => item.id === input.dataset.rugId);
        if (rug) updateRugField(rug, input);
      }, callbacks);
      revealRug(input.dataset.rugId);
    });
  });
}

export function renderRoomSurfaceFinishEditor(map: EditableMap, surface: RoomSurface): string {
  if (surface === 'ceiling') return '<p class="empty">天花板暂不纳入表面装修编辑。</p>';
  const art = map.interiorArtDirection;
  const kit=`<label class="field compact"><span>整套搭配</span>
    <select data-finish-field="look" data-finish-target="${surface==='floor'?'floor':'wall'}">
      <option value="">套用到四墙和地板…</option>${makeOptions('look')}
    </select></label>`;
  const scope = surface === 'floor' ? '' : `
    <label class="field compact"><span>应用范围</span><select data-selected-wall-scope>
      <option value="room" ${art?.finishSettings.uniformWalls !== false ? 'selected' : ''}>整个房间</option>
      <option value="surface" ${art?.finishSettings.uniformWalls !== false ? '' : 'selected'}>仅${surfaceLabel(surface)}</option>
    </select></label>`;
  if (!art) {
    const target = surface === 'floor' ? 'floor' : 'wall';
    return kit + scope + `<label class="field compact"><span>${target === 'floor' ? '地板' : '墙纸'}</span>
      <select data-finish-field="recipe" data-finish-target="${target}">
        <option value="">单独选择…</option>${swatchOptions(target)}
      </select></label>`;
  }
  if (surface === 'floor') {
    return kit + `
      <details class="inspector-disclosure compact" open>
        <summary><span><b>硬质地板</b><small>${art.finishSettings.floorEnabled ? '开启' : '关闭'}</small></span></summary>
        ${renderFinishControls(art.surfaces.floor, 'floor', FLOOR_RECIPES)}
      </details>
      <details class="inspector-disclosure compact" ${art.finishSettings.carpetEnabled ? 'open' : ''}>
        <summary><span><b>满铺地毯</b><small>${art.finishSettings.carpetEnabled ? '当前覆盖地板' : '已保留配置'}</small></span></summary>
        ${renderFinishControls(art.finishSettings.carpet, 'carpet', ['carpet.loop'])}
      </details>
    `;
  }
  return kit + scope + `
    ${renderFinishControls(art.surfaces[surface], 'wall', WALL_RECIPES)}
  `;
}

export function bindRoomSurfaceFinishEditor(
  host: ParentNode,
  map: EditableMap,
  surface: RoomSurface,
  callbacks: InteriorFinishPanelCallbacks
): void {
  const scope = host.querySelector<HTMLSelectElement>('[data-selected-wall-scope]');
  scope?.addEventListener('change', (event) => {
    // In a plain room choosing a scope must not create a new finish or change any colour.
    if (!map.interiorArtDirection) return;
    commit(map, 'walls', '已更新墙面应用范围', (art) => {
      art.finishSettings.uniformWalls = (event.target as HTMLSelectElement).value === 'room';
      if (art.finishSettings.uniformWalls && surface !== 'floor' && surface !== 'ceiling') {
        copyFinishToWalls(art, art.surfaces[surface]);
      }
    }, callbacks);
  });
  host.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('[data-finish-field]').forEach((input) => {
    input.addEventListener(input.tagName === 'BUTTON' ? 'click' : 'change', () => {
      const target = input.dataset.finishTarget as 'wall' | 'floor' | 'carpet';
      if(input.dataset.finishField==='look'){
        const kit=roomLook(input.value);
        if(!kit)return;
        const first = !map.lighting.indoorPreset && !map.renderSchemeId &&
          map.lighting.sunPosition.every((n,i) => n === DEFAULT_SUN_POSITION[i]);
        commit(map,'walls','已套用四墙和地板',(art)=>{
          const s=art.finishSettings;
          s.enabled=s.floorEnabled=s.wallsEnabled=s.uniformWalls=true;
          s.carpetEnabled=false;
          if(!s.locked.includes('floor'))s.locked.push('floor');
          copyFinishToWalls(art,{...finishRecipe(kit.wall),rotation:0,seed:map.seed});
          art.surfaces.floor={...finishRecipe(kit.floor),rotation:0,seed:map.seed};
          if(first)map.lighting.indoorPreset=kit.light;
        },callbacks);
        return;
      }
      const lock: InteriorFinishLock = target === 'wall' ? 'walls' : target;
      const blank = !map.interiorArtDirection;
      if (blank && !roomFinish(input.value)) return;
      commit(map, lock, '已更新房间表面材质', (art) => {
        const settings = art.finishSettings;
        if (blank) {
          settings.wallsEnabled = target === 'wall';
          if (target === 'wall') settings.uniformWalls = scope?.value !== 'surface';
          settings.floorEnabled = target === 'floor';
        } else if (input.dataset.finishField === 'recipe') {
          if (target === 'wall') settings.wallsEnabled = true;
          if (target === 'floor') settings.floorEnabled = true;
        }
        const finish = target === 'carpet' ? art.finishSettings.carpet : art.surfaces[surface];
        updateFinishField(finish, input);
        if (target === 'wall' && art.finishSettings.uniformWalls) copyFinishToWalls(art, finish);
      }, callbacks);
    });
  });
}

const makeOptions=(kind:keyof RoomFinishChoice, selected?:string)=>finishCollections.map(({name,looks})=>
  `<optgroup label="${name}">${looks.map(look=>{
    const label=kind==='floor' ? floorLabels[look.floor.pattern]+' · '+look.label : look.label;
    return `<option value="${look.id}" ${look.id===selected?'selected':''}>${label}</option>`;
  }).join('')}</optgroup>`).join('');

// A selection only captures the creator's explicit choices. Blank slots
// remain free for the planner and do not carry over to a different map.
export function renderFinishPicker(value:RoomFinishChoice={},disabled=false,open=false) {
  const pair=roomLook(value.look);
  const option=(kind:keyof RoomFinishChoice,label:string)=>{
    const empty=kind==='look'?'交给 AI':pair?'沿用整套':'交给 AI';
    return `<label class="field compact"><span>${label}</span><select data-room-choice="${kind}" ${disabled?'disabled':''}>
      <option value="">${empty}</option>${makeOptions(kind,value[kind])}
    </select></label>`;
  };
  return `<details class="inspector-disclosure compact" data-room-picker ${open?'open':''}>
    <summary><span><b>墙纸与地板</b><small>${value.wall||value.floor?'自由搭配':pair?.label??'交给 AI'}</small></span></summary>
    ${option('look','整套搭配')}${option('wall','墙纸 · 四面墙')}${option('floor','地板')}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
      ${(['wall','floor'] as const).map(k=>{
        const sample=(roomLook(value[k])??pair)?.[k];
        return sample?`<canvas width="260" height="146" data-choice-sample="${sample.id}" style="width:100%;border-radius:6px"></canvas>`:
          '<small style="margin:auto">AI 选择</small>';
      }).join('')}
    </div>
    <small>${pair?'整套带推荐灯光，单项可替换。':'单换材质保留灯光。生成后可单改一面墙。'}</small>
  </details>`;
}

export function bindFinishPicker(host:ParentNode,value:RoomFinishChoice|undefined,change:(value?:RoomFinishChoice)=>void) {
  host.querySelectorAll<HTMLSelectElement>('[data-room-choice]').forEach(input=>input.addEventListener('change',()=>{
    const key=input.dataset.roomChoice;
    if(key==='look'||key==='wall'||key==='floor') {
      change(normalizeFinishChoice({...(key==='look' ? {} : value), [key]:input.value}));
    }
  }));
  const details=host.querySelector<HTMLDetailsElement>('[data-room-picker]');
  const preview=()=>{
    if(!details?.open)return;
    details.querySelectorAll<HTMLCanvasElement>('canvas[data-choice-sample]').forEach(c=>{
      const ctx=c.getContext('2d'),sample=roomFinish(c.dataset.choiceSample);
      if(ctx && sample)drawRoomPattern(ctx,sample,{...finishRecipe(sample),seed:0,rotation:0},[6,3.37]);
    });
  };
  details?.addEventListener('toggle',preview);
  preview();
}

function swatchOptions(target: 'wall' | 'floor', selected?: string) {
  return finishCollections.map(({name,looks}) => `<optgroup label="${name}">${looks.map(look => {
    const swatch = look[target];
    const prefix = target === 'floor' ? floorLabels[look.floor.pattern] + ' · ' : '';
    return `<option value="${swatch.id}" ${selected === swatch.id ? 'selected' : ''}>${prefix}${look.label}</option>`;
  }).join('')}</optgroup>`).join('');
}

function renderFinishControls(
  finish: SurfaceFinishRecipe,
  target: 'wall' | 'floor' | 'carpet',
  recipes: InteriorSurfaceRecipe[]
): string {
  const preset = roomFinish(finish.materialId);
  return `
    <label class="field compact"><span>材质</span><select data-finish-field="recipe" data-finish-target="${target}">
      ${recipes.map((recipe) => `<option value="${recipe}" ${!roomFinish(finish.materialId) && finish.recipe === recipe ? 'selected' : ''}>${recipeLabel(recipe)}</option>`).join('')}
      ${preset?.pattern==='lining' ? `<option value="${preset.id}" selected>配套衬墙</option>` : ''}
      ${target === 'carpet' ? '' : swatchOptions(target, finish.materialId)}
    </select></label>
    ${preset ? `<div class="finish-tones" aria-label="推荐配色" style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;margin:6px 0">
      ${roomFinishColors.map(([name,hex])=>`<button type="button" data-finish-field="palette" data-finish-target="${target}" data-finish-index="0" value="${hex}" title="${name}" aria-label="${name}" aria-pressed="${finish.palette[0]===hex}" style="height:25px;min-width:0;padding:0;border-radius:4px;background:${hex};${finish.palette[0]===hex ? 'box-shadow:inset 0 0 0 2px #fff,inset 0 0 0 3px #222' : ''}"></button>`).join('')}
    </div>
    <div class="field compact"><span>主色联动接缝和饰边</span>
      <button type="button" class="secondary small" data-finish-field="original" data-finish-target="${target}">恢复配色</button>
    </div>` : ''}
    <div class="${preset ? 'triple' : 'color-grid'}">
      <label><span>主颜色</span><input data-finish-field="palette" data-finish-index="0" data-finish-target="${target}" type="color" value="${finish.palette[0]}" /></label>
      <label><span>辅助颜色</span><input data-finish-field="palette" data-finish-index="1" data-finish-target="${target}" type="color" value="${finish.palette[1]}" /></label>
      ${preset ? `<label><span>饰边色</span><input data-finish-field="palette" data-finish-index="2" data-finish-target="${target}" type="color" value="${finish.palette[2] ?? preset.palette[2]}" /></label>` : ''}
    </div>
    ${preset ? `<label class="field compact"><span>表面质感</span><select data-finish-field="finishStyle" data-finish-target="${target}">
      ${Object.entries(roomFinishStyles).map(([kind,{name}])=>`<option value="${kind}" ${roomFinishStyle(finish)===kind?'selected':''}>${name}</option>`).join('')}
    </select></label>` : ''}
    <details class="inspector-disclosure compact">
      <summary><span><b>高级参数</b><small>尺度、接缝与表面质感</small></span></summary>
      <div class="triple">
        ${finishNumber('纹理尺度', target, 'scale', finish.scale, 0.08, 3, 0.01)}
        ${finishNumber('接缝宽度', target, 'jointWidth', finish.jointWidth, 0, 0.12, 0.001)}
        ${finishNumber('随机变化', target, 'variation', finish.variation, 0, 0.35, 0.01)}
      </div>
      <div class="triple">
        ${finishNumber('粗糙度', target, 'roughness', finish.roughness, 0.2, 1, 0.01)}
        ${preset ? finishNumber('凹凸强度', target, 'relief', finish.relief ?? 1, 0, 2, 0.05) : ''}
        <label><span>旋转</span><select data-finish-field="rotation" data-finish-target="${target}">
          <option value="0" ${finish.rotation === 0 ? 'selected' : ''}>0°</option>
          <option value="90" ${finish.rotation === 90 ? 'selected' : ''}>90°</option>
        </select></label>
      </div>
    </details>
  `;
}

function renderRugEditor(art: InteriorArtDirection | null): string {
  const rugs = art?.rugs ?? [];
  return `
    <details class="inspector-disclosure compact" data-rug-section>
      <summary><span><b>独立地毯</b><small>${rugs.length}/4</small></span></summary>
      <button type="button" class="secondary small" data-add-procedural-rug ${rugs.length >= 4 || !art?.finishSettings.enabled ? 'disabled' : ''}>添加地毯</button>
      ${rugs.map((rug) => `
        <details class="inspector-disclosure compact" data-rug-row="${escapeHtml(rug.id)}">
          <summary><span><b>${rug.shape==='round'?'圆毯':rug.shape==='runner'?'长毯':'方毯'}</b><small>${rug.units==='m'?rug.size.map(v=>Number(v.toFixed(2))).join(' × ')+' 米':'随房间缩放'}</small></span></summary>
          <div class="triple">
            ${rugSelect(rug, 'shape', [['rectangle', '矩形'], ['round', '圆形'], ['runner', '长条']])}
            ${rugSelect(rug, 'pattern', [['border', '边框'], ['stripe', '条纹'], ['geometric', '几何'], ['woven', '编织'],
              ['compass', '放射罗盘'], ['blossom', '杏叶花团'], ['inlay', '阶梯镶边'],['ribbon','礼仪长毯'],['patchwork','自由拼接'],['pixels','像素画']])}
            ${rugSelect(rug, 'rotation', [['0', '0°'], ['90', '90°']])}
          </div>
          <div class="triple">
            ${rugNumber(rug, 'centerX', '中心 X', rug.center[0], -1, 1, 0.05)}
            ${rugNumber(rug, 'centerZ', '中心 Z', rug.center[1], -1, 1, 0.05)}
            ${rug.units==='m'?rugNumber(rug,'sizeX','宽（米）',+rug.size[0].toFixed(2),.35,120,.05):rugNumber(rug, 'sizeX', '宽度', rug.size[0], 0.12, 0.9, 0.01)}
          </div>
          <div class="triple">
            ${rug.units==='m'?rugNumber(rug,'sizeZ','深（米）',+rug.size[1].toFixed(2),.35,120,.05):rugNumber(rug, 'sizeZ', '深度', rug.size[1], 0.12, 0.9, 0.01)}
            <label><span>主颜色</span><input data-rug-field="color0" data-rug-id="${escapeHtml(rug.id)}" type="color" value="${rug.palette[0]}" /></label>
            <label><span>辅助颜色</span><input data-rug-field="color1" data-rug-id="${escapeHtml(rug.id)}" type="color" value="${rug.palette[1]}" /></label>
          </div>
          ${rugControls(rug)}
          <button type="button" class="secondary danger small" data-remove-procedural-rug="${escapeHtml(rug.id)}">删除地毯</button>
        </details>
      `).join('') || '<p class="empty">当前没有独立地毯。</p>'}
    </details>
  `;
}

function commit(
  map: EditableMap,
  lock: InteriorFinishLock,
  message: string,
  mutate: (art: InteriorArtDirection) => void,
  callbacks: InteriorFinishPanelCallbacks
): void {
  const art = ensureInteriorArtDirection(map);
  mutate(art);
  if (!art.finishSettings.locked.includes(lock)) art.finishSettings.locked.push(lock);
  map.interiorArtDirection = normalizeInteriorArtDirection(art, map.seed);
  callbacks.changed(message);
}

function ensureInteriorArtDirection(map: EditableMap): InteriorArtDirection {
  if (map.interiorArtDirection) return map.interiorArtDirection;
  const walls = Object.fromEntries(ROOM_WALLS.map((wall) => [wall, {
    recipe: 'paint.solid', palette: [map.box.colors[wall], map.box.colors[wall]], variation: 0
  }]));
  map.interiorArtDirection = normalizeInteriorArtDirection({
    summary: 'manual room finishes',
    palette: [map.box.colors.floor, map.box.colors.north],
    surfaces: {
      floor: { recipe: 'wood.plank', palette: [map.box.colors.floor, map.box.colors.floor] },
      ceiling: { recipe: 'paint.solid', palette: [map.box.colors.ceiling, map.box.colors.ceiling], variation: 0 },
      ...walls
    } as never,
    finishSettings: { enabled: true } as never
  }, map.seed);
  return map.interiorArtDirection!;
}

function copyFinishToWalls(art: InteriorArtDirection, finish: SurfaceFinishRecipe): void {
  for (const wall of ROOM_WALLS) art.surfaces[wall] = cloneFinish(finish);
}

function cloneFinish(finish: SurfaceFinishRecipe): SurfaceFinishRecipe {
  return { ...finish, palette: [...finish.palette] };
}

function updateFinishField(finish: SurfaceFinishRecipe, input: HTMLInputElement | HTMLSelectElement | HTMLButtonElement): void {
  const field = input.dataset.finishField;
  if (field === 'recipe') {
    const swatch = roomFinish(input.value);
    if (swatch) {
      Object.assign(finish, finishRecipe(swatch));
      return;
    }
    delete finish.materialId;
    delete finish.finishStyle;
    delete finish.relief;
    finish.recipe = input.value as InteriorSurfaceRecipe;
    if (finish.recipe === 'paint.solid') {
      finish.palette[1] = finish.palette[0];
      finish.variation = 0;
    }
  } else if (field === 'palette') {
    const i=Number(input.dataset.finishIndex);
    if (i===0 && roomFinish(finish.materialId)) finish.palette=recolorFinish(finish,input.value);
    else if (i===0 || i===1 || i===2) finish.palette[i]=input.value;
  } else if (field === 'original') {
    const sample=roomFinish(finish.materialId);
    if (sample) finish.palette=sample.palette.slice();
  } else if (field === 'finishStyle' && isRoomFinishStyle(input.value)) {
    finish.finishStyle=input.value;
    finish.roughness=roomFinishStyles[input.value].roughness;
  } else if (field === 'relief') {
    finish.relief=Number(input.value);
  } else if (field === 'rotation') {
    finish.rotation = input.value === '90' ? 90 : 0;
  } else if (field === 'scale' || field === 'jointWidth' || field === 'variation' || field === 'roughness') {
    finish[field] = Number(input.value);
  }
}

function createRug(art: InteriorArtDirection): ProceduralRug {
  return {
    id: `rug-${crypto.randomUUID().slice(0, 8)}`,
    units:'m', layer: [0,1,2,3].find(k=>!art.rugs.some(r=>(r.layer??0)===k)),
    shape:'runner', center:[0,0],size:[10,2],rotation:0,pattern:'ribbon',
    palette:['#973039','#681f32','#e7c179'], seed: Math.trunc(Math.random() * 0xffffffff) >>> 0
  };
}

function updateRugField(rug: ProceduralRug, input: HTMLInputElement | HTMLSelectElement): void {
  const field = input.dataset.rugField;
  if (field==='pattern'||field?.startsWith('color'))delete rug.materialId;
  if (field === 'shape') rug.shape = input.value as ProceduralRug['shape'];
  else if (field === 'pattern') rug.pattern = input.value as ProceduralRug['pattern'];
  else if (field === 'rotation') rug.rotation = input.value === '90' ? 90 : 0;
  else if (field === 'centerX') rug.center[0] = Number(input.value);
  else if (field === 'centerZ') rug.center[1] = Number(input.value);
  else if (field === 'sizeX') rug.size[0] = Number(input.value);
  else if (field === 'sizeZ') rug.size[1] = Number(input.value);
  else if (field === 'color0') rug.palette[0] = input.value;
  else if (field === 'color1') rug.palette[1] = input.value;
}

function finishNumber(label: string, target: string, field: string, value: number, min: number, max: number, step: number): string {
  return `<label><span>${label}</span><input data-finish-field="${field}" data-finish-target="${target}" type="number" min="${min}" max="${max}" step="${step}" value="${value}" /></label>`;
}

function rugNumber(rug: ProceduralRug, field: string, label: string, value: number, min: number, max: number, step: number): string {
  return `<label><span>${label}</span><input data-rug-field="${field}" data-rug-id="${escapeHtml(rug.id)}" type="number" min="${min}" max="${max}" step="${step}" value="${value}" /></label>`;
}

function rugSelect(rug: ProceduralRug, field: string, options: string[][]): string {
  const value = String(rug[field as 'shape' | 'pattern' | 'rotation']);
  return `<label><span>${field === 'shape' ? '形状' : field === 'pattern' ? '图案' : '旋转'}</span><select data-rug-field="${field}" data-rug-id="${escapeHtml(rug.id)}">${options.map(([key, label]) => `<option value="${key}" ${value === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
}

function recipeLabel(recipe: InteriorSurfaceRecipe): string {
  return ({
    'paint.solid': '纯色', 'plaster.soft': '柔和灰泥', 'wallpaper.stripe': '条纹墙纸',
    'wallpaper.geometric': '几何墙纸', 'wood.plank': '木板', 'wood.herringbone': '人字拼木地板',
    'tile.ceramic': '陶瓷砖', 'tile.stone': '石砖', 'carpet.loop': '圈绒满铺地毯',
    'ceiling.panel': '天花板面板', 'glass.panel': '玻璃面板'
  })[recipe];
}

function featureLabel(feature: string): string {
  return ({ walls: '墙面装饰', floor: '硬质地板', carpet: '满铺地毯', rugs: '独立地毯' })[feature] ?? feature;
}

function surfaceLabel(surface: RoomSurface): string {
  return ({ floor: '地板', ceiling: '天花板', north: '北墙', south: '南墙', east: '东墙', west: '西墙' })[surface];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
