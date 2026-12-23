import {expect,it,vi} from 'vitest';
import {manduckSceneLibrary} from '../src/server/manduckLibrary';
import {createEmptyMap,createMapObject,getMapObjectVisualAabbs} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {buildMapLocalLights} from '../src/client/mapLocalLights';
import {generateMapCodeSuggestion,executeMapCodePlan} from '../src/server/mapCodePlanner';
import * as model from '../src/server/modelApi';

const opts={gameplayProfile:'manduck',scope:'scene',promptMode:'main',revisionMode:'first-pass',maxNewAssets:0} as const;
const room=()=>createEmptyMap('小小宠物医院','clinic',[26,6,18],'voxel','indoor',[26,6,18]);

it('keeps an editable and visibly labelled blockout after a bad first layout without retrying',async()=>{
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('按门厅组织空间').mockResolvedValueOnce('function plan(api){api.unknown()}');
  try {
    const map=room(),s=await generateMapCodeSuggestion('医院',map,[],opts);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(s.summary).toContain('模板');
    expect(s.diagnostics?.some(d=>d.message.includes('脚本'))).toBe(true);
    const draft=applyMapOperations(map,s.operations);
    expect(draft.objects.length).toBeGreaterThan(4);
    expect(draft.objects.every(o=>!o.locked)).toBe(true);
    expect(map.objects).toHaveLength(0);
  }finally{chat.mockRestore()}
});
it('uses eligible furniture at native scale on a failed first draft, with no new requests or orphan references',async()=>{
  const map=createEmptyMap('书库','archive',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const all=manduckSceneLibrary();
  const names=['秘术桌椅 2','炼金工台 1','药柜','秘术书架 4','蜂蜜木三联阶梯教室座'];
  const keep=all.filter(a=>names.includes(a.name));
  const allowed=keep.map(a=>a.id);
  const createAsset=vi.fn();
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('{"stock":["office","workshop"]}')
    .mockResolvedValueOnce('function plan(api){api.unknown()}');
  try {
    const result=await generateMapCodeSuggestion('阅读和整理手稿',map,all,{...opts,createAsset,reuseExistingAssets:true,reusableAssetIds:allowed});
    expect(result.draftFallback?.kind).toBe('template');
    expect(chat).toHaveBeenCalledTimes(2);
    expect(createAsset).not.toHaveBeenCalled();
    expect(result.generatedAssets).toHaveLength(0);
    const out=applyMapOperations(map,result.operations);
    expect(out.objects.length).toBeGreaterThan(10);
    expect(new Set(out.objects.map(o=>o.assetId)).size).toBeGreaterThanOrEqual(3);
    const bounds=getMapObjectVisualAabbs({...out,assets:keep});
    expect(bounds.length).toBe(out.objects.length);
    for(const o of out.objects) {
      expect(allowed).toContain(o.assetId);
      expect(o.transform.scale).toEqual([1,1,1]);
      expect(o.locked).toBe(false);
    }
    for(const [i,b] of bounds.entries()) {
      expect(b.min[1]).toBeCloseTo(0);
      expect(Math.max(b.max[0],-b.min[0])).toBeLessThan(29.6);
      expect(Math.max(b.max[2],-b.min[2])).toBeLessThan(13.8);
      expect(b.min[0]>1 || b.max[0]<-1).toBe(true);
      expect(bounds.slice(i+1).some(c=>b.max[0]>c.min[0] && c.max[0]>b.min[0] &&
        b.max[2]>c.min[2] && c.max[2]>b.min[2])).toBe(false);
    }
    expect(out.lighting.indoorPreset).toBeTruthy();
    expect(out.interiorArtDirection?.surfaces?.floor?.recipe).toBeDefined();
    expect(map.objects).toHaveLength(0);
  }finally{chat.mockRestore()}
});

it('keeps the reserved side clear and uses the planned furniture families even after a numeric zone offset',async()=>{
  const base=createEmptyMap('小讲堂','auditorium',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const all=manduckSceneLibrary();
  const brief=JSON.stringify({
    idea:'对着表演台就坐，右边空着练步', stock:['architecture','theater','wardrobe','lounge','logistics'],
    zones:[['front','左厅',[-15,0,30,28],0,[4,5,0],20],['floor','练步',[15,0,30,28],0,[0,0,0],0]],
    routes:[['f','fast','floor','front'],['h','hide','floor','front']],watch:[2,0,7],clear:['floor']
  }).replace('[-15,','[-12-3,');
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce(brief).mockResolvedValueOnce('function plan(api){api.unknown()}');
  try {
    const result=await generateMapCodeSuggestion('礼堂',base,all,{...opts,reuseExistingAssets:true});
    expect(result.draftFallback?.kind).toBe('template');
    const m=applyMapOperations(base,result.operations);
    expect(m.objects.length).toBeGreaterThan(6);
    for(const o of m.objects) {
      expect(o.transform.position[0]).toBeLessThan(0);
      expect(all.find(a=>a.id===o.assetId)?.tags?.some(t=>t==='use-theater'||t==='use-wardrobe')).toBe(true);
    }
    expect(chat).toHaveBeenCalledTimes(2);
  }finally{chat.mockRestore()}
});

it('carries the usual ground and daylight into a new outdoor draft while respecting authored lighting',async()=>{
  const chat=vi.spyOn(model,'llmChat').mockRejectedValue(new Error('chat_service_unreachable'));
  try {
    for(const userSun of [false,true]){
      const m=createEmptyMap('乡村','outpost',[60,14,60]);
      if(userSun) m.lighting.sunPosition=[31,12,13];
      const draft=await generateMapCodeSuggestion('平地果园',m,[],opts);
      const next=applyMapOperations(m,draft.operations);
      expect(next.visualSemantics.zones.some(z=>z.id==='manduck:ground-base')).toBe(true);
      expect(next.renderSchemeId).toBe(userSun ? null : 'render-manduck-farm');
      if(userSun) expect(next.lighting.sunPosition).toEqual(m.lighting.sunPosition);
    }
  }finally{chat.mockRestore()}
});

it('can identify a represented activity from the user text when even planning is offline', async()=>{
  const chat=vi.spyOn(model,'llmChat').mockRejectedValue(new Error('fetch failed'));
  try {
    const all=manduckSceneLibrary();
    const base=createEmptyMap('交换会','swap',[60,16,60]);
    const result=await generateMapCodeSuggestion('户外旧书交换，登记和看书，使用书架、长桌和长凳',base,all,{...opts,reuseExistingAssets:true});
    expect(result.draftFallback?.kind).toBe('template');
    const ids=result.operations.flatMap(op=>op.type==='object.add' && op.object.assetId ? [op.object.assetId] : []);
    expect(new Set(ids).size).toBeGreaterThanOrEqual(2);
    expect(chat).toHaveBeenCalledTimes(1);
  }finally{chat.mockRestore()}
});
it('does not reveal assets on failed drafts when reuse is disabled or the shortlist is empty',async()=>{
  const all=manduckSceneLibrary();
  const chat=vi.spyOn(model,'llmChat').mockRejectedValue(new Error('chat_service_unreachable'));
  try {
    for(const extra of [{reuseExistingAssets:false},{reuseExistingAssets:true,reusableAssetIds:[]}]){
      const s=await generateMapCodeSuggestion('展厅',room(),all,{...opts,...extra});
      const ops=s.operations.filter(o=>o.type==='object.add');
      expect(ops.length).toBeGreaterThan(2);
      expect(ops.every(o=>o.object.assetId===null)).toBe(true);
    }
  }finally{chat.mockRestore()}
});

it('reports a partial layout stream as interrupted without interpreting partial code or buying another attempt',async()=>{
  const fetchImpl=vi.fn()
    .mockResolvedValueOnce(Response.json({ok:true,content:'寄卖大厅'}))
    .mockResolvedValueOnce(new Response([
      'data: '+JSON.stringify({choices:[{delta:{content:'function plan(api){ api.place({assetId:"'}}]}),
      '',
      'data: '+JSON.stringify({error:{message:'Upstream response stream was interrupted',type:'upstream_error'}}),
      ''
    ].join('\n'),{headers:{'content-type':'text/event-stream'}}));
  const createAsset=vi.fn();
  const s=await generateMapCodeSuggestion('陈列',room(),[],{...opts,fetchImpl,createAsset});
  expect(s.draftFallback?.reason).toMatch(/布局脚本.*中断/);
  expect(s.operations.some(o=>o.type==='object.add')).toBe(true);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(createAsset).not.toHaveBeenCalled();
});

it('can start without even a plan, and never replaces a user cancellation',async()=>{
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('').mockRejectedValueOnce(new DOMException('停止','AbortError'));
  try {
    const generated=await generateMapCodeSuggestion('茶园',createEmptyMap(),[],opts);
    expect(generated.summary).toContain('模板');
    expect(generated.operations.some(o=>o.type==='object.add')).toBe(true);
    await expect(generateMapCodeSuggestion('茶园',createEmptyMap(),[],opts)).rejects.toMatchObject({name:'AbortError'});
    expect(chat).toHaveBeenCalledTimes(2);
  }finally{chat.mockRestore()}
});
it('lights new Manduck rooms, respects room offsets, existing budgets and old scenes',()=>{
  const m=room();
  const raw=buildMapLocalLights(m,new Map());
  expect(raw.group.getObjectByName('manduckWorkshop')).toBeUndefined();
  const s=executeMapCodePlan('function plan(api){api.foundation({position:[-9,0],width:2,depth:3,height:1})}',m,[],{...opts,levelDesign:'室内设计'});
  const next=applyMapOperations(m,s.operations);
  expect(next.lighting.indoorPreset).toBe('workshop');
  next.room!.position=[40,1,-22];
  const desk=createMapObject('修复工作台');
  desk.transform.position=[37,1,-19];
  next.objects=[desk];
  next.lighting.pointLightBudget=1;
  const lights=buildMapLocalLights(next,new Map());
  const rig=lights.group.getObjectByName('manduckWorkshop')!;
  expect(rig.children.filter(c=>c.type==='PointLight')).toHaveLength(1);
  expect(rig.children.find(c=>c.type==='PointLight')?.position.x).toBe(37);
  lights.setSoloObjectId('only');
  expect(rig.visible).toBe(false);
  lights.setSoloObjectId(null);
  expect(rig.visible).toBe(true);
});

it('surfaces a preview-only template during the optional approval stage without creating assets',async()=>{
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('双层大厅').mockResolvedValueOnce('function plan(api){');
  const createAsset=vi.fn();
  try{
    const draft=await generateMapCodeSuggestion('大厅',room(),[],{...opts,discoveryOnly:true,createAsset});
    expect(draft.draftFallback?.kind).toBe('template');
    expect(draft.operations.filter(o=>o.type==='object.add').length).toBeGreaterThan(0);
    expect(draft.codePlan).toBeUndefined();
    expect(createAsset).not.toHaveBeenCalled();
    expect(chat).toHaveBeenCalledTimes(2);
  }finally{chat.mockRestore()}
});

it('reports connection failures separately from empty design content, without another planning call',async()=>{
  const chat=vi.spyOn(model,'llmChat').mockRejectedValueOnce(new Error('chat_service_unreachable'));
  try {
    const generated=await generateMapCodeSuggestion('茶园',createEmptyMap(),[],opts);
    expect(generated.summary).toContain('未能连接');
    expect(generated.operations.some(o=>o.type==='object.add')).toBe(true);
    expect(chat).toHaveBeenCalledTimes(1);
  }finally{chat.mockRestore()}
});
