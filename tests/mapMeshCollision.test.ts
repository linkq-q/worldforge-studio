import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyMap, createMapObject, getMapCollisionBake, movePlayerPositionForMap } from '../src/shared/map';
import { MAP_ASSET_COLLIDER_PROFILE, buildModelColliderPlan } from '../src/shared/modelBounds';
import { buildMapMeshCollisionWorld, createCollisionMeshInstance, getMapMeshCollisionWorld, MeshCollisionWorld } from '../src/client/mapMeshCollision';

const VERTICAL_RING = {
  format: 2,
  nodes: [{
    id: 'ring',
    transform: {
      quat: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]
    },
    mesh: {
      type: 'torus',
      params: { radius: 2, tube: 0.25, radialSegments: 12, tubularSegments: 24 }
    }
  }]
};

describe('map mesh collision', () => {
  it('keeps a rotated unmodelled wall narrow, including its parent transform', () => {
    const map = createEmptyMap('diagonal blocker');
    const parent = createMapObject('parent');
    parent.transform.position = [3, 0, 2];
    parent.transform.rotation[1] = Math.PI / 4;
    const wall = createMapObject('wall');
    wall.parentId = parent.id;
    wall.transform.scale = [10, 4, 0.2];
    map.objects = [parent, wall];
    const world = buildMapMeshCollisionWorld(map, new Set(['scene']));
    const moved = world.moveCapsule([3, 0, 4], [0, 0, -1], 0.2, 1.6, { groundProbe: 0 });
    expect(moved.position[0]).toBeCloseTo(3, 8);
    expect(moved.position[1]).toBeCloseTo(0, 8);
    expect(moved.position[2]).toBeCloseTo(3, 8);
    const hit = world.raycastFirst([3, 2, 4], [0, 0, -1], 4);
    expect(hit?.meshId).toBe(`map:${wall.id}`);
    expect(hit?.point[2]).toBeCloseTo(2 + Math.SQRT2 * 0.1, 4);
    world.dispose();
  });

  it('does not eject a capsule from the empty space enclosed by open canopy bounds', () => {
    const roof = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2).translate(0, 4, 0).toNonIndexed();
    const post = new THREE.BoxGeometry(0.3, 4, 0.3).translate(7, 2, 7).toNonIndexed();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      ...roof.getAttribute('position').array, ...post.getAttribute('position').array
    ], 3));
    const instance = createCollisionMeshInstance('open canopy', 'scene', geometry);
    const world = new MeshCollisionWorld([instance]);
    expect(instance.closed).toBe(false);
    expect(world.moveCapsule([0, 0.1, 0], [0.2, 0, 0], 0.3, 1.8, { groundProbe: 0 }).position)
      .toEqual([0.2, 0.1, 0]);
    // The same open mesh still blocks contact with its visible roof.
    expect(world.moveCapsule([0, 2, 0], [0, 1, 0], 0.3, 1.8, { groundProbe: 0 }).position[1])
      .toBeLessThanOrEqual(2.20001);
    roof.dispose();
    post.dispose();
    geometry.dispose();
    world.dispose();
  });

  it('retains inside-solid recovery for closed boxes', () => {
    const geometry = new THREE.BoxGeometry(8, 6, 8).translate(0, 3, 0);
    const instance = createCollisionMeshInstance('solid', 'scene', geometry);
    const world = new MeshCollisionWorld([instance]);
    expect(instance.closed).toBe(true);
    const moved = world.moveCapsule([0, 1, 0], [0, 0, 0], 0.3, 1.8, { groundProbe: 0 });
    expect(new THREE.Vector3(...moved.position).distanceTo(new THREE.Vector3(0, 1, 0))).toBeGreaterThan(1);
    geometry.dispose();
    world.dispose();
  });

  it('does not dispose resident instance geometry from a non-owning aggregate index', () => {
    const source = new THREE.BoxGeometry(1, 1, 1);
    const instance = createCollisionMeshInstance('shared', 'scene', source);
    source.dispose();
    const dispose = vi.spyOn(instance.geometry, 'dispose');
    new MeshCollisionWorld([instance], false).dispose();
    expect(dispose).not.toHaveBeenCalled();
    new MeshCollisionWorld([instance]).dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('preserves a visible model opening that the legacy AABB bake seals', () => {
    const map = createEmptyMap('mesh opening');
    map.assets = [{
      id: 'ring',
      name: 'ring',
      prompt: '',
      modelJson: VERTICAL_RING,
      colliderPlan: buildModelColliderPlan(VERTICAL_RING, MAP_ASSET_COLLIDER_PROFILE),
      mode: 'voxel',
      createdAt: 1,
      updatedAt: 1
    }];
    map.objects = [{
      id: 'ring-object',
      name: 'ring',
      parentId: null,
      assetId: 'ring',
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        size: [1, 1, 1]
      },
      visible: true,
      locked: false
    }];

    const legacy = movePlayerPositionForMap(
      [0, 0.7, 2],
      [0, 0, -4],
      map,
      getMapCollisionBake(map)
    );
    const mesh = getMapMeshCollisionWorld(map).moveCapsule(
      [0, 0.7, 2],
      [0, 0, -4],
      0.38,
      1.6,
      { groundProbe: 0 }
    );

    expect(legacy[2]).toBeGreaterThan(0);
    expect(mesh.position[2]).toBeCloseTo(-2, 4);
  });

  it('deflects the same capsule when it crosses the ring mesh itself', () => {
    const map = createEmptyMap('mesh surface');
    map.assets = [{
      id: 'ring', name: 'ring', prompt: '', modelJson: VERTICAL_RING,
      colliderPlan: buildModelColliderPlan(VERTICAL_RING, MAP_ASSET_COLLIDER_PROFILE),
      mode: 'voxel', createdAt: 1, updatedAt: 1
    }];
    map.objects = [{
      id: 'ring-object', name: 'ring', parentId: null, assetId: 'ring',
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], size: [1, 1, 1] },
      visible: true, locked: false
    }];

    const moved = getMapMeshCollisionWorld(map).moveCapsule(
      [2, 0.7, 2],
      [0, 0, -4],
      0.38,
      1.6,
      { groundProbe: 0 }
    );

    expect(moved.position[2]).toBeGreaterThan(-1);
  });

  it('reuses a world across editor map wrappers until collision data changes', () => {
    const map = createEmptyMap('cached mesh world');
    const first = getMapMeshCollisionWorld(map);
    expect(getMapMeshCollisionWorld({ ...map, assets: [...(map.assets ?? [])] })).toBe(first);

    map.version += 1;
    expect(getMapMeshCollisionWorld(map)).not.toBe(first);
  });
});
