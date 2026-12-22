import { expect, it, vi } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import * as model from '../src/server/modelApi';

const design = JSON.stringify({
  idea: '前厅与展台相望',
  zones: [
    ['front', '前厅', [-12, 0, 24, 20], 0, [8, 6, 1], 16],
    ['show', '展台', [12, 0, 24, 20], 0, [9, 6, 1], 17]
  ],
  watch: [0, 4, 9],
  routes: [
    ['rush', 'fast', 'front', 'show'],
    ['side', 'hide', 'front', 'show']
  ]
});
async function capture(scene: 'indoor' | 'outdoor', title: string, extra='') {
  const size: [number, number, number] = scene === 'indoor' ? [60, 13.5, 28.32] : [60, 16, 60];
  const m = createEmptyMap(title, 'test', size, 'voxel', scene, size);
  if (scene === 'outdoor') m.terrain.style = 'terrace';
  const mock = vi
    .spyOn(model, 'llmChat')
    .mockResolvedValueOnce(design)
    .mockResolvedValueOnce(`function plan(api){${extra} api.foundation({position:[-9,0],width:2,depth:3,height:1})}`);
  try {
    const result = await generateMapCodeSuggestion(title, m, [], {
      gameplayProfile: 'manduck',
      scope: 'scene',
      promptMode: 'main',
      revisionMode: 'first-pass',
      maxNewAssets: 0,
      objectsPer100m2: 7
    });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(result.draftFallback).toBeUndefined();
    const [plan, layout] = mock.mock.calls.map(([messages]) => messages.map((m) => m.content));
    return { planner: plan[0], data: JSON.parse(String(plan[1])), script: layout.join('\n'), result };
  } finally {
    mock.mockRestore();
  }
}
it('exposes rotated site relief on first drafts and skips obsolete calls without losing the draft',async()=>{
  const retired = "if (Object.keys(api).some(k=>k==='ramp'||k==='placeBetween')) throw Error('retired'); api.ramp({}); api.placeBetween({});";
  await capture('indoor','展厅',retired);
  await capture('outdoor','起伏草地',retired+`
    if (api.assetSpace("unknown").evidence!=="unavailable") throw Error('asset');
    const center=api.environmentSample([0,0]);
    const flat=api.environmentSample([28,0],{footprint:[10,2],rotationY:Math.PI/2});
    const beyond=api.environmentSample([28,0],{footprint:[10,2]});
    if (center.heightRange!==undefined || !flat.insideBounds || flat.heightRange!==0 ||
        beyond.insideBounds || beyond.heightRange!==null) throw Error('site');
  `);
});

it('retires ramps and spans from first-pass prompts, retains terrain probes and leaves the scale of seating to the activity',async()=>{
  const hall=await capture('indoor','观众围着开放舞台');
  expect(hall.script).toMatch(/自动.*宽梯/);
  expect(hall.script).not.toMatch(/api\.(ramp|placeBetween)\b|雪道和滑板/);
  expect(hall.script).not.toMatch(/face:[^\n]{0,40}count:20|宽3\.2×深1\.4/);
  expect(hall.script).toContain('模块数');
  const field=await capture('outdoor','平坦草原的定向赛');
  expect(field.script).not.toMatch(/api\.ramp\b|室内二楼已由程序配梯/);
  const gate=await capture('outdoor','山门前有一道迎宾大台阶');
  expect(gate.script).not.toMatch(/api\.(ramp\b|placeBetween)/);
  expect(gate.script).toContain('api.environmentSample');
  expect(gate.script).toContain('footprint:[');
  expect(gate.script).toContain('api.assetSpace(');
  expect(gate.script).not.toContain('田畦、候车长椅');
  expect(hall.script).toContain('疏密');
  const no=await capture('outdoor','不要楼梯的山门');
  expect(no.script).not.toContain('api.ramp(');
  expect((await capture('indoor','沿折线拼接两端的柜台')).script).not.toContain('api.placeBetween(');
  expect(hall.script).toContain('只描述物件本身');
});

