// Inline rollout viewer for the Looped RigidFormer card. Loaded on the first click of the card's Demo tab, so three.js
// and the scene data are only fetched by visitors who open it. Adapted from RigidFormer's demo viewer.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DATA = '/assets/demo/data/';
const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'];
const TILES = ['#2a2d33', '#1f2228'];
const TILE = 1.0;
const FLOOR_SIZE = 1200;
const END_HOLD = 0.9;                          // seconds the last frame stays before the clip restarts
// The data is z-up; three.js is y-up: (x, y, z) -> (x, z, -y)
const zup = (x, y, z) => new THREE.Vector3(x, z, -y);
const VIEW = zup(1.0, -1.25, 1.35).normalize();
const KEY = zup(0.02, -0.42, 0.91).normalize();
const FILL = zup(-0.65, 0.6, 0.45).normalize();

const root = document.getElementById('looped-demo');
const q = (sel) => root.querySelector(sel);
const stage = q('.demo-stage'), canvas = q('canvas'), statusEl = q('.demo-status');
const playBtn = q('.demo-play'), scrub = q('.demo-scrub'), readout = q('.demo-readout');

// The page's hold-for-black-hole and click-for-particles effects listen on window: keep them out of the viewer.
for (const type of ['pointerdown', 'click']) root.addEventListener(type, (e) => e.stopPropagation());

// The card's colour depends on its position on the page (a CSS color-mix), so read it back as plain RGB.
function cardColour() {
  const card = root.closest('.user-projects');
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d');
  g.fillStyle = '#1c1f2a';
  g.fillStyle = getComputedStyle(card).backgroundColor;
  g.fillRect(0, 0, 1, 1);
  const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
  return new THREE.Color(`rgb(${r}, ${gr}, ${b})`);
}

// --- studio -------------------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
pmrem.dispose();
scene.add(new THREE.HemisphereLight(0xffffff, 0x9a968f, 0.55));
const key = new THREE.DirectionalLight(0xfff4e6, 2.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0004;
scene.add(key, key.target);
const fill = new THREE.DirectionalLight(0xffffff, 0.3);
scene.add(fill, fill.target);
const bg = cardColour();
scene.background = bg;
scene.fog = new THREE.Fog(bg, 30, 120);        // the far floor fades into the card

function checker(a, b) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = a;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = b;
  g.fillRect(0, 0, 128, 128);
  g.fillRect(128, 128, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(FLOOR_SIZE / (2 * TILE), FLOOR_SIZE / (2 * TILE));
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}
const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE),
  new THREE.MeshBasicMaterial({ map: checker(...TILES), toneMapped: false }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE), new THREE.ShadowMaterial({
  opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
}));
shadowCatcher.rotation.x = -Math.PI / 2;
shadowCatcher.receiveShadow = true;
scene.add(shadowCatcher);

const world = new THREE.Group();
world.rotation.x = -Math.PI / 2;
scene.add(world);

const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 500);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 0.5;
controls.maxDistance = 80;
// Scrolling over the card should scroll the page; zoom only once the view has been clicked.
controls.enableZoom = false;
canvas.addEventListener('pointerdown', () => { controls.enableZoom = true; });
canvas.addEventListener('pointerleave', () => { controls.enableZoom = false; });

// The height comes from the width, never from the canvas, so a stale stylesheet can't start a resize feedback loop.
function resize() {
  const w = stage.clientWidth, h = Math.round(w * 9 / 16);
  if (!w) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// --- data ---------------------------------------------------------------------------------------------------
function bytes(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}
async function getJSON(name) {
  const r = await fetch(DATA + name);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.json();
}
const decoded = (r) => (r._pose ||= new Float32Array(bytes(r.pose)));

let meshData, data;
const geometries = new Map();
function geometry(shape) {
  if (!geometries.has(shape)) {
    const m = meshData[shape];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes(m.position)), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(m.normal)), 3, true));
    g.setIndex(new THREE.BufferAttribute(m.index_type === 'uint16' ? new Uint16Array(bytes(m.index)) : new Uint32Array(bytes(m.index)), 1));
    g.computeBoundingSphere();
    geometries.set(shape, g);
  }
  return geometries.get(shape);
}
function material(i, metal) {
  const color = new THREE.Color(PALETTE[i % PALETTE.length]);
  return metal
    ? new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.3 })
    : new THREE.MeshPhysicalMaterial({ color, metalness: 0, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.12, envMapIntensity: 0.6 });
}

