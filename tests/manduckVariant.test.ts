import { it,expect } from 'vitest';
import { safeSibling, stallDisplayCount } from '../src/server/manduckVariant';
import type { MapAsset } from '../src/shared/map';
const asset=(id:string,name:string,extras:Partial<MapAsset>={})=>({id,name,libraryId:'theme',modelJson:{},libraryMetadata:{analysisStatus:'ready'},...extras} as MapAsset);
const a=asset('a','修复台 1'), b=asset('b','修复台 2');
const size=[3,1.5,2] as [number,number,number];
it('allows only same-library same-purpose variants inside the reserved envelope',()=>{
  expect(safeSibling(a,b,size,[2.9,1.5,2])).toBe(true);
  for(const bad of [asset('c','修复柜 3'),asset('d','修复台 4',{libraryId:'x'}),a,
    asset('e','修复台 5',{libraryMetadata:{landmark:true} as never})]){
    expect(safeSibling(a,bad,size,size)).toBe(false);
  }
  expect(safeSibling(a,b,size,[3.1,1.5,2])).toBe(false);
  expect(safeSibling(a,b,size,[2,1.5,2])).toBe(false);
  expect(safeSibling(a,b,[2,1,2],[1.95,1,2])).toBe(false);
});
it('keeps a focal counter without dressing an entire market or piling onto already busy hosts',()=>{
  expect([0,1,2,3,4,5].map(i=>stallDisplayCount(i,6,0))).toEqual([2,0,0,2,0,0]);
  expect(stallDisplayCount(0,6,.4)).toBe(1);
  expect(stallDisplayCount(3,6,.4)).toBe(0);
  expect(stallDisplayCount(1,2,0)).toBe(2);
});