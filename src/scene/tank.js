import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TANK, QUALITY } from '../config.js';
import { bakeSurface, pbrMaps } from '../textures/bake.js';
import { patchMaterial, shared } from '../render/materials.js';
import { WAVE_GLSL, CAUSTIC_TILE } from '../render/caustics.js';
import { soilHeight, noise3, mulberry } from './terrain.js';
import { caveGeometry } from './cave.js';
import { carpetMask } from './carpet.js';
import { createGravel } from './gravel.js';

const { w: W, d: D, baseY, waterTop, glassTop } = TANK;

function soilTexture(renderer) {
  return bakeSurface(renderer, {
    width: 2048, height: 2048, meters: [1.1, 1.1],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        // Baked soil granules, fine soil and leaf litter
        vec4 a = voronoi(uv*88., vec2(88.), .95);
        vec4 b = voronoi(uv*190.+.3, vec2(190.), .95);
        float n = fbm(uv*5., vec2(5.), 6), f = fbm(uv*64., vec2(64.), 4);
        float ga = sqrt(sat(1.-pow(a.x*1.55,2.))), gb = sqrt(sat(1.-pow(b.x*1.6,2.)));
        float big = step(.42, a.z + n*.35);
        float h = max(ga*.0062*(.55+.6*a.w)*big, gb*.0028);
        vec3 c1 = mix(vec3(.0150,.0072,.0034), vec3(.050,.0245,.0112), a.w);
        vec3 c2 = mix(vec3(.0110,.0054,.0026), vec3(.034,.0168,.0078), b.w);
        vec3 c = mix(c2, c1, step(gb*.0028, ga*.0062*(.55+.6*a.w)*big));
        c = mix(c, vec3(.085,.056,.032), step(.965,a.z)*big*ga);              // Light sand grains
        c *= .72 + .75*sat(.5+n) ; c *= mix(.16,1.,sat(h/.0030));
        c = mix(c, vec3(.024,.032,.009), sat(n*1.4-.15)*.45);               // A thin film of algae
        s.albedo = c; s.height = h + n*.004 + f*.0005; s.rough = .86 - .12*a.w; s.metal = 0.; s.ao = mix(.25,1.,sat(h/.0032));
      }`,
  });
}

function rockTexture(renderer) {
  return bakeSurface(renderer, {
    width: 2048, height: 2048, meters: [1.4, 1.4],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        vec2 w = vec2(fbm(uv*7.+3., vec2(7.), 4), fbm(uv*7.+19., vec2(7.), 4));
        float n = fbm(uv*4., vec2(4.), 8), fine = fbm(uv*48., vec2(48.), 5), grit = gnoise(uv*420., vec2(420.));
        // Knobbly crust: overlapping rounded bumps, large and small
        vec4 k1 = voronoi(uv*22.+w*1.6, vec2(22.), 1.), k2 = voronoi(uv*58.+w*2.4, vec2(58.), 1.), k3 = voronoi(uv*150.+w*3., vec2(150.), 1.);
        float knob = sqrt(sat(1.-k1.x*k1.x*1.7))*.0052 + sqrt(sat(1.-k2.x*k2.x*1.7))*.0030*(.4+k2.z) + sqrt(sat(1.-k3.x*k3.x*1.8))*.0013*(.3+k3.z);
        // Cracks and hollowed-out pits
        float cr = ridged(uv*5.+w*.9, vec2(5.), 5); float crack = smoothstep(.83,.93,cr);
        float cr2 = smoothstep(.80,.92,ridged(uv*13.+w*1.4, vec2(13.), 4))*.6;
        float pz = smoothstep(-.12,.28,fbm(uv*3.+5., vec2(3.), 4));
        float pit = smoothstep(.36,.10,k2.x)*step(.58,k2.w)*pz + smoothstep(.36,.08,k3.x)*step(.55,k3.w)*.6;
        float cav = sat(crack+cr2*.7+pit*.8 + smoothstep(.16,.0,k1.y)*.45 + smoothstep(.12,.0,k2.y)*.30);
        float h = n*.020 + knob + fine*.0030 + grit*.00045 - crack*.0100 - cr2*.0045 - pit*.0048;
        // Color: a mottle of gray, black and brown. Raised areas are lighter, hollows darker
        vec3 c = mix(vec3(.022,.021,.021), vec3(.120,.110,.098), sat(.46+n*.85+fine*.75));
        c = mix(c, vec3(.118,.070,.040), smoothstep(.05,.34,fbm(uv*6.+9., vec2(6.), 6))*.60);
        c = mix(c, vec3(.045,.052,.034), smoothstep(.08,.36,fbm(uv*8.+41., vec2(8.), 5))*.55);
        c *= .62 + 85.*knob*.9 + .35*fine + .22*grit;
        // Encrusting life: ochre sponges, pale purple coralline algae and white barnacle-like dots
        float sp = gnoise(uv*150., vec2(150.));
        float o1 = smoothstep(.20,.30,fbm(uv*9.+31., vec2(9.), 6)+sp*.07), o2 = smoothstep(.18,.29,fbm(uv*11.+57., vec2(11.), 6)+sp*.07);
        c = mix(c, vec3(.165,.112,.034)*(.65+.8*k3.z+.4*sp), o1*.72); c = mix(c, vec3(.140,.082,.112)*(.70+.7*k3.w+.4*sp), o2*.62);
        float bar = smoothstep(.34,.14,k2.x)*step(.80,k2.z)*smoothstep(.02,.28,fbm(uv*4.+77., vec2(4.), 4));
        c = mix(c, vec3(.27,.255,.225)*(.8+.5*grit), bar*.65);
        c *= 1.-.72*cav;
        s.albedo = c; s.height = h + (o1+o2)*.0022*(1.+sp) + bar*.0022;
        s.rough = .84 + fine*.18 - .10*o1; s.metal = 0.; s.ao = (1.-.70*cav)*mix(.70,1.,sat(knob*150.));
      }`,
  });
}

