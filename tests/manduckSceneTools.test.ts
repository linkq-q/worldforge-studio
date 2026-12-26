import { roomContainsPoint } from '../src/shared/roomOutline';
import { playingCourts } from '../src/shared/playingCourts';
import { expect, it, vi } from 'vitest';
import { prepareStudyRoom, sceneStudy, studyParts } from '../scripts/manduckSceneStudy';
import { applyMapOperations } from '../src/shared/mapOperations';
import { createEmptyMap } from '../src/shared/map';
import { manduckSceneLibrary } from '../src/server/manduckLibrary';
import { floorRug, terraceFloors, atriumFloors, upperOverlap, upperPoint, tierConflict } from '../src/server/sceneStudyTools';
import { generateMapCodeSuggestion } from '../src/server/mapCodePlanner';
import * as model from '../src/server/modelApi';

const room = () => createEmptyMap('活动厅','study',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);

async function build(prompt:string, source:string, map=room()){
  const stock=manduckSceneLibrary().filter(a=>/^asset-(?:1e3e0671|a08bdadc|8417cc98|ed3e3ece|a6355cc0|226a9cbd|77003d7e)-/.test(a.id) ||
    a.tags?.some(t=>t.startsWith('slot:')));
  if(!map.room)stock.push(...studyParts(prompt));
  const chat=vi.spyOn(model,'llmChat').mockResolvedValueOnce('门厅和活动区透过书架相连').mockResolvedValueOnce(source);
  try{
    const s=await generateMapCodeSuggestion(prompt,map,stock,{gameplayProfile:'manduck',scope:'scene',
      promptMode:'main',mode:'generate',revisionMode:'first-pass',maxNewAssets:0,reuseExistingAssets:true,
      spatialPolicy:'diagnose',sceneStudy:sceneStudy('D',map,prompt,vi.fn())});
    expect(chat).toHaveBeenCalledTimes(2);
    expect(s.codePlan?.code).toBe(source);
    return applyMapOperations({...map,assets:stock},s.operations);
  }finally{chat.mockRestore();}
}

it('keeps the original guide as a control and removes the contradictory single-floor instruction for tall briefs',()=>{
  const guide=(arm:'B'|'D',prompt:string)=>sceneStudy(arm,room(),prompt,vi.fn()).layout!('brief','stock')[0];
  expect(guide('B','展厅')).toContain('主题单层');
  expect(guide('B','三层展厅')).not.toContain('主题单层');
  expect(guide('B','三层展厅')).not.toContain('api.tiers');
  expect(guide('D','三层展厅')).toContain('api.tiers');
});

it('returns nonoverlapping tiers with supported stair approaches and checks the envelope',()=>{
  const r=room().room!;
  for(const wall of ['east','west','north','south'] as const){
    const [a,b]=terraceFloors(r,{levels:3,wall});
    expect(b.from[1]).toBe(a.y);
    expect(upperPoint([a,b],3,.5,.5)).toEqual([b.x,b.y,b.z]);
    expect(upperPoint([a,b],3,.5,1.2)).toBeUndefined();
    expect(tierConflict([a,b],b.from,[.8,.7,.8],0)).toContain('梯');
    expect(tierConflict([a,b],[b.x+b.width/2,b.y,b.z],[.9,1,.9],0)).toContain('楼板');
    expect(Math.abs(b.from[0]-a.x)).toBeLessThan(a.width/2-1);
    expect(Math.abs(b.from[2]-a.z)).toBeLessThan(a.depth/2-1);
    expect(Math.abs(b.to[0]-b.x)===b.width/2 || Math.abs(b.to[2]-b.z)===b.depth/2).toBeTruthy();
  }
  expect(terraceFloors({...r,size:[12,7,10]},{levels:3,wall:'west'})).toEqual([]);
  expect(floorRug(r,[29,0,9,4],'red',123,0)).toBeUndefined();
});

it('places both storeys as editable decks with one full flight per rise',async()=>{
  const map=await build('三层餐厅',`function plan(api){
    const tiers=api.tiers({levels:3,wall:"west"});
    for(const f of tiers)api.place({assetId:"@8417cc98",position:[f.x,f.y,f.z]});
    api.place({assetId:"@a08bdadc",position:[22,8,3]});
    api.place({assetId:"@a08bdadc",position:tiers[1].from});
    api.up(3,"@a08bdadc",.7,.5);
  }`);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-a08bdadc'))).toHaveLength(1);
  expect(map.objects.filter(o=>o.foundation?.support==='deck').map(o=>o.transform.position[1])).toEqual([4,8]);
  expect(map.objects.filter(o=>o.foundation?.top==='steps').map(o=>o.transform.position[1])).toEqual([0,4]);
},20000);

it('furnishes small seats and wall slots without requiring a structured brief',async()=>{
  const map=await build('天花板下吊着彩旗的阅读角',`function plan(api){
    api.roomFinishes({look:"opera"});
    api.opening({kind:"window",id:"w",wall:"north",offset:-15,width:5,height:4,bottom:4});
    api.hang({wall:"south",assetId:"@77003d7e",count:2});
    api.rug([0,2,12,7],"pine");
    api.rug([0,2,8,5],"red");
    const focus=api.place({assetId:"@8417cc98",position:[0,0,-10]});
    api.area("talk",[0,2,22,10],"阅读");
    api.compose({zone:"talk",pattern:"aisle",items:["@a08bdadc"],face:focus,count:8,series:true});
  }`);
  expect(map.objects.filter(o=>o.roomOpeningId==='w')).toHaveLength(1);
  expect(map.objects.some(o=>o.assetId?.startsWith('asset-77003d7e'))).toBe(true);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-a08bdadc')).length).toBeGreaterThan(3);
  expect(map.interiorArtDirection?.rugs).toHaveLength(1);
  expect(map.interiorArtDirection?.rugs[0].size).toEqual([12,7]);
  expect(map.interiorArtDirection?.surfaces.floor).toBeDefined();
},20000);

