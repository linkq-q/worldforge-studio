import * as THREE from 'three';
import {expect,it,vi} from 'vitest';
import {createEmptyMap,createMapObject,createMapObjectLight,type MapAsset} from '../src/shared/map';
import {normalizeMapFoundation} from '../src/shared/mapFoundation';
import {workshopLighting} from '../src/client/manduckWorkshopLighting';
import {buildIndoorBounce} from '../src/client/indoorBounce';

function room() {
  const map=createEmptyMap('任意题面','room',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  map.lighting.indoorPreset='warm-workshop';
  const asset:MapAsset={
    id:'a',name:'item',mode:'voxel',prompt:'',createdAt:1,updatedAt:1,
    light:{kind:'point',color:'#ffc17a',range:9,intensity:4,offset:[0,0,0]},
    modelJson:{nodes:[]},colliderPlan:{version:1,boxes:[],sourceMeshCount:0,candidateCount:0,fallbackUsed:true}
  };
  map.assets=[asset];
  const lamp=createMapObject('A','a');
  lamp.transform.position=[-11,4,-13.5];
  map.objects=[lamp];
  const root=new THREE.Group(), material=new THREE.MeshStandardMaterial();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(),material));
  return {root,map,lamp,material};
}

function sample(tex:THREE.Data3DTexture,x:number,y:number,z:number) {
  const {width:w,height:h,depth:d,data}=tex.image;
  const i=Math.round((x/60+.5)*(w-1))+w*(Math.round(y/13.5*(h-1))+h*Math.round((z/28.32+.5)*(d-1)));
  return [...(data as Uint8Array).slice(i*4,i*4+4)];
}

it('reduces the ambient wash far from a real opening, even without pendant lights',()=>{
  const {map,root}=room();
  map.lighting.indoorDaylight=true;
  map.objects=[];
  map.room!.openings=[{id:'window',kind:'window',wall:'west',bottom:2,width:5,height:4,offset:6}];
  const rig=buildIndoorBounce(map,root)!;
  expect(rig).toBeDefined();
  expect(sample(rig.texture,-26,4,6)[3]).toBeGreaterThan(sample(rig.texture,26,4,6)[3]+60);
  expect(sample(rig.texture,-26,4,6)[3]).toBeGreaterThan(sample(rig.texture,-26,4,-9)[3]+30);
  rig.dispose();
});

it('does not attenuate a hand-lit room that still has inherited fixtures',()=>{
  const {map,root}=room();
  const custom=createMapObject('manual');
  custom.light=createMapObjectLight('point');
  map.objects.push(custom);
  expect(buildIndoorBounce(map,root)).toBeUndefined();
});

it('lights the occupied bay and gives the other slot to a distant activity anchor',()=>{
  const {map,lamp}=room();
  lamp.transform.position=[0,11,0];
  map.assets!.push({...map.assets![0],id:'unit',name:'unit',tags:['carry-top'],light:undefined},
    {...map.assets![0],id:'lead',name:'lead',tags:['role-anchor'],light:undefined});
  const deck=createMapObject('bridge');
  deck.foundation=normalizeMapFoundation({shape:'rounded-rectangle',width:16,depth:6,top:'level',support:'deck',thickness:.4,posts:'none'})!;
  deck.transform.position=[7,4,0];
  const bare=createMapObject('a','unit'), busy=createMapObject('b','unit');
  bare.transform.position=[2,0,0];
  busy.transform.position=[11,0,0];
  const item=createMapObject('c','unit');
  item.parentId=busy.id;
  const anchor=createMapObject('d','lead'), other=createMapObject('e','unit');
  anchor.transform.position=[-5,0,-9];
  other.transform.position=[-26,0,2];
  map.objects.push(deck,bare,busy,item,other,anchor);
  const lights=workshopLighting(map,2,0)!.children.filter(l=>l instanceof THREE.PointLight);
  expect(lights).toHaveLength(2);
  expect(lights[0].position.x).toBeGreaterThan(9);
  expect(lights[0].name).toBe('shelteredWorkLight');
  expect(lights[1].position.z).toBeLessThan(-4);
});

