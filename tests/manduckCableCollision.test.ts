import {expect,it} from 'vitest';
import {createEmptyMap,createMapObject,getMapObjectAabbs,getMapObjectVisualAabbs,normalizeMap} from '../src/shared/map';

it('hides only newly marked cable spans from physics, including one sharing an asset with a solid',()=>{
  const m=createEmptyMap('cable','cable');
  const rod={nodes:[{id:'line',transform:{pos:[0,.05,0]},mesh:{type:'box',params:{width:8,height:.1,depth:.1}}}]};
  m.assets=[{id:'shared',name:'索道钢缆',modelJson:rod} as NonNullable<typeof m.assets>[number]];
  const line=createMapObject('索道钢缆','shared');
  line.cableRole='suspended-line';line.heightMode='fixed';line.transform.position=[0,5,0];
  const legacy=createMapObject('索道钢缆','shared');
  const cabin=createMapObject('吊厢','shared');
  const post=createMapObject('钢柱','shared');
  m.objects=[line,legacy,cabin,post];
  const restored=normalizeMap(m);
  expect(restored.objects[0].cableRole).toBe('suspended-line');
  expect(getMapObjectVisualAabbs(restored).map(b=>b.objectId)).toEqual([line.id,legacy.id,cabin.id,post.id]);
  expect(getMapObjectAabbs(restored).map(b=>b.objectId)).toEqual([legacy.id,cabin.id,post.id]);
  restored.objects[0].transform.scale[1]=3;
  expect(getMapObjectAabbs(restored).some(b=>b.objectId===line.id)).toBe(true);
  restored.objects[0].transform.scale[1]=1;
  restored.objects[0].transform.position[1]=.45;
  expect(getMapObjectAabbs(restored).some(b=>b.objectId===line.id)).toBe(true);
});