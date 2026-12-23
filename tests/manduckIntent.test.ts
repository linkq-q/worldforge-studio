import { expect, it } from 'vitest';
import { buildModelColliderPlan } from '../src/shared/modelBounds';
import { createEmptyMap } from '../src/shared/map';
import { discoverMapCodeAssets, executeMapCodePlan } from '../src/server/mapCodePlanner';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { assetSpatialRole, withAssetSlots } from '../src/shared/mapAssetMetadata';
import { briefForLayout, designCards } from '../src/server/manduckBrief';

const design = {
  idea: '入口至吧台，走中庭或绕侧廊',
  zones: [
    ['start','入口',[0,8,16,4],0,[1,2,0],18],
    ['wing','侧廊',[7,0,6,8],0,[4,2,0],25],
    ['end','吧台',[0,-8,20,4],0,[2,3,0],25],
    ['void','中庭',[0,0,6,5],0,[0,0,0],0]
  ],
  routes: [['fast','fast','start','end',['void']],['side','hide','start','end',['wing']]],
  clear:['void'],watch:[-6,0,1]
};
const levelDesign = JSON.stringify(design);

it('runs named indoor routes on the room floor, without terrain painting',()=>{
  const map=createEmptyMap('室内','test',[26,9,22],'voxel','indoor',[26,9,22]);
  const result=executeMapCodePlan(`function plan(api){
    api.connect({id:'fast'});api.connect({id:'side'});
    api.foundation({position:[-9,0],width:2,depth:3,height:1});
  }`,map,[],{promptMode:'main',scope:'scene',levelDesign});
  expect(result.operations).toContainEqual({type:'reference.set',point:[0,0,8],yaw:0});
  expect(result.operations.map(o=>o.type)).not.toContain('terrain.surface');
  const lines=result.operations.flatMap(o=>o.type==='guide.upsert'?[o.guide.points]:[]);
  expect(lines).toEqual([[[0,8],[0,0],[0,-8]],[[0,8],[7,0],[0,-8]]]);
  expect(result.codePlan?.manduckReport?.routes.every(r=>r.linked)).toBe(true);
});
it('keeps hard references, warns about missing partners, and selects compact task knowledge',()=>{
  const plan=parseManduckPlan(levelDesign)!;
  const layout=briefForLayout(plan,[26,9,22]);
  expect(layout).toContain('分区俯视');
  expect(layout).toContain('A=start');
  expect(layout).toContain('D=void(留白)');
  expect(plan.clear).toEqual(['void']);
  expect(plan.routes[1].via).toEqual(['wing']);
  expect(parseManduckPlan(levelDesign.replace('["wing"]','["bad"]'))).toBeUndefined();
  expect(briefForLayout({...plan,routes:plan.routes.slice(0,1)},[26,9,22])).toContain('缺少');
  expect(designCards('indoor','plan',true)).toContain('I05');
  expect(designCards('indoor','plan',true)).not.toContain('不必配楼梯');
  expect(designCards('indoor','plan',true)).toContain('楼梯接到上层');
  expect(designCards('outdoor','layout',false)).not.toContain('I05');
});
it('respects authored spatial roles and preserves them during library analysis',()=>{
  const asset={name:'工作台',libraryMetadata:{tags:['role-screen','slot:deck']}};
  expect(withAssetSlots(asset,['new'])).toContain('role-screen');
  expect(assetSpatialRole(asset)).toBe('structure');
  expect(assetSpatialRole({name:'围桌连凳'})).toBe('host');
  expect(assetSpatialRole({name:'木凳'})).toBe('seat');
  expect(assetSpatialRole({name:'工作台',tags:['role-screen']})).toBe('screen');
});

