import { expect, it } from 'vitest';
import { renderMapCodePlanSummary, renderMapCodePlanApproval } from '../src/client/mapCompositionPanel';
import { manduckDraftMap, renderManduckRoutes, walkRouteNotices } from '../src/client/manduckRouteView';
import { createEmptyMap } from '../src/shared/map';
import type { ManduckPlanReport } from '../src/shared/manduckPlan';
import type { MapAiSuggestion } from '../src/shared/mapOperations';

function fixture() {
  const routes = [
    { id: 'fast', from: 'a', to: 'b', kind: 'fast' },
    { id: 'long', from: 'a', to: 'b', kind: 'hide' },
    { id: 'cut', from: 'b', to: 'a', kind: 'cut' }
  ];
  const report = {
    zones: [], findings: [], routes,
    circulation: {
      size: [24, 18],
      zones: ['a','b'].map((id,i)=>({id,name:i?'西门':'<起点>',x:i*8,z:0,y:0,width:4,depth:5})),
      watch: {at:[2,0,4],valid:true},
      routes: routes.map(({id},i)=>({id,state:'candidate', planned:[[0,0,0],[8,0,0]],
        path:[[0,0,0],[4,1,3],[8,0,0]],visible:[false,true,true],length:10+i,exposed:i?0.8:0.4})),
      comparisons: [{fast:'fast',hide:'long',sameEnds:true,inverted:true}]
    }
  } as unknown as ManduckPlanReport;
  return report;
}

it('exposes the route viewer in both approval and preview, leaving legacy summaries readable',()=>{
  const suggestion: MapAiSuggestion = {summary:'',operations:[],generatedAssets:[],renderPromptSuggestions:[],
    codePlan:{code:'',placementCount:0,functions:[],manduckReport:fixture()}};
  expect(renderMapCodePlanApproval(suggestion)).toContain('data-manduck-routes');
  expect(renderMapCodePlanSummary(suggestion)).toContain('查看动线');
  delete suggestion.codePlan!.manduckReport;
  expect(renderMapCodePlanSummary(suggestion)).not.toContain('data-manduck-routes');
});

it('only tints ocean below sea level and retains closed lake outlines', () => {
  const base = createEmptyMap('海岛', 'test', [24, 12, 18]);
  base.waterBodies = [{id:'sea',name:'海',type:'ocean',level:0,depth:1,width:1,
    points:[[-12,-9],[12,-9],[12,9],[-12,9]]}];
  base.terrain.heights.fill(1);
  expect(renderManduckRoutes(fixture(), base)).not.toContain('#1d4e68');
  const n=base.terrain.resolutionX;
  base.terrain.heights=base.terrain.heights.map((_,i)=>i%n<n/2?-1:1);
  base.waterBodies.push({id:'pool',name:'池',type:'lake',level:1.1,depth:1,width:1,
    points:[[1,1],[2,1],[2,2],[1,2]]});
  const html=renderManduckRoutes(fixture(),base);
  expect(html).toMatch(/<path [^>]*fill="#1d4e68"/);
  expect(html).toMatch(/<polygon [^>]*fill="#1d4e68"/);
  expect(html.match(/fill="#1d4e68"/g)).toHaveLength(2);
});

it('compares the same direction, highlights inversions and escapes zone labels',()=>{
  const html = renderManduckRoutes(fixture());
  expect(html).toContain('&lt;起点&gt; → 西门');
  expect(html).not.toContain('<起点>');
  expect(html).toContain('绕行线更容易被看到');
  expect(html).toContain('40%');
  expect(html.match(/data-route-index=/g)).toHaveLength(2);
  expect(renderManduckRoutes(fixture(),undefined,1)).toContain('拦截');
});

