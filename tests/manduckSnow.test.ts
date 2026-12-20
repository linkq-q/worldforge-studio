import * as THREE from 'three';
import { expect, it } from 'vitest';
import { buildTerrainSnowLayer, SNOW_LAYER_THICKNESS } from '../src/client/terrainSnow';
import { createEmptyMap, type EditableMap } from '../src/shared/map';

function scene(height: (x:number,z:number)=>number) {
  const map = createEmptyMap('雪场', 'manduck-snow', [32, 16, 32]);
  map.visualSemantics.zones.push({ id:'manduck:ground-base', tags:['snow'], center:[0,0], radius:32, intensity:1 });
  map.terrain = { resolutionX:33, resolutionZ:33,
    heights:Array.from({length:33*33}, (_,i)=>height(i%33-16, Math.floor(i/33)-16)) };
  return map;
}

function layer(map: EditableMap, terrain?: { positions: number[]; indices: number[] }) {
  // Constant coverage and relief isolate snow-lighting changes from the wind texture.
  const texture = new THREE.DataTexture(new Uint8Array([255,128,128,255,255,128,128,255,
    255,128,128,255,255,128,128,255]), 2, 2);
  const material = new THREE.MeshStandardMaterial({vertexColors:true});
  const mesh = buildTerrainSnowLayer(map,texture,material,terrain?.positions,terrain?.indices)!;
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position').array;
  const colors = geometry.getAttribute('color').array;
  function at(x:number,z:number) {
    for(let i=0;i<positions.length;i+=3) if(positions[i]===x && positions[i+2]===z)
      return { r:colors[i], g:colors[i+1], b:colors[i+2], y:positions[i+1] };
    throw new Error('缺少测试顶点');
  }
  const result = { at, colors, positions, normals:geometry.getAttribute('normal').array,
    indices:geometry.getIndex()!.array, uv:geometry.getAttribute('uv').array };
  geometry.dispose();
  mesh.material.dispose();
  material.dispose();
  texture.dispose();
  return result;
}

it('曼德鸭雪场的凹地与陡坡有蓝灰层次，山脊和雪顶保留白色', () => {
  const hill = layer(scene((x,z)=>x < 0 ? Math.max(0,Math.min(8,4-z*.5)) : 4));
  const base = hill.at(-8,13), crest = hill.at(-8,-13);
  expect(crest.r).toBeGreaterThan(.81);
  expect(base.g).toBeLessThan(crest.g-.12);
  expect(base.b-base.r).toBeGreaterThan(crest.b-crest.r);
  expect(hill.at(-8,0).g).toBeLessThan(hill.at(8,0).g-.05);
  const hollow = layer(scene((x,z)=>x<0 ? Math.min(5, ((x+8)**2+z*z)*.16) : 0));
  const shade=hollow.at(-8,0);
  expect(shade.g).toBeLessThan(hollow.at(8,0).g-.06);
  expect(shade.r).toBeGreaterThan(.26);
  expect(shade.b).toBeGreaterThan(shade.g);
  expect(shade.g).toBeGreaterThan(shade.r);
});

it('只改主面为雪的新稿颜色，不动网格、法线、厚度、数据和旧雪面', () => {
  const map=scene((_,z)=>4-z*.22);
  const snapshot=JSON.stringify(map);
  const next=layer(map);
  expect(JSON.stringify(map)).toBe(snapshot);
  expect(next.at(0,0).y).toBeCloseTo(4+SNOW_LAYER_THICKNESS,6);
  map.visualSemantics.zones[0].id='older-snow';
  const old=layer(map);
  expect(old.at(0,0).r).toBeCloseTo(.76+128/255*.17);
  expect(old.colors).not.toEqual(next.colors);
  expect(next.positions).toEqual(old.positions);
  expect(next.normals).toEqual(old.normals);
  expect(next.indices).toEqual(old.indices);
  expect(next.uv).toEqual(old.uv);
  map.visualSemantics.zones.push({ id:'manduck:ground-base', tags:['soil'], center:[0,0], radius:32, intensity:1 });
  expect(layer(map).colors).toEqual(old.colors);
});

it('平整雪面不会出现高度色带，微小高差也不放大', () => {
  for(const rise of [0,.006]) {
    const map=scene(x=>5+x*rise);
    const snow=layer(map);
    map.visualSemantics.zones[0].id='ordinary-snow';
    expect(snow.colors).toEqual(layer(map).colors);
  }
});

it('阶地的单级转折不会在雪层留下生硬色边', () => {
  const map=scene((x,z)=>x<0 ? (z<0?7:1) : 0);
  map.terrain.style='terrace';
  const tinted=layer(map);
  map.visualSemantics.zones[0].id='other-snow';
  const old=layer(map);
  let jump=0;
  for(let i=0;i<tinted.indices.length;i+=3) for(let j=0;j<3;j++) {
    const a=tinted.indices[i+j]*3, b=tinted.indices[i+(j+1)%3]*3;
    jump=Math.max(jump, Math.abs(tinted.colors[a]/old.colors[a]-tinted.colors[b]/old.colors[b]));
  }
  expect(jump).toBeLessThan(.16);
  expect(jump).toBeGreaterThan(0);
});

it('只在宽阔的压雪面增加浅蓝层次，叠放不加深，路线、峰顶和碰撞用的地形不变', () => {
  const map = scene(x => 4 + x*.2);
  const empty = layer(map);
  const piste = { id:'code:race-basin', center:[0,0] as [number,number], radius:15,
    tags:['snow' as const], intensity:1, region:{ kind:'path' as const, points:[[-14,0],[14,0]] as Array<[number,number]>, width:10 } };
  map.visualSemantics.zones.push({...piste,id:'code:route:fast'}, {...piste,region:{...piste.region,width:3}});
  expect(layer(map).colors).toEqual(empty.colors);
  map.visualSemantics.zones.push(piste);
  const snow = layer(map);
  expect(snow.at(0,0).r).toBeLessThan(empty.at(0,0).r-.075);
  expect(snow.at(0,0).b).toBeGreaterThan(snow.at(0,0).g);
  expect(snow.at(0,10)).toEqual(empty.at(0,10));
  expect(snow.positions).toEqual(empty.positions);
  map.visualSemantics.zones.push({...piste,id:'code:race-2'});
  expect(layer(map).colors).toEqual(snow.colors);
});

it('uses the rendered diagonal across a saddle so the terrain cannot cut through the snow', () => {
  const map = scene((x,z)=>x===0 && z===1 ? 2 : 0);
  const positions = [-1,0,0, 0,0,0, -1,0,1, 0,2,1];
  const uphill = layer(map, {positions, indices:[0,2,3, 0,3,1]});
  const valley = layer(map, {positions, indices:[0,2,1, 1,2,3]});
  expect(uphill.at(-.5,.5).y).toBeCloseTo(1+SNOW_LAYER_THICKNESS,6);
  expect(valley.at(-.5,.5).y).toBeCloseTo(SNOW_LAYER_THICKNESS,6);
  expect(positions).toEqual([-1,0,0, 0,0,0, -1,0,1, 0,2,1]);
  map.visualSemantics.zones[0].id = 'legacy';
  expect(layer(map,{positions,indices:[0,2,3, 0,3,1]}).at(-.5,.5).y).toEqual(layer(map).at(-.5,.5).y);
});