function woodTexture(renderer) {
  return bakeSurface(renderer, {
    width: 1024, height: 2048, meters: [0.45, 1.0],
    glsl: /* glsl */ `
      void surface(vec2 uv, inout Surf s){
        float w = fbm(uv*vec2(4.,3.), vec2(4.,3.), 4);
        float g = ridged(vec2(uv.x*22. + w*3., uv.y*3.), vec2(22.,3.), 5);
        float f = gnoise(vec2(uv.x*150.+w*8., uv.y*9.), vec2(150.,9.));
        float crack = smoothstep(.82,.94,ridged(vec2(uv.x*9.+w*2., uv.y*2.), vec2(9.,2.), 3));
        vec3 c = mix(vec3(.024,.0135,.0075), vec3(.098,.057,.031), sat(g*.8+w*.6));
        c *= (.85+.25*f)*(1.-.75*crack);
        c = mix(c, vec3(.045,.070,.020), smoothstep(.1,.5,fbm(uv*7., vec2(7.), 4))*.5);
        s.albedo = c; s.height = g*.006 + f*.0004 - crack*.006 + w*.006; s.rough = .74+.12*f; s.metal = 0.; s.ao = mix(.5,1.,sat(g*1.2))*(1.-.5*crack);
      }`,
  });
}

/**
 * Dirt on the glass. One tile = 2.6 m.
 * R: limescale (rings and drips), G: wipe marks, B: fingerprints, skin oil and dust, A: algae density
 */
