import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Fin geometry and swaying motion.
 * quad: 0 = lobed fin (pectoral, pelvic, second dorsal, anal), 1 = first dorsal, 2 = upper and lower caudal lobes, 3 = small terminal lobe
 * a = base to tip (0..1), b = trailing to leading edge (-1..1)
 */
const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// Fin ray coordinate, one ray per integer. Same formula as RAY_GLSL below, so the ridges match the texture
function rayPhi(quad, a, b) {
  let p;
  if (quad === 0) p = Math.atan2((b - 0.312 * ss(0, 0.35, a)) * 0.42, a + 0.08) * 34;
  else if (quad === 3) p = Math.atan2(b * 0.5, a + 0.08) * 26;
  else if (quad === 1) p = Math.atan2(b * 0.62, a + 0.4) * 7.6;
  else p = (b - a * 0.1) * 10.5;
  return p + 0.22 * Math.sin(p * 1.7 + quad);
}
export const RAY_GLSL = /* glsl */ `
float rayPhi(float kind, float a, float b){
  float p;
  if(kind < .5) p = atan((b-.312*smoothstep(0.,.35,a))*.42, a+.08)*34.;
  else if(kind > 2.5) p = atan(b*.5, a+.08)*26.;
  else if(kind < 1.5) p = atan(b*.62, a+.40)*7.6;
  else p = (b-a*.10)*10.5;
  return p + .22*sin(p*1.7+kind);
}`;

// Membrane pleats (m), height of the ray ridges (m), thickness at the base (m)
const STYLE = [
  { pleat: 0.0008, ridge: 0.0009, base: 0.0060 },
  { pleat: 0.0030, ridge: 0.0019, base: 0.0060 },
  { pleat: 0.0012, ridge: 0.0013, base: 0.0150 },
  { pleat: 0.0011, ridge: 0.0009, base: 0.0060 },
];