it('marks missing evidence, first obstacles and invalid eyes without invented percentages',()=>{
  const r=fixture(), c=r.circulation!;
  c.watch={at:[1,9,1],valid:false,reason:'悬空'};
  c.routes[0].issue={at:[2,0,2],reason:'<通道狭窄>'};
  c.routes[0].state='unknown';
  const html=renderManduckRoutes(r);
  expect(html).toContain('悬空');
  expect(html).toContain('&lt;通道狭窄&gt;');
  expect(html).toContain('待核实');
  expect(html).not.toContain('40%');
  expect(html).not.toContain('绕行线更容易被看到');
});

it('separates elevations and names mandatory indoor passages without asserting equivalent endpoints',()=>{
  const report = fixture();
  report.routes[0].via = ['landing'];
  const c = report.circulation!;
  c.zones.push({id:'landing', name:'夹层楼梯', x:3,y:3,z:1,width:4,depth:3});
  c.routes[0].path[2][1]=3;
  c.comparisons[0].sameEnds=false;
  const html = renderManduckRoutes(report);
  expect(html).toContain('必经　夹层楼梯');
  expect(html).toContain('候选标高　0 米 → 3 米');
  expect(html).toContain('端点不同');
  expect(html).not.toContain('绕行线更容易被看到');
  expect(renderManduckRoutes(report,undefined,1)).toContain('未计这段接近路程');
});

it('draws provisional object footprints from the complete draft without editing the author map',()=>{
  const base = createEmptyMap('草图', 'test', [24, 12, 18]);
  const suggestion: MapAiSuggestion = {
    summary:'', generatedAssets:[], renderPromptSuggestions:[],
    codePlan:{code:'',placementCount:1,functions:[],assetRequirements:[
      {key:'desk',name:'桌子',variants:1,dimensions:[3,1,1.5]}
    ]},
    operations:[{type:'object.add',object:{id:'desk-1',name:'桌子',assetId:'code-asset://desk/0'}}]
  };
  const draft = manduckDraftMap(base,suggestion);
  expect(draft.objects[0].transform.size).toEqual([3,1,1.5]);
  expect(base.objects).toHaveLength(0);
  expect(renderManduckRoutes(fixture(), draft, 0, -1, true, '灰盒规划')).toContain('占位尺寸');
  expect(renderManduckRoutes(fixture(), draft)).not.toContain('占位尺寸');
  expect(renderMapCodePlanApproval(suggestion)).toContain('放弃并修改提示词');
  expect(renderMapCodePlanApproval(suggestion)).toContain('重新规划');
});

it('keeps interception separate and identifies authored guides excluded from the route comparison', () => {
  const m = createEmptyMap('地图','test',[24,10,18]);
  m.guides.push({id:'side',name:'桥下<侧线>',points:[[0,0],[3,0]],width:1,closed:false,curve:'polyline',tags:['route']});
  const r = fixture();
  r.routes[2].from='a'; r.routes[2].to='b';
  const html = renderManduckRoutes(r,m);
  expect(html).toContain('自由选点');
  expect(html.match(/data-route-index=/g)).toHaveLength(2);
  expect(html).toContain('拦截');
  expect(html).toContain('未评');
  expect(html).toContain('side');
  expect(html).not.toContain('<侧线>');
});

it('marks candidate-only shared climbs on the map alongside independently measured gaps',()=>{
  const routes=Array.from({length:4},()=>({path:[],length:10}));
  const signs=walkRouteNotices({state:'candidate',routes,sharedFlight:{kind:'ramp',at:[3,1,4]},
    bottleneck:{at:[1,0,1],centreSpan:1.2}},p=>p[0]+','+p[2]);
  expect(signs.markers).toContain('translate(3,4)');
  expect(signs.markers).toContain('translate(1,1)');
  expect(signs.legend).toContain('↕ 共用坡道');
  expect(signs.notes).toContain('这 4 条候选都经过同一段坡道');
  expect(signs.notes).toContain('可能还有其他跨层通道');
  expect(signs.notes).toContain('采样截面');
  expect(walkRouteNotices(undefined,()=> '').markers).toBe('');
});
