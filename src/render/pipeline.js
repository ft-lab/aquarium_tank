import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { QUALITY, TANK, HALL } from '../config.js';
import { WATER_GLSL } from './caustics.js';
import { shared } from './materials.js';

const VERT = 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const pass = (uniforms, fragmentShader, defines = {}) =>
  new FullScreenQuad(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms, defines, vertexShader: VERT, fragmentShader: `precision highp float; precision highp sampler2DShadow; in vec2 vUv; layout(location=0) out vec4 o;\n${fragmentShader}`, depthTest: false, depthWrite: false, blending: THREE.NoBlending }));

const RECON = /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uPInv, uCamW;
vec3 viewPos(vec2 uv){ vec4 p = uPInv*vec4(vec3(uv, textureLod(tDepth, uv, 0.).r)*2.-1., 1.); return p.xyz/p.w; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
`;

const LIGHT_GLSL = /* glsl */ `
uniform vec3 uLPos[4], uLDir[4], uLCol[4]; uniform vec2 uLCone[4];
vec3 coneLight(int i, vec3 p, out vec3 n){
  vec3 d = p-uLPos[i]; float r2 = max(dot(d,d), .05); n = normalize(d);
  return uLCol[i] * (smoothstep(uLCone[i].x, uLCone[i].y, dot(n,uLDir[i])) / r2);
}`;

const SIGMA_V = 'const vec3 SIG = vec3(.135,.068,.056);';

// ---- Light scattered in the water (and by dust in the air). Integrates the four shadow maps and the caustics along each ray ----
const VOLUME = /* glsl */ `
${RECON}${WATER_GLSL}${LIGHT_GLSL}${SIGMA_V}
uniform mat4 uLMat[4]; uniform sampler2DShadow uS0, uS1, uS2, uS3; uniform float uTime, uAir; uniform int uSteps;
float hg(float c, float g){ float g2 = g*g; return .0796*(1.-g2)/pow(max(1.+g2-2.*g*c, 1e-3), 1.5); }
vec3 lit(vec3 p, vec3 rd, bool water){
  vec3 a = vec3(0.), n;
  ${[0, 1, 2, 3].map((i) => `{ vec3 c = coneLight(${i}, p, n);
    if(c.g > 1e-4){ vec4 q = uLMat[${i}]*vec4(p,1.); q.xyz /= q.w;
      float s = textureLod(uS${i}, vec3(q.xy, q.z-.0006), 0.);
      if(s > 0.) a += c*s*(.35*.0796 + .65*hg(dot(n,-rd), .45))*(water ? aqWaterLight(p, uLPos[${i}]) : vec3(1.)); } }`).join('\n')}
  return a;
}
void main(){
  vec3 vp = viewPos(vUv); vec3 ro = uCamW[3].xyz, wp = (uCamW*vec4(vp,1.)).xyz;
  vec3 rd = wp-ro; float dist = length(rd); rd /= dist;
  float j = ign(gl_FragCoord.xy + 5.588*mod(floor(uTime*60.), 8.));
  vec3 L = vec3(0.);
  vec2 h = aqBox(ro, rd, AQ_MIN, AQ_MAX); float t0 = max(h.x,0.), t1 = min(h.y, dist);
  if(t1 > t0){
    float dt = (t1-t0)/float(uSteps);
    for(int i=0;i<uSteps;i++){ float t = t0+(float(i)+j)*dt; vec3 p = ro+rd*t;
      L += lit(p, rd, true)*exp(-SIG*(t-t0))*dt*vec3(.0145,.021,.0235); }
    // Approximation of multiple scattering: brighter blue-green near the surface
    float y = clamp((ro.y+rd.y*(t0+t1)*.5 - AQ_MIN.y)/(AQ_MAX.y-AQ_MIN.y), 0., 1.);
    L += (1.-exp(-SIG*(t1-t0)))*mix(vec3(.0035,.014,.019), vec3(.011,.052,.070), y*y);
  }
  if(uAir > 0.){
    vec2 g = aqBox(ro, rd, vec3(-4.9,${(TANK.waterTop + 0.01).toFixed(3)},-3.), vec3(4.9,6.02,4.)); float a0 = max(g.x,0.), a1 = min(g.y,dist);
    if(a1 > a0){ float dt = (a1-a0)/12.; for(int i=0;i<12;i++) L += lit(ro+rd*(a0+(float(i)+j)*dt), rd, false)*dt*.0065*uAir; }
  }
  o = vec4(L, dist);
}`;

// ---- Composite: AO -> water absorption -> scattered light -> glass (dirt and reflections) ----
const COMPOSITE = /* glsl */ `
${RECON}${WATER_GLSL}${LIGHT_GLSL}${SIGMA_V}
uniform sampler2D tColor, tAO, tVol, tDirt; uniform samplerCube tHall; uniform vec2 uVolTexel; uniform float uAOOn, uGlass, uTime;
vec3 volume(vec2 uv, float dist){
  vec2 f = uv/uVolTexel-.5, b = floor(f); f -= b; vec3 c = vec3(0.); float w = 0.;
  for(int y=0;y<2;y++) for(int x=0;x<2;x++){ vec2 g = vec2(x,y); vec4 s = textureLod(tVol, (b+g+.5)*uVolTexel, 0.);
    float k = mix(1.-f.x,f.x,g.x)*mix(1.-f.y,f.y,g.y)/(1e-3+abs(s.a-dist)/dist) + 1e-5; c += s.rgb*k; w += k; }
  return c/w;
}
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
const vec3 GMAX = vec3(AQ_MAX.x, ${TANK.glassTop.toFixed(3)}, AQ_MAX.z);
// Dirt on the glass. x: white marks (limescale, wipe marks, fingerprints), y: algae
vec2 dirtAt(vec3 p, vec3 n, float side){
  vec2 m = abs(n.z) > .5 ? p.xy : p.zy; m.x += side*1.37 + n.x*.7;
  vec4 d = texture(tDirt, m/2.6); vec4 d2 = texture(tDirt, m/2.6*.37 + .31);
  float edge = abs(n.z) > .5 ? AQ_MAX.x-abs(p.x) : AQ_MAX.z-abs(p.z);
  float low = p.y-AQ_MIN.y, wl = p.y-AQ_MAX.y;
  float band = exp(-abs(wl)*38.)*1.5 + smoothstep(0.,.02,wl)*exp(-wl*9.)*.75;      // Limescale that collects at the waterline
  float white = d.r*(.30+.95*smoothstep(.25,.75,d2.a) + band*1.1) + d.g*.42*(.4+.6*d2.a) + d.b*.60*smoothstep(2.6,1.9,p.y) + band*(.25+.55*d.a)*.5 + .035*d2.a;
  float corner = exp(-edge*7.)*.85 + exp(-max(low-.16,0.)*4.2)*.75 + exp(-abs(wl+.025)*22.)*.7;
  float algae = smoothstep(.40,.95,d.a*.72+corner*.62)*min(corner*1.7,1.);
  return vec2(white, algae)*(p.y > GMAX.y-.02 ? 0. : 1.);
}
void main(){
  vec3 vp = viewPos(vUv); vec3 ro = uCamW[3].xyz, wp = (uCamW*vec4(vp,1.)).xyz;
  vec3 rd = wp-ro; float dist = length(rd); rd /= dist;
  vec3 c = min(textureLod(tColor, vUv, 0.).rgb, vec3(9.));
  // SSAO: weaker under strong direct light, stronger where indirect light dominates
  float ao = mix(1., textureLod(tAO, vUv, 0.).r, uAOOn);
  float l = luma(c); ao = mix(ao, 1., smoothstep(.25, 1.6, l)*.55);
  vec3 alb = clamp(c/(l+.02)*.35, 0., .8);
  c *= max(vec3(ao), ((ao*(2.04*alb-.33) + (-4.8*alb+.64))*ao + (2.76*alb+.69))*ao);

  vec3 vol = volume(vUv, dist);
  vec2 h = aqBox(ro, rd, AQ_MIN, AQ_MAX); float t0 = max(h.x,0.), len = max(0., min(h.y,dist)-t0);
  vec2 g = aqBox(ro, rd, AQ_MIN, GMAX);
  bool through = uGlass > 0. && g.y > g.x && g.x > 0. && g.x < dist-.002;
  if(through && g.y < dist-.01){ // Far pane of glass
    vec3 p = ro+rd*g.y; vec3 a = abs(p)/GMAX; vec3 n = a.x > a.z ? vec3(sign(p.x),0.,0.) : vec3(0.,0.,sign(p.z));
    vec2 d = dirtAt(p, n, 2.); c = c*.86*(1.-d.y*.6) + d.x*vol*.55 + d.y*vec3(.010,.018,.006);
  }
  c = c*exp(-SIG*len) + vol;
  if(through){
    vec3 p = ro+rd*g.x; vec3 e = min(abs(p-AQ_MIN), abs(p-GMAX));
    vec3 n = e.x < e.z ? vec3(sign(p.x),0.,0.) : vec3(0.,0.,sign(p.z));
    if(e.y < min(e.x,e.z)) n = vec3(0.,sign(p.y-2.),0.);
    if(abs(n.y) < .5){
      vec2 d = dirtAt(p, n, 0.);
      vec3 E = vec3(0.), ln; for(int i=0;i<4;i++) E += coneLight(i, p, ln)*(.4+.6*pow(max(dot(ln,-rd),0.),2.));
      // Dirt glows white when lit from behind (forward scattering) and is almost invisible in the dark
      vec3 back = vol*1.25 + min(c, vec3(1.2))*.16 + E*.0042 + vec3(.0016,.0019,.0022);
      c *= 1.-min(d.x*.14,.35);
      c = mix(c, c*vec3(.42,.52,.24), min(d.y*.75,.85));
      c += d.x*back*.80 + d.y*(back*vec3(.34,.44,.14) + vec3(.0010,.0016,.0005));
      // Reflection of the exhibition room, blurred where the glass is dirty
      vec3 r = reflect(rd, n); float cosT = max(dot(-rd,n), 0.);
      float F = min(1., (.04+.96*pow(1.-cosT,5.))*1.85);
      vec3 hb = vec3(${(HALL.w / 2).toFixed(2)}, ${HALL.h.toFixed(2)}, ${(HALL.d / 2).toFixed(2)}), hc = vec3(0.,0.,${HALL.z.toFixed(2)});
      vec2 q = aqBox(p, r, hc-vec3(hb.x,0.,hb.z), hc+hb);
      vec3 rc = textureLod(tHall, (p+r*q.y-vec3(0.,1.7,0.))*vec3(-1.,1.,1.), .4+d.x*3.).rgb;
      c = c*vec3(.95,.985,.97)*(1.-F) + rc*F;
    }
  }
  o = vec4(max(c, 0.), dist);
}`;

// ---- SSAO (based on Scalable Ambient Obscurance) ----
const SSAO = /* glsl */ `
${RECON}
uniform vec2 uTexel; uniform float uProj, uRadius;
void main(){
  vec3 P = viewPos(vUv);
  vec3 r = viewPos(vUv+vec2(uTexel.x,0.))-P, l = P-viewPos(vUv-vec2(uTexel.x,0.)), u = viewPos(vUv+vec2(0.,uTexel.y))-P, d = P-viewPos(vUv-vec2(0.,uTexel.y));
  vec3 N = normalize(cross(abs(r.z)<abs(l.z)?r:l, abs(u.z)<abs(d.z)?u:d));
  float R = uRadius*uProj/(-P.z), a0 = ign(gl_FragCoord.xy)*6.2831, sum = 0.; R = min(R, .14);
  for(int i=0;i<SAMPLES;i++){
    float k = (float(i)+.5)/float(SAMPLES), a = a0 + k*6.2831*7.;
    vec3 v = viewPos(vUv + R*k*vec2(cos(a)*uTexel.x/uTexel.y, sin(a)))-P;
    float vv = dot(v,v), vn = dot(v,N) - .004*(-P.z)*.35;
    float f = max(uRadius*uRadius-vv, 0.);
    sum += f*f*f*max(vn/(.0008+vv), 0.);
  }
  float A = max(0., 1.-sum*5.*.95/(pow(uRadius,6.)*float(SAMPLES))*uRadius);
  o = vec4(mix(.34, 1., A), -P.z, 0., 1.); // Set a floor so the area just behind the thin fins does not turn pure black
}`;
const BLUR = /* glsl */ `
uniform sampler2D tAO; uniform vec2 uDir;
void main(){ vec2 c = textureLod(tAO,vUv,0.).rg; float s = c.r, w = 1.;
  for(int i=-4;i<=4;i++){ if(i==0) continue; vec2 t = textureLod(tAO, vUv+uDir*float(i),0.).rg;
    float k = exp(-float(i*i)/9.)*max(0.,1.-abs(t.g-c.g)*22./c.g*1.); s += t.r*k; w += k; }
  o = vec4(s/w, c.g, 0., 1.); }`;
const VOLBLUR = /* glsl */ `
uniform sampler2D tVol; uniform vec2 uDir;
void main(){ vec4 c = textureLod(tVol,vUv,0.); vec3 s = c.rgb; float w = 1.;
  for(int i=-3;i<=3;i++){ if(i==0) continue; vec4 t = textureLod(tVol, vUv+uDir*float(i),0.);
    float k = exp(-float(i*i)/5.)*exp(-abs(t.a-c.a)*3.); s += t.rgb*k; w += k; }
  o = vec4(s/w, c.a); }`;

// ---- Depth of field (golden-angle spiral gather) ----
const DOF = /* glsl */ `
uniform sampler2D tColor; uniform vec2 uTexel; uniform float uFocus, uScale, uMax;
float coc(float z){ return clamp(abs(1./uFocus-1./z)*uScale, 0., uMax); }
void main(){
  vec4 c = textureLod(tColor,vUv,0.); float cc = coc(c.a), tot = 1.; vec3 s = c.rgb; float ang = 0.;
  for(int i=1;i<=TAPS;i++){ ang += 2.39996323; float r = uMax*sqrt(float(i)/float(TAPS));
    vec4 t = textureLod(tColor, vUv+vec2(cos(ang),sin(ang))*uTexel*r, 0.); t.rgb = min(t.rgb, vec3(3.)); float sc = coc(t.a);
    if(t.a > c.a) sc = min(sc, cc*2.);
    float m = smoothstep(r-.8, r+.8, sc); s += mix(s/tot, t.rgb, m); tot += 1.; }
  o = vec4(s/tot, c.a); }`;

const FINAL = /* glsl */ `
uniform sampler2D tColor; uniform float uTime, uFade; uniform vec2 uTexel;
#include <tonemapping_pars_fragment>
float h(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  vec2 d = vUv-.5; float r2 = dot(d,d);
  vec2 ca = d*r2*.0042;
  vec3 c = vec3(textureLod(tColor,vUv+ca,0.).r, textureLod(tColor,vUv,0.).g, textureLod(tColor,vUv-ca,0.).b);
  c *= mix(1.08, .64, smoothstep(.10,.62,r2*1.35));
  c = AgXToneMapping(c);
  // AgX looks slightly flat, so deepen the shadows and restore a little saturation
  c = pow(max(c,0.), vec3(1.16)); float l = dot(c, vec3(.2126,.7152,.0722));
  c = max(mix(vec3(l), c, 1.22), 0.);
  c = mix(12.92*c, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c));
  float g = h(gl_FragCoord.xy + fract(uTime*7.13)*611.) + h(gl_FragCoord.xy + fract(uTime*3.77)*937.) - 1.;
  c += g*mix(.022,.007,l);
  o = vec4(c*uFade, 1.); }`;

export class Pipeline {
  constructor({ renderer, scene, camera, lights, tank, museum, dirt, hallCube }) {
    Object.assign(this, { renderer, scene, camera, lights, tank, museum });
    this.focus = 6;
    this.scale = 1;
    const HF = THREE.HalfFloatType;
    const rt = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: HF, depthBuffer: false, ...o });
    const depthRT = (samples) => rt({ depthBuffer: true, samples, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.main = depthRT(QUALITY.msaa);
    const mirror = () => ({ raw: depthRT(0), vol: rt(), out: rt({ generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }) });
    this.mFloor = mirror();
    this.mSurf = mirror();
    this.ao = [rt(), rt()];
    this.vol = [rt(), rt()];
    this.comp = rt();
    this.dof = rt();
    this.mirrorCam = new THREE.PerspectiveCamera();
    this.mirrorCam.matrixAutoUpdate = this.mirrorCam.matrixWorldAutoUpdate = false;

    const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
    this.white = white;

    const L = lights.tank;
    this.L = {
      uLPos: { value: L.map((l) => l.position.clone()) },
      uLDir: { value: L.map((l) => l.target.position.clone().sub(l.position).normalize()) },
      uLCol: { value: L.map((l) => new THREE.Vector3(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity)) },
      uLCone: { value: L.map((l) => new THREE.Vector2(Math.cos(l.angle), Math.cos(l.angle * (1 - l.penumbra)))) },
    };
    const pu = tank.particleUniforms;
    pu.uLPos.value = this.L.uLPos.value;
    pu.uLDir.value = this.L.uLDir.value;
    pu.uLCone.value = L.map((l, i) => new THREE.Vector4(this.L.uLCone.value[i].x, this.L.uLCone.value[i].y, l.intensity, 0));

    const recon = () => ({ tDepth: { value: null }, uPInv: { value: new THREE.Matrix4() }, uCamW: { value: new THREE.Matrix4() } });
    this.pVol = pass({
      ...recon(), ...this.L, aqCaustic: shared.aqCaustic, uTime: shared.aqTime, uSteps: { value: 24 }, uAir: { value: 1 },
      uLMat: { value: L.map((l) => l.shadow.matrix) }, uS0: { value: null }, uS1: { value: null }, uS2: { value: null }, uS3: { value: null },
    }, VOLUME);
    this.pVolBlur = pass({ tVol: { value: null }, uDir: { value: new THREE.Vector2() } }, VOLBLUR);
    this.pComp = pass({
      ...recon(), ...this.L, aqCaustic: shared.aqCaustic, uTime: shared.aqTime, tColor: { value: null }, tAO: { value: white }, tVol: { value: null }, tDirt: { value: dirt },
      tHall: { value: hallCube }, uVolTexel: { value: new THREE.Vector2() }, uAOOn: { value: 1 }, uGlass: { value: 1 },
    }, COMPOSITE);
    this.pAO = pass({ ...recon(), uTexel: { value: new THREE.Vector2() }, uProj: { value: 1 }, uRadius: { value: 0.2 } }, SSAO, { SAMPLES: QUALITY.aoSamples });
    this.pBlur = pass({ tAO: { value: null }, uDir: { value: new THREE.Vector2() } }, BLUR);
    this.pDof = pass({ tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uFocus: { value: 6 }, uScale: { value: 50 }, uMax: { value: 9 } }, DOF, { TAPS: Math.max(QUALITY.dofTaps, 1) });
    this.pFinal = pass({ tColor: { value: null }, uTime: shared.aqTime, uFade: { value: 1 }, uTexel: { value: new THREE.Vector2() }, toneMappingExposure: { value: 1 } }, FINAL);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.13, 0.7, 1.0);
  }

  setSize(w, h) {
    const s = Math.min(window.devicePixelRatio * 1, QUALITY.pixelRatio) * this.scale;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(w * s), Math.round(h * s), false);
    const W = (this.W = Math.max(8, Math.round(w * s))), H = (this.H = Math.max(8, Math.round(h * s)));
    this.main.setSize(W, H);
    for (const t of this.ao) t.setSize(W >> 1, H >> 1);
    for (const t of this.vol) t.setSize(Math.ceil(W * QUALITY.volScale), Math.ceil(H * QUALITY.volScale));
    this.comp.setSize(W, H);
    this.dof.setSize(W, H);
    for (const m of [this.mFloor, this.mSurf]) {
      const a = Math.ceil(W * QUALITY.mirror), b = Math.ceil(H * QUALITY.mirror);
      m.raw.setSize(a, b);
      m.out.setSize(a, b);
      m.vol.setSize(a >> 1, b >> 1);
    }
    this.bloom.setSize(W, H);
  }

  draw(q, target) {
    this.renderer.setRenderTarget(target);
    q.render(this.renderer);
  }

  setRecon(u, cam, depth) {
    u.tDepth.value = depth;
    u.uPInv.value.copy(cam.projectionMatrixInverse);
    u.uCamW.value.copy(cam.matrixWorld);
  }

  water(cam, src, vol, out, { steps, air, ao = null, glass }) {
    const v = this.pVol.material.uniforms;
    this.setRecon(v, cam, src.depthTexture);
    v.uSteps.value = steps;
    v.uAir.value = air;
    this.lights.tank.forEach((l, i) => (v['uS' + i].value = l.shadow.map.depthTexture));
    this.draw(this.pVol, vol[0]);
    let vt = vol[0];
    if (vol[1]) {
      const b = this.pVolBlur.material.uniforms;
      b.tVol.value = vol[0].texture; b.uDir.value.set(1 / vt.width, 0); this.draw(this.pVolBlur, vol[1]);
      b.tVol.value = vol[1].texture; b.uDir.value.set(0, 1 / vt.height); this.draw(this.pVolBlur, vol[0]);
    }
    const c = this.pComp.material.uniforms;
    this.setRecon(c, cam, src.depthTexture);
    c.tColor.value = src.texture;
    c.tVol.value = vt.texture;
    c.uVolTexel.value.set(1 / vt.width, 1 / vt.height);
    c.tAO.value = ao ?? this.white;
    c.uAOOn.value = ao ? 1 : 0;
    c.uGlass.value = glass;
    this.draw(this.pComp, out);
  }

  // Render with a camera mirrored in the horizontal plane y=h. keep: which side to keep (+1: above, -1: below)
  mirror(m, h, keep, hide, vp, opt) {
    const cam = this.camera, mc = this.mirrorCam;
    const e = mc.matrixWorld.copy(cam.matrixWorld).elements;
    e[1] *= -1; e[5] *= -1; e[9] *= -1; e[13] = 2 * h - e[13];
    e[0] *= -1; e[1] *= -1; e[2] *= -1; // Back to a right-handed system (the image is flipped horizontally)
    mc.matrixWorldInverse.copy(mc.matrixWorld).invert();
    const P = mc.projectionMatrix.copy(cam.projectionMatrix).elements;
    const pl = new THREE.Plane(new THREE.Vector3(0, keep, 0), -keep * h).applyMatrix4(mc.matrixWorldInverse);
    const cp = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    const q = new THREE.Vector4((Math.sign(cp.x) + P[8]) / P[0], (Math.sign(cp.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]);
    cp.multiplyScalar(2 / cp.dot(q));
    P[2] = cp.x; P[6] = cp.y; P[10] = cp.z + 1 - 0.002; P[14] = cp.w;
    mc.projectionMatrixInverse.copy(mc.projectionMatrix).invert();
    vp.multiplyMatrices(mc.projectionMatrix, mc.matrixWorldInverse);
    for (const o of hide) o.visible = false;
    mc.layers.set(0);
    if (keep < 0) mc.layers.enable(1);
    this.renderer.setRenderTarget(m.raw);
    this.renderer.render(this.scene, mc);
    for (const o of hide) o.visible = true;
    this.water(mc, m.raw, [m.vol], m.out, opt);
  }

  render(dt, t) {
    const { renderer: r, scene, camera, tank, museum } = this;
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = true;

    const su = tank.surfaceUniforms, fu = museum.floorUniforms;
    tank.particleUniforms.uH.value = this.mFloor.raw.height * camera.projectionMatrix.elements[5] * 0.5;
    su.uMirrorOn.value = 0;
    this.mirror(this.mFloor, 0, 1, [museum.floor, tank.particles], fu.uMirrorVP.value, { steps: 14, air: 0, glass: 1 });
    fu.tMirror.value = this.mFloor.out.texture;
    this.mirror(this.mSurf, TANK.waterTop, -1, [tank.surface, tank.particles], su.uMirrorVP.value, { steps: 14, air: 0, glass: 0 });
    su.tMirror.value = this.mSurf.out.texture;
    su.uMirrorOn.value = 1;

    tank.particleUniforms.uH.value = this.H * camera.projectionMatrix.elements[5] * 0.5;
    r.setRenderTarget(this.main);
    r.render(scene, camera);

    const a = this.pAO.material.uniforms;
    this.setRecon(a, camera, this.main.depthTexture);
    a.uTexel.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
    a.uProj.value = camera.projectionMatrix.elements[5] * 0.5;
    this.draw(this.pAO, this.ao[0]);
    const b = this.pBlur.material.uniforms;
    b.tAO.value = this.ao[0].texture; b.uDir.value.set(a.uTexel.value.x, 0); this.draw(this.pBlur, this.ao[1]);
    b.tAO.value = this.ao[1].texture; b.uDir.value.set(0, a.uTexel.value.y); this.draw(this.pBlur, this.ao[0]);

    this.water(camera, this.main, this.vol, this.comp, { steps: QUALITY.volSteps, air: 1, ao: this.ao[0].texture, glass: 1 });

    let img = this.comp;
    if (QUALITY.dofTaps) {
      const d = this.pDof.material.uniforms;
      d.tColor.value = img.texture;
      d.uTexel.value.set(1 / this.W, 1 / this.H);
      d.uFocus.value = this.focus;
      d.uScale.value = this.H * 0.046;
      d.uMax.value = this.H * 0.0085;
      this.draw(this.pDof, this.dof);
      img = this.dof;
    }
    this.bloom.render(r, null, img, dt, false);
    this.pFinal.material.uniforms.tColor.value = img.texture;
    this.draw(this.pFinal, null);
  }
}
