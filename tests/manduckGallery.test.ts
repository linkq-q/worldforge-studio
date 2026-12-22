import {expect,it} from 'vitest';
import {createEmptyMap,type MapRoom} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {pointInPolygon} from '../src/shared/mapLayout';
import {polygonArea,roomContainsPoint} from '../src/shared/roomOutline';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';
import {indoorStudy,siteStudy,planCards} from '../src/server/manduckBrief';
import {galleryPlate,galleryGuide} from '../src/server/manduckGallery';
import type {ManduckPlan,ManduckZone} from '../src/shared/manduckPlan';

const size:[number,number,number]=[60,13.5,28.32];
const map=createEmptyMap('茶楼','test',size,'voxel','indoor',size);
const room:MapRoom={...map.room!,wallThickness:.16};
const wing:ManduckZone={id:'wing',name:'听书阁',x:0,y:4,z:-8,width:32,depth:12.32,cover:.22,target:[8,6,0]};
const hall:ManduckZone={...wing,id:'hall',name:'说书台',y:0,x:4,z:5};
const plan:ManduckPlan={idea:'临窗听书',zones:[wing,hall],watch:[-13,4,-10],routes:[],ignoredRoutes:[]};
const arc={zone:'wing',form:'U' as const,openTo:'hall'};
function plate(overrides:Partial<ManduckPlan>={}, shell=room, input:Parameters<typeof galleryPlate>[2]=arc){
  const data=galleryPlate(shell,{...plan,...overrides},input);
  if('issue' in data) throw new Error(data.issue);
  return data.points.map(([x,z]):[number,number]=>[x+data.position[0],z+data.position[2]]);
}
it('points the real open bay at the lower activity and leaves its flanks on the upper floor',()=>{
  const points=plate();
  expect(points.length).toBe(8);
  expect(pointInPolygon(4,-3,points)).toBe(false);
  expect(pointInPolygon(-13,-3,points)).toBe(true);
  expect(pointInPolygon(13,-3,points)).toBe(true);
  expect(pointInPolygon(0,-11,points)).toBe(true);
  expect(polygonArea(points)).toBeLessThan(wing.width*wing.depth);
  expect(polygonArea(points)).toBeGreaterThan(wing.width*wing.depth*.58);
});
it('rotates an L-shaped footprint with the viewing direction, keeping the reentrant bay empty',()=>{
  const turn=(z:ManduckZone)=>({...z,x:z.z,z:z.x,width:z.depth,depth:Math.min(z.width,26)});
  const p=plate({zones:[turn(wing),turn(hall)],watch:[-12,4,-10]},room,{...arc,form:'L'});
  expect(p).toHaveLength(6);
  expect(pointInPolygon(-3,9,p)).toBe(false);
  expect(pointInPolygon(-3,-10,p)).toBe(true);
  expect(pointInPolygon(-11,9,p)).toBe(true);
});
it('keeps an upper observation point in the deck and clips the floor to an offset cut room',()=>{
  const shell:MapRoom={...room,position:[5,1,-1],cuts:[{corner:'nw',kind:'notch',x:8,z:4},{corner:'ne',kind:'chamfer',x:6,z:4}]};
  const points=plate({zones:[{...wing,x:-10,z:-8.5,width:30},hall],watch:[-11,4,-10]},shell);
  expect(points.every(([x,z])=>roomContainsPoint(shell,x,z))).toBe(true);
  expect(pointInPolygon(-11,-10,points)).toBe(true);
  const shifted=plate({watch:[1,4,-5]});
  for(const x of [.5,1,1.5])for(const z of [-5.5,-5,-4.5])expect(pointInPolygon(x,z,shifted)).toBe(true);
});
it('keeps the original watch position on an L even if a wall cut offsets the middle of the wing',()=>{
  const east={...wing,x:23,z:0,width:14,depth:28.32,y:5};
  const lower={...hall,x:0,z:-11};
  const revised:ManduckPlan={...plan,zones:[east,lower],watch:[17,5,1]};
  const shape={...arc,form:'L' as const};
  const cut:MapRoom={...room,cuts:[{corner:'ne',kind:'chamfer',x:3.2,z:2.8}]};
  expect(galleryPlate(room,revised,shape)).not.toHaveProperty('issue');
  const outline=plate(revised,cut,shape);
  expect(outline).toHaveLength(6);
  for(const x of [16.5,17.5])for(const z of [.5,1.5])expect(pointInPolygon(x,z,outline)).toBe(true);
  expect(outline.every(([x,z])=>roomContainsPoint(cut,x,z))).toBe(true);
  expect(pointInPolygon(17,-5,outline)).toBe(false);
  expect(pointInPolygon(27,-5,outline)).toBe(true);
  const narrow={...east,z:1,depth:6.02};
  expect(galleryPlate(room,{...revised,zones:[narrow,{...lower,z:1}]},shape)).toHaveProperty('issue');
});
it('reports invalid, reserved and unsupported storeys without replacing the intended void',()=>{
  for(const wrong of [{y:1.8},{y:12.2},{width:4},{depth:3}])
    expect(galleryPlate(room,{...plan,zones:[{...wing,...wrong},hall]},arc)).toHaveProperty('issue');
  expect(galleryPlate(room,{...plan,clear:['wing']},arc)).toHaveProperty('issue');
  expect(galleryPlate(room,plan,{...arc,openTo:'other'})).toHaveProperty('issue');
  expect(galleryPlate(room,plan,{...arc,zone:'hall'})).toHaveProperty('issue');
});
it('exposes the declarative helper on the indoor Manduck first pass and emits one editable kit-ready deck',()=>{
  const levelDesign=JSON.stringify({idea:plan.idea,watch:plan.watch,zones:[
    ['wing','听书阁',[0,-8,32,12.32],4,[8,6,0],22],['hall','说书台',[4,5,20,10],0,[15,9,1],23],
    ['a','入口',[-20,5,14,10],0,[8,8,0],23]],routes:[['in','fast','a','hall'],['around','hide','a','hall',['wing']]]});
  const code=`function plan(api){api.gallery(${JSON.stringify(arc)});api.gallery(${JSON.stringify(arc)});}`;
  const options={mode:'final',promptMode:'main',scope:'scene',requestMode:'generate',legacyApis:false,
    spatialPolicy:'diagnose',manduckIntent:'听书阁',levelDesign} as const;
  const result=executeMapCodePlan(code,map,[],options);
  const decks=applyMapOperations(map,result.operations).objects.filter(o=>o.foundation?.support==='deck');
  expect(decks).toHaveLength(1);
  expect(decks[0].transform.position[1]).toBe(4);
  expect(decks[0].foundation).toMatchObject({shape:'polygon',posts:'none',top:'level'});
  expect(decks[0].foundation!.points).toHaveLength(8);
  expect(()=>executeMapCodePlan(code,map,[],{...options,manduckIntent:undefined})).toThrow();
});