it('handles a redundant handle marker, bare reference and excess windows without discarding the scene',async()=>{
  const stock=manduckSceneLibrary().find(a=>a.id.startsWith('asset-a08bdadc'))!;
  const map=await build('演讲厅',`function plan(api){
    const id=api.place({assetId:"@${stock.id}",position:[0,0,0]});
    api.place({assetId:"@8417cc98",position:[0,0,6],facing:id});
    for(let i=0;i<33;i++)api.opening({id:'window'+i,kind:'window',wall:'north',offset:i-16,width:.8,height:1,bottom:5});
  }`);
  expect(map.room?.openings.length).toBe(32);
  expect(map.objects.some(o=>o.assetId===stock.id)).toBe(true);
  const p=map.spawnPoints[0];
  expect(Math.hypot(p[0],p[2])).toBeGreaterThan(0);
  expect(Math.hypot(p[0],p[2])).toBeLessThanOrEqual(2);
},20000);

it('snaps an implied zero to terrace level but keeps an explicit height or opt-out',async()=>{
  const ground=createEmptyMap('运动场','playground',[60,16,60]);
  ground.terrain.style='terrace';
  const map=await build('露天球场',`function plan(api){
    api.place({assetId:"@8417cc98",position:[1,0,1]});
    api.place({assetId:"@8417cc98",position:[7,0,1],terrain:false});
    api.place({assetId:"@8417cc98",position:[-7,4,1]});
  }`,ground);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98')).map(o=>o.transform.position[1])).toEqual([.5,0,4]);
},20000);

it('builds connected galleries around a common void and reserves the real landings',async()=>{
  const map=await build('三层展厅',`function plan(api){
    const t=api.tiers({levels:3,plan:[{shape:'eight',bridge:-3},{shape:'horseshoe',west:10}]});
    api.up(2,"@8417cc98",.45,.5,0,"east");
    api.up(3,"@8417cc98",.6,.5,0,"west");
    api.place({assetId:"@a08bdadc",position:[5,6,0]});
    api.roof({shape:'octagon',center:[0,0],size:[16,11],angle:27,rise:3});
  }`,createEmptyMap('展厅','study',[60,18,28.32],'voxel','indoor',[60,18,28.32]));
  const decks=map.objects.filter(o=>o.foundation?.support==='deck' && o.foundation.top==='level');
  expect(decks.filter(d=>d.transform.position[1]===6).length).toBeGreaterThanOrEqual(5);
  expect(decks.filter(d=>d.transform.position[1]===12).length).toBeGreaterThanOrEqual(3);
  expect(map.objects.filter(o=>o.foundation?.top==='steps')).toHaveLength(2);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98'))).toHaveLength(2);
  expect(map.objects.some(o=>o.assetId?.startsWith('asset-a08bdadc'))).toBe(false);
  expect(map.room?.roof?.[0].outline).toHaveLength(8);
},20000);

it('reports a full-width gallery coordinate system and rejects overlapping furniture at that level',()=>{
  const map=room().room!;
  const layout=atriumFloors({...map,size:[60,18,28.32]},{levels:3,entry:'ne',plan:[{shape:'eight'},{}]});
  const bay=layout[0].parts!.find(b=>b.name==='north')!;
  const [x,y,z]=upperPoint(layout,2,.4,.7,bay.name)!;
  expect(z).toBeCloseTo(bay.z+.2*bay.depth);
  expect(x).toBeCloseTo(bay.x-.1*bay.width);
  const chair={x,y,z,w:1,d:2,yaw:Math.PI/2};
  expect(upperOverlap(chair,{...chair,x:x+1.85})).toBe(true);
  expect(upperOverlap(chair,{...chair,z:z+1.15})).toBe(false);
  expect(upperOverlap(chair,{...chair,y:y+6})).toBe(false);
});

it('retains independent groups when a bad helper mixes a handle into coordinates',async()=>{
  const m=await build('交流展厅',`function plan(api){
    api.place({assetId:0,position:["@8417cc98",0,0]});
    api.suspend("@a08bdadc",2,3,1,0);
    api.place({assetId:"@8417cc98",position:[1,0,0]});
  }`);
  expect(m.objects.some(o=>o.assetId?.startsWith('asset-8417cc98'))).toBe(true);
  const hanging=m.objects.find(o=>o.assetId?.startsWith('asset-a08bdadc'));
  expect(hanging!.transform.position[1]).toBeLessThan(12.5);
  expect(hanging!.transform.position[1]).toBeGreaterThan(10);
},20000);

it('only describes special terrain when it fits the outdoor activity and gives galleries a single light focus',()=>{
  const ground=createEmptyMap('街区','g',[60,16,60]);
  const guide=(prompt:string)=>sceneStudy('D',ground,prompt,vi.fn()).layout!('brief','stock')[0];
  expect(guide('社区篮球公园')).not.toContain('api.relief(');
  expect(guide('社区篮球公园')).not.toContain('api.water(');
  expect(guide('海边山地公园')).toContain('api.relief(');
  expect(guide('平坦的海边公园')).not.toContain('api.relief(');
  expect(guide('海边山地公园')).toContain('api.water(');
  const indoor=sceneStudy('D',room(),'中庭',vi.fn()).layout!('brief','stock')[0];
  expect(indoor).toContain('共用一个采光中心');
  expect(indoor).toContain('shape:"assembly"');
});

it('turns an isolated pair towards its own playing area without changing existing map furniture',async()=>{
  const ground=createEmptyMap('练习场','court',[60,16,60]);
  ground.terrain.style='terrace';
  const map=await build('篮球比赛',`function plan(api){
    api.place({assetId:"@8417cc98",name:"篮球架",position:[5,-12],rotationY:Math.PI});
    api.place({assetId:"@8417cc98",name:"篮球架",position:[5,12],rotationY:0});
  }`,ground);
  const pair=map.objects.filter(o=>o.courtSport==='basketball');
  expect(pair).toHaveLength(2);
  expect(Math.cos(pair[0].transform.rotation[1])).toBeCloseTo(1);
  expect(Math.cos(pair[1].transform.rotation[1])).toBeCloseTo(-1);
},20000);

it('keeps the turn at a long landing passable even beyond the flight clearance',()=>{
  const f={x:0,z:-5,width:20,depth:8,y:6,from:[0,0,9],to:[0,6,-1],
    parts:[{x:0,z:-5,name:'north',width:20,depth:8},{name:'landing',x:0,z:2,width:5,depth:6}]} as const;
  expect(tierConflict([{...f,from:[...f.from],to:[...f.to],parts:[...f.parts]}],[0,6,-2.5],[2,2,.7],0)).toContain('梯厅');
});

