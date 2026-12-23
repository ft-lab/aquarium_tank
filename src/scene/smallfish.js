import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeSurface, pbrMaps } from '../textures/bake.js';
import { patchMaterial, depthMaterialFor } from '../render/materials.js';
import { TANK } from '../config.js';
import { soilHeight, mulberry } from './terrain.js';
import { caveDistance } from './cave.js';

// Normalized to a body length of 1. Snout at x=+0.5, tail base at x=-0.32, tail tip at x=-0.5.
// UV: v 0 to 0.5 is the flank (belly to back, shared by both sides); v 0.5 to 1 holds the fins (u split in three: tail / dorsal and anal / pectoral)
function buildGeometry({ depth, width, fork, dorsal }) {
  const NU = 26, NV = 16;
  const prof = (u) => Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62) * 0.93), 0.8) * (1 - 0.05 * u) + 0.02;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NU; i++) {
    const u = Math.pow(i / NU, 1.25), r = i === 0 ? 0.03 : prof(u);
    const x = 0.5 - u * 0.83;
    for (let j = 0; j <= NV; j++) {
      const th = (j / NV) * Math.PI * 2 - Math.PI / 2;
      const y = Math.sin(th) * r * depth * 0.5 * (Math.sin(th) > 0 ? 0.94 : 1.04);
      const z = Math.sign(Math.cos(th)) * Math.pow(Math.abs(Math.cos(th)), 1.15) * r * width * 0.5 * (1 - 0.35 * u);
      pos.push(x, y, z);
      uv.push(u, (j <= NV / 2 ? j / NV : 1 - j / NV) * 0.98 + 0.004);
    }
  }
  const W = NV + 1;
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const make = (p, t, ix) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  };
  const parts = [make(pos, uv, idx)];
  // Fins: a grid of (a: base to tip, b: back to front). The texture alpha cuts the outline
  const fin = (cell, f, na = 5, nb = 4) => {
    const p = [], t = [], ix = [];
    for (let i = 0; i <= na; i++)
      for (let j = 0; j <= nb; j++) {
        const a = i / na, b = j / nb;
        p.push(...f(a, b));
        t.push((cell + 0.01 + a * 0.98) / 3, 0.505 + b * 0.49);
      }
    const w = nb + 1;
    for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) {
      const a = i * w + j;
      ix.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
    parts.push(make(p, t, ix));
  };
  fin(0, (a, b) => [-0.31 - a * 0.19, (b * 2 - 1) * (0.028 + a * fork), 0]);
  const top = (x) => prof((0.5 - x) / 0.83) * depth * 0.5;
  fin(1, (a, b) => { const x = -0.2 + b * dorsal[0]; return [x - a * 0.07, top(x) * 0.86 + a * dorsal[1], 0]; });
  fin(1, (a, b) => { const x = -0.22 + b * 0.2; return [x - a * 0.06, -top(x) * 0.94 - a * dorsal[1] * 0.85, 0]; });
  for (const s of [1, -1]) {
    fin(2, (a, b) => [0.2 - a * 0.13, -0.02 * depth - (b - 0.5) * 0.09 * (0.4 + a) - a * 0.03, s * (width * 0.44 + a * 0.05)]);
    fin(2, (a, b) => [0.14 - a * 0.09 + (b - 0.5) * 0.03, -depth * 0.46 - a * 0.05, s * (0.012 + a * 0.02)]);
  }
  return mergeGeometries(parts);
}

