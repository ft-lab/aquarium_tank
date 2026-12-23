import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TANK, QUALITY } from '../config.js';
import { pbrMaps } from '../textures/bake.js';
import { patchMaterial } from '../render/materials.js';
import { soilHeight, noise3, mulberry } from './terrain.js';
import { carpetMask } from './carpet.js';

/**
 * Shape of a single stone. Cuts a sphere with a number of planes (facets), then rounds it slightly while keeping its corners.
 * round: 0 = freshly broken and angular, 1 = smooth like river gravel
 */
function stone(R, detail, facets, round, flat) {
  const g0 = new THREE.IcosahedronGeometry(1, detail);
  g0.deleteAttribute('normal');
  g0.deleteAttribute('uv');
  const g = mergeVertices(g0, 1e-3), p = g.attributes.position, v = new THREE.Vector3(), seed = R() * 50;
  const planes = Array.from({ length: facets }, () => [new THREE.Vector3(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1).normalize(), 0.55 + R() * 0.32]);
  const uv = new Float32Array(p.count * 2), u0 = R(), v0 = R();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (const [n, d] of planes) { const c = v.dot(n); if (c > 0.05) r = Math.min(r, d / c); }
    r = THREE.MathUtils.lerp(r, 0.86, round) * (1 + 0.16 * noise3(v.x * 1.5 + seed, v.y * 1.5, v.z * 1.5) + 0.07 * noise3(v.x * 4 + seed, v.y * 4, v.z * 4));
    uv.set([u0 + (v.x + v.y * 0.6) * 0.045, v0 + (v.z - v.y * 0.6) * 0.045], i * 2);
    p.setXYZ(i, v.x * r, v.y * r * flat, v.z * r * 0.86);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// Gravel colors (multiplied with the texture): gray, brown, ochre, reddish brown, white quartz, black slate
const TONES = [[2.3, 2.2, 2.05], [2.0, 1.55, 1.1], [2.9, 2.15, 1.25], [2.0, 1.15, 0.8], [5.2, 4.9, 4.3], [0.8, 0.82, 0.9], [1.6, 1.4, 1.2]];
const WEIGHT = [0.24, 0.24, 0.13, 0.1, 0.06, 0.12, 0.11];

export function createGravel(envMap, rockTex, rocks, surfaces) {
  const group = new THREE.Group(), R = mulberry(909);
  const mat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(rockTex), envMap, normalScale: new THREE.Vector2(0.8, 0.8) }));
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  const tone = () => { let r = R(), i = 0; while (i < WEIGHT.length - 1 && (r -= WEIGHT[i]) > 0) i++; const k = 0.7 + R() * 0.65; return TONES[i].map((t) => t * k); };
  const build = (geo, list, far = true) => {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { M.compose(it.p, it.q, it.s); m.setMatrixAt(i, M); m.setColorAt(i, c.setRGB(...it.c)); });
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    if (!far) m.layers.set(1); // Small grains are not drawn in the floor reflection
    group.add(m);
  };

  // Where stones gather: around the foot of the rocks and in a few drifts
  const heaps = rocks.map(([x, z, r]) => [x, z, r * 1.25]);
  for (const h of [[-2.5, 0.35, 0.5], [0.45, 0.3, 0.45], [-0.95, 0.25, 0.4], [-0.2, 0.9, 0.35], [2.0, 0.2, 0.55], [1.5, -0.9, 0.5], [-0.3, 1.7, 0.4], [-1.2, -0.9, 0.7], [3.1, -0.5, 0.5]]) heaps.push(h);
  const place = () => {
    for (;;) {
      let x, z;
      if (R() < 0.62) { const h = heaps[Math.floor(R() * heaps.length)], a = R() * 6.283, d = h[2] * Math.pow(R(), 0.65) * 1.15; x = h[0] + Math.cos(a) * d; z = h[1] + Math.sin(a) * d * 0.8; }
      else { x = (R() - 0.5) * TANK.w; z = (R() - 0.5) * TANK.d; }
      if (Math.abs(x) > TANK.w / 2 - 0.06 || Math.abs(z) > TANK.d / 2 - 0.06) continue;
      if (carpetMask(x, z) > 0.35 && R() > 0.04) continue;
      return [x, z];
    }
  };
  const make = (n, min, max, pow, sink) => Array.from({ length: Math.round(n * QUALITY.plants) }, () => {
    const [x, z] = place(), s = min + (max - min) * Math.pow(R(), pow), k = sink[0] + R() * (sink[1] - sink[0]);
    q.setFromEuler(e.set((R() - 0.5) * 0.9, R() * 6.283, (R() - 0.5) * 0.9));
    return { p: new THREE.Vector3(x, soilHeight(x, z) + s * k, z), q: q.clone(), s: new THREE.Vector3(s * (0.85 + R() * 0.4), s * (0.8 + R() * 0.35), s * (0.85 + R() * 0.3)), c: tone() };
  });
  // sink: height of the center relative to the stone's radius. Lower values bury the stone deeper
  build(stone(R, 7, 9, 0.12, 0.72), make(150, 0.022, 0.066, 2.0, [0.05, 0.4])); // Larger angular stones
  build(stone(R, 7, 5, 0.62, 0.62), make(150, 0.02, 0.054, 1.9, [0.05, 0.45])); // Larger rounded stones
  build(stone(R, 3, 8, 0.15, 0.74), make(1150, 0.008, 0.025, 1.5, [0.0, 0.5]), false);
  build(stone(R, 3, 5, 0.6, 0.62), make(1150, 0.007, 0.023, 1.5, [0.0, 0.5]), false);
  build(stone(R, 1, 7, 0.2, 0.75), make(3400, 0.0032, 0.0095, 1.3, [0.05, 0.6]), false);
  build(stone(R, 1, 4, 0.55, 0.66), make(3400, 0.003, 0.009, 1.3, [0.05, 0.6]), false);
  // Clods: scatter soil-colored lumps so the ground itself has relief and casts shadows
  const clods = make(2600, 0.007, 0.03, 1.9, [-0.35, 0.25]);
  for (const it of clods) { const k = 0.55 + R() * 0.75; it.c = [k * 1.0, k * 0.58, k * 0.33]; }
  build(stone(R, 3, 3, 0.45, 0.62), clods, false);

  // Small knobs and chips attached to the rocks, which add fine relief to outlines and shadows
  for (const [detail, n, min, max] of [[3, 560, 0.018, 0.05], [1, 1900, 0.006, 0.018]]) {
    const list = [], up = new THREE.Vector3(0, 1, 0), t = new THREE.Vector3(), area = surfaces.reduce((a, s) => a + s.count, 0);
    for (let i = 0; i < n * QUALITY.plants; i++) {
      let k = Math.floor(R() * area), s = 0;
      while (k >= surfaces[s].count) k -= surfaces[s++].count;
      const { geo, matrix } = surfaces[s], j = Math.floor(R() * geo.attributes.position.count);
      const p = new THREE.Vector3().fromBufferAttribute(geo.attributes.position, j).applyMatrix4(matrix);
      t.fromBufferAttribute(geo.attributes.normal, j).transformDirection(matrix);
      if (noise3(p.x * 2.1 + 5, p.y * 2.1, p.z * 2.1) < -0.12 || p.y < soilHeight(p.x, p.z)) continue; // Grow in patches
      const r = min + (max - min) * R() ** 2, g = 0.8 + R() * 0.9;
      q.setFromUnitVectors(up, t).multiply(new THREE.Quaternion().setFromAxisAngle(up, R() * 6.283));
      list.push({ p: p.addScaledVector(t, r * 0.05), q: q.clone(), s: new THREE.Vector3(r * (0.9 + R() * 0.6), r * (0.6 + R() * 0.5), r * (0.9 + R() * 0.6)), c: R() < 0.1 ? [g * 2.6, g * 1.9, g * 0.8] : R() < 0.1 ? [g * 2, g * 1.4, g * 1.9] : [g * 1.1, g * 1.05, g] });
    }
    build(stone(R, detail, 6, 0.35, 0.8), list, false);
  }
  return group;
}
