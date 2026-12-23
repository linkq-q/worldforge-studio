import type { MapObject } from '../shared/map';
import { applyPropLook, differentTone, propFinishes, propTones, toneIds } from '../shared/manduckPropLook';

export function propLookPanel(object:MapObject) {
  if(object.locked || object.foundation || object.roomOpeningId || !object.assetId)return '';
  return `<section data-prop-look>
    <label class="field compact"><span>主体材质</span><select data-finish>
      <option value="">原材质</option>
      ${propFinishes.map(f=>`<option value="${f.id}" ${f.id===object.propLook?.finish?'selected':''}>${f.name}</option>`).join('')}
    </select></label>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin:8px 0">
      ${toneIds.map(key=>{
        const [name,paint]=propTones[key];
        return `<button type="button" class="small secondary" data-tone="${key}" title="${name}" style="padding:5px 2px">
          <span style="display:block;height:12px;border-radius:3px;margin:0 3px 4px;background:#${paint.toString(16).padStart(6,'0')}"></span>${name}</button>`;
      }).join('')}
    </div>
    <button class="small secondary" type="button" data-reset-tone>原色</button>
    <button class="small secondary" type="button" data-random-tone>随机换色</button>
    <label class="field compact"><span>联动全图同款</span><input type="checkbox" data-same-prop></label>
  </section>`;
}
export function bindPropLook(host:HTMLElement,objects:MapObject[],object:MapObject,refresh:(count:number)=>void) {
  const panel=host.querySelector<HTMLElement>('[data-prop-look]');
  if(!panel)return;
  const paint=()=>{
    panel.querySelectorAll('button[data-tone],button[data-reset-tone]').forEach(b=>{
      const active=b.getAttribute('data-tone')===(object.propLook?.tone??null);
      b.setAttribute('aria-pressed',String(active));
      (b as HTMLElement).style.outline=active?'2px solid currentColor':'';
    });
  };
  const apply=(patch:Partial<NonNullable<MapObject['propLook']>>)=>{
    const linked=panel.querySelector<HTMLInputElement>('[data-same-prop]')!.checked;
    const count=applyPropLook(objects,object,patch,linked);
    paint();
    if(count)refresh(count);
  };
  const finish=panel.querySelector<HTMLSelectElement>('[data-finish]')!;
  finish.onchange=()=>apply({finish:finish.value||undefined});
  panel.querySelectorAll<HTMLButtonElement>('[data-tone]').forEach(b=>{
    const tone=toneIds.find(t=>t===b.dataset.tone);
    b.onclick=()=>apply({tone});
  });
  panel.querySelector<HTMLButtonElement>('[data-reset-tone]')!.onclick=()=>apply({tone:undefined});
  panel.querySelector<HTMLButtonElement>('[data-random-tone]')!.onclick=()=>apply({tone:differentTone(object.propLook?.tone)});
  paint();
}
