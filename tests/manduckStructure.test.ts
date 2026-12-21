import { galleryRails } from '../src/server/galleryRails';
import { getMapObjectAabbs } from '../src/shared/map';
import { expect, it } from 'vitest';
import { createEmptyMap, createMapObject, getMapObjectVisualAabbs, type MapAsset } from '../src/shared/map';
import { buildFoundationGeometry } from '../src/client/foundationGeometry';
import { inspectModelSpace } from '../src/shared/modelBounds';
import { manduckSceneLibrary, bundledSceneAsset } from '../src/server/manduckLibrary';
import { foundationVisualSkinBox, fitBoundsToBox, normalizeMapFoundation } from '../src/shared/mapFoundation';
import { structureKits, changeStructureKit } from '../src/shared/structureKit';
import { manduckStructure } from '../src/server/manduckStructure';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { applyMapOperations } from '../src/shared/mapOperations';
import type { ManduckPlan } from '../src/shared/manduckPlan';

const family = (key:string):MapAsset[] => {
  const box=(width:number,height:number,depth:number)=>({type:'box',params:{width,height,depth}});
  return ['stairs','deck','post','rail'].map((slot,i)=>({
    mode:'voxel',prompt:'木构',name:slot,createdAt:1,updatedAt:1,id:'asset-'+key+i,
    tags:['kit-'+key,'slot:'+slot,'role-structure'],
    colliderPlan:{version:1,boxes:[],sourceMeshCount:1,candidateCount:1,fallbackUsed:false},
    modelJson:{nodes:i ? [{id:slot,mesh:i===1?box(4,.44,3):i===2?box(.32,3,.32):box(3,1,.12)}]:[
      ...Array.from({length:12},(_,j)=>({id:'tread'+j,transform:{pos:[0,j*.25,j*.5-2.75]},mesh:box(2.4,.25,.5)})),
      ...[-1,1].map((s,j)=>({id:'handrail_'+j,transform:{pos:[s*1.15,1.8,0]},mesh:box(.1,1,6)}))
    ]}
  }));
};

function setup(){
  const m={...createEmptyMap('木构展厅','test',[40,11,32],'voxel','indoor',[40,11,32]),assets:family('loft')};
  const deck=createMapObject('听书阁',m.assets[1].id);
  deck.heightMode='fixed';
  deck.transform.position=[0,3.8,-7];
  deck.foundation=normalizeMapFoundation({shape:'polygon',points:[[-12,-5],[12,-5],[12,5],[-12,5]],
    top:'level',thickness:.3,support:'deck',posts:'none',kit:'kit-loft',kitFinish:'surface',material:'timber'});
  m.objects=[deck];
  m.spawnPoints=[[-14,0,8]];
  m.guides=[{id:'shortcut',name:'cut',points:[[0,-4],[0,7],[14,7]],curve:'polyline',tags:[],width:1.7,closed:false}];
  const plan:ManduckPlan={idea:'楼上听书',watch:[6,3.8,-8],ignoredRoutes:[],routes:[
    {id:'shortcut',kind:'cut',from:'upper',to:'hall'}
  ],zones:[
    {id:'upper',name:'听书阁',x:0,z:-7,y:3.8,width:24,depth:10,cover:.24,target:[6,8,0]},
    {id:'hall',name:'入口',x:0,z:5,y:0,width:32,depth:14,cover:.23,target:[8,7,1]}
  ]};
  const run=(intent='木构展厅',budget=30)=>manduckStructure(m,[deck.id],structureKits(m.assets),budget,plan,intent).objects;
  const stair=(intent?:string)=>run(intent).find(o=>o.foundation?.top==='steps');
  const screen=(z:number,x=0,w=15)=>{
    const s=createMapObject('侧屏',m.assets[2].id);
    s.heightMode='fixed'; s.transform.position=[x,3.8,z];s.transform.scale=[w/.32,.65,1];
    m.objects.push(s);
  };
  return {m,plan,deck,run,stair,screen};
}