it('keeps explicit negative furnishing lists in indoor prompts without excusing positive requests', () => {
  const map = createEmptyMap('室内','test',[26,9,22],'voxel','indoor',[26,9,22]);
  const negative = '独立可进入的隔音舱。不生成门槛、地毯、家具、障碍物或封闭玻璃门。';
  const run = (prompt: string, name = '隔音舱', tags: string[] = []) => discoverMapCodeAssets(
    'function plan(api){ const a = api.requireAsset(' + JSON.stringify({key:'booth',name,prompt,tags}) +
    '); api.place({assetId:api.asset(a),position:[0,0,0]}); }', map, [], 2);
  for(const exclusion of ['No additional floor slab or separate carpet.','柜台。不附加独立地毯和墙纸。','独立书桌，不含地毯、墙纸以及房间外壳。']) {
    expect(()=>run(exclusion)).not.toThrow();
  }
  for(const add of ['No furniture. Add wallpaper.', '柜台。不附加地毯，改用墙纸。']) expect(()=>run(add)).toThrow();
  const rack = '叠桶架。整套无底板无地毯，桶架与桶连成完整设施。';
  expect(run(rack,'叠桶架')[0].prompt).toContain(rack);
  for(const text of ['整套无底板，铺上地毯','整套无底板无地毯，但生成地毯','无底座无地毯并添加墙纸']) {
    expect(()=>run(text)).toThrow(/indoor_map_code_forbidden_content/);
  }
  const cabin='双层船铺，能并排拼接，不含房间外壳。';
  const quartet='两席室内乐演奏组合，家具同向朝局部正Z，地面不铺地毯。';
  expect(()=>run(quartet)).not.toThrow();
  for (const request of ['地面不铺地毯，但墙边加地毯','地面不铺地毯而铺上墙纸','地面铺地毯']) {
    expect(()=>run(request)).toThrow(/indoor_map_code_forbidden_content/);
  }
  for (const exclusion of ['独立隔断，非地毯。','窄展架。并非墙纸。','独立陈列板，不是房间外壳。']) {
    expect(run(exclusion)[0].prompt).toContain(exclusion);
  }
  for (const positive of ['非地毯，但另加墙纸。','不是墙纸而是地毯。','非地毯材质的地毯']) {
    expect(()=>run(positive)).toThrow(/indoor_map_code_forbidden_content/);
  }
  for (const exclusion of ['柜台本体不带人物、不带背景墙、不带地毯。','立柜，无附件、不含墙纸。','四联绒椅，无地台、地毯和人。','魔术师，脚下没有底板、地毯、台座或其他场景。','展架。无底座、墙纸或地毯。',
    '示范桌，中央和前侧保持开阔，不造背景墙、顶棚、文字或独立地毯。','茶台。不做配套墙纸及独立地毯。']) {
    expect(run(exclusion)[0].prompt).toContain(exclusion);
  }
  for (const positive of ['柜台，不带背景墙、地毯加厚。','柜台不带人物、不带背景墙、另配地毯。','无边框的地毯','无底板、添加墙纸。','无地毯但有墙纸。','无底板、地毯和人，另加一块地毯。','无靠背座椅配地毯','不造背景墙，但另配独立地毯。','不做顶棚、改铺地毯。','不造人物或独立地毯，仍需要墙纸。']) {
    expect(()=>run(positive)).toThrow(/indoor_map_code_forbidden_content/);
  }
  const kit='鼓组，底部不带地毯，鼓皮无品牌。';
  expect(run(kit)[0].prompt).toContain(kit);
  for (const list of ['鼓标，不含地毯、隔墙或人物。','木腿。没有茶几、地毯、墙或其他家具。','Red barrier. No floor slab, no exhibit, no signs.',
    'Open rear, no glazing, no backdrop or room shell. Broad header.',
    'Only two marks, no backing sheet, rug, base, or rectangular panel.']) {
    expect(run(list)[0].prompt).toContain(list);
  }
  for (const positive of ['No floor slab, but add a rug.', 'No backing sheet, rug, and include wallpaper.', 'No glass or room shell with a carpet.', '木腿。没有茶几、地毯，但需要墙纸。','No floor slab with a rug.']) {
    expect(()=>run(positive)).toThrow(/indoor_map_code_forbidden_content/);
  }
  expect(() => run('底部不带地毯，上面是地毯。')).toThrow(/indoor_map_code_forbidden_content/);
  expect(run(cabin)[0].prompt).toContain(cabin);
  expect(() => run('不含房间外壳，但另加房间外壳。')).toThrow(/indoor_map_code_forbidden_content/);
  expect(run(negative)[0].prompt).toContain(negative);
  for (const prompt of ['一块红地毯','不生成地毯，但添加墙纸。',negative+'铺上地毯。','不生成门槛、添加地毯。']) {
    expect(() => run(prompt)).toThrow(/indoor_map_code_forbidden_content/);
  }
  expect(() => run(negative,'地毯')).toThrow(/indoor_map_code_forbidden_content/);
  expect(() => run(negative,'隔音舱',['rug'])).toThrow(/indoor_map_code_forbidden_content/);
});

it('interprets field bounds as two corners even when the tuple is flat',()=>{
  const map=createEmptyMap('林荫小路','test',[60,16,60]);
  const run=(bounds:string)=>executeMapCodePlan(`function plan(api){
    const trees=api.sampleProbabilityField({bounds:${bounds},seed:15,maxPoints:10,candidates:100,minDistance:2},()=>1);
    if(!trees.length || trees.some(([x,z])=>x < -28 || x> -9 || z<3 || z>26)) throw Error('outside');
    api.surface({id:'dirt',surface:'soil',region:{kind:'circle',center:trees[0],radius:1}});
    api.spawn(trees[0]);
  }`,map,[],{promptMode:'main',scope:'scene',levelDesign});
  const reference=run('[[-28,3],[-9,26]]');
  expect(run('[-28,3,-9,26]').operations).toEqual(reference.operations);
  expect(()=>run('[3,2,1,0]')).toThrow();
  expect(()=>run('[1,2,3,null]')).toThrow();
});

