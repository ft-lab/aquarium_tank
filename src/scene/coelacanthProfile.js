import * as THREE from 'three';
import { FISH_LENGTH as L } from '../config.js';

// Side profile of Latimeria chalumnae. [x, back, belly, half width] as fractions of total length, with x=0 at the snout
const P = [
  [0.0, -0.0065, -0.0165, 0.0045],
  [0.004, 0.0125, -0.0245, 0.0205],
  [0.014, 0.0285, -0.034, 0.0325],
  [0.035, 0.0475, -0.0455, 0.0445],
  [0.065, 0.0685, -0.0575, 0.055],
  [0.1, 0.0865, -0.068, 0.0632],
  [0.14, 0.1005, -0.0775, 0.0702],
  [0.19, 0.1145, -0.0925, 0.077],
  [0.25, 0.1265, -0.1125, 0.08],
  [0.32, 0.1385, -0.1245, 0.08],
  [0.4, 0.1435, -0.1315, 0.077],
  [0.48, 0.1405, -0.13, 0.0705],
  [0.56, 0.13, -0.119, 0.061],
  [0.64, 0.1155, -0.105, 0.05],
  [0.71, 0.1025, -0.094, 0.0395],
  [0.78, 0.0875, -0.082, 0.0285],
  [0.84, 0.068, -0.0655, 0.0195],
  [0.89, 0.0465, -0.0455, 0.0125],
  [0.94, 0.0235, -0.0235, 0.0065],
  [1.0, 0.004, -0.004, 0.0015],
];

// Monotone cubic interpolation (PCHIP), which keeps the outline free of ripples.
function pchip(xs, ys) {
  const n = xs.length;
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  return (x) => {
    x = Math.min(Math.max(x, xs[0]), xs[n - 1]);
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return ys[i] * (2 * t3 - 3 * t2 + 1) + h * m[i] * (t3 - 2 * t2 + t) + ys[i + 1] * (-2 * t3 + 3 * t2) + h * m[i + 1] * (t3 - t2);
  };
}
const xs = P.map((p) => p[0]);
export const topAt = pchip(xs, P.map((p) => p[1]));
export const botAt = pchip(xs, P.map((p) => p[2]));
export const halfWidthAt = pchip(xs, P.map((p) => p[3]));

export const SCALE_ROWS = 64; // Scale rows around the body (fine enough to give a lateral line count of about 76-82)

const N = 1024;
const table = new Float32Array(N * 4); // u -> x, top, bot, hw
const table2 = new Float32Array(N * 4); // u -> circumference (m), lengthwise scale coordinate, arc length (m)

(function build() {
  // Make u proportional to the arc length of the outline, so the UVs do not collapse at the snout
  const M = 8000;
  const arc = new Float32Array(M + 1);
  const r = (x) => (topAt(x) - botAt(x)) * 0.25 + halfWidthAt(x) * 0.5;
  for (let i = 1; i <= M; i++) {
    const dx = 1 / M;
    arc[i] = arc[i - 1] + Math.hypot(dx, r(i / M) - r((i - 1) / M));
  }
  const total = arc[M];
  let j = 0, S = 0, prevArc = 0;
  for (let i = 0; i < N; i++) {
    const a = (i / (N - 1)) * total;
    while (j < M - 1 && arc[j + 1] < a) j++;
    const x = (j + (a - arc[j]) / Math.max(arc[j + 1] - arc[j], 1e-9)) / M;
    const t = topAt(x), b = botAt(x), w = halfWidthAt(x), h = (t - b) / 2;
    const circ = Math.PI * (3 * (h + w) - Math.sqrt((3 * h + w) * (h + 3 * w))) * L;
    S += ((a - prevArc) * L) / Math.max((circ / SCALE_ROWS) * 1.0, 0.004);
    prevArc = a;
    table.set([x, t, b, w], i * 4);
    table2.set([circ, S, a * L, total * L], i * 4);
  }
})();

export function sampleProfile(u) {
  const f = Math.min(Math.max(u, 0), 1) * (N - 1), i = Math.min(Math.floor(f), N - 2), t = f - i;
  const g = (k) => table[i * 4 + k] * (1 - t) + table[(i + 1) * 4 + k] * t;
  return { x: g(0), top: g(1), bot: g(2), hw: g(3) };
}

export function profileTexture() {
  const data = new Float32Array(N * 8);
  data.set(table, 0);
  data.set(table2, N * 4);
  const t = new THREE.DataTexture(data, N, 2, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// Head landmarks taken from the photo (as fractions of total length)
export const EYE = { x: 0.087, y: 0.0165, r: 0.0168 };
export const operculumX = (y) => 0.268 - 5.2 * (y + 0.018) * (y + 0.018); // Rear edge of the gill cover
export const cheekX = (y) => 0.169 - 6.8 * (y + 0.018) * (y + 0.018); // Deep groove between the cheek and the gill cover