it('allocates density once, ties growth to terrain, and bounds an authored sports space', async () => {
  const { planner, data, script, result } = await capture('outdoor', '高山滑雪场与木屋集市');
  expect(data.outdoorDensityPer100UsableM2).toBe(7);
  expect(data.minimumInstances).toBeUndefined();
  expect(planner).toContain('雪坡');
  expect(script).toContain('pattern:"grove"');
  expect(script).toContain('pattern:"street"');
  expect(script).not.toMatch(/Compose one focal landmark|api\.urbanLayout|urban morphology contract/);
  expect(script).not.toContain('api.placeBetween');
  expect(script).not.toMatch(/function placeTier|api\.bounds\b|api\.furnish\(/);
  expect(script).toContain('api.seed');
  expect(script).toContain('api.gates(');
  expect(script).toContain('{kind:"run",id:"west",ski:"cruise",points:');
  expect(script).not.toContain('width 是净宽');
  expect(script).not.toMatch(
    /use the remaining budget|one third model footprint|Vary spacing, rotation|Occupy both edges/
  );
  expect(result.codePlan?.density?.per100m2).toBe(7);
});
it('keeps farm-scale water, planting rows, actual sizes and room to switch disguises', async () => {
  const { planner, script } = await capture('outdoor', '丰收农庄和鸭塘');
  expect(planner).toContain('水面');
  expect(planner).toContain('宽面');
  expect(script).toContain('carry-under');
  expect(planner).toContain('相邻');
  expect(script).toContain('轮廓不同');
  expect(script).toContain('同一候选池');
  expect(script).toContain('api.nest(');
  expect(script).not.toContain('api.hang(');
  expect(script).toContain('pattern:"field"');
  expect(script).toContain('38–45%');
  expect(script).toContain('变身');
  expect(script).not.toContain('api.gates(');
});
it('looks at the furnished floor, not a second mandatory quota for the upper storey', async () => {
  const { planner, data, script, result } = await capture('indoor', '古物修复中心');
  expect(planner).toContain('12–18%');
  expect(data.minimumInstances).toBeUndefined();
  expect(data.referenceInstancesPer100m2).toBe(7);
  expect(script).not.toMatch(
    /Place at least 119|25–35%|every mezzanine|many small host-related details|pattern:"grove"|pattern:"street"/
  );
  expect(script).toContain('地毯');
  expect(planner).toContain('独立道具');
  expect(script).toContain('where:"beside"');
  expect(script).toContain('bay=深湾蓝釉');
  expect(script).toContain('api.wallFrame(');
  expect(script).toContain('自然采光');
  expect(script).toContain('夹层下');
  expect(script).not.toContain('医院专用');
  expect(script).not.toMatch(/马桶|厕所/);
  expect(script).toContain('api.compose(');
  expect(script).not.toMatch(/api\.compose\(\[\{zone:[^\n]+pattern:"island"|api\.room\b|api\.furnish\(/);
  expect(script).toContain('交接面');
  expect(script).toContain('stall');
  expect(script).not.toMatch(/pattern:"(?:stall|wall|island)"/);
  expect(script).toContain('交付');
  expect(planner).toContain('局部回路');
  expect(planner).not.toContain('不必配楼梯');
  expect(script).toContain('front:51');
  expect(script).toContain('show:56');
  expect(planner).toContain('多排多列');
  expect(script).toContain('series:true');
  expect(script).toContain('arc:true');
  expect(script).toContain('扇形');
  expect(script).toContain('留给变身');
  expect(script).not.toMatch(/api\.(move|removeObject|noChange|random|placeRelative)\b|one readable focal relationship|around a recognizable open hall/);
  expect(script).toContain('api.assetSpace(');
  expect(script).toContain('api.roomPoint');
  expect(script).toContain('api.hang(');
  expect(script).toContain('api.nest(');
  expect(script).not.toMatch(/每区.*6–10款|每个活动区建议使用的不同模型数/);
  expect(result.codePlan?.density?.per100m2).toBe(7);
});
