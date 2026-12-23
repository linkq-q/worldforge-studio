import type { ManduckZone } from '../shared/manduckPlan';
import type { FloorBox } from './manduckFurnish';
import type { Vec3 } from '../shared/protocol';

// Two distinct, side-by-side focal points can share a central aisle. Keep
// one common bank for a single stage, facing stages and very narrow rooms.
export function seatingWing(zone: ManduckZone, face: [number, number], peer: [number, number], width: number) {
  const dx = face[0] - zone.x, dz = face[1] - zone.z;
  const px = peer[0] - zone.x, pz = peer[1] - zone.z;
  const acrossX = Math.abs(dz) >= Math.abs(dx);
  if (acrossX !== (Math.abs(pz) >= Math.abs(px)) || (acrossX ? dz * pz : dx * px) <= 0) return zone;
  const [a, b] = acrossX ? [dx, px] : [dz, pz];
  const span = acrossX ? zone.width : zone.depth;
  const lane = 2.4, half = (span - lane) / 2;
  if (a * b >= 0 || Math.abs(a - b) < span * 0.25 || half < width * 2 + 1.6) return zone;
  const shift = Math.sign(a) * (half + lane) / 2;
  return acrossX ? { ...zone, x: zone.x + shift, width: half } : { ...zone, z: zone.z + shift, depth: half };
}

