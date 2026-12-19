// hAIde-seek 9e4f95d1, default seek phase, standing body, no sprint.
// Only the vertical step of simulatePlayerCapsuleMotionForMap in open air.
// Six 0.4 s cadence trials, not a flight path or a movement limit.
const dt = 1/120;
const flapTicks = 48;
const launch = 6.5*Math.sqrt(1.5);
const glideSpeed = 2.2;
const walkSpeed = 4.2;
const groundProbe = .07;

export function flightSample(horizontal: number, rise: number) {
  if (!Number.isFinite(horizontal) || !Number.isFinite(rise) || horizontal < 0) return;
  for (let flaps=0; flaps<=5; flaps++) {
    let y=0, velocity=0, peak=0;
    for (let tick=0; ; tick++) {
      if (tick<=flaps*flapTicks && tick%flapTicks===0) velocity=launch;
      const gravity = velocity<=0 ? 5 : 18;
      y += (velocity-.5*gravity*dt)*dt;
      velocity = Math.max(-glideSpeed, velocity-gravity*dt);
      peak = Math.max(peak,y);
      if (velocity>0) continue;
      if (peak<rise) break;
      const remaining=y-rise-groundProbe;
      if (remaining>0 && velocity>-glideSpeed) continue;
      // Once glide speed is capped every following tick descends by the same amount.
      const extra = remaining>0 ? Math.ceil(remaining/((glideSpeed+.5*gravity*dt)*dt)) : 0;
      const seconds=(tick+1+extra)*dt;
      if (seconds*walkSpeed+1e-8>=horizontal) return {flaps, seconds, hiderCost:5*(1+flaps)};
      break;
    }
  }
}