it('gives a blank site one repeatable activity study and defers to an authored plan',()=>{
  const studies=[0,1,2,3].map(i=>siteStudy(i,'社区公园'));
  expect(new Set(studies).size).toBe(4);
  expect(studies[1]).toBe(siteStudy(1,'社区公园'));
  for(const prompt of ['正门在西侧','中心对称','从东向西的长街','南北向步道','指定布局']) expect(siteStudy(3,prompt)).toBe('');
  expect(planCards(true,'家庭餐馆')).toContain('I04 ');
  expect(planCards(true,'家庭餐馆')).not.toContain('I07 ');
  expect(planCards(true,'二楼有阅览室')).toContain('I07 ');
});

it('offers one compact spatial study for a large blank hall, and leaves explicit form choices alone',()=>{
  const hints=[0,1,2,3].map(seed=>indoorStudy(room,seed,'港口检修站'));
  expect(new Set(hints).size).toBe(4);
  expect(hints.every(s=>s.length>0&&s.length<140)).toBe(true);
  const twoFloors=indoorStudy(room,2,'两层楼的立体工作室');
  expect(twoFloors).toContain('首眼');
  expect(twoFloors).not.toContain('单层');
  for(const title of ['西南角进门的书店','从正门直视圆台','入口在舞台左侧','东门朝向吧台']) {
    expect(indoorStudy(room,6,title)).toBe('');
  }
  const corners=new Set(Array.from({length:24},(_,i)=>indoorStudy(room,i,'来信报馆').match(/[东南西北]{2}侧/)?.[0]));
  expect(corners.has(undefined)).toBe(false);
  expect(corners.size).toBe(4);
  expect(indoorStudy(room,3,'港口检修站')).toBe(hints[3]);
  for (const direct of ['坚持矩形，北侧一条长廊','做成 T 形多层展厅','中庭左右对称','一层平面，没有二楼']) {
    expect(indoorStudy(room,3,direct)).toBe('');
  }
  expect(indoorStudy({...room,cuts:[{kind:'notch',corner:'nw',x:3,z:3}]},2,'书库')).toBe('');
});
it('only suggests gallery calls whose watch point, headroom and opening fit the actual plan',()=>{
  const hint=galleryGuide(room,plan);
  expect(hint).toContain('api.gallery(');
  expect(hint).toContain('"wing"');
  expect(hint).toContain('"hall"');
  expect(hint.length).toBeLessThan(380);
  expect(galleryGuide(room,{...plan,clear:['wing']})).toBe('');
  expect(galleryGuide({...room,size:[60,6,28.32]},plan)).toBe('');
  expect(galleryGuide(room,{...plan,zones:[hall]})).toBe('');
});
