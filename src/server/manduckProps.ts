import type { MapAsset } from '../shared/map';
import { buildModelColliderPlan, MAP_ASSET_COLLIDER_PROFILE } from '../shared/modelBounds';

// Small, independent stock. Dimensions are in multiples of each piece's unit.
// Keep IDs stable: saved maps reference these, not a particular user's library.
type Block = [x:number, bottom:number, z:number, width:number, height:number, depth:number, rgb:number];
type Use = 'service' | 'entry' | 'counter' | 'outings' | 'wall';
type Piece = [code:string, name:string, use:Use, cm:number, blocks:Block[], light?:string];
const black=0x273142, navy=0x37516a, steel=0x9faeb5, white=0xfff7dd, cream=0xe9cc96, wood=0xae643d,
  dark=0x673e35, red=0xc83d32, pink=0xf68b78, yellow=0xf7b535, gold=0xda8c3b,
  teal=0x237773, aqua=0x69c9bf, blue=0x5489b6, sky=0xa2d2e1, sage=0x77a95a, pine=0x356947;

// Repeated hardware shares a single profile but remains part of the parent model.
const pair=(x:number,b:Block):Block[]=>[-x,x].map(dx=>[b[0]+dx,...b.slice(1)] as Block);
const stack=(...levels:[width:number,bottom:number,height:number,rgb:number][]):Block[] =>
  levels.map(([w,b,h,c])=>[0,b,0,w,h,w,c]);
