import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { HALL, TANK } from '../config.js';
import { bakeSurface, pbrMaps } from '../textures/bake.js';
import { patchMaterial } from '../render/materials.js';
import { noise3 } from './terrain.js';

const SERIF = 'Georgia,"Times New Roman",serif';
const SANS = '"Segoe UI","Helvetica Neue",Arial,sans-serif';

function floorTexture(renderer) {
  return bakeSurface(renderer, {
    width: 2048, height: 2048, meters: [2.4, 2.4],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){ // Granite tiles, 1.2 m square, 2x2 per texture
        vec2 t = uv*2.; vec2 id = floor(t), f = fract(t);
        float e = min(min(f.x,1.-f.x),min(f.y,1.-f.y));
        float joint = smoothstep(.0026,.0012,e);
        vec2 h = hash2(id+5.);
        float n = fbm(uv*6.+h*0., vec2(6.), 6), g = gnoise(uv*420., vec2(420.)), g2 = gnoise(uv*190., vec2(190.));
        vec4 v = voronoi(uv*260., vec2(260.), 1.);
        vec3 c = vec3(.022,.022,.024)*(.75+.5*h.x)*(1.+n*.8);
        c = mix(c, vec3(.10,.097,.093), step(.80,v.z)*.3); c = mix(c, vec3(.010), step(.72,v.w)*.6);
        c = mix(c, vec3(.018), joint);
        float wear = fbm(uv*3.+7., vec2(3.), 5), scr = smoothstep(.55,.8,gnoise(vec2(uv.x*14.+uv.y*8., uv.y*190.-uv.x*110.), vec2(0.)))*0.;
        s.albedo = c; s.height = -joint*.0016 + n*.00035 + g*.000006;
        s.rough = .13 + .15*sat(wear+.35) + g2*.03 + joint*.4 + scr; s.metal = 0.; s.ao = 1.-joint*.5;
      }`,
  });
}

function plasterTexture(renderer) {
  return bakeSurface(renderer, {
    width: 1024, height: 1024, meters: [2, 2],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        float n = fbm(uv*4., vec2(4.), 6), f = fbm(uv*60., vec2(60.), 4);
        s.albedo = vec3(.30,.31,.335)*(.86+.35*n+.10*f); s.height = n*.004+f*.0007; s.rough = .82+.1*n; s.metal = 0.;
      }`,
  });
}

function textPanel(w, h, draw, { emissive = 0, px = 900 } = {}) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * px);
  c.height = Math.round(h * px);
  const g = c.getContext('2d');
  draw(g, c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 });
  if (emissive) { m.emissive.set(0xffffff); m.emissiveMap = t; m.emissiveIntensity = emissive; }
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
}

