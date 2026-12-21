import * as THREE from 'three';
import { expect, it } from 'vitest';
import { buildMapLocalLights } from '../src/client/mapLocalLights';
import { createEmptyMap, createMapObject, createMapObjectLight, type EditableMap } from '../src/shared/map';

function hall() {
  const map = createEmptyMap('高顶大厅', 'hall', [36, 13, 24], 'voxel', 'indoor', [36, 13, 24]);
  map.lighting.indoorPreset = 'warm-workshop';
  map.assets = [{
    id: 'lamp', name: '宫灯', prompt: 'lantern', modelJson: { nodes: [] },
    light: {kind: 'point', color: '#ffaa55', intensity: 5, range: 11, offset: [0, 0, 0]},
    colliderPlan: {version: 1, boxes: [], sourceMeshCount: 0, candidateCount: 0, fallbackUsed: true},
    mode: 'voxel', createdAt: 1, updatedAt: 1
  }];
  for (let i = 0; i < 8; i++) {
    const lamp = createMapObject('宫灯', 'lamp');
    lamp.transform.position = [-10 + 3 * i, 11, 0];
    map.objects.push(lamp);
  }
  for (const x of [-6, 6]) {
    const desk = createMapObject('长桌');
    desk.transform.position = [x, 0, 0];
    map.objects.push(desk);
  }
  return map;
}

function view(map: EditableMap) {
  const groups = new Map(map.objects.map(o => {
    const group = new THREE.Group();
    group.position.set(...o.transform.position);
    return [o.id, group] as const;
  }));
  const camera = new THREE.PerspectiveCamera(70, 1.8, .1, 80);
  camera.position.set(0, 1.6, 10);
  const rig = buildMapLocalLights(map, groups);
  rig.update(camera);
  const points = () => {
    const result: THREE.PointLight[] = [];
    rig.group.traverseVisible(o => {
      if (o instanceof THREE.PointLight && o.intensity > 0) result.push(o);
    });
    return result;
  };
  return {rig, camera, points};
}

it('uses a spare shadow slot on a fitted light over an activity, without overriding a real window',()=>{
  const map=hall();
  const item=createMapObject('exhibit','featured');
  item.transform.position=[-9,0,-7];
  map.objects.push(item);
  map.assets!.push({...map.assets![0],id:'featured',light:undefined,tags:['role-anchor']});
  const spots=(rig:ReturnType<typeof view>['rig'])=>{
    const result:THREE.SpotLight[]=[];
    rig.group.traverseVisible(n=>{if(n instanceof THREE.SpotLight && n.castShadow)result.push(n)});
    return result;
  };
  const {rig,camera}=view(map);
  expect(spots(rig)).toHaveLength(1);
  const key=spots(rig)[0];
  expect(key.target.position.x).toBeCloseTo(-9);
  expect(key.target.position.z).toBeCloseTo(-7);
  expect(key.position.y).toBeLessThan(11);
  rig.setQuality(.1);
  rig.update(camera);
  expect(spots(rig)).toHaveLength(0);
  rig.setQuality(1);
  rig.setSoloObjectId(map.objects[0].id);
  rig.update(camera);
  expect(spots(rig)).toHaveLength(0);
  map.room!.openings=[{kind:'window',wall:'west',offset:-3,width:5,height:3,bottom:3,id:'w'}];
  const withWindow=spots(view(map).rig);
  expect(withWindow).toHaveLength(1);
  expect(withWindow[0].name).toBe('mapWindowLight');
});

it('keeps two separated work surfaces lit when decorative lanterns would consume the whole budget', () => {
  const {points} = view(hall());
  expect(points()).toHaveLength(6);
  const low = points().filter(l => l.position.y < 5);
  expect(low.map(l => l.position.x).sort((a, b) => a - b)).toEqual([-6, 6]);
});

it('fits inherited pendant falloff to the height of the room and leaves personal lights alone',()=>{
  const map=hall();
  const ring=map.assets![0].light!;
  ring.offset=[0,.8,0];
  const p=view(map).points().find(l=>l.position.y>8)!;
  expect(p.position.y).toBeLessThan(11);
  expect(p.distance).toBeGreaterThan(p.position.y+2);
  expect(p.intensity).toBeGreaterThan(10);
  const user=map.objects[0];
  user.light=createMapObjectLight('point');
  user.light.offset=[0,.8,0];
  user.light.range=5;
  const custom=view(map).points().find(l=>l.position.x===-10)!;
  expect(custom.position.y).toBeCloseTo(11.8);
  expect(custom.distance).toBe(5);
  map.renderSchemeId='custom';
  const untouched=view(map).points().find(l=>l.position.x!==-10 && l.position.y>8)!;
  expect(untouched.position.y).toBeCloseTo(11.8);
  expect(untouched.distance).toBe(11);
});