const feet=(w:number,d:number,c:number):Block[]=>[-d,d].flatMap(z=>pair(w,[0,0,z,2,2,2,c]));
const eyes=(x:number,y:number,z:number):Block[]=>[
  ...pair(x,[0,y,z,2,2,1,black]),...pair(x,[.4,y+1,z+.6,.7,.7,.25,white])
];
const stock:Piece[]=[
  ['101','红胶马桶搋','service',6,[
    ...stack([10,0,1,0x682e32],[9,1,2,red],[7,3,2,0xe5553d],[5,5,1,red],[3,6,2,black],
      [2,8,13,wood],[2.5,21,3,cream],[2.5,24,1,wood]),[0,3,3.6,3,1,.3,pink]
  ]],
  ['102','脚踏纸篓','service',6,[
    ...stack([11,0,2,navy],[12,2,12,teal],[13,14,1,black],[14,15,2,aqua],[10,17,1,teal]),
    [0,1,7,6,1,3,steel],[0,9,6,5,3,.4,white],[0,10,6.3,3,1,.3,teal],
    ...pair(4,[0,3,6,1,10,.25,0x399793])
  ]],
  ['103','柠檬清洁剂','service',5,[
    [0,0,0,8,2,6,teal],[0,2,0,9,8,6,aqua],[0,10,0,7,2,5,teal],[0,12,0,4,2,4,white],
    [1,14,0,8,2,3,yellow],[5,14,0,2,2,2,navy],[2,12,0,1,2,1,yellow],
    [0,3,3,7,5,.5,white],[0,4,3.4,3,3,.4,yellow],[1,7,3.4,2,1,.4,pine]
  ]],
  ['104','卷纸筒','service',5,[
    [0,0,0,14,10,7,0xe2dfcb],[0,0,0,12,10.02,11,0xf2eed9],[0,0,0,7,10.05,14,white],
    [0,10.05,0,6,.22,6,cream],[0,10.25,0,4,.18,4,wood],[0,10.43,0,2,.1,2,dark],
    [2,2,7.2,8,8,.55,white],[2,4,7.48,8,.14,.12,0xe1ddcf],[1,1,7.2,6,1,.55,white]
  ]],
  ['105','便便造型摆件','service',5,[
    [0,0,0,13,2,10,0x6e3827],[0,2,0,16,4,11,0x844329],[0,6,0,13,4,9,0x995235],
    [-1,10,0,9,3,7,0xad5f36],[0,13,0,5,2,4,0xb8693c],[2,15,0,3,2,3,0xb8693c],
    ...eyes(4,5,5.6),[0,4,5.7,3,1,.8,white],[0,3,5.68,2,1,.8,pink],
    [-3,11,3.6,3,1,.4,0xd28c54]
  ]],
  ['106','小心地滑牌','service',5,[
    ...feet(6,4,black),[0,2,0,15,3,10,yellow],[0,5,0,15,6,8,yellow],[0,11,0,14,8,6,yellow],
    ...pair(5,[0,19,0,3,3,4,yellow]),[0,22,0,13,2,4,yellow],
    [0,7,4,11,3,.5,black],[0,12,3,2,2,.4,black],[0,15,3,2,3,.4,black]
  ]],
  ['107','干净浴巾篮','service',6,[
    [0,0,0,17,3,12,wood],[0,3,0,18,7,13,cream],[0,9,0,19,2,14,wood],
    ...[-6,-2,2,6].map((x):Block=>[x,3,6.5,1,6,.6,0xc28749]),
    [0,11,0,14,2,11,sky],[1,13,0,13,2,10,white],[-1,15,0,11,3,9,aqua],
    [-4,15,0,1,3.2,9.1,white]
  ]],
  ['108','肥皂泡提桶','service',5,[
    ...stack([11,0,3,navy],[13,3,9,blue],[14,12,2,sky],[12,14,2,white]),
    ...pair(7,[0,10,0,1,10,2,steel]),[0,20,0,15,1,2,steel],[0,20,0,8,2,3,navy],
    [-2,16,2,6,2,5,0xcddfe5],[2,16,-2,5,3,4,white],[4,12,7,3,3,1,white]
  ]],
  ['201','三色雨伞架','entry',6,[
    [0,0,0,15,2,8,navy],[0,2,0,14,10,7,teal],[0,12,0,16,2,9,aqua],
    ...[red,yellow,blue].flatMap((color,i):Block[]=>{
      const x=(i-1)*4.5,h=22+(i%2)*3;
      return [[x,14,0,3,h-14,4,color],[x,h-4,0,3.2,1,4.4,white],[x,h,0,1,4,1,black],
        [x+.9,h+4,0,2.8,1,1.3,black],[x+1.8,h+3,0,1,1,1,black]];
    })
  ]],
  ['202','阔叶陶盆','entry',7,[
    ...stack([8,0,2,dark],[10,2,6,wood],[12,8,2,0xd78860],[10,10,1,dark],[2,11,8,pine]),
    [-4,12,0,8,3,6,pine],[4,15,1,8,3,4,sage],[-1,17,-3,5,4,5,teal],[-3,19,1,5,5,4,sage],
    [2,21,0,4,5,5,pine],[3,25,0,3,2,4,sage],[0,16,4,6,3,4,0x649245]
  ]],
  ['203','双面小黑板','entry',7,[
    ...feet(6,4,dark),...pair(6,[0,1.7,0,2,1.6,10,wood]),...pair(6,[0,3.3,0,2,17.7,6,wood]),[0,5,0,12,16,5,wood],
    [0,6,2.6,10,14,.5,0x25484a],[0,5,3,15,1.3,3,cream],
    [0,17,3,6,1,.4,white],[-1,14,3,5,.6,.4,white],[-1,12,3,5,.6,.4,white],
    [-2,10,3,3,.6,.4,white],[3,11,3,1,4,.4,yellow],[0,21,0,15,1,7,dark]
  ]],
  ['204','红色灭火器','entry',5,[
    ...stack([8,0,1,black],[9,1,15,red],[7,16,2,0xe6523a],[3,18,2,steel]),
    [1,20,0,8,1,2,black],[1,22,0,7,1,2,red],[0,21,0,2,1,2,black],
    [-5,16,0,2,5,2,black],[-6,5,0,1.5,12,2,black],[-6,2,0,2,4,3,navy],
    [0,5,4.6,7,8,.3,white],[0,10,5,4,1,.6,red],[0,8,4.9,4,.7,.4,black]
  ]],
  ['205','手提老皮箱','entry',7,[
    [0,0,0,18,12,7,wood],[0,2,0,19,8,7,0xc78548],[0,12,0,8,2,3,dark],[0,14,0,6,1.5,2,dark],
    ...pair(6,[0,0,0,2,12.4,7.5,dark]),...pair(6,[0,7,4,2,3,1,gold]),
    [-1,5,3.7,5,3,.5,white],[3,2,3.7,2,3,.5,teal]
  ]],
  ['206','金边排队柱','entry',6,[
    ...stack([10,0,1,black],[8,1,1,gold],[5,2,1,black],[2,3,12,navy],[4,15,2,gold],[3,17,2,red],[5,19,3,yellow],[3,22,1,gold])
  ]],
  ['301','奶油收音机','counter',5,[
    ...pair(5,[0,0,0,2,1,4,navy]),[0,1,0,18,9,6,teal],[0,2,3,16,7,1,cream],
    ...[-6,-4,-2,0].map((x):Block=>[x,3,3.6,.8,5,.5,navy]),
    [4,6,3.6,5,2,1,black],[4,6,4.2,1,2,.4,pink],[3,3,3.7,2,2,1,white],[6,3,3.7,2,2,1,white],
    ...pair(5,[0,10,0,1,2,1,dark]),[0,12,0,11,1,2,dark]
  ]],
  ['302','金鸭奖杯','counter',5,[
    ...stack([11,0,3,dark],[8,3,1,gold],[4,4,3,yellow]),[0,1,5.6,6,1.5,.5,cream],
    [0,7,0,12,5,9,gold],[0,9,0,14,4,10,yellow],[-2,13,0,9,7,8,yellow],
    [-2,17,0,7,4,7,0xffcd46],[-2,14,5,7,2,3,0xe77523],...pair(2,[-2,17,4,1,1.5,.5,black]),
    [6,13,0,3,2,6,yellow],[2,10,5,5,2,1,0xffe594]
  ]],
  ['303','红盖保温杯','counter',5,[
    ...stack([7,0,1,navy],[8,1,10,white],[7,11,2,navy],[8,13,3,red],[7,16,1,pink]),
    [4,5,0,4,1.5,3,navy],[4,10,0,4,1.5,3,navy],[6,5,0,1.5,6,3,navy],[0,5,4,4,4,.35,red]
  ]],
  ['304','彩签文件摞','counter',6,[
    [0,0,0,14,3,10,teal],[0,.7,.5,13,1.8,10,white],[1,3,-.5,13,2.5,9,red],
    [1,3.6,0,12,1.4,9,cream],[-1,5.5,0,12,2.5,9,navy],[-1,6,0,11,1.5,10,white],
    [-2,8,0,7,.4,6,white],[3,6,5.3,2,1,.8,yellow],[-4,1,5.4,2,1,1,red]
  ]],
  ['305','翻页台历','counter',5,[
    [0,0,0,15,1,7,navy],[0,1,0,14,4,5,teal],[0,5,0,14,5,3,teal],
    [0,2,2.7,13,7,.6,white],[0,9,2.7,13,2,.6,red],...pair(4,[0,10,1.5,1,2,3,black]),
    ...[-4,-1,2,4].flatMap(x=>[4,6].map((y):Block=>[x,y,3.1,1,1,.4,x===4?red:navy]))
  ]],
  ['306','黄铜服务铃','counter',5,[
    ...stack([12,0,2,dark],[13,2,1,black],[11,3,3,gold],[9,6,2,yellow],[5,8,1,cream],[2,9,2,black],[4,11,1,gold])
  ]],
  // Seat and shelf scale. These are separate stock IDs, never replacements
  // for the larger freestanding editions referenced by existing maps.
  ['109','小卷纸','service',3,[
    ...stack([9,0,1,cream],[10,1,9,white],[8,10,1,cream],[4,11,.4,dark]),
    [0,3,5.25,8,7,.6,white],[0,2,5.8,8,1.3,1.5,cream]
  ]],
  ['307','条纹爆米花桶','counter',3.5,[
    ...stack([8,0,1,red],[9,1,3,red],[10,4,4,red],[11,8,4,red],[12,12,1,white]),
    ...[-1,1].flatMap(s=>[-3,0,3].flatMap((x):Block[]=>[
      [x,1,4.5*s,1.5,3,.55,white],[x,4,5*s,1.5,4,.55,white],[x,8,5.5*s,1.5,4,.55,white]
    ])),
    [0,13,0,10,2,10,0xffd778],[-3,14,1,4,3,4,white],[2.7,14,-1.5,5,3.4,5,0xffe797],
    [.4,14,3,3.6,2.8,3,0xffc54c],[-2,14,-3,4,2.1,4,0xffe797],[3.4,14,3,3.4,2.3,3.4,white]
  ]],
  ['308','薄荷汽水杯','counter',3,[
    ...stack([8,0,1,teal],[9,1,4,aqua],[10,5,7,aqua],[11,12,1.4,white],[9,13,1,teal]),
    [0,6,5,4,4,.5,white],[0,7,5.3,2,2,.35,yellow],[1,14,0,1.25,5,1.25,red],
    [2,18,0,3,1.25,1.25,red]
  ]],
  ['309','折角笔记本','counter',3,[
    [0,0,0,14,1,10,red],[0,1,0,13,2,9,cream],[0,3,0,14,1,10,red],
    [-6,0,0,2,4.3,10,dark],[1,4,0,6,.35,3,white],[5,4,3,3,.4,4,yellow],
    [-2,.6,5,1,1,3,navy]
  ]],
  ['310','牛皮纸零食袋','counter',3.5,[
    [0,0,0,10,11,7,0xd5914a],[0,11,0,9,2,6,0xe4b16c],[0,13,0,10,2,4,cream],
    [0,15,0,11,1,3,wood],[0,3,3.5,6,6,.45,white],[0,4,3.8,4,3,.3,red]
  ]],
  ['401','方格野餐篮','outings',6,[
    [0,0,0,18,7,13,wood],[0,7,0,20,2,14,cream],[0,9,0,19,2,14,red],
    ...pair(7,[0,11,0,2,4,3,wood]),[0,15,0,16,2,3,dark],
    ...[-7,-3,1,5].flatMap((x):Block[]=>[[x,1,6.6,1,5,.6,0xca8548],[x,9,0,2,2.2,14.2,white]]),
    [0,9,7.3,7,2,1,red],[0,10,8,2,2,1,pink]
  ]],
  ['402','蓝白饮料箱','outings',7,[
    [0,0,0,17,7,12,navy],[0,1,0,17.4,5,12.4,blue],[0,7,0,18,1.5,13,sky],
    ...[-5,0,5].flatMap(x=>[-3,3].flatMap((z):Block[]=>[[x,7,z,3.5,5,3.5,z<0?pine:teal],[x,12,z,2,3,2,aqua],[x,15,z,2.5,1,2.5,white]])),
    [0,2,6.25,7,3,.3,white],[0,3,6.5,5,1,.4,red]
  ]],
  ['403','反光路锥','outings',6,[
    ...stack([14,0,2,black],[11,2,3,0xeb6227],[9,5,3,white],[8,8,4,0xeb6227],[6,12,3,white],[4,15,4,0xeb6227],[2,19,.1,dark])
  ]],
  ['404','便携露营灯','outings',6,[
    ...stack([10,0,2,navy],[8,2,1,red],[7,3,9,0xffedac],[10,12,2,red],[7,14,2,navy]),
    ...pair(4,[0,2,0,1,14,2,navy]),...pair(3,[0,16,0,1,3,1,steel]),[0,19,0,7,1,1,steel]
  ],'#ffd17f'],
  ['405','带轮冷藏箱','outings',7,[
    ...feet(7,5,navy),[0,2,0,18,10,13,teal],[0,12,0,19,2,14,white],[0,14,0,16,1,11,sky],
    ...pair(9,[0,7,0,2,4,3,navy]),[0,7,6.7,6,3,.6,white],[0,8,7.1,4,1,.3,blue]
  ]],
  ['406','包裹快递盒','outings',6,[
    [0,0,0,16,13,14,0xc98a53],[0,13,0,16.5,2,14.5,0xdfa870],
    [0,10,0,3,5.2,14.8,cream],[-3,3,7,6,4,.6,white],[-3,5,7.4,4,1,.3,black],
    [5,3,7.2,2,3,.4,red]
  ]],
  ['501','黄铜竖壁灯','wall',8,[
    [0,2,-2,6,16,2,navy],[0,0,-1,4,20,3,gold],[0,2,1,8,2,5,dark],[0,16,1,8,2,5,dark],
    [0,4,1,6,12,4,0xffe1a4],...pair(3,[0,3,3,.65,14,.65,gold]),
    [0,10,3,7,.8,.65,gold],[0,0,1,3,2,3,yellow]
  ],'#ffcc78'],
  ['502','冷白条形壁灯','wall',9,[
    [0,0,-1,5,22,2,navy],[0,1,.25,3,20,2,0xd5fcff],[0,0,.5,5,2,2,teal],[0,20,.5,5,2,2,teal],
    [0,1,1.6,3,.5,.4,aqua],[0,21,1.6,3,.5,.4,aqua]
  ],'#bde9ff'],
  ['503','海湾落日挂画','wall',10,[
    [0,0,0,30,20,1.6,dark],[0,1,1,28,18,.5,cream],[0,2,1.49,26,16,.77,0xe98d77],
    [5,10,2,6,6,.3,yellow],[5,11,2,8,4,.4,yellow],[-9,8,2,8,5,.4,navy],[-6,6,2,10,4,.45,navy],
    [0,2,2.2,26,6,.85,teal],[5,5,2.7,9,1,.3,cream],[5,3,2.7,4,1,.3,white],
    [-5,14,1.9,8,1,.3,white],[-1,8,2.8,4,1,.68,black],[-2,9,2.8,2,3,.3,white]
  ]],
  ['504','红边挂钟','wall',8,[
    [0,0,0,12,20,3,red],[0,2,0,16,16,3,red],[0,4,0,20,12,3,red],
    [0,2,1.6,12,16,.8,white],[0,4,1.6,16,12,.8,white],
    ...pair(6,[0,10,2.2,1.5,1,.4,navy]),[0,16,2.2,1,1.5,.4,navy],[0,2.5,2.2,1,1.5,.4,navy],
    [0,10,2.28,1,5,.7,black],[2,9,2.28,5,1.4,.7,black],[0,9,2.8,2,2,.5,yellow]
  ]],
  ['505','软木告示板','wall',9,[
    [0,0,0,28,18,1.5,wood],[0,1,1,26,16,1,0xc59161],
    ...[-8,0,8].flatMap((x,i):Block[]=>[[x,6-i,1.6,7,9,.4,[white,sky,cream][i]],[x,13-i,2,1.3,1.3,.4,red],
      [x,10-i,2,4,.8,.4,navy],[x-1,8-i,2,2,.6,.4,blue]])
  ]],
  ['506','毛巾壁挂架','wall',7,[
    ...pair(10,[0,12,0,2,2,5,navy]),[0,12,2,21,1.5,1.5,steel],
    ...[-5,5].flatMap((x,i):Block[]=>[[x,0,3,8,14,2,i?sky:white],[x,2,4,8,1,.5,i?white:teal],[x,14,2,8,1,4,i?blue:cream]])
  ]],
  ['507','壁挂急救箱','wall',7,[
    [0,0,0,16,14,5,teal],[0,1,3,14,12,2,white],[0,3,4,3,8,.6,teal],[0,5.5,4,8,3,.6,teal],
    [0,14,0,6,2,2,navy],[6,6,4,1,2,1,steel]
  ]],
  ['508','壁挂纸巾盒','wall',6,[
    [0,3,0,15,12,6,blue],[0,4,3,14,10,2,white],[0,6,4,2,5,.4,teal],[0,3,3.5,12,1,.8,black],
    [1,0,3,7,3,1,white]
  ]]
];
const idFor=(code:string)=>'asset-da710'+code+'-stock-v1';
const index=new Map(stock.map(piece=>[idFor(piece[0]),piece]));

function prefab([code,name,use,cm,blocks,emission]:Piece):MapAsset {
  const u=cm/100;
  const modelJson={name,type:'lowpoly',format:2,nodes:blocks.map(([x,b,z,w,h,d,color],i)=>({
    id:'p'+i,transform:{pos:[x*u,(b+h/2)*u,z*u]},
    mesh:{type:'box',params:{width:w*u,height:h*u,depth:d*u},color}
  }))};
  const wall=use==='wall';
  return {id:idFor(code),name,prompt:name,mode:'voxel',createdAt:0,updatedAt:0,
    tags:['use-'+use,wall?'role-detail':'role-prop',...(wall?['wall-mounted']:[])],
    ...(emission?{light:{kind:'point' as const,color:emission,intensity:2.8,range:4,
      offset:[0,cm*.102,wall ? .5 : 0] as [number,number,number]}}:{}),
    modelJson,colliderPlan:buildModelColliderPlan(modelJson,MAP_ASSET_COLLIDER_PROFILE)};
}

export function bundledProp(id:string): MapAsset | undefined {
  const piece=index.get(id);
  return piece && prefab(piece);
}

export function manduckProps(indoor:boolean) {
  return stock.filter(([, ,use])=>indoor||use!=='wall').map(prefab);
}
