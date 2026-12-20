import { applyRugPreset, duckWeave, fullCloth, rugLayouts, rugPresets } from '../shared/rugDesign';
import type { ProceduralRug } from '../shared/interiorArtDirection';

const ink = (rug: ProceduralRug) => [
  rug.palette[0],
  rug.palette[1],
  rug.palette[2] ?? '#eed19f',
  rug.palette[3] ?? '#e67742'
];

export function rugControls(rug: ProceduralRug) {
  const presets = rugPresets
    .map(({ label, rug: r }, i) => {
      const [base, shade, accent] = r.palette;
      return `<button type="button" data-rug-preset="${i}" class="secondary small"><span style="background:${base};border-color:${shade};outline-color:${accent}"></span>${label}</button>`;
    })
    .join('');
  const colors = ink(rug);
  const extra = colors
    .slice(2, rug.pattern === 'pixels' ? 4 : 3)
    .map(
      (color, i) => `
    <label><span>${i ? '点缀' : '镶边'}</span><input type="color" data-rug-ink="${i + 2}" value="${color}"/></label>`
    )
    .join('');
  const header = `<div class="rug-swatches">${presets}</div><div class="rug-colors">${extra}</div>`;
  const pixel = rug.pattern === 'pixels';
  if (!pixel && rug.pattern !== 'patchwork') return header;
  const cloth = pixel ? (rug.pixels ?? duckWeave) : (rug.tiles ?? fullCloth);
  const palette = pixel ? colors : ['transparent', colors[0]];
  const options = pixel ? ['底色', '辅色', '镶边', '点缀'] : ['挖空', '铺毯'];
  return (
    header +
    `<div class="rug-workbench">
  ${!pixel ? `<div class="rug-layouts">${rugLayouts.map(({ label }, i) => `<button type="button" class="secondary small" data-rug-layout="${i}">${label}</button>`).join('')}</div>` : ''}
  <div class="rug-brushes">${options.map((name, i) => `<button type="button" class="secondary small" aria-pressed="${i === 1}" data-rug-brush="${i}" title="${name}"><span style="background:${palette[i]}"></span>${name}</button>`).join('')}</div>
  <div class="rug-grid" role="group" aria-label="${pixel ? '像素图案' : '拼接形状'}">${[...cloth].map((v, i) => `<button type="button" style="background:${palette[+v]}" data-rug-cell="${i}" aria-label="第${Math.floor(i / 8) + 1}行第${(i % 8) + 1}列"></button>`).join('')}</div>
  <small role="status">点击或拖动${pixel ? '上色' : '铺设，空格会露出地板'}，松开即可预览。</small></div>`
  );
}

type Change = (id: string, fn: (rug: ProceduralRug) => void) => void;

export function bindRugControls(host: ParentNode, rugs: ProceduralRug[], change: Change) {
  for (const row of Array.from(host.querySelectorAll<HTMLElement>('[data-rug-row]'))) {
    const id = row.dataset.rugRow!;
    const rug = rugs.find((a) => a.id === id);
    if (!rug) continue;
    const pixel = rug.pattern === 'pixels';
    const colors = ink(rug);
    row.querySelectorAll<HTMLButtonElement>('[data-rug-preset]').forEach(
      (button) =>
        (button.onclick = () => {
          change(id, (item) => applyRugPreset(item, Number(button.dataset.rugPreset)));
        })
    );
    row.querySelectorAll<HTMLInputElement>('[data-rug-ink]').forEach(
      (input) =>
        (input.onchange = () => {
          change(id, (item) => {
            item.palette = colors;
            item.palette[Number(input.dataset.rugInk)] = input.value;
            delete item.materialId;
          });
        })
    );
    row.querySelectorAll<HTMLButtonElement>('[data-rug-layout]').forEach(
      (button) =>
        (button.onclick = () => {
          change(id, (item) => {
            item.tiles = rugLayouts[Number(button.dataset.rugLayout)].cells;
          });
        })
    );
    const grid = row.querySelector<HTMLElement>('.rug-grid');
    if (!grid) continue;
    const palette = pixel ? colors : ['transparent', colors[0]];
    const cells = [...(pixel ? (rug.pixels ?? duckWeave) : (rug.tiles ?? fullCloth))];
    const buttons = row.querySelectorAll<HTMLButtonElement>('[data-rug-brush]');
    const points = grid.querySelectorAll<HTMLButtonElement>('[data-rug-cell]');
    let brush = 1,
      active: number | undefined;
    buttons.forEach(
      (b, i) =>
        (b.onclick = () => {
          brush = i;
          buttons.forEach((other, j) => other.setAttribute('aria-pressed', String(i === j)));
        })
    );
    const commit = () => {
      if (!pixel && !cells.includes('1')) {
        row.querySelector<HTMLElement>('[role=status]')!.textContent = '请至少保留一格地毯。';
        return;
      }
      change(id, (item) => {
        if (pixel) {
          item.pixels = cells.join('');
          item.palette = colors;
        } else item.tiles = cells.join('');
      });
      const next = Array.from(host.querySelectorAll<HTMLElement>('[data-rug-row]')).find(
        (n) => n.dataset.rugRow === id
      );
      next?.querySelectorAll<HTMLButtonElement>('[data-rug-brush]')[brush]?.click();
    };
    const paint = (i: number) => {
      cells[i] = String(brush);
      points[i].style.background = palette[brush];
    };
    points.forEach(
      (button, i) =>
        (button.onclick = (e) => {
          if (!e.detail) {
            paint(i);
            commit();
          }
        })
    );
    const drag = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      const rect = grid.getBoundingClientRect(),
        x = Math.floor(((e.clientX - rect.left) * 8) / rect.width),
        y = Math.floor(((e.clientY - rect.top) * 8) / rect.height);
      if (x >= 0 && x < 8 && y >= 0 && y < 8) paint(y * 8 + x);
    };
    grid.onpointerdown = (e) => {
      if (e.button !== 0 || active !== undefined) return;
      active = e.pointerId;
      grid.setPointerCapture(active);
      drag(e);
    };
    grid.onpointermove = drag;
    grid.onlostpointercapture =
      grid.onpointerup =
      grid.onpointercancel =
        (e) => {
          if (active !== e.pointerId) return;
          active = undefined;
          commit();
        };
  }
}
