import { describe, expect, it } from 'vitest';
import {
  createEmptyMap,
  createMapObject,
  getObjectWorldTransforms,
  type MapAsset
} from '../src/shared/map';
import {
  MAX_MAP_OBJECT_HIERARCHY_DEPTH,
  mapAssetSupportSurface,
  planMapObjectAttachment,
  reparentMapObjectInPlace
} from '../src/shared/mapAttachment';
import { inspectModelSpace } from '../src/shared/modelBounds';

const asset = (id: string, radius: number, height: number): MapAsset => ({
  id,
  name: id,
  prompt: id,
  tags: [id],
  modelJson: {},
  colliderPlan: {
    version: 1,
    boxes: [{ min: [-radius, 0, -radius], max: [radius, height, radius] }],
    sourceMeshCount: 0,
    candidateCount: 1,
    fallbackUsed: true
  },
  footprintRadius: radius,
  sizeClass: height >= 3 ? 'large' : height >= 1.5 ? 'medium' : 'small',
  mode: 'asset',
  createdAt: 1,
  updatedAt: 1
});

const boxedAsset = (id: string, width: number, height: number, depth: number): MapAsset => ({
  ...asset(id, Math.max(width, depth) / 2, height),
  modelJson: {
    format: 2,
    nodes: [{
      id: `${id}-body`, transform: { pos: [0, height / 2, 0] },
      mesh: { type: 'box', params: { width, height, depth } }
    }]
  },
  colliderPlan: {
    version: 1,
    boxes: [{ min: [-width / 2, 0, -depth / 2], max: [width / 2, height, depth / 2] }],
    sourceMeshCount: 1,
    candidateCount: 1,
    fallbackUsed: false
  }
});