// --- state --------------------------------------------------------------------------------------------------
// step 10 by default: fewest predictions, so the least accumulated error and jitter
const state = { scene: 0, step: 10, truth: false, playing: true, t: 0, hold: 0 };
let objects = [], ghosts = [];
let shownFrame = -1;
const sceneData = () => data.scenes[state.scene];
const rollout = () => sceneData().rollouts[String(state.step)];
const endTime = () => (rollout().frames - 1) * state.step / data.frame_rate;

function buildScene() {
  for (const o of [...objects, ...ghosts]) { world.remove(o); o.material.dispose(); }
  state.t = 0;
  state.hold = 0;
  const sc = sceneData();
  objects = sc.objects.map((o, i) => {
    const m = new THREE.Mesh(geometry(o.shape), material(i, o.material === 'metal'));
    m.scale.setScalar(o.size);
    m.castShadow = m.receiveShadow = true;
    world.add(m);
    return m;
  });
  ghosts = sc.objects.map((o, i) => {
    const m = new THREE.Mesh(geometry(o.shape), new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE[i % PALETTE.length]), transparent: true, opacity: 0.3, depthWrite: false }));
    m.scale.setScalar(o.size);
    m.renderOrder = 1;
    m.visible = state.truth;
    world.add(m);
    return m;
  });
  fitView();
  setRollout();
}

function setRollout() {
  state.t = Math.min(state.t, endTime());
  scrub.max = String((rollout().frames - 1) * state.step);
  shownFrame = -1;
  applyTime();
}

// Poses at time t: key frames every `step` simulation frames, positions interpolated linearly and rotations along the
// shortest arc in between.
const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
function place(mesh, p, k, k1, a, n, i) {
  const o = (k * n + i) * 7, o1 = (k1 * n + i) * 7;
  mesh.position.set(p[o] + a * (p[o1] - p[o]), p[o + 1] + a * (p[o1 + 1] - p[o + 1]), p[o + 2] + a * (p[o1 + 2] - p[o + 2]));
  q0.set(p[o + 3], p[o + 4], p[o + 5], p[o + 6]);
  q1.set(p[o1 + 3], p[o1 + 4], p[o1 + 5], p[o1 + 6]);
  mesh.quaternion.slerpQuaternions(q0, q1, a);
}
function applyTime() {
  const n = objects.length, r = rollout(), p = decoded(r);
  const f = Math.min(state.t * data.frame_rate / state.step, r.frames - 1);
  const k = Math.max(0, Math.min(Math.floor(f), r.frames - 2));
  for (let i = 0; i < n; i++) place(objects[i], p, k, Math.min(k + 1, r.frames - 1), f - k, n, i);
  // the ground truth has every simulation frame
  const g = sceneData().gt, gp = decoded(g);
  const gf = Math.min(r.first_frame + state.t * data.frame_rate, g.frames - 1), gk = Math.min(Math.floor(gf), g.frames - 2);
  let err = 0;
  for (let i = 0; i < n; i++) {
    place(ghosts[i], gp, gk, gk + 1, gf - gk, n, i);
    err += objects[i].position.distanceTo(ghosts[i].position) / n;
  }
  const frame = Math.round(state.t * data.frame_rate);
  if (frame === shownFrame) return;
  shownFrame = frame;
  scrub.value = String(frame);
  scrub.style.setProperty('--progress', `${100 * state.t / Math.max(1e-9, endTime())}%`);
  const given = f <= data.context_frames - 1;
  readout.textContent = `frame ${frame}` + (given ? ' · given' : '') + (state.truth && !given ? ` · ${(100 * err).toFixed(0)} cm off` : '');
}