// Search complete sight-facing blocks. The useful question is which columns
// are clear for every row, not which individual chair scores highest.
export function seatingBlock(
  zone: ManduckZone,
  [w, h, d]: Vec3,
  limit: number,
  direction: { rowX: boolean; sign: number; toward: number },
  legal: (box: FloorBox, height: number, approach: boolean) => boolean,
  admit: (seats: FloorBox[], work: FloorBox[]) => boolean
) {
  const { rowX, sign, toward } = direction;
  const across = rowX ? zone.width : zone.depth,
    depth = rowX ? zone.depth : zone.width;
  const at = (u: number, v: number, length: number): FloorBox =>
    rowX
      ? { x: zone.x + u, z: zone.z + v, dx: w / 2, dz: length / 2 }
      : { x: zone.x + v, z: zone.z + u, dx: length / 2, dz: w / 2 };
  type Column = { u: number; seats: FloorBox[]; work: FloorBox[] };
  // Keep the 1.20 m working strip plus clearance at both lips, even in
  // the most compact bank. Rows used to lose a full rank to accumulated padding.
  const roomyBank=w>=3 && d>=1.4 && limit<=2*Math.floor(depth/(d+1.9));
  const pitch = d + (roomyBank ? 1.9 : 1.32),
    span = across - w - 0.4;
  if (limit < 4 || span < w + 1.15 || depth < pitch * 2) return;
  const proposals: { score: number; columns: Column[]; rows: number }[] = [];
  // A transverse route may split the floor into front and rear banks.
  // Keep their longitudinal aisle and column centres aligned, skipping
  // only the rows that the route (or another protected area) really cuts.
  const near = -depth / 2 + d / 2 + 1.27,
    far = depth / 2 - d / 2 - 0.14;
  const stride=pitch;
  for (const aisle of [2, 2.1, 2.5, 2.9, 3.35, 4.25]) {
    for (const gap of [1.65,1.18,.2]) {
      const axis = (w + aisle) / 2;
      const lanes = Array.from({ length: 4 }, (_, i) => axis + i * (w + gap)).filter((u) => u <= span / 2);
      if (!lanes.length) continue;
      // Make the row pitch an exact multiple of the search step. Rounding
      // each next row up independently can cost a whole rank in a tight hall.
      const step = Math.max(stride / Math.ceil(stride / .25), (far - near) / 130);
      const scan = Math.min(130, Math.ceil((far - near) / step));
      const slots = [];
      for (let j = 0; j <= scan; j++) {
        const v = Math.min(far, near + step * j);
        if (v - sign * toward < d / 2 + 1.22) continue;
        const pairs = [];
        for (const u of lanes) {
          const seats = [at(-u, v * sign, d), at(u, v * sign, d)];
          const front = [at(-u, (v - d / 2 - 0.62) * sign, 1.2), at(u, (v - d / 2 - 0.62) * sign, 1.2)];
          if (!seats.every((b) => legal(b, h, false)) || !front.every((b) => legal(b, 1.8, true))) break;
          pairs.push({ seats, front });
        }
        if (pairs.length) slots.push({ v, pairs });
      }
      for (let n = 1; n <= lanes.length; n++) {
        const width = 2 * n;
        const good = slots.filter((r) => r.pairs.length >= n);
        const max = Math.min(9, Math.floor(limit / width));
        if (max < 2) break;
        for (let first = 0; first < good.length - 1; first++) {
          const rows = [good[first]];
          for (let j = first + 1; j < good.length && rows.length < max; j++)
            if (good[j].v - rows.at(-1)!.v >= stride - 1e-6) rows.push(good[j]);
          if (rows.length < 2) break;
          const columns = Array.from({ length: width }, (_, i) => ({
            u: lanes[i >> 1] * (i % 2 === 0 ? -1 : 1),
            seats: rows.map((r) => r.pairs[i >> 1].seats[i % 2]),
            work: rows.map((r) => r.pairs[i >> 1].front[i % 2])
          }));
          const spread = rows.at(-1)!.v - rows[0].v;
          // Favour a legible centre line over a few scattered extra pieces.
          const score =
            rows.length * width +
            1.25 + (rows.length>=4 && width>=4 ? 1 : 0) -
            Math.abs(rows[0].v + rows.at(-1)!.v) * 0.055 -
            Math.abs(rows.length - width) * 0.14 -
            Math.abs(aisle - 2.55) * 0.1 +
            (gap > 1 && n > 1 ? gap*.28 : 0) -
            Math.max(0, spread - (rows.length - 1) * stride) * 0.02;
          proposals.push({ score, columns, rows: rows.length });
          // A side aisle may clip the tips of a bank. Keep the rectangular
          // centre and extend it only in complete, centred pairs at its ends.
          let spare = Math.floor((limit - rows.length * width) / 2);
          if (n < 2 || !spare || rows.length === 9) continue;
          const ends = [
            slots.filter((s) => s.v <= rows[0].v - stride + 1e-6).at(-1),
            slots.find((s) => s.v >= rows.at(-1)!.v + stride - 1e-6)
          ]
            // A short final row can be a quantity constraint as well
            // as an architectural constraint. Keep it centred either way.
            .filter((s) => s && (s.pairs.length < n || spare < n))
            .sort((a, b) => b!.pairs.length - a!.pairs.length);
          if (!ends.length) continue;
          const extended = columns.map((c) => ({ u: c.u, seats: c.seats.slice(), work: c.work.slice() }));
          let added = 0,
            count = 0;
          for (const edge of ends) {
            if (!spare || !edge || rows.length + added >= 9) break;
            const gap = Math.min(Math.abs(edge.v - rows[0].v), Math.abs(edge.v - rows.at(-1)!.v));
            if (gap > stride + 1.8) continue;
            const pairs = Math.min(edge.pairs.length, spare);
            for (let i = 0; i < pairs * 2; i++) {
              extended[i].seats.push(edge.pairs[i >> 1].seats[i % 2]);
              extended[i].work.push(edge.pairs[i >> 1].front[i % 2]);
            }
            spare -= pairs;
            count += pairs * 2;
            added++;
          }
          if (added)
            proposals.push({ score: score + count - 0.85 * added, columns: extended, rows: rows.length + added });
        }
      }
    }
  }
  // A narrow or off-centre hall can still use a complete offset block.
  const samples = Math.min(72, Math.ceil(span / 0.37));
  // In a deep hall a compact bank can leave both ends vacant. Try a
  // passing gap between ranks as well, without sacrificing a whole row.
  const layouts: { rows:number; step:number }[] = [];
  for (let rows = Math.min(9, Math.floor(limit / 2), Math.floor(depth / pitch)); rows >= 2; rows--) {
    const roomy = Math.min(d + 2.1, (depth - pitch) / (rows - 1));
    if (roomy > pitch + .3) layouts.push({ rows, step: roomy });
    layouts.push({ rows, step: pitch });
  }
  for (const { rows, step } of layouts) {
    const slack = Math.max(0, depth - pitch - (rows - 1) * step);
    const steps = Math.min(14, Math.ceil(slack / 0.9));
    for (let i = 0; i <= steps; i++) {
      const first = -depth / 2 + 1.26 + d / 2 + (steps ? (slack * i) / steps : 0);
      if (first - toward * sign < d / 2 + 1.22) continue;
      const columns: Column[] = [];
      for (let j = 0; j <= samples; j++) {
        const u = span * (j / samples - 0.5);
        const seats: FloorBox[] = [],
          work: FloorBox[] = [];
        for (let r = 0; r < rows; r++) {
          const v = (first + r * step) * sign;
          const seat = at(u, v, d),
            front = at(u, v - sign * (d / 2 + 0.62), 1.2);
          if (!legal(seat, h, false) || !legal(front, 1.8, true)) break;
          seats.push(seat);
          work.push(front);
        }
        if (seats.length === rows) columns.push({ u, seats, work });
      }
      // Reserve a real longitudinal aisle. Other columns may share a short bank.
      const max = Math.min(6, Math.floor(limit / rows));
      for (let count = max; count>=2; count--) for (let start = 0; start <= columns.length-count; start++) {
        const chosen = [columns[start]];
        for (const next of columns.slice(start + 1)) {
          if (next.u - chosen.at(-1)!.u < w + (chosen.length === Math.floor(count / 2) ? 2 : w>=1.6 ? 1.45 : .42)) continue;
          chosen.push(next);
          if (chosen.length === count) break;
        }
        if (chosen.length < count) break;
        const left = chosen[0].u,
          right = chosen.at(-1)!.u;
        if (!chosen.some((c, k) => k && c.u - chosen[k - 1].u >= w + 2)) continue;
        const score =
          chosen.length * rows + (step - pitch) -
          Math.abs(left + right) * 0.22 -
          Math.abs(first + ((rows - 1) * step) / 2) * 0.05 -
          (right - left - (chosen.length - 1) * w) * 0.04 -
          Math.max(0,...chosen.slice(1).map((c,j)=>c.u-chosen[j].u-w-5))*.27 -
          Math.abs(rows - chosen.length) * 0.11;
        proposals.push({ score, columns: chosen, rows });
      }
    }
  }
  for (const p of proposals.sort((a, b) => b.score - a.score).slice(0, 32)) {
    const seats = p.columns.flatMap((c) => c.seats),
      work = p.columns.flatMap((c) => c.work);
    if (admit(seats, work)) return { seats, work, rows: p.rows, columns: p.columns.length };
  }
}