it('forms the ground before carving a draft shoreline even if the calls arrived in reverse order',async()=>{
  const ground=createEmptyMap('滑板场','bank',[60,16,60]);
  ground.terrain.style='terrace';
  const map=await build('河边滑板公园',`function plan(api){
    api.water("shore",{type:"river",points:[[22,-25],[22,25]],width:5,level:.45,depth:2,carveTerrain:true});
    api.relief({baseY:.5,forms:[{kind:"bowl",center:[-10,0],size:[18,14],y:-2.6}]});
    api.place({assetId:"@8417cc98",position:[7,0,1]});
  }`,ground);
  expect(map.waterBodies).toHaveLength(1);
  expect(map.terrain.style).not.toBe('terrace');
  expect(Math.min(...map.terrain.heights)).toBeLessThan(-2);
},20000);

it('does not join two separate half courts across the street',async()=>{
  const ground=createEmptyMap('练习场','court',[60,16,60]);
  ground.terrain.style='terrace';
  const map=await build('三对三篮球比赛和练习',`function plan(api){
    api.surface({id:'first',surface:'paving',region:{kind:'polygon',points:[[-11,-18],[11,-18],[11,4],[-11,4]]}});
    api.surface({id:'second',surface:'paving',region:{kind:'polygon',points:[[14,5],[28,5],[28,20],[14,20]]}});
    api.place({assetId:"@8417cc98",name:"篮球架",position:[0,-14],rotationY:0});
    api.place({assetId:"@8417cc98",name:"篮球架",position:[16,12.5],rotationY:Math.PI/2});
  }`,ground);
  const courts=playingCourts(map);
  expect(courts).toHaveLength(2);
  expect(courts[0]).toMatchObject({x:0,half:true});
  expect(courts[1]).toMatchObject({z:12.5,half:true});
  expect(courts[1].x+courts[1].length/2).toBeLessThan(28);
},20000);

it('keeps the studio brief open to user-defined upper outlines',()=>{
  const guide=sceneStudy('D',room(),'楼上只占一角',vi.fn()).layout!('brief','stock')[0];
  expect(guide).not.toMatch(/horseshoe|shape:\x22ring|上下层交替/);
  expect(guide).toContain('x0,z0,x1,z1');
});

it('executes a compact upper room on a named side without wrapping the hall',async()=>{
  const built=await build('两层修理间',`function plan(api){
    const f=api.tiers({plan:[[['repair',-26,-9,-12,8]]]});
    api.up(2,'@8417cc98',.5,.55,0,'repair');
  }`);
  const decks=built.objects.filter(o=>o.foundation?.support==='deck' && o.foundation.top==='level');
  expect(decks.map(o=>o.transform.position)).toEqual([[-19,6,-.5]]);
  expect(built.objects.filter(o=>o.foundation?.top==='steps')).toHaveLength(1);
  expect(built.objects.find(o=>o.assetId?.startsWith('asset-8417cc98'))?.transform.position[1]).toBe(6);
},20000);

it('uses the script footprints, respecting overlaps, landings and separate voids',()=>{
  const envelope={...room().room!,size:[60,18,28.32] as [number,number,number]};
  const levels=atriumFloors(envelope,{levels:3,plan:[
    [['back',-28,-13,27,-6],['low',-20,-9,-5,9]],
    [['studio',-25,-9,-6,12],['span',-6,4,20,8],['quiet',20,0,27,11]]
  ]});
  expect(levels.map(f=>f.y)).toEqual([6,12]);
  for(const f of levels){
    for(const [i,b] of f.parts!.entries())for(const c of f.parts!.slice(i+1))
      expect(Math.abs(b.x-c.x)>=(b.width+c.width)/2-.001 || Math.abs(b.z-c.z)>=(b.depth+c.depth)/2-.001).toBe(true);
    expect(f.from[1]).toBe(f.y-6);
    expect(tierConflict(levels,f.from,[.4,.8,.4],0)).toContain('梯');
  }
  expect(levels[0].parts!.reduce((a,p)=>a+p.width*p.depth,0)).toBeCloseTo(610);
  expect(levels[1].parts!.map(p=>p.name)).toContain('span');
  expect(atriumFloors(envelope,{levels:2,plan:[[['a',5,5,10,11],['b',12,3,13,7]]]})).toEqual([]);
});

