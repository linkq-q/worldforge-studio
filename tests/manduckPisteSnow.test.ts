import {buildEditableMapGroup} from '../src/client/mapRenderer';
import {executeMapCodePlan} from '../src/server/mapCodePlanner';
import {MANDALA_MATERIALS} from '../src/shared/mandalaMaterials';
import {it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {createEmptyMap,normalizeMap,sampleTerrainHeight} from '../src/shared/map';
import {applyMapOperations} from '../src/shared/mapOperations';
import {manduckRelief} from '../src/server/manduckTerrain';
import {createManduckPistes} from '../src/server/manduckTerrainSki';
import {buildTerrainSnowLayer,createTerrainSnowTexture} from '../src/client/terrainSnow';

const forms=[
 {kind:'run',id:'glade',ski:'cruise',width:9,points:[[-9,8,-20],[-9,5,-5],[-9,1,20]]},
 {kind:'run',id:'fir',ski:'sport',width:5,points:[[5,8,-20],[7,4,-5],[8,1,20]]},
 {kind:'run',id:'cable',width:4,points:[[17,8,-20],[17,1,20]]}
];
function mountain(){
 const map=createEmptyMap('高山滑雪场','test',[48,16,48]);
 map.visualSemantics.zones=[{id:'manduck:ground-base',tags:['snow'],intensity:1,center:[0,0],radius:40}];
 return map;
}

it('records the two explicit active strips, preserves their spans on save, and respects the finish opt out',()=>{
 const m=mountain(),current=JSON.stringify(m);
 const p=createManduckPistes();p.capture(forms);
 const next=normalizeMap(applyMapOperations(m,p.finish(m).operations));
 expect(next.visualSemantics.zones.map(z=>z.marking)).toEqual([undefined,'ski-cruise','ski-sport']);
 expect(JSON.stringify(m)).toEqual(current);
 const off=createManduckPistes(false);off.capture(forms);expect(off.finish(m).operations).toEqual([]);
 const plain=mountain();plain.visualSemantics.zones=[];
 expect(p.finish(plain).operations).toEqual([]);
});

it('adds small intermittent shoulders to a new active slope but never cuts original ground or a connector',()=>{
 const m=mountain(),before=JSON.stringify(m.terrain);
 const old=manduckRelief(m,{forms:forms.map(({ski,...r})=>r)},'高山滑雪场').terrain;
 const next=manduckRelief(m,{forms},'高山滑雪场').terrain;
 expect(JSON.stringify(m.terrain)).toBe(before);
 const delta=next.heights.map((v,i)=>v-old.heights[i]);
 expect(Math.max(...delta)).toBeGreaterThan(.18);
 expect(Math.max(...delta)).toBeLessThan(.8);
 expect(Math.min(...delta)).toBeGreaterThanOrEqual(-.081);
 for(let z=-20;z<=20;z+=.4){
  const diff=(x:number)=>sampleTerrainHeight({...m,terrain:next},x,z)-sampleTerrainHeight({...m,terrain:old},x,z);
  expect(Math.abs(diff(-9))).toBeLessThan(.081);
  expect(Math.abs(diff(17))).toBeLessThan(.001);
 }
 expect(()=>manduckRelief({...m,terrain:old},{forms},'高山滑雪场')).toThrow();
});

it('draws only marked snow, keeps the mesh and base material intact and releases its local texture',()=>{
 const m=mountain(),p=createManduckPistes();p.capture(forms);
 const next=applyMapOperations(m,p.finish(m).operations);
 const oldMask=createTerrainSnowTexture(m), newMask=createTerrainSnowTexture(next);
 expect(Buffer.from(oldMask.image.data.buffer).equals(Buffer.from(newMask.image.data.buffer))).toBe(true);
 oldMask.dispose();newMask.dispose();
 const field=new THREE.DataTexture(new Uint8Array(16).fill(255),2,2);
 const material=new THREE.MeshStandardMaterial({vertexColors:true});
 const old=buildTerrainSnowLayer(m,field,material)!,layer=buildTerrainSnowLayer(next,field,material)!;
 expect(layer.geometry.getAttribute('position').array).toEqual(old.geometry.getAttribute('position').array);
 const shader={uniforms:{} as Record<string,{value:THREE.DataTexture}>,vertexShader:'#include <begin_vertex>',fragmentShader:'#include <color_fragment>\n#include <roughnessmap_fragment>'};
 layer.material.onBeforeCompile(shader as never,null as never);
 const tex=shader.uniforms.uPiste?.value;
 expect(tex).toBeInstanceOf(THREE.DataTexture);
 expect(tex.image.width).toBeLessThan(1800);
 expect(tex.image.height).toBeLessThan(1800);
 expect(tex.anisotropy).toBeGreaterThanOrEqual(4);
 expect(old.material.customProgramCacheKey()).toEqual(material.customProgramCacheKey());
 expect(layer.material.customProgramCacheKey()).not.toEqual(material.customProgramCacheKey());
 let disposed=0;tex.addEventListener('dispose',()=>disposed++);layer.material.dispose();
 expect(disposed).toBe(1);
});

it('sends active ski runs through first-pass generation but leaves requested finishes alone',()=>{
 const levelDesign=JSON.stringify({idea:'山顶山庄与林间岔道', watch:[-8,8,-15],
  zones:[['peak','山顶',[0,-18,42,12],8,[4,3,1],15],['valley','山谷',[0,16,42,15],.5,[8,6,1],20],
    ['pine','松林',[17,0,13,15],3,[7,5,0],19]],routes:[['fast','fast','peak','valley']]});
 for(const preserveFinishes of [false,true]){
   const m=createEmptyMap('高山滑雪场','test',[48,16,48]);
   const draft=executeMapCodePlan('function plan(api){api.relief({forms:'+JSON.stringify(forms)+'})}',m,[],
    {mode:'final',requestMode:'generate',scope:'scene',legacyApis:false,promptMode:'main',levelDesign,
       manduckIntent:'山顶滑雪场',spatialPolicy:'diagnose',preserveFinishes});
   const out=applyMapOperations(m,draft.operations);
   expect(out.visualSemantics.zones.filter(z=>z.marking).map(z=>z.id)).toEqual(
     preserveFinishes?[]:['manduck:ski:glade','manduck:ski:fir']);
 }
});

it('keeps piste shading off the authored tile canvas, including tiles under snow',async()=>{
 let canvases=0,erasures=0;
 vi.stubGlobal('document',{createElement(){
   canvases++;
   const canvas={width:0,height:0,getContext:()=>ctx};
   const ctx:CanvasRenderingContext2D=new Proxy({
    canvas,globalCompositeOperation:'source-over',
    createRadialGradient:()=>({addColorStop(){}}),createLinearGradient:()=>({addColorStop(){}}),
    drawImage(){if(ctx.globalCompositeOperation==='destination-out')erasures++;},
    getImageData:(_x:number,_y:number,width:number,height:number)=>({width,height,data:new Uint8ClampedArray(width*height*4)})
   } as unknown as CanvasRenderingContext2D,{get:(o,k)=>Reflect.get(o,k)??(()=>undefined)});
   return canvas;
 }});
 const p=createManduckPistes();p.capture([forms[0]]);
 async function render(map:ReturnType<typeof mountain>){
   canvases=erasures=0;
   const group=await buildEditableMapGroup(map,{terrainTextureSize:32});
   try{return {canvases,erasures};}finally{group.dispose();}
 }
 try{
   for(const tiled of [true,false]){
     const m=mountain();
     if(tiled)m.visualSemantics.zones.push({id:'tile',center:[-9,0],radius:4,tags:['paving'],
       intensity:1,materialId:MANDALA_MATERIALS[0].id});
     const control=await render(m);
     expect(await render(applyMapOperations(m,p.finish(m).operations))).toEqual(control);
   }
 }finally{vi.unstubAllGlobals();}
});
