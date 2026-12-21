import * as THREE from 'three';
import { addMaterialShaderPatch } from '@voxel-studio/render-runtime/utils/MaterialShaderPatchChain.js';

// The workshop lights the edge of a voxel instead of rounding the geometry.
// Recover the face's metric axes from the view-space derivatives so scaling,
// rotation and batching cannot turn a wide worktop into hundreds of planks.
const finishes = {
  timber: {
    roughness: .71, metalness: .01, radius: .028, roll: .43,
    shade: `
      vec2 wfBrush = wfSize.x > wfSize.y ? wfPoint.yx : wfPoint;
      float wfPitch = clamp(2.0 / wfNarrow, 3.2, 12.0);
      float wfPhase = wfBrush.x * wfPitch + .2*sin(1.15*wfBrush.y+.8*wfBrush.x) + .12*sin(.45*wfBrush.y);
      float wfPixel = max(fwidth(wfPhase),.018);
      float wfVisible = 1.0-smoothstep(.22,.65,wfPixel);
      float wfStroke = (1.0-smoothstep(.025,.095+wfPixel,abs(fract(wfPhase)-.5))) * wfVisible;
      float wfGlint = (1.0-smoothstep(.018,.12+wfPixel,abs(fract(wfPhase+.17)-.5))) * wfVisible;
      float wfWash = sin(1.8*wfBrush.x*wfPitch+.55*sin(.9*wfBrush.y))*(1.0-smoothstep(.4,1.3,wfPixel));
      diffuseColor.rgb *= 1.0+.018*wfWash-.045*wfStroke+.01*wfGlint;
      roughnessFactor = clamp(roughnessFactor+.05*wfStroke-.09*wfEdge,.52,.82);`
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
      diffuseColor.rgb *= .99+.026*(wfWeave.x+wfWeave.y);
      normal = normalize(normal + .035*(wfU/wfSize.x*wfWeave.x+wfV/wfSize.y*wfWeave.y));`
  }
};

export function applyVoxelFinish(material: THREE.Material, name: unknown) {
  if (!(material instanceof THREE.MeshStandardMaterial) ||
      (name !== 'timber' && name !== 'enamel' && name !== 'linen')) return;
  const look = finishes[name];
  material.metalness = look.metalness;
  material.roughness = look.roughness;
  addMaterialShaderPatch(material, 'wf-voxel-finish', shader => {
    const vary = '#include <common>\nvarying vec2 wfFaceUv;';
    shader.vertexShader = shader.vertexShader.replace('#include <common>', vary)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nwfFaceUv = uv;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', vary)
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
  }, {order:810,cacheKey:()=> 'wf-voxel-'+name});
}
