import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { manduckSceneLibrary } from '../src/server/manduckLibrary';
import { MapStore } from '../src/server/mapStore';
import {
  createEmptyMap,
  createMapObject,
  getObjectWorldTransforms,
  normalizeMap,
  type MapAsset,
  type MapObject
} from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { inspectModelSpace } from '../src/shared/modelBounds';
import { displayReserve } from '../src/shared/displayReserve';
import { fillSurfaces, shuffleDressing, isAutomaticDetail, type DressingPlan } from '../src/shared/mapDressing';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { offerDetailAlternatives } from '../src/server/manduckDetailOffers';
import { manduckProps } from '../src/server/manduckProps';
import { seatingBlock } from '../src/server/manduckSeating';
import { bindDressing, contactHint } from '../src/server/manduckDressing';
import { shelterClearance } from '../src/shared/manduckShelter';
import { getMapObjectVisualAabbs } from '../src/shared/map';

function asset(id: string, parts: number[][], tags: string[] = []): MapAsset {
  return {
    id,
    name: id,
    prompt: id,
    mode: 'voxel',
    createdAt: 1,
    updatedAt: 1,
    tags,
    modelJson: {
      nodes: parts.map(([x, y, z, width, height, depth], i) => ({
        id: 'part' + i,
        transform: { pos: [x, y + height / 2, z] },
        mesh: { type: 'box', params: { width, height, depth } }
      }))
    },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
  };
}
it('advertises actual exposed parts in the layout catalogue, without implying support on blocked bays or tiny trim',()=>{
  const canopy=asset('shelter',[[0,0,-1,.25,3,.25],[0,3,0,4,.3,4]],['role-host','carry-under']);
  expect(contactHint(canopy)).toBe('suspend:part1');
  const panel=asset('frame',[[0,0,-.4,2,2,.2]],['role-screen']);
  expect(contactHint(panel)).toBe('hang:part0');
  expect(contactHint({...panel,tags:['role-screen','no-carry']})).toBeUndefined();
  const solid=asset('blocked',[[0,0,0,4,3,4],[0,3,0,4,.3,4]],['role-host','carry-under']);
  expect(contactHint(solid)).toBeUndefined();
  expect(contactHint(asset('post',[[0,0,0,.1,4,.1]],['role-screen']))).toBeUndefined();
});
const assets = [
  asset(
    'work',
    [
      [0, 0, 0, 3, 1, 1.7],
      [0, 1, -0.58, 2.95, 1, 0.45]
    ],
    ['role-host', 'carry-top']
  ),
  asset(
    'bench',
    [
      [0, 0, 0, 3, 0.55, 0.9],
      [0, 0.55, -0.36, 3, 1.05, 0.18],
      [0.9, 0.55, 0.1, 0.85, 1, 0.63]
    ],
    ['role-seat', 'carry-seat']
  ),
  asset(
    'bin',
    [
      [0, 0, 0, 1.4, 0.35, 1.2],
      [-0.6, 0.35, 0, 0.2, 0.4, 1.2],
      [0.6, 0.35, 0, 0.2, 0.4, 1.2],
      [0, 0.35, -0.5, 1, 0.4, 0.2],
      [0, 0.35, 0.5, 1, 0.4, 0.2]
    ],
    ['carry-inside']
  ),
  asset(
    'bay',
    [
      [0, 3, 0, 6, 0.2, 4],
      [-2.75, 0, 1.75, 0.5, 3, 0.5],
      [2.75, 0, -1.75, 0.5, 3, 0.5],
      [0, 0, -1.6, 6, 2, 0.8]
    ],
    ['carry-under']
  ),
  asset('block', [[0, 0, 0, 3, 1, 1.7]], ['role-host']),
  asset('a', [[0, 0, 0, 0.36, 0.45, 0.4]]),
  asset('b', [[0, 0, 0, 0.28, 0.32, 0.3]]),
  asset('large', [[0, 0, 0, 3, 3, 2]]),
  asset('wall', [[0, 0, 0, 0.4, 0.4, 0.1]], ['wall-mounted'])
];
function hall(id = 'work', copies = 1) {
  const map = createEmptyMap('Hall', 'test', [60, 12, 28], 'voxel', 'indoor', [60, 12, 28]);
  map.assets = assets;
  for (let i = 0; i < copies; i++) {
    const o = createMapObject('station', id);
    o.id = 'station' + i;
    o.heightMode = 'fixed';
    o.designGroupId = 'hall';
    o.transform.position = [-21 + 6 * i, 0, 5];
    map.objects.push(o);
  }
  return map;
}
function plan(
  map: ReturnType<typeof hall>,
  at: DressingPlan['at'] = 'top',
  items = ['a', 'b'],
  decor = false
): DressingPlan {
  return { hosts: map.objects.map((o) => o.id), items, at, decor };
}
const pose = (v: MapObject[]) => v.map((o) => [o.parentId, o.assetId, o.transform]);
it('does not stock a recess through the closed glass doors of a real catalogue asset',()=>{
  const fridge=manduckSceneLibrary().find(a=>a.name==='饮料冷柜')!;
  const m=hall(fridge.id,4);
  m.assets=[...assets,fridge];
  expect(fillSurfaces(m,[plan(m,'inside')],123,12)).toHaveLength(0);
});
it('lets each district keep its own small silhouette before repeating shared stock across the map',()=>{
  const m=hall('work',5);
  const choices:DressingPlan[]=[];
  m.assets=[...assets];
  for(const [i,o] of m.objects.entries()){
    o.designGroupId='bay'+i;
    const id='local'+i;
    m.assets.push(asset(id,[[0,0,0,.6+i*.04,.14,.21]]));
    choices.push({hosts:[o.id,o.id+'-other'],items:['a',id],at:'top'});
  }
  m.objects.push(...m.objects.map(o=>{
    const sibling=structuredClone(o);
    sibling.id+='-other';
    sibling.transform.position[2]=-5;
    return sibling;
  }));
  const items=fillSurfaces(m,choices,9,5);
  expect(items).toHaveLength(5);
  for(const [i,p] of choices.entries())
    expect(items.find(t=>p.hosts.includes(t.parentId!))?.assetId).toBe('local'+i);
  expect(fillSurfaces(m,choices.map(p=>({...p,items:['a']})),9,5)).toHaveLength(5);
});
it('counts existing floor stock before offering the same prop for a surface',()=>{
  const m=hall('work',1), request=plan(m);
  const a=createMapObject('on the floor','a');
  a.transform.position=[-25,0,5];
  m.objects.push(a);
  for(let seed=0;seed<10;seed++)expect(fillSurfaces(m,[request],seed,1)[0]?.assetId).toBe('b');
});
it('only widens repeated loose choices from eligible stock, keeping precise placements and restrictions',()=>{
  const m=hall('work',6), props=manduckSceneLibrary();
  const basket=props.find(a=>a.name==='姜黄边鲜果筐')!;
  const apple=props.find(a=>a.name==='一个苹果')!;
  const tomato=props.find(a=>a.name==='西红柿')!;
  const choices=[basket.id,'a'];
  const supply=new Map([...assets,basket].map(a=>[a.id,a]));
  const run=(p:DressingPlan,text='采摘区')=>{
    offerDetailAlternatives([p],supply,[apple,tomato,{...apple,id:'off',libraryMetadata:{...apple.libraryMetadata!,enabled:false}}],text,7);
    return p.items;
  };
  expect(run(plan(m,'top',choices))).toEqual([...choices,apple.id]);
  expect(run(plan(m,'top',[basket.id]))).toEqual([basket.id]);
  expect(run(plan(m,'mount',choices))).toEqual(choices);
  expect(run(plan(m,'top',choices),'只放果筐')).toEqual(choices);
  expect(run(plan(m,'top',choices),'不要苹果')).toEqual(choices);
});
it('bounds handheld counter stock in a display, without shrinking loose objects or a saved shuffle',()=>{
  const m=hall('work',3);
  const cup=manduckProps(true).find(a=>a.name==='红盖保温杯')!;
  const saved=JSON.stringify(cup);
  m.assets=[...assets,cup];
  const placements=fillSurfaces(m,[plan(m,'top',[cup.id])],31,8);
  expect(placements.length).toBeGreaterThan(0);
  m.objects.push(...placements);
  const s=getObjectWorldTransforms(m).get(placements[0].id)!.scale[0];
  expect(s*.85).toBeLessThanOrEqual(.47);
  expect(s*.85).toBeGreaterThan(.35);
  shuffleDressing(m,27);
  expect(getObjectWorldTransforms(m).get(placements[0].id)?.scale[0]).toBeCloseTo(s);
  expect(JSON.stringify(cup)).toBe(saved);
});
it('uses the actual top of a marked low mat and keeps floor-level goods out of lanes',()=>{
  const m=hall('mat');
  const patch=asset('mat',[[0,0,0,3.25,.085,2.65]],['carry-top']);
  m.assets=[...assets,patch];
  const run=()=>fillSurfaces(m,[plan(m,'top')],42,5);
  const out=run();
  expect(out.length).toBeGreaterThan(0);
  expect(out.every(o=>Math.abs(o.transform.position[1]-.085)<.001)).toBe(true);
  expect(pose(run())).toEqual(pose(out));
  m.assets=[...assets,{...patch,tags:[]}];
  expect(run()).toHaveLength(0);
  m.assets=[...assets,patch];
  m.spawnPoints=[[-21,0,5]];
  m.assets=[...assets,asset('mat',[[0,0,0,1.15,.08,1.15]],['carry-top'])];
  expect(run()).toHaveLength(0);
});

