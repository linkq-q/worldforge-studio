import { it,expect } from 'vitest';
import {createEmptyMap, type MapAsset, type MapObject} from '../src/shared/map';
import { courtSport, playingCourts } from '../src/shared/playingCourts';

const size:[number,number,number]=[60,13.5,28.32];
const net=(x:number,z:number,sport='volleyball',yaw=Math.PI/2)=>({
  id:String(x),visible:true,courtSport:sport,transform:{position:[x,0,z],size:[9.8,3.22,.62],rotation:[0,yaw,0]}
} as MapObject);

it('uses actual net position and heading, supports practice pairs without guessing from a room title',()=>{
  expect(courtSport('软柱球网','训练排球网','体育馆')).toBe('volleyball');
  expect(courtSport('双打球网','','室内羽毛球')).toBe('badminton');
  expect(courtSport('球网袋','装网球','室内羽毛球')).toBeUndefined();
  const m=createEmptyMap('训练','aa',size,'voxel','indoor',size);
  m.objects=[net(-1,-6.62),net(19,7.45)];
  const courts=playingCourts(m);
  expect(courts).toHaveLength(2);
  expect(courts[0]).toMatchObject({width:9,length:18,x:-1,z:-6.62,yaw:Math.PI/2});
  m.objects=[net(0,0,'badminton',0),net(-29,8),net(.2,0)];
  expect(playingCourts(m)).toHaveLength(1);
  m.objects=[net(1,0,'')];
  expect(playingCourts(m)).toEqual([]);
});
it('keeps the fixture identity and true span when a script renames a net and uses model units',()=>{
  expect(courtSport('西练习网','','球馆','羽毛球网')).toBe('badminton');
  const m=createEmptyMap('训练','aa',size,'voxel','indoor',size);
  const o=net(0,0,'badminton',0);
  o.assetId='net';
  o.transform.size=[1,1,1];
  o.transform.scale=[.5,1,1];
  m.assets=[{id:'net',modelJson:{type:'lowpoly',format:2,nodes:[{id:'post',transform:{pos:[0,1,0]},mesh:{type:'box',params:{width:12.5,height:2,depth:.4}}}]}} as unknown as MapAsset];
  m.objects=[o];
  expect(playingCourts(m)[0]?.width).toBeCloseTo(6.1);
});
it('requires opposed hoops and respects existing line work',()=>{
  const m=createEmptyMap('活动','aa',size,'voxel','indoor',size);
  m.objects=[net(-12,0,'basketball'),net(12,0,'basketball')];
  expect(playingCourts(m)).toEqual([]);
  m.objects[1].transform.rotation[1]=-Math.PI/2;
  expect(playingCourts(m)[0]).toMatchObject({x:0,z:0,sport:'basketball'});
  m.visualSemantics.zones.push({id:'stripe',marking:'chalk',center:[0,0],radius:2,tags:['paving'],intensity:1});
  expect(playingCourts(m)).toHaveLength(0);
});
