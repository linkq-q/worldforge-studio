import * as THREE from 'three';
import { acquireAuthoredTile } from './authoredMaterials';
import { getMandalaMaterial } from '../shared/mandalaMaterials';
import { addMaterialShaderPatch } from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';

// The workshop lights the edge of a voxel instead of rounding the geometry.
// Recover the face's metric axes from the view-space derivatives so scaling,
// rotation and batching cannot turn a wide worktop into hundreds of planks.
const grain = getMandalaMaterial('mandala-alchemy-gallery-timber')!;
const finishes = {
  paint: {
    roughness: .59, metalness: 0, radius: .035, roll: .65,
    shade: `
      roughnessFactor = clamp(roughnessFactor-.09*wfEdge,.4,.75);
      diffuseColor.rgb *= 1.+.045*wfEdge;`
  },
  tile: {
    roughness: .81, metalness: .01, radius: .021, roll: .42,
    shade: `
      vec2 wfUv = wfPoint / wfTimberMeters;
      float wfRelief = wfTimberReady ? texture2D(wfTimberMap,wfUv).g / max(.02,wfTimberTint.g) - 1. : 0.;
      // Four staggered courses in the farm swatch. Keep the mortar legible
      // when mipmaps have averaged the narrow bevel into the face colour.
      vec2 wfBrick = wfUv*4.;
      wfBrick.x += .5*(1.-mod(floor(wfBrick.y),2.));
      vec2 wfCell = fract(wfBrick);
      vec2 wfGap = min(wfCell,1.-wfCell)*wfTimberMeters*.25;
      vec2 wfLip = (1.-smoothstep(vec2(.004),vec2(.032)+wfAA*.52,wfGap))
        *(1.-smoothstep(vec2(.026),vec2(.138),wfAA))*smoothstep(.12,.44,wfNarrow);
      vec2 wfEdgeNormal = sign(wfCell-.5)*wfLip;
      normal=normalize(normal+.32*(wfU/wfSize.x*wfEdgeNormal.x+wfV/wfSize.y*wfEdgeNormal.y));
      diffuseColor.rgb*=1.+clamp(wfRelief,-.28,.2)*.36-.19*max(wfLip.x,wfLip.y);
      roughnessFactor=clamp(.8-.12*wfRelief-.10*wfEdge,.57,.95);`
  },
  timber: {
    roughness: .71, metalness: .01, radius: .036, roll: .62,
    shade: `
      // Joint width, grain and the normal are in physical metres. Wide panels
      // are assembled from full boards. Narrow slats retain just their bevel.
      bool wfAlongU=wfSize.x > wfSize.y;
      vec2 wfBrush=wfAlongU ? wfPoint.yx : wfPoint;
      vec3 wfAcrossBoard=wfAlongU ? wfV/wfSize.y : wfU/wfSize.x;
      float wfBoards=max(1.,floor(wfNarrow/.43+.45));
      float wfPitch=wfNarrow/wfBoards;
      float wfBoard=wfBrush.x/wfPitch;
      float wfPixel=max(.0001,fwidth(wfBoard)*wfPitch);
      float wfAcross=fract(wfBoard);
      float wfJoint=min(wfAcross,1.-wfAcross)*wfPitch;
      // Do not double the outside edges, or draw subpixel stripes at distance.
      float wfVisible=step(2.,wfBoards)*step(.5,wfBoard)*step(wfBoard,wfBoards-.5)
        *(1.-smoothstep(.024,.092,wfPixel));
      float wfBead=(1.-smoothstep(.001,.012+wfPixel*.72,wfJoint))*wfVisible;
      float wfLip=(1.-smoothstep(.002,.023+wfPixel*.45,wfJoint))*wfVisible;
      vec3 wfBoardNormal=wfAcrossBoard*(sign(wfAcross-.5)*wfLip*.57);
      // The old broad variation was especially dirty on cream paint.
      // Break up the grain along the joins without displacing the seams.
      vec2 wfGrainUv=wfBrush.yx/wfTimberMeters;
      vec2 wfDgX=dFdx(wfGrainUv),wfDgY=dFdy(wfGrainUv);
      wfGrainUv.x+=fract(floor(wfBoard)*.38197);
      bool wfTinted=wfTimberTint.r>0.;
      float wfLevel=wfTinted ? max(.015,wfTimberTint.r) : .201;
      float wfFibres=wfTimberReady ? clamp(sqrt(textureGrad(wfTimberMap,wfGrainUv,wfDgX,wfDgY).r/wfLevel)-1.,-.38,.38) : 0.;
      if (wfTinted) diffuseColor.rgb=mix(diffuseColor.rgb,wfTimberTint,wfTintMix);
      float wfCut=clamp(wfNarrow/.24,.16,1.);
      diffuseColor.rgb *= 1.+wfFibres*wfCut*wfGrainStrength+.04*wfEdge-.25*wfBead;
      vec3 wfT=cross(wfPy,normal), wfB=cross(normal,wfPx);
      float wfA=dot(wfPx,wfT);
      vec3 wfSlope=(wfT*dFdx(wfFibres)+wfB*dFdy(wfFibres))*sign(wfA)/max(abs(wfA),.000001);
      normal=normalize(normal+wfBoardNormal-clamp(wfSlope*wfReliefDepth,vec3(-.11),vec3(.11))*wfCut);
      roughnessFactor=clamp(roughnessFactor-.13*wfEdge+.12*wfBead+wfFibres*.16,.5,.88);`
  },
  enamel: {
    roughness: .4, metalness: .29, radius: .037, roll: .57,
    shade: `
      float wfBand = smoothstep(1.3,3.2,max(wfSize.x,wfSize.y)/wfNarrow);
      float wfAcross = wfSize.x > wfSize.y ? wfFaceUv.y : wfFaceUv.x;
      vec3 wfAcrossAxis = wfSize.x > wfSize.y ? wfV/wfSize.y : wfU/wfSize.x;
      normal = normalize(normal + wfAcrossAxis*((wfAcross-.5)*.22*wfBand));
      roughnessFactor = clamp(roughnessFactor-.12*wfEdge,.24,.52);`
  },
  linen: {
    roughness: .89, metalness: 0, radius: .018, roll: .27,
    shade: `
      vec2 wfThread = wfPoint * 62.;
      vec2 wfFade = 1.0-smoothstep(vec2(.12),vec2(.48),fwidth(wfThread));
      vec2 wfWeave = sin(wfThread*6.283185)*wfFade;
      diffuseColor.rgb = mix(diffuseColor.rgb,wfDye.rgb,wfDye.a);
      diffuseColor.rgb *= .99+.026*(wfWeave.x+wfWeave.y);
      normal = normalize(normal + .035*(wfU/wfSize.x*wfWeave.x+wfV/wfSize.y*wfWeave.y));`
  }
};

