import { expect, it, vi } from 'vitest';
import { drawSketch, sceneStudy } from '../scripts/manduckSceneStudy';
import { createEmptyMap } from '../src/shared/map';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { manduckSceneLibrary } from '../src/server/manduckLibrary';
import * as model from '../src/server/modelApi';

const room = () => createEmptyMap('陈列厅','study',[40,12,24],'voxel','indoor',[40,12,24]);

it('measures sketch literals without running code, preserving overlap and boundary warnings',()=>{
  const result = drawSketch([
    '入口看向哪里？',
    'box("hall",[1,2,0],[4,4,2])',
    'box("a",[1,3,0],[1,1,1]);',
    'box("high",[1,13,0],[1,1,1])',
    'line("path",[[0,0],[3,4],[6,0]])',
    'line("bad", (()=>[[0,0],[1,0]])())'
  ].join('\n'),[40,12,24]);
  expect(result.boxes[0].min).toEqual([-1,0,-1]);
  expect(result.lines.map(l=>l.length)).toEqual([10]);
  expect(result.issues).toHaveLength(3);
  expect(drawSketch('无草图',[10,10,10]).issues).toContain('未取得可计算的白盒');
});

it('retains the original arm and adds only a literal sketch and its measured handoff to C',()=>{
  const map=room(), brief='box("hall",[1,2,0],[4,4,2])', capture=vi.fn();
  expect(sceneStudy('A',map,'展厅',capture)).toEqual({});
  const b=sceneStudy('B',map,'展厅',capture), c=sceneStudy('C',map,'展厅',capture);
  const normal=b.layout!(brief,'stock');
  expect(capture).not.toHaveBeenCalled();
  const sketch=c.layout!(brief,'stock');
  expect(sketch[0]).toBe(normal[0]);
  expect(sketch[1].startsWith(normal[1])).toBe(true);
  expect(sketch[1]).toContain('"min":[-1,0,-1]');
  expect(capture).toHaveBeenCalledTimes(1);
});

it('runs a free program against real placed bounds and composes without structured planning in two calls',async()=>{
  const map=room();
  const stock=manduckSceneLibrary().filter(a=>a.id.startsWith('asset-8417cc98-'));
  expect(stock.length).toBeGreaterThan(0);
  const code='function plan(api){const assetId='+JSON.stringify(stock[0].id)+
    '; const p=api.place({assetId,position:[12,0,0]});const b=api.inspect(p);'+
    'for(let i=0;i<140;i++)api.inspect(p);if(!b || b.size[0]<=0 || b.min[0]>=12 || api.inspect("missing")!==null)throw Error("bounds");'+
    'api.area("group",[-6,0,19,18]);api.compose([{zone:"group",pattern:"island",items:[assetId],count:2}]);}';
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('让访客围着桌子交流').mockResolvedValueOnce(code);
  try{
    const s=await generateMapCodeSuggestion('书桌',map,stock,{gameplayProfile:'manduck',scope:'scene',
      promptMode:'main',mode:'generate',revisionMode:'first-pass',maxNewAssets:0,reuseExistingAssets:true,
      spatialPolicy:'diagnose',sceneStudy:sceneStudy('B',map,'书桌',vi.fn())});
    expect(chat).toHaveBeenCalledTimes(2);
    expect(s.codePlan?.code).toBe(code);
    expect(s.codePlan?.functions).toEqual(expect.arrayContaining(['place','area','inspect','compose']));
    expect(s.codePlan?.placementCount).toBeGreaterThan(1);
    const placed=s.operations.flatMap(o=>o.type==='object.add' && o.object.transform?.position ? [o.object.transform.position[0]] : []);
    expect(placed.some(x=>x>10)).toBe(true);
    expect(placed.some(x=>x<4)).toBe(true);
    expect(map.objects).toHaveLength(0);
  } finally {chat.mockRestore();}
},20000);