it('fits small props below a real table overhang without treating the table as walkable',()=>{
  const m=hall('table');
  const top=[0,.9,0,4.4,.2,2.1],leg=[-2,0,0,.15,.9,.15];
  const run=(parts:number[][],tags=['carry-under'])=>{
    m.assets=[...assets,asset('table',parts,tags)];
    return fillSurfaces(m,[plan(m,'under')],29,5);
  };
  const under=run([top,leg]);
  expect(under.length).toBeGreaterThan(0);
  expect(under.every(o=>o.transform.position[1]===0 && Math.abs(o.transform.position[0])>.8)).toBe(true);
  expect(run([top,leg],['carry-top'])).toHaveLength(0);
  expect(run([top,[0,0,0,4.4,.9,2.1]])).toHaveLength(0);
  expect(run([[0,.26,0,4.4,.2,2.1],leg])).toHaveLength(0);
});

it('uses the gap between real open shelves only for an explicitly marked rack',()=>{
  const m=hall('shelf');
  const base=[0,.45,0,2.8,.12,1],cap=[0,1.5,0,2.8,.1,1],leg=[-1.35,0,0,.1,1.5,.1];
  const run=(parts:number[][],tags=['carry-inside'])=>{
    m.assets=[...assets,asset('shelf',parts,tags)];
    return fillSurfaces(m,[plan(m,'inside')],42,5);
  };
  expect(run([base,cap,leg])[0]?.transform.position[1]).toBeCloseTo(.57);
  expect(run([base,cap,leg],['carry-top'])).toHaveLength(0);
  expect(run([base,leg])).toHaveLength(0);
  expect(run([base,cap,leg,[0,.57,.48,2.8,.95,.04]])).toHaveLength(0);
});

it('tests local clearance for a table under a canopy with offset posts, including solid colliders',()=>{
  const m=hall('tray');
  const tent=asset('tent',[[0,2.8,0,6,.2,6],[0,0,-2.8,.18,2.8,.18],[2.8,0,0,.18,2.8,.18]],['carry-under']);
  const tray=asset('tray',[[0,0,0,2,.9,1]],['carry-top']);
  const shelter=createMapObject('roof','tent');
  shelter.heightMode='fixed';
  shelter.transform.position=[-21,0,5];
  m.assets=[...assets,tray,tent];
  const request=plan(m,'top');
  m.objects.push(shelter);
  tent.colliderPlan.boxes=[{min:[-3,2.8,-3],max:[3,3,3]}];
  const out=fillSurfaces(m,[request],13,4);
  expect(out.length).toBeGreaterThan(0);
  const saved={...m,objects:[...m.objects,...out]};
  const check=()=>{
    const boxes=new Map(getMapObjectVisualAabbs(saved).map(b=>[b.objectId,b]));
    return shelterClearance(saved,boxes,new Map(saved.assets!.map(a=>[a.id,a])))(shelter.id,boxes.get(out[0].id)!);
  };
  expect(check()).toBe(true);
  tent.colliderPlan.boxes.push({min:[-3,0,-3],max:[3,2.8,3]});
  expect(check()).toBe(false);
  expect(fillSurfaces(m,[request],13,4)).toHaveLength(0);
});
it('binds thin fittings to exposed rigid panels only and keeps wall items fixed when shuffling',()=>{
  const map=hall('divider',5);
  const panel=asset('divider',[[0,0,0,2,2,.18]],['role-screen']);
  const moving=asset('hatch',[[0,0,0,2,2,.18]],['role-screen']);
  const box=(panel.modelJson as {nodes:object[]}).nodes[0];
  moving.modelJson={nodes:[{id:'service_door'}, {...box,parent:'service_door'}]};
  const glass=asset('pane',[[0,0,0,2,2,.18]],['role-screen']);
  glass.modelJson={nodes:[{...box,tags:[{tag:'base',value:'glass'}]}]};
  expect(contactHint(glass)).toBeUndefined();
  expect(contactHint(moving)).toBeUndefined();
  expect(contactHint({...panel,tags:['role-screen','carry-seat']})).toBeUndefined();
  map.assets=[...assets,panel,asset('deep',[[0,0,0,.5,.4,.6]],['wall-mounted'])];
  const requests=[{zone:'hall',at:'hang' as const,items:['wall']}];
  const models=(id:string)=>map.assets?.find(a=>a.id===id);
  const positions=map.objects.map(o=>({...o,referenceId:o.id}));
  const plans=bindDressing(requests,positions,models,()=>{},true);
  expect(plans[0]?.part).toBe('part0');
  expect(bindDressing(requests,positions,models,()=>{})).toHaveLength(0);
  const attached=fillSurfaces(map,plans,51,10);
  expect(attached.length).toBeGreaterThan(0);
  expect(fillSurfaces(map,[{...plans[0],items:['deep']}],51,10)).toHaveLength(0);
  expect(fillSurfaces(map,[{...plans[0],at:'mount'}],51,10)).toHaveLength(0);
  map.objects.push(...attached);
  expect(shuffleDressing(map,23)).toEqual(map.objects);
});
it('uses the requested part of a rotated model, keeps free copies, and preserves the attachment on save and shuffle',()=>{
  const map=hall('fixture',6);
  const fixture=asset('fixture',[[0,0,0,1,2,.48],[.65,2.05,0,1.1,.24,1],[0,3,0,2,.24,1.3]],['role-screen']);
  map.assets=[...assets,fixture];
  const hosts=map.objects.slice();
  hosts.forEach(h=>h.transform.rotation[1]=Math.PI/2);
  const target=(at:'mount'|'hang'|'suspend',part:string,items:string[])=>({...plan(map,at,items),part});
  for (const [at,id,part,expected] of [
    ['mount','a','part1',2.29],['hang','b','part0',.84],['suspend','a','part2',2.55]
  ] as const){
    const out=fillSurfaces(map,[target(at,part,[id])],51,12);
    expect(out.length,at).toBeGreaterThan(0);
    expect(out.length,at).toBeLessThan(hosts.length);
    const saved=normalizeMap(JSON.parse(JSON.stringify({...map,objects:[...hosts,...out]})));
    const redrawn=shuffleDressing(saved,17);
    for(const result of [saved.objects,redrawn]){
      expect(result.filter(o=>!o.parentId)).toEqual(saved.objects.filter(o=>!o.parentId));
      for(const child of result.filter(o=>o.parentId)){
        expect(child.dressing).toMatchObject({part,at});
        expect(child.transform.position[1]).toBeCloseTo(expected,3);
        if(at==='hang') expect(child.transform.position[2]).toBeCloseTo(.39,3);
        if(at==='mount') expect(child.transform.position[0]).toBeGreaterThan(0);
      }
    }
  }
  expect(fillSurfaces(map,[target('mount','no-such-part',['b'])],51,10)).toHaveLength(0);
  expect(fillSurfaces(map,[target('suspend','part1',['b'])],51,10)).toHaveLength(0);
  expect(fillSurfaces(map,[target('hang','part1',['a'])],51,10)).toHaveLength(0);
});

it('limits a group socket to its own parts even when another assembly hangs below it in the node tree',()=>{
  const map=hall('compound');
  const obj=asset('compound',[[-1,.55,0,1.1,.1,1],[1,1.7,0,1.2,.14,1]]);
  const tree=obj.modelJson as {nodes:{id:string,parent?:string}[]};
  tree.nodes[0].parent='basket';
  tree.nodes[1].parent='otherActor';
  tree.nodes.push({id:'basket'},{id:'otherActor',parent:'basket'});
  map.assets=[...assets,obj];
  const request={...plan(map,'mount',['a']),part:'basket'};
  for(let seed=1;seed<=12;seed++){
    const result=fillSurfaces(map,[request],seed,3);
    expect(result).toHaveLength(1);
    expect(result[0].transform.position[0]).toBeLessThan(0);
  }
});