export function bakeGlassDirt(renderer) {
  return bakeSurface(renderer, {
    width: 2048, height: 2048, meters: [2.6, 2.6],
    glsl: /* glsl */ `
      float ringSpots(vec2 p, float per, float dens){
        vec2 i = floor(p); float m = 0.;
        for(int y=-1;y<=N(1);y++) for(int x=-1;x<=N(1);x++){
          vec2 g = i+vec2(x,y); vec2 h = hash2(wrapP(g, vec2(per))); vec2 h2 = hash2(wrapP(g, vec2(per))+77.);
          float rad = mix(.10,.42,h2.x*h2.x);
          vec2 d = p-(g+.5+(h-.5)*.8); d.y *= .88;
          float r = length(d)*(1.+.10*sin(atan(d.y,d.x)*3.+h.x*20.));
          m = max(m, step(1.-dens,h2.y)*(gauss(r-rad,.022+.02*h.y) + .30*smoothstep(rad,rad*.3,r)));
        }
        return m;
      }
      void surface(vec2 uv, inout Surf s){
        float n = fbm(uv*5., vec2(5.), 5), n2 = fbm(uv*11.+4., vec2(11.), 5);
        float rings = ringSpots(uv*vec2(58.), 58., .26)*sat(.35+n*1.6) + ringSpots(uv*130., 130., .26)*.55*sat(.3+n2*1.8);
        // Drip marks from water droplets
        vec2 q = vec2(uv.x*70., uv.y*3.); float col = floor(q.x);
        vec2 h = hash2(vec2(mod(col,70.),3.));
        float dx = fract(q.x)-.5 + .22*gnoise(vec2(uv.y*18.,col), vec2(18.,0.));
        float drip = step(.80,h.x)*gauss(dx,.09)*smoothstep(.95,.5,fract(q.y*.333+h.y))*smoothstep(.0,.1,fract(q.y*.333+h.y));
        // Large arcs left by a cloth
        float wipe = 0.;
        for(int k=0;k<N(4);k++){
          vec2 c = hash2(vec2(k,41.)); vec2 d = uv-c; d -= floor(d+.5);
          float r = length(d), band = gauss(r-(.20+.13*c.x),.085);
          float st = fbm(vec2(r*190., atan(d.y,d.x)*1.6+float(k)*9.), vec2(0.), 4);
          wipe += band*smoothstep(-.05,.5,st)*smoothstep(.5,.35,r);
        }
        // Fingerprints (fine whorled lines) and skin oil
        float fp = 0., grease = 0.;
        for(int k=0;k<N(26);k++){
          vec2 c = hash2(vec2(k,87.)), c2 = hash2(vec2(k,133.)); c.y = .18+.42*c.y;
          vec2 d = uv-c; d -= floor(d+.5); d *= 2.6;               // m
          float a = c2.x*3.; d = mat2(cos(a),sin(a),-sin(a),cos(a))*d; d.y *= .74;
          float r = length(d), msk = smoothstep(.0105,.0065,r);
          float ln = sin((r + .0016*gnoise(d*260.+float(k),vec2(0.)))*6.2831/.00095);
          fp = max(fp, msk*(.42+.58*smoothstep(-.2,.6,ln))*(.35+.65*c2.y));
          grease += gauss(length(d*vec2(.7,1.)),.05)*.16*c2.y;
        }
        float dust = smoothstep(.50,.75,gnoise(uv*520.,vec2(520.)))*sat(.4+n2);
        s.albedo = vec3(sat(rings*.75 + drip*.32), sat(wipe*.5), sat(fp + grease*sat(.5+n2) + dust*.30));
        s.alpha = sat(.5 + n*.9 + n2*.45);
      }`,
  });
}

function makeRock(seed, sx, sy, sz, detail = 34) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 1, a = 0.42, f = 1.15;
    for (let o = 0; o < 5; o++) {
      const n = noise3(v.x * f + seed, v.y * f + seed * 1.7, v.z * f - seed);
      r += a * (o < 2 ? n : 0.45 - Math.abs(n) * 1.5) * (o < 2 ? 1 : 0.55);
      a *= 0.5; f *= 2.1;
    }
    // Flat, joint-like fracture faces
    const cut = Math.max(Math.abs(v.x * 0.9 + v.y * 0.3), Math.abs(v.z * 0.95 - v.y * 0.25), Math.abs(v.y));
    r *= THREE.MathUtils.lerp(1, 0.86 / cut, 0.42);
    p.setXYZ(i, v.x * r * sx, v.y * r * sy, v.z * r * sz);
  }
  g.computeVertexNormals();
  return g;
}

