import { MAX_TERRAIN_RESOLUTION, TERRAIN_MIN_HEIGHT, type EditableMap, type MapTerrain } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { Vec3 } from '../shared/protocol';

const keepGround = /全平|无高差|不要高差|平地|保持平坦|必须平坦|(?:保留|保持|沿用|勿改|不改|别动|不要改|只用|必须用)[^，。；\n]{0,6}(?:地形|台阶|梯田|台地|岸线|水岸)|(?:flat|stepped) (?:ground|terrain)|(?:keep|preserve) (?:the )?(?:terrain|shore)/i;

// A heightfield has exactly one interpolation mode. Never convert a partially
// built terrace or an existing shore just to smooth a local feature.
export function canShapeManduckGround(map: EditableMap, prompt: string) {
  return map.sceneMode === 'outdoor' && !map.world && !map.waterBodies.length && !map.objects.length &&
    !keepGround.test(prompt) && map.terrain.heights.every(h => h === 0);
}

type Cell = { run:number; clearance:number; drift:number; packed:number };
type Shape = (x: number, z: number, ground: number, cell:Cell) => number;
type Form = { ski?:unknown; id?:unknown; kind?: unknown; points?: unknown; width?: unknown; center?: unknown; size?: unknown; y?: unknown; profile?:unknown };