describe('map object attachments', () => {
  it('supports an independent prop on an internal floor using measured geometry, not the whole building top', () => {
    const hostAsset = boxedAsset('room', 6, 5, 6);
    hostAsset.modelJson = {nodes:[
      {id:'floor',transform:{pos:[10,2.1,0]},mesh:{type:'box',params:{width:6,height:0.2,depth:6}}},
      {id:'back',transform:{pos:[10,4.5,-2.9]},mesh:{type:'box',params:{width:6,height:5,depth:0.2}}}
    ]};
    const prop = boxedAsset('desk', 1, 1, 1);
    const map = createEmptyMap();
    const host = createMapObject('room', hostAsset.id);
    map.assets = [hostAsset,prop];
    map.objects = [host];
    const space = inspectModelSpace(hostAsset.modelJson);
    expect(space.interior).toBe('unknown');
    expect(space.supportSurfaces.find(surface => surface.nodeId === 'floor')!.max[1]).toBeCloseTo(0.2);
    const child = planMapObjectAttachment(map,{id:'desk',name:'desk',parentId:host.id,asset:prop,kind:'local',localPosition:[0,99,0],supportNodeId:'floor'});
    expect(child.transform.position[1]).toBeCloseTo(0.22);
    expect(() => planMapObjectAttachment(map,{id:'outside',name:'outside',parentId:host.id,asset:prop,kind:'local',localPosition:[3,0,0],supportNodeId:'floor'})).toThrow('map_attachment_support_too_small');
    expect(inspectModelSpace({}).evidence).toBe('unavailable');
  });

  it('keeps local props separate and follows the rotated host while rejecting host penetration', () => {
    const hostAsset = boxedAsset('host', 4, 3, 4);
    const prop = boxedAsset('prop', 0.5, 0.5, 0.5);
    const map = createEmptyMap();
    const host = createMapObject('host', hostAsset.id);
    host.transform.rotation[1] = Math.PI / 2;
    host.transform.position = [4, 0, 1];
    map.assets = [hostAsset, prop];
    map.objects = [host];
    const child = planMapObjectAttachment(map, {id:'prop',name:'prop',parentId:host.id,asset:prop,kind:'local',localPosition:[0,0,3]});
    map.objects.push(child);
    expect(getObjectWorldTransforms(map).get(child.id)!.position[0]).toBeCloseTo(7);
    expect(child.assetId).toBe(prop.id);
    expect(() => planMapObjectAttachment(map, {id:'inside',name:'inside',parentId:host.id,asset:prop,kind:'local',localPosition:[0,0,0]})).toThrow('map_attachment_unrelated_overlap');
  });

  it('places supported and mounted children in a movable parent hierarchy', () => {
    const baseAsset = asset('base', 2, 3);
    const tierAsset = asset('tier', 1.2, 1.5);
    const lightAsset = asset('light', 0.2, 0.6);
    const map = createEmptyMap('attachments', 'attachments-map');
    map.assets = [baseAsset, tierAsset, lightAsset];
    const base = createMapObject('Base', baseAsset.id);
    base.id = 'base-object';
    base.transform.position = [4, 0, -3];
    map.objects.push(base);

    const tier = planMapObjectAttachment(map, {
      id: 'tier-object', name: 'Tier', parentId: base.id, asset: tierAsset,
      kind: 'supported', scale: 1
    });
    map.objects.push(tier);
    const light = planMapObjectAttachment(map, {
      id: 'light-object', name: 'Light', parentId: tier.id, asset: lightAsset,
      kind: 'mounted', side: 'east', scale: 1, offset: [0, 0.25]
    });
    map.objects.push(light);

    expect(tier.parentId).toBe(base.id);
    expect(tier.heightMode).toBe('fixed');
    expect(light.parentId).toBe(tier.id);
    expect(light.transform.position[0]).toBeGreaterThan(0);
    const before = getObjectWorldTransforms(map).get(light.id)!.position;
    base.transform.position[0] += 6;
    const after = getObjectWorldTransforms(map).get(light.id)!.position;
    expect(after[0] - before[0]).toBeCloseTo(6);
  });

  it('can anchor a mounted entrance to the bottom of its host surface', () => {
    const wallAsset = boxedAsset('wall', 4, 14, 1);
    const gateAsset = boxedAsset('gate', 2, 6, 0.4);
    const map = createEmptyMap('bottom mounted entrance', 'bottom-mounted-entrance');
    map.assets = [wallAsset, gateAsset];
    const wall = createMapObject('Wall', wallAsset.id);
    wall.id = 'wall-object';
    map.objects.push(wall);

    const gate = planMapObjectAttachment(map, {
      id: 'gate-object', name: 'Gate', parentId: wall.id, asset: gateAsset,
      kind: 'mounted', side: 'south', anchorY: 'bottom'
    });

    expect(gate.transform.position[1]).toBeCloseTo(0);
  });

  it('rejects unrelated overlaps and hierarchies deeper than the bounded limit', () => {
    const baseAsset = asset('base', 2, 3);
    const tierAsset = asset('tier', 1, 1);
    const map = createEmptyMap('bounded attachments', 'bounded-attachments-map');
    map.assets = [baseAsset, tierAsset];
    const root = createMapObject('Root', baseAsset.id);
    root.id = 'root';
    map.objects.push(root);
    const first = planMapObjectAttachment(map, {
      id: 'first', name: 'First', parentId: root.id, asset: tierAsset, kind: 'supported'
    });
    map.objects.push(first);

    expect(() => planMapObjectAttachment(map, {
      id: 'overlap', name: 'Overlap', parentId: root.id, asset: tierAsset, kind: 'supported'
    })).toThrow('map_attachment_unrelated_overlap');

    let parentId = first.id;
    for (let depth = 2; depth < MAX_MAP_OBJECT_HIERARCHY_DEPTH; depth += 1) {
      const child = planMapObjectAttachment(map, {
        id: `depth-${depth + 1}`, name: `Depth ${depth + 1}`, parentId, asset: tierAsset,
        kind: 'supported', offset: [depth * 0.25, 0]
      });
      map.objects.push(child);
      parentId = child.id;
    }
    expect(() => planMapObjectAttachment(map, {
      id: 'too-deep', name: 'Too deep', parentId, asset: tierAsset, kind: 'supported'
    })).toThrow('map_attachment_depth_exceeded');
  });

  it('rests supported children on a table top under a decoration and reports the decoration footprint', () => {
    const stall: MapAsset = {
      ...asset('stall', 1.5, 1.6),
      modelJson: { format: 2, nodes: [
        { id: 'pedestal', transform: { pos: [0, 0.425, 0] }, mesh: { type: 'box', params: { width: 3, height: 0.85, depth: 2 } } },
        { id: 'top', transform: { pos: [0, 0.925, 0] }, mesh: { type: 'box', params: { width: 3, height: 0.15, depth: 2 } } },
        { id: 'roll', transform: { pos: [0.9, 1.3, -0.5] }, mesh: { type: 'box', params: { width: 0.5, height: 0.6, depth: 0.4 } } }
      ] },
      colliderPlan: { version: 1, boxes: [{ min: [-1.5, 0, -1], max: [1.5, 1.6, 1] }], sourceMeshCount: 3, candidateCount: 1, fallbackUsed: false }
    };
    const jar = boxedAsset('jar', 0.2, 0.3, 0.2);
    const surface = mapAssetSupportSurface(stall)!;
    expect(surface.y).toBeCloseTo(1);
    expect(surface.blocked).toHaveLength(1);
    expect(surface.blocked[0].min[0]).toBeCloseTo(0.65);
    expect(surface.blocked[0].max[0]).toBeCloseTo(1.15);
    expect(surface.blocked[0].min[1]).toBeCloseTo(-0.7);
    expect(surface.blocked[0].max[1]).toBeCloseTo(-0.3);
    const map = createEmptyMap('stall', 'stall-map');
    const host = createMapObject('Stall', stall.id);
    map.assets = [stall, jar];
    map.objects = [host];
    const child = planMapObjectAttachment(map, { id: 'jar', name: 'Jar', parentId: host.id, asset: jar, kind: 'supported' });
    expect(child.transform.position[1]).toBeCloseTo(1.02);
  });

  it('keeps a deep container roof as the support instead of sinking items to its floor', () => {
    const bin: MapAsset = {
      ...asset('bin', 0.25, 0.55),
      modelJson: { format: 2, nodes: [
        { id: 'floor', transform: { pos: [0, 0.035, 0] }, mesh: { type: 'box', params: { width: 0.5, height: 0.07, depth: 0.5 } } },
        { id: 'handle', transform: { pos: [0, 0.3, 0] }, mesh: { type: 'box', params: { width: 0.1, height: 0.5, depth: 0.1 } } }
      ] },
      colliderPlan: { version: 1, boxes: [{ min: [-0.25, 0, -0.25], max: [0.25, 0.55, 0.25] }], sourceMeshCount: 2, candidateCount: 1, fallbackUsed: false }
    };
    expect(mapAssetSupportSurface(bin)).toBeUndefined();
    const map = createEmptyMap('bin', 'bin-map');
    const host = createMapObject('Bin', bin.id);
    map.assets = [bin];
    map.objects = [host];
    const stacked = planMapObjectAttachment(map, { id: 'bin2', name: 'Bin 2', parentId: host.id, asset: bin, kind: 'supported' });
    expect(stacked.transform.position[1]).toBeCloseTo(0.57);
  });

  it('preserves world transforms while reparenting and rejects cycles', () => {
    const map = createEmptyMap('reparent', 'reparent-map');
    const base = createMapObject('Base');
    base.id = 'base';
    base.transform.position = [4, 1, -2];
    base.transform.rotation = [0, Math.PI / 3, 0];
    base.transform.scale = [1.5, 2, 0.75];
    const child = createMapObject('Child');
    child.id = 'child';
    child.transform.position = [7, 3, 5];
    child.transform.rotation = [0, Math.PI / 6, 0];
    child.transform.scale = [0.8, 1.2, 1.1];
    map.objects.push(base, child);
    const before = getObjectWorldTransforms(map).get(child.id)!;

    reparentMapObjectInPlace(map, child.id, base.id);
    const after = getObjectWorldTransforms(map).get(child.id)!;
    expect(after.position).toEqual(before.position.map((value) => expect.closeTo(value)));
    expect(after.rotation).toEqual(before.rotation.map((value) => expect.closeTo(value)));
    expect(after.scale).toEqual(before.scale.map((value) => expect.closeTo(value)));
    expect(() => reparentMapObjectInPlace(map, base.id, child.id)).toThrow('map_object_parent_cycle');
  });
});