it('fits one continuous kit stair to a cross-level shortcut without moving anything else',()=>{
  const {m,deck,run}=setup(),before=JSON.stringify(m),next=run();
  expect(JSON.stringify(m)).toBe(before);
  const flights=next.filter(o=>o.foundation);
  expect(flights).toHaveLength(1);
  expect(flights[0].foundation).toMatchObject({kit:'kit-loft',walkSurface:'continuous',top:'steps',material:'timber'});
  expect(flights[0].foundation!.depth).toBeGreaterThan(7.1);
  expect(flights[0].transform.position[2]-flights[0].foundation!.depth/2).toBeCloseTo(-2);
  expect(next.filter(o=>!o.foundation).every(o=>o.parentId===deck.id)).toBe(true);
});

it('meets the real upper floor with the visible tread and leaves headroom below every new flight',()=>{
  const {m,stair}=setup();
  const kits=structureKits(manduckSceneLibrary()).filter(k=>k.parts.stairs);
  expect(kits.length).toBeGreaterThanOrEqual(9);
  const flight=stair()!;
  for (const kit of kits) {
    const asset=kit.parts.stairs!;
    const model=asset.modelJson;
    const {parts,localBounds}=inspectModelSpace(model);
    const terminal=parts.find(p=>p.nodeId==='wf-landing-tread');
    expect(terminal,kit.id).toBeDefined();
    expect(parts.filter(p=>p.min[1]<.4 && p.min[2]>localBounds!.min[2]+.3 && p.max[1]-p.min[1]>1 && p.flatBoxTop),kit.id).toHaveLength(0);
    const obj={...flight,assetId:asset.id};
    m.assets=[asset];
    for (const rise of [3.2,5,5.6]) {
      const f={...flight.foundation!,kit:kit.id,stepHeight:rise/(flight.foundation!.stepCount-1),depth:rise*1.72};
      const fit=fitBoundsToBox(localBounds!,foundationVisualSkinBox(f,model)!);
      const top=terminal!.max.map((v,i)=>v*fit.scale[i]+fit.offset[i]);
      expect(top[1],kit.id).toBeCloseTo(rise,5);
      expect(top[2],kit.id).toBeCloseTo(f.depth/2,5);
      expect((terminal!.max[0]-terminal!.min[0])*fit.scale[0]).toBeGreaterThan(f.width*.78);
      const geo=buildFoundationGeometry(m,{...obj,foundation:f},true)!;
      const pos=geo.getAttribute('position');
      const highEnd=Array.from({length:pos.count},(_,i)=>i).filter(i=>pos.getZ(i)>f.depth/2-.04);
      expect(highEnd.length).toBeGreaterThan(0);
      expect(Math.min(...highEnd.map(i=>pos.getY(i))),kit.id).toBeGreaterThan(rise-.6);
      geo.dispose();
    }
  }
  const retired='asset-b9cfa28e-162717bc-md1';
  expect(kits.some(k=>k.parts.stairs?.id===retired)).toBe(false);
  expect(bundledSceneAsset(retired)?.id).toBe(retired);
  expect(bundledSceneAsset('asset-23936aa0-d723dc3d-md1')).toBeDefined();
});


it('meets the physical top of both handrails without closing the stair opening',()=>{
  const kits=structureKits(manduckSceneLibrary()).filter(k=>k.parts.stairs && k.parts.rail);
  for(const kit of kits) for(const rise of [3.8,5]){
    const {m,stair,deck}=setup();
    const gate=stair()!;
    const f=gate.foundation!, a=kit.parts.stairs!, railing=kit.parts.rail!;
    f.kit=deck.foundation!.kit=kit.id;
    gate.assetId=a.id;
    deck.foundation!.roomFloor=true;
    deck.assetId=kit.parts.deck!.id;
    deck.transform.position[1]=rise;
    f.stepHeight=rise/(f.stepCount-1);
    f.slope=rise/f.depth;
    m.assets=[a,railing,kit.parts.deck!];
    m.objects.push(gate);
    const {objects}=galleryRails(m,[deck.id],kits,100);
    const {localBounds,parts}=inspectModelSpace(a.modelJson);
    const fit=fitBoundsToBox(localBounds!,foundationVisualSkinBox(f,a.modelJson)!);
    const tips=parts.filter(p=>p.nodeId?.startsWith('wf-landing-rail-'));
    expect(tips,kit.id).toHaveLength(2);
    const guards=getMapObjectVisualAabbs({...m,objects:[...m.objects,...objects]})
      .filter(b=>objects.some(r=>r.id===b.objectId));
    const [x,,z]=gate.transform.position,angle=gate.transform.rotation[1];
    for(const tip of tips){
      const u=(tip.min[0]+tip.max[0])*.5*fit.scale[0]+fit.offset[0];
      const v=tip.max[2]*fit.scale[2]+fit.offset[2];
      const p=x+u*Math.cos(angle)+v*Math.sin(angle), q=z-u*Math.sin(angle)+v*Math.cos(angle);
      const h=tip.max[1]*fit.scale[1]+fit.offset[1];
      expect(v).toBeCloseTo(f.depth/2,4);
      expect(h-rise).toBeGreaterThan(.94);
      expect(guards.some(b=>Math.abs(b.max[1]-h)<.01 && b.min[0]-.01<=p && b.max[0]+.01>=p &&
        b.min[2]-.01<=q && b.max[2]+.01>=q),kit.id).toBe(true);
    }
  }
});

