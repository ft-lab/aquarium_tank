import * as THREE from 'three';
import { QUALITY, HALL } from '../config.js';

// Spotlights above the tank: [position], [target], cone angle, intensity (cd), color
const TANK_SPOTS = [
  [[-2.9, 6.1, 0.95], [-2.0, 0.8, 0.1], 0.43, 260, 0xdcefff],
  [[0.7, 6.1, -0.5], [0.45, 0.8, 0.1], 0.4, 270, 0xeaf5ff],
  [[3.1, 6.1, 0.6], [2.25, 0.8, -0.35], 0.43, 260, 0xd4ecff],
  [[-0.2, 6.1, 3.1], [-0.3, 1.2, 0.35], 0.62, 285, 0xfff1df],
];

export class Lights {
  constructor() {
    this.group = new THREE.Group();
    this.tank = TANK_SPOTS.map(([p, t, a, i, c]) => {
      const l = new THREE.SpotLight(c, i, 12, a, 1, 2);
      l.position.set(...p);
      l.target.position.set(...t);
      l.castShadow = true;
      l.shadow.mapSize.setScalar(QUALITY.shadow);
      l.shadow.camera.near = 1.0;
      l.shadow.camera.far = 10;
      l.shadow.bias = -0.0004;
      l.shadow.normalBias = 0.012;
      l.shadow.radius = 2.4;
      this.group.add(l, l.target);
      return l;
    });

    const { w, d, z } = HALL, zb = z - d / 2;
    // Warm spotlights on the exhibits (no shadows)
    for (const [p, t, i, a] of [
      [[-6.6, 6.4, -5.6], [-7.9, 2.0, zb], 210, 0.46],
      [[6.6, 6.4, -5.6], [7.9, 2.0, zb], 210, 0.46],
      [[-7.6, 6.5, 2.2], [-w / 2 + 1.6, 1.4, -0.6], 190, 0.66],
      [[7.6, 6.5, 2.2], [w / 2 - 1.6, 1.4, -0.6], 190, 0.66],
    ]) {
      const l = new THREE.SpotLight(0xffc489, i, 14, a, 0.9, 2);
      l.position.set(...p);
      l.target.position.set(...t);
      this.group.add(l, l.target);
    }
    // Blue light spilling out of the tank
    for (const s of [1, -1]) {
      const l = new THREE.PointLight(0x86c8dc, 6.5, 14, 2);
      l.position.set(0, 2.2, s * 4.0);
      this.group.add(l);
    }
    this.group.add(new THREE.HemisphereLight(0x74829a, 0x3a322b, 1.7));

    // ---- Light fixtures ----
    const metal = new THREE.MeshStandardMaterial({ color: 0x0e0f11, metalness: 0.7, roughness: 0.45 });
    const lens = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xe8f6ff, emissiveIntensity: 9 });
    const bar = (L, x, y, zz, alongZ) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, L, 16), metal);
      m.position.set(x, y, zz);
      alongZ ? (m.rotation.x = Math.PI / 2) : (m.rotation.z = Math.PI / 2);
      this.group.add(m);
    };
    for (const zz of [-0.5, 0.8, 3.1]) bar(7.6, 0, 6.5, zz, false);
    for (const x of [-3.6, 3.6]) {
      bar(4.0, x, 6.5, 1.3, true);
      for (const zz of [-0.5, 3.1]) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.7, 8), metal);
        m.position.set(x, 6.85, zz);
        this.group.add(m);
      }
    }
    const up = new THREE.Vector3(0, -1, 0), dir = new THREE.Vector3();
    for (const l of this.tank) {
      const o = new THREE.Group();
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 0.3, 32, 1, true), metal);
      can.material = metal.clone();
      can.material.side = THREE.DoubleSide;
      can.position.y = 0.17;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.085, 0.1, 32), metal);
      cap.position.y = 0.36;
      const glass = new THREE.Mesh(new THREE.CircleGeometry(0.088, 32).rotateX(Math.PI / 2), lens);
      glass.position.y = 0.075;
      const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, 0.03), metal);
      yoke.position.set(0, 0.36, 0);
      o.add(can, cap, glass, yoke);
      o.position.copy(l.position);
      dir.subVectors(l.target.position, l.position).normalize();
      o.quaternion.setFromUnitVectors(up, dir);
      this.group.add(o);
    }
  }
}

// Bake environment maps from the light sources and gradients for the ceiling and walls
export function makeEnvironments(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const make = (sky, panels) => {
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 v; void main(){ v = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 v; void main(){ float y = normalize(v).y; vec3 c; ${sky} gl_FragColor = vec4(c,1.); }`,
    })));
    for (const [x, y, z, r, c, i] of panels) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) }));
      m.position.set(x, y, z);
      s.add(m);
    }
    const t = pm.fromScene(s, 0.02, 0.1, 50).texture;
    return t;
  };
  const water = make(
    `c = mix(vec3(.020,.045,.055), vec3(.030,.095,.125), smoothstep(-.4,.35,y)); c = mix(c, vec3(.22,.50,.60), smoothstep(.45,1.,y)); c = mix(vec3(.030,.030,.022), c, smoothstep(-1.,-.25,y));`,
    [[-3, 8, 1, 0.9, 0xd9f0ff, 9], [0.5, 8.4, -1, 0.9, 0xe9f5ff, 11], [3, 8, 1, 0.9, 0xcfeaff, 9], [0, 6.5, 5, 0.8, 0xfff0dc, 7]]
  );
  const hall = make(
    `c = mix(vec3(.006,.006,.007), vec3(.012,.014,.018), y*.5+.5);`,
    [[-7, 4, -5, 0.7, 0xffc489, 1.3], [7, 4, -5, 0.7, 0xffc489, 1.3], [0, 0.5, 0, 0.01, 0x000000, 0], [-7, 5, 4, 0.5, 0xffc489, 1.0], [7, 5, 4, 0.5, 0xffc489, 1.0]]
  );
  pm.dispose();
  return { water, hall };
}