it('binds a mount and a facade independently, without using walls or unmarked zone hosts as targets',()=>{
  const map=hall('work',0);
  const t=asset('frame',[[0,0,0,2,1,1.5],[0,1,-.4,2,1.4,.2]],['role-host','carry-top']);
  map.assets=[...assets,t];
  const levelDesign=JSON.stringify({idea:'展场',zones:[['g','陈列',[0,0,32,21],0,[10,4,0],20],['e','入口',[22,0,10,15],0,[6,3,0],12]],watch:[0,0,0],routes:[['one','fast','g','e'],['two','hide','e','g']]});
  const code=`function plan(api){
    api.place({assetId:"frame",position:[-8,0,3]});
    api.nest([{host:"frame",at:"hang",part:"part1",items:["b"]},{host:"frame",at:"mount",part:"part0",items:["a"]}]);
  }`;
  const result=executeMapCodePlan(code,map,map.assets,{scope:'scene',mode:'final',requestMode:'generate',promptMode:'main',manduckIntent:'展场',levelDesign,legacyApis:false});
  const children=applyMapOperations(map,result.operations).objects.filter(o=>o.dressing);
  expect(children.map(o=>o.dressing?.part).sort()).toEqual(['part0','part1']);
  const req={zone:'g',at:'mount' as const,part:'part0',items:['a']};
  const hosts=[{assetId:'frame',designGroupId:'g',referenceId:'f'}];
  const source=(id:string)=>map.assets!.find(v=>v.id===id);
  expect(bindDressing([req],hosts,source,()=>{})).toEqual([]);
  expect(bindDressing([{...req,host:'frame',part:''}],hosts,source,()=>{})).toEqual([]);
});

it('spaces the chosen contents across a subset, with the same placement on replay and different ones on a new draw', () => {
  const m = hall('work', 8),
    request = plan(m);
  const draw = (seed: number) => fillSurfaces(m, [request], seed, 15);
  const children = draw(21);
  expect(children.length).toBeGreaterThanOrEqual(4);
  expect(new Set(children.map((o) => o.parentId)).size).toBeLessThan(8);
  expect(new Set(children.map((o) => o.assetId)).size).toBe(2);
  expect(pose(draw(21))).toEqual(pose(children));
  expect(pose(draw(47))).not.toEqual(pose(children));
  expect(draw(31).length).toBeGreaterThan(1);
  expect(fillSurfaces(m, [request], 11, 1)).toHaveLength(1);
  for (const child of children) {
    expect(child.transform.position[1]).toBeCloseTo(1);
    expect(child.transform.position[2]).toBeGreaterThan(-0.23);
    expect(isAutomaticDetail(child)).toBe(true);
  }
});
it('uses both real levels of stepped bench banks, leaving empty seats without decorating thin backs',()=>{
  const m=hall('bank',4);
  m.assets=[...assets,asset('bank',[[0,0,.45,3.5,.46,.8],[0,0,-.45,3.5,.93,.8]],['role-seat','carry-seat'])];
  const parts=fillSurfaces(m,[plan(m,'seat')],61,20);
  const used=new Set(parts.map(p=>p.parentId));
  expect(used.size).toBe(3);
  expect(parts.some(p=>p.transform.position[1]>.9)).toBe(true);
  expect(parts.some(p=>p.transform.position[1]<.6)).toBe(true);
  expect(parts.length).toBeGreaterThan(used.size);
  m.assets=[...assets,asset('bank',[[0,0,.45,3.5,.46,.8],[0,0,-.45,3.5,.93,.42]],['role-seat','carry-seat'])];
  expect(fillSurfaces(m,[plan(m,'seat')],61,20).every(p=>p.transform.position[1]<.6)).toBe(true);
});
it('chooses a free seat below its back, accounts for a scaled and rotated host and stays off its occupant', () => {
  const map = hall('bench');
  const host = map.objects[0];
  host.transform.rotation[1] = Math.PI / 2;
  host.transform.scale = [1.3, 1.5, 1.2];
  for (const seed of [1, 5, 9, 63]) {
    const items = fillSurfaces(map, [plan(map, 'seat')], seed, 5);
    expect(items.length).toBeGreaterThan(0);
    const world = getObjectWorldTransforms({ ...map, objects: map.objects.concat(items) });
    for (const o of items) {
      expect(o.transform.position[0]).toBeLessThan(0.38);
      const t = world.get(o.id)!;
      expect(t.position[1]).toBeCloseTo(0.825);
      expect(t.scale[0]).toBeCloseTo(1);
    }
  }
});
it('fits hats to bare heads inside a group, skips taller signs and old headgear, and leaves players a place',()=>{
  const row=asset('performer',[
    [0,0,0,2.6,.35,.75],[-.8,.35,0,.62,.88,.6],[.8,.35,0,.62,.88,.6],
    [-.8,1.23,0,.65,.56,.66],[.8,1.23,0,.65,.56,.66],[.8,1.79,0,.77,.15,.76],
    [0,1.92,-.75,.8,.54,.56]
  ],['carry-head']);
  const nodes=(row.modelJson as {nodes:{id:string}[]}).nodes;
  nodes[3].id='head_left';nodes[4].id='head_right';nodes[5].id='old_hat';
  const m=hall(row.id,8);
  m.assets=[...assets,row];
  const pools=[plan(m,'head',['a','b'])];
  const children=fillSurfaces(m,pools,136,64);
  expect(children.length).toBeGreaterThanOrEqual(3);
  expect(children.length).toBeLessThanOrEqual(6);
  expect(new Set(children.map(o=>o.parentId)).size).toBe(children.length);
  for (const c of children) {
    expect(c.transform.position[0]).toBeCloseTo(-.8,1);
    expect(c.transform.position[1]).toBeCloseTo(1.79,2);
  }
  expect(pose(fillSurfaces(m,pools,136,64))).toEqual(pose(children));
  const saved=applyMapOperations(m,children.map(object=>({type:'object.add',object})));
  expect(saved.objects.filter(isAutomaticDetail)).toHaveLength(children.length);
  const moved=shuffleDressing(saved,81).filter(isAutomaticDetail);
  expect(moved).toHaveLength(children.length);
  expect(new Set(moved.map(o=>o.parentId)).size).toBe(moved.length);
  expect(pose(moved)).not.toEqual(pose(children));
  const bad=hall('block',4);
  expect(fillSurfaces(bad,[plan(bad,'head')],1,40)).toHaveLength(0);
});
it('resolves the named parent of thin crown meshes and fits small stock accessories to the actor', () => {
  const actor = asset('performer', [
    [-.7, 0, 0, .64, 1.69, .62], [-.7, 1.69, 0, .62, .07, .57],
    [.7, 0, 0, .66, 1.8, .64], [.7, 1.8, 0, .64, .08, .59],
    [0, 2.1, -.63, .5, .4, .32]
  ], ['carry-head']);
  const nodes = (actor.modelJson as {nodes:{id:string;parent?:string}[]}).nodes;
  nodes[1].parent='layer_1';
  nodes[3].parent='head_2';
  nodes.push({id:'layer_1', parent:'head_1'}, {id:'head_1'}, {id:'head_2'});
  const m = hall('performer', 8);
  m.assets = [...assets,actor,asset('cap',[[0,0,0,.29,.14,.29]])];
  const kids = fillSurfaces(m,[plan(m,'head',['cap'])],12,8);
  expect(kids.length).toBeGreaterThan(2);
  for (const o of kids) {
    // The unequal head widths shift the visual centre by 5 mm.
    expect(o.transform.position[0]).toBeCloseTo(o.transform.position[0] < 0 ? -.705 : .695, 4);
    expect(o.transform.position[1]).toBeCloseTo(o.transform.position[0] < 0 ? 1.76 : 1.88);
    expect(o.transform.scale[0] * .29).toBeGreaterThan(.73);
    expect(o.transform.scale[0] * .29).toBeLessThan(.87);
  }
  expect(new Set(kids.map(o => o.transform.position[0])).size).toBe(2);
  const noHead = hall('block',4);
  expect(fillSurfaces(noHead,[plan(noHead,'head')],5,8)).toEqual([]);
});