it('requires the entire upper turning bay, leaves a lateral exit and never bridges a notch',()=>{
  const near=setup(); near.screen(-3.9); expect(near.stair()).toBeUndefined();
  const far=setup(); far.screen(-4.17); expect(far.stair()).toBeDefined();
  const boxed=setup(); boxed.screen(-4.17); boxed.screen(-3,-4,5.2); boxed.screen(-3,4,5.2);
  expect(boxed.stair()).toBeUndefined();
  const cut=setup();
  cut.deck.foundation!.points=[[-12,-5],[12,-5],[12,5],[.1,5],[.1,1],[-.1,1],[-.1,5],[-12,5]];
  expect(cut.stair()).toBeUndefined();
});

it('keeps steps conditional and preserves reserved passages, specified exclusions and existing stairs',()=>{
  const {plan,stair,m}=setup();
  expect(stair('只许飞上夹层，不要楼梯')).toBeUndefined();
  expect(stair('仅靠飞行上层')).toBeUndefined();
  const old=stair()!;m.objects.push(old);
  expect(stair()).toBeUndefined();
  m.objects.pop();plan.routes[0].kind='fast';expect(stair()).toBeUndefined();
  plan.routes[0].kind='cut';
  m.guides.push({...m.guides[0],id:'rush',points:[[-12,1],[12,1]]});
  expect(stair()).toBeUndefined();
  m.guides.pop();plan.clear=['hall'];expect(stair()).toBeUndefined();
  plan.clear=[];m.sceneMode='outdoor';expect(stair()).toBeUndefined();
});

it('provides a wide physical stair even without a straight cut guide, leaving the lower approach and the upper edge clear',()=>{
  const {m,plan,deck,stair}=setup();
  deck.foundation!.roomFloor=true;
  m.guides=[];plan.routes=[];
  const flight=stair();
  expect(flight?.foundation).toMatchObject({top:'steps',walkSurface:'continuous'});
  const w=flight!.foundation!.width;
  expect(w).toBeGreaterThanOrEqual(3.2);
  expect(w).toBeLessThanOrEqual(4);
  const linked={...m,objects:[...m.objects,flight!]};
  const guards=galleryRails(linked,[deck.id],structureKits(m.assets),100);
  expect(guards.notes).toEqual([]);
  const [px,,pz]=flight!.transform.position,yaw=flight!.transform.rotation[1];
  const length=flight!.foundation!.depth;
  const x=px+Math.sin(yaw)*length/2,z=pz+Math.cos(yaw)*length/2;
  const boxes=getMapObjectAabbs({...linked,objects:[...linked.objects,...guards.objects]});
  const railBoxes=boxes.filter(b=>guards.objects.some(r=>r.id===b.objectId));
  expect(railBoxes.length).toBeGreaterThan(0);
  expect(railBoxes.some(b=>b.min[0]<x+.65&&b.max[0]>x-.65&&b.min[2]<z+.65&&b.max[2]>z-.65)).toBe(false);
});