function bakeFishTexture(renderer, { body, fin }) {
  return bakeSurface(renderer, {
    width: 1024,
    height: 1024,
    repeat: false,
    meters: [0.12, 0.09],
    glsl: /* glsl */ `
      ${fin}
      void surface(vec2 uv, inout Surf s){
        if(uv.y < .5){
          float u = uv.x, v = uv.y*2.;        // v: 0 belly to 1 back
          vec2 q = vec2(u*62., v*26.);
          float c = floor(q.x); float off = mod(c,2.)*.5;
          vec2 f = vec2(fract(q.x), fract(q.y-off)-.5);
          float sc = smoothstep(.95,.55, length(vec2(f.x*.9, f.y*1.3)));
          vec2 id = hash2(vec2(c, floor(q.y-off)));
          float n = fbm(uv*vec2(14.,18.), vec2(0.), 4);
          float headM = smoothstep(.245,.225, u + (v-.5)*(v-.5)*.12);
          vec3 col; float met, rough;
          ${body}
          col *= mix(.80+.28*sc+.12*(id.x-.5), 1., headM);
          float gill = gauss(u + (v-.5)*(v-.5)*.14 - .238, .006)*smoothstep(.12,.25,v)*smoothstep(.85,.7,v);
          col *= 1.-.6*gill;
          float mouth = gauss(v-.40-u*-.6, .018)*smoothstep(.055,.03,u);
          col *= 1.-.7*mouth;
          // Eye
          float er = length((vec2(u,v)-vec2(.098,.60))*vec2(.83,.30)*vec2(1.,.92));
          float eyeR = .030;
          vec3 ec = mix(vec3(.004), vec3(.62,.60,.50), smoothstep(eyeR*.52,eyeR*.58,er));
          ec = mix(ec, col*.4, smoothstep(eyeR*.9,eyeR,er));
          float em = smoothstep(eyeR*1.06,eyeR,er);
          s.albedo = mix(col, ec, em);
          s.metal = mix(met*(.8+.3*id.y), .3*smoothstep(eyeR*.52,eyeR*.58,er), em);
          s.rough = mix(rough + (1.-sc)*.12*(1.-headM), .08, em);
          s.height = sc*.00016*(1.-headM) - gill*.0006 - mouth*.0005 + em*.0007*sqrt(max(0.,1.-er*er/(eyeR*eyeR)));
          s.ao = 1.-.4*gill;
        } else {
          float cell = floor(uv.x*3.); float a = fract(uv.x*3.), b = (uv.y-.5)*2.;
          float bb = b*2.-1., w, phi, in0;
          if(cell < .5){ // Forked tail
            float len = mix(.46, .97, pow(abs(bb),1.5));
            in0 = min(len - a, 1.-abs(bb)-.02); phi = bb*13.*(1.-.2*a);
          } else if(cell < 1.5){
            in0 = min(mix(.45,.95,smoothstep(0.,.85,b)) - a, min(b, 1.-b)*1.2); phi = b*17.;
          } else {
            in0 = .96*sqrt(max(0.,1.-bb*bb*.95)) - a; phi = bb*8.*(1.-.35*a);
          }
          float ray = pow(abs(cos(phi*PI)), 3.);
          s.alpha = smoothstep(-.02,.02,in0 - (1.-ray)*.05*a);
          vec3 fc = finColor(cell, a, b);
          s.albedo = fc*(.62+.5*ray); s.height = ray*.00022; s.rough = .42; s.metal = .05;
        }
      }`,
  });
}

const SPECIES = {
  // Schooling fish based on fusiliers: silvery blue with a yellow band along the back
  fusilier: {
    shape: { depth: 0.27, width: 0.15, fork: 0.135, dorsal: [0.42, 0.045] },
    body: /* glsl */ `
      vec3 back = vec3(.035,.115,.20), flank = vec3(.46,.58,.66), belly = vec3(.74,.76,.76);
      col = mix(belly, flank, smoothstep(.12,.36,v)); col = mix(col, back, smoothstep(.55,.80,v+n*.05));
      float band = gauss(v-(.79+.05*u), .055)*smoothstep(.10,.22,u);
      col = mix(col, vec3(.62,.44,.045), band*.85);
      col = mix(col, vec3(.10,.26,.42), gauss(v-.60,.035)*.6);
      met = mix(.72,.30,smoothstep(.5,.85,v)); met *= 1.-band*.6; rough = .27;`,
    fin: /* glsl */ `
      vec3 finColor(float c, float a, float b){
        vec3 k = c<.5 ? mix(vec3(.62,.46,.07), vec3(.30,.32,.26), a*.5) : vec3(.36,.42,.46);
        return c<.5 ? mix(k, vec3(.02), smoothstep(.72,.95,a)*.7) : k; }`,
  },
  // Small orange-red fish based on the cardinalfish that gather in caves
  cardinal: {
    shape: { depth: 0.37, width: 0.19, fork: 0.115, dorsal: [0.3, 0.085] },
    body: /* glsl */ `
      col = mix(vec3(.68,.36,.24), vec3(.58,.13,.045), smoothstep(.15,.62,v+n*.12));
      col = mix(col, vec3(.40,.07,.03), smoothstep(.75,1.,v)*.7);
      col = mix(col, vec3(.72,.50,.40), gauss(v-.52,.03)*.45*smoothstep(.1,.25,u));
      col = mix(col, vec3(.10,.02,.015), gauss(u-.965,.022)*.8);
      met = .22; rough = .36;`,
    fin: /* glsl */ `
      vec3 finColor(float c, float a, float b){ return mix(vec3(.58,.16,.07), vec3(.66,.34,.22), a); }`,
  },
};