it('prefers the declared contact group over descriptive prose but never stacks on existing headwear', () => {
  const actor = asset('actor', [[0,0,0,1,1,.9],[0,1,0,.78,.8,.74]], ['carry-head']);
  const parts = (actor.modelJson as {nodes:{id:string;parent?:string;name?:string}[]}).nodes;
  parts[1].parent='head_1';
  parts.push({id:'head_1',name:'无帽演员',parent:'body'}, {id:'body',name:'服装帽饰展示队'});
  const m=hall('actor',6);
  m.assets=[...assets,actor];
  const trial=()=>fillSurfaces(m,[plan(m,'head')],99,10);
  const chosen=trial();
  expect(chosen.length).toBeGreaterThan(1);
  expect(chosen.length).toBeLessThan(m.objects.length);
  expect(chosen.every(p=>Math.abs(p.transform.position[1]-1.8)<.001)).toBe(true);
  const hat = asset('fixed',[[0,1.8,0,.85,.3,.79]]);
  parts.push({...(hat.modelJson as {nodes:typeof parts}).nodes[0], id:'cap_1', parent:'head_1'});
  expect(trial()).toEqual([]);
});

it('sets distinct props in groups on a real worktop, preserving a free side and some bare tables',()=>{
  const m=hall('work',8);
  m.assets = [...assets, asset('c', [[0,0,0,.29,.2,.32],[.06,.2,0,.13,.2,.18]])];
  const items=fillSurfaces(m,[plan(m,'top',['a','b','c'])],12,80);
  const used=m.objects.map(o=>items.filter(t=>t.parentId===o.id));
  expect(used.some(list=>list.length===0)).toBe(true);
  expect(used.filter(list=>list.length>=3).length).toBeGreaterThanOrEqual(2);
  for(const list of used){
    expect(new Set(list.map(p=>p.assetId)).size).toBe(list.length);
    // The rear of this table is occupied by its built-in storage.
    for(const p of list) expect(p.transform.position[2]).toBeGreaterThan(-.22);
    if(list.length>=3){
      const xs=list.map(t=>t.transform.position[0]);
      expect(Math.max(...xs)-Math.min(...xs)).toBeLessThan(2.33);
    }
  }
});

it('does not turn a sparse offer into a host full of copies, even across equivalent models and calls', () => {
  const m = hall('work', 5);
  const original = asset('base', [[0,0,0,.32,.3,.32],[0,.3,0,.16,.14,.16]]);
  const replica = { ...structuredClone(original), name: 'other-id', id: 'copy' };
  m.assets = [...assets, original, replica];
  const request = plan(m, 'top', ['base', 'copy']);
  for (const offer of [[plan(m, 'top', ['a'])], [request], [request, request]]) {
    const pieces = fillSurfaces(m, offer, 12, 50);
    expect(pieces.length).toBeGreaterThan(1);
    expect(new Set(pieces.map(p => p.parentId)).size).toBe(pieces.length);
    expect(pieces.length).toBeLessThan(m.objects.length);
  }
});

it('does not count size, colour, extra trim or a second shelf as a different design', () => {
  const map = hall('work', 6);
  const body = [[0,0,0,.4,.1,.36], [0,.1,0,.23,.29,.21]];
  const same = body.map(box=>box.map(n=>n*.75));
  const options = [asset('first', body), asset('other', [...same, [0,.13,.08,.036,.02,.018]])];
  map.assets = [...assets, ...options];
  const hosts = map.objects.map(o=>o.id);
  for (const seed of [4, 50, 1087]) {
    const requests = ['first','other'].map(id=>({ hosts, items:['a',id,'b'], at:'top' as const }));
    const pieces = fillSurfaces(map, requests, seed, 80);
    const verify = (additions: MapObject[]) => {
      const sets = hosts.map(id=>additions.filter(p=>p.parentId===id));
      expect(sets.some(items=>items.length>=3)).toBe(true);
      for (const items of sets) {
        const ids = items.map(p => p.assetId === 'other' ? 'first' : p.assetId);
        expect(new Set(ids).size).toBe(ids.length);
      }
    };
    verify(pieces);
    verify(shuffleDressing({...map,objects:[...map.objects, ...pieces]},seed+14).filter(isAutomaticDetail));
  }
});

it('treats the aligned outlines of two shipped mount variants as one choice on the same display', () => {
  const map = hall('work',6);
  const variants = manduckSceneLibrary().filter(a=>['海军蓝遮阳渔夫帽','亚麻白遮阳帽'].includes(a.name));
  expect(variants.length).toBe(2);
  map.assets = [...assets, ...variants];
  const ids = variants.map(a=>a.id);
  const items = fillSurfaces(map, [plan(map, 'top', [...ids,'a','b'])], 42, 50);
  const worn = items.filter(o=>ids.includes(o.assetId!));
  expect(new Set(worn.map(o=>o.assetId)).size).toBe(2);
  expect(new Set(worn.map(o=>o.parentId)).size).toBe(worn.length);
});

it('mixes distinct props locally across banks and adjoining zones, including after a redraw', () => {
  const m = hall('stool', 18);
  m.assets = [...assets, asset('stool', [[0,0,0,1,.72,.82]], ['carry-top']),
    asset('c', [[0,0,0,.28,.26,.27]])];
  m.objects.forEach((o,i) => {
    o.transform.position = [i%6 * 1.3 - 4, 0, Math.floor(i/6) * 1.4];
    o.designGroupId = i%2 ? 'west' : 'east';
  });
  const rows = ['west','east'].map(zone => ({...plan(m,'top',['a','b','c']),
    hosts:m.objects.filter(h => h.designGroupId === zone).map(h => h.id)}));
  const inspect = (all: MapObject[]) => {
    const drafts = all.filter(isAutomaticDetail);
    const worlds = getObjectWorldTransforms({ ...m, objects: all });
    for(const [i,p] of drafts.entries()) for(const q of drafts.slice(i+1)) {
      if (p.assetId !== q.assetId) continue;
      const a=worlds.get(p.id)!.position, b=worlds.get(q.id)!.position;
      expect(Math.hypot(a[0]-b[0], a[2]-b[2])).toBeGreaterThanOrEqual(2.699);
    }
    return drafts.length;
  };
  for (const seed of [23,95,144,310,515]) {
    const added=fillSurfaces(m,rows,seed,75);
    expect(added.length).toBeGreaterThanOrEqual(6);
    expect(new Set(added.map(p=>p.assetId)).size).toBe(3);
    const objects = m.objects.concat(added);
    expect(inspect(objects)).toBe(added.length);
    expect(inspect(shuffleDressing({...m,objects},seed+1))).toBe(added.length);
  }
});

it('fits down into a recess below separate lips, and permits only shallow decorative embedding', () => {
  const m = hall('bin');
  const [item] = fillSurfaces(m, [plan(m, 'inside', ['a'])], 4, 2);
  expect(item.transform.position[1]).toBeCloseTo(0.35);
  const [ornament] = fillSurfaces(m, [plan(m, 'inside', ['a'], true)], 4, 2);
  expect(ornament.transform.position[1]).toBeLessThan(0.35);
  expect(ornament.transform.position[1]).toBeGreaterThanOrEqual(0.31);
  const solid = hall('block');
  expect(fillSurfaces(solid, [plan(solid, 'inside')], 3, 3)).toHaveLength(0);
  expect(fillSurfaces(solid, [plan(solid, 'under')], 3, 3)).toHaveLength(0);
  expect(fillSurfaces(m, [plan(m, 'inside', ['large', 'wall'])], 3, 3)).toHaveLength(0);
});
it('uses a genuinely covered, unoccupied bay, leaving its centre and the entrance clear', () => {
  const m = hall('bay');
  const [item] = fillSurfaces(m, [plan(m, 'under')], 11, 5);
  expect(item.transform.position[1]).toBeCloseTo(0);
  expect(Math.abs(item.transform.position[0])).toBeGreaterThan(0.78);
  expect(item.transform.position[2]).toBeGreaterThan(-1.05);
  const block = createMapObject('reserved', 'large');
  block.transform.position = [-21, 0, 5];
  block.transform.scale = [2, 1, 2];
  m.objects.push(block);
  expect(fillSurfaces(m, [{ ...plan(m, 'under'), hosts: ['station0'] }], 5, 5)).toHaveLength(0);
});
it('persists a local reshuffle without moving the parent, edited props, clones or locked pieces', () => {
  const m = hall('work', 8);
  m.objects.push(...fillSurfaces(m, [plan(m)], 21, 16));
  const saved = normalizeMap(JSON.parse(JSON.stringify(m)));
  const autos = saved.objects.filter(isAutomaticDetail);
  expect(autos.length).toBeGreaterThanOrEqual(4);
  autos[0].transform.position[2] += 0.05;
  autos[1].locked = true;
  const clone = structuredClone(autos[2]);
  clone.id = 'user-copy';
  clone.transform.position[2] = 0.55;
  saved.objects.push(clone);
  expect(isAutomaticDetail(clone)).toBe(false);
  expect(isAutomaticDetail(autos[0])).toBe(false);
  const after = shuffleDressing(saved, 73);
  const moved = after.filter((o) => o.dressing && o !== saved.objects.find((s) => s.id === o.id));
  expect(moved.length).toBeGreaterThan(0);
  expect(after).toHaveLength(saved.objects.length);
  const freeze = [...saved.objects.slice(0, 8), autos[0], autos[1], clone];
  for (const o of freeze) expect(after.find((a) => a.id === o.id)).toEqual(o);
  expect(autos.map((o) => o.id)).toEqual(after.filter((o) => o.parentId && o.id !== clone.id).map((o) => o.id));
  expect(pose(normalizeMap({ ...saved, objects: after }).objects)).toEqual(pose(after));
  const old = hall();
  expect(shuffleDressing(old, 2)).toEqual(old.objects);
});
it('binds requests after all stations even when written first, and never sends a missing prop to the floor', () => {
  const m = hall('work', 0);
  const levelDesign = JSON.stringify({
    idea: '会场',
    zones: [
      ['g', '展台', [1, 0, 34, 24], 0, [30, 12, 0], 22],
      ['t', '主舞台', [-22, 0, 10, 22], 0, [1, 1, 0], 12]
    ],
    watch: [20, 0, -7],
    routes: [
      ['front', 'fast', 'g', 't'],
      ['back', 'hide', 'g', 't']
    ]
  });
  const code = `function plan(api){
  api.nest([{host:['work','bench'],items:['a','a','a','a','a','a','a','a','missing','b']},{host:'bench',at:'seat',items:['b']}]);
  api.compose([{zone:'g',pattern:'aisle',series:true,signature:'work',items:['work'],count:10}]);
 }`;
  const result = executeMapCodePlan(code, m, assets, {
    levelDesign,
    manduckIntent: '展台',
    promptMode: 'main',
    scope: 'scene',
    requestMode: 'generate',
    spatialPolicy: 'diagnose',
    legacyApis: false
  });
  const placed = applyMapOperations(m, result.operations).objects;
  expect(placed.some((o) => o.assetId === 'missing')).toBe(false);
  const children = placed.filter((o) => ['a', 'b'].includes(o.assetId!));
  expect(children.length).toBeGreaterThanOrEqual(2);
  expect(new Set(children.map(t => t.assetId))).toEqual(new Set(['a','b']));
  for (const child of children) {
    expect(placed.find((o) => o.id === child.parentId)?.assetId).toBe('work');
    expect(isAutomaticDetail(child)).toBe(true);
  }
});