it('places one stair per disconnected gallery and shares access across real same-level joints',()=>{
  const {m,plan,deck,run}=setup();
  m.guides=[];plan.routes=[];
  deck.foundation!.roomFloor=true;
  deck.foundation!.points=[[-5,-4],[5,-4],[5,4],[-5,4]];
  deck.transform.position=[-9,3.8,-7];
  const second=structuredClone(deck);
  second.id='other'; second.transform.position=[9,3.8,-7];
  m.objects.push(second);
  const stairs=()=>manduckStructure(m,[deck.id,second.id],structureKits(m.assets),100,plan,'展厅')
    .objects.filter(o=>o.foundation?.top==='steps');
  expect(stairs()).toHaveLength(2);
  second.transform.position=[1,3.8,-7];
  expect(stairs()).toHaveLength(1);
});

it('attaches broad rim and separated posts only to eligible new decks, and keeps edits within budget',()=>{
  const {run,m,plan}=setup();
  expect(manduckStructure(m,[],structureKits(m.assets),25,plan,'展厅').objects).toEqual([]);
  expect(run('展厅',1).length).toBeLessThanOrEqual(1);
  const parts=run();
  const posts=parts.filter(o=>o.assetId===m.assets[2].id);
  expect(posts.length).toBeGreaterThan(0);
  expect(posts.length).toBeLessThanOrEqual(2);
  expect(posts.every(p=>Math.abs(p.transform.position[0])>10.5 && Math.abs(p.transform.position[2])>3.5)).toBe(true);
  expect(parts.some(o=>o.name.endsWith('边梁'))).toBe(true);
  const bounds=getMapObjectVisualAabbs({...m,objects:[...m.objects,...parts]});
  for(const a of posts){
    const b=bounds.find(b=>b.objectId===a.id)!;
    expect(b.min[1]).toBeCloseTo(0);
    expect(b.max[0]-b.min[0]).toBeGreaterThan(.5);
    for(const c of posts)if(c!==a)expect(Math.hypot(a.transform.position[0]-c.transform.position[0],
      a.transform.position[2]-c.transform.position[2])).toBeGreaterThan(5);
  }
  expect(run('不要柱子').some(o=>o.assetId===m.assets[2].id)).toBe(false);
  m.objects.push(...parts);const replacement=family('jade');
  changeStructureKit(m,[...m.assets,...replacement],'kit-loft',structureKits(replacement)[0]);
  expect(parts.every(o=>o.assetId?.startsWith('asset-jade'))).toBe(true);
});

it('adds new indoor kit parts only in first-pass drafts without mutating stored layouts',()=>{
  const {m}=setup();
  m.objects=[];m.guides=[];
  const levelDesign=JSON.stringify({idea:'听书阁与入口',watch:[6,3.8,-8],zones:[
    ['upper','听书阁',[0,-7,24,10],3.8,[6,8,0],24],
    ['hall','主厅',[0,5,24,14],0,[8,7,1],23],
    ['in','入口',[-16,5,8,14],0,[2,3,0],20]
  ],routes:[['fast','fast','in','hall'],['shortcut','cut','upper','hall']]});
  const generate=(manduckIntent:string,preserveFinishes=false)=>{
    const plan=executeMapCodePlan(`function plan(api){
      api.gallery({zone:'upper',form:'straight'});
      api.route({id:'shortcut',points:[[0,-4],[0,7],[14,7]],width:1.7,surface:'none'});
    }`,m,m.assets,{scope:'scene',mode:'final',requestMode:'generate',promptMode:'main',legacyApis:false,
      levelDesign,manduckIntent,preserveFinishes,spatialPolicy:'diagnose'});
    return applyMapOperations(m,plan.operations).objects;
  };
  expect(generate('木构展厅').filter(o=>o.foundation?.top==='steps')).toHaveLength(1);
  expect(generate('木构展厅，不加楼梯').some(o=>o.foundation?.top==='steps')).toBe(false);
  expect(generate('木构展厅',true).some(o=>o.foundation?.top==='steps'||o.name.endsWith('边梁'))).toBe(false);
  expect(m.objects).toEqual([]);
});