it('gives detached galleries separate stair access without paving over the space between',async()=>{
  const map=await build('两层观演厅',`function plan(api) {
    const floors=api.tiers({plan:[["left",-27,-5,-5,7],["right",5,-5,27,7]]});
    api.up(1,"@8417cc98",.5,.5,0,"left");
    api.up(floors[0].parts.find(p=>p.name==="right").name,"@8417cc98",.5,.5);
  }`);
  expect(map.objects.filter(o=>o.foundation?.top==='steps')).toHaveLength(2);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98')).map(o=>o.transform.position))
    .toEqual([[-16,6,expect.any(Number)],[16,6,expect.any(Number)]]);
  // Local v=.5 follows the usable part after the stair notch is cut.
  const bays=map.objects.filter(o=>o.foundation?.top==='level');
  for(const obj of map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98')))
    expect(bays.some(b=>b.transform.position.every((v,i)=>Math.abs(v-obj.transform.position[i])<.001))).toBe(true);
},20000);

it('resolves only unambiguous names and keeps a deck with a cut-out usable',()=>{
  const shell={...room().room!,size:[60,18,28.32] as [number,number,number]};
  const floors=atriumFloors(shell,{plan:[[['a',-30,-14,-1,14]],[['b',-30,-14,-1,14]]]});
  expect(floors).toHaveLength(2);
  expect(upperPoint(floors,1,.5,.5,'a')?.[1]).toBe(6);
  expect(upperPoint(floors,2,.5,.5,'b')?.[1]).toBe(12);
  expect(upperPoint(floors,1,.5,.5,'wrong')).toBeUndefined();
  expect(upperPoint(floors,1,.5,.5)).toBeUndefined();
  expect(upperPoint(floors,'b',.5,.5)?.[1]).toBe(12);
  expect(upperPoint(floors.map(f=>({...f,parts:[{...f,name:'repeat'}]})),'repeat',.5,.5)).toBeUndefined();
});

it('uses an unoccupied stair approach when ground furniture has already been placed',async()=>{
  const base=atriumFloors(room().room!,{plan:[[['room',-26,-10,-9,8]]]})[0];
  const blocked=base.from;
  const built=await build('二楼阅览室',`function plan(api){
    api.place({assetId:"@8417cc98",position:${JSON.stringify(blocked)}});
    api.tiers({plan:[[['room',-26,-10,-9,8]]]});
  }`);
  const flight=built.objects.find(o=>o.foundation?.top==='steps')!;
  expect(flight).toBeDefined();
  const [x,,z]=flight.transform.position;
  expect(Math.hypot(x-(blocked[0]+base.to[0])/2,z-(blocked[2]+base.to[2])/2)).toBeGreaterThan(1.5);
  expect(built.objects.find(o=>o.assetId?.startsWith('asset-8417cc98'))?.transform.position).toEqual(blocked);
},20000);

it('keeps a route between the stairs through a furnished upper room',()=>{
  const upper=atriumFloors({...room().room!,size:[60,18,28.32]},{plan:[
    [['study',-29,-13,29,13]], [['attic',-29,-13,-9,13]]
  ]});
  expect(upper).toHaveLength(2);
  const a=upper[0].to;
  expect(upper[0].access?.length).toBeGreaterThan(0);
  const path=upper[0].access![0];
  expect(tierConflict(upper,[path.x,a[1],path.z],[1,1,1],0)).toContain('通道');
});

it('fits a full-height gallery inside cut corners without losing either storey',()=>{
  const shell={...room().room!,size:[60,18,28.32] as [number,number,number],
    cuts:(['nw','ne','sw','se'] as const).map(corner=>({corner,kind:'chamfer' as const,x:2.2,z:2.2}))};
  const tiers=atriumFloors(shell,{plan:[
    [['westResearch',-30,-14.16,-7,14.16],['northGallery',-7,-14.16,24,-6.5]],
    [['eastObservatory',7,-14.16,30,14.16],['upperLanding',-13,-14.16,7,-6.5]]
  ]});
  expect(tiers.map(s=>s.y)).toEqual([6,12]);
  for(const tier of tiers) for(const p of tier.parts!) {
    for(const u of [-.5,.5])for(const v of [-.5,.5])
      expect(roomContainsPoint(shell,p.x+u*p.width,p.z+v*p.depth)).toBe(true);
  }
});

it('leaves a walkable approach into the main room beyond the last landing',()=>{
  const [top]=atriumFloors(room().room!,{plan:[[['main',-28,-10,-8,10]]]});
  expect(top.access?.length).toBeGreaterThan(0);
  expect(top.access!.some(strip=>Math.hypot(strip.x-top.to[0],strip.z-top.to[2])>2.1)).toBe(true);
});

it('reserves full headroom up the slope and reports the actual climb length',()=>{
  const shell={...room().room!,size:[60,18,28.32] as [number,number,number]};
  const blueprint={plan:[[['east',20.5,-7.5,28.5,1.5]]]} as Parameters<typeof atriumFloors>[1];
  const a=atriumFloors(shell,blueprint)[0];
  const [x,,z]=a.from;
  const next=atriumFloors(shell,blueprint,[{x:x+2,z,dx:.35,dz:.35,ceiling:2.3}])[0];
  expect(next.from).not.toEqual(a.from);
  expect(Math.hypot(a.to[0]-x,a.to[2]-z)).toBeGreaterThanOrEqual(6/Math.tan(28*Math.PI/180)-.001);
});

it('lets the author aim from the selected entry towards a world point in XZ',async()=>{
  const map=await build('活动广场',`function plan(api){
    api.spawn([-10,10],[0,0]);
    api.place({assetId:'@8417cc98',position:[0,0]});
  }`,createEmptyMap('广场','entry',[60,16,60]));
  expect(map.spawnYaw).toBeCloseTo(-Math.PI/4);
},20000);

it('can try a different arrival when two onward staircases would seal the transfer',()=>{
  const shell={...room().room!,size:[60,18,28.32] as [number,number,number]};
  const plan=[
[["read-platform",-18,-7,2,3],["bridge-stage",2,-6,18,1],["family-corner",10,4,27,12]],
[["art-room",-20,-7,5,8],["lookout-bay",-2,6,7,12],["paint-corner",10,-3,26,8]]];
  const floors=atriumFloors(shell,{plan} as Parameters<typeof atriumFloors>[1]);
  expect(floors.map(f=>f.stairs?.length)).toEqual([2,2]);
  expect(floors[0].access?.length).toBeGreaterThan(0);
});

it('applies a clear indoor view chosen with two points even without a zone plan',async()=>{
  const map=await build('朝向活动站',`function plan(api){
    api.spawn([8,6],[2,6]);
    api.place({assetId:'@8417cc98',position:[2,6]});
  }`);
  expect(map.spawnPoints[0]).toEqual([8,0,6]);
  expect(map.spawnYaw).toBeCloseTo(Math.PI/2);
  expect(sceneStudy('D',room(),'室内活动',vi.fn()).layout!('brief','stock')[0]).toContain('api.spawn');
},20000);

it('resolves declared float contacts on the actual water without a legacy zone plan',async()=>{
  const map=await build('水湾浮具',`function plan(api){
    api.water("bay",{type:"lake",points:[[-18,-17],[-18,17],[18,17],[18,-17]],level:.45,depth:2,carveTerrain:true});
    api.place({name:"浮标",assetId:"@8417cc98",position:[-7,1],contact:"float",waterId:"bay"});
    api.place({name:"水下",assetId:"@8417cc98",position:[7,-.7,1]});
    api.place({assetId:"@a6355cc0",position:[12,1],contact:"float",waterId:"bay"});
    api.place({name:"浅滩",assetId:"@8417cc98",position:[25,1],contact:"float",waterId:"bay"});
  }`,createEmptyMap('海湾','bay',[60,16,60]));
  const point=(x:number)=>map.objects.find(o=>o.assetId?.startsWith('asset-8417cc98') && o.transform.position[0]===x)!;
  expect(point(-7).heightMode).toBe('fixed');
  expect(point(-7).transform.position).toEqual([-7,.45,1]);
  expect(point(7).transform.position[1]).toBeCloseTo(-.7);
  const fish=map.objects.find(o=>o.assetId?.startsWith('asset-a6355cc0'))!;
  expect(fish.transform.position[1]).toBeLessThan(.1);
  expect(fish.transform.position[1]).toBeGreaterThan(-.5);
  expect(point(25).heightMode).toBe('terrain');
},20000);

it('prefers a takeoff with room to rise clear of the gallery guard',()=>{
  const shell={...room().room!,size:[60,18,28.32] as [number,number,number]};
  const [deck,top]=atriumFloors(shell,{plan:[
    [['left',-30,-14.16,-14,14.16],['crossing',-14,-14.16,14,-9.2],['right',14,-14.16,30,14.16]],
    [['third',-30,-14.16,30,14.16]]
  ]});
  const [x,,z]=top.from;
  const u=x+Math.sign(top.to[0]-x)*3.3,v=z+Math.sign(top.to[2]-z)*3.3;
  expect(deck.parts!.some(p=>Math.abs(u-p.x)<p.width/2 && Math.abs(v-p.z)<p.depth/2)).toBe(true);
});

it('uses discovered interference to avoid cutting the base out of a stack',async()=>{
  const plan=[[['rear',-30,-14.16,30,-5.2],['wing',8,-5.2,30,14.16]]];
  const [first]=atriumFloors(room().room!,{plan} as Parameters<typeof atriumFloors>[1]);
  const [x,,z]=first.from;
  const [next]=atriumFloors(room().room!,{plan} as Parameters<typeof atriumFloors>[1],[{x,z,dx:.5,dz:.5}]);
  const [sx,,sz]=next.from;
  const map=await build('两层拼装展厅', `function plan(api){
    api.tiers({plan:${JSON.stringify(plan)}});
    for(let i=0;i<4;i++)api.place({assetId:"@8417cc98",position:[${x},i,${z}],dimensions:[1,1,1]});
    api.spawn([${sx},${sz}],[0,0]);
  }`);
  const items=map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98'));
  expect(items.map(o=>o.transform.position[1])).toEqual([0,1,2,3]);
  expect(map.spawnPoints[0]).toEqual([sx,0,sz]);
  expect(map.objects.some(o=>o.name.includes('楼梯'))).toBe(true);
},20000);

it('lets activities use unequal floor heights while keeping the top room and aligned stairs',()=>{
  const tall={...room().room!,size:[60,21.6,28.32] as [number,number,number]};
  const plan=[[['hall',-29,-13,1,13]],[['stage',-29,-13,-10,13]]] as [string,number,number,number,number][][];
  const levels=atriumFloors(tall,{plan,rises:[7.5,5.5]});
  expect(levels.map(x=>x.y)).toEqual([7.5,13]);
  expect(levels[1].from[1]).toBe(7.5);
  expect(atriumFloors(tall,{plan}).map(x=>x.y)).toEqual([7,14]);
  expect(atriumFloors(tall,{plan,rises:[8,NaN]})).toEqual([]);
  expect(atriumFloors(tall,{plan,rises:[8,9]})).toEqual([]);
  expect(atriumFloors(tall,{plan,rises:[6]})).toEqual([]);
});

it('hands activity evidence to the programmer without prescribing a floor pattern',()=>{
  const s=sceneStudy('D',room(),'展馆',vi.fn());
  expect(s.plan).toContain('谁正在做什么');
  const [manual,context]=s.layout!('甲向乙归还展品','库');
  expect(context).toContain('甲向乙归还展品');
  expect(manual).toContain('落地');
  expect(manual).toContain('rises');
  expect(manual).not.toMatch(/ring|horseshoe|字形楼/);
});

it('keeps late instance requests in a single batch up to the shared dressing limit',async()=>{
  const map=await build('活动室',`function plan(api){
    const calls=[];
    for(let i=0;i<32;i++)calls.push({host:"@a08bdadc",at:"top",items:["@1e3e0671"]});
    for(let i=0;i<6;i++){
      const id=api.place({assetId:"@8417cc98",position:[i*5-15,0,4]});
      calls.push({host:id,at:"top",items:["@1e3e0671"]});
    }
    api.nest(calls);
  }`);
  expect(map.objects.some(o=>o.dressing?.at==='top')).toBe(true);
},20000);

it('protects side rooms behind big props but allows alternate access',async()=>{
  const {galleryAccess}=await import('../src/server/sceneStudyTools');
  const flight={from:[-14,0,0] as [number,number,number],to:[-8,6,0] as [number,number,number]};
  const part={name:'hall',width:24,depth:8,x:0,z:0};
  const bookcase={x:2,z:0,y:6,w:1,d:7.1,yaw:0};
  const tryPlace=galleryAccess({...part,...flight,y:6,parts:[part]});
  expect(tryPlace(bookcase)).toBe(false);
  expect(tryPlace({...bookcase,z:2,d:3.55})).toBe(true);
  expect(tryPlace({...bookcase,z:-2,d:3.55})).toBe(false);
  expect(tryPlace({...bookcase,z:-2,d:3.55,x:6})).toBe(true);
  expect(galleryAccess({...part,...flight,stairs:[flight,{from:[14,0,0],to:[8,6,0]}],y:6,parts:[part]})(bookcase)).toBe(true);
});

it('accepts shallow extensions on a wide shared edge without permitting an isolated narrow deck',()=>{
  const plan=[[['a',-25,-13,20,-6],['apron',-12,-6,8,-4.25]]] as [string,number,number,number,number][][];
  expect(atriumFloors(room().room!,{plan})[0]?.parts?.some(p=>p.name==='apron')).toBe(true);
  expect(atriumFloors(room().room!,{plan:[[plan[0][1]]] })).toEqual([]);
});

it('keeps useful upper rooms when the initial shortest path can bend around the subject',async()=>{
  const map=await build('两层展馆',`function plan(api){
    const f=api.tiers({plan:[[["hall",-24,-13,23,4]]]})[0];
    const hall=f.parts[0];
    api.up("hall","@8417cc98",(10.25-hall.x)/hall.width+.5,(-2.75-hall.z)/hall.depth+.5);
    api.up("hall","@8417cc98",(f.to[0]-hall.x)/hall.width+.5,.98);
  }`);
  expect(map.objects.filter(o=>o.assetId?.startsWith('asset-8417cc98')).map(o=>o.transform.position[0]))
    .toEqual([expect.closeTo(10.25)]);
},20000);

it('leaves references near the bed as well as the surface without moving explicit heights',async()=>{
  const map=await build('水域中的群鱼',`function plan(api){
    api.water("bay",{type:"lake",points:[[-18,-17],[-18,17],[18,17],[18,-17]],level:.45,depth:2,carveTerrain:true});
    for(let i=0;i<9;i++)api.place({assetId:"@a6355cc0",position:[-12+i*3,0],contact:"float",waterId:"bay"});
    api.place({assetId:"@a6355cc0",position:[3,-.82,8],contact:"float",waterId:"bay"});
  }`,createEmptyMap('湾','fish',[60,16,60]));
  const fish=map.objects.filter(o=>o.assetId?.startsWith('asset-a6355cc0')).map(o=>o.transform.position);
  expect(fish.find(p=>p[2]===8)?.[1]).toBeCloseTo(-.82);
  expect(fish.filter(p=>p[1]<-1.1).length).toBeGreaterThanOrEqual(3);
  expect(fish.some(p=>p[1]>-.4)).toBe(true);
},20000);

it('keeps the skate rim on dry ground beside water, away from the lake itself',async()=>{
  const map=await build('河岸滑板场',`function plan(api){
    api.relief({baseY:.5,forms:[{kind:'bowl',center:[-13,1],size:[19,13],profile:'bank'}]});
    api.water("water",{type:"lake",points:[[11,-13],[11,13],[24,13],[24,-13]],level:.45,depth:2,carveTerrain:true});
    api.place({assetId:"@8417cc98",position:[0,21]});
  }`,createEmptyMap('公园','park',[60,16,60]));
  expect(map.waterBodies).toHaveLength(1);
  expect(map.visualSemantics.zones.some(z=>z.marking==='skate-bowl')).toBe(true);
},20000);

it('cuts an exposed upper corner to a diagonal with matching support checks and guard',async()=>{
  const plan=[[['hall',-20,-8,18,4]]] as [string,number,number,number,number][][];
  const levels=atriumFloors(room().room!,{plan,bevels:{hall:3}});
  const f=levels[0],p=f.parts![0];
  expect(p.points!.length).toBeGreaterThan(4);
  expect(tierConflict(levels,[p.x-p.width/2+1,f.y,p.z-p.depth/2+1],[1,.6,1],0)).toBeTruthy();
  const map=await build('展厅',`function plan(api){
    api.tiers({plan:${JSON.stringify(plan)},bevels:{hall:3}});
    api.place({assetId:"@8417cc98",position:[0,0,11]});
  }`);
  const plate=map.objects.find(o=>o.foundation?.shape==='polygon')!;
  expect(map.objects.some(o=>o.parentId===plate.id && o.name.includes('护栏') &&
    Math.abs(Math.sin(2*o.transform.rotation[1]))>.95)).toBe(true);
},20000);

it('keeps the largest remaining bay addressable by the planned name after stair cuts',()=>{
  const shell={...room().room!,size:[60,21.6,28.32] as [number,number,number]};
  const floors=atriumFloors(shell,{rises:[6.8,6.8],plan:[
    [['left',-30,-5.8,-17,8.4],['span',-17,.1,17,4.9],['right',17,-5.8,30,8.4]],
    [['studio',-30,-14.16,30,-5.8]]
  ]});
  const bays=floors[1].parts!;
  expect(bays.length).toBeGreaterThan(1);
  const main=bays.find(p=>p.name==='studio')!;
  expect(main.width*main.depth).toBeCloseTo(Math.max(...bays.map(p=>p.width*p.depth)));
  expect(bays.map(p=>p.source)).toEqual(bays.map(()=>'studio'));
});

it('keeps terrain-bound swimmers in water above both game and terrace beds, respecting dry displays',async()=>{
  const terrace=createEmptyMap('湾','bottom',[60,16,60]);
  terrace.terrain.style='terrace';
  const map=await build('湖边活动室外展',`function plan(api){
    api.water("bay",{type:"lake",points:[[-18,-17],[-18,17],[18,17],[18,-17]],level:.45,depth:2.65,carveTerrain:true});
    api.place({assetId:"@a6355cc0",position:[-5,3],waterId:"bay"});
    api.place({assetId:"@a6355cc0",position:[5,3]});
    api.place({assetId:"@a6355cc0",position:[10,3],contact:"bank"});
    api.place({assetId:"@a6355cc0",position:[25,4]});
  }`,terrace);
  const byX=(x:number)=>map.objects.find(o=>o.transform.position[0]===x)!.transform.position[1];
  for(const x of [-5,5]){
    expect(byX(x)).toBeGreaterThan(-2.15);
    expect(byX(x)).toBeLessThan(-1.9);
  }
  expect(byX(10)).toBeCloseTo(-2.5);
  expect(byX(25)).toBeCloseTo(.5);
},20000);

it('passes a compact fresh footprint to both authors without rewriting fixed rooms or terrain',()=>{
  const initial=room();
  const small=prepareStudyRoom(initial,'两层阅览室',[30,20]);
  expect(small.room!.size).toEqual([30,14.4,20]);
  expect(small.box.size).toEqual(small.room!.size);
  expect(sceneStudy('D',small,'两层阅览室',vi.fn()).layout!('','')[1]).toContain('30 × 14.4 × 20');
  expect(initial.room!.size[0]).toBe(60);
  expect(prepareStudyRoom({...initial,objects:[{} as never]},'三层楼',[30,20]).box.size).toEqual(initial.box.size);
  expect(prepareStudyRoom(initial,'两层，宽60米，进深28米',[30,20]).room!.size[0]).toBe(60);
});
it('persists a closed running track and keeps a custom practice strip independently editable',async()=>{
  const out=await build('校运会跑道',`function plan(api){
    const lane=api.track({id:"dash",center:[2,-1],size:[48,32],lanes:4});
    api.route({id:"test",points:[[-10,-25],[10,-25]],width:3,surface:"track",lanes:3});
    api.place({assetId:"@8417cc98",position:lane.center});
  }`,createEmptyMap('赛场','run',[60,16,60]));
  const guide=out.guides.find(g=>g.id==='dash')!;
  expect(guide.closed).toBe(true);
  expect(guide.tags).toContain('running-4');
  expect(guide.width).toBeCloseTo(4.8);
  expect(Math.max(...guide.points.map(p=>p[0]))+guide.width/2).toBeCloseTo(26);
  expect(out.guides.find(g=>g.id==='test')?.tags).toContain('running-3');
  expect(out.objects.some(o=>o.transform.position[0]===2 && o.transform.position[2]===-1)).toBe(true);
},20000);

it('keeps a compact single activity low and respects a requested upper floor',()=>{
  const site=prepareStudyRoom(room(),'小店',[22,16]);
  expect(site.room!.size[1]).toBeGreaterThanOrEqual(7);
  expect(site.room!.size[1]).toBeLessThan(10);
  expect(sceneStudy('D',site,'小店',vi.fn()).layout!('','')[0]).not.toContain('api.tiers(');
  expect(prepareStudyRoom(room(),'挑高展厅',[22,16]).room!.size[1]).toBe(13.5);
  expect(prepareStudyRoom(room(),'两层小店',[22,16]).room!.size[1]).toBe(14.4);
});
it('scales riding banks to their clear run and keeps the escape on both ends',async()=>{
  const source=`function plan(api){
    api.relief({baseY:2.5,forms:[{kind:"bowl",center:[0,0],size:[28,20],profile:"bank",y:.5}]});
    for(const x of [-14,14])api.place({assetId:"@8417cc98",position:[x,0]});
    api.place({assetId:"@8417cc98",position:[21,15]});
  }`;
  const fresh=()=>createEmptyMap('滑板运动','wheels',[60,16,60]);
  const out=await build('滑板公园',source,fresh());
  expect(Math.min(...out.terrain.heights)).toBeCloseTo(-1.5,1);
  expect(out.objects.filter(o=>Math.abs(o.transform.position[2])<1)).toHaveLength(0);
  const custom=await build('滑板公园，碗池深2米',source,fresh());
  expect(Math.min(...custom.terrain.heights)).toBeCloseTo(.5,1);
},30000);

it('shares a bent line between structural bays and surface art without marking the bays as roads',async()=>{
  const m=await build('弯折长廊',`function plan(api){
    const id=api.stripe({id:'border',points:[[-9,-6],[3,-6],[3,2]],color:'#294069',edge:'#fed123',width:2,dash:1.2});
    for(const f of api.spans({routeId:id,step:4}))api.place({assetId:'@8417cc98',position:[f.x,f.z],rotationY:f.rotationY});
  }`,createEmptyMap('长廊','walk',[60,16,60]));
  expect(m.guides.find(x=>x.id==='border')?.tags).toEqual(['ink-294069','edge-fed123','dash-120']);
  const points=m.objects.filter(o=>o.assetId?.includes('8417cc98')).map(o=>o.transform.position);
  expect(points).toHaveLength(5);
  [[-7,-6],[-3,-6],[1,-6],[3,-4],[3,0]].forEach(([x,z],i)=>{
    expect(points[i][0]).toBeCloseTo(x);
    expect(points[i][2]).toBeCloseTo(z);
  });
},30000);

it('uses the walking surface between outdoor landings instead of scaling a blocked stair model',async()=>{
  const out=await build('古城门楼',`function plan(api){
    api.place({assetId:'@d7f892c6',position:[0,0],dimensions:[3,2.4,5.8]});
  }`,createEmptyMap('旧城','stairs',[60,16,60]));
  const stair=out.objects.find(o=>o.foundation?.top==='steps')!;
  expect(stair.foundation!.walkSurface).toBe('continuous');
  expect(stair.foundation!.slope*stair.foundation!.depth).toBeCloseTo(2.4);
  expect(Math.cos(stair.transform.rotation[1])).toBeCloseTo(-1);
},30000);

it('stacks a variable section on measured support and seats individuals on the chosen step',async()=>{
  const out=await build('石砌拱廊与看台',`function plan(api){
    const ids=api.bay({x:4,z:6,width:5,rotationY:Math.PI/2,layers:[['@ac21f605',3.5,4],['@c9556b00',2.4,1,.8]]});
    if(ids.length!==2)throw Error('wrong_section');
    const base=api.inspect(ids[0]),cap=api.inspect(ids[1]);
    if(Math.abs(base.max[1]-cap.min[1])>.001 || !(base.visualMax[1]>base.max[1]))throw Error('false_top');
    const seat=api.place({assetId:'@4a728504',position:[-6,-6],dimensions:[5,3,6],rotationY:Math.PI/2});
    for(const v of [.25,.75]) api.perch({host:seat,assetId:'@8417cc98',u:.5,v});
  }`,createEmptyMap('露天剧场','stage',[60,16,60]));
  const cap=out.objects.find(o=>o.assetId?.includes('c9556b00'))!;
  expect(cap.transform.position[0]).toBeCloseTo(4.8);
  expect(cap.transform.position[1]).toBeCloseTo(3.5*4/4.153517,3);
  expect(cap.transform.position[2]).toBeCloseTo(6);
  const riders=out.objects.filter(o=>o.assetId?.includes('8417cc98'));
  expect(riders).toHaveLength(2);
  expect(riders[0].transform.position[0]).toBeCloseTo(-7.5,1);
  expect(riders[0].transform.position[1]-riders[1].transform.position[1]).toBeCloseTo(1.5,1);
},30000);

it('gives an isolated waterside apron a finish without touching explicit materials',async()=>{
  const out=await build('海滩骑行道',`function plan(api){
    api.surface({id:'rest',surface:'paving',region:{kind:'polygon',points:[[-5,-5],[5,-5],[5,5],[-5,5]]}});
    api.place({assetId:'@8417cc98',position:[2,2]});
  }`,createEmptyMap('海滩骑行道','bay',[60,16,60]));
  expect(out.visualSemantics.zones.find(z=>z.id.includes('rest'))?.materialId).toBeTruthy();
},30000);

it('shares actual junctions between visible roads when building an outdoor study',async()=>{
  const m=await build('集市',`function plan(api){
    api.routeNetwork({id:'lanes',nodes:[{id:'a',point:[-12,2]},{id:'b',point:[3,2]},{id:'c',point:[3,-9]}],
      edges:[{id:'road',from:'a',to:'b',width:3,surface:'soil'},{id:'alley',from:'b',to:'c',width:2,surface:'soil'}]});
    api.place({assetId:'@8417cc98',position:[9,12]});
  }`,createEmptyMap('小巷','lanes',[60,16,60]));
  expect(m.guides).toHaveLength(2);
  expect(m.guides[0].points.at(-1)).toEqual(m.guides[1].points[0]);
  expect(m.visualSemantics.zones.filter(z=>z.region?.kind==='path')).toHaveLength(2);
},30000);

it('leaves a continuous lane on tagged walkable spans with a centered perch request',async()=>{
  const out=await build('山岭垛墙',`function plan(api){
    const [host]=api.bay({x:3,z:4,width:6,rotationY:Math.PI/2,layers:[['@b1aa7349',5.12,4.22]]});
    api.perch({host,assetId:'@8417cc98',dimensions:[1,1,1]});
  }`,createEmptyMap('山岭垛墙','wall',[60,16,60]));
  const rider=out.objects.find(o=>o.assetId?.includes('8417cc98'))!;
  const side=Math.abs(rider.transform.position[0]-3);
  expect(side).toBeGreaterThan(.95);
  expect(side).toBeLessThan(1.19);
  expect(rider.transform.position[2]).toBeCloseTo(4,1);
},30000);

it('keeps a street center clear of furniture while preserving reference paths and raised props',async()=>{
  const m=await build('石拱廊',`function plan(api){
    const g=api.place({assetId:'@ac21f605',position:[0,0],dimensions:[6,4,4]});
    const entrance=api.approach(g);
    if(!entrance.through || entrance.front[1]<2)throw Error('missing_door');
    api.route({id:'arrival',points:[[0,18],entrance.front],width:3,surface:'soil'});
    api.route({id:'guide',points:[[6,18],[6,2]],width:3,surface:'none'});
    for(const p of [[0,9],[6,9],[0,5,9],[2.3,9]])api.place({assetId:'@8417cc98',position:p});
  }`,createEmptyMap('通廊','front',[60,16,60]));
  expect(m.objects.filter(o=>o.assetId?.includes('8417cc98'))).toHaveLength(3);
},30000);

it('checks an actor against the actual arch piers without closing its passage',async()=>{
  const m=await build('石拱廊',`function plan(api){
    api.place({assetId:'@ac21f605',position:[0,0],rotationY:Math.PI/2,dimensions:[8,5,3],role:'structure'});
    for(const p of [[0,0],[0,3.45],[3.45,0],[0,6,3.45]])api.place({assetId:'@8417cc98',position:p});
  }`,createEmptyMap('通廊','front',[60,16,60]));
  const actors=m.objects.filter(o=>o.assetId?.includes('8417cc98'));
  expect(actors).toHaveLength(3);
  expect(actors.some(o=>o.transform.position[1]<2 && o.transform.position[2]>3)).toBe(false);
},30000);

it('aligns the usable deck to the shore by the planks rather than posts or the model base',async()=>{
  const m=await build('海港渔村和系船桩木码头',`function plan(api){
    api.place({assetId:'@ed3e3ece',position:[0,0],dimensions:[4,2.29,8],walkY:.62});
    api.place({assetId:'@ed3e3ece',position:[8,.62,0],dimensions:[4,2.29,8]});
  }`,createEmptyMap('码头','deck',[60,16,60]));
  const decks=m.objects.filter(o=>o.assetId?.includes('ed3e3ece'));
  expect(decks.map(o=>o.transform.position[1])).toEqual([expect.closeTo(-1.08,2),expect.closeTo(.62,2)]);
},30000);

it('continues a declared arrival lane inside a through entrance',async()=>{
  const m=await build('石拱廊',`function plan(api){
    const id=api.place({assetId:'@ac21f605',position:[0,0],dimensions:[8,5,4],role:'structure'});
    api.route({id:'arrive',points:[[0,16],api.approach(id).front],width:3,surface:'soil'});
    for(const p of [[0,0],[0,-1],[0,-6],[5,0]])api.place({assetId:'@8417cc98',position:p});
  }`,createEmptyMap('通廊','front',[60,16,60]));
  expect(m.objects.filter(o=>o.assetId?.includes('8417cc98'))).toHaveLength(2);
},30000);

it.each([false,true])('uses the standing section rather than overhanging eaves on joined spans, custom overlap %s',async(overlap)=>{
  const m=await build('宫城',`function plan(api){
    const id=api.place({assetId:'@6a354047',position:[0,0]});
    const b=api.inspect(id);
    const lip=${overlap?0.06:0};
    for(const s of api.spans({points:[[b.max[0]-lip,0],[b.max[0]+16-lip,0]],step:8,depth:2})){
      if(lip){api.bay({...s,layers:[['@9062842c',8,2,0,s.width+.045]]});continue;}
      api.place({assetId:'@9062842c',position:[s.x,s.z],dimensions:[s.width,8,2],rotationY:s.rotationY});
    }
    api.place({assetId:'@9062842c',position:[-14,0],dimensions:[8,8,2]});
  }`,createEmptyMap('入口','join',[60,16,60]));
  const [one,two,solo]=m.objects.filter(o=>o.assetId?.includes('9062842c')).map(o=>o.transform);
  expect(one.position[0]-4.5*one.scale[0]*one.size[0]).toBeCloseTo(4.2,1);
  expect(two.position[0]-4.5*two.scale[0]*two.size[0]).toBeCloseTo(one.position[0]+4.5*one.scale[0]*one.size[0],1);
  expect(9.4*solo.scale[0]*solo.size[0]).toBeCloseTo(8,1);
},30000);

it('meets both abutments at the walking top even for a thick unskinned span',async()=>{
  const m=await build('河畔散步',`function plan(api){
    api.water("water",{type:"river",points:[[0,-25],[0,25]],width:6,level:.45,depth:2,carveTerrain:true});
    const b=api.bridge({waterId:"water",crossingCenter:[0,0],direction:[1,0],dimensions:[4,1.26,9]});
    if(!b || b.walkY<.5 || b.ends.length!==2 || Math.abs(b.ends[0][0])<4)throw Error("no_landing");
    for(const p of b.ends)api.place({assetId:'@8417cc98',position:p});
  }`,createEmptyMap('过河','bridge',[60,16,60]));
  const top=m.objects.filter(o=>o.bridgePart).map(o=>o.transform.position[1]+o.transform.size[1]*o.transform.scale[1]);
  expect(top).toHaveLength(3);
  expect(m.objects.filter(o=>o.assetId?.includes("8417cc98"))).toHaveLength(0);
  for(const y of top)expect(y).toBeCloseTo(.65,2);
},30000);
