import { expect, it } from 'vitest';
import { access } from 'node:fs/promises';
import { applyMapOperations } from '../src/shared/mapOperations';
import { createEmptyMap, normalizeMap } from '../src/shared/map';
import { BUILTIN_RENDER_SCHEMES, normalizeRenderScheme } from '../src/shared/renderScheme';
import { compileRuntimeHdriSky, compileRuntimeUnderwater } from '../src/shared/renderPlan';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

const fresh=()=>createEmptyMap('露天剧场','sample',[60,16,60]);
const layout=JSON.stringify({
  idea:'两排演出',
  zones:[['a','检票',[0,9,16,8],.5,[6,2,0],18],['b','舞台',[0,-9,16,8],.5,[6,2,0],20],['c','侧台',[13,0,6,7],.5,[3,1,0],16]],
  clear:[],watch:[4,.5,3],routes:[['walk','fast','a','b',[]],['flank','hide','a','b',['c']]]
});

function build(prompt:string, map=fresh(), legacyApis=false) {
  const result=executeMapCodePlan("function plan(api){api.connect({id:'walk'});}",map,[],
    {promptMode:'main',scope:'scene',levelDesign:layout,manduckIntent:prompt,legacyApis});
  return normalizeMap(applyMapOperations(map,result.operations));
}

it('selects the shipped panorama for a new daylight draft without altering ground, assets or camera',async()=>{
  const m=build('露天剧场');
  const scheme=BUILTIN_RENDER_SCHEMES.find(t=>t.id===m.renderSchemeId);
  expect(scheme?.id).toBe('render-manduck-farm');
  const plan=normalizeRenderScheme(scheme!).renderPlan!;
  expect(plan.baseSchemeId).toBe(m.renderSchemeId);
  const sky=compileRuntimeHdriSky(plan);
  expect(sky.backgroundVisibility).toBe('visible');
  expect(sky.texture).toBe('farm-clouds-blue-4k-v8.png');
  await access('assets/hdri/'+sky.texture);
  expect(scheme?.settings).toMatchObject({
    sunColor:'#FECC7C',sunIntensity:7.01,hemisphereIntensity:3.98,exposure:1.05
  });
  expect(sky.exposure).toBe(1);
  expect(sky.saturation).toBe(1);
  expect(plan.modules.find(t=>t.id==='runtime.color-grade')?.params).toMatchObject({
    contrast:1.03,saturation:1.06,shadowLift:.02
  });
  expect(BUILTIN_RENDER_SCHEMES.find(t=>t.id==='render-manduck-daylight')?.settings.sunIntensity).toBe(3.32);
  expect(compileRuntimeUnderwater(plan).mode).toBe('clear');
  expect(m.box.colors.floor).toBe(build('露天剧场，指定夜间').box.colors.floor);
  expect(m.lighting.sunPosition).toEqual(fresh().lighting.sunPosition);
});

it('preserves late light, weather, authored style and historical scripts',()=>{
  for (const t of ['夏日夜市','落日演出','白雾中的湖泊','雨天的街角','夜间路灯','雪夜','晴天，保留天空盒','蓝调傍晚','night race','sunset','foggy afternoon']) {
    expect(build(t).renderSchemeId,t).toBeNull();
  }
  const prior=fresh();
  prior.renderSchemeId='render-custom';
  expect(build('晴天',prior).renderSchemeId).toBe(prior.renderSchemeId);
  const sun=fresh();sun.lighting.sunPosition=[7,13,16];
  expect(build('晴天',sun).renderSchemeId).toBeNull();
  expect(build('晴天',fresh(),true).renderSchemeId).toBeNull();
});