it('uses the resolved entrance for first-pass clearance, retaining a real origin spawn if the fast route is absent',()=>{
  const {m}=setup();
  m.objects=[];m.guides=[];m.spawnPoints=[[0,0,0]];
  const levelDesign=JSON.stringify({idea:'听书阁与入口',watch:[6,3.8,-8],zones:[
    ['upper','听书阁',[0,-7,24,10],3.8,[6,8,0],24],
    ['hall','主厅',[0,9,24,12],0,[8,7,1],23],
    ['in','入口',[-16,9,8,12],0,[2,3,0],20]
  ],routes:[['fast','fast','in','hall'],['shortcut','cut','upper','hall']]});
  const compiled=(statement:string)=>{
    const plan=executeMapCodePlan(`function plan(api){
      api.gallery({zone:'upper',form:'straight'});
      api.route({id:'shortcut',points:[[0,-4],[0,7],[14,7]],width:1.7,surface:'none'});
      ${statement}
    }`,m,m.assets,{scope:'scene',mode:'final',requestMode:'generate',promptMode:'main',legacyApis:false,
      levelDesign,manduckIntent:'木构展厅',spatialPolicy:'diagnose'});
    return applyMapOperations(m,plan.operations);
  };
  const away=compiled("api.connect({id:'fast',width:2});");
  expect(away.spawnPoints[0][0]).toBeCloseTo(-16);
  expect(away.objects.filter(o=>o.foundation?.top==='steps')).toHaveLength(1);
  for(const hold of [compiled(""),compiled("api.connect({id:'fast',width:2});api.spawn([0,0],0);")]){
    expect(hold.spawnPoints[0][0]).toBeCloseTo(0);
    // A required stair must find another frontage, never take the spawn.
    const stairs=hold.objects.filter(o=>o.foundation?.top==='steps');
    expect(stairs).toHaveLength(1);
    const body=getMapObjectVisualAabbs(hold).find(b=>b.objectId===stairs[0].id)!;
    expect(body.max[0] < -1 || body.min[0] > 1 || body.max[2] < -1 || body.min[2] > 1).toBe(true);
  }
});

it('leaves a short bay clear when both corners are occupied',()=>{
  const {m,deck,run,plan}=setup();
  deck.foundation!.points=[[-4.5,-5],[4.5,-5],[4.5,5],[-4.5,5]];
  plan.routes=[];m.guides=[];
  for(const x of [-3.1,3.1]){
    const cabinet=createMapObject('长柜',m.assets[2].id);
    cabinet.heightMode='fixed';
    cabinet.transform.position=[x,0,-2.5];cabinet.transform.scale=[2.6/.32,.65,1/.32];
    m.objects.push(cabinet);
  }
  const front=run().filter(o=>o.name.endsWith('承柱') && o.transform.position[2]>4);
  expect(front).toHaveLength(0);
});

it('guards the full perimeter of every new occupied gallery, not only two segments, and keeps the real stair head open',()=>{
  const {m,deck,stair}=setup();
  const gate=stair()!;
  m.objects.push(gate);
  const {objects,notes}=galleryRails(m,[deck.id],structureKits(m.assets),100);
  expect(notes).toEqual([]);
  expect(objects.length).toBeGreaterThan(12);
  expect(objects.every(o=>o.parentId===deck.id && o.assetId===m.assets[3].id)).toBe(true);
  const guard=getMapObjectAabbs({...m,objects:[...m.objects,...objects]}).filter(b=>objects.some(o=>o.id===b.objectId));
  const blocks=(x:number,z:number)=>guard.some(b=>b.min[1]<=4.35 && b.max[1]>4.35 && x>=b.min[0]-.2 && x<=b.max[0]+.2 && z>=b.min[2]-.2 && z<=b.max[2]+.2);
  for(let i=-119;i<=119;i++){
    const x=i/10;
    expect(blocks(x,-12)).toBe(true);
    if(Math.abs(x)<gate.foundation!.width/2-.24) expect(blocks(x,-2)).toBe(false);
    if(Math.abs(x)>gate.foundation!.width/2+.25) expect(blocks(x,-2)).toBe(true);
  }
  // A path drawn on the floor below is not a door.
  m.objects.pop();
  const full=galleryRails(m,[deck.id],structureKits(m.assets),100);
  expect(full.objects.some(o=>Math.abs(o.transform.position[0])<1.61 && o.transform.position[2]>4.7)).toBe(true);
  const limited=galleryRails(m,[deck.id],structureKits(m.assets),3);
  expect(limited.notes.join('')).toContain('护栏');
});
it('butts two perpendicular rail ends at a corner without double-thick overlapping posts',()=>{
  const {m,deck}=setup();
  deck.foundation!.roomFloor=true;
  const rails=galleryRails(m,[deck.id],structureKits(m.assets),100).objects;
  const boxes=getMapObjectAabbs({...m,objects:[deck,...rails]}).filter(b=>b.objectId!==deck.id);
  expect(boxes.length).toBeGreaterThanOrEqual(4);
  for(const [i,a] of boxes.entries()) for(const b of boxes.slice(i+1)){
    if(a.objectId===b.objectId) continue;
    const depth=a.min.map((v,k)=>Math.min(a.max[k],b.max[k])-Math.max(v,b.min[k]));
    expect(Math.min(...depth)).toBeLessThan(.002);
  }
  for(const dx of [-1,1]) for(const dz of [-1,1]){
    const x=dx*11.91,z=-7+dz*4.91;
    expect(boxes.some(b=>x>=b.min[0]&&x<=b.max[0]&&z>=b.min[2]&&z<=b.max[2])).toBe(true);
  }
});