const VERTEX = {
  pars: /* glsl */ `
    attribute vec3 aSwim; // Phase, body bend while turning, amplitude
    float swimZ(float x){ float k = .5 - x; return aSwim.z*(.012+.085*k*k*1.35)*sin(k*5.2 - aSwim.x) + aSwim.y*k*k*.55; }`,
  normal: /* glsl */ `{ float d = (swimZ(position.x+.01)-swimZ(position.x-.01))/.02; objectNormal = normalize(vec3(objectNormal.x - d*objectNormal.z, objectNormal.y, objectNormal.z)); }`,
  position: /* glsl */ `transformed.z += swimZ(position.x);`,
};

class School {
  constructor(renderer, envMap, kind, count, opt) {
    const sp = SPECIES[kind];
    const geo = buildGeometry(sp.shape);
    this.opt = opt;
    this.n = count;
    this.swim = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSwim', this.swim);
    const mat = patchMaterial(
      new THREE.MeshPhysicalMaterial({
        ...pbrMaps(bakeFishTexture(renderer, sp)), envMap, envMapIntensity: 1.5, side: THREE.DoubleSide,
        alphaTest: 0.45, alphaToCoverage: true, clearcoat: 0.5, clearcoatRoughness: 0.25,
      }),
      { vertex: VERTEX, translucency: new THREE.Color(0.14, 0.14, 0.14) }
    );
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.customDepthMaterial = depthMaterialFor(mat, VERTEX);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    const R = mulberry(opt.seed);
    this.fish = Array.from({ length: count }, () => {
      const a = R() * 6.28;
      return {
        p: new THREE.Vector3(opt.home.x + (R() - 0.5) * 1.4, opt.home.y + (R() - 0.5) * 0.5, opt.home.z + (R() - 0.5) * 0.7),
        v: new THREE.Vector3(Math.cos(a) * 0.2, 0, Math.sin(a) * 0.1),
        f: new THREE.Vector3(1, 0, 0), size: opt.size * (0.8 + R() * 0.42), phase: R() * 6.28, bend: 0, cruise: opt.speed * (0.85 + R() * 0.3), k: R() * 100,
      };
    });
    this.goal = opt.home.clone();
  }