it('gives standing performers a little room to turn while real seats and untagged carriers keep their alignment', () => {
  const layout = hall('work', 0);
  const run = (tags: string[], seed: number) => {
    const row = asset('chorus', [[0, 0, 0, 3, 1.08, 1.38], [0, 1.08, 0, .82, .73, .76]], tags);
    (row.modelJson as { nodes: { id: string }[] }).nodes[1].id = 'head_1';
    const levelDesign = JSON.stringify({
      idea:'候场',
      zones:[['g','观演区',[1,0,34,24],0,[30,12,0],22],['t','主持台',[-22,0,10,22],0,[1,1,0],12]],
      watch:[20,0,-7],
      routes:[['front','fast','g','t'],['back','hide','g','t']]
    });
    const code = `function plan(api) {
      api.compose([{zone:"g",pattern:"aisle",series:true,signature:"chorus",items:["chorus"],face:"t",count:12}]);
      api.nest({host:"chorus",at:"head",items:["a","b"]});
    }`;
    const r = executeMapCodePlan(code, {...layout,seed}, [...assets,row], {
      levelDesign, manduckIntent:'候场',promptMode:'main',scope:'scene',requestMode:'generate',
      spatialPolicy:'diagnose',legacyApis:false
    });
    const out = applyMapOperations({...layout,assets:[...assets,row]},r.operations).objects;
    const actors = out.filter(a=>a.assetId==='chorus');
    const hats = out.filter(a=>a.dressing?.at==='head');
    expect(actors.length).toBeGreaterThanOrEqual(8);
    for (const a of actors) {
      const yaw = a.transform.rotation[1];
      expect(Math.abs(Math.abs(yaw)-Math.PI/2)).toBeLessThan(.16);
      for(const b of actors) if(b!==a){
        const [x,,z] = a.transform.position, [u,,v] = b.transform.position;
        expect(Math.abs(x-u)>1.77 || Math.abs(z-v)>3.17).toBe(true);
      }
    }
    return {hats, angles: actors.map(a=>a.transform.rotation[1])};
  };
  const performers=['role-screen','carry-head','repeatable'];
  const chorus=run(performers,42);
  expect(chorus.hats.length).toBeGreaterThan(1);
  expect(chorus.hats.length).toBeLessThan(chorus.angles.length);
  expect(new Set(chorus.angles.map(a=>Math.round(a*100))).size).toBeGreaterThan(3);
  expect(run(performers,42).angles).toEqual(chorus.angles);
  expect(run(performers,84).angles).not.toEqual(chorus.angles);
  const seats=run(['role-seat','carry-seat'],42);
  expect(new Set(seats.angles).size).toBe(1);
  expect(seats.hats).toHaveLength(0);
});

it('shares an activity pool only with unassigned seat series in that zone',()=>{
  const seat={name:'长凳',tags:['role-seat','carry-seat']};
  const models=(id:string)=>id==='a'||id==='b'?seat:{name:id};
  const hosts=['a','a','b','b','b','b'].map((assetId,i)=>({assetId,referenceId:'obj'+i,designGroupId:i===5?'side':'hall'}));
  const run=(host:string,zone?:string)=>bindDressing([{host,zone,at:'seat',items:['x','y']}],hosts,models,()=>{},true);
  expect(run('a','hall').map(p=>p.hosts)).toEqual([['obj0','obj1'],['obj2','obj3','obj4']]);
  expect(run('obj0','hall')).toHaveLength(1);
  expect(run('a')).toHaveLength(1);
  expect(bindDressing([{host:'a',zone:'hall',at:'seat',items:['x','y']},
    {host:'b',zone:'hall',at:'seat',items:['z']}],hosts,models,()=>{},true).map(p=>p.items)).toEqual([['x','y'],['z']]);
});

it('resolves a seat request on a real dual-surface seat but never on the adjacent cabinet', () => {
  const chair=asset('chair',[[0,0,0,1.5,.6,.9],[0,.6,-.4,1.5,1,.1]],['role-seat','carry-top','carry-inside']);
  const cabinet=asset('cabinet',[[0,0,0,1.5,.6,.9]],['role-host','carry-top','carry-inside']);
  const group = [chair,cabinet,assets.find(x=>x.id==='a')!];
  const hosts = group.slice(0,2).map(a=>({assetId:a.id,referenceId:'object-'+a.id,designGroupId:'hall'}));
  const run=(at:'seat'|'inside')=>bindDressing(hosts.map(p=>({host:p.assetId,at,items:['a']})),hosts,
    id=>group.find(a=>a.id===id),()=>{},true);
  expect(run('seat').map(p=>p.hosts)).toEqual([['object-chair']]);
  expect(run('inside')).toHaveLength(2);
  const room=hall('chair');
  room.objects[0].id='object-chair';
  room.assets=group;
  const [child]=fillSurfaces(room,run('seat'),1,6);
  expect(child.transform.position[1]).toBeCloseTo(.6);
});

it('completes requested counts in full-width halls with a shorter centred end row, preserving the main aisle', () => {
  const z = {id:'audience',name:'听众',x:0,z:0,y:0,width:16,depth:10.55,cover:.25,target:[24,14,0] as [number,number,number]};
  const run=()=>seatingBlock(z,[1.32,1.35,1.18],28,{rowX:true,sign:1,toward:-12},()=>true,()=>true)!;
  const group=run();
  expect(group.seats).toHaveLength(28);
  expect(group.work).toHaveLength(28);
  for (const b of group.seats) {
    expect(Math.abs(b.x) - b.dx).toBeGreaterThanOrEqual(.79);
    expect(group.seats.some(t=>t.x===-b.x&&t.z===b.z)).toBe(true);
    expect(Math.abs(b.z) + b.dz).toBeLessThan(z.depth/2);
  }
  expect(group).toEqual(run());
});

