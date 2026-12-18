import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { discoverMapCodeAssets, executeMapCodePlan } from '../src/server/mapCodePlanner';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { assetSpatialRole, withAssetSlots } from '../src/shared/mapAssetMetadata';
import { briefForLayout, designCards } from '../src/server/manduckBrief';

const design = {
  idea: '入口至吧台，走中庭或绕侧廊',
  zones: [
    ['start','入口',[0,8,16,4],0,[1,2,0],18],
    ['wing','侧廊',[7,0,6,8],0,[4,2,0],25],
    ['end','吧台',[0,-8,20,4],0,[2,3,0],25],
    ['void','中庭',[0,0,6,5],0,[0,0,0],0]
  ],
  routes: [['fast','fast','start','end',['void']],['side','hide','start','end',['wing']]],
  clear:['void'],watch:[-6,0,1]
};
const levelDesign = JSON.stringify(design);

it('runs named indoor routes on the room floor, without terrain painting',()=>{
  const map=createEmptyMap('室内','test',[26,9,22],'voxel','indoor',[26,9,22]);
  const result=executeMapCodePlan(`function plan(api){
    api.connect({id:'fast'});api.connect({id:'side'});
    api.foundation({position:[-9,0],width:2,depth:3,height:1});
  }`,map,[],{promptMode:'main',scope:'scene',levelDesign});
  expect(result.operations).toContainEqual({type:'reference.set',point:[0,0,8],yaw:0});
  expect(result.operations.map(o=>o.type)).not.toContain('terrain.surface');
  const lines=result.operations.flatMap(o=>o.type==='guide.upsert'?[o.guide.points]:[]);
  expect(lines).toEqual([[[0,8],[0,0],[0,-8]],[[0,8],[7,0],[0,-8]]]);
  expect(result.codePlan?.manduckReport?.routes.every(r=>r.linked)).toBe(true);
});
it('keeps hard references, warns about missing partners, and selects compact task knowledge',()=>{
  const plan=parseManduckPlan(levelDesign)!;
  expect(plan.clear).toEqual(['void']);
  expect(plan.routes[1].via).toEqual(['wing']);
  expect(parseManduckPlan(levelDesign.replace('["wing"]','["bad"]'))).toBeUndefined();
  expect(briefForLayout({...plan,routes:plan.routes.slice(0,1)},[26,9,22])).toContain('缺少');
  expect(designCards('indoor','plan',true)).toContain('I05');
  expect(designCards('outdoor','layout',false)).not.toContain('I05');
});
it('respects authored spatial roles and preserves them during library analysis',()=>{
  const asset={name:'工作台',libraryMetadata:{tags:['role-screen','slot:deck']}};
  expect(withAssetSlots(asset,['new'])).toContain('role-screen');
  expect(assetSpatialRole(asset)).toBe('structure');
  expect(assetSpatialRole({name:'围桌连凳'})).toBe('host');
  expect(assetSpatialRole({name:'木凳'})).toBe('seat');
  expect(assetSpatialRole({name:'工作台',tags:['role-screen']})).toBe('screen');
});

it('keeps explicit negative furnishing lists in indoor prompts without excusing positive requests', () => {
  const map = createEmptyMap('室内','test',[26,9,22],'voxel','indoor',[26,9,22]);
  const negative = '独立可进入的隔音舱。不生成门槛、地毯、家具、障碍物或封闭玻璃门。';
  const run = (prompt: string, name = '隔音舱', tags: string[] = []) => discoverMapCodeAssets(
    'function plan(api){ const a = api.requireAsset(' + JSON.stringify({key:'booth',name,prompt,tags}) +
    '); api.place({assetId:api.asset(a),position:[0,0,0]}); }', map, [], 2);
  expect(run(negative)[0].prompt).toContain(negative);
  for (const prompt of ['一块红地毯','不生成地毯，但添加墙纸。',negative+'铺上地毯。','不生成门槛、添加地毯。']) {
    expect(() => run(prompt)).toThrow(/indoor_map_code_forbidden_content/);
  }
  expect(() => run(negative,'地毯')).toThrow(/indoor_map_code_forbidden_content/);
  expect(() => run(negative,'隔音舱',['rug'])).toThrow(/indoor_map_code_forbidden_content/);
});