// A fixed camera that keeps every object, predicted and true, in view over the whole clip.
function fitView() {
  const sc = sceneData(), n = sc.objects.length, centres = [], radii = [];
  const radius = sc.objects.map((o) => meshData[o.shape].radius * o.size);
  for (const r of [...data.step_sizes.map((s) => sc.rollouts[String(s)]), sc.gt]) {
    const p = decoded(r);
    for (let k = 0; k < r.frames; k += 2) {
      for (let i = 0; i < n; i++) {
        const o = (k * n + i) * 7;
        centres.push(zup(p[o], p[o + 1], p[o + 2]));
        radii.push(radius[i]);
      }
    }
  }
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  centres.forEach((c, j) => { lo.min(c.clone().subScalar(radii[j])); hi.max(c.clone().addScalar(radii[j])); });
  const target = new THREE.Vector3((lo.x + hi.x) / 2, 0.3 * Math.max(hi.y, 0), (lo.z + hi.z) / 2);
  const f = VIEW.clone().negate();
  const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, f);
  const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), th = tv * camera.aspect;
  let need = 1.5;
  centres.forEach((c, j) => {
    const d = c.clone().sub(target), z = d.dot(f), r = radii[j];
    need = Math.max(need, (Math.abs(d.dot(right)) + r) / th - z + r, (Math.abs(d.dot(up)) + r) / tv - z + r);
  });
  // tighter than the whole clip: objects bouncing out to the edges may leave the frame briefly, but the small inline view
  // stays readable
  const dist = need * 0.72;
  camera.position.copy(target).addScaledVector(VIEW, dist);
  camera.near = dist / 60;
  camera.far = dist * 30;
  camera.updateProjectionMatrix();
  controls.target.copy(target);
  controls.update();
  const spread = Math.max(hi.x - lo.x, hi.z - lo.z, hi.y, 2), half = spread * 0.75 + 1;
  Object.assign(key.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.1, far: half * 8 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = spread * 0.0006;
  key.target.position.copy(target);
  key.position.copy(target).addScaledVector(KEY, half * 3);
  fill.target.position.copy(target);
  fill.position.copy(target).addScaledVector(FILL, half * 3);
}

// --- controls -----------------------------------------------------------------------------------------------
function segmented(name, items, isOn, onPick) {
  const box = q(`[data-seg="${name}"]`);
  box.replaceChildren(...items.map((it) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = it.label;
    b.classList.toggle('active', isOn(it.value));
    b.addEventListener('click', () => {
      onPick(it.value);
      for (const c of box.children) c.classList.toggle('active', c === b);
    });
    return b;
  }));
}
function setPlaying(on) {
  state.playing = on;
  playBtn.classList.toggle('paused', !on);
  playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
}
playBtn.addEventListener('click', () => {
  if (!state.playing && state.t >= endTime()) state.t = 0;
  setPlaying(!state.playing);
});
scrub.addEventListener('input', () => {
  setPlaying(false);
  state.t = Math.min(Number(scrub.value) / data.frame_rate, endTime());
  applyTime();
});
q('.demo-reset').addEventListener('click', () => {
  // spend any leftover drag momentum first, or the damped controls keep turning the view after the reset
  controls.enableDamping = false;
  controls.update();
  controls.enableDamping = true;
  fitView();
});

// --- loop: only while the demo tab is open and on screen ----------------------------------------------------
let onScreen = true;
new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe(stage);
const clock = new THREE.Clock();
document.addEventListener('visibilitychange', () => clock.getDelta());
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.25);
  if (!data || !onScreen || !root.classList.contains('active')) return;
  if (state.playing) {
    if (state.t < endTime()) {
      state.t = Math.min(endTime(), state.t + dt);
      state.hold = 0;
    } else if ((state.hold += dt) > END_HOLD) {
      state.t = 0;
    }
    applyTime();
  }
  const d = camera.position.distanceTo(controls.target);
  scene.fog.near = d * 1.4;
  scene.fog.far = d * 4.5;
  controls.update();
  renderer.render(scene, camera);
});

// --- start --------------------------------------------------------------------------------------------------
try {
  resize();
  const manifest = await getJSON('manifest.json');
  [meshData, data] = await Promise.all([getJSON('meshes.json'), getJSON(manifest.datasets[0].file)]);
  segmented('step', data.step_sizes.map((s) => ({ label: String(s), value: s })),
    (v) => v === state.step, (v) => { state.step = v; setRollout(); });
  segmented('truth', [{ label: 'Off', value: false }, { label: 'Ghost', value: true }], (v) => v === state.truth, (v) => {
    state.truth = v;
    for (const m of ghosts) m.visible = v;
    shownFrame = -1;
    applyTime();
  });
  // the data lists scenes cleanest first, so this opens on the one with the least objects passing through each other
  state.scene = 0;
  segmented('scene', data.scenes.map((s, i) => ({ label: s.id.replace(/^movi_/, ''), value: i })),
    (v) => v === state.scene, (v) => { state.scene = v; buildScene(); });
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(false);
  buildScene();
  statusEl.hidden = true;
} catch (err) {
  statusEl.textContent = `Could not load the demo (${err.message}).`;
}