it('meets a same-height landing, follows both returns of an atrium, and leaves no gap for a lower slab',()=>{
  const {m,deck}=setup();
  deck.foundation!.points=[[-8,-5],[8,-5],[8,5],[3,5],[3,0],[-3,0],[-3,5],[-8,5]];
  const bridge=createMapObject('接桥',m.assets[1].id);
  bridge.transform.position=[5,3.8,1];bridge.heightMode='fixed';
  bridge.foundation=normalizeMapFoundation({shape:'rounded-rectangle',width:2,depth:6,cornerRadius:0,support:'deck',posts:'none'});
  m.objects.push(bridge);
  const guards=()=>galleryRails(m,[deck.id],structureKits(m.assets),100).objects;
  const at=(x:number,z:number)=>getMapObjectVisualAabbs({...m,objects:[...m.objects,...guards()]}).some(b=>b.objectId!==bridge.id && b.objectId!==deck.id && b.min[0]-.2<x && b.max[0]+.2>x && b.min[2]-.2<z && b.max[2]+.2>z);
  expect(at(5,-2)).toBe(false);
  expect(at(7,-2)).toBe(true);
  expect(at(0,-7)).toBe(true);
  expect(at(3,-4)).toBe(true);
  expect(at(0,-2)).toBe(false);
  bridge.transform.position[1]=1;
  expect(at(5,-2)).toBe(true);
});
it('keeps a neutral classroom out of the industrial kit and reserves automatic posts for requested architecture',()=>{
  const {m}=setup();m.name='城市讲堂';m.objects=[];m.guides=[];
  const packs=[...family('foundry'),...family('loft')];
  m.assets=packs;
  const levelDesign=JSON.stringify({idea:'讲堂',watch:[6,3.8,-8],zones:[
    ['upper','备课与资料台',[0,-7,24,10],3.8,[6,8,0],24],
    ['hall','主厅',[0,5,24,14],0,[8,7,1],23],
    ['in','入口',[-16,5,8,14],0,[2,3,0],20]
  ],routes:[['fast','fast','in','hall'],['shortcut','cut','upper','hall']]});
  const result=executeMapCodePlan("function plan(api){api.gallery({zone:'upper',form:'straight'});api.connect({id:'shortcut'})}",m,packs,
    {scope:'scene',mode:'final',requestMode:'generate',promptMode:'main',legacyApis:false,manduckIntent:'两层讲堂',levelDesign});
  const built=applyMapOperations(m,result.operations);
  expect(built.objects.find(o=>o.foundation?.support==='deck')?.foundation).toMatchObject({kit:'kit-loft',roomFloor:true});
  expect(built.objects.some(o=>o.name.endsWith('承柱'))).toBe(false);
  expect(built.objects.filter(o=>o.name.endsWith('护栏')).length).toBeGreaterThan(4);
});

