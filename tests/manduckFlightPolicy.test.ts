import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { executeMapCodePlan, generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';

const deck="api.foundation({name:'回廊',position:[0,3,4],support:'deck',width:10,depth:4,top:'level'});";
const stair="api.ramp({name:'机械直梯',from:[0,0,-5],to:[0,3,2],stairs:true});";
function run(scene:'outdoor'|'indoor',prompt?:string,code=stair,legacy=false) {
  const map=scene==='outdoor'?createEmptyMap('高坡','t',[60,16,60]):
    createEmptyMap('展馆','t',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  const result=executeMapCodePlan('function plan(api){'+deck+code+'}',map,[],{
    mode:'final',scope:'scene',requestMode:'generate',promptMode:'main',legacyApis:legacy,manduckIntent:prompt,
    spatialPolicy:'diagnose'
  });
  const out=applyMapOperations(map,result.operations);
  expect(out.objects.some(o=>o.foundation?.top==='level')).toBe(true);
  return { flights:out.objects.filter(o=>o.foundation && o.foundation.top!=='level'),result };
}
it.each(['indoor','outdoor'] as const)('omits automatic stairs, ramps and sloped slabs on new manduck %s maps',scene=>{
  const {flights,result}=run(scene,'两层空间，留出净空',stair+
    "api.ramp({from:[3,0,-5],to:[3,3,2]});api.foundation({name:'绕过工具的板',top:'slope',position:[-3,1,-2],width:2,depth:6});");
  expect(flights).toHaveLength(0);
  expect(JSON.stringify(result.diagnostics)).toContain('跳跃');
});
it('keeps explicit stairs and opt-out, legacy and non-gameplay modes distinct',()=>{
  expect(run('indoor','茶楼入口有楼梯').flights).toHaveLength(1);
  expect(run('outdoor','不要楼梯').flights).toHaveLength(0);
  expect(run('indoor').flights).toHaveLength(1);
  expect(run('indoor','无楼梯',stair,true).flights).toHaveLength(1);
});
it('describes a missing walking link separately from flight access on a new Manduck map', () => {
  const diagnostics = (prompt?:string) => run('outdoor',prompt,'').result.diagnostics
    ?.find(d=>d.code==='foundation.unreachable');
  const note = diagnostics('普通二层');
  expect(note?.message).toContain('步行');
  expect(note?.message).toContain('振翅');
  expect(note?.repaired).toBe(false);
  expect(diagnostics()?.message).not.toContain('振翅');
});
it('permits one architectural stair with a named identity and no negative creator instruction',()=>{
  const grand=stair.replace("name:'机械直梯'","name:'歌剧院迎宾大阶梯',purpose:'landmark'");
  expect(run('indoor','歌剧院',grand+grand).flights).toHaveLength(1);
  expect(run('indoor','歌剧院，不设楼梯',grand).flights).toHaveLength(0);
});

it.each(['indoor','outdoor'] as const)('gives both %s passes the same airborne mobility contract and keeps ordinary requests unchanged',async scene=>{
  const map=scene==='outdoor'?createEmptyMap('农庄','t',[60,16,60]):createEmptyMap('酿酒厅','t',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  if(scene==='outdoor')map.terrain.style='terrace';
  const calls:string[]=[];
  const fetchImpl:typeof fetch=async(_url,init)=>{
    const {messages}=JSON.parse(String(init?.body));
    calls.push(messages.map((m:{content:string})=>m.content).join('\n'));
    return Response.json({ok:true,content:calls.length===1
      ? '{"idea":"地标","zones":[["a","广场",[-10,0,20,20],0,[7,8,1],28],["b","高台",[10,0,20,20],3,[6,9,1],25]],"routes":[["rush","fast","a","b",[]]],"watch":[10,3,0],"clear":[]}'
      : 'function plan(api){'+deck+stair+'}'});
  };
  const result=await generateMapCodeSuggestion('高台上下可追逃',map,[],{
    mode:'generate',scope:'scene',promptMode:'main',gameplayProfile:'manduck',
    revisionMode:'first-pass',maxNewAssets:0,fetchImpl
  });
  expect(calls).toHaveLength(2);
  for(const input of calls){
    expect(input).toContain('连续振翅');
    expect(input).not.toMatch(/stair from the level below|with walkable ramps|never rely on a jump|every stair|1.9 m run|坡道每升|主通道能步行|写明坡梯|先做地形、楼梯|步行上、步行下|along every deck edge/);
  }
  expect(applyMapOperations(map,result.operations).objects.some(o=>o.foundation?.top==='steps')).toBe(false);
  expect(result.codePlan?.repairAttempts).toBe(0);
});
