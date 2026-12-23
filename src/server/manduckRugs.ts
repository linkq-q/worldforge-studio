import { getMapObjectAabbs, type EditableMap, type MapObjectAabb } from '../shared/map';
import type { ProceduralRug } from '../shared/interiorArtDirection';
import { roomContainsPoint } from '../shared/roomOutline';
import type { VisualZoneRegion } from '../shared/visualDirection';

type Foot = { x: number; z: number; w: number; d: number };
type Form = Foot & { round: boolean };
type Choice = Form & { score: number; area: number; zone: string; exhibit: boolean };

function hull(boxes: MapObjectAabb[]): Foot {
  const left = Math.min(...boxes.map((b) => b.min[0])),
    right = Math.max(...boxes.map((b) => b.max[0]));
  const back = Math.min(...boxes.map((b) => b.min[2])),
    front = Math.max(...boxes.map((b) => b.max[2]));
  return { x: (left + right) / 2, z: (back + front) / 2, w: right - left, d: front - back };
}

function gap(a: Foot, b: Foot) {
  return Math.hypot(
    Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2),
    Math.max(0, Math.abs(a.z - b.z) - (a.d + b.d) / 2)
  );
}

// Signed clearance from the rug edge to a footprint, or to its farthest corner.
function clearance(r: Form, b: Foot, far = false) {
  const sign = far ? 1 : -1;
  const dx = Math.abs(b.x - r.x) + (sign * b.w) / 2,
    dz = Math.abs(b.z - r.z) + (sign * b.d) / 2;
  return r.round ? Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) - r.w / 2 : Math.max(dx - r.w / 2, dz - r.d / 2);
}

function fits(region: VisualZoneRegion, r: Form) {
  if (region.kind === 'path') return false;
  if (region.kind === 'circle')
    return (
      clearance({ ...region, round: true, w: 2 * region.radius, d: 2 * region.radius }, r, true) <= 0 ||
      (r.round && Math.hypot(r.x - region.x, r.z - region.z) + r.w / 2 <= region.radius)
    );
  // Test the whole rug against each zone edge. Conservative for concave groups.
  let side = 0;
  return region.points.every(([x, z], i) => {
    const [xx, zz] = region.points[(i + 1) % region.points.length],
      dx = xx - x,
      dz = zz - z;
    const cross = dx * (r.z - z) - dz * (r.x - x);
    const span = r.round ? Math.hypot(dx, dz) * r.w : Math.abs(dx) * r.d + Math.abs(dz) * r.w;
    side ||= Math.sign(cross);
    return side * cross > span / 2;
  });
}

