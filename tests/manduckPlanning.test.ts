import { expect, it, vi } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { runMapAgent } from '../src/server/mapAi';

const brief = '麦仓与晾晒架错位围合，田埂回到入口，木箱成组供伪装。';
const code = `function plan(api) {
  const box=api.requireAsset({key:'box',name:'木箱',role:'environment',dimensions:[1,1,1],prompt:'wood crate'});
  api.cluster({center:[0,2],radius:4,passage:1,formation:'cluster',
    items:Array.from({length:3},()=>({assetId:api.asset(box),dimensions:[1,1,1]}))});
}`;
function setup() {
  const map = createEmptyMap('农庄', 'test-farm', [60, 16, 60]);
  const calls: { messages: { content: string }[]; maxTokens: number }[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    return Response.json({ ok: true, content: body.messages[0].content.includes('关卡策划。只写') ? brief : code });
  };
  const options = {
    gameplayProfile: 'manduck' as const,
    sceneAgent: true,
    codePromptMode: 'main' as const,
    discoveryOnly: true,
    codeRevisionMode: 'repair' as const,
    createAsset: vi.fn(),
    fetchImpl
  };
  return { map, calls, options };
}

it.each(['indoor', 'outdoor'] as const)(
  'plans a single %s level before code and reuses it after approval',
  async (sceneMode) => {
    const { calls, options } = setup();
    const map = createEmptyMap('丰收日', 'draft', [26, 5.2, 18], 'voxel', sceneMode);
    const draft = await runMapAgent('丰收日', map, [], options);
    expect(calls).toHaveLength(2);
    expect(calls[0].maxTokens).toBeLessThanOrEqual(1200);
    expect(calls[0].messages[1].content).toContain('丰收日');
    expect(calls[0].messages[1].content).toContain(sceneMode);
    expect(calls[1].messages[1].content).toContain(brief);
    const layout=calls[1].messages.map(m=>m.content).join('');
    const concept = calls[0].messages.map(m=>m.content).join('');
    for (const prompt of [concept,layout]) {
      expect(prompt).toContain('多个活动中心');
      expect(prompt).not.toMatch(/主墙只做一个视觉中心|一个围观焦点|正前方能看清主角|入口看见一个有辨识度的主轮廓/);
    }
    expect(concept).not.toContain('各活动有自己的招牌');
    expect(layout).toContain('主角连同背景');
    expect(concept).toContain('扇形');
    // A legacy prose brief has no zone IDs to aim at.
    expect(layout).not.toContain('arc:true');
    expect(layout.includes('主墙')).toBe(sceneMode==='indoor');
    expect(layout.includes('闭合门扇')).toBe(sceneMode==='indoor');
    expect(calls[1].messages[0].content).toContain('api.cluster');
    expect(draft.codePlan?.levelDesign).toBe(brief);
    expect(draft.codePlan?.gameplayReview).toBeTruthy();
    expect(options.createAsset).not.toHaveBeenCalled();
    options.createAsset.mockImplementation(async (request) => ({
      id: request.tags?.includes('manduck-perimeter') ? 'asset-wall' : 'asset-box',
      name: request.name,
      prompt: 'wood crate',
      tags: [],
      mode: 'voxel',
      createdAt: 1,
      updatedAt: 1,
      modelJson: {},
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 0, candidateCount: 0, fallbackUsed: true }
    }));
    const replay = await runMapAgent('丰收日', map, [], {
      ...options,
      discoveryOnly: false,
      approvedCode: draft.codePlan!.code,
      levelDesign: draft.codePlan!.levelDesign
    });
    expect(replay.codePlan?.levelDesign).toBe(brief);
    expect(replay.codePlan?.gameplayReview).toContain('3 件');
    expect(
      replay.operations.filter((op) => op.type === 'object.add' && op.object.assetId === 'asset-box')
    ).toHaveLength(3);
    expect(calls).toHaveLength(2);
    expect(options.createAsset).toHaveBeenCalledTimes(sceneMode === 'outdoor' ? 2 : 1);
    expect(replay.operations.filter((op) => op.type === 'perimeter.set')).toHaveLength(sceneMode === 'outdoor' ? 1 : 0);
    expect(replay.codePlan?.placementCount).toBe(3);
  }
);

it('keeps activity landmarks and optional wall dressing without a repeated focal wall recipe', async()=>{
  const { calls, options }=setup();
  const map=createEmptyMap('修车厂','yard',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const plan=JSON.stringify({idea:'检修与试跑错开',zones:[
    ['front','拆件',[-14,0,28,26],0,[4,4,1],16],['back','试车',[14,0,28,26],0,[2,4,1],12]
  ],routes:[['r','fast','front','back',[]],['s','hide','front','back',[]]],watch:[0,0,5]});
  const capture:typeof fetch=async(url,init)=>{
    const res=await options.fetchImpl(url,init);
    return calls.length===1 ? Response.json({ok:true,content:plan}) : res;
  };
  await runMapAgent('两道工序的修车厂',map,[],{...options,fetchImpl:capture,codeRevisionMode:'first-pass'});
  expect(calls).toHaveLength(2);
  const layout=calls[1].messages.map(m=>m.content).join('');
  expect(layout).toContain('api.hang(');
  expect(layout).toContain('wall-mounted');
  expect(layout).not.toMatch(/主墙的1\/4|宽幅挂件|api\.hang\(\{[^}]*count:\d/);
  expect(layout).toContain('第一段快线');
  expect(layout).toContain('可留白');
});

it.each(['generic', 'manduck'] as const)(
  'allows %s independently of first-pass without building an extra perimeter',
  async (gameplayProfile) => {
    const { map, calls, options } = setup();
    const draft = await runMapAgent('丰收日', map, [], { ...options, gameplayProfile, codeRevisionMode: 'first-pass' });
    expect(calls).toHaveLength(gameplayProfile === 'manduck' ? 2 : 1);
    expect(draft.codePlan?.levelDesign).toBe(gameplayProfile === 'manduck' ? brief : undefined);
    expect(calls.at(-1)!.messages[1].content).not.toContain('thematic fence');
    expect(options.createAsset).not.toHaveBeenCalled();
  }
);
it.each([4, 8, 16])(
  'passes the %i-player brief to both calls without another planning request',
  async (playerCount) => {
    const { map, calls, options } = setup();
    await runMapAgent('丰收日', map, [], { ...options, playerCount });
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[0].messages[1].content).players).toBe(playerCount);
    const layout=calls[1].messages.map((m) => m.content).join('');
    expect(layout).toContain(playerCount + ' 人局');
    expect(layout).toContain('眼高');
    expect(layout).toContain('实心遮挡');
    expect(layout).toContain('低桌');
    expect(layout.includes('分散在至少三个活动区')).toBe(playerCount===16);
  }
);