function sweep(points, r0, r1, seed) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const NS = 90, NR = 28, fr = curve.computeFrenetFrames(NS, false), len = curve.getLength();
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NS; i++) {
    const t = i / NS, c = curve.getPointAt(t), N = fr.normals[i], B = fr.binormals[i];
    for (let j = 0; j <= NR; j++) {
      const a = ((j % NR) / NR) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let r = THREE.MathUtils.lerp(r0, r1, Math.pow(t, 0.85)) * (1 + 0.42 * noise3(ca * 1.3 + seed, sa * 1.3, t * len * 3.2) + 0.2 * noise3(ca * 3 + seed, sa * 3, t * len * 6));
      if (t > 0.97) r *= Math.sqrt(Math.max(0, 1 - ((t - 0.97) / 0.03) ** 2));
      pos.push(c.x + (N.x * ca + B.x * sa) * r, c.y + (N.y * ca + B.y * sa) * r, c.z + (N.z * ca + B.z * sa) * r);
      uv.push(j / NR, t * len);
    }
  }
  const w = NR + 1;
  for (let i = 0; i < NS; i++) for (let j = 0; j < NR; j++) { const a = i * w + j; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class Tank {
  constructor(renderer, envMap) {
    this.group = new THREE.Group();
    const add = (geo, mat, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    const R = mulberry(21);

    // ---- Soil ----
    const soil = soilTexture(renderer);
    const soilMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(soil), envMap, normalScale: new THREE.Vector2(1.3, 1.3), side: THREE.DoubleSide }));
    const nx = 400, nz = 220, iw = W - 0.03, id = D - 0.03;
    const top = new THREE.PlaneGeometry(iw, id, nx, nz).rotateX(-Math.PI / 2);
    {
      const p = top.attributes.position, u = top.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        p.setY(i, soilHeight(p.getX(i), p.getZ(i)));
        u.setXY(i, p.getX(i) / 1.1, p.getZ(i) / 1.1);
      }
      top.computeVertexNormals();
      // Under the carpet plants, runners and litter turn the soil a dark greenish brown
      const col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const k = carpetMask(p.getX(i), p.getZ(i)) * 0.85;
        col.set([1 - 0.62 * k, 1 - 0.2 * k, 1 - 0.55 * k], i * 3);
      }
      top.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const topMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(soil), envMap, normalScale: new THREE.Vector2(1.3, 1.3), vertexColors: true }));
    add(top, topMat);
    const skirt = (ax, az, bx, bz) => {
      const n = 120, pos = [], uv = [], ix = [], L = Math.hypot(bx - ax, bz - az);
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, h = soilHeight(x, z);
        pos.push(x, baseY, z, x, h, z);
        uv.push((t * L) / 1.1, 0, (t * L) / 1.1, (h - baseY) / 1.1);
        if (i < n) ix.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(ix);
      g.computeVertexNormals();
      return g;
    };
    const X = iw / 2, Z = id / 2;
    add(mergeGeometries([skirt(-X, Z, X, Z), skirt(X, Z, X, -Z), skirt(X, -Z, -X, -Z), skirt(-X, -Z, -X, Z)]), soilMat, false);

    // ---- Rocks ----
    const rockTex = rockTexture(renderer);
    this.rockTex = rockTex;
    const rockMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(rockTex), envMap, normalScale: new THREE.Vector2(1.0, 1.0) }), { triplanar: { scale: 0.72, moss: 0.45, detail: 3.7 } });
    const cave = add(caveGeometry(QUALITY.cave), rockMat).geometry; // The coelacanth's hiding place
    const rocks = [
      [2.75, -1.6, 0.55, 0.48, 0.38, 5.2], [3.4, -1.15, 0.34, 0.32, 0.3, 6.6], [1.55, -1.75, 0.34, 0.24, 0.26, 7.7],
      [-3.45, -1.5, 0.36, 0.42, 0.34, 3.1], [-3.35, 0.35, 0.26, 0.18, 0.22, 4.4], [-2.2, 0.75, 0.2, 0.13, 0.17, 8.3], [0.95, 0.15, 0.24, 0.16, 0.2, 9.1],
      [2.6, 0.6, 0.2, 0.12, 0.16, 10.4], [-0.75, 1.15, 0.13, 0.08, 0.11, 11.5], [1.6, 1.3, 0.12, 0.08, 0.1, 12.2],
    ];
    const surfaces = [{ geo: cave, matrix: new THREE.Matrix4(), count: cave.attributes.position.count }];
    for (const [x, z, a, b, c, s] of rocks) {
      const m = add(makeRock(s, a, b, c, a > 0.25 ? 40 : 22), rockMat);
      m.position.set(x, soilHeight(x, z) + b * 0.38, z);
      m.rotation.set((R() - 0.5) * 0.4, R() * 6.28, (R() - 0.5) * 0.4);
      m.updateMatrix();
      surfaces.push({ geo: m.geometry, matrix: m.matrix, count: 9000 * a * a });
    }

    // ---- Gravel (individual 3D stones of different sizes, shapes and colors) ----
    this.group.add(createGravel(envMap, rockTex, rocks, surfaces));

    // ---- Driftwood ----
    const woodMat = patchMaterial(new THREE.MeshStandardMaterial({ ...pbrMaps(woodTexture(renderer)), envMap, normalScale: new THREE.Vector2(1.3, 1.3) }));
    const y0 = soilHeight(2.9, -1.5);
    const wood = add(mergeGeometries([
      sweep([[3.65, y0 - 0.12, -1.7], [3.1, y0 + 0.24, -1.6], [2.5, y0 + 0.44, -1.62], [1.95, y0 + 0.6, -1.75], [1.5, y0 + 0.9, -1.85]], 0.13, 0.026, 1.2),
      sweep([[2.65, y0 + 0.38, -1.6], [2.42, y0 + 0.76, -1.78], [2.3, y0 + 1.15, -1.92], [2.08, y0 + 1.5, -1.95]], 0.062, 0.014, 3.4),
      sweep([[2.2, y0 + 0.5, -1.66], [1.85, y0 + 0.36, -1.3], [1.5, y0 + 0.22, -0.95], [1.28, y0 + 0.02, -0.8]], 0.05, 0.014, 5.8),
      sweep([[3.2, y0 + 0.2, -1.62], [3.35, y0 + 0.55, -1.45], [3.55, y0 + 0.9, -1.42]], 0.055, 0.012, 7.1),
    ]), woodMat).geometry;
    this.growOn = { cave, wood }; // Surfaces where moss can grow

    // ---- Plinth and frame ----
    const steel = new THREE.MeshStandardMaterial({ color: 0x2b2f34, metalness: 0.75, roughness: 0.5 });
    const base = new THREE.MeshStandardMaterial({ color: 0x23262b, metalness: 0.1, roughness: 0.5 });
    const box = (w, h, d, x, y, z, m, cast = true) => {
      const b = add(new THREE.BoxGeometry(w, h, d), m, cast);
      b.position.set(x, y, z);
      return b;
    };
    box(W + 0.1, baseY - 0.12, D + 0.1, 0, (baseY - 0.12) / 2 + 0.06, 0, base);
    box(W - 0.1, 0.07, D - 0.1, 0, 0.035, 0, base);
    box(W + 0.16, 0.07, D + 0.16, 0, baseY - 0.035, 0, steel);
    for (const s of [1, -1]) {
      box(W + 0.12, 0.05, 0.05, 0, glassTop, s * (D / 2 + 0.03), steel);
      box(0.05, 0.05, D + 0.12, s * (W / 2 + 0.03), glassTop, 0, steel);
    }
    // Glass joints: the thickness of the glass gives them a greenish tint
    const edge = new THREE.MeshPhysicalMaterial({ color: 0x1d4a42, roughness: 0.12, metalness: 0, emissive: 0x04140f, transparent: true, opacity: 0.62 });
    for (const sx of [1, -1]) for (const sz of [1, -1]) box(0.028, glassTop - baseY, 0.028, sx * (W / 2 + 0.014), (glassTop + baseY) / 2, sz * (D / 2 + 0.014), edge, false);

    // ---- Water surface (seen from below, total internal reflection turns it into a mirror) ----
    this.surfaceUniforms = { tMirror: { value: null }, uMirrorOn: { value: 0 }, uMirrorVP: { value: new THREE.Matrix4() }, uTime: shared.aqTime };
    const surf = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: this.surfaceUniforms,
        vertexShader: 'varying vec3 vW; void main(){ vW = (modelMatrix*vec4(position,1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vW,1.); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D tMirror; uniform float uMirrorOn, uTime; uniform mat4 uMirrorVP; varying vec3 vW;
          ${WAVE_GLSL}
          void main(){
            vec3 w = aqWaves(vW.xz/${CAUSTIC_TILE.toFixed(2)}, uTime);
            vec3 v = normalize(vW - cameraPosition);
            vec3 n = normalize(vec3(-w.y, 1., -w.z));
            float cosT = abs(dot(v, n));
            // Snell's window from water to air. Shallower than the critical angle means total reflection
            float R = 1. - smoothstep(.66, .80, cosT)*.93;
            vec4 mc = uMirrorVP*vec4(vW,1.); vec2 suv = mc.xy/mc.w*.5+.5;
            vec2 o = n.xz * vec2(.15, .24) * (.3 + .7*smoothstep(.0,.25,cosT));
            vec3 m = texture2D(tMirror, clamp(suv + o, .002, .998)).rgb;
            vec3 sky = vec3(.05,.10,.13);
            gl_FragColor = vec4(mix(sky, mix(vec3(.02,.06,.08), m*vec3(.93,.98,1.), uMirrorOn), R), 1.);
          }`,
      })
    );
    surf.position.y = waterTop;
    this.surface = surf;
    this.group.add(surf);

    this.buildParticles(R);
    this.buildBubbles(R);
  }

  // Fine particles drifting in the water (marine snow)
  buildParticles(R) {
    const n = 2400, p = new Float32Array(n * 3), s = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      p.set([(R() - 0.5) * W * 0.98, R(), (R() - 0.5) * D * 0.98], i * 3);
      s.set([0.35 + Math.pow(R(), 3) * 1.5, R() * 100], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aS', new THREE.BufferAttribute(s, 2));
    this.particleUniforms = {
      uTime: shared.aqTime, uH: { value: 1 },
      uLPos: { value: [] }, uLDir: { value: [] }, uLCone: { value: [] },
    };
    const m = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.particleUniforms,
      vertexShader: /* glsl */ `
        attribute vec2 aS; uniform float uTime, uH; varying float vI;
        uniform vec3 uLPos[4]; uniform vec3 uLDir[4]; uniform vec4 uLCone[4];
        void main(){
          vec3 p = position;
          float H = ${(waterTop - baseY - 0.25).toFixed(3)};
          p.y = ${(baseY + 0.22).toFixed(3)} + H*fract(p.y - uTime*.0016*(1.+aS.x));
          p.x += .10*sin(uTime*.13 + aS.y) + .05*sin(uTime*.31 + aS.y*2.3);
          p.z += .08*cos(uTime*.11 + aS.y*1.7);
          p.x = clamp(p.x, ${(-W / 2 + 0.03).toFixed(3)}, ${(W / 2 - 0.03).toFixed(3)}); p.z = clamp(p.z, ${(-D / 2 + 0.03).toFixed(3)}, ${(D / 2 - 0.03).toFixed(3)});
          float I = .05;
          for(int i=0;i<4;i++){ vec3 l = p-uLPos[i]; float d = length(l); I += uLCone[i].z*smoothstep(uLCone[i].x,uLCone[i].y,dot(l/d,uLDir[i]))/(d*d); }
          vec4 mv = viewMatrix*vec4(p,1.);
          gl_Position = projectionMatrix*mv;
          float sz = aS.x*.0034*uH/(-mv.z);
          gl_PointSize = max(sz, 1.3); vI = I*min(1., sz*sz/1.7)*(.6+.4*sin(uTime*.9+aS.y*5.));
        }`,
      fragmentShader: /* glsl */ `varying float vI; void main(){ float r = length(gl_PointCoord*2.-1.); gl_FragColor = vec4(vec3(.75,.95,1.)*vI*.11*smoothstep(1.,.1,r), 1.); }`,
    }));
    m.frustumCulled = false;
    this.particles = m;
    this.group.add(m);
  }

  // Bubbles rising from an air stone in the corner
  buildBubbles(R) {
    const n = 110, g = new THREE.InstancedBufferGeometry().copy(new THREE.IcosahedronGeometry(1, 2));
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([R(), 0.0022 + Math.pow(R(), 2) * 0.0065, R() * 100, 0.75 + R() * 0.5], i * 4);
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    const bx = 3.65, bz = -1.95, y0 = soilHeight(bx, bz) + 0.03;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: shared.aqTime },
      vertexShader: /* glsl */ `
        attribute vec4 aB; uniform float uTime; varying vec3 vN, vV;
        void main(){
          float k = fract(aB.x + uTime*.105*aB.w), y = k*${(waterTop - y0).toFixed(3)};
          vec3 c = vec3(${bx.toFixed(2)}, ${y0.toFixed(3)} + y, ${bz.toFixed(2)});
          float s = .012 + .055*k;
          c.x += s*(sin(aB.z*9.) + .5*sin(uTime*5.+aB.z+k*30.)); c.z += s*(cos(aB.z*7.) + .5*cos(uTime*4.3+aB.z+k*26.));
          vec3 sq = vec3(1.12,.82,1.12);
          vec4 mv = viewMatrix*vec4(c + position*aB.y*(.8+.5*k)*sq, 1.);
          vN = normalize(mat3(viewMatrix)*(normal/sq)); vV = -mv.xyz; gl_Position = projectionMatrix*mv;
        }`,
      fragmentShader: /* glsl */ `varying vec3 vN, vV; void main(){
        float f = 1.-saturate(dot(normalize(vN), normalize(vV)));
        float up = vN.y*.5+.5; vec3 c = vec3(.45,.75,.85)*(pow(f,2.2)*.42 + smoothstep(.93,.99,up)*.7) + .010;
        gl_FragColor = vec4(c, .06 + .55*pow(f,1.6) + smoothstep(.93,.99,up)*.4); }`.replace('saturate(', 'clamp(').replace('normalize(vV)))', 'normalize(vV)), 0., 1.)'),
    }));
    m.frustumCulled = false;
    this.bubbles = m;
    this.group.add(m);
  }
}
export { rockTexture };
