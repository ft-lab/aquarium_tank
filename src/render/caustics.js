import * as THREE from 'three';
import { TANK } from '../config.js';

export const CAUSTIC_TILE = 2.4; // Real size of one caustics tile (m)

// A sum of sine waves with integer wave numbers makes a perfectly tileable water surface
const WAVES = [
  [1, 2, 0.0042], [-2, 1, 0.0038], [2, 3, 0.0024], [3, -2, 0.0021], [-1, 4, 0.0017], [4, 1, 0.0015],
  [-4, 3, 0.0010], [5, 2, 0.00085], [2, -5, 0.0008], [-3, -6, 0.0005], [7, -1, 0.00042], [6, 5, 0.0003],
];

export const WAVE_GLSL = /* glsl */ `
vec3 aqWaves(vec2 p, float t){ // p: tile coordinates (1.0 = one tile). Returns height and gradient (m/m)
  vec3 r = vec3(0.);
  ${WAVES.map(([kx, kz, a], i) => {
    const k = (2 * Math.PI * Math.hypot(kx, kz)) / CAUSTIC_TILE;
    const w = Math.sqrt(9.8 * k) * 0.42;
    return `{ vec2 k = vec2(${kx.toFixed(1)}, ${kz.toFixed(1)}) * 6.2831853; float a = dot(k,p) + ${w.toFixed(4)}*t + ${(i * 2.399).toFixed(3)};
      r += ${a.toFixed(6)} * vec3(sin(a), cos(a)*k/${CAUSTIC_TILE.toFixed(2)}); }`;
  }).join('\n  ')}
  return r;
}`;

/** Refracts a grid through the water surface and derives the caustics pattern from the area ratio, every frame */
export class Caustics {
  constructor(size = 512) {
    this.target = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
    });
    this.time = { value: 0 };
    const geo = new THREE.PlaneGeometry(1.5, 1.5, 300, 300);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: { t: this.time },
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        vertexShader: /* glsl */ `
          uniform float t; varying vec2 vOld;
          ${WAVE_GLSL}
          void main(){
            vec2 p = position.xy + .5;
            vec3 w = aqWaves(p, t);
            vOld = p;
            // Horizontal shift from refraction is roughly depth * gradient * (1 - 1/n)
            vec2 q = p - w.yz * ${(2.1 * 0.25 / CAUSTIC_TILE * 3.0).toFixed(4)};
            gl_Position = vec4(q*2.-1., 0., 1.);
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vOld;
          void main(){
            vec2 a = dFdx(vOld), b = dFdy(vOld);
            float area = abs(a.x*b.y - a.y*b.x) * ${(size * size).toFixed(1)};
            gl_FragColor = vec4(vec3(min(area, 4.5)), 1.);
          }`,
      })
    );
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
  }

  render(renderer, time) {
    this.time.value = time;
    const c = renderer.getClearColor(new THREE.Color());
    const a = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(c, a);
  }
}

// Optical properties of water. Red is absorbed fastest, so distant objects sink into blue-green.
export const WATER_GLSL = /* glsl */ `
uniform sampler2D aqCaustic;
const vec3 AQ_MIN = vec3(${(-TANK.w / 2).toFixed(3)}, ${TANK.baseY.toFixed(3)}, ${(-TANK.d / 2).toFixed(3)});
const vec3 AQ_MAX = vec3(${(TANK.w / 2).toFixed(3)}, ${TANK.waterTop.toFixed(3)}, ${(TANK.d / 2).toFixed(3)});
const vec3 AQ_SIGMA_L = vec3(.120, .055, .045);
vec2 aqBox(vec3 ro, vec3 rd, vec3 mn, vec3 mx){
  vec3 inv = 1. / (rd + vec3(1e-6));
  vec3 a = (mn-ro)*inv, b = (mx-ro)*inv;
  vec3 lo = min(a,b), hi = max(a,b);
  return vec2(max(max(lo.x,lo.y),lo.z), min(min(hi.x,hi.y),hi.z));
}
// Attenuation in the water for light travelling from l to p, multiplied by the caustics pattern
vec3 aqWaterLight(vec3 p, vec3 l){
  vec3 d = p - l; float dist = length(d); d /= dist;
  vec2 h = aqBox(l, d, AQ_MIN, AQ_MAX);
  float t0 = max(h.x, 0.), len = min(h.y, dist) - t0;
  if(len <= 0.) return vec3(1.);
  vec2 uv = (l + d*t0).xz / ${CAUSTIC_TILE.toFixed(2)};
  float lod = mix(5., 0., smoothstep(0., 1.4, len));
  vec2 o = d.xz * .0014 + .0004;
  vec3 c = vec3(textureLod(aqCaustic, uv+o, lod).r, textureLod(aqCaustic, uv, lod).r, textureLod(aqCaustic, uv-o, lod).r);
  c = mix(vec3(1.), min(c, vec3(4.)), .74);
  return c * exp(-AQ_SIGMA_L * len);
}`;
