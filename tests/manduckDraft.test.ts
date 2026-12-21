import {expect,it,vi} from 'vitest';
import {createEmptyMap,createMapObject} from '../src/shared/map';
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
