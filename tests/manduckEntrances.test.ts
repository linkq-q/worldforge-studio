import { expect, it } from 'vitest';
import { type MapAsset, createEmptyMap, createMapObject } from '../src/shared/map';
import { approachLanes, mapApproaches } from '../src/shared/manduckEntrances';
import { measureManduckCirculation } from '../src/shared/manduckCirculation';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { moduleGuide } from '../src/server/manduckBrief';

function asset(id: string, parts: number[][], tags: string[] = []): MapAsset {
  return {
    id,
    name: id,
    prompt: id,
    mode: 'voxel',
    createdAt: 1,
    updatedAt: 1,
    tags,
    modelJson: {
      nodes: parts.map(([x, y, z, width, height, depth], i) => ({
        id: 'part' + i,
        transform: { pos: [x, y + height / 2, z] },
        mesh: { type: 'box', params: { width, height, depth } }
      }))
    },
    colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
  };
}

const portal = asset('fixture', [
  [0,0,0, 6,.1,4], [0,2.75,0, 6,.25,4],
  [-1.9,0,1.9,2.2,2.75,.2], [1.9,0,1.9,2.2,2.75,.2],
  [0,0,1.9,1.6,.71,.2], [0,0,-1.9,6,2.75,.2]
]);

it('reserves only the usable opening, in scaled world coordinates even after a turn',()=>{
  const [lane,...rest]=approachLanes(portal,[7,.2,3],Math.PI/2,[1.5,1,1]);
  expect(rest).toHaveLength(0);
  expect(lane.z).toBeCloseTo(3);
  expect(lane.x-lane.dx).toBeCloseTo(9);
  expect(lane.dx*2).toBeGreaterThanOrEqual(1.6);
  expect(lane.dz*2).toBeGreaterThanOrEqual(2.4);
  expect(lane.sill).toBeCloseTo(.71);
  expect(approachLanes(portal,[0,0,0],0,[1,.82,1])).toHaveLength(0);
  expect(approachLanes(portal,[0,0,0],0,[.5,1,1])).toHaveLength(0);
});

it('excludes windows, solid walls, open corners and tiny decorative openings',()=>{
  for(const height of [1.05,2.6]){
    const p=structuredClone(portal);
    const part=(p.modelJson as any).nodes[4];
    part.transform.pos[1]=height/2;
    part.mesh.params.height=height;
    expect(approachLanes(p,[0,0,0],0,[1,1,1])).toEqual([]);
  }
  const m=createEmptyMap();
  m.assets=[portal];
  const obj=createMapObject(portal.name,portal.id);
  m.objects=[obj];
  expect(mapApproaches(m).map(a=>a.id)).toEqual([obj.id]);
  obj.visible=false;
  expect(mapApproaches(m)).toEqual([]);
});

it('exposes named contact faces and circulation in the shared one-shot tool guide',()=>{
  for(const s of ['mount','hang','suspend','part','门前']) expect(moduleGuide).toContain(s);
});

it('measures the outside approach at standing height, including scenery placed after the door',()=>{
  const m=createEmptyMap('入口','test',[30,12,30]);
  m.assets=[portal];
  const obj=createMapObject(portal.name,portal.id);
  obj.transform.position=[0,0,0];
  m.objects=[obj];
  const plan=parseManduckPlan(JSON.stringify({idea:'测试',
    zones:[['a','起点',-6,0,6,6,0,0,0,0,0],['b','终点',6,0,6,6,0,0,0,0,0]],
    routes:[['line','fast','a','b'],['long','hide','a','b']], watch:[-7,0,0]}))!;
  const read=(y:number)=>measureManduckCirculation(m,plan,[{objectId:'other',min:[-1,y,2.75],max:[1,y+.4,3.3]}],()=>false,()=>false);
  expect(read(0).approaches?.[0]).toMatchObject({id:obj.id,open:false,blocker:'other'});
  expect(read(2.2).approaches?.[0]).toMatchObject({id:obj.id,open:true});
  // The world AABB of a turned facade extends outside the actual doorway.
  obj.transform.rotation[1]=.32;
  const self={objectId:obj.id,min:[-4,0,-3] as [number,number,number],max:[4,3,3] as [number,number,number]};
  expect(measureManduckCirculation(m,plan,[self],()=>false,()=>false).approaches?.[0].open).toBe(true);
});
