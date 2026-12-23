import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { TANK } from '../config.js';

const N = new ImprovedNoise();
export const noise3 = (x, y, z) => N.noise(x, y, z);

export function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ss = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Height of the soil surface (world y). It rises toward the back and both sides. */
export function soilHeight(x, z) {
  let h = 0.15;
  h += 0.24 * ss(1.4, -2.2, z);
  h += 0.14 * ss(2.1, 4.0, Math.abs(x + 0.2));
  h += 0.055 * N.noise(x * 0.9, 3.1, z * 0.9) + 0.03 * N.noise(x * 2.3, 8.2, z * 2.3) + 0.02 * N.noise(x * 5, 1.7, z * 5) + 0.009 * N.noise(x * 13, 4.1, z * 13);
  return TANK.baseY + Math.max(h, 0.06);
}
