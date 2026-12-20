import {expect,it} from 'vitest';
import {buildMapCodePlannerSystemPrompt,executeMapCodePlan} from '../src/server/mapCodePlanner';
import {createEmptyMap,createMapObject,type MapAsset,type MapWaterBody} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {manduckTerrainBrief} from '../src/server/manduckTerrain';
import {reviewManduckWaterAndSnow} from '../src/server/manduckTerrainCheck';

function lake(width=16, center=0,depth=13) {
  const map=createEmptyMap('trial','test',[60,16,60]);
  map.spawnPoints=[[-22,0,18]];
  const water:MapWaterBody={id:'lake',name:'lake',type:'lake',width:2,depth:1.5,level:.2,shorelineSmoothness:0,shorelineIrregularity:0,
    points:[[center-width/2,-depth/2],[center+width/2,-depth/2],[center+width/2,depth/2],[center-width/2,depth/2]]};
  return applyMapOperations(map,[{type:'water.add',water}]);
}
function moored(width=16,x=-2) {
  const map=lake(width);
  const ship=createMapObject('木船','boat'); ship.heightMode='fixed';ship.transform.position=[x,.05,0];
  map.assets=[{id:'boat',name:'木船',modelJson:{nodes:[{id:'hull',transform:{pos:[0,.15,0]},
    mesh:{type:'box',params:{width:3,height:.3,depth:7}}}]}} as MapAsset];
  map.objects=[ship];return map;
}

it('reserves space early in both passes only when the water has a purpose',()=>{
  const m=lake();
  for(const stage of ['plan','layout'] as const){
    expect(manduckTerrainBrief(m,'丰收农庄，湖泊与田地',stage)).toContain('5–7%');
    expect(manduckTerrainBrief(m,'河岸陶窑村，乌篷船',stage)).toContain('并排');
    expect(manduckTerrainBrief(m,'山顶雪道',stage)).not.toContain('并排双船');
  }
});


it('shows the variable cross-section in the main tool the planner actually receives and preserves the specified widths',()=>{
  const map=createEmptyMap('山口','test',[60,16,60]);
  const prompt=buildMapCodePlannerSystemPrompt(map,[],0,20,'scene','generate','',[],'main',true);
  const raw="function plan(api){api.water('inlet',{type:'river',points:[[-8,-30],[-5,-14],[1,4],[4,30]],width:6,widths:[5,6,11,5],level:.5,depth:1.7})}";
  const result=executeMapCodePlan(raw,map,[],{scope:'scene',promptMode:'main',legacyApis:false,requestMode:'generate',manduckIntent:'自然水域',spatialPolicy:'diagnose'});
  const river=applyMapOperations(map,result.operations).waterBodies[0];
  expect(river.widths).toEqual([5,6,11,5]);
  expect(prompt).toMatch(/api\.water\(id,[^)]*widths\?/);
  expect(prompt).toContain('one width per point');
});
it('scales passing space locally and lets specific geometry requests win',()=>{
  const map=createEmptyMap('任意题材','test',[60,16,60]);
  for(const stage of ['plan','layout'] as const){
    const guidance=manduckTerrainBrief(map,'河岸木作坊，运木船',stage);
    expect(guidance).toContain('局部');
    expect(guidance).toContain('按用户');
    expect(manduckTerrainBrief(map,'雪场',stage)).not.toContain('船位');
  }
  expect(manduckTerrainBrief(map,'河岸木作坊','plan')).not.toContain('widths');
  expect(manduckTerrainBrief(map,'河岸木作坊','layout')).toContain('widths');
});

it('uses the main farm pond footprint and reports a pinched shore without moving anything',()=>{
  const m=lake(8,-25.6),before=structuredClone(m);
  const result=reviewManduckWaterAndSnow(m,'湖边农场');
  expect(result.warnings.join(' ')).toMatch(/湖面.*%/);
  expect(result.warnings.join(' ')).toContain('岸');
  expect(result.operations).toEqual([]);expect(m).toEqual(before);
  expect(reviewManduckWaterAndSnow(lake(),'农庄湖泊').warnings).toEqual([]);
  expect(reviewManduckWaterAndSnow(m,'比赛专用水池').warnings.join(' ')).not.toContain('5–7%');
});

it('checks an explicitly floated object even when its display name carries no vessel hint',()=>{
  const map=moored(12);
  map.objects[0].name='晴岚号';
  map.assets![0].name='晴岚号';
  expect(reviewManduckWaterAndSnow(map).berths).toEqual([]);
  const result=reviewManduckWaterAndSnow(map,'',new Set([map.objects[0].id]));
  expect(result.berths).toHaveLength(1);
  expect(result.berths[0].candidate).toBeDefined();
});

it('checks the actual scaled hull, spare berth and obstacles, with no phantom second vessel',()=>{
  const m=moored(12);
  const report=reviewManduckWaterAndSnow(m,'码头与木船');
  expect(report.berths[0].width).toBeCloseTo(3);
  expect(report.berths[0].length).toBeCloseTo(7);
  expect(report.berths[0].candidate).toBeDefined();
  expect(m.objects).toHaveLength(1);
  m.objects[0].transform.scale[0]=1.8;
  const large=reviewManduckWaterAndSnow(m,'码头与木船');
  expect(large.berths[0].width).toBeCloseTo(5.4);
  expect(large.berths[0].candidate).toBeUndefined();
  expect(large.warnings.join(' ')).toContain('船位');
  const blocked=moored(12);
  const crate=createMapObject('箱子');crate.heightMode='fixed';crate.transform.position=[2,.1,0];crate.transform.size=[3,2,7];
  blocked.objects.push(crate);
  expect(reviewManduckWaterAndSnow(blocked,'码头').berths[0].candidate).toBeUndefined();
});

it('does not use fallback bounds as a real ship or count a toy, does not modify a river at the boundary',()=>{
  const m=moored();m.assets=[];
  expect(reviewManduckWaterAndSnow(m,'码头').berths[0].candidate).toBeUndefined();
  m.objects[0].name='木船玩具';
  expect(reviewManduckWaterAndSnow(m,'码头').berths).toEqual([]);
  m.waterBodies[0]={...m.waterBodies[0],type:'river',width:8,points:[[-26,-30],[-26,0],[-26,30]]};
  const report=reviewManduckWaterAndSnow(m,'河岸陶窑村');expect(report.warnings.join(' ')).toContain('河道');
  expect(report.operations).toEqual([]);
  m.waterBodies[0].points=[[-8,-30],[-5,0],[-3,30]];
  expect(reviewManduckWaterAndSnow(m,'河岸陶窑村').warnings).toEqual([]);
  m.sceneMode='indoor';
  expect(reviewManduckWaterAndSnow(m,'河岸陶窑村').warnings).toEqual([]);
});
it('describes voluntary activity markers on a natural ski surface, without asking for a fixed run count',()=>{
  const m=createEmptyMap('trial','test',[60,16,60]);m.terrain.style='terrace';
  const plan=manduckTerrainBrief(m,'山顶滑雪节','plan'),layout=manduckTerrainBrief(m,'山顶滑雪节','layout');
  expect(plan).toContain('宽缓');
  expect(plan).toContain('林隙');
  expect(layout).toContain('ski:"cruise"');
  expect(layout).toContain('api.gates');
  expect(layout).toContain('不自动');
  expect(manduckTerrainBrief(m,'山间公园')).not.toContain('api.gates');
});
