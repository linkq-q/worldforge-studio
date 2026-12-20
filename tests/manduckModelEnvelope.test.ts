import { describe, expect, it } from 'vitest';
import { guardManduckModel } from '../src/server/manduckModelEnvelope';
import { calculateModelVisualBounds } from '../src/shared/modelBounds';

const dims = [3.4, 1.95, 2.15] as const;
const box = (id:string, width:number, height:number, depth:number, color=0xcccccc) => ({
  id, parent:'screen', mesh:{type:'box', color, params:{width, height, depth}}
});
function makeModel() {
  return {
    _aiCode: 'keep source', _meta:{ai:true,semanticSnapshot:{old:true}},
    nodes:[
      {id:'screen', _obb:{old:true}}, box('base', ...dims, 0x709cad),
      ...Array.from({length:8},(_,i)=>box('button'+i, .1, .01, .02)),
      box('label', .11, 15265003, .02)
    ]
  };
}

describe('Manduck first-pass model dimensions', () => {
  it('isolates a missing argument that put RGB into a leaf dimension before building collision', () => {
    const input=makeModel(), before=structuredClone(input);
    const result=guardManduckModel(input, dims);
    expect(result.omitted).toEqual(['label']);
    expect(calculateModelVisualBounds(result.modelJson).max).toEqual([1.7,1.95,1.075]);
    expect(result.modelJson).toMatchObject({_aiCode:'keep source',_meta:{ai:true}});
    expect(result.modelJson).not.toHaveProperty('_meta.semanticSnapshot');
    expect(result.modelJson).not.toHaveProperty('nodes.0._obb');
    expect(input).toEqual(before);
  });

  it('leaves normal gray geometry and ordinary size variation unchanged', () => {
    const m=makeModel();
    m.nodes.splice(-1,1,box('detail',.11,.06,.02));
    expect(guardManduckModel(m,[1,1,1]).modelJson).toBe(m);
  });

  it('refuses to guess a missing structural part, unknown outlier, or badly sized remainder', () => {
    const parent=makeModel();
    parent.nodes.push({...box('child',.1,.1,.1),parent:'label'});
    const wrong=makeModel();
    wrong.nodes.push(box('unknown',1875,.1,.1,0xffcc00));
    const many=makeModel();
    many.nodes.push(box('bad',9211085,.2,.2));
    for (const m of [parent, wrong, many]) {
      expect(()=>guardManduckModel(m, dims)).toThrow('map_asset_generation_failed:');
    }
    expect(()=>guardManduckModel(makeModel(),[10,1,1])).toThrow('map_asset_generation_failed:');
  });
});
