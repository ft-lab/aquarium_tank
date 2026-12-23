import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FISH_LENGTH as L } from '../config.js';
import { sampleProfile, topAt, botAt, halfWidthAt, EYE, operculumX, cheekX } from './coelacanthProfile.js';
import { mouthRelief, jawWeight, splitY, MOUTH_CORNER, JAW_HINGE } from './coelacanthHead.js';
import { bakeBody, bakeFins, bakeEye } from '../textures/coelacanthTex.js';
import { pbrMaps } from '../textures/bake.js';
import { patchMaterial, depthMaterialFor } from '../render/materials.js';
import { SwimPath } from './swimPath.js';
import { buildFin as finGeometry, FIN_VERTEX } from './fins.js';

// Rest pose: forward +X, up +Y, right +Z. The snout is at the origin and the body extends toward -X.
const SPINE = 40; // Number of spine bones
const FIN_BONES = 6;
const HEAD_RIGID = 0.2; // Up to this point the skull stays rigid

const gauss = (x, w) => Math.exp(-(x * x) / (w * w));
const smooth = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

// Large features of the head (eye sockets, gill cover). Returned as a fraction of total length.
function relief(x, y) {
  let d = mouthRelief(x, y);
  const er = Math.hypot(x - EYE.x, y - EYE.y);
  if (er < 0.06) {
    d += 0.0017 * gauss(er - 0.0215, 0.006);
    d -= 0.0078 * (1 - smooth(0.0125, 0.0185, er));
  }
  if (x > 0.1 && x < 0.3 && y < 0.1) {
    const ox = operculumX(y), xg = cheekX(y);
    const fade = 1 - smooth(0.055, 0.092, y);
    d += 0.0062 * fade * smooth(ox - 0.08, ox - 0.008, x) * (1 - smooth(ox - 0.0026, ox + 0.0026, x));
    const span = smooth(-0.072, -0.05, y) * smooth(0.064, 0.046, y);
    d -= 0.0026 * span * gauss(x - xg, 0.0026); // Deep cheek groove
    d += 0.0026 * span * gauss(x - xg + 0.011, 0.009);
  }
  d += 0.0018 * gauss(y - (0.05 + (x - 0.1) * 0.4), 0.007) * smooth(0.05, 0.09, x) * smooth(0.2, 0.15, x);
  return d;
}

const spineIndex = (x) => Math.min(Math.max(x, 0), 1.04) / 1.04 * (SPINE - 1);

function spineWeights(x) {
  if (x < HEAD_RIGID) x = HEAD_RIGID * 0.5 + (x - HEAD_RIGID * 0.5); // The spine keeps this section rigid
  const f = spineIndex(x), i = Math.min(Math.floor(f), SPINE - 2), t = f - i;
  return [i, i + 1, 1 - t, t];
}

// Concentrate the lengthwise divisions in the head (u < HU) so the folds of the mouth exist as geometry
const NU = 640, NV = 320, HI = 360, HU = 0.225;
const uAt = (i) => (i < HI ? (i / HI) * HU : HU + ((i - HI) / (NU - HI)) * (1 - HU));
// Grid columns that lie exactly on the mouth line (right and left). The surface is cut here so the lips move separately
const JR = Math.round(NV * 0.235), JL = NV - JR;
const CUT = (() => { let i = 0; while (sampleProfile(uAt(i)).x < MOUTH_CORNER) i++; return i; })();