// Ammonite: a ribbed tube that widens along a logarithmic spiral
function ammonite(size) {
  const turns = 4.2, NS = 420, NR = 26, pos = [], idx = [];
  const b = Math.log(2.05) / (Math.PI * 2), end = turns * Math.PI * 2;
  for (let i = 0; i <= NS; i++) {
    const a = (i / NS) * end, R = Math.exp(b * (a - end)), tube = R * 0.37, rib = 1 + 0.085 * Math.pow(Math.abs(Math.sin(a * 9.5)), 0.7);
    for (let j = 0; j <= NR; j++) {
      const t = ((j % NR) / NR) * Math.PI * 2, r = tube * (1 + (rib - 1) * (0.4 + 0.6 * Math.max(0, Math.cos(t))));
      const d = R * 0.64 + Math.cos(t) * r;
      pos.push(Math.cos(a) * d * size, Math.sin(a) * d * size, Math.sin(t) * r * 0.82 * size);
    }
  }
  const W = NR + 1;
  for (let i = 0; i < NS; i++) for (let j = 0; j < NR; j++) { const a = i * W + j; idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class Museum {
  constructor(renderer, rockTex) {
    const G = (this.group = new THREE.Group());
    const { w, d, h, z: cz } = HALL;
    const add = (geo, mat, x = 0, y = 0, z = 0, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      m.castShadow = shadow;
      G.add(m);
      return m;
    };

    // ---- Floor (planar reflection) ----
    this.floorUniforms = { tMirror: { value: null }, uMirrorVP: { value: new THREE.Matrix4() } };
    const floorGeo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
    { const u = floorGeo.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, (u.getX(i) * w) / 2.4, (u.getY(i) * d) / 2.4); }
    const floorMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(floorTexture(renderer)), envMapIntensity: 0.25 }), {
      uniforms: this.floorUniforms,
      fragment: {
        pars: 'uniform sampler2D tMirror; uniform mat4 uMirrorVP;\n',
        end: /* glsl */ `{
          vec4 c = uMirrorVP * vec4(aqWP, 1.); vec2 uv = c.xy/c.w*.5+.5;
          vec3 wn = (aqInvView*vec4(normal,0.)).xyz;
          uv += wn.xz*vec2(.35,.5);
          float hgt = roughnessFactor*roughnessFactor;
          vec3 acc = vec3(0.); float ang = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2831;
          for(int i=0;i<12;i++){ float r = sqrt((float(i)+.5)/12.), a = ang + float(i)*2.39996;
            acc += textureLod(tMirror, uv + r*vec2(cos(a),sin(a)*2.2)*(.004+.10*hgt), 1.5+hgt*14.).rgb; }
          float cosV = saturate(dot(normalize(vViewPosition), normal));
          float F = .20 + .80*pow(1.-cosV, 4.);
          outgoingLight -= reflectedLight.directSpecular; // The planar reflection already covers the reflected lights
          outgoingLight += acc/12. * F * (1.-roughnessFactor*.55);
        }`,
      },
    });
    this.floor = add(floorGeo, floorMat, 0, 0, cz, false);

    // ---- Walls, ceiling, wainscot and columns ----
    const plaster = plasterTexture(renderer);
    const wallMat = new THREE.MeshStandardMaterial({ ...pbrMaps(plaster), color: 0x8a94a6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.7 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x24211e, roughness: 0.45, metalness: 0.1 });
    const plane = (pw, ph) => {
      const g = new THREE.PlaneGeometry(pw, ph), u = g.attributes.uv;
      for (let i = 0; i < u.count; i++) u.setXY(i, (u.getX(i) * pw) / 2, (u.getY(i) * ph) / 2);
      return g;
    };
    const zb = cz - d / 2, zf = cz + d / 2;
    add(plane(w, h), wallMat, 0, h / 2, zb, false);
    add(plane(w, h), wallMat, 0, h / 2, zf, false).rotation.y = Math.PI;
    add(plane(d, h), wallMat, -w / 2, h / 2, cz, false).rotation.y = Math.PI / 2;
    add(plane(d, h), wallMat, w / 2, h / 2, cz, false).rotation.y = -Math.PI / 2;
    add(new THREE.PlaneGeometry(w, d), dark, 0, h, cz, false).rotation.x = Math.PI / 2;
    for (const [L, x, z, r] of [[w, 0, zb + 0.03, 0], [w, 0, zf - 0.03, 0], [d, -w / 2 + 0.03, cz, 1], [d, w / 2 - 0.03, cz, 1]]) {
      for (const [y, hh, t] of [[0.11, 0.22, 0.07], [1.02, 0.07, 0.07], [h - 0.35, 0.16, 0.12], [h - 0.16, 0.26, 0.2]]) add(new THREE.BoxGeometry(r ? t : L, hh, r ? L : t), trim, x, y, z, false);
      add(new THREE.BoxGeometry(r ? 0.03 : L, 0.8, r ? L : 0.03), trim, x, 0.6, z, false);
    }
    for (let i = -4; i <= 4; i++) add(new THREE.BoxGeometry(0.28, 0.42, d), dark, i * 2.7, h - 0.21, cz, false);
    for (let i = -3; i <= 3; i++) add(new THREE.BoxGeometry(w, 0.3, 0.24), dark, 0, h - 0.15, cz + i * 3, false);

    const flutes = new THREE.Shape();
    for (let i = 0; i <= 240; i++) {
      const a = (i / 240) * Math.PI * 2, r = 0.33 - 0.028 * Math.pow(Math.abs(Math.sin(a * 10)), 0.8);
      flutes[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    const shaft = new THREE.ExtrudeGeometry(flutes, { depth: h - 0.9, bevelEnabled: false, curveSegments: 1 }).rotateX(-Math.PI / 2).translate(0, 0.42, 0);
    const colGeo = [shaft.index ? shaft.toNonIndexed() : shaft];
    const cyl = (rt, rb, hh, y) => colGeo.push(new THREE.CylinderGeometry(rt, rb, hh, 48).toNonIndexed().translate(0, y, 0));
    const bx = (s, hh, y) => colGeo.push(new THREE.BoxGeometry(s, hh, s).toNonIndexed().translate(0, y, 0));
    bx(0.98, 0.2, 0.1); cyl(0.42, 0.46, 0.12, 0.26); cyl(0.36, 0.42, 0.1, 0.37); cyl(0.46, 0.35, 0.16, h - 0.5); bx(1.0, 0.2, h - 0.32);
    const column = mergeGeometries(colGeo.map((g) => { g.clearGroups?.(); return g; }));
    const colMat = new THREE.MeshStandardMaterial({ ...pbrMaps(plaster), color: 0xa7a59f });
    for (const x of [-5.6, 5.6]) for (const z of [-5.2, 1.2, 7.6]) add(column, colMat, x, 0, z);

    // ---- Fossils on the walls ----
    const slabMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(rockTex), color: 0xffe2b8, normalScale: new THREE.Vector2(1.4, 1.4) }), { triplanar: { scale: 0.9 } });
    const fossilMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(rockTex), color: 0xffc890 }), { triplanar: { scale: 2.4 } });
    const ammo = ammonite(1);
    const slab = (x, y, z, ry, sw, sh, list) => {
      const o = new THREE.Group();
      const g = new THREE.BoxGeometry(sw, sh, 0.16, 60, 60, 1), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const a = p.getX(i), b = p.getY(i), k = 1 + 0.10 * noise3(a * 1.8 + x, b * 1.8, 2.2);
        p.setXYZ(i, a * k, b * k, p.getZ(i) + 0.05 * noise3(a * 3 + x, b * 3, 1.3));
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, slabMat);
      m.castShadow = m.receiveShadow = true;
      o.add(m);
      for (const [ax, ay, s, r] of list) {
        const f = new THREE.Mesh(ammo, fossilMat);
        f.position.set(ax, ay, 0.085);
        f.scale.setScalar(s);
        f.rotation.z = r;
        f.castShadow = f.receiveShadow = true;
        o.add(f);
      }
      o.position.set(x, y, z);
      o.rotation.y = ry;
      G.add(o);
    };
    slab(-7.9, 2.35, zb + 0.16, 0, 2.2, 1.7, [[-0.35, 0.1, 0.52, 0.4], [0.55, -0.35, 0.28, 2], [0.62, 0.42, 0.19, 4]]);
    slab(7.9, 2.35, zb + 0.16, 0, 2.0, 1.9, [[0.1, 0.15, 0.62, 3.1], [-0.62, -0.55, 0.2, 1]]);
    slab(-w / 2 + 0.16, 2.3, -1.5, Math.PI / 2, 2.4, 1.6, [[0.4, 0, 0.5, 1.4], [-0.6, 0.2, 0.33, 5]]);
    slab(w / 2 - 0.16, 2.3, -1.5, -Math.PI / 2, 2.4, 1.6, [[-0.4, 0, 0.5, 2.4], [0.6, -0.2, 0.33, 0]]);

    // ---- Specimens in glass cases ----
    const pedestal = new RoundedBoxGeometry(0.8, 1.0, 0.8, 3, 0.012);
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.09, roughness: 0.04, metalness: 0, envMapIntensity: 2, depthWrite: false, side: THREE.DoubleSide });
    const cream = new THREE.MeshStandardMaterial({ color: 0x8b8274, roughness: 0.8 });
    const strip = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xffc98a, emissiveIntensity: 2.6 });
    for (const [x, z, r] of [[-7.6, -4.4, 0.4], [7.6, -4.4, 2.2], [-8.2, 3.6, 1.2], [8.2, 3.6, 3.0], [-4.6, 9.4, 0.9], [4.6, 9.4, 2.4]]) {
      add(pedestal, dark, x, 0.5, z);
      add(new THREE.BoxGeometry(0.7, 0.03, 0.7), cream, x, 1.015, z, false);
      add(new THREE.BoxGeometry(0.74, 0.8, 0.74), glass, x, 1.42, z, false);
      add(new THREE.BoxGeometry(0.76, 0.03, 0.76), dark, x, 1.83, z, false);
      add(new THREE.BoxGeometry(0.62, 0.008, 0.02), strip, x, 1.812, z + 0.3, false);
      const f = add(ammo, fossilMat, x, 1.3, z);
      f.scale.setScalar(0.24);
      f.rotation.set(-0.1, r, 0.5);
    }

    // ---- Benches ----
    const leather = new THREE.MeshStandardMaterial({ color: 0x1c1411, roughness: 0.5 });
    for (const x of [-2.9, 2.9]) {
      add(new RoundedBoxGeometry(1.9, 0.13, 0.52, 4, 0.045), leather, x, 0.44, 8.6);
      for (const s of [-0.72, 0.72]) add(new THREE.BoxGeometry(0.05, 0.38, 0.44), trim, x + s, 0.19, 8.6);
    }

    // ---- Information panel ----
    const plaque = textPanel(0.78, 0.5, (g, W, H) => {
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#101c26'); bg.addColorStop(1, '#0a1219');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.fillStyle = '#e8eef0'; g.font = `600 ${H * 0.15}px ${SERIF}`; g.fillText('Coelacanth', W * 0.06, H * 0.21);
      g.fillStyle = '#8fb4c4'; g.font = `italic ${H * 0.068}px Georgia,serif`; g.fillText('Latimeria chalumnae  Smith, 1939', W * 0.063, H * 0.32);
      g.strokeStyle = '#3d5b69'; g.lineWidth = 2; g.beginPath(); g.moveTo(W * 0.06, H * 0.38); g.lineTo(W * 0.94, H * 0.38); g.stroke();
      g.fillStyle = '#cfd9dc'; g.font = `${H * 0.052}px ${SANS}`;
      [
        'Lives among rocks 100–400 m deep in the western',
        'Indian Ocean. It drifts slowly, moving its lobed fins',
        'in alternating diagonal pairs. Each fish has its own',
        'pattern of white spots.',
        'Up to 2 m long. May live for about 100 years.',
        'Status: Critically Endangered (CR)',
      ].forEach((s, i) => g.fillText(s, W * 0.063, H * (0.475 + i * 0.09)));
    }, { emissive: 0.32, px: 1600 });
    const stand = new THREE.Group();
    plaque.position.set(0, 1.0, 0.012); plaque.rotation.x = -0.62;
    const back = new THREE.Mesh(new RoundedBoxGeometry(0.84, 0.56, 0.035, 3, 0.012), trim);
    back.position.set(0, 0.985, -0.005); back.rotation.x = -0.62; back.castShadow = true;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 24), trim); post.position.y = 0.475; post.castShadow = true;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.21, 0.02, 40), trim); foot.position.y = 0.01;
    stand.add(plaque, back, post, foot);
    stand.position.set(TANK.w / 2 + 0.42, 0, TANK.d / 2 + 0.75);
    stand.rotation.y = -0.22;
    G.add(stand);

    // ---- Exit signs ----
    for (const [x, y, z, r] of [[-9.9, 3.1, zb + 0.08, 0], [w / 2 - 0.08, 3.1, 9, -Math.PI / 2]]) {
      const s = textPanel(0.72, 0.26, (g, W, H) => {
        g.fillStyle = '#0a8f4d'; g.fillRect(0, 0, W, H);
        g.fillStyle = '#f2fff6'; g.font = `700 ${H * 0.6}px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('EXIT', W / 2, H * 0.53);
      }, { emissive: 0.9, px: 500 });
      s.position.set(x, y, z);
      s.rotation.y = r;
      G.add(s);
    }
  }
}
