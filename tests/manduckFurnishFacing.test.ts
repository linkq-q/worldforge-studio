import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { furnishZone, type FloorBox, type Furnishing, type FurnishInput } from '../src/server/manduckFurnish';
import { compileManduckSpace } from '../src/server/manduckSpace';
import { furnishOutdoorZone } from '../src/server/manduckOutdoor';

const zone: ManduckZone = {
  id:'hall',name:'大厅',x:0,z:0,width:28,depth:20,y:0,target:[18,14,0],cover:.3
};
const desk: Furnishing = {assetId:'counter',role:'host',dimensions:[3.2,1.1,1.8]};
const seat: Furnishing = {assetId:'seat',companion:true,role:'seat',hosts:['counter'],dimensions:[.72,.95,.6]};
const back: Furnishing = {assetId:'locker',backing:true,role:'screen',hosts:['counter'],dimensions:[2.6,2,.8]};
type Point = [number,number];

it.each([true,false])('pairs explicit island backs across a reserved work strip, indoors %s',inside=>{
  const size:[number,number,number]=[36,8,26];
  const m=createEmptyMap('独立工位','test',size,'voxel',inside?'indoor':'outdoor',inside?size:undefined);
  const space=compileManduckSpace({idea:'作业',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},m.sceneMode);
  function run(part:Furnishing,cap=3){
    const floor:FloorBox[]=[],work:FloorBox[]=[],notes:string[]=[];
    const sites=furnishZone(m,zone,[{...desk,series:true,signature:true},seat,part],floor,'island',3,0,[-16,0],cap,
      w=>work.push(w),n=>notes.push(n),{explicitCount:true,space,physical:[],limitRepeats:true,cadence:true});
    return {floor,work,notes,hosts:sites.filter(s=>s.assetId==='counter'),backs:sites.filter(s=>s.backing),chairs:sites.filter(s=>s.companion)};
  }
  const {floor,work,hosts,backs,chairs}=run(back);
  expect(hosts).toHaveLength(3);
  expect(backs.length).toBeGreaterThan(0);
  expect(chairs.length).toBeGreaterThanOrEqual(hosts.length);
  for (const b of backs) {
    const h = hosts.find(s => Math.abs(Math.hypot(s.position[0]-b.position[0],s.position[1]-b.position[1])
      - (desk.dimensions[2]+back.dimensions[2])/2 - 1.85) < .01);
    expect(h).toBeDefined();
    const [x,z] = h!.position;
    expect(work.some(w => Math.abs(Math.hypot(w.x-x,w.z-z)-desk.dimensions[2]/2-.925)<.01 &&
      Math.abs(Math.hypot(w.x-b.position[0],w.z-b.position[1])-back.dimensions[2]/2-.925)<.01 &&
      Math.abs(Math.min(w.dx,w.dz)*2-1.85)<.01)).toBe(true);
  }
  for(const [i,b] of floor.entries()) for(const q of floor.slice(i+1).concat(work))
    expect(Math.abs(b.x-q.x)>=b.dx+q.dx-.001 || Math.abs(b.z-q.z)>=b.dz+q.dz-.001).toBe(true);
  expect(run({...back,hosts:undefined}).backs).toHaveLength(0);
  expect(run({...back,hosts:['unrelated']}).backs).toHaveLength(0);
  expect(run(back,1).backs).toHaveLength(1);
  const missed=run({...back,dimensions:[44,2,1]});
  expect(missed.hosts).toHaveLength(3);
  expect(missed.notes.join('')).toContain('背件');
});

it('places a named side case by a shallow bench without promoting oversized or loose partners',()=>{
  const m=createEmptyMap('庭院','test',[36,8,26],'voxel','outdoor');
  const space=compileManduckSpace({idea:'休息',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},m.sceneMode);
  const bench:Furnishing={...desk,series:true,signature:true,role:'seat',dimensions:[2.4,.84,.645]};
  const bag:Furnishing={...seat,role:'prop',dimensions:[1.2,.8,.94]};
  const run=(partner:Furnishing)=>furnishZone(m,zone,[bench,partner],[],'island',6,0,[-16,0],0,undefined,undefined,
    {explicitCount:true,space,physical:[],limitRepeats:true,cadence:true,face:[0,22]}).filter(s=>s.companion);
  expect(run(bag).length).toBeGreaterThan(0);
  expect(run({...bag,hosts:undefined})).toHaveLength(0);
  expect(run({...bag,dimensions:[1.2,.8,1.3]})).toHaveLength(0);
});