it('keeps automatic props movable after importing new asset ids, excluding manual edits', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'manduck-shuffle-'));
  try {
    const map = hall('work', 8);
    const filled = fillSurfaces(map, [plan(map)], 121, 12);
    expect(filled.length).toBeGreaterThan(1);
    filled[0].transform.position[0] += 0.01;
    map.objects.push(...filled);
    const result = await new MapStore({ rootDir }).importMap(map);
    const items = result.objects.filter(isAutomaticDetail);
    expect(items).toHaveLength(filled.length - 1);
    expect(items.some((i) => i.id === filled[0].id)).toBe(false);
    expect(items.every((i) => i.assetId !== 'a' && i.assetId !== 'b')).toBe(true);
    expect(shuffleDressing(result, 313).some((item, i) => item !== result.objects[i])).toBe(true);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

it('decorates a fixed outdoor work surface without unlocking or moving it', () => {
  const m = hall('work', 6);
  for (const o of m.objects) o.locked = true;
  const original = structuredClone(m.objects);
  const children = fillSurfaces(m, [plan(m)], 549, 12);
  expect(children.length).toBeGreaterThanOrEqual(3);
  children[0].locked = true;
  m.objects.push(...children);
  const next = shuffleDressing(m, 121);
  expect(next.slice(0, 6)).toEqual(original);
  expect(next[6]).toEqual(children[0]);
  expect(next.some((o, i) => o !== m.objects[i])).toBe(true);
});

it('gives an item offered at just one counter a fair slot before shared goods use the space', () => {
  const m=hall('nook',5);
  const narrow=asset('nook',[[0,0,0,.95,1,.85]],['carry-top']);
  const goods=[asset('kit',[[0,0,0,.68,.65,.55]]), asset('cup',[[0,0,0,.22,.32,.2]])];
  m.assets=[narrow,...goods];
  const only={...plan(m,'top',['cup','kit']),hosts:['station0']};
  const common={...plan(m,'top',['cup']),hosts:m.objects.slice(1).map(o=>o.id)};
  for(let i=0;i<12;i++){
    const picks=fillSurfaces(m,[only,common],i,5);
    expect(picks.filter(o=>o.assetId==='kit').map(o=>o.parentId)).toEqual(['station0']);
    expect(picks.some(o=>o.assetId==='cup' && o.parentId!=='station0')).toBe(true);
  }
});

it('keeps a small counter light with its device without cloning lamps across display surfaces', () => {
  const m=hall('slab',6);
  const source=asset('device',[[0,0,0,.83,1.12,.65]],['role-prop','place-surface']);
  source.light={kind:'point',color:'#ffd58a',intensity:1.9,range:3.5,offset:[0,.8,0]};
  m.assets=[asset('slab',[[0,0,0,2.8,1,1.7]],['carry-top']),source];
  const settings=JSON.stringify(m.lighting);
  const trial=()=>fillSurfaces(m,[plan(m,'top',['device'])],9,6);
  const kids=trial();
  expect(kids).toHaveLength(1);
  expect(kids[0].light).toBeUndefined();
  expect(kids[0].dressing?.at).toEqual('top');
  expect(JSON.stringify(m.lighting)).toEqual(settings);
  m.objects.push(kids[0]);
  expect(trial()).toEqual([]);
  m.objects.pop();
  source.light.kind='spot';
  expect(trial()).toEqual([]);
  source.light.kind='point';
  source.light.range=15;
  expect(trial()).toEqual([]);
  source.light.range=3.5;
  source.tags=['role-prop'];
  expect(trial()).toEqual([]);
});

it('admits long or thin tabletop goods at their true dimensions only on a real matching surface', () => {
  const m=hall('slab');
  const test=(w:number,h:number,d:number,top=3.6,tags=['role-prop','place-surface'])=>{
    m.assets=[asset('slab',[[0,0,0,top,1,1.7]],['carry-top']),asset('sample',[[0,0,0,w,h,d]],tags)];
    return fillSurfaces(m,[plan(m,'top',['sample'])],8,1);
  };
  expect(test(1.6,.4,.55)[0]?.transform.scale).toEqual([1,1,1]);
  expect(test(.44,.016,.48)[0]?.transform.position[1]).toBeCloseTo(1);
  expect(test(.44,.005,.48)).toEqual([]);
  expect(test(1.8,.4,.55,1.35)).toEqual([]);
  expect(test(1.6,.4,.55,3.6,[])).toEqual([]);
  expect(test(2.3,.4,.55)).toEqual([]);
  expect(test(1.65,.4,1.4)).toEqual([]);
});

it('uses only the shared level strip of unequal boards, never their bounding rectangle', () => {
  const m=hall('oval');
  const trial=(middle:number,gap=0,step=0)=>{
    m.assets=[asset('oval',[
      [-.26-gap,0,0,.25,.6,1.2],[0,0,.15,.25,.6+step,middle],[.26+gap,0,0,.25,.6,1.8]
    ],['carry-top']),asset('pot',[[0,0,0,.67,.71,.63]])];
    return fillSurfaces(m,[plan(m,'top',['pot'])],33,1);
  };
  const [child]=trial(1.45);
  expect(child?.transform.position[1]).toBeCloseTo(.6);
  expect(Math.abs(child.transform.position[2])+.315).toBeLessThan(.601);
  expect(trial(.51)).toEqual([]);
  expect(trial(1.45,.11)).toEqual([]);
  expect(trial(1.45,0,.07)).toEqual([]);
});

it('offers a real side gap next to built-in stock before abandoning an open display', () => {
  const m=hall('counter');
  const trial=(wide:number)=>{
    m.assets=[asset('counter',[[0,0,0,2.16,1,1.18],[0,1,0,wide,1.8,1.18]],['carry-top']),
      asset('jar',[[0,0,0,.66,.44,.56]])];
    return fillSurfaces(m,[plan(m,'top',['jar'])],5,1);
  };
  const [kid]=trial(.67);
  expect(kid?.transform.position[1]).toBeCloseTo(1);
  expect(Math.abs(kid.transform.position[0])).toBeGreaterThan(.61);
  expect(Math.abs(kid.transform.position[0])).toBeLessThan(.8);
  expect(trial(1.26).filter(o=>o.transform.position[1]<1.1)).toEqual([]);
});

it('fits a modestly oversized accessory to an actual bare crown, never resizes a huge prop as a hat', () => {
  const m=hall('actor',5);
  const actor=asset('actor',[[0,0,0,.43,1.3,.31],[0,1.3,0,.36,.43,.33]],['carry-head']);
  const trial=(w:number)=>{
    m.assets=[actor,asset('cap',[[0,0,0,w,.24,.58]])];
    return fillSurfaces(m,[plan(m,'head',['cap'])],27,5);
  };
  const hats=trial(.61);
  expect(hats.length).toBeGreaterThan(0);
  expect(hats.length).toBeLessThan(5);
  for(const child of hats){
    const scale=child.transform.scale[0];
    expect(scale).toBeGreaterThanOrEqual(.7);
    expect(scale*.58).toBeLessThanOrEqual(.33*1.48);
    expect(child.transform.scale).toEqual([scale,scale,scale]);
    expect(child.transform.position[1]).toBeCloseTo(1.73);
  }
  expect(trial(1.2)).toEqual([]);
});

it('uses adjacent load-bearing slats without bridging a deep gap or faking a seat back', () => {
  const trial = (gap: number) => {
    const m = hall('slats');
    const slat = asset(
      'slats',
      [[0, 0, 0, 0.2, 0.39, 0.18], ...[-1, 0, 1].map((k) => [0, 0.39, k * (0.14 + gap), 2.5, 0.09, 0.14])],
      ['role-seat']
    );
    m.assets = [...assets, slat];
    return fillSurfaces(m, [plan(m, 'seat', ['a'])], 21, 1);
  };
  expect(trial(0.023)).toHaveLength(1);
  expect(trial(0.17)).toHaveLength(0);
  const stool = hall('stool');
  stool.assets = [
    ...assets,
    asset(
      'stool',
      [
        [0, 0, 0, 0.16, 0.36, 0.16],
        [0, 0.36, 0, 1, 0.13, 1]
      ],
      ['role-seat']
    )
  ];
  expect(fillSurfaces(stool, [plan(stool, 'seat')], 44, 2).length).toBeGreaterThan(0);
});

it('keeps automatic goods off flooded ground inside an open shelter', () => {
  const m = hall('bay');
  m.room = null;
  m.sceneMode = 'outdoor';
  m.objects[0].transform.position = [0, 0, 0];
  m.waterBodies = [
    {
      id: 'basin',
      name: 'basin',
      type: 'lake',
      depth: 1,
      width: 10,
      level: 0.52,
      points: [
        [-8, -8],
        [8, -8],
        [8, 8],
        [-8, 8]
      ]
    }
  ];
  expect(fillSurfaces(m, [plan(m, 'under')], 5, 2)).toHaveLength(0);
});

it('builds only the chosen extras, preserving the intended seating axis when its landmark model is missing', async () => {
  const m = hall('work', 0);
  const levelDesign = JSON.stringify({
    idea: '播音室',
    zones: [
      ['v', '主持台', [-24, 0, 10, 24], 0, [5, 3, 1], 22],
      ['h', '观演区', [1, 0, 36, 22], 0, [32, 13, 0], 24]
    ],
    watch: [-27, 0, -4],
    routes: [
      ['in', 'fast', 'h', 'v'],
      ['side', 'hide', 'h', 'v']
    ]
  });
  const approvedCode = `function plan(api) {
    api.requireAsset({key:'show',name:'主持台',prompt:'a large open host desk',dimensions:[4,2,2],tags:['role-anchor','carry-top']});
    api.requireAsset({key:'extra',name:'插画卡',prompt:'a small illustrated card box',dimensions:[.24,.14,.27],tags:['role-prop']});
    api.requireAsset({key:'skip',name:'无关配件',prompt:'a small vase',dimensions:[.24,.2,.27],tags:['role-prop']});
    const feature=api.place({assetId:api.asset('show'),position:[-24,0,0]});
    api.place({assetId:'work',position:[2,0,10]});
    api.compose([{zone:'h',pattern:'aisle',series:true,signature:'bench',items:['bench'],face:feature,count:10}]);
    api.nest([{host:'bench',at:'seat',items:[api.asset('extra')]},{host:feature,at:'top',items:['a']},{host:'block',at:'top',items:[api.asset('skip')]}]);
  }`;
  const requested: string[] = [];
  const modes = new Map<string, string>();
  const prop = asset('card', [[0, 0, 0, 0.24, 0.14, 0.27]]);
  const result = await generateMapCodeSuggestion('播音室', m, assets, {
    levelDesign,
    approvedCode,
    reuseExistingAssets: true,
    gameplayProfile: 'manduck',
    mode: 'generate',
    promptMode: 'main',
    scope: 'scene',
    revisionMode: 'first-pass',
    legacyApis: false,
    spatialPolicy: 'diagnose',
    fetchImpl: async () => {
      throw Error('unexpected AI loop');
    },
    createAsset: async (req) => {
      requested.push(req.name);
      modes.set(req.name, req.mode);
      if (req.name === '主持台')
        throw new Error('map_asset_generation_failed:主持台:gpt: Code execution produced no model: Unexpected number');
      return prop;
    }
  });
  expect(requested.sort()).toEqual(['主持台', '插画卡'].sort());
  expect(modes.get('主持台')).toBe('voxel-pro');
  expect(modes.get('插画卡')).toBe('voxel');
  expect(result.draftFallback).toBeUndefined();
  const out = applyMapOperations({ ...m, assets: [...assets, prop] }, result.operations);
  const seats = out.objects.filter((o) => o.assetId === 'bench');
  expect(seats.length).toBeGreaterThanOrEqual(4);
  for (const o of seats) expect(Math.sin(o.transform.rotation[1])).toBeCloseTo(-1);
  expect(out.objects.some((o) => o.assetId === 'card' && isAutomaticDetail(o))).toBe(true);
  expect(out.objects.some((o) => o.assetId === 'a')).toBe(false);
  expect(result.diagnostics?.some((d) => d.code === 'asset.generation-degraded' && /语法|解析/.test(d.message))).toBe(
    true
  );
});

it('resolves a short library handle and preserves the cabinet and independent additions without any generation', async () => {
  const m=hall('work',0);
  const lib=manduckSceneLibrary();
  const cabinet=lib.find(a=>a.tags?.includes('stocked') && a.tags?.includes('use-wardrobe') && a.tags?.includes('carry-inside'));
  expect(cabinet).toBeDefined();
  const before=structuredClone(cabinet);
  const levelDesign=JSON.stringify({
    idea:'散场领物',stock:['wardrobe'],
    zones:[['q','领物',[-12,0,22,22],0,[4,3,0],22],['r','通廊',[12,0,22,22],0,[5,3,0],20]],
    watch:[-22,0,-4],routes:[['one','fast','q','r'],['two','hide','q','r']]
  });
  let calls=0;
  const all=[...assets,...lib];
  const result=await generateMapCodeSuggestion('寄帽架',m,all,{
    approvedCode:`function plan(api) {
      const c=api.place({assetId:'@${cabinet!.id.slice(6,14)}',position:[-12,0,0]});
      api.nest({host:c,at:'inside',items:['a','b']});
    }`, levelDesign,reuseExistingAssets:true,gameplayProfile:'manduck',mode:'generate',promptMode:'main',
    scope:'scene',revisionMode:'first-pass',legacyApis:false,spatialPolicy:'diagnose',
    fetchImpl:async()=>{calls++;throw Error('unexpected planning');},
    createAsset:async()=>{calls++;throw Error('unexpected generation');}
  });
  expect(calls).toBe(0);
  expect(result.draftFallback).toBeUndefined();
  const out=applyMapOperations({...m,assets:all},result.operations);
  const host=out.objects.find(o=>o.assetId===cabinet?.id);
  expect(host).toBeDefined();
  expect(out.objects.some(o=>o.parentId===host!.id&&isAutomaticDetail(o))).toBe(true);
  expect(cabinet).toEqual(before);
});

it('gives usable broad counters variety while preserving blank carriers on every reshuffle', () => {
  const m = hall('work', 8);
  m.assets = [...assets, asset('new', [[0, 0, 0, 0.31, 0.32, 0.31]])];
  const additions = fillSurfaces(m, [plan(m, 'top', ['a', 'b', 'new'])], 144, 40);
  const hosts = new Set(additions.map((o) => o.parentId));
  expect(additions.length).toBeGreaterThanOrEqual(10);
  expect(hosts.size).toBeLessThan(8);
  expect(new Set(additions.map((o) => [o.parentId, o.assetId].join())).size).toBe(additions.length);
  m.objects.push(...additions);
  for (const seed of [45, 246]) {
    m.objects = shuffleDressing(m, seed);
    expect(new Set(m.objects.filter(isAutomaticDetail).map((o) => o.parentId)).size).toBeLessThan(8);
  }
});

it('shares a small allowance between activities before adding depth and keeps new storage out of routes', () => {
  const m = hall('work', 2);
  const groups = m.objects.map((o) => ({ ...plan(m), hosts: [o.id] }));
  const first = fillSurfaces(m, groups, 3, 2);
  expect(new Set(first.map((o) => o.parentId)).size).toBe(2);
  const b = hall('bay');
  b.guides = [
    {
      id: 'path',
      name: 'passage',
      width: 1.6,
      points: [
        [-23, 2],
        [-23, 8]
      ],
      curve: 'polyline',
      closed: false,
      tags: ['route']
    }
  ];
  const boxes = fillSurfaces(b, [plan(b, 'under')], 13, 8);
  expect(boxes).toHaveLength(2);
  expect(boxes.every((o) => o.transform.position[0] > 0.65)).toBe(true);
});

it('keeps a requested countertop on the rim and reserves the lower bowl for explicit contents', () => {
  const basin = hall('bin');
  const top = fillSurfaces(basin, [plan(basin, 'top')], 10, 3);
  expect(top).toHaveLength(0);
  expect(fillSurfaces(basin, [plan(basin, 'inside')], 10, 3).length).toBeGreaterThan(0);
});

it('budgets details by the usable horizontal patch, not the feet or arms of a narrow top', () => {
  const m = hall('pedestal', 8);
  m.assets = [
    ...assets,
    asset('pedestal', [
      [0, 0, 0, 2.3, 0.14, 1.5],
      [0, 0.14, 0, 0.9, 0.9, 0.85]
    ])
  ];
  for (const seed of [10, 200, 399]) {
    const items = fillSurfaces(m, [plan(m, 'top')], seed, 20);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeLessThanOrEqual(5);
    expect(new Set(items.map((o) => o.parentId)).size).toBe(items.length);
  }
});

it('addresses matching tagged bays by activity without visiting adjacent zones or guessing on an unknown host', () => {
  const m = hall('work', 0);
  const levelDesign = JSON.stringify({
    idea: '修理棚',
    zones: [
      ['bay', '作业', [10, 0, 24, 24], 0, [10, 2, 1], 18],
      ['side', '等候', [-12, 0, 18, 24], 0, [10, 2, 1], 18]
    ],
    watch: [0, 0, -10],
    routes: [['p', 'fast', 'bay', 'side'],['q', 'hide', 'bay', 'side']]
  });
  const script = `function plan(api) {
    api.nest([{zone:'bay',at:'under',items:['a','b']},{zone:'side',host:'typo',at:'under',items:['a']}]);
    api.place({assetId:'bay',groupId:'side',position:[-14,0,8]});
    api.place({assetId:'bay',groupId:'bay',position:[12,0,8]});
    api.place({assetId:'work',groupId:'bay',position:[18,0,-6]});
  }`;
  const result = executeMapCodePlan(script,m,assets,{
    levelDesign,manduckIntent:'修理棚',promptMode:'main',scope:'scene',
    requestMode:'generate',spatialPolicy:'diagnose',legacyApis:false
  });
  const placed = applyMapOperations(m,result.operations).objects;
  const children = placed.filter(isAutomaticDetail);
  expect(children).toHaveLength(2);
  for (const child of children) {
    expect(placed.find(o=>o.id===child.parentId)).toMatchObject({assetId:'bay',designGroupId:'bay'});
  }
});

it('can furnish full size recessed carriers without interpreting ordinary walls as a container', () => {
  const m = hall('tray'),
    bottom = [0, 0, 0, 7, 0.65, 4],
    back = [0, 0.65, -1.9, 7, 0.7, 0.2];
  const tray = asset(
    'tray',
    [bottom, back, [-3.4, 0.65, 0, 0.2, 0.7, 4], [3.4, 0.65, 0, 0.2, 0.7, 4]],
    ['carry-inside']
  );
  m.assets = [...assets, tray];
  const contents = fillSurfaces(m, [plan(m, 'inside')], 28, 8);
  expect(contents.length).toBe(2);
  expect(contents.every((o) => Math.abs(o.transform.position[0]) > 0.85)).toBe(true);
  expect(contents.every((o) => o.transform.position[1] === 0.65)).toBe(true);
  m.assets = [
    ...assets,
    asset('tray', [bottom, back, [-5, 0.65, 0, 0.2, 0.7, 4], [5, 0.65, 0, 0.2, 0.7, 4]], ['carry-inside'])
  ];
  expect(fillSurfaces(m, [plan(m, 'inside')], 28, 8)).toHaveLength(0);
});

it('turns cargo only when needed for a marked low platform, protecting its size and fixed headings', () => {
  const m = hall('cart');
  const bag = asset('case', [[0, 0, 0, 0.95, 0.6, 0.44]]);
  const parts = [
    [0, 0, 0, 0.74, 0.26, 1.24],
    [0, 0.26, -0.6, 0.74, 0.6, 0.04]
  ];
  const cart = asset('cart', parts, ['carry-top']);
  m.assets = [...assets, bag, cart];
  const put = () => fillSurfaces(m, [plan(m, 'top', ['case'])], 23, 1);
  const [child] = put();
  expect(child?.transform.rotation[1]).toBeCloseTo(Math.PI / 2);
  expect(child.transform.position[1]).toBeCloseTo(0.26);
  expect(child.transform.scale).toEqual([1, 1, 1]);
  expect(isAutomaticDetail(child)).toBe(true);
  cart.tags = [];
  expect(put()).toHaveLength(0);
  cart.tags = ['carry-top'];
  bag.libraryMetadata = { ...assets[0].libraryMetadata, rotation: 'fixed' } as MapAsset['libraryMetadata'];
  expect(put()).toHaveLength(0);
});

it('distributes the offered set across long counters without filling the middle of an ordinary desk', () => {
  const m = hall('long');
  const goods = ['p', 'q', 'r', 's', 't', 'u'].map((id) => asset(id, [[0, 0, 0, 0.72, 0.52, 0.49]]));
  const ids = goods.map((a) => a.id);
  const test = (w: number) => {
    m.assets = [...assets, asset('long', [[0, 0, 0, w, 1, 1.4]], ['carry-top']), ...goods];
    return fillSurfaces(m, [plan(m, 'top', ids)], 31, 10);
  };
  expect(test(3).length).toBeLessThanOrEqual(3);
  const wide = test(16);
  expect(wide.length).toBeGreaterThanOrEqual(5);
  expect(new Set(wide.map((o) => o.assetId)).size).toEqual(wide.length);
  const x = wide.map((o) => o.transform.position[0]);
  expect(Math.min(...x)).toBeLessThan(-4);
  expect(Math.max(...x)).toBeGreaterThan(4);
});

it('protects a reachable full-sized opening through additions, scaling and redraws',()=>{
  const m=hall('cab');
  const base=[[0,.45,0,4.4,.14,1.3],[0,1.95,0,4.4,.14,1.3],
    [-2.16,0,0,.08,2,1.3],[2.16,0,0,.08,2,1.3],[0,.5,-.61,4.4,1.5,.08],
    [-1.57,.59,-.02,1.1,.98,1.08],[.67,.59,-.01,1.3,.96,1.13]];
  const cab=asset('cab',base,['role-screen','carry-inside','stocked']);
  const body=inspectModelSpace(cab.modelJson);
  const room=displayReserve(body,[1,1,1],'inside')!;
  expect(room.min[1]).toBeCloseTo(.59);
  expect(room.max[0]-room.min[0]).toBeGreaterThanOrEqual(1);
  expect(room.max[0]).toBeLessThanOrEqual(.02);
  expect(displayReserve(body,[.65,1,1],'inside')).toBeUndefined();
  const sealed=asset('sealed',[...base,[0,0,.64,4.4,1.91,.04]]);
  expect(displayReserve(inspectModelSpace(sealed.modelJson),[1,1,1],'inside')).toBeUndefined();
  m.assets=[...assets,cab];
  for(const seed of [31,76,1047]){
    const placed=fillSurfaces(m,[plan(m,'inside',['a','b'])],seed,20);
    const after=shuffleDressing({...m,objects:[...m.objects,...placed]},seed+7);
    expect(placed.length).toBeGreaterThan(0);
    for(const p of [...placed,...after.filter(isAutomaticDetail)]) {
      expect(p.transform.position[0]).toBeGreaterThan(1.32);
    }
  }
});

it('shares an approved assortment between real shelf tiers without stocking the cap or every bay', () => {
  const m = hall('shelves', 4);
  const shelving = (id: string, shelves: number[]) =>
    asset(id, [
      ...shelves.map(y => [0, y, 0, 3, 0.1, 1.15]),
      [-1.55, 0, 0, 0.1, 2.6, 1.15],
      [1.55, 0, 0, 0.1, 2.6, 1.15],
      [0, 0, -0.63, 3, 2.6, 0.12],
    ], ['role-screen', 'carry-inside']);
  const extra = asset('c', [[0,0,0,.28,.18,.31],[.05,.18,0,.13,.22,.2]]);
  m.assets = [...assets, extra, shelving('shelves', [0.1, 1.3, 2.5])];
  const stock = (limit: number) => fillSurfaces(m, [plan(m, 'inside', ['a', 'b', 'c'])], 483, limit);
  const drawn = stock(30);
  const filled = new Set(drawn.map(o => o.parentId));
  expect(filled.size).toBeGreaterThanOrEqual(2);
  expect(filled.size).toBeLessThan(4);
  for (const key of filled) {
    const goods = drawn.filter(o => o.parentId === key);
    expect(goods).toHaveLength(3);
    expect(new Set(goods.map(o => o.assetId))).toEqual(new Set(['a', 'b', 'c']));
    expect(new Set(goods.map(o => o.transform.position[1].toFixed(1)))).toEqual(new Set(['0.2', '1.4']));
  }
  expect(pose(stock(30))).toEqual(pose(drawn));
  expect(stock(1)).toHaveLength(1);
  m.assets = [...assets, extra, shelving('shelves', [0.1, 0.19, 2.5])];
  expect(stock(30).length).toBeLessThanOrEqual(3);
});

it('lets an automatic dual-surface display use its true recess only when no item fits the rim', () => {
  const make = (request: string, intent = '展示食品', dual = true) => {
    const m = hall('work', 0);
    m.assets = assets.map(a => a.id === 'bin' ? { ...a, tags: dual ? ['carry-top','carry-inside'] : ['carry-top'] } : a);
    const out = executeMapCodePlan(`function plan(api) {
      api.place({assetId:'bin',groupId:'g',position:[1,0,5]});
      api.nest([${request}]);
    }`, m, m.assets, { promptMode:'main', scope:'scene', requestMode:'generate', spatialPolicy:'diagnose',
      manduckIntent:intent, legacyApis:false, dressingSeed:13 });
    return applyMapOperations(m, out.operations).objects.filter(o => o.dressing);
  };
  const choose = "{host:'bin',zone:'g',at:'top',items:['a']}";
  const contents = make(choose);
  expect(contents.map(o => o.dressing?.at)).toEqual(['inside']);
  expect(isAutomaticDetail(contents[0])).toBe(true);
  expect(make(choose, '只放在顶面')).toHaveLength(0);
  expect(make(choose, '凹槽里不要放任何东西')).toHaveLength(0);
  expect(make(choose.replace("'a'", "'large'"))).toHaveLength(0);
  expect(make(choose, '陈列食品', false)).toHaveLength(0);
  expect(make("{zone:'g',at:'top',items:['a']}")).toHaveLength(0);
  expect(make(choose + ",{host:'bin',at:'inside',items:['b']}").map(o => o.assetId)).toEqual(['b']);
});
