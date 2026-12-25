import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { inspectModelSpace, modelSideRailBoxes } from '../src/shared/modelBounds';
import { describe, it, expect } from 'vitest';
import { MANDUCK_SCENE_LIBRARY } from '../src/shared/manduckLibrary';
import { getMandalaMaterial } from '../src/shared/mandalaMaterials';
import { assetKit } from '../src/shared/mapAssetMetadata';
import { matchStructureKit, structureKits } from '../src/shared/structureKit';
import { MapStore } from '../src/server/mapStore';
import { fitsStockRequest, libraryIndex, planningInventory, selectSceneAssets } from '../src/server/manduckSelection';
import { manduckProps } from '../src/server/manduckProps';
import { buildMapCodePlannerSystemPrompt, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { createEmptyMap } from '../src/shared/map';
import { carrierModelHint } from '../src/server/manduckDressing';
import { bundledSceneAsset, manduckSceneLibrary } from '../src/server/manduckLibrary';
import activities from '../assets/manduck/activities.json';

describe('read-only scene library', () => {
  const assets = manduckSceneLibrary();
  it('uses the subject of a themed piece, not its backing, material or container, for admission',()=>{
    const names=(text:string)=>selectSceneAssets(assets,true,text).map(a=>a.name);
    const neutral=names('玻璃幕墙、实背木柜与红漆托盘');
    for(const name of ['实背瓜箱堆','蜜黄实背双联蜂箱','玻璃爆谷机','红漆喜礼柜','配鞋托盘'])
      expect(neutral).not.toContain(name);
    expect(names('电影院的观影和放映')).toContain('观影鸭');
    expect(names('放一台玻璃爆谷机')).toContain('玻璃爆谷机');
  });
  it('distinguishes activities from colour, material, and general workshop cues',()=>{
    const pick=(prompt:string,zone:string)=>selectSceneAssets(assets,true,prompt,JSON.stringify({
      stock:['repair','workshop','public','farm','market'],idea:'蜂蜜色木板，焦糖色调',zones:[['main',zone]]
    })).map(a=>a.name);
    const neutral=pick('工匠借还工具','实背编织摊台与电器检修台');
    for(const name of ['蜂蜜装桶台','摇蜜机','木框织机','落地染布架','备用轮胎','轮胎分拣垛','千斤顶','打气筒'])
      expect(neutral).not.toContain(name);
    expect(neutral).toContain('青绿检修台');
    expect(pick('蜜蜂农场','纺织工坊')).toEqual(expect.arrayContaining(['摇蜜机','木框织机']));
    expect(pick('邮局','电器检修与充气玩偶')).not.toContain('千斤顶');
    expect(pick('用千斤顶当展品','工位')).toContain('千斤顶');
    expect(pick('机械展','车辆检修工位')).toEqual(expect.arrayContaining(['备用轮胎','千斤顶','青绿检修台']));
    expect(pick('运动器械打气','单车充气点')).toContain('打气筒');
    expect(pick('carpet business','workstation')).not.toContain('杏橙软边宠物窝');
  });
  it('offers a measured matching divider from the architectural kit for use behind compact stations',()=>{
    const room=createEmptyMap('实验室','test',[30,10,28],'voxel','indoor',[30,10,28]);
    const selected=selectSceneAssets(assets,true,'实验室');
    const prompt=buildMapCodePlannerSystemPrompt(room,selected,0,18,'scene','generate','实验室',[],'main',true);
    expect(prompt).toMatch(/薄荷白瓷隔断[^\n]*hang:m0/);
    expect(prompt).not.toContain('铸造厂隔断');
  });
  it('maps each curated activity to current, unambiguous stock',()=>{
    const seen = new Set<string>();
    for(const group of activities){
      for(const [id,name] of [...Object.entries(group.specific ?? {}),...Object.entries(group.related ?? {})]){
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        expect(assets.find(a=>a.id===id)?.name).toBe(name);
      }
    }
  });
  it('separates specialised equipment from broad stock families, including in a mixed-use building',()=>{
    const stock=['utility','public','market','retail','washroom'];
    const list=(prompt:string,activity:string)=>selectSceneAssets(assets,false,prompt,
      JSON.stringify({stock,zones:[['a',activity,[0,0,10,10],.5,[2,1,0],20]]})).map(a=>a.name);
    const neutral=list('便利商店','洗手补给·双联洗手台与隔间');
    expect(neutral).toContain('杏白釉双联洗手台');
    expect(neutral).toContain('日用双面架');
    for(const name of ['宽面折衣台','风干柜','升降理发椅','唱片木箱']) expect(neutral).not.toContain(name);
    expect(list('综合服务区','自助洗衣与晾晒')).toEqual(expect.arrayContaining(['风干柜','宽面折衣台']));
    expect(list('剪发工位','等候区')).toContain('升降理发椅');
    expect(list('用风干柜做入口','等候区')).toContain('风干柜');
  });
  it('always offers measured indoor window inserts as well as an entrance before opening sizes are chosen',()=>{
    const list=selectSceneAssets(assets,true,'午饭时间的邻里餐厅','{"stock":["food","public","lounge","workshop","washroom"]}');
    const windows=list.filter(a=>a.tags?.includes('inset') && a.tags.includes('window'));
    expect(windows).toHaveLength(4);
    expect(list.some(a=>a.tags?.includes('entrance'))).toBe(true);
    expect(windows.every(a=>a.tags?.includes('interior'))).toBe(true);
    expect(list.filter(a=>!assetKit(a)).length).toBeLessThanOrEqual(72);
  });
  it('keeps a previously approved exact handle available when the shortlist changes',async()=>{
    const room=createEmptyMap('服务厅','test',[30,10,28],'voxel','indoor',[30,10,28]);
    const asset=assets.find(a=>a.name==='宽面折衣台')!;
    expect(selectSceneAssets([asset],true,'服务厅','{"stock":["utility"]}')).not.toContain(asset);
    const suggestion=await generateMapCodeSuggestion('服务厅',room,[asset],{
      gameplayProfile:'manduck',promptMode:'main',scope:'scene',revisionMode:'first-pass',
      maxNewAssets:0,minNewAssets:0,reuseExistingAssets:true,levelDesign:'{"stock":["utility"]}',
      approvedCode:`function plan(api){api.place({assetId:'@${asset.id.slice(6,14)}',position:[2,0,-4]})}`,
      fetchImpl:async()=>{throw new Error('unexpected planning')},
    });
    expect(suggestion.operations.some(o=>o.type==='object.add'&&o.object.assetId===asset.id)).toBe(true);
  });
  it('makes everyday stock available at its measured size without publishing source prompts',()=>{
    const extra=assets.filter(a=>a.tags?.includes('everyday14'));
    expect(extra).toHaveLength(111);
    expect(extra.filter(a=>a.tags?.includes('finish-voxel'))).toHaveLength(61);
    const previous=JSON.parse(gunzipSync(readFileSync(new URL('../assets/manduck/everyday-v1.json.gz',import.meta.url))).toString()).assets;
    for (const old of previous) {
      expect(bundledSceneAsset(old.id)).toEqual(old);
      expect(extra.filter(a=>a.id.slice(6,14)===old.id.slice(6,14))).toHaveLength(1);
    }
    expect(extra.map(a=>a.name)).toEqual(expect.arrayContaining(['杏木卡座','晾画架','贯通冲洗拱门']));
    for(const a of extra) {
      expect(a.prompt).toBe('');
      expect(a.colliderPlan.boxes.length).toBeGreaterThan(0);
      expect(a.modelJson).toBeTruthy();
      expect(a.libraryMetadata?.enabled).toBe(true);
      const room = a.tags?.some(t=>['interior','place-wall','place-ceiling'].includes(t)) ?? false;
      expect(selectSceneAssets(assets,room,a.name).some(b=>b.id===a.id),a.name).toBe(true);
      if (a.tags?.includes('place-wall'))
        expect(selectSceneAssets(assets,false,a.name).some(b=>b.id===a.id),a.name).toBe(false);
    }
  });
  it('shows relevant measured furniture before generic props, leaving the complete palette for layout',()=>{
    const pool=[...manduckProps(true),...assets];
    const samples=planningInventory(pool,true,'自习和阅读，靠窗放波浪阅读桌');
    expect(samples.some(a=>a.name==='波浪阅读桌')).toBe(true);
    expect(samples.some(a=>['鸡窝','水井','红胶马桶搋'].includes(a.name))).toBe(false);
    expect(samples.length).toBeLessThanOrEqual(12);
    expect(planningInventory(pool,true,'清洁剂与红胶马桶搋').some(a=>a.name==='红胶马桶搋')).toBe(true);
    expect(selectSceneAssets(pool,true,'自习').some(a=>a.name==='红胶马桶搋')).toBe(true);
  });
  it('includes approved scene pieces and can look them up by exact name in each use class',()=>{
    const pool=assets.filter(a=>a.tags?.includes('curated12'));
    const archive = readFileSync(new URL('../assets/manduck/curated12.json.gz', import.meta.url));
    const { provenance } = JSON.parse(gunzipSync(archive).toString('utf8')) as {
      provenance: Record<string, {sourceId:string}>;
    };
    // Approved export of 22 Dec 2026. 26 selections already existed in stock.
    const approved = Object.values(provenance).map(row => row.sourceId).sort();
    expect(approved).toHaveLength(629);
    expect(createHash('sha256').update(approved.join('\n')).digest('hex')).toBe(
      'e81f99a38e3c93f1a85605b5e560130628a80f5dd41d7dc17f02bb6e10117243');
    const ids = new Set(assets.map(a => a.id));
    expect(Object.keys(provenance).filter(id => !ids.has(id))).toEqual([]);
    const finishes=new Set<string>(), unknown=new Set<string>();
    for (const a of assets.filter(a => Object.hasOwn(provenance,a.id))) {
      const nodes=(a.modelJson as {nodes:{mesh?:{material?:{stockFinish?:string;materialId?:string}}}[]}).nodes;
      for (const n of nodes) {
        const coat=n.mesh?.material;
        if (!coat?.stockFinish || coat.stockFinish==='paint') continue;
        if (!getMandalaMaterial(coat.materialId)) unknown.add(a.id);
        finishes.add(a.id);
      }
    }
    expect([...unknown]).toEqual([]);
    // The second review kept the original surfaces on some approved shapes.
    // Check the chosen inventory, so a bulk rebake cannot silently undo the votes.
    expect(finishes.size).toBe(221);
    expect(createHash('sha256').update([...finishes].sort().join('\n')).digest('hex')).toBe(
      'dd344370ab8f236facaa52d4b90812d92d488640040f31bef2b3170b08cc22b0');
    expect(pool).toHaveLength(603);
    for(const a of pool){
      expect(provenance[a.id]).toBeDefined();
      expect(a.prompt).toBe('');
      expect(a.libraryMetadata?.sourceSpec?.dimensions).toHaveLength(3);
      expect(a.modelJson).toBeTruthy();
      expect(a.colliderPlan).toBeTruthy();
    }
    for (const [name,indoor] of [['下客长廊',false],['提梁茶壶',true],['听书茶座',true],['双门调度室',false],
      ['月罩吊灯',true],['续茶柜台',true]] as const) {
      const shortlist=selectSceneAssets(assets,indoor,name);
      expect(shortlist.filter(a=>a.tags?.includes('curated12')).some(a=>a.name===name),name).toBe(true);
    }
    expect(selectSceneAssets(assets,false,'月罩吊灯').some(a=>a.name==='月罩吊灯')).toBe(false);
  });

  it('offers a specific performance for a matching brief, not for every venue in its family',()=>{
    const brief='{"stock":["theater"]}';
    const pair=assets.find(a=>a.name==='相声逗捧双鹅');
    expect(pair?.colliderPlan.boxes.length).toBeGreaterThan(0);
    expect(selectSceneAssets(assets,true,'双鹅在台上说相声',brief)).toContain(pair);
    expect(selectSceneAssets(assets,true,'胶片首映礼',brief)).not.toContain(pair);
    expect(selectSceneAssets(assets,true,'音乐教室')).not.toContain(pair);
  });

  it('uses an exact approved prop without buying a model or guessing a lookalike after the cap',async()=>{
    const size:[number,number,number]=[60,13.5,28.32];
    const room=createEmptyMap('归还处','test',size,'voxel','indoor',size);
    const lamp=assets.find(a=>a.name==='声部壁灯')!;
    const run=(label:string, width=2.8, reuse=true, enabled=true, n=1, tags=lamp.tags)=>{
      const code=`function plan(api){
        api.requireAsset({key:'lights',name:'${label}',prompt:'双管灯，黄铜框',role:'decor',
          dimensions:[${width},1.58,.46],tags:['wall-mounted','role-detail'],variants:${n}});
        const f=api.wallFrame('north',2,2,.03);
        api.place({assetId:api.asset('lights'),position:f.point,facing:{direction:f.inward}});
      }`;
      return generateMapCodeSuggestion('归还处',room,[{...lamp,tags,libraryMetadata:{...lamp.libraryMetadata!,enabled}}],{
        gameplayProfile:'manduck',promptMode:'main',scope:'scene',revisionMode:'first-pass',maxNewAssets:0,minNewAssets:0,
        reuseExistingAssets:reuse,levelDesign:'制作单件',approvedCode:code,
        createAsset:async()=>{throw new Error('unexpected paid request')},
        fetchImpl:async()=>{throw new Error('unexpected planning')}
      });
    };
    const placed=await run('声部壁灯');
    expect(placed.generatedAssets).toHaveLength(0);
    const tagged=await run('声部壁灯',2.8,true,true,1,[...lamp.tags!,'use-wall','finish-voxel']);
    expect(tagged.operations.some(o=>o.type==='object.add'&&o.object.assetId===lamp.id)).toBe(true);
    expect(placed.operations.some(o=>o.type==='object.add'&&o.object.assetId===lamp.id)).toBe(true);
    expect(placed.diagnostics?.some(d=>d.message.includes('同名同尺寸'))).toBe(true);
    await Promise.all([run('华丽声部壁灯'),run('声部壁灯',6),run('声部壁灯',2.8,false),
      run('声部壁灯',2.8,true,false),run('声部壁灯',2.8,true,true,2)]
      .map(result=>expect(result).rejects.toThrow('empty_map_code_plan')));
  });

  it('binds a renamed subject only to its approved request and keeps the measured geometry',async()=>{
    const dims:[number,number,number]=[60,13.5,28.32];
    const room=createEmptyMap('演出','test',dims,'voxel','indoor',dims);
    const duo=assets.find(a=>a.name==='相声逗捧双鹅')!;
    const run=async(label:string,width=4.65,stock=[duo])=>{
      const code=`function plan(api){
        api.requireAsset({key:'performers',name:'${label}',prompt:'舞台喜剧，两只鹅同台',role:'functional',
          dimensions:[${width},3.65,1.95],variants:1});
        api.place({assetId:api.asset('performers'),position:[0,0,-8]});
      }`;
      const s=await generateMapCodeSuggestion('演出',room,stock,{
        gameplayProfile:'manduck',promptMode:'main',scope:'scene',revisionMode:'first-pass',minNewAssets:0,maxNewAssets:0,
        reuseExistingAssets:true,levelDesign:'演出',approvedCode:code,
        createAsset:async()=>{throw new Error('unexpected paid request')},
        fetchImpl:async()=>{throw new Error('unexpected planning')}
      });
      return s.operations.find(o=>o.type==='object.add' && o.object.assetId===duo.id);
    };
    const used=await run('逗捧双鹅');
    expect(used?.type==='object.add' && used.object.transform?.scale).toEqual([1,1,1]);
    await expect(run('逗捧双鹅',4.64)).rejects.toThrow('empty_map_code_plan');
    await expect(run('双鹅')).rejects.toThrow('empty_map_code_plan');
    await expect(run('改编逗捧双鹅')).rejects.toThrow('empty_map_code_plan');
    const scaled={...duo,libraryMetadata:{...duo.libraryMetadata!,recommendedScale:1.04}};
    await expect(run('逗捧双鹅',4.65,[scaled])).rejects.toThrow('empty_map_code_plan');
    await expect(run('逗捧双鹅',4.65,[duo,{...duo,id:'asset-aaff9988-12345678-md1'}])).rejects.toThrow('empty_map_code_plan');
  });

  it('retrieves finished small props by use and exact name without leaking them into unrelated scenes',()=>{
    const generic=selectSceneAssets(assets,true,'玻璃温室');
    for (const [label,role] of [['黄铜书挡','place-surface'],['黄拖鞋','place-ground'],['声部壁灯','place-wall']]) {
      const part=selectSceneAssets(assets,true,label).find(a=>a.name===label);
      expect(part?.tags,label).toContain(role);
      expect(part!.colliderPlan.boxes.length).toBeGreaterThan(0);
      expect(generic.some(a=>a.id===part!.id)).toBe(false);
    }
  });

  it('offers the reviewed portable props at their commissioned sizes with bounded geometry and local light',()=>{
    const unrelated=selectSceneAssets(assets,true,'档案修复室');
    const reviewed:[string,number[],boolean][]=[
      ['玻璃爆谷机',[.92,1.18,.71],true],['矿灯',[.58,.92,.58],true],
      ['积木桥原型',[1.54,.82,.68],false],['检修长号',[1.55,.52,.55],false],
      ['陶壶炭炉',[.68,.73,.64],false],['麦秆帽',[.61,.24,.58],false],
      ['红釉汤盅',[.66,.46,.55],false],['黑胶唱片',[.49,.055,.49],false]
    ];
    for (const [name,size,lit] of reviewed){
      const hits=selectSceneAssets(assets,true,name).filter(a=>a.tags?.includes('subject-specific') && a.name===name);
      expect(hits.map(h=>h.name),name).toEqual([name]);
      const entry=hits[0];
      expect(fitsStockRequest(entry,name,size),name).toBe(true);
      expect(fitsStockRequest(entry,name,size.map(n=>n*1.3))).toBeFalsy();
      expect(entry.tags).toEqual(expect.arrayContaining(['place-surface','finish-voxel','no-carry']));
      expect(entry.tags).not.toContain('use-architecture');
      expect(entry.prompt).toBe('');
      expect(unrelated).not.toContain(entry);
      expect(entry.colliderPlan.boxes.length).toBeGreaterThan(0);
      const count=inspectModelSpace(entry.modelJson).parts.length;
      expect(count).toBeGreaterThan(8);
      expect(count).toBeLessThan(100);
      if(lit) expect(entry.light).toEqual(expect.objectContaining({kind:'point'}));
      else expect(entry.light).toBeUndefined();
    }
  });

  it('keeps combinable roof and workshop bays available outdoors and decorative screens in the room',()=>{
    for(const [name,indoor] of [
      ['黄铜三联高窗',true],['靛青双幅布屏',true],['双翼布帘通道',false],['砖脚拼板实墙',false],
      ['服务窗通行开间',false],['左收滑门装卸墙',false],['双坡天窗顶段',false]
    ] as const) {
      const pick=(inside:boolean)=>selectSceneAssets(assets,inside,name).find(a=>a.name.endsWith(name));
      const part=pick(indoor);
      expect(part?.tags,name).toContain('use-architecture');
      expect(part!.colliderPlan.boxes.length).toBeGreaterThan(0);
      expect(pick(!indoor)).toBeUndefined();
    }
  });

  it('uses the existing four examples to surface a relevant building before planning',()=>{
    for(const label of ['三桅扇贝凉棚','锯齿采光厂房','穿堂木仓','砖烟囱锅炉房']){
      const row=libraryIndex(assets,false,'沿街有一座'+label).find(t=>t[0]==='architecture')!;
      expect(row.slice(2)).toHaveLength(4);
      expect(row.slice(2).some(t=>String(t).includes(label))).toBe(true);
      expect(libraryIndex([...assets].reverse(),false,label)).toEqual(libraryIndex(assets,false,label));
    }
  });

  it('returns modular passages and activity buildings with their collision, and keeps the inset in the room',()=>{
    for (const label of ['月洞花墙','三开间天窗车间','红谷仓','白墙灰瓦三间铺','左收滑门双跨冰库','单表盘穿堂分拣站','双窗借还书亭']) {
      const parts=selectSceneAssets(assets,false,label);
      const part=parts.find(p=>p.name.includes(label));
      expect(part?.tags).toContain('exterior');
      expect(part!.colliderPlan.boxes.length).toBeGreaterThan(1);
      expect(selectSceneAssets(assets,true,label).some(p=>p.id===part!.id)).toBe(false);
    }
    expect(selectSceneAssets(assets,true,'商铺横移高窗').some(p=>p.name==='商铺横移高窗')).toBe(true);
  });
  it('separates venue-specific facades from useful outside spans and matches by part name',()=>{
    const inside=selectSceneAssets(assets,true,'两处售票亭，使用菱格高窗');
    expect(inside.some(a=>a.name.includes('侧入售票亭'))).toBe(true);
    expect(inside.some(a=>a.name.includes('菱格高窗'))).toBe(true);
    const outside=selectSceneAssets(assets,false,'街头售票亭和棚子','{"stock":["architecture"]}');
    expect(outside.some(a=>a.name.includes('侧入售票亭'))).toBe(false);
    for (const key of ['锅炉房','蒸汽管廊','条纹连篷','扇贝凉棚','锯齿采光厂房','穿堂木仓','木船台']) {
      const building=selectSceneAssets(assets,false,key).find(a=>a.name.includes(key));
      expect(building?.tags).toContain('exterior');
      expect(building!.colliderPlan.boxes.length).toBeGreaterThan(0);
    }
  });

  it('lists a small building family once per example and retrieves a playable part by its use',()=>{
    const indoor=libraryIndex(assets,true).find(row=>row[0]==='architecture')!;
    expect(indoor.slice(2)).toHaveLength(4);
    expect(indoor.slice(2)).toContain('靛青双幅布屏');
    expect(indoor.slice(2)).toContain('朱漆短舞台');
    expect(libraryIndex([...assets].reverse(),true)).toEqual(libraryIndex(assets,true));
    expect(libraryIndex(assets,true,'读书厅黄铜三联高窗').find(t=>t[0]==='architecture')?.slice(2)).toContain('黄铜三联高窗');
    expect(assets.some(a=>indoor.slice(2).includes(a.name) && a.tags?.includes('inset') &&
      a.tags.includes('daylight') && a.tags.includes('window'))).toBe(true);
    expect(libraryIndex(assets,true,'工坊高窗').find(t=>t[0]==='architecture')?.slice(2)).toContain('工坊高窗');
    for (const row of libraryIndex(assets)) expect(new Set(row.slice(2)).size).toBe(row.length-2);
    const pick=(label:string,inside:boolean)=>selectSceneAssets(assets,inside,label).filter(a=>a.name.includes(label));
    for (const label of ['双脊温室','双开间装筐棚','平顶洗衣棚','四翼风车塔','裁判发奖亭','采光高窗墙','装卸门廊']) {
      expect(pick(label,true)).toHaveLength(0);
      const module=pick(label,false)[0];
      expect(module?.tags).toContain('exterior');
      expect(module.colliderPlan.boxes.length).toBeGreaterThan(0);
    }
    expect(pick('工坊高窗',true)[0].tags).toContain('place-wall');
    expect(pick('工坊高窗',false)).toHaveLength(0);
    expect(pick('朱漆短舞台',true)[0].tags).toContain('carry-top');
  });

  it('offers an open building by its function even when a family shares a district prefix',()=>{
    const pool=selectSceneAssets(assets,false,'木构宽棚和双栏拼板步桥');
    expect(pool.find(a=>a.name.endsWith('四面通行木构宽棚'))?.tags).toContain('carry-under');
    expect(pool.some(a=>a.name.endsWith('双栏拼板步桥'))).toBe(true);
    const modules=assets.filter(a=>a.tags?.includes('exterior'));
    expect(modules.length).toBeGreaterThanOrEqual(15);
    expect(modules.every(a=>a.colliderPlan?.boxes.length && a.modelJson)).toBe(true);
    const unrelated=selectSceneAssets(assets,true,'室内考试','{"stock":["architecture"]}');
    expect(unrelated.some(a=>modules.includes(a))).toBe(false);
  });

  it('isolates the shipped models from saved maps and from any changes to returned data', async () => {
    const store = new MapStore();
    const batch = await store.listAssetLibraryAssets(MANDUCK_SCENE_LIBRARY);
    expect(batch.length).toBeGreaterThanOrEqual(593);
    expect(batch.some(a=>a.name.includes('便器')&&a.tags?.includes('role-anchor'))).toBe(true);
    const seats = selectSceneAssets(batch,true,'观众席','{"stock":["theater","classroom","washroom"]}');
    expect(seats.some(a=>a.name.includes('三联阶梯')&&a.tags?.includes('carry-seat'))).toBe(true);
    expect(seats.some(a=>a.name.includes('烘手机')&&a.tags?.includes('wall-mounted'))).toBe(true);
    expect(new Set(batch.map((a) => a.id.slice(6, 14))).size).toBe(batch.length);
    expect(batch.every((a) => a.prompt === '' && a.colliderPlan && a.modelJson)).toBe(true);
    const a = batch.find((a) => a.name === '深木柴棚')!;
    a.name = '改名';
    a.tags!.pop();
    expect(await store.loadAsset(a.id)).toEqual(assets.find((b) => b.id === a.id));
  });
  it('keeps old stair references loadable and gives new wooden galleries solid rises and two continuous handrails',async()=>{
    const store=new MapStore();
    const old=await store.loadAsset('asset-fc7556b9-a2f18224-md1');
    const kit=structureKits(assets).find(t=>t.id==='kit-loft')!;
    expect(kit.parts.stairs!.id).not.toBe(old.id);
    expect(assets.filter(a=>a.id===old.id)).toHaveLength(0);
    for(const id of ['kit-loft','kit-jade','kit-stage','kit-foundry','kit-quay','kit-stone','kit-day','kit-spa']){
      const stairs=structureKits(assets).find(k=>k.id===id)!.parts.stairs!;
      expect(await store.loadAsset(stairs.id)).toEqual(stairs);
      const {localBounds:b,parts}=inspectModelSpace(stairs.modelJson);
      const wide=parts.filter(p=>p.flatBoxTop && (p.max[0]-p.min[0])>(b!.max[0]-b!.min[0])*.75);
      const levels=Array.from({length:16},(_,i)=>{
        const z=b!.min[2]+(i+.5)*(b!.max[2]-b!.min[2])/16;
        return Math.max(...wide.filter(p=>p.min[2]<=z&&p.max[2]>=z).map(p=>p.max[1]));
      });
      expect(levels.every((v,i)=>Number.isFinite(v)&&(!i||v>levels[i-1]))).toBe(true);
      const rails=modelSideRailBoxes(stairs.modelJson)!;
      for(const sign of [-1,1]){
        expect(rails.parts.some(row=>row.every(([x])=>x*sign>.1)&&
          Math.max(...row.map(p=>p[2]))-Math.min(...row.map(p=>p[2]))>.87*(b!.max[2]-b!.min[2]))).toBe(true);
      }
    }
  });
  it('selects coherent stock without leaking the whole catalogue to the planner', () => {
    const index = libraryIndex(assets);
    expect(index.some((row) => row[0] === 'farm')).toBe(true);
    expect(JSON.stringify(index).length).toBeLessThan(3600);
    const other = { ...assets[0], id: 'private', libraryId: 'library-other' };
    const choose = (entries: typeof assets) =>
      selectSceneAssets(entries, false, '丰收农庄，深木柴棚和田地', '{"stock":["farm","livestock","food"]}');
    const selected = choose([...assets, other]);
    expect(selected.filter((a) => !assetKit(a)).length).toBeLessThanOrEqual(73);
    expect(selected.some((a) => a.name === '深木柴棚')).toBe(true);
    expect(selected.some((a) => a.name.includes('猛犸象'))).toBe(false);
    expect(selected).toContain(other);
    expect(
      choose([...assets, other].reverse())
        .filter((a) => !assetKit(a))
        .map((a) => a.id)
    ).toEqual(selected.filter((a) => !assetKit(a)).map((a) => a.id));
    const furniture = selectSceneAssets(assets, true, '古籍办公室', '早期的文字策划');
    expect(furniture.some((a) => a.name.includes('书桌'))).toBe(true);
    expect(furniture.some((a) => a.tags?.includes('place-water'))).toBe(false);
  });
  it('shows a furnished example in a fixed-size index and keeps unrelated stocked pieces out of a neutral brief', () => {
    const displays = assets.filter(a => a.tags?.includes('stocked'));
    expect(displays.length).toBeGreaterThan(3);
    const label = (a:typeof assets[number]) => a.tags!.find(t=>t.startsWith('use-'))!.slice(4);
    const index = libraryIndex(assets);
    for (const key of new Set(displays.map(label))) {
      const row = index.find(r=>r[0]===key)!;
      expect(row.length).toBeLessThanOrEqual(6);
      expect(displays.some(a=>label(a)===key && row.slice(2).includes(a.name))).toBe(true);
    }
    const rack = displays.find(a=>label(a)==='wardrobe')!;
    expect(rack.tags).toContain('carry-inside');
    expect(selectSceneAssets(assets,true,'寄帽架')).toContain(rack);
    expect(selectSceneAssets(assets,true,'', '{"stock":["wardrobe"]}')).toContain(rack);
    expect(selectSceneAssets(displays,true,'空旷的大厅', '{"stock":[]}')).not.toContain(rack);
    expect(selectSceneAssets(displays,false,'岩壁下的荒地')).toHaveLength(0);
  });
  it('keeps openings usable without demanding an empty display or invented cargo on a seat', () => {
    expect(carrierModelHint(['carry-inside'])).toMatch(/built-in/);
    expect(carrierModelHint(['carry-inside'])).toContain('across several bays');
    expect(carrierModelHint(['carry-inside'])).toContain('reachable');
    expect(carrierModelHint(['carry-seat'])).not.toContain('bays');
    expect(carrierModelHint(['carry-top'])).toMatch(/free patch/);
    expect(carrierModelHint(['carry-top','carry-seat'])).toContain('seat');
    expect(carrierModelHint(['carry-head'])).toContain('No hats');
    expect(carrierModelHint(['carry-under'])).not.toContain('built-in');
    expect(carrierModelHint(['role-host'])).toBe('');
  });
  it('treats the build allowance as a range instead of a target when there is matching stock', () => {
    const room=createEmptyMap('餐厅','room',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
    const selected=selectSceneAssets(assets,true,'饮品摊','{"stock":["market"]}');
    const prompt=(manduck:boolean)=>buildMapCodePlannerSystemPrompt(room,selected,0,18,'scene','generate','饮品摊',[],'main',manduck);
    expect(prompt(true)).toContain('0-18 distinct requireAsset');
    expect(prompt(true)).not.toContain('aim for about 18');
    expect(prompt(true)).toContain('stocked');
    expect(prompt(false)).toContain('aim for about 18');
  });
  it('supplies real paired gallery parts, even when no custom asset library exists', () => {
    const kits = structureKits(assets);
    const publicRoom = matchStructureKit(kits, '讲堂')!;
    expect(publicRoom.id).toBe('kit-museum');
    expect(publicRoom.parts.rail?.name).toContain('木栏');
    expect(publicRoom.parts.deck?.name).toContain('楼板');
    expect(publicRoom.parts.stairs?.name).toContain('楼梯');
    expect(kits.length).toBeGreaterThan(6);
  });
});

it('lets portable floor stations face their work area without rotating fixed wall fittings', () => {
  const stock = manduckSceneLibrary();
  for (const name of ['杏木双人课桌', '覆盆子红双人剧院椅', '鸭蛋青釉落地马桶']) {
    expect(stock.find(a=>a.name===name)?.libraryMetadata?.rotation, name).toBe('random');
  }
  expect(stock.find(a=>a.name==='壁挂企鹅烘手机')?.libraryMetadata?.rotation).toBe('fixed');
  expect(stock.find(a=>a.name==='鸭蛋青釉落地马桶')?.tags).toContain('role-seat');
});

it('offers a closed architectural entrance in an indoor shortlist without suggesting gates or widening the catalogue',()=>{
  const assets=manduckSceneLibrary();
  const indoor=selectSceneAssets(assets,true,'包场放映厅');
  const entrance=indoor.find(a=>a.tags?.includes('door')&&a.tags.includes('interior') && a.name.includes('闭合'));
  expect(entrance).toBeDefined();
  expect(indoor.filter(a=>!assetKit(a)).length).toBeLessThanOrEqual(72);
  expect(indoor.some(a=>a.name==='农庄大门')).toBe(false);
  const outdoor=selectSceneAssets(assets,false,'同城露天放映厅');
  expect(outdoor).not.toContain(entrance);
  const ids=(list:typeof assets)=>list.filter(a=>!assetKit(a)).map(a=>a.id);
  expect(ids(indoor)).toEqual(ids(selectSceneAssets([...assets].reverse(),true,'包场放映厅')));
});

it('shortlists a few closed doors by setting and keeps the aisle and furniture budget intact', () => {
  const stock = manduckSceneLibrary();
  const doors = (scene: string, indoor = true) =>
    selectSceneAssets(stock, indoor, scene).filter(a => a.tags?.includes('interior') && a.tags.includes('door'));
  for (const [setting, material] of [['冷库超市的最后一天', '搪瓷'], ['红绒影剧院', '红绒'], ['大茶楼', '榉木'], ['仓库清仓', '卷帘']]) {
    const offered = doors(setting);
    expect(offered.length).toBeLessThanOrEqual(3);
    expect(offered[0]?.name).toContain(material);
    expect(offered.every(a => a.libraryMetadata?.rotation === 'fixed')).toBe(true);
  }
  expect(doors('冷库超市', false)).toHaveLength(0);
});