it('admits compact seats as independently equipped stations only for an explicit row',()=>{
  const m=createEmptyMap('庭院','test',[36,8,26],'voxel','outdoor');
  const space=compileManduckSpace({idea:'工位',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},m.sceneMode);
  const station:Furnishing={assetId:'counter',role:'seat',series:true,signature:true,dimensions:[.86,.99,1.19]};
  const run=(lead:Furnishing,extras:Furnishing[])=>furnishZone(m,zone,[lead,...extras],[],'aisle',4,0,[-16,0],0,undefined,undefined,
    {explicitCount:true,space,physical:[],limitRepeats:true,cadence:true}).filter(o=>o.assetId===lead.assetId);
  expect(run(station,[back])).toHaveLength(4);
  expect(run(station,[])).toHaveLength(0);
  expect(run(station,[{...back,hosts:['other']}])).toHaveLength(0);
  expect(run({...station,series:false},[back])).toHaveLength(0);
});

it('keeps an explicitly scheduled run of broad low screens at the measured size',()=>{
  const m=createEmptyMap('户外设施','test',[36,8,26],'voxel','outdoor');
  const space=compileManduckSpace({idea:'寄存',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},m.sceneMode);
  const row=(role:Furnishing['role'],series=true)=>furnishZone(m,zone,[
    {assetId:'station',series,role,signature:true,dimensions:[2,1.12,1.67]}
  ],[],'aisle',4,0,[-16,0],0,undefined,undefined,
    {explicitCount:true,space,physical:[],limitRepeats:true,cadence:true});
  expect(row('screen')).toHaveLength(4);
  expect(row('screen',false)).toHaveLength(0);
  expect(row('prop')).toHaveLength(0);
});

it.each([true,false])('fits paired seats by their occupied footprint, including a host narrower than a seat (outdoor %s)',outside=>{
  const size:[number,number,number]=[36,8,26];
  const m=createEmptyMap('休息区','test',size,'voxel',outside?'outdoor':'indoor',outside?undefined:size);
  const space=compileManduckSpace({idea:'休息',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},m.sceneMode);
  const side:Furnishing={...desk,series:true,signature:true,dimensions:outside?[.52,.47,.52]:[1.05,.57,.76]};
  const chair:Furnishing={...seat,dimensions:outside?[.8,.86,2.1]:[2.6,.95,.75]};
  const floor:FloorBox[]=[],work:FloorBox[]=[];
  const sites=furnishZone(m,zone,[side,chair],floor,'island',3,0,[-16,0],0,w=>work.push(w),undefined,
    {explicitCount:true,space,physical:[],limitRepeats:true,cadence:true});
  expect(sites.filter(s=>s.assetId===side.assetId)).toHaveLength(3);
  expect(sites.filter(s=>s.companion).length).toBeGreaterThanOrEqual(3);
  for (const [i,b] of floor.entries()) for(const q of floor.slice(i+1).concat(work))
    expect(Math.abs(b.x-q.x)>=b.dx+q.dx-.001 || Math.abs(b.z-q.z)>=b.dz+q.dz-.001).toBe(true);
});

it('keeps an explicit low outdoor carrier with its partner and does not turn loose props into stations',()=>{
  const m=createEmptyMap('庭院','test',[36,8,26],'voxel','outdoor');
  const base:Furnishing={...desk,dimensions:[1.6,.48,1.36],signature:true,series:true};
  const partner:Furnishing={...seat,role:'prop',dimensions:[.8,.96,.9]};
  const run=(parts:Furnishing[])=>furnishOutdoorZone(m,zone,parts,[],'island',4,0,[-16,0],0,
    undefined,undefined,{explicitCount:true,limitRepeats:true,cadence:true});
  const sites=run([base,partner]);
  const fronts=sites.filter(s=>!s.companion);
  expect(fronts).toHaveLength(4);
  for(const h of fronts) expect(sites.some(s=>s.companion &&
    Math.hypot(h.position[0]-s.position[0],h.position[1]-s.position[1])<2)).toBe(true);
  expect(run([base])).toHaveLength(0);
  expect(run([{...base,role:'prop'},partner])).toHaveLength(0);
  expect(run([base,{...partner,hosts:['other']}])).toHaveLength(0);
  expect(run([base,{...partner,remaining:0}])).toHaveLength(0);
});

