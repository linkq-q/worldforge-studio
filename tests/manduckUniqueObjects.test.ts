import { expect, it } from 'vitest';
import { normalizeUniqueObjects, uniqueObjectsPrompt } from '../src/shared/manduckUnique';
import { enforceUniqueObjects } from '../src/server/manduckUniqueObjects';

it('normalizes optional object lists from forms and API without breaking multiword names', () => {
  expect(normalizeUniqueObjects('  旋转木马、钟楼， 钟楼 ;  Clock Tower\nclock tower，')).toEqual(['旋转木马','钟楼','Clock Tower']);
  expect(normalizeUniqueObjects(['售票亭，钟楼', null, 42, '售票亭'])).toEqual(['售票亭','钟楼']);
  expect(uniqueObjectsPrompt(undefined)).toBe('');
  expect(uniqueObjectsPrompt([])).toBe('');
  expect(uniqueObjectsPrompt(['钟楼','售票亭'])).toMatch(/钟楼.*售票亭/);
  expect(uniqueObjectsPrompt('钟楼')).toContain('最多');
});

type Item = Parameters<typeof enforceUniqueObjects>[1][number];
function item(id:string, extra:Partial<Item>={}): Item {
  return {referenceId:id, assetId:id, name:id, ...extra};
}
function check(items:Item[], names:string[], assets:Parameters<typeof enforceUniqueObjects>[2]=new Map(),
  requests:Parameters<typeof enforceUniqueObjects>[3]=new Map(), reserved=new Map<string,string>()) {
  const notes:{message:string; repaired:boolean}[]=[];
  enforceUniqueObjects(names,items,assets,requests,reserved,(_,message,repaired)=>notes.push({message,repaired}));
  return {refs:items.map(p=>p.referenceId),notes};
}

it('enforces the whole-map limit once per selected family without matching a substring or a prompt', () => {
  const items=[item('桥 1'),item('桥·变体 2'),item('桥墩'),item('桥墩 2'),item('车站'),item('station',{name:'别名'}),item('其他')];
  const out=check(items,['桥','车站'],new Map([['station',{name:'换乘处',libraryMetadata:{tags:['车站']}}]]));
  expect(out.refs).toEqual(['桥 1','桥墩','桥墩 2','车站','其他']);
  expect(out.notes).toHaveLength(2);
  expect(out.notes.every(n=>n.repaired)).toBe(true);
});

it('matches generated keys and declared names during discovery, and siblings with different model IDs after binding', () => {
  const request={key:'main-orbit',name:'主镜',tags:['观测设备']};
  for(const term of ['main-orbit','主镜','观测设备']){
    const ids=['placeholder-A','placeholder-B'];
    expect(check(ids.map(x=>item(x)),[term],new Map(),new Map(ids.map(x=>[x,request]))).refs).toEqual([ids[0]]);
  }
  const models = new Map([['a',{name:'观察台 01'}],['b',{name:'观察台 variant 2'}]]);
  expect(check([item('a'),item('b')],['观察台 01'],models).refs).toEqual(['a']);
});

it('keeps the designated primary ahead of an earlier copy, without orphaning its accessories', () => {
  const items=[item('a',{name:'钟楼'}),item('bell',{attachment:{parentId:'a'}}),
    item('dial',{attachment:{parentId:'bell'}}),item('s',{name:'钟楼',designGroupId:'plaza'}),
    item('s2',{assetId:'s',name:'钟楼',designGroupId:'plaza'})];
  const out=check(items,['钟楼'],new Map(),new Map(),new Map([['s','plaza']]));
  expect(out.refs).toEqual(['s']);
  expect(out.notes[0].message).toContain('钟楼');
});

it('preserves explicit models, linked parents and existing structures with a conflict warning', () => {
  const items=[item('a',{name:'钟楼'}),item('b',{name:'钟楼'}),item('c',{name:'钟楼'}),item('d',{name:'钟楼'}),
    item('deck',{foundation:{linkedObjectIds:['c']}}),item('light',{attachment:{parentId:'d'}}),item('x',{name:'钟楼'})];
  const models=new Map([['a',{name:'钟楼',libraryMetadata:{tags:['fixed']}}],['b',{name:'钟楼',libraryMetadata:{landmark:true}}],
    ['light',{name:'钟',tags:['signature']}]]);
  const out=check(items,['钟楼'],models);
  expect(out.refs).toEqual(['a','b','c','d','deck','light']);
  expect(out.notes.some(n=>!n.repaired && n.message.includes('钟楼'))).toBe(true);
});

it('does nothing without an explicit limit', () => {
  const items=[item('台车'),item('台车 2')];
  expect(check(items,[])).toEqual({refs:['台车','台车 2'],notes:[]});
});