  update(dt, t, hero) {
    const { opt, fish } = this;
    const g = opt.goal(t, this.goal);
    const a = new THREE.Vector3(), d = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
    const coh = new THREE.Vector3(), ali = new THREE.Vector3(), m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      a.set(0, 0, 0); coh.set(0, 0, 0); ali.set(0, 0, 0);
      let c = 0;
      for (let j = 0; j < fish.length; j++) {
        if (j === i) continue;
        d.subVectors(fish[j].p, f.p);
        const l2 = d.lengthSq();
        if (l2 > opt.view * opt.view) continue;
        coh.add(d); ali.add(fish[j].v); c++;
        const sep = opt.sep * (f.size / opt.size);
        if (l2 < sep * sep) a.addScaledVector(d, -1.6 * (sep / (Math.sqrt(l2) + 1e-3) - 1));
      }
      if (c) { a.addScaledVector(coh, 0.42 / c); a.addScaledVector(ali.multiplyScalar(1 / c).sub(f.v), 0.9); }
      a.addScaledVector(d.subVectors(g, f.p), opt.pull);
      a.x += 0.09 * Math.sin(t * 0.7 + f.k); a.y += 0.04 * Math.sin(t * 0.9 + f.k * 2.1); a.z += 0.09 * Math.sin(t * 0.6 + f.k * 3.3);
      // Keep a distance from the coelacanth's body axis
      for (let k = 0; k < hero.length; k += 5) {
        d.subVectors(f.p, hero[k]);
        const l = d.length();
        if (l < 0.62) a.addScaledVector(d, (2.6 * (0.62 - l)) / (l + 0.05));
      }
      // Rock cave: escape along the gradient of the distance field
      const cd = caveDistance(f.p.x, f.p.y, f.p.z);
      if (cd < 0.32) {
        const e = 0.05;
        d.set(caveDistance(f.p.x + e, f.p.y, f.p.z) - cd, caveDistance(f.p.x, f.p.y + e, f.p.z) - cd, caveDistance(f.p.x, f.p.y, f.p.z + e) - cd);
        if (d.lengthSq() > 1e-9) a.addScaledVector(d.normalize(), (0.32 - cd) * 9);
      }
      // Walls, water surface and soil
      const wx = TANK.w / 2 - 0.3, wz = TANK.d / 2 - 0.25, m0 = 0.45, k = 5;
      a.x -= k * Math.max(0, f.p.x - (wx - m0)) - k * Math.max(0, -(wx - m0) - f.p.x);
      a.z -= k * Math.max(0, f.p.z - (wz - m0)) - k * Math.max(0, -(wz - m0) - f.p.z);
      const lo = soilHeight(f.p.x, f.p.z) + opt.floor, hi = TANK.waterTop - 0.22;
      a.y += 6 * Math.max(0, lo - f.p.y) - 6 * Math.max(0, f.p.y - hi);
      a.y -= f.v.y * 1.6; // Prefer level swimming
      const sp0 = f.v.length();
      a.addScaledVector(f.v, ((f.cruise - sp0) / (sp0 + 0.02)) * 1.5);
      a.clampLength(0, 1.5);
      f.v.addScaledVector(a, dt).clampLength(f.cruise * 0.45, f.cruise * 2);
      f.p.addScaledVector(f.v, dt);
      f.p.x = THREE.MathUtils.clamp(f.p.x, -wx, wx);
      f.p.z = THREE.MathUtils.clamp(f.p.z, -wz, wz);
      const sp = f.v.length();
      d.copy(f.v).normalize();
      const turn = f.f.x * d.z - f.f.z * d.x; // Right turns are positive
      f.f.lerp(d, 1 - Math.exp(-dt * 5)).normalize();
      f.bend += (THREE.MathUtils.clamp(turn * 1.8, -0.7, 0.7) - f.bend) * (1 - Math.exp(-dt * 4));
      f.phase += dt * (5 + (sp / opt.size) * 3.1);
      X.copy(f.f); Z.crossVectors(X, up).normalize(); Y.crossVectors(Z, X);
      m.makeBasis(X, Y, Z).scale(d.setScalar(f.size)).setPosition(f.p);
      this.mesh.setMatrixAt(i, m);
      this.swim.setXYZ(i, f.phase, f.bend, Math.min(1.25, 0.5 + (sp / f.cruise) * 0.5));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.swim.needsUpdate = true;
  }
}

export class SmallFish {
  constructor(renderer, envMap) {
    this.group = new THREE.Group();
    this.schools = [
      new School(renderer, envMap, 'fusilier', 64, {
        seed: 5, size: 0.155, speed: 0.3, view: 0.75, sep: 0.27, pull: 0.075, floor: 0.45, home: new THREE.Vector3(1.6, 2.4, 0.2),
        goal: (t, o) => o.set(0.6 + 2.2 * Math.sin(t * 0.085 + 2.2), 2.4 + 0.45 * Math.sin(t * 0.061), 0.55 + 0.85 * Math.cos(t * 0.127)),
      }),
      new School(renderer, envMap, 'cardinal', 26, {
        seed: 9, size: 0.085, speed: 0.12, view: 0.55, sep: 0.2, pull: 0.2, floor: 0.2, home: new THREE.Vector3(-1.6, 1.5, 0.55),
        goal: (t, o) => o.set(-1.35 + 0.9 * Math.sin(t * 0.05), 1.5 + 0.2 * Math.sin(t * 0.08), 0.5 + 0.2 * Math.cos(t * 0.043)),
      }),
    ];
    for (const s of this.schools) this.group.add(s.mesh);
  }
  update(dt, t, hero) {
    for (const s of this.schools) s.update(dt, t, hero);
  }
}
