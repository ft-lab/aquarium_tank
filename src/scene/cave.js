import * as THREE from 'three';
import { noise3 } from './terrain.js';
import { SwimPath } from './swimPath.js';

/**
 * A rock cave where the coelacanth can hide.
 * Carves the swimming lane out of a distance field of boulders and turns it into a single mesh with surface nets.
 */
// [center, radii]
const BLOBS = [
  [[-1.3, 1.3, -1.95], [1.65, 1.4, 0.42]], // Back wall
  [[-1.0, 2.42, -1.05], [1.35, 0.33, 1.0]], // Overhanging roof
  [[-2.15, 2.3, -1.35], [0.75, 0.55, 0.7]],
  [[-0.4, 2.5, -1.4], [0.75, 0.42, 0.6]],
  [[-1.6, 2.8, -1.6], [0.6, 0.34, 0.45]],
  [[-1.98, 1.5, -0.1], [0.3, 0.85, 0.32]], // Left support (stands inside the swimming loop)
  [[-2.15, 0.95, 0.02], [0.55, 0.42, 0.42]],
  [[0.0, 1.55, -0.42], [0.3, 0.95, 0.36]], // Right support
  [[0.18, 0.98, -0.15], [0.5, 0.45, 0.42]],
  [[-0.55, 0.9, 0.0], [0.34, 0.2, 0.24]], // Fallen rocks in front
  [[-1.45, 0.88, 0.12], [0.36, 0.2, 0.26]],
];
export const TUNNEL = { y: 1.62, z: -1.0, ry: 0.63, rz: 0.6 };
const FOOT = { x0: -3.1, x1: 0.55, z0: -2.35, z1: 0.2 };
export const inCave = (x, z, m = 0) => x > FOOT.x0 - m && x < FOOT.x1 + m && z > FOOT.z0 - m && z < FOOT.z1 + m;

const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

function solid(x, y, z) {
  let d = 9;
  for (const [c, r] of BLOBS) {
    const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
    const k0 = Math.hypot(px, py, pz), k1 = Math.hypot(px / r[0], py / r[1], pz / r[2]);
    d = smin(d, k0 < 1e-4 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1, 0.2);
  }
  return d;
}
// Space the fish passes through: a straight hollow plus a tube along the actual path, wide enough for the body and fins in the turns
const LANE = new SwimPath().pts.filter((p, i) => i % 5 === 0 && p.x < 1.3 && p.z < 0.7);
function tunnel(x, y, z) {
  let m = Math.hypot((y - TUNNEL.y) / TUNNEL.ry, (z - TUNNEL.z) / TUNNEL.rz);
  for (const p of LANE) {
    const dx = (x - p.x) / 0.5, dy = (y - p.y) / 0.56, dz = (z - p.z) / 0.5, d = dx * dx + dy * dy + dz * dz;
    if (d < m * m) m = Math.sqrt(d);
  }
  return (m - 1) * 0.55;
}

/** Smooth distance used by the small fish to avoid the rock (negative = inside the rock) */
export function caveDistance(x, y, z) {
  if (!inCave(x, z, 0.5)) return 1;
  return Math.max(solid(x, y, z), -tunnel(x, y, z));
}

// Distance from the cell border (F2 - F1). It drops to 0 at the border, which produces crisp cracks
const fr = (v) => v - Math.floor(v);
function crack(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let a = 9, b = 9;
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j, cz = iz + k, h = Math.sin(cx * 127.1 + cy * 311.7 + cz * 74.7) * 43758.5453;
    const dx = cx + 0.1 + 0.8 * fr(h) - x, dy = cy + 0.1 + 0.8 * fr(h * 1.37) - y, dz = cz + 0.1 + 0.8 * fr(h * 1.91) - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return Math.sqrt(b) - Math.sqrt(a);
}

