import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import type { ManduckZone } from '../src/shared/manduckPlan';
import { furnishZone, type FloorBox, type Furnishing } from '../src/server/manduckFurnish';
import { compileManduckSpace } from '../src/server/manduckSpace';

const zone: ManduckZone = {
  id:'work',name:'接待',x:0,z:0,y:0,width:28,depth:18,target:[24,16,0],cover:.34
};
const desk: Furnishing = { assetId:'desk',dimensions:[3.1,1.2,1.6],role:'host',spacing:3 };
const screen: Furnishing = { assetId:'panel',dimensions:[2.8,2.5,.7],role:'screen',spacing:2.4 };
const tall: Furnishing = { assetId:'cabinet',dimensions:[3.2,2.4,1.5],role:'screen',spacing:3.6 };
const back: Furnishing = { ...screen, backing:true, hosts:['desk','cabinet'] };

function layout(items:Furnishing[], count:number, active=true) {
  const map = createEmptyMap('工作厅','test',[36,9,24],'voxel','indoor',[36,9,24]);
  const space=compileManduckSpace({idea:'接待',zones:[zone],routes:[],watch:[-15,0,0],ignoredRoutes:[]},'indoor');
  const work:FloorBox[]=[], boxes:FloorBox[]=[];
  const sites=furnishZone(map,zone,items,boxes,'aisle',count,0,[-15,0],8,
    b=>work.push(b),undefined,{space,physical:[],explicitCount:true,limitRepeats:active});
  const hosts=sites.filter(s=>!s.backing&&!s.companion);
  return {sites,hosts,boxes,work};
}

it('shares the repeat budget across a thin screen offered as both a host and a backing', () => {
  const stock = [{...desk,signature:true,remaining:2},tall,screen,back];
  const {sites,hosts,boxes,work}=layout(stock,16);
  const panels=sites.filter(s=>s.assetId==='panel');
  expect(hosts[0].assetId).toBe('desk');
  expect(hosts.some(s=>s.assetId==='cabinet')).toBe(true);
  expect(panels.length).toBeGreaterThan(0);
  expect(panels.length).toBeLessThanOrEqual(3);
  expect(work).toHaveLength(hosts.length);
  expect(boxes.length).toBe(sites.length);
  for (const b of boxes) for (const w of work)
    expect(Math.abs(b.x-w.x)>=b.dx+w.dx-1e-6 || Math.abs(b.z-w.z)>=b.dz+w.dz-1e-6).toBe(true);
});

it('avoids hiding the back of an already tall cabinet with another upright panel', () => {
  const stock = [{...tall,signature:true},back];
  const {sites,hosts}=layout(stock,4);
  expect(hosts).toHaveLength(4);
  expect(sites.some(s=>s.backing)).toBe(false);
  expect(layout(stock,4,false).sites.some(s=>s.backing)).toBe(true);
});

it('gives full tables a common row before paying for optional secondary display cabinets', () => {
  const tables: Furnishing[]=['first','second','third'].map((assetId,i)=>({
    ...desk,assetId,signature:i===0,remaining:2,dimensions:[4.2-i*.2,1,2.1]
  }));
  const chair: Furnishing={assetId:'stool',role:'seat',companion:true,hosts:['desk'],dimensions:[.6,.55,.6]};
  const {hosts}=layout([...tables,desk,back,chair],8);
  expect(hosts).toHaveLength(8);
  expect(hosts[0].assetId).toBe('first');
  expect(new Set(hosts.slice(0,5).map(h=>h.assetId)).size).toBeGreaterThanOrEqual(3);
  const firstRow=hosts.filter(h=>h.rotationY===hosts[0].rotationY && Math.abs(h.position[1]-hosts[0].position[1])<.25);
  expect(firstRow.filter(h=>h.assetId!=='desk').length).toBeGreaterThanOrEqual(3);
});
