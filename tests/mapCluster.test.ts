import { describe, expect, it } from 'vitest';
import { createEmptyMap, type MapAsset } from '../src/shared/map';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

const options = { scope: 'scene', promptMode: 'main', spatialPolicy: 'diagnose', legacyApis: false } as const;
const code = `function plan(api) {
  api.route({id:'lane', points:[[0,-14],[0,14]], width:2});
  api.place({name:'existing', position:[6,0], dimensions:[3,1,3]});
  const refs = api.cluster({center:[0,0], radius:10, passage:1.2, formation:'courtyard',
    items:Array.from({length:4}, (_,i)=>({name:'shed'+i, dimensions:[3,2,2]}))});
  if (new Set(refs).size !== 4) throw new Error('missing cluster references');
}`;

describe('Scene Code cluster placement', () => {
  it('replays a generated family at the same positions after resolving its assets', () => {
    const map = createEmptyMap('yard', 'cluster-replay', [30, 8, 30]);
    const plan = `function plan(api) {
      const key = api.requireAsset({key:'bin',name:'bin',prompt:'wooden bin',dimensions:[1,1,1],role:'environment'});
      for (const x of [-5,5]) api.cluster({center:[x,0], radius:4, passage:1, formation:'cluster',
        items:Array.from({length:3}, ()=>({assetId:api.asset(key),dimensions:[1,1,1]}))});
    }`;
    const bin: MapAsset = {
      id: 'asset-bin', name: 'bin', prompt: 'wooden bin', tags: [], mode: 'voxel', createdAt: 1, updatedAt: 1,
      modelJson: {}, colliderPlan: { version: 1, boxes: [], sourceMeshCount: 0, candidateCount: 0, fallbackUsed: true }
    };
    const draft = executeMapCodePlan(plan, map, [], { ...options, mode: 'discovery' });
    const result = executeMapCodePlan(plan, map, [bin], { ...options, assetBindings: new Map([['bin', [bin]]]) });
    const objects = result.operations.flatMap(op => op.type === 'object.add' ? [op.object] : []);
    expect(objects.map(o => o.assetId)).toEqual(Array(6).fill(bin.id));
    expect(objects.map(o => o.transform?.position)).toEqual(
      draft.operations.flatMap(op => op.type === 'object.add' ? [op.object.transform?.position] : []));
  });

  it('reads each missing footprint from its asset in discovery and binding, without changing explicit sizes', () => {
    const map = createEmptyMap('hall', 'cluster-catalog', [36, 8, 28], 'voxel', 'indoor', [36, 8, 28]);
    const make = (id: string, width: number): MapAsset => ({
      id, name: id, prompt: id, tags: [], mode: 'voxel', createdAt: 1, updatedAt: 1,
      modelJson: { nodes: [{ id: 'b', mesh: { type: 'box', params: { width, depth: 1, height: 1 } } }] },
      colliderPlan: { version: 1, boxes: [], sourceMeshCount: 1, candidateCount: 1, fallbackUsed: false }
    });
    const seat = make('seat', 1.25), desk = make('desk', 2.5);
    const script = `function plan(api) {
      api.requireAsset({key:'desk',name:'desk',prompt:'oak desk',dimensions:[2.5,1,1],role:'functional'});
      const refs = api.cluster({center:[0,0], radius:6, passage:1.3, formation:'cluster', items:[
        {assetId:api.asset('desk')}, {assetId:'seat'}, {assetId:'seat',dimensions:[1.4,1,1]}]});
      if (new Set(refs).size !== 3) throw new Error('missing group members');
    }`;
    const opts = { ...options, manduckIntent:'hall' };
    const placed = (draft: boolean) => executeMapCodePlan(script, map, draft ? [seat] : [seat, desk], {
      ...opts, mode: draft ? 'discovery' : 'final', assetBindings: new Map([['desk', [desk]]])
    }).operations.flatMap(op => op.type === 'object.add' ? [op.object] : []);
    const objects = placed(false);
    expect(objects.map(x => x.assetId)).toEqual(['desk','seat','seat']);
    expect(objects.map(x => x.transform?.position)).toEqual(placed(true).map(x => x.transform?.position));
    const [x,,z] = objects[1].transform!.position!;
    expect(Math.hypot(x,z)).toBeGreaterThanOrEqual((Math.hypot(2.5,1)+Math.hypot(1.25,1))/2+1.3-1e-6);
    expect(objects[2].transform?.size).toEqual([1.4,1,1]);
    for (const value of ["name:'unknown'", "assetId:'seat', dimensions:[0,1,1]", "assetId:'seat', dimensions:null"]) {
      expect(() => executeMapCodePlan(script.replace("assetId:'seat'", value), map, [seat], {
        ...opts, mode:'discovery'
      })).toThrow(/invalid_map_code_cluster/);
    }
  });

  it('keeps the rest of a Manduck draft if a valid group cannot fit, including when a later prop uses its host', () => {
    const map = createEmptyMap('hall','oversubscribed',[36,8,28],'voxel','indoor',[36,8,28]);
    const script = `function plan(api) {
      api.place({position:[-8,0,0],dimensions:[2,1,1],name:'desk'});
      const [host] = api.cluster({center:[4,2],radius:4.5,passage:1.15,formation:'cluster',groupId:'cargo',
        items:[{name:'shelf',dimensions:[2.35,1.62,2.05]},{name:'box',dimensions:[1.38,1.24,1.23]}]});
      api.dress({hostId:host,items:[{assetId:'book'}]});
      api.place({position:[8,0,0],dimensions:[2,1,1],name:'cabinet'});
    }`;
    const opts = { ...options, manduckIntent:'hall' };
    const result = executeMapCodePlan(script, map, [], opts);
    expect(result.operations.flatMap(op => op.type === 'object.add' ? [op.object.name] : [])).toEqual(['desk','cabinet']);
    expect(result.diagnostics?.some(d => !d.repaired && /cargo.*4\.5.*4\.56/.test(d.message))).toBe(true);
    expect(() => executeMapCodePlan(script, map, [], options)).toThrow(/cluster_no_fit/);
    expect(() => executeMapCodePlan(script.replace('1.15','-1'), map, [], opts)).toThrow(/invalid_map_code_cluster/);
  });

  it('keeps a court open, faces inwards and respects prior placements, routes and passage width', () => {
    const map = createEmptyMap('yard', 'yard', [30, 8, 30]);
    function place(seed: number) {
      const plan = executeMapCodePlan(code, { ...map, seed }, [], options);
      return plan.operations.flatMap(op => op.type === 'object.add' && op.object.name?.startsWith('shed')
        ? [op.object.transform!] : []);
    }
    const items = place(4);
    expect(items).toHaveLength(4);
    expect(place(4)).toEqual(items);
    expect(place(5)).not.toEqual(items);
    for (const [i, item] of items.entries()) {
      const [x,,z] = item.position!;
      expect(Math.hypot(x,z)).toBeGreaterThan(3);
      expect(Math.abs(x)).toBeGreaterThanOrEqual(1 + Math.hypot(3,2)/2);
      expect(Math.hypot(x-6,z)).toBeGreaterThanOrEqual(3);
      expect(Math.cos(item.rotation![1] - Math.atan2(-x,-z))).toBeCloseTo(1);
      for (const other of items.slice(0,i)) {
        expect(Math.hypot(x-other.position![0],z-other.position![2])).toBeGreaterThanOrEqual(Math.hypot(3,2)+1.2-1e-6);
      }
    }
  });

  it('anchors an indoor activity group on the floor and reports impossible layouts', () => {
    const map = createEmptyMap('room', 'room', [20, 6, 20], 'voxel', 'indoor', [12, 4, 10]);
    const plan = `function plan(api) {
      api.cluster({center:[0,0], radius:4, passage:0.9, formation:'cluster',
        items:[{name:'desk',dimensions:[2,1,1]}, {name:'chair',dimensions:[0.6,1,0.6]}]});
    }`;
    const items = executeMapCodePlan(plan, map, [], options).operations.flatMap(op => op.type === 'object.add' ? [op.object] : []);
    expect(items).toHaveLength(2);
    expect(items[0].transform?.position).toEqual([0,0,0]);
    expect(items[1].heightMode).toBe('fixed');
    expect(() => executeMapCodePlan(plan.replace('radius:4','radius:1.5'), map, [], options)).toThrow(/cluster_no_fit/);
    expect(() => executeMapCodePlan(plan.replace('[0,0]','[7,0]'), map, [], options)).toThrow(/cluster_no_fit/);
    expect(() => executeMapCodePlan(plan.replace('0.9','-1'), map, [], options)).toThrow(/invalid_map_code_cluster/);
  });
});