function field(x, y, z) {
  let d = solid(x, y, z);
  if (d > 0.45) return d;
  if (d < -0.4) return Math.max(d, -tunnel(x, y, z));
  // Looks like a pile of broken boulders: the valleys of a 3D Voronoi pattern become the gaps between rocks
  const wx = x + 0.16 * noise3(x * 1.7, y * 1.7, z * 1.7), wy = y + 0.16 * noise3(x * 1.7 + 9, y * 1.7, z * 1.7), wz = z + 0.1 * noise3(x * 1.7, y * 1.7 + 9, z * 1.7);
  let n = 0.14 * noise3(x * 1.15 + 3, y * 1.15, z * 1.15);
  if (d < 0.4) n += 0.34 * Math.min(crack(wx * 1.75, wy * 2.3, wz * 1.75), 0.5) - 0.07 + 0.13 * Math.min(crack(wx * 4.3 + 7, wy * 5.4, wz * 4.3), 0.42) - 0.03;
  n += 0.03 * (0.5 - Math.abs(noise3(x * 5.6 + 5, y * 4.4, z * 5.6)) * 2) + 0.018 * noise3(x * 11, y * 11, z * 11);
  d -= n;
  const t = -tunnel(x, y, z) - 0.05 * noise3(x * 2 + 1, y * 2, z * 2) - 0.022 * noise3(x * 6, y * 6 + 4, z * 6);
  return -smin(-d, -t, 0.1); // Smooth subtraction
}

export function caveGeometry(h = 0.036) {
  const o = [-3.45, 0.62, -2.18], n = [Math.ceil(4.35 / h), Math.ceil(2.62 / h), Math.ceil(2.72 / h)];
  const [nx, ny, nz] = n, sx = nx + 1, sy = ny + 1, sz = nz + 1;
  const F = new Float32Array(sx * sy * sz);
  for (let k = 0, i = 0; k < sz; k++) for (let j = 0; j < sy; j++) for (let l = 0; l < sx; l++, i++) {
    const edge = l === 0 || k === 0 || l === nx || k === nz || j === ny;
    F[i] = edge ? 0.05 : field(o[0] + l * h, o[1] + j * h, o[2] + k * h);
  }
  const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const at = (l, j, k) => F[l + sx * (j + sy * k)];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let l = 0; l < nx; l++) {
    let m = 0;
    for (let c = 0; c < 8; c++) { v[c] = at(l + C[c][0], j + C[c][1], k + C[c][2]); if (v[c] < 0) m |= 1 << c; }
    if (m === 0 || m === 255) continue;
    let x = 0, y = 0, z = 0, w = 0;
    for (const [a, b] of E) {
      if (v[a] < 0 === v[b] < 0) continue;
      const t = v[a] / (v[a] - v[b]);
      x += C[a][0] + (C[b][0] - C[a][0]) * t; y += C[a][1] + (C[b][1] - C[a][1]) * t; z += C[a][2] + (C[b][2] - C[a][2]) * t; w++;
    }
    id[l + nx * (j + ny * k)] = pos.length / 3;
    pos.push(o[0] + (l + x / w) * h, o[1] + (j + y / w) * h, o[2] + (k + z / w) * h);
  }
  const V = (l, j, k) => id[l + nx * (j + ny * k)];
  const quad = (a, b, c, d, flip) => { if (Math.min(a, b, c, d) < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz; k++) for (let j = 1; j < ny; j++) for (let l = 1; l < nx; l++) {
    const s = at(l, j, k) < 0;
    if (s !== at(l + 1, j, k) < 0) quad(V(l, j - 1, k - 1), V(l, j, k - 1), V(l, j, k), V(l, j - 1, k), !s);
    if (s !== at(l, j + 1, k) < 0) quad(V(l - 1, j, k - 1), V(l - 1, j, k), V(l, j, k), V(l, j, k - 1), !s);
    if (s !== at(l, j, k + 1) < 0) quad(V(l - 1, j - 1, k), V(l, j - 1, k), V(l, j, k), V(l - 1, j, k), !s);
  }
  // Discard small pieces that float free of the main body
  const par = Int32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const root = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (let i = 0; i < idx.length; i += 3) { par[root(idx[i])] = root(idx[i + 1]); par[root(idx[i + 1])] = root(idx[i + 2]); }
  const size = new Map(), low = new Map();
  for (let i = 0; i < par.length; i++) { const r = root(i); size.set(r, (size.get(r) ?? 0) + 1); low.set(r, Math.min(low.get(r) ?? 9, pos[i * 3 + 1])); }
  const kept = idx.filter((_, i) => { const r = root(idx[i - (i % 3)]); return size.get(r) > par.length * 0.08 || low.get(r) < 0.8; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(kept);
  g.computeVertexNormals();
  return g;
}
