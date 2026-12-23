import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeSurface, pbrMaps } from '../textures/bake.js';
import { patchMaterial, depthMaterialFor } from '../render/materials.js';
import { QUALITY, TANK } from '../config.js';
import { soilHeight, noise3, mulberry } from './terrain.js';
import { inCave } from './cave.js';

const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

/** Density of the carpet plants, 0 to 1. Based on a band along the front, with noise shaping an irregular edge */
export function carpetMask(x, z) {
  if (Math.abs(x) > TANK.w / 2 - 0.05 || z > TANK.d / 2 - 0.05) return 0;
  const n = noise3(x * 0.75 + 4, 2.3, z * 0.95) * 0.95 + noise3(x * 2.2, 7.1, z * 2.4) * 0.35;
  const front = ss(0.25, 1.75, z + n * 0.9);
  const path = 1 - 0.95 * Math.exp(-(((x + 0.25 + 0.5 * Math.sin(z * 1.6)) / 0.42) ** 2)); // Bare soil path leading to the cave
  return ss(0.38, 0.62, front * path) * (inCave(x, z, 0.05) ? 0 : 1);
}

// The whole tuft sways in the current. Leaves keep their shape and shift according to their height above the base
const CLUMP_VERTEX = {
  pars: /* glsl */ `
    vec3 clumpSway(vec3 p){
      vec3 s2 = vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz));
      vec3 o = instanceMatrix[3].xyz; float h = max(p.y,0.)*sqrt(s2.y);
      float a = o.x*2.1 + o.z*3.3 + p.x*3. + p.z*2.;
      vec3 w = vec3(sin(aqTime*.75-a), 0., .7*cos(aqTime*.61-a*1.1)) + .4*vec3(sin(aqTime*1.7+a*2.3), 0., cos(aqTime*1.5+a*1.9));
      w *= .13*h;
      return vec3(dot(instanceMatrix[0].xyz,w), dot(instanceMatrix[1].xyz,w), dot(instanceMatrix[2].xyz,w))/s2;
    }`,
  position: 'transformed += clumpSway(position);',
};

function setColor(g, fn) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.set(fn(p.getX(i), p.getY(i), p.getZ(i), i), i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

// A single rounded leaflet with raised edges and a slightly curled tip
function roundLeaf(len, wid) {
  const W = [0.16, 0.86, 1.0, 0.62, 0.0], T = [0, 0.3, 0.58, 0.86, 1], p = [], u = [], ix = [];
  T.forEach((t, i) => {
    for (const a of [-1, 0, 1]) {
      p.push(a * W[i] * wid * 0.5, t * len, (a * a * 0.2 * W[i] + 0.16 * t * t) * wid);
      u.push(a * W[i] * 0.48 + 0.5, t);
    }
  });
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const a = i * 3 + j; ix.push(a, a + 1, a + 3); if (i < 3) ix.push(a + 1, a + 4, a + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

/** A tuft of carpet plant made of several stems (about 5 cm tall) */
function carpetTuft(R, sprigs) {
  const parts = [], leaf = roundLeaf(0.0115, 0.0085), m = new THREE.Matrix4(), tilt = new THREE.Matrix4(), v = new THREE.Vector3();
  for (let s = 0; s < sprigs; s++) {
    const a = s * 2.399 + R(), r = 0.031 * Math.sqrt((s + 0.4) / sprigs), H = 0.03 + R() * 0.026, lean = 0.18 + (r / 0.031) * 0.55;
    tilt.makeRotationFromEuler(new THREE.Euler(Math.cos(a) * lean, 0, -Math.sin(a) * lean, 'XYZ')).setPosition(Math.sin(a) * r, 0, Math.cos(a) * r);
    const stem = new THREE.CylinderGeometry(0.0005, 0.0008, H, 3, 1, true).translate(0, H / 2, 0);
    stem.applyMatrix4(tilt);
    parts.push(stem);
    const nodes = 5;
    for (let k = 0; k < nodes; k++) {
      const t = (k + 1) / nodes, y = H * (0.18 + 0.82 * t), sz = (0.72 + 0.4 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.1))) * (0.85 + R() * 0.35);
      const cnt = k === nodes - 1 ? 3 : 2;
      for (let q = 0; q < cnt; q++) {
        const g = leaf.clone(), yaw = (q / cnt) * Math.PI * 2 + k * 1.571 + R() * 0.7;
        g.scale(sz, sz, sz);
        g.rotateX(1.42 - t * 0.62 + (R() - 0.5) * 0.35);
        m.makeRotationY(yaw).setPosition(0, y, 0);
        g.applyMatrix4(m).applyMatrix4(tilt);
        parts.push(g);
      }
    }
  }
  const g = mergeGeometries(parts);
  // Normals blend the leaf direction with the roundness of the tuft; vertex colors darken the base
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) * 14, 0.75, p.getZ(i) * 14).normalize();
    n.setXYZ(i, n.getX(i) * 0.62 + v.x * 0.5, Math.abs(n.getY(i)) * 0.62 + v.y * 0.5, n.getZ(i) * 0.62 + v.z * 0.5);
  }
  g.normalizeNormals();
  return setColor(g, (x, y) => { const k = ss(0.002, 0.05, y); return [0.10 + 1.2 * k * k, 0.17 + 1.0 * k, 0.12 + 0.55 * k]; });
}

