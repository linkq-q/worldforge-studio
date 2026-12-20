import {expect,it} from 'vitest';
import {createEmptyMap} from '../src/shared/map';
import type {ManduckZone} from '../src/shared/manduckPlan';
import {furnishZone,type FloorBox,type Furnishing} from '../src/server/manduckFurnish';
import {compileManduckSpace} from '../src/server/manduckSpace';

const main:Furnishing={assetId:'table',role:'host',signature:true,dimensions:[3,1.2,1.5]};
const seat:Furnishing={assetId:'seat',role:'seat',hosts:['table'],companion:true,dimensions:[.72,.95,.6]};
const back:Furnishing={assetId:'case',role:'screen',hosts:['table'],backing:true,dimensions:[2.6,2.2,.85]};
const hall=()=>createEmptyMap('Hall','test',[36,8,24],'voxel','indoor',[36,8,24]);
const area:ManduckZone={id:'a',name:'Intake',x:0,z:0,width:18,depth:8,y:0,target:[12,6,0],cover:.3};

function layout(zone:ManduckZone, items:Furnishing[], count:number, map=hall(), portal=false, floor:FloorBox[]=[]){
  const other={...zone,id:'b',x:zone.x+zone.width};
  const space=compileManduckSpace({idea:'Hall',zones:[zone,other],routes:[],watch:[-16,0,0],ignoredRoutes:[],
    links:portal?[{a:'a',b:'b',edge:'door'}]:[]},'indoor');
  const work:FloorBox[]=[];
  const sites=furnishZone(map,zone,items,floor,'aisle',count,0,[-16,0],2,b=>work.push(b),undefined,
    {space,physical:[...floor],explicitCount:true,limitRepeats:true});
  return {sites,floor,work};
}

it('selects an available complete station before committing a bare desk against a short wall',()=>{
  const {sites,work,floor}=layout(area,[main,seat,back],2);
  const desks=sites.filter(s=>s.assetId==='table');
  expect(desks).toHaveLength(2);
  expect(sites.filter(s=>s.assetId==='case')).toHaveLength(2);
  expect(sites.filter(s=>s.assetId==='seat')).toHaveLength(2);
  for (const desk of desks) {
    const [x,z]=desk.position;
    expect(sites.some(b=>b.assetId==='case' && b.position[0]===x &&
      Math.abs((z-b.position[1])*Math.cos(desk.rotationY)-(.75+1.35+.425))<.001)).toBe(true);
  }
  expect(work.every(w=>floor.every(b=>Math.abs(b.x-w.x)>=w.dx+b.dx-1e-8 || Math.abs(b.z-w.z)>=w.dz+b.dz-1e-8))).toBe(true);
});

it('keeps the signature first and admits one distinct large host only with its own area quota',()=>{
  const large:Furnishing={assetId:'machine',role:'host',dimensions:[6.4,2,4.04]};
  const workshop:ManduckZone={...area,width:28,depth:20,target:[7,5,1]};
  const {sites}=layout(workshop,[main,large],4);
  expect(sites[0].assetId).toBe('table');
  expect(sites.filter(s=>s.assetId==='machine')).toHaveLength(1);
  expect(layout({...workshop,target:[7,5,0]},[main,large],4).sites.some(s=>s.assetId==='machine')).toBe(false);
  expect(layout(workshop,[main,{...large,role:'anchor'}],4).sites.some(s=>s.assetId==='machine')).toBe(false);
});

it('uses an explicitly offered upright service locker at its own size, never a loose small prop',()=>{
  const locker:Furnishing={assetId:'locker',role:'screen',dimensions:[1.25,1.55,.55]};
  const crate:Furnishing={...locker,assetId:'crate',role:'prop'};
  const {sites,floor}=layout({...area,width:22,depth:14},[{...main,remaining:1},locker,crate],4);
  expect(sites.filter(s=>s.assetId==='table')).toHaveLength(1);
  expect(sites.some(s=>s.assetId==='locker')).toBe(true);
  expect(sites.some(s=>s.assetId==='crate')).toBe(false);
  expect(floor.some(b=>Math.abs(4*b.dx*b.dz-1.25*.55)<.001)).toBe(true);
});

it('keeps full-height stations off the clear window frontage if the opposite row is free',()=>{
  const map=hall();
  map.room!.openings=[{id:'sun',kind:'window',wall:'south',offset:0,width:20,bottom:.8,height:2}];
  const {sites}=layout({...area,z:8.5,depth:7},[{...main,dimensions:[3,2.35,1.5]}],1,map);
  expect(sites[0].position[1]+.75).toBeLessThanOrEqual(10.5);
});

it('fits both offered jambs on a short edge without shrinking the doorway or clipping a guide',()=>{
  const map=hall();
  map.guides=[{id:'through',name:'path',points:[[-12,0],[12,0]],width:2,curve:'polyline',closed:false,tags:[]}];
  const panel:Furnishing={assetId:'panel',role:'screen',portalOnly:true,spacing:3.6,dimensions:[2.2,2.6,.38]};
  const {sites,floor}=layout({...area,x:-6,width:12,depth:6.7},[main,panel],1,map,true);
  expect(sites.filter(s=>s.assetId==='panel')).toHaveLength(2);
  expect(floor.every(b=>Math.abs(b.z)-b.dz>=1 && b.x+b.dx<=0 && Math.abs(b.z)+b.dz<=3.35)).toBe(true);
});