export function applyVoxelFinish(material: THREE.Material, name: unknown, materialId?: unknown, preservePaint=false) {
  if (!(material instanceof THREE.MeshStandardMaterial) ||
      (name !== 'paint' && name !== 'timber' && name !== 'enamel' && name !== 'linen' && name !== 'tile')) return;
  const look = finishes[name];
  const selected=getMandalaMaterial(materialId);
  const swatch=name==='timber' || name==='tile' ? selected : undefined;
  const timber=swatch ?? grain;
  const tile=name==='timber'||name==='tile' ? acquireAuthoredTile(material,timber.id) : undefined;
  material.metalness = look.metalness;
  material.roughness = look.roughness;
  if (preservePaint && selected && name==='enamel') {
    material.roughness=selected.roughness??look.roughness;
    material.metalness=selected.metalness??look.metalness;
  }
  addMaterialShaderPatch(material, 'wf-voxel-finish', shader => {
    const vary = '#include <common>\nvarying vec2 wfFaceUv;';
    shader.vertexShader = shader.vertexShader.replace('#include <common>', vary)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nwfFaceUv = uv;');
    if (tile) {
      shader.uniforms.wfTimberMap={value:tile.texture};
      shader.uniforms.wfTimberReady=tile.ready;
      shader.uniforms.wfTimberMeters={value:new THREE.Vector2(...timber.tileMeters)};
      shader.uniforms.wfTimberTint={value:swatch?.method==='平铺转译' ? new THREE.Color(swatch.colors[0]) : new THREE.Color(0,0,0)};
      shader.uniforms.wfTintMix={value:preservePaint ? .09 : .8};
      shader.uniforms.wfGrainStrength={value:preservePaint ? .63 : .145};
      shader.uniforms.wfReliefDepth={value:preservePaint ? .024 : .005};
    }
    let uniforms=tile ? '\nuniform sampler2D wfTimberMap; uniform bool wfTimberReady; uniform vec2 wfTimberMeters; uniform vec3 wfTimberTint; uniform float wfTintMix,wfGrainStrength,wfReliefDepth;' : '';
    if (name==='linen') {
      const dye=preservePaint && selected ? new THREE.Color(selected.colors[0]) : undefined;
      shader.uniforms.wfDye={value:dye ? new THREE.Vector4(dye.r,dye.g,dye.b,.08) : new THREE.Vector4(0,0,0,0)};
      uniforms+='\nuniform vec4 wfDye;';
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', vary+uniforms)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec2 wfDx=dFdx(wfFaceUv),wfDy=dFdy(wfFaceUv);
      vec3 wfPx=dFdx(-vViewPosition),wfPy=dFdy(-vViewPosition);
      float wfDet=wfDx.x*wfDy.y-wfDx.y*wfDy.x;
      if(abs(wfDet)>1e-12) {
        vec3 wfU=(wfPx*wfDy.y-wfPy*wfDx.y)/wfDet;
        vec3 wfV=(wfPy*wfDx.x-wfPx*wfDy.x)/wfDet;
        vec2 wfSize=max(vec2(.001),vec2(length(wfU),length(wfV)));
        float wfNarrow=min(wfSize.x,wfSize.y);
        vec2 wfPoint=clamp(wfFaceUv,0.,1.)*wfSize;
        vec2 wfDist=min(wfPoint,wfSize-wfPoint);
        vec2 wfAA=max(vec2(.0001),fwidth(wfDist));
        float wfRadius=min(${look.radius},wfNarrow*.14);
        vec2 wfBevel=(1.-smoothstep(vec2(0.),vec2(wfRadius)+wfAA,wfDist))*sign(wfFaceUv-.5)
          *(1.-smoothstep(vec2(wfRadius),vec2(4.*wfRadius),wfAA));
        float wfEdge=max(abs(wfBevel.x),abs(wfBevel.y));
        normal=normalize(normal+(wfU/wfSize.x*wfBevel.x+wfV/wfSize.y*wfBevel.y)*${look.roll});
        ${look.shade}
      }`);
  }, {order:810,cacheKey:()=> 'wf-voxel-'+name+(preservePaint?'-stock':'')});
}
