import { expect, it, vi } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { runMapAgent } from '../src/server/mapAi';
import { generateMapCodeSuggestion, executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';
import { plantingRow } from '../src/server/manduckVariant';
import { renderMapCodePlanApproval } from '../src/client/mapCompositionPanel';

function model(id: string, name: string, width: number, height: number, depth: number): MapAsset {
  return {id,name,prompt:name,tags:[],mode:'voxel',createdAt:1,updatedAt:1,
    modelJson:{nodes:[{id:'unit',mesh:{type:'box',params:{width,height,depth}}}]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}};
}
const models = [model('asset-11223344-7890','货棚',7,3,4),model('asset-22334455-7890','货垛',2,1,2),model('asset-33445566-7890','提灯',0.2,0.6,0.2)];
const source = "function plan(api){api.terrain('plain');api.place({assetId:'@11223344',position:[9,9]});api.place({assetId:'@22334455',position:[-7,8]});}";
function capture(brief='从南口绕到高坡，北侧退路有遮蔽。'){
  const map = createEmptyMap('集市','test',[60,16,60]);
  map.terrain.style='terrace';
  const calls:string[][]=[];
  const fetchImpl: typeof fetch=async (_url,init)=>{
    const {messages}=JSON.parse(String(init?.body));
    calls.push(messages.map((m:{content:string})=>m.content));
    return Response.json({ok:true,content:messages[0].content.includes('关卡策划。只写')?brief:source});
  };
  const options={sceneAgent:true,codePromptMode:'main' as const,gameplayProfile:'manduck' as const,
    createAsset:vi.fn(),maxNewAssets:0,reuseExistingAssets:true,objectsPer100m2:7,fetchImpl};
  return {map,calls,options};
}

it('omits building skins and redundant copies of artist sizes in the design inventory',async()=>{
  const {map,calls,options}=capture();
  const crate={...models[1],libraryMetadata:{analysisStatus:'ready',recommendedSizeClass:'medium',recommendedScale:1} as MapAsset['libraryMetadata']};
  const panel={...model('asset-55443322-7890','铁皮步道',6,.2,3),tags:['slot:deck','kit-factory']};
  await runMapAgent('山地集市 200–240 件',map,[models[0],crate,panel],options);
  const brief=JSON.parse(calls[0][1]);
  expect(brief.furnishing).toContainEqual(['货垛',2,1,2]);
  expect(brief.artistSizes).toBeUndefined();
  expect(calls[0][1]).not.toContain('铁皮步道');
  expect(calls[1][0]).toContain('铁皮步道');
});

it.each([Math.PI/2,-Math.PI/2,Math.PI/4])('uses local dimensions exactly once for a rotated linked foundation (%f)',yaw=>{
  const hut=model('asset-44556677-7890','山屋',7,2,3);
  const base=createEmptyMap('雪山','ski',[60,16,60]);
  function route(input='',intent?:string){
    const answer=executeMapCodePlan(`function plan(api){
      const h=api.place({assetId:'@44556677',position:[-8,5],rotationY:${yaw}});
      api.foundation({under:[h],top:'level',support:'solid'${input}});
    }`,base,[hut],{scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,
      manduckIntent:intent,spatialPolicy:'diagnose'});
    return applyMapOperations(base,answer.operations).objects.find(o=>o.foundation)!;
  }
  const fitted=route('','滑雪节');
  expect(fitted.transform.rotation[1]).toBeCloseTo(yaw);
  expect(fitted.foundation?.width).toBeCloseTo(7.7);
  expect(fitted.foundation?.depth).toBeCloseTo(3.7);
  expect(route(',width:9,depth:10','滑雪节').foundation).toMatchObject({width:9,depth:10});
  if(Math.abs(yaw)===Math.PI/2) expect(route().foundation?.width).toBeCloseTo(3.7);
});

it('keeps a Manduck hall when a trailing accessory exceeds the family budget, without billing it or attaching its props elsewhere',async()=>{
  const {options}=capture();
  const room=createEmptyMap('行李大厅','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const approvedCode=`function plan(api){
    function model(key,name){
      return api.asset(api.requireAsset({key,name,prompt:'airport equipment '+key,role:'functional',dimensions:[2,1,2]}));
    }
    const carousel=model('carousel','行李转盘'), radio=model('radio','对讲机座');
    const anchor=api.place({assetId:carousel,position:[3,0,2]});
    const gone=api.place({assetId:radio,position:[5,0,2]});
    api.attach({parentId:gone,kind:'supported',assetId:'@33445566'});
    api.dress({hostId:anchor,items:[{assetId:radio}]});
    api.place({assetId:'@22334455',position:[-4,0,3]});
  }`;
  const createAsset=vi.fn(async()=>model('asset-abcdabcd-7890','行李转盘',2,1,2));
  const answer=await generateMapCodeSuggestion('行李大厅',room,models,{...options,maxNewAssets:1,
    scope:'scene',promptMode:'main',revisionMode:'first-pass',approvedCode,createAsset});
  expect(answer.codePlan?.code).toBeTruthy();
  expect(createAsset).toHaveBeenCalledTimes(1);
  expect(applyMapOperations(room,answer.operations).objects.map(o=>o.assetId).sort()).toEqual([models[1].id,'asset-abcdabcd-7890'].sort());
  expect(answer.diagnostics?.some(d=>d.message.includes('对讲机座')&&d.message.includes('上限'))).toBe(true);
  expect(()=>executeMapCodePlan(approvedCode,room,models,{scope:'scene',promptMode:'main',maxNewAssets:1})).toThrow('map_code_asset_requirement_limit');
});

it('reserves the same entry when the layout declares spawn after furniture, reusing discovery without a planner call', async () => {
  const {map,options}=capture();
  map.seed=13;
  const levelDesign=JSON.stringify({idea:'雪场',zones:[['base','雪具租用',[7,18,24,18],.5,[4,18,0],25],
    ['hill','出发台',[0,-12,18,12],.5,[1,2,0],15]],routes:[['a','fast','base','hill'],['b','hide','base','hill']],watch:[0,.5,-10]});
  const fetchImpl=vi.fn(async()=>{throw Error('unexpected planning call');});
  const createAsset=vi.fn(async()=>model('asset-55112288-4567','发令旗',1,2,1));
  const run=async(late:boolean, x:number,z:number)=>{
    const spawn='api.spawn(['+x+','+z+'],0);';
    const approvedCode=`function plan(api){
      const flag=api.asset(api.requireAsset({key:'flag',name:'发令旗',prompt:'a starting flag',role:'functional',dimensions:[1,2,1]}));
      api.place({assetId:flag,position:[2,-10],groupId:'hill'});
      ${late?'':spawn}
      api.compose([{zone:'base',pattern:'yard',items:['@22334455','@11223344'],count:16}]);
      ${late?spawn:''}
    }`;
    const r=await generateMapCodeSuggestion('滑雪节',map,models,{...options,scope:'scene',promptMode:'main',
      maxNewAssets:1,revisionMode:'first-pass',approvedCode,levelDesign,fetchImpl,createAsset});
    const scene=applyMapOperations(map,r.operations);
    expect(scene.objects.length).toBeGreaterThan(3);
    return scene.objects.filter(o=>models.some(m=>m.id===o.assetId)).map(o=>o.transform.position);
  };
  const vacant=await run(false,-20,0);
  const [x,,z]=vacant[0];
  const early=await run(false,x,z);
  expect(early).not.toContainEqual(vacant[0]);
  expect(await run(true,x,z)).toEqual(early);
  expect(createAsset).toHaveBeenCalledTimes(3);
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('executes the eleventh activity group in a Manduck race and reports an excessive batch',()=>{
  const layout=(n:number)=>`function plan(api){
    const groups=Array.from({length:${n}},()=>({zone:'race',items:['@22334455'],count:0}));
    groups[10]={zone:'pit',pattern:'yard',items:['@22334455'],count:1};
    api.compose(groups);
  }`;
  const levelDesign=JSON.stringify({idea:'修车站',zones:[['race','赛场',[-15,0,30,60],.5,[3,4,0],17],
    ['pit','维修',[15,0,30,60],.5,[5,4,1],22]],routes:[['a','fast','race','pit'],['b','hide','race','pit']],watch:[15,0,12]});
  const {map}=capture();
  const run=(n:number)=>executeMapCodePlan(layout(n),map,models,{scope:'scene',promptMode:'main',
    requestMode:'generate',legacyApis:false,manduckIntent:'自行车赛',levelDesign,spatialPolicy:'diagnose'});
  const answer=run(11);
  expect(applyMapOperations(map,answer.operations).objects.some(o=>o.assetId===models[1].id)).toBe(true);
  expect(run(26).diagnostics?.some(d=>d.message.includes('未执行')&&d.message.includes('2 组'))).toBe(true);
});

it('isolates an unknown catalogue handle in a new Manduck first pass and never aliases its dependants to the next table',()=>{
  const base=createEmptyMap('营地','test',[60,16,60]);
  const layout=`function plan(api) {
    const bad=api.place({assetId:'@c7d9bfcc',position:[4,8]});
    const good=api.place({assetId:'@11223344',position:[-8,8]});
    api.dress({hostId:bad,items:[{assetId:'@33445566'}]});
    api.dress({hostId:good,items:[{assetId:'@c7d9bfcc'},{assetId:'@33445566'}]});
    api.furnish({zone:'camp',pattern:'yard',items:['@c7d9bfcc','@22334455'],count:3});
  }`;
  const design=JSON.stringify({idea:'野餐',zones:[['camp','宿营',[-15,0,30,60],.5,[3,4,0],17],
    ['grass','休息',[15,0,30,60],.5,[5,4,0],22]],routes:[['a','fast','camp','grass'],['b','hide','camp','grass']],watch:[15,0,12]});
  const run=(code:string,manduckIntent?:string)=>executeMapCodePlan(code,base,models,{scope:'scene',
    promptMode:'main',requestMode:'generate',legacyApis:false,manduckIntent,levelDesign:design,spatialPolicy:'diagnose'});
  const answer=run(layout,'营地');
  const objects=applyMapOperations(base,answer.operations).objects;
  expect(objects.filter(o=>o.assetId===models[2].id)).toHaveLength(1);
  expect(objects.filter(o=>o.assetId===models[1].id)).toHaveLength(3);
  expect(objects.every(o=>models.some(m=>m.id===o.assetId))).toBe(true);
  expect(answer.diagnostics?.filter(d=>d.message.includes('@c7d9bfcc'))).toHaveLength(1);
  const room=createEmptyMap('室内营地','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const inside=executeMapCodePlan(`function plan(api){
    const bad=api.place({assetId:'@c7d9bfcc',position:[4,8]});
    api.place({assetId:'@11223344',position:[-8,8]});
    api.attach({parentId:bad,assetId:'@33445566',kind:'supported'});
  }`,room,models,{scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,manduckIntent:'营地',spatialPolicy:'diagnose'});
  expect(applyMapOperations(room,inside.operations).objects).toHaveLength(1);
  const short=run(layout.replaceAll('@c7d9bfcc','@054b'),'营地');
  expect(applyMapOperations(base,short.operations).objects.map(o=>o.assetId)).toEqual(objects.map(o=>o.assetId));
  expect(short.diagnostics?.filter(d=>d.message.includes('@054b'))).toHaveLength(1);
  expect(()=>run(layout)).toThrow('unknown_library_asset');
  expect(()=>run(layout.replaceAll('@c7d9bfcc','@wrong'),'营地')).toThrow('unknown_library_asset');
});

it('orients a bank of workstations to a chosen frontage and reports a missing target without dropping the hall',()=>{
  function line(face:string,area='接待队列',target='舞台'){
    const base=createEmptyMap('演出厅','test',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
    const plan=JSON.stringify({idea:'面向主台',zones:[['public',area,[-10,0,32,24],0,[12,8,1],28],
      ['studio',target,[18,0,20,24],0,[5,4,0],22]],routes:[['a','fast','public','studio'],['b','hide','public','studio']],watch:[15,0,12]});
    const answer=executeMapCodePlan(`function plan(api){
      api.compose([{zone:'public',pattern:'aisle',items:['a','b','c'],count:7${face}}]);
    }`,base,['a','b','c'].map(id=>model(id,'长凳排'+id,3.2,1.3,1.9)),{
      scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,
      manduckIntent:'演出厅',levelDesign:plan,spatialPolicy:'diagnose'});
    const hosts=applyMapOperations(base,answer.operations).objects;
    expect(hosts.length).toBeGreaterThanOrEqual(4);
    return {facings:hosts.map(o=>o.transform.rotation[1]),issues:answer.diagnostics??[]};
  }
  expect(line(",face:'studio'").facings.every(a=>Math.sin(a)>.99)).toBe(true);
  expect(line('', '观演座席','剧场主舞台').facings.every(a=>Math.sin(a)>.99)).toBe(true);
  const missing=line(",face:'nowhere'");
  expect(missing.issues.some(d=>d.message.includes('nowhere'))).toBe(true);
  expect(missing.facings).toEqual(line('').facings);
});

it('keeps the playing bowl free of supply clusters, fitting them on its own rim instead',()=>{
  const base=createEmptyMap('滑板公园','sketch',[60,16,60]);
  base.seed=1341;
  const plan=JSON.stringify({idea:'碗底穿越，饮水和休息在池边',zones:[['court','碗池',[-6,0,36,36],.5,[6,7,0],8],
    ['lane','侧翼',[21,0,16,36],3.5,[2,3,0],5]],routes:[['main','fast','court','lane'],['side','hide','court','lane']],watch:[0,.5,0]});
  const answer=executeMapCodePlan(`function plan(api){
    api.relief({baseY:3.5,forms:[{kind:'bowl',center:[-6,0],size:[25,22],y:.5}]});
    api.place({assetId:'pin',position:[-4,1]});
    api.furnish({zone:'court',pattern:'yard',items:['water','seat','box'],count:6});
  }`,base,[model('water','补给站',2,1.8,2),model('seat','坐墩',2.8,1.1,1.6),
      model('box','器材箱',2.4,1,2),model('pin','计时点',.5,.8,.5)],
    {scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,
      manduckIntent:'公园',levelDesign:plan,spatialPolicy:'diagnose'});
  const map=applyMapOperations(base,answer.operations);
  expect(map.objects.some(o=>o.assetId==='pin' && o.transform.position[0]===-4)).toBe(true);
  const sites=map.objects.filter(o=>o.assetId!=='pin');
  expect(sites.length).toBeGreaterThanOrEqual(3);
  for(const item of sites) {
    const [x,,z]=item.transform.position;
    expect(x).toBeGreaterThan(-24);
    expect(x).toBeLessThan(12);
    expect(Math.hypot((x+6)/12.5,z/11)).toBeGreaterThan(.99);
  }
  expect(answer.diagnostics?.some(d=>d.message.includes('碗池外沿'))).toBe(true);
});

it('aims fixed assets at a landmark, zone or the near edge of a lane, keeping unresolved references visible',()=>{
  const base=createEmptyMap('船坞','sketch',[60,16,60]);
  const plan=JSON.stringify({idea:'运货上船',zones:[['wharf','码头',[-15,0,30,60],.5,[2,2,0],1],
    ['storage','仓场',[15,0,30,60],.5,[2,2,0],1]],routes:[['main','fast','wharf','storage'],['alley','hide','wharf','storage']],watch:[0,.5,0]});
  const answer=executeMapCodePlan(`function plan(api){
    api.route({id:'bazaar',points:[[-20,-20],[20,-20]],surface:'none'});
    const crane=api.place({assetId:'tower',position:[-18,0],name:'吊装臂',facing:{target:'storage'}});
    api.place({assetId:'tower',position:[-18,8],name:'看台',facing:{target:crane}});
    api.place({assetId:'tower',position:[4,-8],name:'检票',facing:{target:'bazaar'}});
    api.place({assetId:'tower',position:[20,8],name:'有误',rotationY:.7,facing:{target:'absent'}});
    api.place({assetId:'tower',position:[10,20],name:'远端',facing:{target:[-15,20]}});
  }`,base,[model('tower','塔',2,2,2)],{scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,
    manduckIntent:'船坞',levelDesign:plan,spatialPolicy:'diagnose'});
  const objects=applyMapOperations(base,answer.operations).objects;
  const yaw=(name:string)=>objects.find(o=>o.name===name)!.transform.rotation[1];
  expect(yaw('吊装臂')).toBeCloseTo(Math.PI/2);
  expect(Math.abs(yaw('看台'))).toBeCloseTo(Math.PI);
  expect(Math.abs(yaw('检票'))).toBeCloseTo(Math.PI);
  expect(yaw('有误')).toBeCloseTo(.7);
  expect(yaw('远端')).toBeCloseTo(-Math.PI/2);
  expect(answer.diagnostics?.some(d=>d.message.includes('absent'))).toBe(true);
});

it('uses a short tabletop list once in new Manduck drafts, preserving explicit counts, stacks and the old API',()=>{
  function stock(items:string,count='',manduckIntent:string|undefined='茶会'){
    const base=createEmptyMap('茶会','test',[60,16,60]);
    const assets=[model('table','茶桌',5,1,4),model('cup','茶杯',.3,.2,.3),
      model('plate','小碟',.4,.1,.4),model('oversized','架',8,1,7)];
    const answer=executeMapCodePlan(`function plan(api){
      const t=api.place({assetId:'table',position:[7,5]});
      api.dress({hostId:t,items:[${items}]${count}});
    }`,base,assets,{scope:'scene',promptMode:'main',requestMode:'generate',legacyApis:false,
      manduckIntent:manduckIntent||undefined,spatialPolicy:'diagnose'});
    return applyMapOperations(base,answer.operations).objects.filter(o=>o.assetId!=='table').map(o=>o.assetId).sort();
  }
  const pair="{assetId:'cup'},{assetId:'plate'}";
  expect(stock(pair)).toEqual(['cup','plate']);
  expect(stock("{assetId:'oversized'},{assetId:'plate'}")).toEqual(['plate']);
  expect(stock("{assetId:'cup',stack:3}")).toEqual(['cup','cup','cup']);
  expect(stock([pair,pair,pair].join(','))).toHaveLength(4);
  expect(stock(pair,',count:8')).toHaveLength(8);
  expect(stock(pair,'','')).toHaveLength(24);
});

it('identifies deliberate planting rows without treating props with plant material as crops',()=>{
  for(const n of ['果树','橘子树','桃树','白桦木','果园·柿子树 2','玉米行','西红柿植株','莴笋苗','胡萝卜垄','南瓜藤','葡萄藤 2','豌豆蔓','瓜蔓'])expect(plantingRow(n,[]),n).toBe(true);
  for(const n of ['果树架','松木栅栏','果树苗运输车','桃木桌','树脂雕像','南瓜灯','苗圃工具棚','白桦木板凳','果园喷雾器','装了菜苗的车','南瓜藤架','葡萄藤喷雾车'])expect(plantingRow(n,[]),n).toBe(false);
  expect(plantingRow('b',['tree'])).toBe(true);
});

it('keeps spatial guidance and measures sizes without reintroducing a numeric floor or a repair request',async()=>{
  const {map,calls,options}=capture();
  const before = map.playerHeight;
  const result=await runMapAgent('集市，全图 200–240 件',map,models,options);
  expect(calls).toHaveLength(2);
  const brief=JSON.parse(calls[0][1]);
  expect(brief).toMatchObject({minimumInstances:200,maximumInstances:240,player:{height:1.8,radius:0.45,eyeHeight:1.55}});
  expect(brief).not.toHaveProperty('outdoorDensityPer100UsableM2');
  expect(brief.terrain).toContain('terrace');
  expect(brief.terrain).not.toContain('0.5, 1.5, 2.5');
  expect(brief.terrain).toContain('n + 0.5 m');
  expect(calls[1][0]).toContain('n + 0.5 m');
  expect(calls[1][0]).toContain('api.environmentSample([x,z]).height');
  expect(calls[1][0]).not.toContain('snap to whole');
  expect(brief.furnishing).toContainEqual(['货棚',7,3,4]);
  expect(brief.furnishing).toContainEqual(['货垛',2,1,2]);
  expect(brief.availableModels).toContain('提灯');
  expect(calls[1][0]).not.toMatch(/Keep most ground level|Only ponds and lakes/);
  expect(calls[0][0]).toContain('中件约占总件数的 38–45%');
  expect(calls[1][1]).toContain('one fifth to one quarter');
  expect(calls[1][1]).toContain('one third model footprint');
  expect(calls[1][1]).not.toMatch(/252|Aim for 7 individually/);
  expect(calls[1][1]).toContain('200..240');
  expect(calls[1][1]).toContain('1.55');
  expect(result.codePlan?.density).toBeUndefined();
  expect(result.codePlan?.footprintMix).toMatchObject({small:0,medium:1,large:1});
  expect(result.codePlan?.repairAttempts).toBe(0);
  expect(result.diagnostics?.some(d=>d.code==='scene.object-budget')).toBe(true);
  expect(renderMapCodePlanApproval(result,'outdoor','ready',true)).toContain('中件');
  expect(map.playerHeight).toBe(before);
});

it('uses the editor body for generic main and keeps spatial guidance with no density selected',async()=>{
  const {map,calls,options}=capture();
  map.playerHeight=1.42; map.playerRadius=.33;
  await runMapAgent('开阔的平地集市',map,models,{...options,gameplayProfile:'generic',objectsPer100m2:undefined});
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toContain('1.42');
  expect(calls[0][1]).toContain('one third model footprint');
});

it('shows actual final-size mix and explicit budget shortfall after new model replay',async()=>{
  const {map,options}=capture();
  const createAsset=vi.fn(async (_request:{prompt:string})=>models[1]);
  const result=await generateMapCodeSuggestion('全图 10–20 件',map,[],{
    ...options, maxNewAssets:1, promptMode:'main', scope:'scene',revisionMode:'first-pass',createAsset,
    approvedCode:"function plan(api){const k=api.requireAsset({key:'jar',name:'罐',prompt:'jar',role:'environment',dimensions:[1,1,1]});for(let i=0;i<4;i++)api.place({assetId:api.asset(k),position:[i*4,4]});}"
  });
  expect(createAsset.mock.calls[0][0].prompt).toContain('appears 4 times');
  expect(result.diagnostics?.filter(d=>d.code==='scene.object-budget')).toHaveLength(1);
  expect(result.codePlan?.footprintMix?.medium).toBe(4);
});

it('shows measured stock footprints to the first planner without the full catalogue',async()=>{
  const {map,calls,options}=capture();
  const stock = Array.from({length:30},(_,i)=>({
    ...model('asset-'+(12345671+i)+'-7890','小工位'+String.fromCharCode(0x4e00+i),2.4,1,2.3),
    libraryId:'library-manduck-scene-v1',tags:['use-market','role-host']
  }));
  const group=models.slice(0,2).map(m=>({...m,libraryId:'library-manduck-scene-v1',tags:['use-market','role-host']}));
  await runMapAgent('带货垛的货棚',map,[...group,...stock],options);
  const brief=JSON.parse(calls[0][1]);
  expect(brief.furnishing).toContainEqual(['货棚',7,3,4]);
  expect(brief.furnishing).toContainEqual(['货垛',2,1,2]);
  expect(brief.footprintBudget.largeCandidates).toBeGreaterThan(0);
  expect(brief.footprintBudget.typicalMediumM2).toBeGreaterThanOrEqual(4);
  expect(brief.furnishing.length).toBeLessThanOrEqual(10);
  expect(calls[0][1]).not.toContain('asset-');
});

it('passes the recommended artist role and scaled dimensions to both Astra stages, preserving measured class',async()=>{
  const {map,calls,options}=capture();
  const crate={...models[1],libraryMetadata:{analysisStatus:'ready',recommendedSizeClass:'large',recommendedScale:1.5} as MapAsset['libraryMetadata']};
  await runMapAgent('农庄，全图 20–40 件',map,[models[0],crate],options);
  expect(JSON.parse(calls[0][1]).artistSizes).toContainEqual(['货垛','large',3,1.5,3]);
  expect(calls[1][0]).toContain('["@22334455","货垛",3,1.5,3,"M","L"');
});

it('carries actual area capacity into both stages when the only large library model is a staircase',async()=>{
  const {map,calls,options}=capture(JSON.stringify({
    idea:'入口有交叉，桥下回接',
    zones:[['a','入口',[-15,0,30,60],.5,[100,10,0],10],['b','作坊',[15,0,30,60],1.5,[95,15,0],12]],
    routes:[['f','fast','a','b'],['h','hide','a','b']],watch:[0,.5,0]
  }));
  const stairs={...models[0],tags:['slot:stairs']};
  const shelf=model('asset-33445566-7890','陈列柜',2.7,3.1,.75);
  await runMapAgent('热闹市集 200–240 件',map,[stairs,models[1],shelf],options);
  const brief=JSON.parse(calls[0][1]);
  expect(brief.uprightCandidates).toEqual(['陈列柜']);
  expect(calls[1][0]).toContain('visualDetail');
  expect(calls[1][1]).toContain('backs?:');
  expect(calls[1][1]).toContain('both sides of the main crossing');
  expect(calls[1][1]).toContain('deck width is local X');
  expect(brief.footprintBudget).toMatchObject({groundM2:3600,typicalMediumM2:4,largeCandidates:0});
  expect(calls[0][0]).not.toContain('平地标高也要填0');
  expect(calls[1][1]).toContain('districts imply 11%');
  expect(calls[1][1]).toContain('never use a guide to reserve a prop');
  expect(calls[1][1]).not.toContain('wraps the boundary');
  expect(calls).toHaveLength(2);
});
