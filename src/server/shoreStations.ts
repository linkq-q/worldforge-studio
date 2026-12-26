import {sampleTerrainHeight, type EditableMap} from '../shared/map';
import {sampleMapGuide} from '../shared/mapGuide';
import {isPointInsideWaterBody,riverEdgePairs,waterSurfaceLevelAt,waterBoundaryPoints} from '../shared/mapWater';

type Point=[number,number];
export type ShoreStation={bank?:'left'|'right';land:Point; edge:Point; wade:Point; deep:Point; depth:number; access:boolean};

// Probe both orientations of each shoreline. A polygon edge against the
// fence has no dry approach and must never become a proposed entrance.
export function shoreStations(map:EditableMap, id:string):ShoreStation[]{
  const water=map.waterBodies.find(w=>w.id===id && (w.type==='lake' || w.type==='river'));
  if(!water)return [];
  const [w,,d]=map.box.size;
  const game=map.terrain.style==='terrace'?{...map,terrain:{...map.terrain,style:undefined}}:map;
  const result:ShoreStation[]=[];
  // Each river bank follows the flow. Closing the outline would add
  // fictitious crossings at the two ends and reverse the second bank.
  const pairs=water.type==='river'?riverEdgePairs(water):[];
  const banks:{bank?:'left'|'right';points:Point[]}[]=pairs.length
    ? [{bank:'left',points:pairs.map(e=>e.left)},{bank:'right',points:pairs.map(e=>e.right)}]
    : [{points:waterBoundaryPoints(water)}];
  for(const {bank,points} of banks){
    const stations=sampleMapGuide({points,closed:!bank,
      id,name:id,tags:[],curve:'polyline',width:1},{spacing:3});
    for(const s of stations.slice(0,256)){
      for(const side of [-1,1]){
        const at=(t:number):Point=>[s.x-t*side*s.tangentZ,s.z+t*side*s.tangentX];
        const inside=([x,z]:Point)=>Math.abs(x)<w/2-1 && Math.abs(z)<d/2-1;
        const land=at(-2.3),edge=at(0);
        const level=bank?waterSurfaceLevelAt(water,...edge):water.level;
        if(!inside(land) || !inside(edge) || !inside(at(3)) ||
           isPointInsideWaterBody(water,...land,map) || !isPointInsideWaterBody(water,...at(3),map) ||
           Math.max(sampleTerrainHeight(map,...land),sampleTerrainHeight(game,...land))<level-.05)continue;
        let wade=edge,deep=edge,best=Infinity,depth=0;
        for(let k=1;k<=24;k++){
          const p=at(k*.25);
          if(!inside(p))break;
          if(bank && !isPointInsideWaterBody(water,...p,map))break;
          const below=level-sampleTerrainHeight(game,...p);
          if(Math.abs(below-1.05)<best){best=Math.abs(below-1.05);wade=p;}
          if(below>depth){depth=below;deep=p;}
        }
        if(best>.39 || depth<1.2)continue;
        result.push({...(bank?{bank}:{}),land,edge,wade,deep,depth,access:result.length%3===0});
        break;
      }
    }
  }
  return result;
}

export function crossesAccess(stations:ShoreStation[],x:number,z:number,radius:number){
  return stations.some(({access,land:[a,b],wade:[u,v]})=>{
    if(!access)return false;
    const dx=u-a,dz=v-b;
    const t=Math.min(1,Math.max(0,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)));
    return Math.hypot(a+t*dx-x,b+t*dz-z)<1.12+radius;
  });
}
