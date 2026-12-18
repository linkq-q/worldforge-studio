import { it, expect } from 'vitest';
import { createEmptyMap, sampleTerrainHeight, terrainPointAt } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { foundationWalkHeight } from '../src/shared/mapFoundation';

function field() {
  const map = createEmptyMap('坡道', 'local-grading', [32,12,32]);
  map.terrain = { style:'terrace',resolutionX:33,resolutionZ:33,heights:Array.from({length:1089},(_,i)=>i%33>=17?1:0) };
  map.playerHeight=1.8;
  map.playerRadius=.45;
  return map;
}
const flight="api.ramp({from:[-4,0,0],to:[4,1,0],width:3,stairs:true});";
function run(code:string, legacyApis=false, base=field()) {
  const {operations,diagnostics} = executeMapCodePlan(`function plan(api){${code}}`,base,[],{scope:'scene',promptMode:'main',legacyApis});
  const map=applyMapOperations(base,operations);
  const object=map.objects.find(o=>o.foundation?.top==='steps')!;
  return {map,object,operations,diagnostics};
}
it('aligns new ground ends to the real half-metre terraces and cuts only the narrow ramp corridor',()=>{
  const base=field(), before=structuredClone(base);
  const {map,object,operations}=run(flight,false,base);
  const f=object.foundation!;
  expect(object.transform.position[1]).toBeCloseTo(.5);
  expect(object.transform.position[1]+foundationWalkHeight(f,0,4)).toBeCloseTo(1.5);
  expect(operations.filter(o=>o.type==='terrain.set')).toHaveLength(1);
  const changed=map.terrain.heights.flatMap((v,i)=>v===base.terrain.heights[i]?[]:[terrainPointAt(base,i%33,Math.floor(i/33))]);
  expect(changed.length).toBeGreaterThan(0);
  expect(changed.every(([x,,z])=>Math.abs(z)<=1.5&&Math.abs(x)<=5)).toBe(true);
  expect(sampleTerrainHeight(map,1,0)).toBe(.5);
  expect(base).toEqual(before);
  const old=run(flight,true);
  expect(old.object.transform.position[1]).toBe(0);
  expect(old.map.terrain).toEqual(base.terrain);
});
it.each([
  "api.foundation({position:[1,4,0],support:'deck',width:10,depth:5});",
  "api.ramp({from:[1,0.5,-5],to:[1,2.5,5],width:4});",
  "api.foundation({position:[1,1.5,0],width:5,depth:5});"
])('keeps the original terrain under a crossing or platform %s',other=>{
  const base=field();
  const {map}=run(flight+other,false,base);
  expect(map.terrain).toEqual(base.terrain);
});
it('never edits the terrain at a water crossing',()=>{
  const base=field();
  base.waterBodies=[{id:'lake',name:'湖',type:'lake',level:1,depth:1,width:4,points:[[-2,-3],[5,-3],[5,3],[-2,3]]}];
  const dry=run(flight,true,base);
  expect(run(flight,false,base).map.terrain).toEqual(dry.map.terrain);
});
it('does not regrade elevated steps between two decks',()=>{
  const base=field();
  const {map,object}=run("api.foundation({position:[-6,3,0],support:'deck',width:4,depth:4});api.foundation({position:[6,4,0],support:'deck',width:4,depth:4});api.ramp({from:[-4,3,0],to:[4,4,0],width:3,stairs:true});",false,base);
  expect(map.terrain).toEqual(base.terrain);
  expect(object.transform.position[1]).toBe(3);
});