export function buildFin({ quad, origin, axis, lead, len, width, lobe = 0, thick = 0.02, boneBase = -1, bones = 6, camber = 0, sweep = 0, baseCurve = null, phase = 0, soft = 1, spineWeights, bodyLength }) {
  const NA = 44, NB = quad === 1 ? 96 : 150, st = STYLE[quad];
  const A = axis.clone().normalize();
  const B = lead.clone().addScaledVector(A, -lead.dot(A)).normalize();
  const N = new THREE.Vector3().crossVectors(A, B);
  const parts = [];
  for (const side of [1, -1]) {
    const pos = [], uv = [], si = [], sw = [], idx = [], fa = [], fn = [], fp = [];
    for (let i = 0; i <= NA; i++)
      for (let j = 0; j <= NB; j++) {
        const a = i / NA, b = (j / NB) * 2 - 1;
        const phi = rayPhi(quad, a, b), f = phi - Math.floor(phi) - 0.5;
        const grow = ss(0.04, 0.45, a) * (1 - 0.35 * ss(0.75, 1, a));
        let t = st.base * Math.pow(1 - a, 1.6) + 0.0007 + st.ridge * Math.exp(-f * f * 16) * (1 - 0.65 * a) * ss(0, 0.2, a);
        let mid = -st.pleat * Math.cos(f * Math.PI * 2) * grow;
        if (lobe > 0) {
          const lw = 0.36 * Math.pow(Math.max(0, 1 - Math.pow(a / lobe, 2.2)), 0.7), c0 = quad === 0 ? 0.24 * ss(0, 0.35, a) : 0;
          const k = lw > 0 ? Math.max(0, 1 - ((b - c0) / lw) ** 2) : 0;
          t += thick * Math.sqrt(k) * Math.pow(Math.max(0, 1 - a / lobe), 0.55) * 0.95;
          mid *= 1 - ss(0, 0.5, k);
        }
        // Narrow the front and rear ends of the base so they blend into the body
        t *= 1 - 0.85 * ss(0.8, 1, Math.abs(b)) * (1 - a);
        if (Math.abs(b) > 0.999 || i === NA) t = 0;
        // Gentle camber, and undulation that grows toward the tip
        mid += camber * (a * a * 0.6 + b * b * a * 0.5) + len * ss(0.3, 1, a) * (0.02 * Math.sin(b * 4.2 + a * 3 + phase) + 0.045 * (a - 0.3) * b);
        const p = origin.clone()
          .addScaledVector(A, a * len)
          .addScaledVector(B, (b * width) / 2 - Math.pow(a, 1.25) * sweep * (quad === 2 ? 1 - b * 0.35 : 1))
          .addScaledVector(N, side * t + mid);
        if (baseCurve) baseCurve(p, a, b);
        pos.push(p.x, p.y, p.z);
        uv.push(((quad % 2) + 0.002 + a * 0.996) / 2, (Math.floor(quad / 2) + 0.002 + (b * 0.5 + 0.5) * 0.996) / 2);
        fa.push(A.x, A.y, A.z);
        fn.push(N.x, N.y, N.z);
        fp.push(a, b, len, phase + (quad === 2 ? 100 : 0) + soft * 1000);
        if (boneBase >= 0) {
          const g = Math.min(a * (bones - 1), bones - 1.001), k = Math.floor(g);
          si.push(boneBase + k, boneBase + k + 1, 0, 0);
          sw.push(1 - (g - k), g - k, 0, 0);
        } else {
          const w = spineWeights(-p.x / bodyLength);
          si.push(w[0], w[1], 0, 0);
          sw.push(w[2], w[3], 0, 0);
        }
      }
    const W = NB + 1;
    for (let i = 0; i < NA; i++)
      for (let j = 0; j < NB; j++) {
        const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
        side > 0 ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.setAttribute('aFinA', new THREE.Float32BufferAttribute(fa, 3));
    g.setAttribute('aFinN', new THREE.Float32BufferAttribute(fn, 3));
    g.setAttribute('aFin', new THREE.Float32BufferAttribute(fp, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeGeometries(parts);
}

/**
 * Soft, seaweed-like swaying. Adds waves that travel from base to tip, perpendicular to the fin surface.
 * Applied to the rest pose before skinning, on top of the bone-driven strokes.
 */
export const FIN_VERTEX = {
  pars: /* glsl */ `
    attribute vec3 aFinA, aFinN; attribute vec4 aFin; uniform float uFinCalm;
    float finWave(float a, float b){
      float soft = floor(aFin.w/1000. + .001), r = aFin.w - soft*1000.; bool tail = r > 50.; float ph = tail ? r-100. : r;
      float t = aqTime*mix(1., .72, uFinCalm);
      float g = tail ? smoothstep(.05,1.,a) : pow(smoothstep(.12,1.,a), 1.35);
      float w = .105*sin((tail ? -3.1*b + 1.6*a : 4.6*a + .9*b) - 1.75*t + ph)
              + .050*sin(7.8*a - 2.7*b - 2.9*t + ph*1.7)
              + .026*sin(5.5*b + 11.*a - 4.3*t + ph*2.3);
      // The edges curl more
      w *= .72 + .55*b*b;
      return aFin.z*g*w*(tail ? 1.25 : 1.)*mix(1., .7, uFinCalm);
    }`,
  normal: /* glsl */ `{
      float w0 = finWave(aFin.x, aFin.y), wa = (finWave(aFin.x+.02, aFin.y)-w0)/(.02*aFin.z), wb = (finWave(aFin.x, aFin.y+.04)-w0)/(.02*aFin.z*.45);
      vec3 fb = cross(aFinN, aFinA);
      objectNormal = normalize(objectNormal - dot(objectNormal, aFinN)*(aFinA*wa + fb*wb)*.6); }`,
  position: 'transformed += aFinN*finWave(aFin.x, aFin.y);',
};
