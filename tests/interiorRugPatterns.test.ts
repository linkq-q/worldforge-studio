import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyMap, normalizeMap } from '../src/shared/map';
import { normalizeInteriorArtDirection, type ProceduralRug } from '../src/shared/interiorArtDirection';
import { renderInteriorFinishPanel } from '../src/client/interiorFinishPanel';
import { buildEditableMapGroup } from '../src/client/mapRenderer';
import { ornamentedRugTexture } from '../src/client/ornamentedRug';

beforeEach(()=>vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>null})}));
afterEach(()=>vi.unstubAllGlobals());

function sample(pattern: string, shape: ProceduralRug['shape'], materialId?:string) {
  const map = createEmptyMap('茶厅','rug-test',[36,10,18],'voxel','indoor',[36,10,18]);
  map.interiorArtDirection = normalizeInteriorArtDirection({rugs:[{
    id:'main', pattern:pattern as ProceduralRug['pattern'], materialId, shape,
    palette:['#804044','#bc8654','#ecd7a1'], center:[0,0], size:[.4,.2], rotation:0, seed:100
  }]});
  return normalizeMap(JSON.parse(JSON.stringify(map)));
}

it.each([['compass','放射罗盘'],['blossom','杏叶花团'],['inlay','阶梯镶边']])(
  'round-trips %s and shows its selected option', (pattern,caption) => {
    const map=sample(pattern,'rectangle');
    expect(map.interiorArtDirection!.rugs[0].pattern).toBe(pattern);
    expect(renderInteriorFinishPanel(map,true)).toContain(`<option value="${pattern}" selected>${caption}</option>`);
  });

it.each(['round','rectangle','runner'] as const)('matches %s UVs, keeps thread detail and bounds texture size',async shape=>{
  const out=await buildEditableMapGroup(sample('compass',shape));
  const mesh=out.group.getObjectByName('proceduralRug:main') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
  const texture=mesh.material.map!, {width,height}=texture.image as HTMLCanvasElement;
  expect(width/height).toBeCloseTo(shape==='round' ? 1 : 4, 2);
  expect(width).toBeGreaterThanOrEqual(700);
  expect(width*height).toBeLessThanOrEqual(1_350_000);
  expect(texture.anisotropy).toBeGreaterThan(1);
  expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
  expect(mesh.receiveShadow).toBe(true);
  out.dispose();
});

it('keeps the legacy canvas for saved patterns and authored textiles',async()=>{
  for (const pattern of ['border','stripe','woven','geometric','blossom','unknown']) {
    const materialId=pattern==='blossom' ? 'mandala-alchemy-rug-embroidery' : undefined;
    const map=sample(pattern,'rectangle',materialId);
    expect(map.interiorArtDirection!.rugs[0].pattern).toBe(pattern==='unknown'?'border':pattern);
    expect(map.interiorArtDirection!.rugs[0].materialId).toBe(materialId);
    const out=await buildEditableMapGroup(map);
    const rug=out.group.getObjectByName('proceduralRug:main') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    expect(rug.material.map!.image).toMatchObject({width:384,height:256});
    out.dispose();
  }
});

it('draws three distinct motifs, rotates the long axis and varies only the threads with the seed',()=>{
  function draw(pattern:string, seed:number) {
    const curves:string[]=[], threads:number[]=[];
    const context=new Proxy({} as Record<string,unknown>, {
      get(target,property) {
        if(property==='globalAlpha')return target.globalAlpha ?? 1;
        return (...args:unknown[])=>{
          if(property==='fillRect') threads.push(context.globalAlpha as number);
          else curves.push(JSON.stringify([property,args]));
        };
      }
    });
    vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>context})});
    const rug=sample(pattern,'runner').interiorArtDirection!.rugs[0];
    const texture=ornamentedRugTexture(rug,4,12,()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    });
    const image=texture.image as HTMLCanvasElement;
    expect(image.height/image.width).toBeCloseTo(3,2);
    expect(curves).toContain(JSON.stringify(['rotate',[Math.PI/2]]));
    expect(threads.length).toBeGreaterThan(100);
    texture.dispose();
    return {curves,threads};
  }
  const first=draw('compass',1);
  expect(first).toEqual(draw('compass',1));
  const otherSeed=draw('compass',2);
  expect(first.curves).toEqual(otherSeed.curves);
  expect(first.threads).not.toEqual(otherSeed.threads);
  const motifs=[first,draw('blossom',1),draw('inlay',1)];
  expect(new Set(motifs.map(m=>m.curves.join('|'))).size).toBe(3);
});
