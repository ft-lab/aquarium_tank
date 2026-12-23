import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE } from './noise.glsl.js';
import { QUALITY } from '../config.js';

/**
 * Bakes procedural surfaces on the GPU once and returns a set of PBR textures.
 *   map          : Diffuse color (sRGB, a = opacity)
 *   ormMap       : R = AO, G = Roughness, B = Metallic
 *   normalMap    : Tangent-space normals derived from the height
 *
 * The glsl argument must define:
 *   struct Surf { vec3 albedo; float alpha, height, rough, metal, ao; };
 *   void surface(vec2 uv, inout Surf s)   ... height is in meters
 *   vec2 metersAt(vec2 uv)                ... (optional, customMeters) real size covered by uv 1.0
 */
export function bakeSurface(renderer, { width, height, glsl, meters = [1, 1], customMeters = false, uniforms = {}, repeat = true, floatNormal = false }) {
  const wrap = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  const gBuf = new THREE.WebGLRenderTarget(width, height, { count: 3, depthBuffer: false });
  const [albedo, orm, h] = gBuf.textures;
  for (const t of [albedo, orm]) {
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = wrap;
    t.anisotropy = QUALITY.aniso;
  }
  albedo.colorSpace = THREE.SRGBColorSpace;
  h.type = THREE.FloatType;
  h.minFilter = h.magFilter = THREE.NearestFilter;
  h.wrapS = h.wrapT = wrap;

  const vertexShader = /* glsl */ `
    out vec2 vUv;
    void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

  const common = { glslVersion: THREE.GLSL3, vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending };
  const defs = /* glsl */ `
    precision highp float; precision highp int;
    in vec2 vUv;
    ${NOISE}
    struct Surf { vec3 albedo; float alpha; float height; float rough; float metal; float ao; };
    uniform vec2 uMeters;
    ${glsl}`;

  const surfMat = new THREE.ShaderMaterial({
    ...common,
    uniforms: { uLoopCap: { value: 4096 }, uMeters: { value: new THREE.Vector2(...meters) }, ...uniforms },
    fragmentShader: /* glsl */ `
      layout(location=0) out vec4 oAlbedo;
      layout(location=1) out vec4 oORM;
      layout(location=2) out vec4 oHeight;
      ${defs}
      void main(){
        Surf s = Surf(vec3(.5), 1., 0., .6, 0., 1.);
        surface(vUv, s);
        oAlbedo = vec4(clamp(s.albedo,0.,1.), s.alpha);
        oORM = vec4(sat(s.ao), clamp(s.rough,.04,1.), sat(s.metal), 1.);
        oHeight = vec4(s.height, 0., 0., 1.);
      }`,
  });

  const nBuf = new THREE.WebGLRenderTarget(width, height, {
    depthBuffer: false,
    type: floatNormal ? THREE.HalfFloatType : THREE.UnsignedByteType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    wrapS: wrap,
    wrapT: wrap,
    anisotropy: QUALITY.aniso,
  });
  const nrmMat = new THREE.ShaderMaterial({
    ...common,
    uniforms: { uLoopCap: { value: 4096 }, uMeters: { value: new THREE.Vector2(...meters) }, tH: { value: h }, ...uniforms },
    fragmentShader: /* glsl */ `
      layout(location=0) out vec4 oN;
      uniform sampler2D tH;
      ${defs}
      ${customMeters ? '' : 'vec2 metersAt(vec2 uv){ return uMeters; }'}
      void main(){
        vec2 px = 1. / vec2(textureSize(tH,0));
        #define H(x,y) texture(tH, vUv + vec2(x,y)*px).r
        float dx = (H(1,1)+2.*H(1,0)+H(1,-1)) - (H(-1,1)+2.*H(-1,0)+H(-1,-1));
        float dy = (H(1,1)+2.*H(0,1)+H(-1,1)) - (H(1,-1)+2.*H(0,-1)+H(-1,-1));
        vec2 m = max(metersAt(vUv), 1e-4) * px * 8.;
        vec3 n = normalize(vec3(-dx/m.x, -dy/m.y, 1.));
        oN = vec4(n*.5+.5, 1.);
      }`,
  });

  // flushBakes does all the drawing later. Only empty texture containers are returned here
  queue.push({ surfMat, nrmMat, gBuf, nBuf, h });

  return { map: albedo, ormMap: orm, normalMap: nBuf.texture };
}

const queue = [];

/**
 * Bakes every queued texture.
 * Shader compilation takes most of the time, so all of it starts at once and the browser can compile in parallel where supported.
 */
export async function flushBakes(renderer) {
  const scene = new THREE.Scene(), camera = new THREE.Camera(), plane = new THREE.PlaneGeometry(2, 2);
  for (const q of queue) scene.add(new THREE.Mesh(plane, q.surfMat), new THREE.Mesh(plane, q.nrmMat));
  const prev = renderer.getRenderTarget();
  const warm = new THREE.WebGLRenderTarget(4, 4);
  renderer.setRenderTarget(warm);
  await renderer.compileAsync(scene, camera);
  const quad = new FullScreenQuad();
  for (const { surfMat, nrmMat, gBuf, nBuf, h } of queue.splice(0)) {
    quad.material = surfMat;
    drawTiled(renderer, quad, gBuf);
    quad.material = nrmMat;
    drawTiled(renderer, quad, nBuf);
    surfMat.dispose();
    nrmMat.dispose();
    // The height is no longer needed once the normals exist. It is a large 32-bit float texture, so free the GPU memory
    renderer.getContext().deleteTexture(renderer.properties.get(h).__webglTexture);
    renderer.properties.remove(h);
  }
  renderer.setRenderTarget(prev);
  quad.dispose();
  plane.dispose();
  warm.dispose();
}

// A single long draw call can hit the GPU timeout and lose the context, so draw in small tiles
const TILE = 512;
function drawTiled(renderer, quad, target) {
  const gl = renderer.getContext();
  const mips = target.textures.map((t) => t.generateMipmaps);
  target.scissorTest = true;
  for (let y = 0; y < target.height; y += TILE)
    for (let x = 0; x < target.width; x += TILE) {
      const last = x + TILE >= target.width && y + TILE >= target.height;
      target.textures.forEach((t, i) => (t.generateMipmaps = mips[i] && last));
      target.scissor.set(x, y, TILE, TILE);
      renderer.setRenderTarget(target);
      quad.render(renderer);
      gl.finish();
    }
  target.scissorTest = false;
}

/** Expands a baked set into MeshStandard/PhysicalMaterial parameters */
export function pbrMaps(set) {
  return {
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.ormMap,
    metalnessMap: set.ormMap,
    roughness: 1,
    metalness: 1,
  };
}