it('washes the surface from inside the room even if the light was built into the wall',()=>{
  const map=hall();
  map.objects.splice(1);
  map.objects[0].transform.position=[1,4,-11.7];
  const {points}=view(map);
  expect(points()).toHaveLength(1);
  expect(points()[0].position.z).toBeGreaterThan(-10.95);
  expect(points()[0].position.z).toBeLessThan(-9.5);
});

it('projects an inherited elevated spot to the actual activity plane without modifying hand-authored beams',()=>{
  const map=hall();
  map.objects.splice(1);
  const fixture=map.assets![0].light!;
  Object.assign(fixture,{kind:'spot',direction:[0,-1,0],range:7,intensity:8,offset:[0,.3,0]});
  const spots=(m:EditableMap)=>view(m).rig.group.children.find(x=>x instanceof THREE.SpotLight) as THREE.SpotLight;
  const automatic=spots(map);
  expect(automatic.position.y).toBeLessThan(11);
  expect(automatic.distance).toBeGreaterThan(13);
  expect(automatic.intensity).toBeGreaterThan(25);
  const lamp=map.objects[0];
  lamp.light={...createMapObjectLight('spot'),range:7,offset:[0,.3,0]};
  expect(spots(map).distance).toBe(7);
  expect(spots(map).position.y).toBeCloseTo(11.3);
  delete lamp.light;
  map.renderSchemeId='own';
  expect(spots(map).distance).toBe(7);
});

it('retains authored points before inherited fixtures even when the authored role is fill', () => {
  const map = hall();
  map.lighting.pointLightBudget = 6;
  for (let i = 0; i < 5; i++) {
    const light = createMapObject('手动补光');
    light.light = {...createMapObjectLight('point'), role: 'fill', color: '#ff00aa'};
    light.transform.position = [i, 2, 2];
    map.objects.push(light);
  }
  const {points} = view(map);
  expect(points()).toHaveLength(6);
  expect(points().filter(l => l.color.getHex() === 0xff00aa)).toHaveLength(5);
  expect(points().filter(l => l.position.y > 2 && l.position.y < 5)).toHaveLength(1);
});

it('keeps newly shared light soft at close range and returns overlapping positions to normal fixtures', () => {
  const map = hall();
  const fill = view(map).points().find(l => l.position.x === 6)!;
  expect(fill.intensity / Math.pow(.35, fill.decay)).toBeLessThanOrEqual(3);
  expect(fill.distance).toBeLessThanOrEqual(6);
  const nearby = createMapObject('手动重点灯');
  nearby.light = createMapObjectLight('point');
  nearby.transform.position = [6, 2.8, 0];
  map.objects.push(nearby);
  const {points} = view(map);
  expect(points()).toHaveLength(6);
  expect(points().filter(l => l.position.distanceTo(new THREE.Vector3(6, 2.8, 0)) < 1)).toHaveLength(1);
  expect(points().filter(l => l.position.y === 11)).toHaveLength(4);
});

it.each(['warm-workshop', 'gallery', 'clean-daylight'] as const)('respects quality, solo and time of day in %s', preset => {
  const map = hall();
  map.lighting.indoorPreset = preset;
  const {rig, camera, points} = view(map);
  expect(points().filter(l => l.position.y < 5)).toHaveLength(2);
  const lamps = () => points().filter(l => l.position.y === 11);
  expect(lamps()).toHaveLength(4);
  const noon = lamps()[0].intensity;
  rig.setTimeOfDay('night');
  rig.update(camera);
  expect(lamps()[0].intensity).toBeGreaterThan(noon);
  rig.setQuality(.4);
  expect(points()).toHaveLength(0);
  rig.setQuality(1);
  rig.setSoloObjectId(map.objects[0].id);
  rig.update(camera);
  expect(points()).toHaveLength(1);
  expect(points()[0].position.x).toBe(-10);
  rig.setSoloObjectId(null);
  rig.update(camera);
  expect(points()).toHaveLength(6);
});

it('returns a spare position for a single work area, and keeps tiny budgets inspectable', () => {
  const map = hall();
  map.objects.pop();
  const {points} = view(map);
  expect(points()).toHaveLength(6);
  expect(points().filter(l => l.position.y === 11)).toHaveLength(5);
  map.lighting.pointLightBudget = 1;
  const limited = view(map);
  limited.rig.setSoloObjectId(map.objects[1].id);
  limited.rig.update(limited.camera);
  expect(limited.points()).toHaveLength(1);
  expect(limited.points()[0].position.x).toBe(-7);
});

it('keeps all six model lights for outdoor, legacy, and unstyled rooms', () => {
  const map = hall();
  map.lighting.indoorPreset = 'workshop';
  expect(view(map).points().filter(l => l.position.y === 11)).toHaveLength(6);
  delete map.lighting.indoorPreset;
  expect(view(map).points().filter(l => l.position.y === 11)).toHaveLength(6);
  map.sceneMode = 'outdoor';
  map.lighting.indoorPreset = 'gallery';
  expect(view(map).points().filter(l => l.position.y === 11)).toHaveLength(6);
});
