import type { ManduckZone } from '../shared/manduckPlan';
import type { FloorBox } from './manduckFurnish';

// A circular scanner describes the object itself. It does not ask for a ring of furniture.
export function islandFocus(
  name: string, anchors: ReadonlyMap<string, FloorBox>, around?: string, face?: string
) {
  if (around) return !face || face===around ? anchors.get(around) : undefined;
  if (anchors.size!==1 || /(?:不|避免|禁止|无需|取消).{0,4}(?:环绕|围绕|环抱|环列|围坐|环形)|\b(?:no|without) surround/i.test(name)) return;
  if (!/环绕|围绕|环抱|环列|围坐|环形.{0,4}(?:工台|工位|座席|座椅|看台|展台)|\bsurround(?:ing)?\b/i.test(name)) return;
  const [id,center]=anchors.entries().next().value!;
  return !face || face===id ? center : undefined;
}

export interface StationRow {
  v: number;
  columns: number[];
  axis?: boolean;
  side?: number;
}

// Cardinal short rows keep the exact rotated footprint. Alternate sides before
// trying deeper rows, and bound the angle to the focus to 45 degrees.
export function islandRows(zone: ManduckZone, center: FloorBox, pitch: number, depth: number, coarse: boolean) {
  const rows: StationRow[]=[];
  const step=coarse ? pitch : Math.max(.6,pitch/6);
  for (let layer=0;layer<(coarse?3:14);layer++) {
    const gap=1.65+depth/2+layer*(coarse ? depth+1.85 : .75);
    for (const axis of [true,false]) {
      const [u,v,extent,limit]=axis
        ? [center.x-zone.x,center.z-zone.z,center.dz,zone.depth/2]
        : [center.z-zone.z,center.x-zone.x,center.dx,zone.width/2];
      const radius=extent+gap;
      const columns=[u];
      for(let offset=step;offset<=radius && columns.length<31;offset+=step) columns.push(u-offset,u+offset);
      for (const side of [-1,1]) {
        const line=v+side*radius;
        if (Math.abs(line)<limit) rows.push({v:line,columns,axis,side});
      }
    }
  }
  return rows;
}