it('normalizes two-point oceans only, retaining the polygon requirement for lakes',()=>{
  const map=createEmptyMap('港口','test',[56,16,48]);
  const code=(type:string)=>"function plan(api){api.water('bay',{type:'"+type+"',points:[[-28,-24],[-28,24]],level:0.1,depth:3})}";
  const result=executeMapCodePlan(code('ocean'),map,[],{promptMode:'main',scope:'scene',levelDesign:JSON.stringify(design)});
  const op=result.operations.find(o=>o.type==='water.add');
  expect(op?.type==='water.add' && op.water.points).toHaveLength(4);
  expect(()=>executeMapCodePlan(code('lake'),map,[],{promptMode:'main',scope:'scene',levelDesign:JSON.stringify(design)})).toThrow(/invalid_map_code_water_points/);
});

it('keeps the host if a later furnishing pass requests an unbound decoration',()=>{
  const map=createEmptyMap('后台','test',[26,9,22],'voxel','indoor',[26,9,22]);
  const modelJson={nodes:[{id:'top',transform:{pos:[0,.5,0]},mesh:{type:'box',params:{width:3,height:1,depth:2}}}]};
  const host={id:'table',name:'工作台',prompt:'木台',modelJson,mode:'voxel' as const,createdAt:1,updatedAt:1,colliderPlan:buildModelColliderPlan(modelJson)};
  const run=(beside=false)=>executeMapCodePlan(`function plan(api){
    api.requireAsset({key:"thread",name:"彩线座",prompt:"彩线座",dimensions:[.48,.4,.32]});
    const table=api.place({assetId:"table",position:[4,0]});
    api.dress({hostId:table,${beside?'where:"beside",':''}items:[{assetId:api.asset("thread")}]});
  }`,map,[host],{promptMode:'main',scope:'scene',levelDesign:JSON.stringify(design),mode:'final',maxNewAssets:1,...(beside?{manduckIntent:'后台',legacyApis:false}:{}),assetBindings:new Map()});
  const result=run();
  expect(result.diagnostics?.some(i=>i.message.includes('台面配件'))).toBe(true);
  expect(result.operations.some(op=>op.type==='object.add')).toBe(true);
  const side=run(true);
  expect(side.diagnostics?.some(i=>i.message.includes('地面配件'))).toBe(true);
  expect(side.operations.some(op=>op.type==='object.add' && op.object.assetId==='table')).toBe(true);
});

it('only repositions an unreserved medium obstacle within its zone when it blocks a new flight',()=>{
  const m=createEmptyMap('山坡','hill',[32,12,32]);
  m.terrain.style='terrace';
  const modelJson={nodes:[{id:'crate',transform:{pos:[0,.5,0]},mesh:{type:'box',params:{width:3,height:1,depth:2}}}]};
  const crate={id:'crate',name:'物资箱',prompt:'木箱',modelJson,mode:'voxel' as const,createdAt:1,updatedAt:1,colliderPlan:buildModelColliderPlan(modelJson)};
  const script=`function plan(api){
    api.terrain('plain');
    api.ramp({from:[0,.5,11],to:[0,2.5,5],width:2,stairs:true});
    api.place({assetId:'crate',position:[0,.5,8],groupId:'start',terrain:false});
  }`;
  const run=(landmark:boolean,width=16)=>executeMapCodePlan(script,m,[{...crate,libraryMetadata:{landmark} as never}],
    {scope:'scene',promptMode:'main',legacyApis:false,levelDesign:levelDesign.replace('16,4',width+',4')});
  const free=run(false);
  const box=(s:typeof free)=>s.operations.find(o=>o.type==='object.add' && o.object.assetId==='crate');
  const x=(s:typeof free)=>{const op=box(s);return op?.type==='object.add'?op.object.transform?.position?.[0]:undefined};
  expect(Math.abs(x(free)!)).toBeGreaterThan(2.5);
  expect(Math.abs(x(free)!)).toBeLessThanOrEqual(6);
  expect(x(run(true))).toBe(0);
  const narrow=run(false,5);
  expect(x(narrow)).toBe(0);
  expect(narrow.diagnostics?.some(d=>!d.repaired && d.message.includes('梯口'))).toBe(true);
});

it('keeps tactical connections as guides and only paints requested outdoor roads',()=>{
  const map=createEmptyMap('装卸广场','test',[60,15,60]);
  const run=(extra:string,active=true)=>executeMapCodePlan(`function plan(api){
    api.connect({id:'fast',width:2});
    ${extra}
  }`,map,[],{promptMode:'main',scope:'scene',levelDesign,legacyApis:!active,...(active ? {manduckIntent:'有装卸区的广场'} : {})}).operations;
  const surface=(ops:ReturnType<typeof run>)=>ops.flatMap(op=>op.type==='terrain.surface'?[op.zoneId]:[]);
  const raw=run('');
  expect(raw.find(o=>o.type==='guide.upsert')).toMatchObject({guide:{id:'fast',points:[[0,8],[0,0],[0,-8]],width:2}});
  expect(surface(raw)).toEqual([]);
  expect(surface(run("api.connect({id:'side',surface:'soil'});"))).toEqual(['code:route:side']);
  expect(surface(run("api.connect({id:'side',material:'compacted-earth'});"))).toEqual(['code:route:side']);
  expect(surface(run("api.route({id:'street',points:[[-8,0],[8,0]]});"))).toEqual(['code:route:street']);
  expect(surface(run('',false))).toEqual(['code:route:fast']);
});
