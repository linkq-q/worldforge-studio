import { expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { parseManduckPlan, measureManduckPlan } from '../src/shared/manduckPlan';
import { renderMapCodePlanSummary } from '../src/client/mapCompositionPanel';

import { furnishZone } from '../src/server/manduckFurnish';

const raw = {
  idea: '过街快，书柜后安全，猎人从塔上拦截。',
  zones: [
    ['a', '书市', -8, 0, 14, 24, 0, 3, 5, 0, 18],
    ['b', '塔楼', 8, 0, 14, 24, 0, 1, 0, 1, 22]
  ],
  routes: [
    ['f', 'fast', 'a', 'b'],
    ['h', 'hide', 'a', 'b'],
    ['c', 'cut', 'b', 'a']
  ],
  watch: [8, 0, 4]
};
const levelDesign = JSON.stringify(raw);
const options = { promptMode: 'main' as const, scope: 'scene' as const, legacyApis: false, levelDesign };
const asset = (id: string, w: number, h: number, d: number, scale = 1): MapAsset => ({
  id,
  name: id,
  prompt: id,
  mode: 'voxel',
  createdAt: 1,
  updatedAt: 1,
  sizeClass: 'medium',
  libraryMetadata: { recommendedScale: scale } as MapAsset['libraryMetadata'],
  modelJson: { nodes: [{ id: 'node', mesh: { type: 'box', params: { width: w, height: h, depth: d } } }] },
  colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
});
const models = [asset('case', 1, 1, 1, 2), asset('book', 0.3, 0.1, 0.4), asset('house', 7, 4, 5)];
const routes = `
 api.terrain('plain');
 api.route({id:'f',points:[[-9,0],[9,0]],width:2,surface:'none'});
 api.route({id:'h',points:[[-9,0],[-9,5],[9,5],[9,0]],width:2,surface:'none'});
 api.route({id:'c',points:[[9,1],[-9,1]],width:2,surface:'none'});
`;


it('counts furnishings and retrieved choices separately while kit partitions still block sight and movement',()=>{
  const map=createEmptyMap('书市','test',[60,16,60]);
  const kit=[
    {...asset('post',2,3,2), tags:['kit-market','slot:post']},
    {...asset('screen',4,3,1), name:'谷仓隔断', libraryId:'hall', tags:['kit-loft','role-screen']}
  ];
  const cases=['a','b','c'].map(k=>({...asset('case-'+k,3,2,2),tags:['role-host','use-store']}));
  const extra={...asset('asset-abcdef12-a',2,2,2),name:'彩绘屏风',tags:['role-screen']};
  const result=executeMapCodePlan(`function plan(api){
    ${routes}
    api.place({assetId:'post',position:[-6,0]});
    api.place({assetId:'screen',position:[-11,5]});
    const furniture=api.stock('store.Mhost');
    api.place({assetId:furniture[0],position:[-7,-6]});
    api.place({assetId:'@abcdef12',position:[9,8]});
  }`,map,[...kit,...cases,extra,asset('not-requested',4,3,1)],{...options,manduckIntent:'书市'});
  const r=result.codePlan!.manduckReport!;
  expect(r.variety).toMatchObject({instances:2,kinds:2,candidateKinds:4,excludedModules:2});
  expect(r.zones[0].actual).toEqual([0,1,0]);
  expect(r.routes[0].blocked).toBeGreaterThan(0);
  expect(r.zones[0].eyeCoverage).toBeGreaterThan(0);
  const summary=renderMapCodePlanSummary(result);
  expect(summary).toContain('陈设 2 件 · 2 种');
  expect(summary).toContain('候选 4 种');
  expect(summary).toContain('建筑组件 2 件');
  expect(summary).toContain('候选还少 76 种');
});

it('reports the candidate pool when an all-library draft ends at discovery, without counting placeholders as finished models',()=>{
  const map=createEmptyMap('书市','test',[60,16,60]);
  const count=(extra:string)=>{
    const r=executeMapCodePlan(`function plan(api){
      ${routes}
      api.place({assetId:'case',position:[-6,0]});
      api.place({assetId:'case',position:[-6,7]});
      ${extra}
    }`,map,models,{...options,mode:'discovery',manduckIntent:'书市'});
    return r.codePlan!.manduckReport!.variety;
  };
  expect(count('')).toMatchObject({kinds:1,candidateKinds:1});
  expect(count(`
    api.requireAsset({key:'newdesk',name:'新桌',prompt:'红木书桌',role:'functional',dimensions:[2,1,2]});
    api.place({assetId:api.asset('newdesk'),position:[8,4]});
  `).candidateKinds).toBeUndefined();
});

it('retains the layout when a pursuit starts at the named observation point',()=>{
  const read=(watch:number[],from:string)=>parseManduckPlan(JSON.stringify({...raw,watch,
    routes:[['rush','fast','a','b',['b']],raw.routes[1],['cut','cut',from,'a',[]]]}));
  expect(read(raw.watch,'watch')?.routes).toMatchObject([{via:[]},{id:'h'},{from:'b',to:'a'}]);
  expect(read([30,0,30],'watch')?.ignoredRoutes).toEqual(['cut']);
  expect(read(raw.watch,'unknown')).toBeUndefined();
});

it('keeps old prose readable and rejects malformed, duplicated or dangling design IDs', () => {
  expect(parseManduckPlan('旧策划')).toBeUndefined();
  expect(parseManduckPlan(' 故事\n```json\n' + levelDesign + '\n```')).toBeDefined();
  for (const changes of [
    { zones: [raw.zones[0], raw.zones[0]] },
    { routes: [['x', 'fast', 'a', 'typo']] },
    { watch: [0, NaN, 4] },
    { zones: [['a', 'x', 1, 2, 3, 4, 5, -1, 0, 0, 0]] },
    { routes: [raw.routes[0], raw.routes[0]] }
  ]) {
    expect(parseManduckPlan(JSON.stringify({ ...raw, ...changes }))).toBeUndefined();
  }
});
it('keeps an ordered visit upstairs and back without allowing duplicate zone definitions or unexplained stops', () => {
  const zones = [...raw.zones, ['lo', '西翼', 0, 0, 10, 10, 0, 3, 4, 0, 20], ['hi', '阁楼', 0, 0, 10, 10, 4, 2, 4, 0, 23]];
  const parse = (via:string[])=>parseManduckPlan(JSON.stringify({...raw,zones,routes:[raw.routes[0],['h','hide','a','b',via]]}));
  const stops=['lo','hi','lo'];
  expect(parse(stops)?.routes[1].via).toEqual(stops);
  for (const invalid of [['lo','lo'],['lo','missing'],['lo','b'],['a','hi']]) expect(parse(invalid)).toBeUndefined();
  expect(parseManduckPlan(JSON.stringify({...raw,zones,clear:stops}))).toBeUndefined();
});

it('reads simple signed offsets in zone coordinates as data and keeps titles and invalid references intact', () => {
  const base=JSON.stringify({...raw,idea:'保留 [1+2,3] 原文'});
  expect(parseManduckPlan(base.replace(',-8,0,',',-2-6,0+7.25,'))?.zones[0]).toMatchObject({x:-8,z:7.25});
  expect(parseManduckPlan(base.replace(',-8,0,',',-2-6,0+7.25,'))?.idea).toBe('保留 [1+2,3] 原文');
  for (const bad of ['eval(8)','a+1','1+1+1','0/0','0+-1','12 * 4']) {
    expect(parseManduckPlan(base.replace(',-8,0,',','+bad+',0,'))).toBeUndefined();
  }
});

it('accepts one repeated floor coordinate in a compact rectangle only when both elevations agree', () => {
  const parse = (rect: number[], y = 0) => parseManduckPlan(JSON.stringify({
    ...raw, zones: [['a', '收件区', rect, y, [17, 5, 0], 17], raw.zones[1]]
  }));
  const canonical = [-22, -7.08, 16, 14.16];
  expect(parse([-22, 0, -7.08, 16, 14.16])).toEqual(parse(canonical));
  expect(parse([-22, 4, -7.08, 16, 14.16], 4)?.zones[0]).toMatchObject({x:-22, y:4, z:-7.08, width:16, depth:14.16});
  for (const rect of [[-22, 4, -7, 16, 14], [-22, 0, -7, 0, 14], [-22, 0, -7, 16, 14, 1]]) {
    expect(parse(rect)).toBeUndefined();
  }
});

it('ignores blank zone rows without weakening validation of the real plan', () => {
  const parse = (zones: unknown[]) => parseManduckPlan(JSON.stringify({ ...raw, zones }));
  expect(parse([...raw.zones, ['']])).toEqual(parse(raw.zones));
  expect(parse([[], ...raw.zones])).toEqual(parse(raw.zones));
  expect(parse([raw.zones[0], [' ']])).toBeUndefined();
  expect(parse([...raw.zones, ['east']])).toBeUndefined();
  expect(parse([...raw.zones, ['', 'missing key']])).toBeUndefined();
  expect(parse([...raw.zones, [null]])).toBeUndefined();
});

it('tracks real footprint after recommended sizing, route center obstructions and spatially assigned objects', () => {
  const map = createEmptyMap('书市', 'test', [36, 16, 36]);
  const result = executeMapCodePlan(
    'function plan(api){' +
      routes +
      `
    api.place({assetId:'case',position:[-6,0]});
    api.place({assetId:'case',position:[-6,8],dimensions:[1,1,1]});
    api.place({assetId:'book',position:[-5,9]});
  }`,
    map,
    models,
    options
  );
  const report = result.codePlan?.manduckReport!;
  expect(report.zones[0]).toMatchObject({ id: 'a', actual: [2, 1, 0], mediumMin: 4, mediumMax: 6 });
  expect(report.zones[0].coverage).toBeGreaterThan(0);
  expect(report.zones[0].eyeCoverage).toBeGreaterThan(0);
  expect(report.routes[0].linked).toBe(true);
  expect(report.routes[0].blocked).toBeGreaterThan(0);
  expect(report.routes[1].length).toBeGreaterThan(report.routes[0].length);
  expect(applyMapOperations(map, result.operations).designSemantics.groups[0].guideIds).toContain('f');
  expect(renderMapCodePlanSummary(result)).toContain('书市');
  expect(renderMapCodePlanSummary(result)).toContain('4–6');
  expect(renderMapCodePlanSummary(result)).not.toContain('&quot;zones&quot;');
});
it('selects only real medium candidates at natural scale, reserves routes and does not fill a shortfall with small props', () => {
  const map = createEmptyMap('书市', 'test', [36, 16, 36]);
  for (const pattern of ['stall', 'yard', 'aisle']) {
    const code =
      'function plan(api){' +
      routes +
      `
      api.furnish({zone:'a',pattern:'${pattern}',items:['book','case','house'],count:50});
      api.furnish({zone:'a',pattern:'${pattern}',items:['case'],count:50});
    }`;
    const run = () => executeMapCodePlan(code, map, models, options);
    const result = run();
    const report = result.codePlan!.manduckReport!;
    expect(
      applyMapOperations(map, result.operations).objects.every((o) => Math.abs(o.transform.rotation[1]) <= Math.PI)
    ).toBe(true);
    expect(report.zones[0].actual[1]).toBeGreaterThanOrEqual(4);
    expect(report.zones[0].actual[1]).toBeLessThanOrEqual(6);
    expect(report.zones[0].actual[0] + report.zones[0].actual[2]).toBe(0);
    expect(report.routes.every((r) => !r.blocked)).toBe(true);
    expect(run().codePlan?.manduckReport).toEqual(report);
  }
});
it('reports missing routes and no-capacity without moving or stretching a model', () => {
  const map = createEmptyMap('书市', 'test', [36, 16, 36]);
  const code =
    "function plan(api){api.terrain('plain');api.place({assetId:'book',position:[-5,5]});api.furnish({zone:'a',items:['book']});}";
  const r = executeMapCodePlan(code, map, models, options);
  const report = r.codePlan!.manduckReport!;
  expect(report.routes.every((x) => !x.linked)).toBe(true);
  expect(report.zones[0].actual).toEqual([1, 0, 0]);
  expect(report.findings.join('')).toContain('书市');
  expect(measureManduckPlan(map, parseManduckPlan(levelDesign)!).zones[0].coverage).toBe(0);
});

it('accepts all nine planned links from a five district layout, including the local connectors', () => {
  const routes = Array.from({ length: 9 }, (_, i) => [
    'walk' + i,
    i === 0 ? 'fast' : i === 1 ? 'hide' : 'cut',
    'a',
    'b'
  ]);
  expect(parseManduckPlan(JSON.stringify({ ...raw, routes }))?.routes).toHaveLength(9);
});

it('does not reserve a 12m placeholder twice when the author specified a 12m footprint', () => {
  const map = createEmptyMap('雪站', 'test', [36, 16, 36]);
  const code = `function plan(api){
    api.terrain('plain');
    api.requireAsset({key:'hall',name:'站房',dimensions:[12,5,9],prompt:'hall',role:'structure'});
    api.requireAsset({key:'booth',name:'售票亭',dimensions:[3,2,2],prompt:'ticket hut',role:'environment'});
    api.place({assetId:api.asset('hall'),position:[8,0],dimensions:[12,5,9]});
    api.furnish({zone:'a',pattern:'yard',items:[api.asset('booth')]});
  }`;
  const result = executeMapCodePlan(code, map, [], { ...options, mode: 'discovery', maxNewAssets: 2 });
  expect(result.codePlan?.manduckReport?.zones[0].actual[1]).toBeGreaterThanOrEqual(4);
});

it('accepts a compact grouped brief and keeps the core pair when there is an extra deck guide', () => {
  const zones = raw.zones.map(([key, name, x, z, w, d, y, s, m, l, c]) => [key, name, [x, z, w, d], y, [s, m, l], c]);
  const parsed = parseManduckPlan(
    JSON.stringify({ ...raw, zones, routes: [...raw.routes, ['balcony', 'deck', 'b', 'a']] })
  );
  expect(parsed?.zones[0].target).toEqual([3, 5, 0]);
  expect(parsed?.routes).toHaveLength(3);
  expect(parsed?.ignoredRoutes).toEqual(['balcony']);
});

it('uses usable space under an open high deck, with headroom, but leaves the declared spawn and low ceilings free', () => {
  const map = createEmptyMap('平台', 'test', [36, 16, 36]);
  const run = (y: number) =>
    executeMapCodePlan(
      `function plan(api){
    api.terrain('plain');api.spawn([-8,-10],0);
    api.foundation({position:[-8,${y},0],width:14,depth:24,support:'deck',posts:'none'});
    api.furnish({zone:'a',pattern:'yard',items:['case']});
  }`,
      map,
      models,
      options
    );
  expect(run(2).codePlan?.manduckReport?.zones[0].actual[1]).toBe(0);
  expect(run(6).codePlan?.manduckReport?.zones[0].actual[1]).toBeGreaterThanOrEqual(4);
  for (const o of applyMapOperations(map, run(6).operations).objects.filter((o) => !o.foundation)) {
    const [x, , z] = o.transform.position;
    expect(Math.max(Math.abs(x + 8), Math.abs(z + 10))).toBeGreaterThanOrEqual(2);
  }
});
it('keeps the same 2m aisle when a later trial rotates a shelf', () => {
  const map = createEmptyMap('书市', 'test', [64, 16, 64]);
  map.seed = 1;
  const zone = {
    ...parseManduckPlan(levelDesign)!.zones[0],
    x: 0,
    depth: 14,
    target: [0, 25, 0] as [number, number, number]
  };
  const shelves = furnishZone(map, zone, [{ assetId: 'case', dimensions: [2, 2, 2] }], [], 'aisle', 25, 0, [22, 22]);
  expect(shelves.length).toBeGreaterThan(0);
  for (const shelf of shelves) expect(Math.abs(shelf.position[0])).toBeGreaterThanOrEqual(2);
});

it('allows a market under a high deck with corner posts without placing inside posts', () => {
  const map = createEmptyMap('平台', 'test', [36, 16, 36]);
  const run = (y:number) => executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.foundation({position:[-8,${y},0],width:14,depth:24,cornerRadius:0,support:'deck',posts:'corners'});
    api.furnish({zone:'a',pattern:'yard',items:['case']});
  }`,map,models,options);
  const result = run(6);
  expect(result.codePlan?.manduckReport?.zones[0].actual[1]).toBeGreaterThanOrEqual(4);
  expect(run(2).codePlan?.manduckReport?.zones[0].actual[1]).toBe(0);
  for (const obj of applyMapOperations(map,result.operations).objects.filter(o=>!o.foundation)) {
    const [x,,z] = obj.transform.position;
    expect(Math.abs(x+8) < 5.7 || Math.abs(z) < 10.7).toBe(true);
  }
});

it('keeps the ground usable under furniture placed on an upper floor with enough clearance', () => {
  const map = createEmptyMap('双层', 'test', [36, 16, 36]);
  const run = (y:number) => executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.place({assetId:'house',position:[-8,${y},0],dimensions:[14,3,24],terrain:false});
    api.furnish({zone:'a',pattern:'yard',items:['case']});
  }`,map,models,options);
  expect(run(5).codePlan?.manduckReport?.zones[0].actual[1]).toBeGreaterThanOrEqual(4);
  expect(run(1).codePlan?.manduckReport?.zones[0].actual[1]).toBe(0);
});

