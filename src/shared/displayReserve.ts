import type { Aabb, inspectModelSpace } from './modelBounds';
import type { Vec3 } from './protocol';

// Reserve one continuous, front-accessible patch at the actual placement
// scale. The 1 m cube is a reference disguise in the default UGC profile.
// This is a volume we promise not to decorate, not a spawn or a player path.
export function displayReserve(
  g: ReturnType<typeof inspectModelSpace>, scale: Vec3, at: 'inside' | 'top'
): Aabb | undefined {
  if (!g.localBounds || !scale.every(n => n > 0 && Number.isFinite(n))) return;
  const bounds = g.localBounds;
  const [sx,sy,sz] = scale;
  const shelves = g.parts.filter(p => p.flatBoxTop && (p.max[0]-p.min[0])*sx >= 1 &&
    (p.max[2]-p.min[2])*sz >= 1 && p.max[1]*sy >= .03 && p.max[1]*sy <= 1.4 &&
    (at === 'top' ? p.max[1]*sy >= .28 : (bounds.max[1]-p.max[1])*sy > 1))
    .sort((a,b) => cost(a)-cost(b));
  // A cubic gap at eye level can be out of reach even before adding
  // accessories. Rank a reachable alternative first, accounting for recess
  // and the player's distance from the cabinet. This is only a preference.
  function cost(board:Aabb) {
    const y=board.max[1]*sy;
    const reach=Math.hypot(y,.45+.5+(bounds!.max[2]-board.max[2])*sz);
    return Math.abs(y-.85) + Math.max(0,reach-1.4)*6;
  }
  for (const shelf of shelves) {
    // The front of a library asset faces +Z. At its front edge a point
    // needs the least reach, and obstacles farther back cannot seal it off.
    const z = shelf.max[2]-1/sz;
    if ((bounds.max[2]-shelf.max[2])*sz > .35) continue;
    const y = shelf.max[1]+.004/sy, top = y+1/sy;
    const obstacles = g.parts.filter(p => p.max[1] > y && p.min[1] < top && p.max[2] > z)
      .sort((a,b) => a.min[0]-b.min[0]);
    let x = shelf.min[0];
    for (const p of obstacles) {
      if (p.min[0]-x >= 1/sx) break;
      x = Math.max(x,p.max[0]);
    }
    if (shelf.max[0]-x >= 1/sx)
      return {min:[x,y,z], max:[x+1/sx,top,bounds.max[2]]};
  }
}