it('omits a vacant automatic upper layer without removing an explicitly requested one',()=>{
  const {m}=setup();m.objects=[];m.guides=[];
  const levelDesign=JSON.stringify({idea:'讲堂',watch:[6,0,5],zones:[
    ['upper','备课与资料台',[0,-7,24,10],3.8,[6,8,0],24],
    ['hall','主厅',[0,5,24,14],0,[8,7,1],23],
    ['in','入口',[-16,5,8,14],0,[2,3,0],20]
  ],routes:[['fast','fast','in','hall'],['return','cut','hall','in']]});
  function add(intent:string,extra=''){
    const script="function plan(api){api.gallery({zone:'upper',form:'straight'});api.connect({id:'fast'});"+extra+"}";
    const result=executeMapCodePlan(script,m,m.assets,{scope:'scene',mode:'final',requestMode:'generate',
      promptMode:'main',legacyApis:false,manduckIntent:intent,levelDesign});
    return applyMapOperations(m,result.operations).objects.some(o=>o.foundation?.support==='deck');
  }
  expect(add('简约讲堂')).toBe(false);
  expect(add('带夹层的讲堂')).toBe(true);
  expect(add('简约讲堂',"api.place({name:'备课台',position:[0,3.8,-7],terrain:false,size:[3,1,1]});")).toBe(true);
});

it('ties a new gallery back to solid wall with its own kit while leaving the floor and openings clear',()=>{
  const {m,deck,run}=setup();
  const wall=-m.room!.size[2]/2+m.room!.wallThickness;
  deck.transform.position[2]=wall+.025+5;
  deck.foundation!.roomFloor=true;
  m.room!.openings=[{id:'arch',kind:'door',wall:'north',width:8,height:4.25,bottom:0,offset:0}];
  const beams=()=>run('精装展厅，不要楼梯').filter(o=>o.name.endsWith('托梁')||o.name.endsWith('托座'));
  const links=beams();
  expect(links.length).toBeGreaterThanOrEqual(4);
  expect(links.filter(o=>o.name.endsWith('托座')).length).toBe(links.length/2);
  const withLinks={...m,objects:[deck,...links]};
  const bounds=getMapObjectVisualAabbs(withLinks).filter(b=>links.some(o=>o.id===b.objectId));
  expect(bounds).toHaveLength(links.length);
  for(const b of bounds){
    expect(b.min[2]).toBeCloseTo(wall,2);
    expect(b.min[1]).toBeGreaterThanOrEqual(2.5);
    expect(b.min[0]>=4 || b.max[0]<=-4).toBe(true);
    expect(b.max[2]).toBeLessThan(deck.transform.position[2]+5);
  }
  const replacement=family('stage');
  changeStructureKit(withLinks,[...m.assets,...replacement],'kit-loft',structureKits(replacement)[0]);
  expect(links.every(o=>o.assetId===replacement[1].id)).toBe(true);
});

it('keeps freestanding, low, old or intentionally floating decks clear of wall brackets',()=>{
  const {m,deck,run}=setup();
  const has=(intent='听书阁',n=30)=>run(intent,n).some(o=>/托梁|托座/.test(o.name));
  deck.foundation!.roomFloor=true;
  expect(has()).toBe(false);
  deck.transform.position[2]=-m.room!.size[2]/2+m.room!.wallThickness+.025+5;
  expect(has('悬浮听书阁')).toBe(false);
  expect(has('听书阁',1)).toBe(false);
  deck.foundation!.roomFloor=undefined;
  expect(has()).toBe(false);
  deck.foundation!.roomFloor=true;
  deck.transform.position[1]=3.15;
  expect(has()).toBe(false);
});

it('sets wide end cheeks against real walls only where the service side remains clear',()=>{
  const {m,deck,run}=setup();
  const wall=-m.room!.size[2]/2+m.room!.wallThickness;
  deck.transform.position[2]=wall+.025+5;
  deck.foundation!.roomFloor=true;
  const cheeks=(intent:string)=>run(intent).filter(o=>o.name.endsWith('墙垛'));
  const sides=cheeks('展厅');
  expect(sides).toHaveLength(2);
  const box=getMapObjectVisualAabbs({...m,objects:[deck,...sides]})
    .filter(b=>sides.some(o=>o.id===b.objectId));
  expect(box).toHaveLength(2);
  for (const b of box){
    expect(b.min[2]).toBeCloseTo(wall,2);
    expect(b.min[1]).toBeCloseTo(0);
    expect(b.max[0]-b.min[0]).toBeGreaterThanOrEqual(1.8);
    expect(b.max[2]-b.min[2]).toBeLessThan(.85);
  }
  expect(cheeks('不要支撑')).toHaveLength(0);
  m.spawnPoints=[[sides[0].transform.position[0],0,wall+.45]];
  expect(cheeks('展厅')).toHaveLength(1);
});