/** A clump of moss with thin, feathery branches radiating outward (normalized to a radius of 1) */
function mossTuft(R, fronds) {
  const pos = [], nor = [], uv = [], col = [], ix = [];
  const D = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3(), N = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const tri = (a, b, c, shade) => {
    const k = pos.length / 3;
    for (const [p, t] of [[a, 0], [b, 0], [c, 1]]) {
      pos.push(p.x, p.y, p.z);
      N.copy(p).setY(p.y + 0.35).normalize().addScaledVector(U, 0.35).normalize();
      nor.push(N.x, N.y, N.z);
      uv.push(0.5 + (t ? 0 : 0.1), 0.3 + t * 0.5);
      const s = shade * (0.8 + 0.5 * t);
      col.push(s * 0.92, s, s * 0.62);
    }
    ix.push(k, k + 1, k + 2);
  };
  for (let f = 0; f < fronds; f++) {
    // Spread almost evenly over a hemisphere
    const h = (f + 0.5) / fronds, y = 1 - h * 1.05, r = Math.sqrt(Math.max(0, 1 - y * y)), a = f * 2.39996 + R() * 0.5;
    D.set(Math.cos(a) * r, Math.max(y, -0.05), Math.sin(a) * r).normalize();
    D.x += (R() - 0.5) * 0.5; D.y += (R() - 0.5) * 0.35; D.z += (R() - 0.5) * 0.5; D.normalize();
    S.crossVectors(D, up);
    if (S.lengthSq() < 0.01) S.set(1, 0, 0);
    S.normalize().applyAxisAngle(D, (R() - 0.5) * 2.4);
    U.crossVectors(S, D).normalize();
    const L = 0.5 + R() * 0.42, n = 15, bend = 0.25 + R() * 0.35, tone = 0.75 + R() * 0.5;
    const at = (t, o) => o.copy(D).multiplyScalar(0.42 + L * t).addScaledVector(up, -bend * t * t * 0.55).multiply(new THREE.Vector3(1, 0.72, 1));
    for (let i = 0; i < n; i++) {
      const t = i / n, w = 0.062 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.12)) + 0.012, sh = tone * (0.16 + 0.95 * t * t + 0.14 * t);
      at(t, P); at(t + 0.036, Q);
      const A = P.clone(), B = Q.clone();
      for (const s of [1, -1]) {
        const C = P.clone().addScaledVector(S, s * w).addScaledVector(D, w * 0.8).addScaledVector(U, (R() - 0.4) * w * 1.1);
        tri(A, B, C, sh);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ix);
  // Add a dark core so the clump is not see-through
  const core = new THREE.IcosahedronGeometry(0.62, 3).scale(1, 0.72, 1);
  core.setIndex([...Array(core.attributes.position.count).keys()]);
  setColor(core, () => [0.07, 0.09, 0.045]);
  return mergeGeometries([g, core]);
}

