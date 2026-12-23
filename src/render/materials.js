import * as THREE from 'three';
import { WATER_GLSL } from './caustics.js';

// Uniforms shared by every material
export const shared = {
  aqCaustic: { value: null },
  aqTime: { value: 0 },
};

const LIGHTS = THREE.ShaderChunk.lights_fragment_begin;
const SPLIT = LIGHTS.indexOf('#if ( NUM_SPOT_LIGHTS > 0 )');
const SPLIT_END = LIGHTS.indexOf('#pragma unroll_loop_end', SPLIT);

function lightsChunk(translucency) {
  let spot = LIGHTS.slice(SPLIT, SPLIT_END);
  spot = spot.replace(
    'getSpotLightInfo( spotLight, geometryPosition, directLight );',
    `getSpotLightInfo( spotLight, geometryPosition, directLight );
     if( directLight.visible ) directLight.color *= aqWaterLight( aqWP, ( aqInvView * vec4( spotLight.position, 1. ) ).xyz );`
  );
  if (translucency) {
    // Light passing through leaves and fins: pick up light from behind as diffuse color
    const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
    spot = spot.replace(call, `${call}
      { float aqB = saturate( dot( -geometryNormal, directLight.direction ) * .8 + .2 );
        reflectedLight.directDiffuse += directLight.color * aqB * uTransl * BRDF_Lambert( material.diffuseColor ); }`);
  }
  return `mat4 aqInvView = inverse( viewMatrix );
    vec3 aqWP = ( aqInvView * vec4( - vViewPosition, 1. ) ).xyz;
    ${LIGHTS.slice(0, SPLIT)}${spot}${LIGHTS.slice(SPLIT_END)}`;
}

let uid = 0;

/**
 * Extends MeshStandard/Physical/Depth materials.
 *  translucency : Color of the transmitted light
 *  vertex       : { pars, normal, position } vertex deformation (shared with the shadow depth material)
 *  triplanar    : { scale, moss, detail } applies the PBR maps by projecting from three directions instead of using UVs
 *  fragment     : { pars, color, end } extra shader code to insert
 */
export function patchMaterial(mat, { translucency = null, vertex = null, triplanar = null, fragment = null, uniforms = {} } = {}) {
  const id = `aq${uid++}`;
  const isDepth = mat.isMeshDepthMaterial;
  mat.customProgramCacheKey = () => id;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, uniforms);
    if (translucency) s.uniforms.uTransl = { value: translucency };
    if (vertex) {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float aqTime;\n${vertex.pars ?? ''}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex.position ?? ''}`);
      if (!isDepth && vertex.normal) {
        s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${vertex.normal}`);
      }
    }
    if (isDepth) return;

    let pars = `#include <common>\n${WATER_GLSL}\nuniform float aqTime;\n`;
    if (translucency) pars += 'uniform vec3 uTransl;\n';
    if (fragment?.pars) pars += fragment.pars;
    let f = s.fragmentShader;

    if (triplanar) {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTriP; varying vec3 vTriN;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vTriP = ( modelMatrix * vec4( position, 1. ) ).xyz; vTriN = normalize( mat3( modelMatrix ) * normal );`
        );
      pars += /* glsl */ `
        varying vec3 vTriP; varying vec3 vTriN;
        vec3 triW; vec2 triX, triY, triZ;
        void triInit(){
          triW = pow(abs(normalize(vTriN)), vec3(5.)); triW /= triW.x+triW.y+triW.z;
          vec3 p = vTriP * ${triplanar.scale.toFixed(3)};
          triX = p.zy; triY = p.xz + .37; triZ = p.xy + .71;
        }
        vec4 tri(sampler2D t){ return texture2D(t,triX)*triW.x + texture2D(t,triY)*triW.y + texture2D(t,triZ)*triW.z; }
      `;
      const det = triplanar.detail ?? 0;
      const detailColor = det ? `{ vec3 dc = (texture2D(map,triX*${det.toFixed(2)}).rgb*triW.x + texture2D(map,triY*${det.toFixed(2)}).rgb*triW.y + texture2D(map,triZ*${det.toFixed(2)}).rgb*triW.z);
          diffuseColor.rgb *= clamp(.42 + dot(dc, vec3(.333))*9.5, .35, 1.9); }` : '';
      const detailNormal = (k) => (det ? ` + (texture2D(normalMap,${k}*${det.toFixed(2)}).xyz*2.-1.)*vec3(.75,.75,0.)` : '');
      const moss = triplanar.moss
        ? `float mossN = texture2D(map, vTriP.xz*.9).g + texture2D(map, vTriP.xz*3.1).g*.6;
           float aqMoss = smoothstep(.35,.85, normalize(vTriN).y + (mossN-.3)*1.2) * ${triplanar.moss.toFixed(2)};
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.016,.034,.006)*(.6+mossN*5.), aqMoss);`
        : 'float aqMoss = 0.;';
      f = f
        .replace('#include <map_fragment>', `triInit(); diffuseColor *= vec4(tri(map).rgb, 1.);\n${detailColor}\n${moss}`)
        .replace('#include <roughnessmap_fragment>', 'vec4 triORM = tri(roughnessMap); float roughnessFactor = mix(triORM.g, .92, aqMoss);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = triORM.b;')
        .replace(
          '#include <normal_fragment_maps>',
          `{ vec3 wn = normalize(vTriN);
             vec3 nx = texture2D(normalMap,triX).xyz*2.-1.${detailNormal('triX')}, ny = texture2D(normalMap,triY).xyz*2.-1.${detailNormal('triY')}, nz = texture2D(normalMap,triZ).xyz*2.-1.${detailNormal('triZ')};
             vec3 r = vec3(0.,nx.y,nx.x)*triW.x + vec3(ny.x,0.,ny.y)*triW.y + vec3(nz.x,nz.y,0.)*triW.z;
             normal = normalize( mat3(viewMatrix) * normalize(wn + r*normalScale.x) ); }`
        )
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= triORM.r; reflectedLight.directDiffuse *= mix(1., triORM.r, .55);');
    }

    f = f.replace('#include <common>', pars).replace('#include <lights_fragment_begin>', lightsChunk(!!translucency));
    if (fragment?.color) f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${fragment.color}`);
    if (fragment?.end) f = f.replace('#include <opaque_fragment>', `${fragment.end}\n#include <opaque_fragment>`);
    s.fragmentShader = f;
  };
  return mat;
}

/** Shadow depth material for meshes with vertex deformation */
export function depthMaterialFor(mat, vertex, uniforms = {}) {
  const d = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, map: mat.map, alphaTest: mat.alphaTest });
  return patchMaterial(d, { vertex, uniforms });
}
