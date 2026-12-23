import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TANK, HALL, QUALITY } from './config.js';
import { Caustics } from './render/caustics.js';
import { shared } from './render/materials.js';
import { flushBakes } from './textures/bake.js';
import { Pipeline } from './render/pipeline.js';
import { AdaptiveResolution } from './render/resolution.js';
import { Coelacanth } from './scene/coelacanth.js';
import { SmallFish } from './scene/smallfish.js';
import { createPlants } from './scene/plants.js';
import { createCarpet } from './scene/carpet.js';
import { Tank, bakeGlassDirt } from './scene/tank.js';
import { Museum } from './scene/museum.js';
import { Lights, makeEnvironments } from './scene/lights.js';

const canvas = document.querySelector('#view');
const loading = document.querySelector('#loading');
const status = document.querySelector('#status');
const DEBUG = new URLSearchParams(location.search).has('debug');
const tick = () => new Promise((r) => setTimeout(r, 0));

async function init() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;
  canvas.addEventListener('webglcontextlost', () => {
    renderer.setAnimationLoop(null);
    loading.classList.remove('done');
    status.textContent = 'GPU rendering was interrupted. Add ?quality=low to the URL and open the page again.';
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
  camera.layers.enable(1);
  const stage = async (text, fn) => { status.textContent = text;
    await tick();
    const t0 = performance.now(), out = fn();
    if (DEBUG) console.info(`[stage] ${text} ${(performance.now() - t0).toFixed(0)}ms lost=${renderer.getContext().isContextLost()}`);
    return out;
  };

  const env = await stage('Setting up the lights', () => makeEnvironments(renderer));
  scene.environment = env.hall;
  const caustics = new Caustics();
  caustics.render(renderer, 0);
  shared.aqCaustic.value = caustics.target.texture;

  const lights = new Lights();
  const tank = await stage('Building the tank', () => new Tank(renderer, env.water));
  const plants = await stage('Planting the aquarium', () => createPlants(renderer, env.water));
  plants.add(await stage('Adding moss and carpet plants', () => createCarpet(renderer, env.water, tank.growOn)));
  const museum = await stage('Preparing the exhibition room', () => new Museum(renderer, tank.rockTex));
  const hero = await stage('Welcoming the coelacanth', () => new Coelacanth(renderer, env.water));
  const small = await stage('Releasing the small fish', () => new SmallFish(renderer, env.water));
  const dirt = bakeGlassDirt(renderer).map;
  await stage('Painting the textures', () => {});
  await flushBakes(renderer);
  if (DEBUG) console.info(`[stage] textures done at ${performance.now().toFixed(0)}ms`);
  scene.add(lights.group, tank.group, plants, museum.group, hero.group, small.group);

  // Compile the shaders asynchronously first, so the first frame does not tie up the GPU for long
  status.textContent = 'Adjusting the lighting';
  const warm = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  renderer.setRenderTarget(warm);
  await renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(null);
  warm.dispose();

  // Capture the exhibition room once for the reflections in the glass
  const cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(0.1, 40, cube);
  cubeCam.position.set(0, 1.7, 0);
  const inTank = [tank.group, plants, hero.group, small.group];
  inTank.forEach((o) => (o.visible = false));
  cubeCam.update(renderer, scene);
  inTank.forEach((o) => (o.visible = true));

  const pipe = new Pipeline({ renderer, scene, camera, lights, tank, museum, dirt, hallCube: cube.texture });

  // ---- Camera ----
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.045;
  controls.enablePan = false;
  controls.rotateSpeed = 0.42;
  controls.zoomSpeed = 0.6;
  controls.minDistance = 2.4;
  controls.maxDistance = 10.6;
  controls.minPolarAngle = 1.22;
  controls.maxPolarAngle = 1.74;
  const home = new THREE.Vector3(0.0, 2.08, 0);
  controls.target.copy(home);
  camera.position.set(1.6, 1.8, 8.2);
  let idle = 1e3;
  const wake = () => (idle = 0);
  for (const e of ['pointerdown', 'wheel', 'touchstart']) canvas.addEventListener(e, wake, { passive: true });
  let auto = true;
  addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('clean');
    if (e.key === ' ') { auto = !auto; e.preventDefault(); }
  });

  const resize = () => {
    const w = innerWidth, h = innerHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    // Widen the field of view so the tank also fits on tall screens
    camera.fov = camera.aspect > 1.5 ? 36 : Math.min(62, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(18)) * (1.5 / camera.aspect))));
    camera.updateProjectionMatrix();
    pipe.setSize(w, h);
  };
  addEventListener('resize', resize);
  resize();

  let t = 0, drift = 0;
  const v = new THREE.Vector3(), aim = home.clone();
  const step = (dt) => {
    t += dt;
    idle += dt;
    shared.aqTime.value = t;
    hero.update(dt, t);
    small.update(dt, t, hero.spinePos);
    caustics.render(renderer, t);

    // Automatic viewing: after a period without input, circle slowly and follow the fish
    const w = auto ? THREE.MathUtils.smoothstep(idle, 8, 20) : 0;
    drift += dt * w;
    aim.lerp(v.copy(home).lerp(hero.focus, 0.5 * w), 1 - Math.exp(-dt * 0.5));
    controls.target.copy(aim);
    if (w > 0) {
      const s = new THREE.Spherical().setFromVector3(v.subVectors(camera.position, controls.target));
      const k = (1 - Math.exp(-dt * 0.22)) * w;
      s.theta += (0.42 * Math.sin(drift * 0.043 + 0.5) - s.theta) * k;
      s.phi += (1.585 + 0.055 * Math.sin(drift * 0.031) - s.phi) * k;
      s.radius += (7.0 + 1.1 * Math.cos(drift * 0.036) - s.radius) * k;
      camera.position.copy(controls.target).add(v.setFromSpherical(s));
    }
    controls.update(dt);
    // Keep the camera out of the tank and inside the walls
    const p = camera.position, bx = TANK.w / 2 + 0.4, bz = TANK.d / 2 + 0.4;
    if (Math.abs(p.x) < bx && Math.abs(p.z) < bz) (bx - Math.abs(p.x) < bz - Math.abs(p.z)) ? (p.x = Math.sign(p.x) * bx) : (p.z = Math.sign(p.z || 1) * bz);
    p.x = THREE.MathUtils.clamp(p.x, -HALL.w / 2 + 0.4, HALL.w / 2 - 0.4);
    p.z = THREE.MathUtils.clamp(p.z, HALL.z - HALL.d / 2 + 0.4, HALL.z + HALL.d / 2 - 0.4);
    p.y = THREE.MathUtils.clamp(p.y, 0.35, 3.1);
    camera.lookAt(controls.target);

    const fz = Math.max(1, hero.focus.distanceTo(camera.position));
    pipe.focus += (fz - pipe.focus) * (1 - Math.exp(-dt * 1.6));
    renderer.info.reset();
    pipe.render(dt, t);
  };

  if (DEBUG) window.__aq = { step, camera, controls, hero, small, pipe, renderer, scene, tank, lights, THREE, setAuto: (a) => (auto = a), stop: () => renderer.setAnimationLoop(null) };
  if (new URLSearchParams(location.search).has('hold')) return;

  // Settle the shadows and shaders in the first frame before showing the scene
  await stage('Adjusting the lighting', () => step(1 / 60));

  // Adjust the render resolution to the speed of the machine
  const resolution = new AdaptiveResolution();
  document.addEventListener('visibilitychange', () => resolution.restart());
  if (DEBUG) window.__aq.resolution = resolution;
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const raw = (now - last) / 1000;
    last = now;
    if (resolution.frame(raw)) {
      pipe.scale = resolution.scale;
      resize();
    }
    step(Math.min(raw, 0.05));
  });
  loading.classList.add('done');
}

init().catch((e) => {
  console.error(e);
  status.textContent = 'Could not display the scene with WebGL 2: ' + e.message;
});
