import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeSurface, pbrMaps } from '../textures/bake.js';
import { patchMaterial, depthMaterialFor } from '../render/materials.js';
import { QUALITY, TANK } from '../config.js';
import { soilHeight, mulberry } from './terrain.js';
import { inCave } from './cave.js';

function leafTexture(renderer, { base, dark, tip, veins, w, h }) {
  return bakeSurface(renderer, {
    width: 512,
    height: 1024,
    repeat: false,
    meters: [w, h],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        float a = uv.x*2.-1., t = uv.y;
        float n = fbm(vec2(uv.x*6., t*${(h / w * 3).toFixed(1)}), vec2(0.), 5);
        float fine = gnoise(vec2(uv.x*120., t*${(h / w * 60).toFixed(1)}), vec2(0.));
        float mid = gauss(a,.07);
        float v = ${veins === 'parallel'
          ? 'pow(abs(sin(a*17.)),10.)*.7 + .25*pow(abs(sin(t*160.+a*3.)),24.)'
          : 'pow(abs(sin((t*24. - abs(a)*3.2)*PI)),22.)*smoothstep(.98,.6,abs(a))'};
        vec3 c = mix(vec3(${dark}), vec3(${base}), sat(.55+n*.9+fine*.12));
        c = mix(c, vec3(${tip}), smoothstep(.55,1.,t+n*.25)*.6);
        c = mix(c, c*1.55+vec3(.01,.015,0.), sat(mid*.8+v*.45));
        // Brown damage on old leaves, and algae growing on them
        float spot = smoothstep(.34,.46,gnoise(vec2(uv.x*5.,t*${(h / w * 2.2).toFixed(1)})+3.,vec2(0.))+n*.3);
        c = mix(c, vec3(.085,.055,.018), spot*.55);
        c *= mix(1.,.65,smoothstep(.8,1.,abs(a)));
        s.albedo = c; s.height = mid*.0006 + v*.00022 + n*.0004; s.rough = .42+n*.12+spot*.25; s.metal = 0.; s.ao = 1.;
      }`,
  });
}

// Long, thin leaf. t=y (0..1), with the width along x. The geometry carries the outline.
function bladeGeometry(profile, seg, cols = 2, fold = 0.18) {
  const p = [], u = [], ix = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, w = profile(t);
    for (let j = 0; j <= cols; j++) {
      const a = (j / cols) * 2 - 1;
      p.push(a * w * 0.5, t, -Math.abs(a) * w * fold);
      u.push(a * 0.5 + 0.5, t);
    }
  }
  const W = cols + 1;
  for (let i = 0; i < seg; i++) for (let j = 0; j < cols; j++) {
    const a = i * W + j;
    ix.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

// Current: a large swell plus local turbulence. Leaf tips move later and farther
const FLOW = /* glsl */ `
  vec2 aqFlow(vec3 w, float t, float h){
    float ph = w.x*.9 + w.z*1.3;
    vec2 f = vec2(sin(t*.62 - ph - h*1.5), .6*sin(t*.47 - ph*1.2 - h*1.2 + 1.7));
    f += .42*vec2(sin(t*1.27 + w.x*3.1 + w.z*2.3 - h*3.0), cos(t*1.09 + w.x*2.7 - w.z*3.4 - h*2.7));
    return f + vec2(.35, .1);
  }`;

// One instance per leaf. aBlade: bend (m), twist (rad), sway strength (m), random value
const BLADE_VERTEX = {
  pars: /* glsl */ `
    attribute vec4 aBlade; varying float vRnd;
    ${FLOW}
    vec3 bladePos(vec3 p){
      float t = p.y;
      vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      float c = cos(aBlade.y*t), s = sin(aBlade.y*t);
      vec3 q = vec3(p.x*c + p.z*s, p.y, -p.x*s + p.z*c)*sc;
      vec2 fl = aqFlow(instanceMatrix[3].xyz + aBlade.w*.7, aqTime, t) * aBlade.z * pow(t,1.6);
      vec3 r0 = instanceMatrix[0].xyz/sc.x, r2 = instanceMatrix[2].xyz/sc.z;
      vec2 o = vec2(r0.x*fl.x + r0.z*fl.y, r2.x*fl.x + r2.z*fl.y);
      o.y += aBlade.x*t*t;
      q.xz += o;
      q.y -= dot(o,o)/(2.*sc.y)*.9;
      // Leaves that touch the glass follow the wall
      vec2 w = instanceMatrix[3].xz + r0.xz*q.x + r2.xz*q.z;
      vec2 lim = vec2(${(TANK.w / 2 - 0.025).toFixed(3)}, ${(TANK.d / 2 - 0.025).toFixed(3)}), dl = clamp(w, -lim, lim) - w;
      q.x += dot(r0.xz, dl); q.z += dot(r2.xz, dl);
      return q/sc;
    }`,
  normal: /* glsl */ `{
      vec3 b0 = bladePos(position), b1 = bladePos(position+vec3(0.,.02,0.)), b2 = bladePos(position + vec3(.02,0.,0.));
      objectNormal = normalize(cross(b2-b0, b1-b0)) ; objectNormal = normalize(objectNormal + vec3(position.x > 0. ? .25 : -.25, 0., 0.)*step(.0001,abs(position.x))); }`,
  position: /* glsl */ `transformed = bladePos(position); vRnd = aBlade.w;`,
};
const BLADE_FRAG = {
  pars: 'varying float vRnd;\n',
  color: `diffuseColor.rgb *= mix(vec3(.72,.80,.62), vec3(1.22,1.10,.95), vRnd);`,
};
const DEPTH_BLADE = { ...BLADE_VERTEX };

function bladeField(renderer, envMap, { geo, tex, items, transl }) {
  const n = items.length;
  const attr = new Float32Array(n * 4);
  const mat = patchMaterial(
    new THREE.MeshStandardMaterial({ ...pbrMaps(tex), envMap, side: THREE.DoubleSide }),
    { vertex: BLADE_VERTEX, fragment: BLADE_FRAG, translucency: transl }
  );
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  items.forEach((it, i) => {
    q.setFromAxisAngle(up, it.yaw);
    m.compose(it.p, q, new THREE.Vector3(it.w, it.h, it.w));
    mesh.setMatrixAt(i, m);
    attr.set([it.lean, it.twist, it.sway, it.rnd], i * 4);
  });
  geo.setAttribute('aBlade', new THREE.InstancedBufferAttribute(attr, 4));
  mesh.customDepthMaterial = depthMaterialFor(mat, DEPTH_BLADE);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

// Stem plant with whorls of leaves (one instance per stem)
const STEM_VERTEX = {
  pars: /* glsl */ `
    ${FLOW} varying float vRnd;
    vec3 stemOff(float y){
      float s = length(instanceMatrix[1].xyz), h = y*s;
      float r = fract(instanceMatrix[3].x*7.3 + instanceMatrix[3].z*3.7);
      vec2 f = aqFlow(instanceMatrix[3].xyz + r, aqTime, h) * .10 * pow(h, 1.7);
      f += vec2(sin(r*40.), cos(r*40.))*.10*h*h;
      vec3 r0 = instanceMatrix[0].xyz/s, r2 = instanceMatrix[2].xyz/s;
      return vec3(r0.x*f.x + r0.z*f.y, -dot(f,f)*.5, r2.x*f.x + r2.z*f.y)/s;
    }`,
  normal: '',
  position: /* glsl */ `transformed += stemOff(position.y); vRnd = fract(instanceMatrix[3].x*7.3 + instanceMatrix[3].z*3.7);`,
};

function stemGeometry(rand, { height, leaf, width, per, gap }) {
  const parts = [];
  const stem = new THREE.CylinderGeometry(0.0016, 0.0026, height, 5, 12, true).translate(0, height / 2, 0);
  const u = stem.attributes.uv;
  for (let i = 0; i < u.count; i++) u.setXY(i, 0.5 + (u.getX(i) - 0.5) * 0.1, 0.2);
  parts.push(stem);
  const one = bladeGeometry((t) => Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.93 + 0.05)), 0.7), 4, 2, 0.12);
  let k = 0;
  for (let y = 0.05; y < height; y += gap * (1.15 - 0.5 * (y / height))) {
    const s = 0.65 + 0.45 * Math.sin(Math.PI * Math.min(1, (y / height) * 0.85 + 0.1));
    for (let i = 0; i < per; i++) {
      const g = one.clone();
      const top = y / height;
      g.scale(width * s, leaf * s * (0.85 + rand() * 0.3), width * s);
      g.rotateX(1.35 - top * 0.65 + (rand() - 0.5) * 0.3);
      g.rotateY((i / per) * Math.PI * 2 + k * 0.7 + rand() * 0.3);
      g.translate(0, y, 0);
      parts.push(g);
    }
    k++;
  }
  return mergeGeometries(parts.map((g) => (g.index ? g : g)));
}

export function createPlants(renderer, envMap) {
  const group = new THREE.Group();
  const R = mulberry(77);
  const dens = QUALITY.plants;
  const inside = (x, z) => Math.abs(x) < TANK.w / 2 - 0.07 && Math.abs(z) < TANK.d / 2 - 0.07 && !inCave(x, z);
  const at = (x, z, sink = 0.01) => new THREE.Vector3(x, soilHeight(x, z) - sink, z);
  const disc = (cx, cz, r) => { const a = R() * 6.283, k = Math.sqrt(R()) * r; return [cx + Math.cos(a) * k, cz + Math.sin(a) * k * 0.7]; };

  // ---- Long ribbon leaves like Vallisneria (background and both sides) ----
  {
    const items = [];
    const clumps = [
      [-3.5, -1.5, 0.45, 230, 2.2], [-3.55, -0.5, 0.35, 120, 1.85], [3.1, -1.65, 0.65, 300, 2.3], [1.75, -1.95, 0.5, 190, 1.8],
      [3.65, -0.5, 0.35, 120, 1.9], [0.95, -1.95, 0.4, 130, 1.5], [-3.75, 0.8, 0.2, 34, 1.05], [3.75, 0.9, 0.2, 38, 1.0],
    ];
    for (const [cx, cz, r, n, h] of clumps)
      for (let i = 0; i < n * dens * 1.35; i++) {
        const [x, z] = disc(cx, cz, r);
        if (!inside(x, z)) continue;
        const hh = h * (0.45 + R() * 0.7);
        items.push({ p: at(x, z), yaw: R() * 6.283, w: 0.016 + R() * 0.016, h: hh, lean: hh * (0.05 + R() * 0.36), twist: (R() - 0.5) * 3.6, sway: 0.055 + hh * 0.075, rnd: R() });
      }
    group.add(bladeField(renderer, envMap, {
      geo: bladeGeometry((t) => (1 - 0.35 * t) * Math.min(1, (1 - t) * 7 + 0.05), 18),
      tex: leafTexture(renderer, { base: '.095,.190,.030', dark: '.030,.075,.014', tip: '.120,.155,.030', veins: 'parallel', w: 0.02, h: 1.2 }),
      items, transl: new THREE.Color(0.85, 1.0, 0.35),
    }));
  }

  // ---- Rosettes of broad leaves (like Echinodorus) ----
  {
    const items = [];
    const plants = [[1.05, -1.4, 0.6], [2.0, -0.45, 0.42], [3.05, 0.1, 0.52], [-3.1, 0.75, 0.44], [2.15, 1.15, 0.3], [0.8, -0.4, 0.34], [3.4, 1.4, 0.36], [-1.75, 1.35, 0.25], [0.45, 1.5, 0.2], [-0.35, 0.55, 0.26]];
    for (const [cx, cz, h] of plants) {
      const n = Math.round(17 + R() * 8);
      for (let i = 0; i < n; i++) {
        const yaw = i * 2.399 + R() * 0.4, k = 0.55 + R() * 0.55, out = 0.35 + (i / n) * 0.75;
        const p = at(cx + Math.sin(yaw) * 0.018, cz + Math.cos(yaw) * 0.018, 0.015);
        items.push({ p, yaw, w: h * 0.17 * (0.8 + R() * 0.4), h: h * k * 1.25, lean: h * k * out, twist: (R() - 0.5) * 0.7, sway: 0.012 + h * 0.045, rnd: R() });
      }
    }
    group.add(bladeField(renderer, envMap, {
      geo: bladeGeometry((t) => 0.09 + (t > 0.3 ? 0.95 * Math.pow(Math.sin(Math.PI * Math.pow((t - 0.3) / 0.7, 0.85)), 0.8) : 0) * (t >= 1 ? 0 : 1), 20, 4, 0.13),
      tex: leafTexture(renderer, { base: '.070,.165,.028', dark: '.022,.060,.014', tip: '.095,.140,.026', veins: 'pinnate', w: 0.08, h: 0.5 }),
      items, transl: new THREE.Color(0.7, 0.9, 0.28),
    }));
  }

  // ---- Stem plants (green and red) ----
  const stems = (spec, clumps, tex, transl) => {
    const list = [];
    for (const [cx, cz, r, n] of clumps) for (let i = 0; i < n * dens; i++) {
      const [x, z] = disc(cx, cz, r);
      if (inside(x, z)) list.push([x, z]);
    }
    const geo = stemGeometry(R, spec);
    const mat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(tex), envMap, side: THREE.DoubleSide }), { vertex: STEM_VERTEX, fragment: BLADE_FRAG, translucency: transl });
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    list.forEach(([x, z], i) => { q.setFromAxisAngle(up, R() * 6.283); m.compose(at(x, z), q, new THREE.Vector3().setScalar(0.55 + R() * 0.55)); mesh.setMatrixAt(i, m); });
    mesh.customDepthMaterial = depthMaterialFor(mat, STEM_VERTEX);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  };
  stems({ height: 1.05, leaf: 0.05, width: 0.011, per: 6, gap: 0.03 }, [[-3.45, -0.05, 0.24, 24], [2.3, -1.15, 0.28, 32], [3.55, 0.45, 0.24, 24]],
    leafTexture(renderer, { base: '.115,.225,.040', dark: '.040,.100,.018', tip: '.150,.210,.040', veins: 'pinnate', w: 0.012, h: 0.05 }), new THREE.Color(0.8, 1.0, 0.35));
  stems({ height: 0.72, leaf: 0.042, width: 0.015, per: 4, gap: 0.026 }, [[1.35, -1.55, 0.24, 26], [-3.6, 0.45, 0.18, 16]],
    leafTexture(renderer, { base: '.260,.060,.034', dark: '.110,.045,.022', tip: '.340,.075,.050', veins: 'pinnate', w: 0.015, h: 0.042 }), new THREE.Color(1.0, 0.45, 0.35));

  return group;
}