it('adds explicitly requested back rows without counting narrow upright pieces as medium or replacing the front row',()=>{
  const map=createEmptyMap('组合','test',[36,16,36]);
  const shelf=asset('shelf',2.5,3,.75);
  const code=`function plan(api){
    api.terrain('plain');
    api.furnish({zone:'a',items:['case'],backs:['shelf'],count:4,maxBackings:2,pattern:'stall'});
  }`;
  const r=executeMapCodePlan(code,map,[...models,shelf],options);
  const placed=applyMapOperations(map,r.operations).objects;
  const fronts=placed.filter(o=>o.assetId==='case'), backs=placed.filter(o=>o.assetId==='shelf');
  expect(fronts.length).toBe(4);
  expect(backs.length).toBeGreaterThan(0);
  expect(backs.length).toBeLessThanOrEqual(2);
  expect(fronts.every(o=>o.transform.scale[0]*o.transform.size[0]===2)).toBe(true);
  expect(r.codePlan?.manduckReport?.zones[0].actual).toEqual([backs.length,4,0]);
});

it('protects a furnished footprint from later loose ground props but preserves upper level placements', () => {
  const map=createEmptyMap('层次','test',[36,16,36]);
  const run = (extra:string) => executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.furnish({zone:'a',items:['case'],count:1,pattern:'yard'});
    ${extra}
  }`,map,models,options);
  const [x,,z] = applyMapOperations(map,run('').operations).objects[0].transform.position;
  const r = run(`
    api.place({assetId:'book', position:[${x},${z}]});
    api.place({assetId:'book', position:[${x},5,${z}],terrain:false});
    api.place({assetId:'book', position:[10,8]});
    api.place({assetId:'book', position:[${x},${z}],dimensions:[2.8,3.4,.71]});
  `);
  const [table,loose,upper,free,upright] = applyMapOperations(map,r.operations).objects;
  expect(table.transform.position[0]).toBe(x);
  const [nx,,nz]=loose.transform.position;
  expect(Math.hypot(nx-x,nz-z)).toBeGreaterThan(1.1);
  expect(Math.hypot(nx-x,nz-z)).toBeLessThanOrEqual(3.01);
  expect(upper.transform.position).toEqual([x,5,z]);
  expect(free.transform.position[0]).toBe(10);
  expect(free.transform.position[2]).toBe(8);
  expect(Math.hypot(upright.transform.position[0]-x,upright.transform.position[2]-z)).toBeGreaterThan(1.3);
});

it('omits a blocked loose item and its dependents without aliasing the next reference', () => {
  const map=createEmptyMap('狭窄','test',[36,16,36]);
  const run = (extra:string) => executeMapCodePlan(`function plan(api){
    api.terrain('plain');
    api.furnish({zone:'a',items:['case'],count:1,pattern:'yard'});
    ${extra}
  }`,map,models,options);
  const [x,,z]=applyMapOperations(map,run('').operations).objects[0].transform.position;
  const r=run(`
    api.place({assetId:'house',position:[${x},${z}],dimensions:[9,5,9]});
    const skipped=api.place({assetId:'book',position:[${x},${z}]});
    api.place({assetId:'case',position:[10,8]});
    api.dress({hostId:skipped,items:[{assetId:'book'}],count:1});
  `);
  expect(applyMapOperations(map,r.operations).objects.map(o=>o.assetId)).toEqual(['case','house','case']);
});
