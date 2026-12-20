import {activityGround} from '../src/server/manduckOutdoor';
import {expect,it} from 'vitest';
import {createMapObject,createEmptyMap, sampleTerrainHeight,type MapAsset} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {createManduckPistes} from '../src/server/manduckTerrainSki';
import {manduckTerrainForms} from '../src/server/manduckTerrainForms';

const xaxis=(x:number)=>[[x,8,-15],[x,4,0],[x,.5,15]];
const runs=[{kind:'run',id:'service',width:7,points:xaxis(16)},
  {kind:'run',id:'easy',points:xaxis(-10),width:9,ski:'cruise'},
  {kind:'run',id:'red',points:xaxis(2),width:5,ski:'sport'}];
const post=(x:number)=>({id:'p'+x,transform:{pos:[x,1.1,0]},mesh:{type:'box',params:{width:.16,height:2.2,depth:.16}}});
function scene() {
  const m=createEmptyMap('test','test',[50,16,42]);
  m.terrain=manduckTerrainForms(m,{forms:runs});
  m.assets=[{id:'flag',name:'旗',modelJson:{nodes:[post(-.25),{id:'f',transform:{pos:[.06,1.97,0]},mesh:{type:'box',params:{width:.46,height:.35,depth:.06}}}]}} as MapAsset];
  return m;
}

it('registers only declared ski runs, never infers one, two or all from auxiliary strips',()=>{
  const p=createManduckPistes();
  p.capture([runs[0]]);
  expect(p.reservations()).toEqual([]);
  p.capture(runs);
  expect(p.reservations().map(s=>s.id)).toEqual(['easy','red']);
  const three=createManduckPistes();
  three.capture([...runs,{...runs[2],id:'red2',points:xaxis(12)}]);
  expect(three.reservations()).toHaveLength(3);
  three.bind({run:'easy',pole:'blue'});
  three.bind({run:'service',pole:'unused'});
  expect(three.activePoles()).toEqual(['blue']);
});

it('uses the real left/right foot on terrain and adapts width without moving any original object',()=>{
  const m=scene(),before=structuredClone(m),p=createManduckPistes();p.capture(runs);
  for(const run of ['easy','red'])p.bind({run,pole:'flag'});
  const result=p.finish(m);
  expect(result.warnings).toEqual([]);
  expect(m).toEqual(before);
  expect(result.gates.filter(g=>g.run==='easy').length).toBeGreaterThan(0);
  expect(result.gates.find(g=>g.run==='easy')!.width).toBeGreaterThan(result.gates.find(g=>g.run==='red')!.width);
  const next=applyMapOperations(m,result.operations);
  expect(next.objects).toHaveLength(result.gates.length*2);
  for(const o of next.objects){
    const [x,y,z]=o.transform.position,angle=o.transform.rotation[1];
    // Model lower bound is -.33, upper .29. The centred pole foot is -.23.
    const u=x-.23*Math.cos(angle),v=z+.23*Math.sin(angle);
    const g=result.gates.find(g=>Math.abs(g.center[1]-v)<.01&&Math.abs(g.center[0]-u)<5)!;
    expect(Math.abs(u-g.center[0])).toBeCloseTo(g.width/2,2);
    expect(y).toBeCloseTo(sampleTerrainHeight(next,u,v),2);
  }
});

it('reports a missing marker or unsuitable asset, never moves a landmark or blocks the finish to force counts',()=>{
  const m=scene(),p=createManduckPistes();p.capture(runs);p.bind({run:'unknown',pole:'flag'});
  p.bind({run:'red',pole:undefined});
  const locked=createMapObject('小屋');locked.locked=true;locked.transform.position=[-10,-1,0];locked.transform.size=[9,14,33];m.objects.push(locked);
  p.bind({run:'easy',pole:'flag'});
  const result=p.finish(m);
  expect(result.gates).toEqual([]);
  expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  expect(m.objects).toEqual([locked]);
  const full=createManduckPistes();full.capture(runs);full.bind({run:'red',pole:'flag'});
  (m.assets![0].modelJson as {nodes:unknown[]}).nodes=[post(-2),post(2)];
  expect(full.finish(m).gates).toHaveLength(0);
});
it('reserves the real active run width while leaving the service strip available and keeps legacy rules',()=>{
  const ground=activityGround({forms:runs},'山顶滑雪节')!;
  expect(ground.reserveSurface(-6.6,1,.1,.1)).toBe(true);
  expect(ground.reserveSurface(16,1,.1,.1)).toBe(false);
  expect(ground.reserveSurface(5,1,.1,.1)).toBe(false);
  expect(activityGround({forms:[runs[0]]},'山顶滑雪节')!.reserveSurface(16,1,.1,.1)).toBe(true);
});

it('rotates a flag made on the local Z axis so the fabric extends out and its broad side faces the slope',()=>{
  const m=scene(),p=createManduckPistes();p.capture(runs);p.bind({run:'red',pole:'flag'});
  (m.assets![0].modelJson as {nodes:unknown[]}).nodes=[
    post(0),{id:'cloth',transform:{pos:[0,1.95,.3]},mesh:{type:'box',params:{width:.05,height:.45,depth:.6}}}
  ];
  const result=p.finish(m);
  expect(result.gates.length).toBeGreaterThan(0);
  const next=applyMapOperations(m,result.operations);
  for(const o of next.objects){
    const [x,,z]=o.transform.position,yaw=o.transform.rotation[1];
    expect(Math.abs(Math.cos(yaw))).toBeLessThan(.01);
    expect((x-2)*Math.sin(yaw)).toBeGreaterThan(0);
    expect(result.gates.some(g=>Math.abs(z-g.center[1])<.01)).toBe(true);
  }
});

it('respects the remaining instance budget without ever leaving one lonely pole',()=>{
  const p=createManduckPistes();p.capture(runs);p.bind({run:'red',pole:'flag'});
  expect(p.finish(scene(),1).operations).toEqual([]);
  const pass=p.finish(scene(),3);
  expect(pass.operations).toHaveLength(2);
  expect(pass.gates).toHaveLength(1);
});
it('rejects a footing where the cardinal probes miss a floating downhill corner',()=>{
  const m=scene(),p=createManduckPistes();p.capture(runs);p.bind({run:'red',pole:'flag'});
  const {resolutionX:n,resolutionZ:d}=m.terrain;
  m.terrain.heights=m.terrain.heights.map((_,i)=>6+.22*(i%n/(n-1)-.5)*50-.26*(Math.floor(i/n)/(d-1)-.5)*42);
  (m.assets![0].modelJson as {nodes:unknown[]}).nodes=[post(0),
    {id:'base',transform:{pos:[0,.1,0]},mesh:{type:'box',params:{width:.32,height:.2,depth:.32}}}];
  expect(p.finish(m).gates).toHaveLength(0);
});