function bodyPoint(u, v) {
  const p = sampleProfile(u);
  const th = v * Math.PI * 2 - Math.PI / 2;
  const yc = (p.top + p.bot) / 2, ry = (p.top - p.bot) / 2;
  return [p.x, yc + ry * Math.sin(th), p.hw * Math.sign(Math.cos(th)) * Math.pow(Math.abs(Math.cos(th)), 0.94)];
}
// Maps column j to the position v around the body. On the head, columns JR and JL are shifted to the height of the mouth line
function columnV(i, j) {
  const p = sampleProfile(uAt(i)), yc = (p.top + p.bot) / 2, ry = (p.top - p.bot) / 2;
  const k = 1 - smooth(MOUTH_CORNER + 0.012, 0.19, p.x);
  if (k <= 0) return j / NV;
  const m = Math.asin(Math.min(Math.max((splitY(p.x) - yc) / ry, -0.97), 0.97)) / (Math.PI * 2) + 0.25; // v of the mouth line on the right side
  const vr = JR / NV + (m - JR / NV) * k, h = j <= NV / 2 ? j : NV - j;
  const v = h <= JR ? (h / JR) * vr : vr + ((h - JR) / (NV / 2 - JR)) * (0.5 - vr);
  return j <= NV / 2 ? v : 1 - v;
}
function bodyVertex(i, j) {
  const u = uAt(i), v = columnV(i, j);
  const [x, y, z] = i === 0 ? [0, splitY(0), 0] : bodyPoint(u, v);
  // Find the normal by numerical differentiation and displace along it
  const e = 1e-3;
  const a = bodyPoint(Math.min(u + e, 1), v), b = bodyPoint(Math.max(u - e, 0), v), c = bodyPoint(u, v + e), d = bodyPoint(u, v - e);
  const tu = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], tv = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
  let n = [tu[1] * tv[2] - tu[2] * tv[1], tu[2] * tv[0] - tu[0] * tv[2], tu[0] * tv[1] - tu[1] * tv[0]];
  const l = Math.hypot(...n) || 1, s = (n[1] * y + n[2] * z < 0 ? -1 : 1) / l;
  n = i < 3 ? [-1, 0, 0] : n.map((k) => k * s);
  const r = relief(x, y);
  return { p: [x + n[0] * r, y + n[1] * r, z + n[2] * r], x, y, v };
}