function smooth(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function bankBottom(baseY:number,width:number,depth:number){
  return baseY-Math.min(Math.min(width,depth)*.2,Math.max(width,depth)*.15,4.5);
}

export function manduckTerrainForms(map: EditableMap, input: { baseY?: unknown; forms?: unknown }): MapTerrain {
  const [width, height, depth] = map.box.size;
  function level(y: unknown) {
    if (typeof y !== 'number' || !Number.isFinite(y) || y < TERRAIN_MIN_HEIGHT || y + MANDUCK_STANDING.height > height)
      throw new Error('relief_requires_standing_clearance');
    return y;
  }
  const valid = (v: unknown, limit: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit / 2;
  const span = (v: unknown): v is number => typeof v === 'number' && v >= 2 && v <= Math.max(width, depth) * 2;
  const baseY = level(input.baseY ?? .5);

  // Sampling costs scale with the total number of segments. Share the old
  // 12 × 11 bound so a long winding run need not discard the whole ridge.
  let remainingSegments = 12 * 11;
  function compile(form: Form): Shape {
    if (form?.kind === 'bowl') {
      const { center, size } = form;
      if (!Array.isArray(center) || !Array.isArray(size) || !valid(center[0], width) || !valid(center[1], depth) ||
          !span(size[0]) || !span(size[1])) throw new Error('relief_invalid_bowl');
      const bank=form.profile==='bank', short=Math.min(size[0],size[1]);
      const bottom=level(bank && form.y===undefined ? bankBottom(baseY,size[0],size[1]) : form.y);
      return (x, z, ground) => {
        const radius = Math.hypot((x - center[0]) * 2 / size[0], (z - center[1]) * 2 / size[1]);
        if(bank){
          // Steep sides and two walk-out ends. Ease in/out over 15% each,
          // limiting longitudinal slope below the 30 degree walking limit.
          if(radius>=1)return ground;
          const inset=radius ? Math.hypot(x-center[0],z-center[1])*(1/radius-1) : Infinity;
          const t=Math.max(0,1-inset/(short*.35));
          const v=Math.max(0,(radius-.31)/.69),ease=.15;
          const exit=v<ease ? v*v/(2*ease) : v>1-ease ? 1-ease-(1-v)**2/(2*ease) : v-ease/2;
          const along=Math.abs(size[0]>=size[1] ? (x-center[0])/size[0] : (z-center[1])/size[1]);
          const mix=smooth((2*along/(radius||1)-.65)/.24);
          const rise=(1-mix)*smooth(t)*(.6+.4*t)+mix*exit/(1-ease);
          return ground+Math.min(0,bottom-ground)*(1-rise);
        }
        return ground + Math.min(0, bottom - ground) * smooth((1 - radius) / .7);
      };
    }
    const ridge = form?.kind === 'ridge';
    const w = form?.width;
    if ((!ridge && form?.kind !== 'run') || !span(w) || !Array.isArray(form.points) ||
        form.points.length < 2) throw new Error('relief_invalid_axis');
    remainingSegments -= form.points.length - 1;
    if (remainingSegments < 0) throw new Error('relief_too_many_axis_segments');
    const points = form.points.map((point): Vec3 => {
      if (!Array.isArray(point) || !valid(point[0], width) || !valid(point[2], depth))
        throw new Error('relief_invalid_axis_point');
      return [point[0], level(point[1]), point[2]];
    });
    const segments = points.slice(1).map(([u, v, s], i) => {
      const [x, y, z] = points[i];
      const dx = u - x, dz = s - z, length2 = dx * dx + dz * dz;
      if (length2 < 1) throw new Error('relief_degenerate_axis');
      // Spend only spare length on level arrival/departure pads. Leave at
      // least 2.2 m per metre of rise for the connecting grade where possible.
      const length = Math.sqrt(length2);
      const pad = Math.min(w * .7, Math.max(0, length - Math.abs(v - y) * 2.2) / (points.length === 2 ? 2 : 1));
      const start = i === 0 ? pad / length : 0;
      const end = i === points.length - 2 ? pad / length : 0;
      return { x, y, z, dx, dy: v - y, dz, length2, start, end };
    });
    // The middle 40% of a ridge is a broad crest. A run's full width is
    // reserved for the line itself, with the shoulder outside that width.
    const half = w * (ridge ? .2 : .5);
    const ski=!ridge && typeof form.id==='string' && form.id.trim() && (form.ski==='cruise'||form.ski==='sport');
    const shoulder = ridge ? w * .3 : Math.max(6, 1.5 * w);
    return (x, z, ground, cell) => {
      let nearest = Infinity, weighted = 0, total = 0;
      for (const s of segments) {
        const u = x - s.x, v = z - s.z;
        const t = Math.max(0, Math.min(1, (u * s.dx + v * s.dz) / s.length2));
        const d2 = (u - t * s.dx) ** 2 + (v - t * s.dz) ** 2;
        nearest = Math.min(nearest, d2);
        // Blend incident segments through a bend instead of switching heights
        // abruptly on the bisector between the two closest projections.
        const weight = 1 / (.5 + d2) ** 3;
        const grade = ridge ? smooth(t) : Math.max(0, Math.min(1, (t - s.start) / Math.max(1e-6, 1 - s.start - s.end)));
        weighted += weight * (s.y + s.dy * grade);
        total += weight;
      }
      const distance = Math.sqrt(nearest);
      // Intermittent wind deposits belong to newly authored ski terrain,
      // never to an existing map. Keep every other run's interior clean
      // and ease out near both stations, including shared arrival ramps.
      if(!ridge)cell.clearance=Math.min(cell.clearance,distance-half);
      if(ski && distance<half+4) {
        const [a,,b]=points[0],[c,,d]=points[points.length-1];
        const ends=smooth((Math.min(Math.hypot(x-a,z-b),Math.hypot(x-c,z-d))-3)/5);
        const gust=.45+.25*Math.sin(.42*x-.27*z)+.13*Math.cos(.51*z+.21*x);
        cell.drift=Math.max(cell.drift,ends*gust*.88*Math.exp(-.42*(distance-half-1.4)**2));
        cell.packed=Math.max(cell.packed,ends*smooth(1-distance/half)*(form.ski==='sport'?.06:.08));
      }
      const delta = weighted / total - ground;
      let blend = smooth((half + shoulder - distance) / shoulder);
      if (!ridge && blend > 0) {
        // An outer shoulder cannot erase a previous run's clear width. At
        // real crossings ease in the newer grade up to its centre line.
        // Doubling the old shoulder's relative weight spreads the descent
        // when two wide transition bands would otherwise compound.
        const previous = 2 * cell.run / (1 + cell.run);
        cell.run = Math.max(cell.run, blend);
        const priority = smooth(Math.abs(delta) * Math.sqrt(blend) / .5);
        blend *= 1 - previous * priority * (1 - smooth(1 - distance / half));
      }
      return ground + blend * (ridge ? Math.max(0, delta) : delta);
    };
  }

  const forms = input.forms;
  if (!Array.isArray(forms) || !forms.length || forms.length > 12) throw new Error('relief_requires_1_to_12_forms');
  const shapes = forms.map(compile);
  // Native smooth terrain uses triangles for drawing and bilinear samples for
  // movement. Finer samples keep curved transitions close without adding meshes.
  const cells = (size: number, current: number) => Math.max(current, Math.min(MAX_TERRAIN_RESOLUTION, Math.ceil(size / .6) + 1));
  const nx = cells(width, map.terrain.resolutionX), nz = cells(depth, map.terrain.resolutionZ);
  const heights: number[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = width * (i / (nx - 1) - .5), z = depth * (j / (nz - 1) - .5);
    let y = baseY;
    const cell = {run:0,clearance:Infinity,drift:0,packed:0};
    for (const shape of shapes) y = shape(x, z, y, cell);
    if(cell.drift||cell.packed) {
      const change=cell.drift*smooth(cell.clearance/1.5)-cell.packed;
      y=Math.max(TERRAIN_MIN_HEIGHT,Math.min(height-MANDUCK_STANDING.height,y+change));
    }
    heights.push(y);
  }
  return { resolutionX: nx, resolutionZ: nz, heights };
}
