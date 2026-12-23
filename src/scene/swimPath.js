import * as THREE from 'three';

// Closed curve that circles the tank. The rear section passes through the rock cave (cave.js).
const PTS = [
  [-2.0, 1.98, 0.98], [-0.7, 2.02, 1.12], [0.7, 2.08, 1.08], [2.0, 2.2, 0.92], [2.95, 2.24, 0.0], [2.1, 2.1, -0.92],
  [0.95, 1.8, -1.02], [-0.3, 1.63, -1.0], [-1.3, 1.6, -1.0], [-2.25, 1.62, -0.98], [-3.05, 1.8, 0.02],
].map((p) => new THREE.Vector3(...p));

export class SwimPath {
  constructor(n = 720) {
    const c = new THREE.CatmullRomCurve3(PTS, true, 'centripetal');
    c.arcLengthDivisions = 2000;
    let pts = c.getSpacedPoints(n).slice(0, n);
    // Smooth the curvature with a moving average
    for (let k = 0; k < 60; k++) {
      pts = pts.map((p, i) => p.clone().multiplyScalar(0.5).addScaledVector(pts[(i + n - 1) % n], 0.25).addScaledVector(pts[(i + 1) % n], 0.25));
    }
    this.pts = pts;
    this.n = n;
    this.length = c.getLength();
    // Arc length of the snout at which the middle of the body is centered in the cave
    let best = 9;
    pts.forEach((p, i) => {
      const d = Math.abs(p.x + 1.62) + (p.z < -0.6 ? 0 : 9);
      if (d < best) { best = d; this.restAt = (i / n) * this.length; }
    });
  }
  /** Closeness to the resting place, 0 to 1 */
  shelter(s) {
    let d = (((s - this.restAt) % this.length) + this.length) % this.length;
    if (d > this.length / 2) d -= this.length;
    return Math.exp(-((d / 0.42) ** 2));
  }
  at(s, out) {
    const f = (((s / this.length) % 1) + 1) % 1 * this.n;
    const i = Math.floor(f) % this.n;
    return out.lerpVectors(this.pts[i], this.pts[(i + 1) % this.n], f - Math.floor(f));
  }
}