it('keeps light at each actual fixture, across instancing and camera changes',()=>{
  const {map,lamp,root,material}=room();
  const rig=buildIndoorBounce(map,root)!;
  const tex=rig.texture;
  const [r,g,b]=sample(tex,-11,4,-14);
  expect(r).toBeGreaterThan(55);
  expect(r).toBeGreaterThan(g);
  expect(g).toBeGreaterThan(b);
  expect(sample(tex,12,4,-14)[0]).toBeLessThan(r*.25);
  const shader={...THREE.ShaderLib.standard,uniforms:{} as Record<string,{value:unknown}>};
  material.onBeforeCompile(shader as Parameters<typeof material.onBeforeCompile>[0],{} as THREE.WebGLRenderer);
  expect(shader.uniforms.wfRoomSpill.value).toBe(tex);
  expect(shader.fragmentShader).toContain('vViewPosition');
  expect(shader.fragmentShader).toContain('irradiance');
  rig.enable(false);
  expect(shader.uniforms.wfRoomMix.value).toBe(0);
  rig.enable(true);
  expect(shader.uniforms.wfRoomMix.value).toBe(1);
  lamp.transform.position[0]=11;
  rig.changed(lamp.id);
  rig.update();
  expect(sample(tex,-11,4,-14)[0]).toBeLessThan(r*.25);
  expect(sample(tex,11,4,-14)[0]).toBeGreaterThan(55);
  const uploads=tex.version;
  rig.update();
  expect(tex.version).toBe(uploads);
  const dispose=vi.fn();
  tex.addEventListener('dispose',dispose);
  rig.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('keeps a local pool of light under a high pendant without lifting the entire floor',()=>{
  const {map,root,lamp}=room();
  lamp.transform.position=[0,11,0];
  const rig=buildIndoorBounce(map,root)!;
  const [warm]=sample(rig.texture,0,1,0);
  expect(warm).toBeGreaterThanOrEqual(25);
  expect(sample(rig.texture,6,1,0)[0]).toBeLessThan(warm*.2);
  expect(sample(rig.texture,14,1,0)[0]).toBe(0);
  rig.dispose();
});

it('keeps far-side diffuse access in a tall side-lit hall without treating a blank wall as a window',()=>{
  const {map,root}=room();
  map.lighting.indoorDaylight=true;
  map.objects=[];
  map.room!.openings=[{id:'side',kind:'window',wall:'north',bottom:6,width:2,height:2,offset:0}];
  const rig=buildIndoorBounce(map,root)!;
  const distant=sample(rig.texture,20,1,12)[3];
  expect(distant).toBeGreaterThanOrEqual(85);
  expect(distant).toBeLessThan(sample(rig.texture,0,6.5,-13)[3]-55);
  rig.dispose();
});

it('does not repurpose a high wall sconce as a ceiling spotlight over a remote exhibit',()=>{
  const {map,root,lamp}=room();
  map.lighting.indoorPreset='gallery';
  const fixture=map.assets![0];
  fixture.tags=['wall-mounted'];
  lamp.transform.position=[-11,9,-13.5];
  const exhibit=createMapObject('X','object');
  map.assets!.push({...fixture,id:'object',tags:['role-anchor'],light:undefined});
  exhibit.transform.position=[-7,0,-8];
  map.objects.push(exhibit);
  const bounce=buildIndoorBounce(map,root)!;
  expect(sample(bounce.texture,-11,1,-13.5)[0]).toBe(0);
  expect(sample(bounce.texture,-11,9,-13.5)[0]).toBeGreaterThan(80);
  const [beam]=workshopLighting(map,1,1)!.children.filter(v=>v instanceof THREE.SpotLight);
  expect(beam.name).toBe('activityKey');
  expect(beam.position.z).toBeGreaterThan(-10);
  expect(beam.target.position.z).toBeCloseTo(-8);
  bounce.dispose();
});

it('keeps a high pendant from flooding a workstation below a solid mezzanine',()=>{
  const {map,lamp,root}=room();
  lamp.transform.position=[0,10,0];
  const deck=createMapObject('B');
  deck.transform.position=[0,5,0];
  deck.foundation=normalizeMapFoundation({shape:'rounded-rectangle',width:6,depth:6,top:'level',thickness:.3,support:'deck',posts:'none'})!;
  map.objects.push(deck);
  const rig=buildIndoorBounce(map,root)!;
  const tex=rig.texture;
  expect(sample(tex,0,1,0)[0]).toBeLessThan(sample(tex,0,6,0)[0]/3);
  expect(sample(tex,0,1,0)[3]).toBeLessThan(sample(tex,0,6,0)[3]);
  expect(tex.image.data.byteLength).toBeLessThan(1024*1024);
  rig.dispose();
});

it('leaves explicit lights, disabled lights, old rooms and saved schemes alone',()=>{
  const {map,lamp,root}=room();
  lamp.light=null;
  expect(buildIndoorBounce(map,root)).toBeUndefined();
  delete lamp.light;
  map.renderSchemeId='user';
  expect(buildIndoorBounce(map,root)).toBeUndefined();
  map.renderSchemeId=null;
  map.lighting.indoorPreset='workshop';
  expect(buildIndoorBounce(map,root)).toBeUndefined();
  map.lighting.indoorPreset='clean-daylight';
  map.sceneMode='outdoor';
  expect(buildIndoorBounce(map,root)).toBeUndefined();
});

it('puts a limited work light on the actual occupied lower floor, including a rotated mezzanine',()=>{
  const {map}=room();
  const deck=createMapObject('deck');
  deck.foundation=normalizeMapFoundation({shape:'rounded-rectangle',width:9,depth:5,top:'level',support:'deck',thickness:.35,posts:'none'});
  deck.transform.position=[15,3.8,0];
  deck.transform.rotation[1]=Math.PI/2;
  const desks=[0,-22,15].map((x,i)=>{
    const desk=createMapObject('桌'+i,'a');
    desk.name='工作台';
    desk.transform.position=[x,0,i===2 ? 2.9 : 0];
    return desk;
  });
  map.assets!.push({...map.assets![0],id:'table',name:'work unit',light:undefined});
  desks.forEach(d=>d.assetId='table');
  map.objects.push(deck,...desks);
  const rig=workshopLighting(map,2,0)!;
  const fills=rig.children.filter((o):o is THREE.PointLight=>o instanceof THREE.PointLight);
  expect(fills).toHaveLength(2);
  const low=fills.find(l=>Math.abs(l.position.x-15)<2.5 && Math.abs(l.position.z)<4.5);
  expect(low?.position.y).toBeLessThan(3.45);
  expect(low?.position.y).toBeGreaterThan(1.8);
  expect(low?.name).toBe('shelteredWorkLight');
});

it('separates every storey in stacked galleries and keeps shaded walkways readable',()=>{
  const {map,lamp,root}=room();
  lamp.transform.position=[0,7,0];
  for(const y of [4,10]){
    const deck=createMapObject('floor'+y);
    deck.transform.position=[0,y,0];
    deck.foundation=normalizeMapFoundation({shape:'rounded-rectangle',width:9,depth:9,top:'level',thickness:.3,support:'deck',posts:'none'})!;
    map.objects.push(deck);
  }
  const rig=buildIndoorBounce(map,root)!;
  expect(sample(rig.texture,0,2,0)[0]).toBe(0);
  expect(sample(rig.texture,0,6,0)[0]).toBeGreaterThan(40);
  expect(sample(rig.texture,0,2,0)[3]).toBeGreaterThan(75);
  rig.dispose();
});