/** First draft only. Consume final visual bounds once, without changing objects or navigation. */
export function manduckRugs(map: EditableMap, visual: readonly MapObjectAabb[], intent = ''): ProceduralRug[] {
  const { room, interiorArtDirection: art } = map,
    preset = map.lighting.indoorPreset;
  if (
    !room ||
    map.sceneMode !== 'indoor' ||
    map.renderSchemeId ||
    map.confirmedAt != null ||
    !art ||
    art.rugs.length ||
    !art.finishSettings.enabled ||
    !art.finishSettings.rugsEnabled ||
    art.finishSettings.carpetEnabled ||
    art.finishSettings.locked.length ||
    /(?:不要|禁用|不放|无|禁止|不铺|去掉|取消|没有|without|no )[^，。；,;]{0,7}(?:地毯|地垫|红毯|rugs?|carpets?|mats?)/i.test(
      intent
    )
  )
    return [];
  const [cx, y, cz] = room.position,
    [width, , depth] = room.size;
  const boxes = new Map(visual.map((b) => [b.objectId, b])),
    assets = new Map(map.assets?.map((a) => [a.id, a.tags]));
  const groups = new Map(map.designSemantics.groups.map((g) => [g.id, g]));
  const blocked: Foot[] = [];
  for (const p of map.spawnPoints) if (Math.abs(p[1] - y) < 0.25) blocked.push({ x: p[0], z: p[2], w: 1.2, d: 1.2 });
  for (const o of room.openings)
    if (o.kind === 'door' && o.bottom < 1.9) {
      const side = o.wall === 'north' || o.wall === 'west' ? -1 : 1;
      blocked.push(
        o.wall === 'north' || o.wall === 'south'
          ? { x: cx + o.offset, z: cz + side * (depth / 2 - 1.1), w: o.width + 1.6, d: 2.3 }
          : { x: cx + side * (width / 2 - 1.1), z: cz + o.offset, w: 2.3, d: o.width + 1.6 }
      );
    }
  // Use individual posts/flights, not the entire overhead deck's bounds.
  const structure = map.objects.filter((o) => o.visible && o.foundation);
  if (structure.length)
    for (const b of getMapObjectAabbs({ ...map, objects: structure })) {
      if (b.min[1] < y + 1.9 && b.max[1] > y) blocked.push(hull([b]));
    }
  const pieces = map.objects.flatMap((o) => {
    const box = boxes.get(o.id);
    if (
      !box ||
      !o.visible ||
      o.parentId ||
      o.roomOpeningId ||
      !o.assetId ||
      o.foundation ||
      Math.abs(box.min[1] - y) > 0.13 ||
      box.max[1] - y < 0.26
    )
      return [];
    const foot = hull([box]),
      zone = o.designGroupId ?? '',
      tags = assets.get(o.assetId) ?? [];
    const name = o.name,
      use = (groups.get(zone)?.name ?? '') + ' ' + name;
    if (
      o.locked ||
      tags.includes('role-screen') ||
      /楼梯|坡道|隔断|屏风|stairs?|ramp|partition/i.test(name) ||
      /洗|浴|厕|盥|便器|水池|水槽|灶|炉|烘|熔|加工|分拣|装卸|实验|厨房|检修|诊疗|生产|wet|wash|kitchen/i.test(use)
    ) {
      blocked.push(foot);
      return [];
    }
    const anchor = tags.includes('role-anchor');
    const seat = tags.includes('role-seat') || /椅|凳|坐墩|坐垫|阶梯座|卡座|沙发|chair|bench|sofa|pouf/i.test(name);
    const table =
      /桌|席|长案|茶几|会客|沙发|围座|吧台|table|sofa|lounge/i.test(name) &&
      /餐|饮|茶|试吃|休息|迎宾|接待|会客|围座|雅座|阅读|lounge|lobby|dining|reception/i.test(use);
    const exhibit = anchor && preset === 'gallery' && foot.w * foot.d > 3;
    const ordered = seat || /排座|旁听|听讲|观众|坐席|席位|课桌|连座|audience|lecture|pew/i.test(use);
    const longX = Math.abs(Math.sin(o.transform.rotation[1])) > 0.707;
    const direction = Math.sign(longX ? Math.sin(o.transform.rotation[1]) : Math.cos(o.transform.rotation[1]));
    return [{ ...foot, box, zone, name, seat, table, anchor, exhibit, ordered, longX, direction, asset: o.assetId }];
  });
  // Find an actual shared aisle, not a free strip in another part of the
  // building. A traversable stripe can separate seating banks without props.
  const banks = new Map<string, typeof pieces>();
  for (const p of pieces) {
    if (!p.ordered || /餐|食堂|取盘|供餐|dining|canteen/i.test(groups.get(p.zone)?.name ?? '')) continue;
    // Matching units in different colours or styles can share an aisle.
    // Do not join unrelated seating with a different footprint or heading.
    const row = p.seat
      ? [Math.round(p.w * 4), Math.round(p.d * 4), p.direction].join(':')
      : p.asset;
    const key = p.zone + '/' + row + '/' + p.longX;
    const bank = banks.get(key) ?? [];
    bank.push(p);
    banks.set(key, bank);
  }
  let runner: { form: Form; score: number; zone: string } | undefined;
  for (const bank of banks.values()) {
    if (bank.length < 4) continue;
    const { zone, longX } = bank[0],
      region = groups.get(zone)?.region;
    if (!region) continue;
    const center = (b: Foot) => (longX ? b.z : b.x);
    const length = (b: Foot) => (longX ? b.d : b.w);
    const along = (b: Foot) => (longX ? b.x : b.z);
    const breadth = (b: Foot) => (longX ? b.w : b.d);
    const rows = new Set(bank.map((b) => Math.round(along(b) * 2)));
    if (rows.size < 2) continue;
    const columns = [...bank].sort((a, b) => center(a) - center(b));
    const shape = hull(bank.map((s) => s.box));
    for (let i = 2; i <= columns.length - 2; i++) {
      const left = columns[i - 1],
        right = columns[i];
      const start = center(left) + length(left) / 2,
        end = center(right) - length(right) / 2;
      const clearWidth = end - start;
      if (clearWidth < 1.24 || clearWidth > 6.5) continue;
      const axis = (start + end) / 2,
        span = breadth(shape);
      if (span < 3.5) continue;
      const width = Math.min(2.65, clearWidth - 0.37);
      const extent = span + 0.52;
      const r = {
        round: false,
        x: longX ? shape.x : axis,
        z: longX ? axis : shape.z,
        w: longX ? extent : width,
        d: longX ? width : extent
      };
      if (!fits(region, r) || [...blocked, ...pieces].some((b) => clearance(r, b) < 0.1)) continue;
      if (
        [-1, 1].some((i) =>
          [-1, 1].some((j) => !roomContainsPoint(room, r.x + (i * r.w) / 2, r.z + (j * r.d) / 2, 0.25))
        )
      )
        continue;
      const score = Math.min(i, columns.length - i) * 2 + width - Math.abs(center(shape) - axis);
      if (!runner || score > runner.score) runner = { form: r, score, zone };
    }
  }
  const ribbon: ProceduralRug[] = [];
  if (runner) {
    const r = runner.form;
    ribbon.push({
      id: 'aisle',
      units: 'm',
      pattern: 'ribbon',
      layer: 0,
      seed: map.seed >>> 0,
      shape: 'runner',
      rotation: r.d > r.w ? 90 : 0,
      center: [((r.x - cx) * 2) / width, ((r.z - cz) * 2) / depth],
      size: [Math.max(r.w, r.d), Math.min(r.w, r.d)],
      palette:
        preset === 'clean-daylight' && !/红毯|红地毯|red carpet/i.test(intent)
          ? ['#25625f', '#16414c', '#e5bc7b']
          : ['#982f40', '#631f2c', '#edc47b']
    });
  }
  // Size to the participating furniture, including its outer seats. Never
  // put a small medallion under an arbitrary pair from a much larger set.
  const promised=(name:string)=>Number(/圆毯|地毯|绘本毯|地垫|\brug\b/i.test(name));
  for (const [id,group] of [...groups].sort((a,b)=>promised(b[1].name)-promised(a[1].name))) {
    const region=group.region;
    if (!region || runner?.zone===id ||
        !(promised(group.name) || /静读|共读|阅读|[讲听]故事|围坐|围谈|亲子|reading|storytelling/i.test(group.name)) ||
        /不铺|不要|无毯|无地毯|清洗|湿区|洗浴|厨房|诊疗|装卸/.test(group.name)) continue;
    const members=pieces.filter(p=>p.zone===id && (p.seat || p.table));
    if (members.length<2 || !members.some(p=>p.seat)) continue;
    const base=hull(members.map(o=>o.box)), {x,z}=base;
    const round=/圆毯|round rug/i.test(group.name) ||
      /围坐|围谈|环坐/.test(group.name) && Math.max(base.w,base.d)<1.3*Math.min(base.w,base.d);
    for (const pad of [2.8,1.8,1.2]) {
      const w=round ? Math.hypot(base.w,base.d)+pad : base.w+pad;
      const d=round ? w : base.d+pad;
      const r={x,z,w,d,round};
      if (w*d>width*depth*.2 || !fits(region,r) ||
          [-1,1].some(i=>[-1,1].some(j=>!roomContainsPoint(room,x+i*w/2,z+j*d/2,.25))) ||
          (runner && gap(r,runner.form)<.65) || blocked.some(o=>clearance(r,o)<.22) ||
          pieces.some(o=>o.zone!==id && clearance(r,o)<.1)) continue;
      return [...ribbon,{id:'seating',units:'m',pattern:round?'blossom':'inlay',shape:round?'round':'rectangle',
        layer:ribbon.length,seed:map.seed>>>0,rotation:0,center:[(x-cx)*2/width,(z-cz)*2/depth],
        size:[w,d],palette:['#a44837','#d48a4d','#f8d69a']}];
    }
  }
  if (preset !== 'gallery' && preset !== 'warm-workshop') return ribbon;
  const choices: Choice[] = [];
  for (const a of pieces) {
    const region = groups.get(a.zone)?.region;
    if (!region || !(a.exhibit || a.table) || runner?.zone === a.zone) continue;
    if (!a.exhibit && /餐|食堂|就餐|取盘|供餐|dining|canteen/i.test(groups.get(a.zone)?.name ?? '')) continue;
    const near = pieces.filter((b) => b !== a && b.zone === a.zone && gap(a, b) < 3.2);
    const seats = near.filter((b) => b.seat && !b.table && gap(a, b) < 1.35);
    if (!a.exhibit && !seats.length && !a.seat && !/组|连|围座/.test(a.name)) continue;
    const partner = near.filter((b) => b.table && !b.exhibit).sort((l, r) => gap(a, l) - gap(a, r))[0];
    const core = [a, ...seats];
    for (const members of partner ? [core, [...core, partner]] : [core]) {
      const base = hull(members.map((o) => o.box)),
        rotate = base.d > base.w;
      // Match the editor's .12 minimum size, 1.4 scale and inscribed circular mesh.
      for (const [round, pad] of [
        [true, 2.3],
        [true, 1.24],
        [false, 3],
        [false, 2.4]
      ] as const) {
        if (round && !a.exhibit && !/圆毯|围坐|围谈|环坐|round rug/i.test(groups.get(a.zone)?.name ?? '')) continue;
        const diameter = Math.max(Math.hypot(base.w, base.d) + pad, Math.min(width, depth) * 0.168);
        const w = round ? diameter : Math.max(base.w + pad, (rotate ? depth : width) * 0.168);
        const d = round ? diameter : Math.max(base.d + pad, (rotate ? width : depth) * 0.168);
        const area = round ? (Math.PI * w * w) / 4 : w * d;
        if (area > width * depth * 0.145 || (rotate ? d : w) > width * 0.78 || (rotate ? w : d) > depth * 0.78)
          continue;
        const spare = Math.min(1.5, Math.min(w - base.w, d - base.d) / 2 - 0.22);
        const offsets = [[0, 0]];
        for (const s of round ? [0.94] : [0.45, spare]) offsets.push([0, s], [0, -s], [s, 0], [-s, 0]);
        for (const [dx, dz] of offsets) {
          const x = base.x + dx,
            z = base.z + dz,
            r = { x, z, w, d, round };
          if (
            !fits(region, r) ||
            (runner && gap(r, runner.form) < 0.65) ||
            members.some((o) => clearance(r, o, true) > -0.12) ||
            blocked.some((o) => clearance(r, o) < 0.25)
          )
            continue;
          if (
            round
              ? !roomContainsPoint(room, x, z, w / 2 + 0.42)
              : [-1, 1].some((i) =>
                  [-1, 1].some((j) => !roomContainsPoint(room, x + (i * w) / 2, z + (j * d) / 2, 0.42))
                )
          )
            continue;
          const touched = pieces.filter((o) => clearance(r, o) < (o.anchor ? 0.38 : -0.14));
          const on = touched.filter((o) => clearance(r, o, true) <= -0.12);
          if (
            touched.some(
              (o) =>
                o.zone !== a.zone || (!on.includes(o) && (o.anchor || (o.w * o.d > 1.5 && clearance(r, o) < -0.38)))
            )
          )
            continue;
          const cover = on.reduce((s, o) => s + o.w * o.d, 0) / area;
          if (cover < 0.12 || cover > 0.61) continue;
          const score =
            (a.exhibit ? 6 : 0) +
            Math.min(on.length, 5) * 0.55 +
            Math.min(1.5, area / 52) -
            Math.abs(0.29 - cover) * 4 -
            (dx || dz ? 0.36 + 0.32 * Math.abs(dx + dz) : 0) -
            0.6 * (touched.length - on.length) +
            0.08 * pad +
            Number(round === Math.max(base.w, base.d) < 1.7 * Math.min(base.w, base.d)) * 0.25;
          choices.push({ ...r, score, area, zone: a.zone, exhibit: a.exhibit });
        }
      }
    }
  }
  choices.sort((a, b) => b.score - a.score);
  const main = choices[0];
  if (!main) return ribbon;
  const minor = choices.find(
    (r) => r.zone !== main.zone && r.area <= main.area * 0.72 && r.area >= main.area * 0.22 && gap(r, main) > 1.35
  );
  const placed = (minor && !runner ? [main, minor] : [main]).map((r, index): ProceduralRug => {
    const layer = index + ribbon.length;
    const rotate = r.d > r.w,
      u = rotate ? r.d : r.w,
      v = rotate ? r.w : r.d;
    const pattern = r.exhibit ? 'compass' : layer === 0 && u < 2 * v ? 'blossom' : 'inlay';
    const palette =
      pattern === 'compass'
        ? ['#235453', '#d19b5d', '#f4dab0']
        : pattern === 'blossom'
          ? ['#823f39', '#d49454', '#f0cc8a']
          : ['#34534a', '#c29969', '#eccd9b'];
    return {
      id: 'floor-' + layer,
      seed: (map.seed + layer) >>> 0,
      layer,
      pattern,
      palette,
      shape: r.round ? 'round' : u >= v * 2 ? 'runner' : 'rectangle',
      rotation: rotate ? 90 : 0,
      center: [((r.x - cx) * 2) / width, ((r.z - cz) * 2) / depth],
      size: [Math.max(0.12, u / (width * 1.4)), Math.max(0.12, v / (depth * 1.4))]
    };
  });
  return [...ribbon, ...placed];
}