// Lay out complete, mirrored banks on concentric arcs. Distances are measured
// from the actual focal point, even when the stage is off the room axes.
// Admission can reserve space, so only call it for complete proposals.
export function fanBlock(
  zone: ManduckZone, [w,h,d]: Vec3, limit: number, focus: [number,number],
  legal: (box: FloorBox, height: number, approach: boolean) => boolean,
  admit: (seats: FloorBox[], work: FloorBox[]) => boolean
) {
  const [fx,fz]=focus;
  const distance=Math.hypot(fx-zone.x,fz-zone.z);
  if (distance<.05 || limit<4 || !Number.isFinite(distance)) return;
  // A radial aisle through the zone centre may run into a cross-aisle.
  // Turn the complete bank around its existing focal point, never individual
  // seats. Try the centred orientation first to keep unobstructed banks stable.
  const bearing=Math.atan2(fx-zone.x,fz-zone.z);
  const spread=Math.min(.24,Math.atan2(Math.min(zone.width,zone.depth)*.36,distance));
  type Arc = {seats:(FloorBox & {yaw:number})[];work:FloorBox[];rows:number;columns:number};
  const proposals:Arc[]=[];
  const overlap=(a:FloorBox,b:FloorBox,pad=0)=>Math.abs(a.x-b.x)<a.dx+b.dx+pad && Math.abs(a.z-b.z)<a.dz+b.dz+pad;
  // A cross aisle can cut off both ends of every circular row in a wide
  // room. Try a shallower ellipse in that case, opening both wings in pairs.
  // Curvature changes the centres only. Each seat still faces the real focus.
  const profiles = [
    {bend:1, minPairs:1, turns:[0,.25,-.25,.5,-.5,.75,-.75,1,-1]},
    {bend:.3, minPairs:1, turns:[0,.5,-.5]},
    // A narrow first pair may consume the only radius where a full row fits.
    {bend:.3, minPairs:2, turns:[0]},
    // In a broad, shallow hall the outer pair otherwise hits the cross aisle.
    {bend:.1, minPairs:3, turns:[0]}
  ];
  search: for (const {bend,turns,minPairs} of profiles) for (const turn of turns) {
    const tapered=bend<1;
    const angle=bearing+turn*spread;
    const ux=Math.sin(angle), uz=Math.cos(angle);
    const alongZ=Math.abs(uz)>=Math.abs(ux);
    const half=(alongZ ? zone.depth : zone.width)/2;
    const breadth=alongZ ? zone.width : zone.depth;
    const sign=Math.sign(alongZ ? uz : ux);
    const columns=Math.min(5,Math.floor(tapered ? (limit-2)/2 : limit/4),Math.floor(breadth/(2*w)));
    const step=Math.max(.32,2*half/100);
    for (let n=columns;n>=minPairs;n--) for (const aisle of [2,3.2,4.6]) {
      const seats:Arc['seats']=[], work:FloorBox[]=[];
      const cap=tapered ? 9 : Math.min(9,Math.floor(limit/(2*n)));
      let rows=0,widest=0;
      for (let r=Math.max(2,distance-half);r<=distance+half && rows<cap && seats.length+2<=limit;r+=step) {
        const start=seats.length;
        for (let i=0;i<2*n && seats.length<limit;i++) {
          const u=(i%2===0?1:-1)*((w+aisle)/2+Math.floor(i/2)*(w+Math.min(1.25,.24+d*.57)));
          if (Math.abs(u)>(tapered ? 1.24 : .78)*r) break;
          const v=Math.sqrt(r*r-bend*u*u);
          const x=fx-ux*v+uz*u, z=fz-uz*v-ux*u;
          const yaw=Math.atan2(fx-x,fz-z), a=Math.abs(Math.cos(yaw)), b=Math.abs(Math.sin(yaw));
          const dx=(a*w+b*d)/2, dz=(a*d+b*w)/2;
          const body={x,z,dx,dz,yaw};
          // Reserve a human-width work strip beyond the conservative rotated
          // bounds. Adjacent fronts may share open floor, never a solid body.
          const front=alongZ ? {x,z:z+sign*(dz+.64),dx:Math.min(.8,dx),dz:.6}
            : {x:x+sign*(dx+.64),z,dx:.6,dz:Math.min(.8,dz)};
          if (!legal(body,h,false) || !legal(front,1.8,true) ||
              seats.some(t=>overlap(t,body,.16)||overlap(t,front)) ||
              work.some(t=>overlap(t,body))) break;
          seats.push(body);
          work.push(front);
        }
        const pairs=Math.floor((seats.length-start)/2);
        const accepted=(tapered && pairs>=minPairs) || pairs===n ? pairs*2 : 0;
        seats.length=work.length=start+accepted;
        if (!accepted) continue;
        widest=Math.max(widest,accepted);
        rows++;
        r+=d+1.2-step;
      }
      if (rows && (!tapered || rows>=2)) proposals.push({seats,work,rows,columns:widest});
    }
    if (!turn && proposals.some(p=>p.rows>=2 && p.seats.length>=limit*.7)) break search;
  }
  // An intervening aisle can split the radial rows. A whole additional row
  // may fit on its far side. Preserve the seat pitch, approach and focal point.
  const banks=proposals.filter(p=>p.rows>=2);
  const radius=(p:FloorBox)=>Math.hypot(p.x-fx,p.z-fz);
  const singles=proposals.filter(p=>p.rows===1);
  const extended=banks.flatMap(bank=>{
    if (bank.seats.length+bank.columns>limit) return [];
    const extra=singles.find(row=>row.columns===bank.columns &&
      !bank.seats.some(p=>Math.abs(radius(p)-radius(row.seats[0]))<d+1.2 ||
        row.seats.some(q=>overlap(p,q,.16)) || row.work.some(q=>overlap(p,q))) &&
      !bank.work.some(p=>row.seats.some(q=>overlap(p,q))));
    return extra ? [{seats:[...bank.seats,...extra.seats],work:[...bank.work,...extra.work],
      rows:bank.rows+1,columns:bank.columns}] : [];
  });
  const complete=[...banks,...extended].sort((a,b)=>b.seats.length-a.seats.length);
  for (const layout of complete) {
    if (layout.seats.length<limit*.7) break;
    if (admit(layout.seats,layout.work)) return layout;
  }
  // The aisle may be wider than the inner pair, or intersect the focus.
  // Prefer symmetric wings. A diagonal passage may clip only one side of
  // a row. Keep a shortened wing if it still forms a row facing the focus.
  const sx=Math.sin(bearing), sz=Math.cos(bearing);
  const span=(Math.abs(sz)*zone.width+Math.abs(sx)*zone.depth)/2;
  const far=distance+(Math.abs(sx)*zone.width+Math.abs(sz)*zone.depth)/2;
  const pitch=Math.hypot(w,d)+1.32;
  const wings:Arc[]=complete.filter(p=>p.seats.length<limit*.7);
  for (const clip of [false,true]) for (const reverse of [false,true])
  for (const bend of [.38,.22,.12]) for (const inset of [0,.125,.25,.5,.75]) {
    const seats:Arc['seats']=[],work:FloorBox[]=[];
    let rows=0,columns=0;
    // A rear passage can clip a forward-grown bank. Search from that
    // boundary too, preserving full pairs and their clear approaches.
    const near=Math.max(2,2*distance-far);
    const step=reverse ? -1 : 1;
    for (let r=reverse ? far : near;r>=near && r<=far && seats.length+2<=limit;r+=step*.32) {
      const start=seats.length;
      for (let u=1+w/2+inset*pitch;u<=span && seats.length+2<=limit;u+=pitch) {
        const v=r-bend*u*u/span;
        if (v<1.4) break;
        const pair=[-1,1].map(sign=>{
          const x=fx-sx*v+sz*u*sign,z=fz-sz*v-sx*u*sign;
          const yaw=Math.atan2(fx-x,fz-z), a=Math.cos(yaw), b=Math.sin(yaw);
          const dx=(Math.abs(a)*w+Math.abs(b)*d)/2,dz=(Math.abs(a)*d+Math.abs(b)*w)/2;
          const front=Math.abs(a)>=Math.abs(b) ? {x,z:z+Math.sign(a)*(dz+.64),dx:Math.min(.8,dx),dz:.6}
            : {x:x+Math.sign(b)*(dx+.64),z,dx:.6,dz:Math.min(.8,dz)};
          return {body:{x,z,dx,dz,yaw},front};
        });
        if (overlap(pair[0].body,pair[1].body,.16)) continue;
        const valid=pair.filter(({body,front},i)=>
          !overlap(pair[1-i].body,front) && !seats.some(s=>overlap(s,body,1.3) || overlap(s,front)) &&
          !work.some(f=>overlap(f,body)) && legal(body,h,false) && legal(front,1.8,true));
        if (!clip && valid.length<2) continue;
        for (const {body,front} of valid) { seats.push(body); work.push(front); }
      }
      if (seats.length-start<(rows ? 2 : 4)) { seats.length=work.length=start; continue; }
      rows++;
      columns=Math.max(columns,seats.length-start);
      r+=step*(d+.98);
    }
    if (rows) wings.push({seats,work,rows,columns});
  }
  // Prefer two or more rows over a single row when they fit the same count.
  wings.push(...singles.filter(p=>p.columns>=4));
  for (const layout of wings.sort((a,b)=>b.seats.length-a.seats.length || b.rows-a.rows))
    if (admit(layout.seats,layout.work)) return layout;
}