function solve(pattern:FurnishInput['pattern'],face:Point|undefined,items=[desk],outdoor=false,count=9) {
  const room:[number,number,number]=pattern==='wall'?[28,8,20]:[36,8,26];
  const mode=outdoor?'outdoor':'indoor';
  const map=createEmptyMap('会场','test',room,'voxel',mode,outdoor?undefined:room);
  map.seed=93;
  const space=compileManduckSpace({idea:'hall',zones:[zone],routes:[],watch:[-17,0,0],ignoredRoutes:[]},mode);
  const boxes:FloorBox[]=[],work:FloorBox[]=[],notes:string[]=[];
  const sites=(outdoor?furnishOutdoorZone:furnishZone)(map,zone,items,boxes,pattern,count,0,[-16,0],3,
    b=>work.push(b),s=>notes.push(s),{space,physical:[],explicitCount:true,limitRepeats:true,face});
  return {sites,hosts:sites.filter(s=>!s.companion&&!s.backing),boxes,work,notes};
}

it.each(['aisle','island'] as const)('orients every %s row across the common sightline, leaving the front approach clear', pattern => {
  for (const [tx,tz,yaw] of [[21,1,Math.PI/2],[-21,0,-Math.PI/2],[2,-22,Math.PI],[1,22,0]]) {
    const {hosts,boxes,work}=solve(pattern,[tx,tz]);
    expect(hosts).toHaveLength(9);
    const xAxis=Math.abs(tx)>Math.abs(tz);
    const rows=new Set(hosts.map(s=>s.position[xAxis?0:1]));
    expect(rows.size).toBeGreaterThan(1);
    expect(rows.size).toBeLessThan(hosts.length);
    for (const [i,s] of hosts.entries()) {
      expect(s.rotationY).toBeCloseTo(yaw);
      expect(boxes[i].dx).toBeCloseTo((xAxis?1.8:3.2)/2);
      expect(boxes[i].dz).toBeCloseTo((xAxis?3.2:1.8)/2);
      const [x,z]=s.position;
      expect(work[i].x).toBeCloseTo(x+Math.sin(yaw)*1.52);
      expect(work[i].z).toBeCloseTo(z+Math.cos(yaw)*1.52);
    }
    for (const b of boxes) for (const w of work)
      expect(Math.abs(b.x-w.x)>=b.dx+w.dx-1e-6 || Math.abs(b.z-w.z)>=b.dz+w.dz-1e-6).toBe(true);
  }
});

it('keeps backing behind the selected host and faces the seat toward the host', () => {
  const {sites,hosts}=solve('stall',[-24,0],[desk,seat,back],false,5);
  expect(sites.some(s=>s.backing)).toBe(true);
  expect(sites.some(s=>s.companion)).toBe(true);
  for (const s of sites.filter(s=>s.backing)) {
    expect(s.rotationY).toBeCloseTo(-Math.PI/2);
    expect(hosts.some(h=>h.position[1]===s.position[1] && h.position[0]<s.position[0])).toBe(true);
  }
  for (const s of sites.filter(s=>s.companion)) {
    expect(hosts.some(h=>{
      const dx=h.position[0]-s.position[0],dz=h.position[1]-s.position[1];
      return Math.hypot(dx,dz)<2.5 && Math.abs(Math.sin(s.rotationY)*dx+Math.cos(s.rotationY)*dz-Math.hypot(dx,dz))<1e-5;
    })).toBe(true);
  }
});

it('does not turn a fixed front, reverse a second row, or fall back to the perpendicular axis', () => {
  const fixed = [{...desk,fixed:true}];
  const denied=solve('island',[21,0],fixed);
  expect(denied.hosts).toHaveLength(0);
  expect(denied.notes.join('')).toContain('朝向');
  expect(solve('island',[0,23],fixed).hosts).toHaveLength(9);
  const inner=solve('aisle',[4,0]);
  expect(inner.hosts.length).toBeGreaterThan(1);
  expect(inner.hosts.every(s=>s.rotationY===Math.PI/2 && s.position[0]+.9<=4)).toBe(true);
});

it('respects a shared direction outdoors and keeps an unrequested room free to face its own aisle', () => {
  const {hosts,work}=solve('yard',[0,-20],[desk],true);
  expect(hosts).toHaveLength(9);
  expect(hosts.every(h=>h.rotationY===Math.PI)).toBe(true);
  expect(work).toHaveLength(9);
  const normal=solve('aisle',undefined);
  expect(new Set(normal.hosts.map(h=>h.rotationY)).size).toBeGreaterThan(1);
  expect(normal).toEqual(solve('aisle',undefined));
});

it('keeps a directional wall group on the matching wall', () => {
  const {hosts}=solve('wall',[20,0],[desk],false,3);
  expect(hosts).toHaveLength(3);
  expect(hosts.every(h=>h.rotationY===Math.PI/2 && h.position[0]<0)).toBe(true);
});