function buildBody(jawBone) {
  const pos = [], uv = [], si = [], sw = [], idx = [];
  const push = (q, u, v, side) => {
    pos.push(-q.p[0] * L, q.p[1] * L, q.p[2] * L);
    uv.push(u, v);
    const w = spineWeights(q.x), k = jawWeight(q.x, q.y, side);
    si.push(w[0], w[1], jawBone, 0);
    sw.push(w[2] * (1 - k), w[3] * (1 - k), k, 0);
  };
  for (let i = 0; i <= NU; i++)
    for (let j = 0; j <= NV; j++) {
      const q = bodyVertex(i, j % NV), upper = j >= JR && j <= JL; // Columns on the cut belong to the upper lip
      push(q, uAt(i), j === NV ? 1 : q.v, upper ? 1 : -1);
    }
  // Duplicate the cut edge for the lower lip
  const low = new Map();
  for (const j of [JR, JL]) for (let i = 0; i < CUT; i++) {
    low.set(i * (NV + 1) + j, pos.length / 3);
    const q = bodyVertex(i, j);
    push(q, uAt(i), q.v, -1);
  }
  const W = NV + 1;
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      let a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      if (j < JR || j >= JL) { a = low.get(a) ?? a; b = low.get(b) ?? b; c = low.get(c) ?? c; d = low.get(d) ?? d; }
      if (i > 0) idx.push(a, b, c);
      idx.push(b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Match the normals along the belly seam
  const nm = g.attributes.normal, p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  for (let i = 0; i <= NU; i++) {
    p1.fromBufferAttribute(nm, i * W).add(p2.fromBufferAttribute(nm, i * W + NV)).normalize();
    nm.setXYZ(i * W, p1.x, p1.y, p1.z);
    nm.setXYZ(i * W + NV, p1.x, p1.y, p1.z);
  }
  // Make all faces point outward
  p1.fromBufferAttribute(nm, 460 * W + NV / 4);
  if (p1.z < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    g.setIndex(idx);
    for (let k = 0; k < nm.array.length; k++) nm.array[k] *= -1;
  }
  return g;
}

const SOFT = /* glsl */ `{ // Gently compress only the highlights, so the white spots do not blow out under the overhead lights
                  float l = dot(outgoingLight, vec3(.2126,.7152,.0722)); outgoingLight *= .74/(1. + max(l-.42, 0.)*.75); }`;

/** Inside of the mouth: the palate and floor that connect the left and right lip edges, plus small teeth */
function buildMouth(jawBone) {
  const pos = [], col = [], si = [], sw = [], idx = [], NZ = 22;
  const add = (x, y, z, c, side) => {
    pos.push(-x * L, y * L, z * L);
    col.push(...c);
    const w = spineWeights(x), k = jawWeight(x, splitY(Math.min(x, MOUTH_CORNER)) + side * 1e-6, side);
    si.push(w[0], w[1], jawBone, 0);
    sw.push(w[2] * (1 - k), w[3] * (1 - k), k, 0);
    return pos.length / 3 - 1;
  };
  for (const side of [1, -1]) {
    const start = pos.length / 3;
    for (let i = 0; i < CUT; i++) {
      const e = bodyVertex(i, JR).p, t = i / (CUT - 1), half = Math.max(e[2], 0);
      const h = Math.min(half * 0.62, side > 0 ? 0.017 : 0.014) * Math.sqrt(Math.max(0, 1 - t ** 5));
      for (let j = 0; j <= NZ; j++) {
        const s = Math.cos((j / NZ) * Math.PI), dome = Math.sqrt(Math.max(0, 1 - s * s));
        const deep = Math.min(1, dome * 1.05) * (0.15 + 0.85 * t); // Darker toward the back
        const lip = [0.21, 0.135, 0.15], throat = [0.035, 0.014, 0.018];
        add(e[0] + 0.004 * dome * (1 - t), e[1] + side * h * dome, half * s, lip.map((v, q) => v + (throat[q] - v) * Math.min(1, deep * 1.15)), side);
      }
    }
    for (let i = 0; i < CUT - 1; i++) for (let j = 0; j < NZ; j++) {
      const a = start + i * (NZ + 1) + j;
      idx.push(a, a + 1, a + NZ + 1, a + 1, a + NZ + 2, a + NZ + 1);
    }
    // Teeth: small cones just inside the edge
    for (const z of [1, -1]) for (let k = 0; k < 11; k++) {
      const i = Math.round(CUT * (0.1 + (0.62 * k) / 10)), e = bodyVertex(i, JR).p, hgt = 0.0020 + 0.0012 * ((k * 7) % 3) / 2, r = 0.0008;
      const cx = e[0] + 0.0045, cz = Math.max(e[2] - 0.0078, 0.0008) * z, base = pos.length / 3;
      for (let q = 0; q < 6; q++) add(cx + Math.cos((q * Math.PI) / 3) * r, e[1] + side * 0.0016, cz + Math.sin((q * Math.PI) / 3) * r, [0.3, 0.27, 0.23], side);
      const tip = add(cx + 0.0006, e[1] + side * 0.0016 - side * hgt, cz, [0.55, 0.53, 0.47], side);
      for (let q = 0; q < 6; q++) idx.push(base + q, base + ((q + 1) % 6), tip);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const buildFin = (o) => finGeometry({ ...o, bones: FIN_BONES, spineWeights, bodyLength: L });

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

export class Coelacanth {
  constructor(renderer, envMap) {
    this.group = new THREE.Group();
    this.path = new SwimPath();
    this.dist = 1.4;
    this.focus = new THREE.Vector3();
    this.spinePos = Array.from({ length: SPINE }, () => new THREE.Vector3());

    // ---- Bones ----
    const bones = [];
    this.spine = [];
    for (let i = 0; i < SPINE; i++) {
      const b = new THREE.Bone();
      b.position.set((-i / (SPINE - 1)) * 1.04 * L, 0, 0);
      this.group.add(b);
      bones.push(b);
      this.spine.push(b);
    }

    const fins = [];
    this.fins = {};
    const addFin = (name, o) => {
      const base = bones.length;
      const root = this.spine[Math.round(spineIndex(-o.origin.x / L))];
      const chain = [];
      const step = o.axis.clone().normalize().multiplyScalar(o.len / (FIN_BONES - 1));
      for (let i = 0; i < FIN_BONES; i++) {
        const b = new THREE.Bone();
        if (i === 0) {
          // The holder is an intermediate node that flattens the first dorsal fin toward the body when it folds
          const holder = new THREE.Object3D();
          holder.position.copy(o.origin).sub(root.position);
          root.add(holder);
          holder.add(b);
          chain.holder = holder;
        }
        else { b.position.copy(step); chain[i - 1].add(b); }
        chain.push(b);
        bones.push(b);
      }
      const A = o.axis.clone().normalize();
      const B = o.lead.clone().addScaledVector(A, -o.lead.dot(A)).normalize();
      this.fins[name] = { chain, A, B };
      fins.push(buildFin({ ...o, boneBase: base }));
    };

    // Long, tongue-shaped fins based on the photo. The lobe runs closer to the leading edge
    for (const s of [1, -1]) {
      const k = s > 0 ? 'R' : 'L';
      addFin('pect' + k, {
        phase: s > 0 ? 0 : 3.1,
        quad: 0, origin: v3(-0.286 * L, -0.052 * L, s * (halfWidthAt(0.286) * 0.9 - 0.011) * L),
        axis: v3(-0.84, -0.12, s * 0.42), lead: v3(-0.05, 0.98, s * 0.15), len: 0.345, width: 0.142, lobe: 0.6, thick: 0.017, camber: s * 0.012, sweep: 0.02,
      });
      addFin('pelv' + k, {
        phase: s > 0 ? 1.4 : 4.5,
        quad: 0, origin: v3(-0.49 * L, -0.113 * L, s * 0.024 * L),
        axis: v3(-0.76, -0.58, s * 0.24), lead: v3(0.58, -0.8, s * 0.1), len: 0.29, width: 0.135, lobe: 0.6, thick: 0.0165, camber: s * 0.008, sweep: 0.02,
      });
    }
    addFin('dorsal2', { phase: 2.2, quad: 0, origin: v3(-0.598 * L, (topAt(0.598) - 0.015) * L, 0), axis: v3(-0.56, 0.83, 0), lead: v3(0.83, 0.56, 0), len: 0.315, width: 0.142, lobe: 0.6, thick: 0.0175, sweep: 0.03 });
    addFin('anal', { phase: 5.1, quad: 0, origin: v3(-0.668 * L, (botAt(0.668) + 0.014) * L, 0), axis: v3(-0.6, -0.8, 0), lead: v3(0.8, -0.6, 0), len: 0.27, width: 0.14, lobe: 0.6, thick: 0.0165, sweep: 0.025 });
    addFin('dorsal1', { phase: 0.7, quad: 1, origin: v3(-0.4 * L, (topAt(0.4) - 0.01) * L, 0), axis: v3(-0.66, 0.75, 0), lead: v3(0.75, 0.66, 0), len: 0.285, width: 0.235, sweep: 0.03 });

    // The upper and lower caudal lobes grow along the edge of the body as it tapers toward the back
    for (const s of [1, -1]) {
      const edge = s > 0 ? topAt : botAt;
      fins.push(buildFin({
        phase: s > 0 ? 0.4 : 1.1, quad: 2, origin: v3(-0.845 * L, 0, 0), axis: v3(0, s, 0), lead: v3(1, 0, 0), len: 0.072 * L, width: 0.225 * L, sweep: 0.068 * L,
        baseCurve: (p, a, b) => { p.y += (edge(0.845 - b * 0.1125) * 0.93 - s * 0.003) * L; },
      }));
    }
    fins.push(buildFin({ quad: 3, origin: v3(-0.925 * L, 0, 0), axis: v3(-1, 0, 0), lead: v3(0, 1, 0), len: 0.115 * L, width: 0.082 * L, lobe: 0.42, thick: 0.0045 }));

    // ---- Materials ----
    const bodyMat = patchMaterial(
      new THREE.MeshPhysicalMaterial({
        ...pbrMaps(bakeBody(renderer)), envMap, envMapIntensity: 1, normalScale: new THREE.Vector2(1.6, 1.6),
        clearcoat: 0, specularIntensity: 1, ior: 1.52,
      }),
      { fragment: { end: SOFT } }
    );
    // Fins: drawn with transparency in two passes, the dense part (writes depth) and the see-through edge (does not)
    const finMaps = pbrMaps(bakeFins(renderer));
    this.finCalm = { value: 0 };
    const finMat = (edge) =>
      patchMaterial(
        new THREE.MeshPhysicalMaterial({ ...finMaps, envMap, envMapIntensity: 1.9, transparent: true, depthWrite: !edge, specularIntensity: 0.6, forceSinglePass: true }),
        {
          vertex: FIN_VERTEX, uniforms: { uFinCalm: this.finCalm }, translucency: new THREE.Color(0.72, 0.7, 0.84),
          fragment: { color: edge ? 'if( diffuseColor.a > .42 || diffuseColor.a < .012 ) discard;' : 'if( diffuseColor.a <= .42 ) discard;', end: `outgoingLight += diffuseColor.rgb*vec3(.10,.115,.14);\n${SOFT}` } // Weak light scattered inside the membrane
        }
      );
    const finDepth = depthMaterialFor({ map: finMaps.map, alphaTest: 0.45 }, FIN_VERTEX, { uFinCalm: this.finCalm });

    // Lower jaw: opens and closes slightly around the jaw joint, as if breathing
    const jawParent = this.spine[Math.round(spineIndex(JAW_HINGE[0]))];
    this.jaw = new THREE.Bone();
    this.jaw.position.set(-JAW_HINGE[0] * L, JAW_HINGE[1] * L, 0).sub(jawParent.position);
    jawParent.add(this.jaw);
    const jawBone = bones.push(this.jaw) - 1;

    const inv = bones.map(() => new THREE.Matrix4());
    this.group.updateMatrixWorld(true);
    bones.forEach((b, i) => inv[i].copy(b.matrixWorld).invert());
    const skeleton = new THREE.Skeleton(bones, inv);
    const finGeo = mergeGeometries(fins);
    const mouthMat = patchMaterial(new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.42, envMap, envMapIntensity: 0.35, specularIntensity: 0.6 }));
    for (const [geo, mat] of [[buildBody(jawBone), bodyMat], [finGeo, finMat(false)], [finGeo, finMat(true)], [buildMouth(jawBone), mouthMat]]) {
      const m = new THREE.SkinnedMesh(geo, mat);
      m.bind(skeleton, new THREE.Matrix4());
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      if (mat.transparent) { // Fins
        m.customDepthMaterial = finDepth;
        m.castShadow = mat.depthWrite;
        m.renderOrder = mat.depthWrite ? 1 : 2;
      }
      this.group.add(m);
    }

    // ---- Eyes ----
    const eyeSet = bakeEye(renderer);
    const eyeGeo = new THREE.SphereGeometry(EYE.r * L, 48, 32);
    { // UVs from a planar projection along +Z
      const p = eyeGeo.attributes.position, u = eyeGeo.attributes.uv;
      for (let i = 0; i < p.count; i++) u.setXY(i, (p.getX(i) / (EYE.r * L)) * 0.5 + 0.5, (p.getY(i) / (EYE.r * L)) * 0.5 + 0.5);
    }
    const eyeMat = patchMaterial(
      new THREE.MeshPhysicalMaterial({ ...pbrMaps(eyeSet), envMap, envMapIntensity: 0.8, clearcoat: 1, clearcoatRoughness: 0.1 }),
      {
        fragment: {
          // Greenish eyeshine from the tapetum lucidum
          end: `{ float f = pow(saturate(dot(normal, normalize(vViewPosition))), 5.);
                  float pupil = 1. - smoothstep(.40,.50,length(vMapUv*2.-1.));
                  outgoingLight += vec3(.002,.009,.009) * f * pupil; }`,
        },
      }
    );
    const eb = this.spine[Math.round(spineIndex(EYE.x))];
    for (const s of [1, -1]) {
      const p = { top: topAt(EYE.x), bot: botAt(EYE.x), hw: halfWidthAt(EYE.x) };
      const ry = (p.top - p.bot) / 2, yc = (p.top + p.bot) / 2;
      const zs = p.hw * Math.sqrt(1 - ((EYE.y - yc) / ry) ** 2);
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      const n = v3(0.34, ((EYE.y - yc) / ry ** 2) * p.hw * 0.75, s * (zs / p.hw)).normalize();
      e.position.set(-EYE.x * L, EYE.y * L, s * zs * L).addScaledVector(n, -0.0118 * L).sub(eb.position);
      e.quaternion.setFromUnitVectors(v3(0, 0, 1), n);
      e.castShadow = true;
      e.receiveShadow = true;
      eb.add(e);
    }

    this._m = new THREE.Matrix4();
    this.update(0, 0);
  }

  update(dt, t) {
    // Unhurried cruising, with a slight burst of speed now and then.
    const speed = 0.125 + 0.03 * Math.sin(t * 0.21) + 0.015 * Math.sin(t * 0.53 + 1);
    // Slow down inside the cave and stay hidden for a while
    const hide = (this.hide = this.path.shelter(this.dist));
    this.dist += speed * (1 - 0.87 * hide) * dt;

    const P = this.spinePos, seg = (1.04 * L) / (SPINE - 1);
    const X = this._x ?? (this._x = v3()), Y = this._y ?? (this._y = v3()), Z = this._z ?? (this._z = v3());
    const up = this._up ?? (this._up = v3(0, 1, 0));
    const bob = 0.03 * Math.sin(t * 0.37) + 0.018 * Math.sin(t * 0.61 + 2);
    for (let i = 0; i < SPINE; i++) { this.path.at(this.dist - i * seg, P[i]); P[i].y += bob; }
    // Very small wave travelling along the body (largest at the tail)
    const side = this._side ?? (this._side = Array.from({ length: SPINE }, () => v3()));
    for (let i = 0; i < SPINE; i++) {
      X.subVectors(P[Math.max(i - 1, 0)], P[Math.min(i + 1, SPINE - 1)]).normalize();
      side[i].crossVectors(X, up).normalize();
    }
    for (let i = 0; i < SPINE; i++) {
      const s = i / (SPINE - 1);
      const amp = 0.006 + 0.075 * Math.pow(Math.max(0, s - 0.2) / 0.8, 2.1);
      P[i].addScaledVector(side[i], amp * Math.sin(s * 4.4 - t * 1.25));
    }
    // The skull is rigid
    const h = Math.round(spineIndex(HEAD_RIGID));
    X.subVectors(P[h - 2], P[h + 2]).normalize();
    for (let i = 0; i < h; i++) P[i].copy(P[h]).addScaledVector(X, (h - i) * seg);

    const roll = 0.05 * Math.sin(t * 0.43) + 0.03 * Math.sin(t * 0.29 + 1);
    for (let i = 0; i < SPINE; i++) {
      const a = P[Math.max(i - 1, 0)], b = P[Math.min(i + 1, SPINE - 1)];
      X.subVectors(a, b).normalize();
      Z.crossVectors(X, up).normalize();
      Y.crossVectors(Z, X);
      const r = roll * (1 - (i / SPINE) * 0.6), c = Math.cos(r), s = Math.sin(r);
      const y0 = Y.clone();
      Y.multiplyScalar(c).addScaledVector(Z, s);
      Z.multiplyScalar(c).addScaledVector(y0, -s);
      this._m.makeBasis(X, Y, Z);
      this.spine[i].position.copy(P[i]);
      this.spine[i].quaternion.setFromRotationMatrix(this._m);
    }
    this.focus.copy(P[Math.round(SPINE * 0.2)]);
// Mouth opening and closing with each breath, occasionally a little wider
    const breath = Math.pow(0.5 + 0.5 * Math.sin(t * 1.25), 1.5), gape = Math.pow(Math.max(0, Math.sin(t * 0.137 + 0.6)), 24);
    this.jaw.rotation.z = -(0.008 + 0.072 * breath + 0.1 * gape);

    // ---- Fins: diagonal pectoral and pelvic fins move in sync (like the gait of a four-legged animal) ----
    const w = 1.45;
    const swing = (name, { sweep, flap, twist, phase, bend }) => {
      const f = this.fins[name];
      f.chain.forEach((b, i) => {
        const lag = i * 0.6, ph = t * w + phase - lag;
        const q = this._q ?? (this._q = new THREE.Quaternion());
        const N = this._n ?? (this._n = v3());
        N.crossVectors(f.A, f.B);
        const k = i === 0 ? 1 : 0;
        b.quaternion.setFromAxisAngle(f.B, k * (flap[0] + flap[1] * Math.sin(ph)) + (1 - k) * bend * Math.sin(ph - 0.6));
        if (k) {
          b.quaternion.multiply(q.setFromAxisAngle(N, sweep[0] + sweep[1] * Math.sin(ph + 1.2)));
          b.quaternion.multiply(q.setFromAxisAngle(f.A, twist[0] + twist[1] * Math.cos(ph)));
        } else b.quaternion.multiply(q.setFromAxisAngle(f.A, twist[1] * 0.16 * Math.cos(ph)));
      });
    };
    const PI = Math.PI;
    // Shift the pectoral stroke outward by about 14 degrees so the fins do not sink into the body
    swing('pectR', { sweep: [0.05, 0.2], flap: [0.24, 0.34], twist: [0, 0.42], phase: 0, bend: 0.17 });
    swing('pectL', { sweep: [-0.05, 0.2], flap: [-0.24, 0.34], twist: [0, 0.42], phase: PI, bend: 0.17 });
    // The pelvic fins move less than the pectoral fins
    swing('pelvL', { sweep: [0, 0.09], flap: [0, 0.16], twist: [0, 0.2], phase: 0.3, bend: 0.13 });
    swing('pelvR', { sweep: [0, 0.09], flap: [0, 0.16], twist: [0, 0.2], phase: 0.3 + PI, bend: 0.13 });
    // The second dorsal and anal fins scull sideways together
    swing('dorsal2', { sweep: [0, 0.03], flap: [0, 0.36], twist: [0, 0.3], phase: 0.8, bend: 0.17 });
    swing('anal', { sweep: [0, 0.03], flap: [0, -0.36], twist: [0, 0.3], phase: 0.8, bend: -0.17 });
    // First dorsal fin: raised while swimming, as in the photo, and folded while resting in the cave (see docs/coelacanth.md)
    const k = (0.86 + 0.1 * Math.sin(t * 0.23)) * (1 - 0.85 * smooth(0.25, 0.8, hide));
    swing('dorsal1', { sweep: [-0.6 * (1 - k), 0.02], flap: [0, 0.03], twist: [0, 0.02], phase: 2, bend: 0.05 });
    this.finCalm.value = smooth(0.2, 0.8, hide);
    this.fins.dorsal1.chain.holder.scale.y = 0.38 + 0.62 * k;
  }
}