function leafMaps(renderer, base, dark, veins) {
  return bakeSurface(renderer, {
    width: 256, height: 256, repeat: false, meters: [0.0085, 0.0115],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        float a = uv.x*2.-1., n = fbm(uv*5., vec2(0.), 4);
        float mid = gauss(a,.075), v = pow(abs(sin((uv.y*7.-abs(a)*2.4)*PI)),14.)*${veins.toFixed(2)};
        vec3 c = mix(vec3(${dark}), vec3(${base}), sat(.6+n*.9));
        c = mix(c, c*1.5, sat(mid*.6+v*.45)); c *= mix(1.,.78,smoothstep(.7,1.,abs(a)));
        s.albedo = c; s.height = mid*.00016 + v*.00007 + n*.0001; s.rough = .40+n*.15; s.metal = 0.;
      }`,
  });
}

/** Picks well-spaced spots for moss on the upward-facing parts of rocks and driftwood */
function pickOn(geo, R, count, minUp, gap, keep) {
  const p = geo.attributes.position, n = geo.attributes.normal, out = [];
  for (let k = 0; k < 9000 && out.length < count; k++) {
    const i = Math.floor(R() * p.count);
    if (n.getY(i) < minUp) continue;
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    if (!keep(v) || out.some((o) => o.v.distanceTo(v) < gap)) continue;
    out.push({ v, n: new THREE.Vector3().fromBufferAttribute(n, i) });
  }
  return out;
}

export function createCarpet(renderer, envMap, { cave, wood }) {
  const group = new THREE.Group(), R = mulberry(404), up = new THREE.Vector3(0, 1, 0);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), c = new THREE.Color();
  const build = (geo, maps, items, transl, rough = 1) => {
    const mat = patchMaterial(
      new THREE.MeshPhysicalMaterial({ ...pbrMaps(maps), envMap, envMapIntensity: 1.9, side: THREE.DoubleSide, vertexColors: true, roughness: rough, specularIntensity: 0.22 }),
      { vertex: CLUMP_VERTEX, translucency: transl }
    );
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      q.setFromUnitVectors(up, it.n);
      q.multiply(q2.setFromAxisAngle(up, R() * 6.283));
      M.compose(it.v, q, new THREE.Vector3(it.s, it.s * it.h, it.s));
      mesh.setMatrixAt(i, M);
      mesh.setColorAt(i, c.setRGB(...it.c));
    });
    mesh.customDepthMaterial = depthMaterialFor(mat, CLUMP_VERTEX);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.layers.set(1); // Not drawn in the floor reflection, where it would be too blurred to see
    group.add(mesh);
  };

  // ---- Carpet plants ----
  const step = 0.043 / Math.sqrt(QUALITY.plants), tufts = [];
  for (let z = -0.4; z < TANK.d / 2 - 0.05; z += step)
    for (let x = -TANK.w / 2 + 0.05; x < TANK.w / 2 - 0.05; x += step) {
      const px = x + (R() - 0.5) * step * 1.3, pz = z + (R() - 0.5) * step * 1.3, k = carpetMask(px, pz);
      if (k < 0.12 + R() * 0.5) continue;
      const hump = 0.5 + 0.5 * noise3(px * 3.1, 5.5, pz * 3.1), t = 0.78 + R() * 0.42, y = noise3(px * 1.6, 1.2, pz * 1.6);
      tufts.push({ v: new THREE.Vector3(px, soilHeight(px, pz) - 0.004, pz), n: up, s: (0.75 + 0.5 * k) * (0.85 + R() * 0.35), h: 0.75 + 0.75 * hump * k, c: [t * (1.02 + 0.28 * y), t, t * (0.9 - 0.2 * y)] });
    }
  build(carpetTuft(R, 5), leafMaps(renderer, '.150,.225,.052', '.062,.115,.026', 0.6), tufts, new THREE.Color(0.5, 0.6, 0.24));

  // ---- Moss ----
  const moss = [];
  const tint = () => { const t = 0.75 + R() * 0.5; return [t * (0.85 + R() * 0.3), t, t * 0.85]; };
  for (const o of pickOn(cave, R, Math.round(95 * QUALITY.plants), 0.5, 0.1, (v) => v.y > 1.0 && v.y < 3.1))
    moss.push({ v: o.v.addScaledVector(o.n, -0.012), n: o.n.lerp(up, 0.45).normalize(), s: 0.07 + R() * 0.11, h: 0.7 + R() * 0.3, c: tint() });
  for (const o of pickOn(wood, R, 15, 0.45, 0.11, (v) => v.y > 1.12))
    moss.push({ v: o.v.addScaledVector(o.n, -0.012), n: o.n.lerp(up, 0.5).normalize(), s: 0.065 + R() * 0.07, h: 0.8 + R() * 0.35, c: tint() });
  for (const [x, z, s] of [[-2.95, 1.05, 0.13], [-2.72, 1.2, 0.1], [-1.55, 1.2, 0.09], [1.0, 0.75, 0.15], [1.2, 0.86, 0.11], [0.84, 0.92, 0.09], [2.35, 0.95, 0.12], [3.25, 0.72, 0.15], [3.05, 0.9, 0.1], [2.05, 0.05, 0.13], [-3.55, 1.5, 0.12]])
    moss.push({ v: new THREE.Vector3(x, soilHeight(x, z) + s * 0.12, z), n: up, s, h: 0.95 + R() * 0.25, c: tint() });
  build(mossTuft(R, Math.round(230 * Math.max(0.6, QUALITY.plants))), leafMaps(renderer, '.085,.135,.030', '.040,.075,.016', 0), moss, new THREE.Color(0.4, 0.5, 0.18));
  return group;
}
