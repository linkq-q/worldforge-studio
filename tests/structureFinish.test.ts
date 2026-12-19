import { describe, expect, it } from 'vitest';
import { normalizeInteriorArtDirection } from '../src/shared/interiorArtDirection';
import { normalizedFloorRugs } from '../src/shared/generatedFloorRugs';
import { structurePigments } from '../src/client/structureFinish';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';

describe('coherent new structure surfaces',()=>{
  const part=(id:string, color:number, x:number,y:number,z:number, w:number,h:number,d:number)=>({
    id,transform:{pos:[x,y,z]},mesh:{type:'box',params:{width:w,height:h,depth:d},color}
  });
  const board={nodes:[part('top',0xca8a4c,0,1,0,4,.2,3),part('beam',0x4d3830,0,.6,0,3,.3,.4)]};
  const stair={nodes:[part('tread',0xc5cbcf,0,.4,0,2,.15,.5),part('post',0x244355,-.9,1,0,.15,1,.15)]};
  it('picks the board walking surface, not the beam, and leaves differently painted rails intact',()=>{
    const colors=structurePigments(stair,'steps',board);
    expect(colors.get('post')!.getHex()).toBe(0x244355);
    expect(colors.get('tread')!.r).toBeGreaterThan(colors.get('tread')!.b);
    expect(stair.nodes[0].mesh.color).toBe(0xc5cbcf);
  });
  it('controls bright neutral walking surfaces and leaves board-free pigments alone',()=>{
    const steel={nodes:[part('sheet',0xd0d2d3,0,1,0,4,.2,3)]};
    const steelTone=structurePigments(stair,'steps',steel).get('tread')!;
    expect(Math.max(steelTone.r,steelTone.g,steelTone.b)).toBeLessThan(.17);
    expect(structurePigments(stair,'steps').get('tread')!.getHex()).toBe(0xc5cbcf);
  });
  it('uses the specified walking material even if the standalone ramp has no board in the map',()=>{
    const honey={nodes:[part('panel',0xffcf44,0,.4,0,3,.25,6)]};
    const grain=structurePigments(honey,'slope',undefined,undefined,'mandala-alchemy-gallery-timber');
    expect(grain.get('panel')!.getHex()).not.toBe(0xffcf44);
    expect(grain.get('panel')!.r).toBeLessThan(.45);
    expect(structurePigments(honey,'slope').get('panel')!.getHex()).toBe(0xffcf44);
  });
  it('opts into pigments only for a new kit',()=>{
    const f={shape:'polygon',points:[[0,0],[3,0],[2,3]],kit:'kit-oak'};
    expect(normalizeMapFoundation(f)).not.toHaveProperty('kitFinish');
    expect(normalizeMapFoundation({...f,kitFinish:'pigment'})).toMatchObject({kitFinish:'pigment'});
  });
});
it('converts a spilling positive UV rug layout once, keeps it on the room and uses textile trims',()=>{
  const defaults={rotation:0 as const,pattern:'border' as const,seed:42,palette:['#886655','#ba8655']};
  const input=normalizeInteriorArtDirection({rugs:[
    {...defaults,shape:'rectangle',id:'left',center:[.18,.5],size:[.3,.5],materialId:'mandala-alchemy-gallery-timber'},
    {...defaults,shape:'rectangle',id:'right',center:[.83,.5],size:[.3,.5],materialId:'mandala-alchemy-stone-marble'},
    {...defaults,shape:'runner',id:'entry',center:[.5,.87],size:[.14,.22],materialId:'mandala-alchemy-rug-embroidery'}
  ]})!;
  const rugs=normalizedFloorRugs(input.rugs,[36,8,25]);
  expect(rugs[0].center[0]).toBeCloseTo(-.64,2);
  expect(rugs[1].center[0]).toBeCloseTo(.66,2);
  expect(rugs[0].materialId).toBeUndefined();
  expect(rugs[2].materialId).toBe('mandala-alchemy-rug-embroidery');
  for(const rug of rugs) for(const axis of [0,1]) expect(Math.abs(rug.center[axis])+1.4*rug.size[axis]).toBeLessThanOrEqual(1);
  expect(input.rugs[0].center[0]).toBe(.18);
});
