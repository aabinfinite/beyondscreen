import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildDining } from './room.js';
import { makePerson, buildRosaRoom } from './people.js';
import { sfx } from './audio.js';

const $ = (s) => document.querySelector(s);
const clamp = THREE.MathUtils.clamp;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const QUERY = new URLSearchParams(location.search);

// ---------------------------------------------------------------- renderer
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.6);
renderer.setPixelRatio(pixelRatio);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#1b1613');
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTex;
scene.environmentIntensity = 0.3;

const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 40);
camera.position.set(0.75, 1.5, 1.95);
const controls = new OrbitControls(camera, canvas);
controls.target.set(-0.15, 0.88, -0.1);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 0.35;
controls.maxDistance = 2.4;
controls.maxPolarAngle = 1.52;
controls.rotateSpeed = 0.6;
controls.zoomSpeed = 0.7;
controls.panSpeed = 0.6;

// ---------------------------------------------------------------- post
const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 2, 2);
gtao.output = GTAOPass.OUTPUT.Default;
gtao.blendIntensity = 0.9;
gtao.updateGtaoMaterial({ radius: 0.22, distanceExponent: 1.4, thickness: 1.0, scale: 1.0, samples: 16 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.16, 0.4, 1.6);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uCenter; uniform float uAspect; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv); vec2 d=(vUv-uCenter)*vec2(uAspect,1.0);
      float v=smoothstep(1.05,0.30,length(d)); c.rgb*=mix(0.72,1.0,v);
      float n=fract(sin(dot(vUv*vec2(1734.5,987.1)+fract(uTime)*91.7,vec2(12.9898,78.233)))*43758.5453);
      c.rgb+=(n-0.5)*0.016; gl_FragColor=c; }`,
});
composer.addPass(finish);

// ---------------------------------------------------------------- loading
const manager = new THREE.LoadingManager();
manager.onProgress = (_u, l, t) => { $('#loadbar').style.width = `${Math.round((l / t) * 100)}%`; };
const loader = new GLTFLoader(manager);
const loadGLB = (url) => new Promise((res, rej) => loader.load(url, res, undefined, rej));

function prepGLB(root, matFor) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry = toCreasedNormals(o.geometry, Math.PI / 5);
    o.material = matFor(o.name, o.material);
    o.castShadow = true; o.receiveShadow = true;
  });
}

// ---------------------------------------------------------------- state
const S = {
  phase: 'idle', // idle -> ready -> live
  raise: false,
  cakeStage: 0, // 0 none, 1 out & lit, 2 blown
  screen: 0, screenTarget: 0,
  lookName: null,
  t: 0,
};
let dining, robot, rig, povCam, povHelper, rosaRoom, povRT;
const people = {};
const screenMats = [];
let faceMeshes = [];

class Joint {
  constructor(x, min, max, vmax, k) { Object.assign(this, { x, v: 0, target: x, min, max, vmax, k }); }
  update(dt) {
    const tgt = clamp(this.target, this.min, this.max);
    const a = this.k * (tgt - this.x) - 2 * Math.sqrt(this.k) * this.v;
    this.v = clamp(this.v + a * dt, -this.vmax, this.vmax);
    this.x += this.v * dt;
  }
}
const J = {
  pan: new Joint(0, -1.75, 1.75, 2.4, 30),
  tilt: new Joint(-0.32, -0.45, 0.55, 2.2, 40),
  arm: new Joint(0, 0, 2.85, 4.2, 45),
};
let robotAct = null; // {type, t0, dur}

// ---------------------------------------------------------------- build
async function init() {
  const [robotG, candleG] = await Promise.all([loadGLB('assets/robot.glb'), loadGLB('assets/candle.glb')]);

  dining = buildDining(scene, { renderer });

  // ---- robot
  const PLA = (hex) => new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.55, clearcoat: 0.06, clearcoatRoughness: 0.6, envMapIntensity: 0.6 });
  const metal = (hex) => new THREE.MeshStandardMaterial({ color: hex, metalness: 0.85, roughness: 0.32 });
  const HIDE = new Set(['ballast', 'belt', 'pulley_low', 'pulley_up']);
  const METAL = new Set(['pivot_R', 'spring', 'clutch_R', 'usbc_inlet', 'usb_plug', 'esp32_module']);
  prepGLB(robotG.scene, (name, m) => {
    // the GLB stores designer sRGB values (#9CC3AE etc.) in baseColorFactor; reinterpret them as sRGB
    const col = m.color ? new THREE.Color().setRGB(m.color.r, m.color.g, m.color.b, THREE.SRGBColorSpace) : new THREE.Color('#ccc');
    if (name === 'phone') return new THREE.MeshPhysicalMaterial({ color: '#17181b', roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.15 });
    if (name === 'phone_camera') return new THREE.MeshStandardMaterial({ color: '#050506', roughness: 0.1 });
    if (name === 'phone_screen' || name.startsWith('screen_')) {
      const sm = new THREE.MeshStandardMaterial({ color: '#000', emissive: col, emissiveIntensity: 0, roughness: 0.18, metalness: 0 });
      sm.userData.full = name === 'phone_screen' ? 1.25 : 1.45;
      screenMats.push(sm); return sm;
    }
    if (METAL.has(name)) return metal(col);
    if (name.startsWith('pad_') || name === 'feet') return new THREE.MeshStandardMaterial({ color: col, roughness: 0.9 });
    if (name.startsWith('cable')) return new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 });
    if (name.includes('esp32') || name === 'usbc_pcb' || name.startsWith('servo') || name === 'pan_servo') return new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 });
    return PLA(col);
  });
  const inner = robotG.scene;
  inner.traverse((o) => { if (HIDE.has(o.name)) o.visible = false; });
  faceMeshes = ['screen_shirt', 'screen_face', 'screen_hair', 'screen_features', 'screen_mouth', 'screen_self', 'screen_self_fig'].map((n) => inner.getObjectByName(n)).filter(Boolean);
  inner.rotation.x = -Math.PI / 2;
  inner.scale.setScalar(0.001);
  robot = new THREE.Group();
  robot.add(inner);
  robot.position.set(-0.82, 0.752, 0);
  robot.rotation.y = -Math.PI / 2;
  scene.add(robot);
  rig = {
    pan: inner.getObjectByName('pan_body'),
    tilt: inner.getObjectByName('tilt_head'),
    arm: inner.getObjectByName('arm'),
    mouth: inner.getObjectByName('screen_mouth'),
  };
  rig.tilt.position.set(0, 0, 242.6);
  rig.arm.position.set(0, 0, 113);
  povHelper = new THREE.Object3D();
  povHelper.position.set(0, 12, 81.5);
  povHelper.rotation.x = Math.PI / 2;
  rig.tilt.add(povHelper);
  povCam = new THREE.PerspectiveCamera(56, 4 / 3, 0.03, 30);

  // ---- family
  const fam = [
    { name: 'Daniel', skin: '#d9a27f', hair: '#3b2a20', hairStyle: 'short', glasses: true, shirt: '#c8765a', pants: '#3d3a44', cup: 'wine', pos: [1.27, 0.46, 0], ry: -Math.PI / 2, scale: 1, sub: 'her son' },
    { name: 'Mira', skin: '#c98c6a', hair: '#4a2c1f', hairStyle: 'bun', shirt: '#8fa98a', pants: '#4a4038', cup: 'wine', pos: [0.35, 0.46, -0.7], ry: 0, scale: 1, sub: '' },
    { name: 'Ava', skin: '#e8b898', hair: '#6b4026', hairStyle: 'pigtails', partyHat: true, shirt: '#f0c656', pants: '#f0c656', cup: 'juice', pos: [-0.35, 0.56, -0.7], ry: 0, scale: 0.78, sub: '7 today' },
    { name: 'Leo', skin: '#dba887', hair: '#2e2019', hairStyle: 'curly', shirt: '#4d6185', pants: '#34363d', cup: 'water', pos: [0.45, 0.46, 0.7], ry: Math.PI, scale: 0.93, sub: '13' },
  ];
  for (const f of fam) {
    const p = makePerson(f);
    p.root.position.set(...f.pos);
    p.root.rotation.y = f.ry;
    p.root.scale.setScalar(f.scale);
    scene.add(p.root);
    p.meta = f;
    p.next = 1 + Math.random() * 2;
    p.lookAt = null;
    p.focusUntil = 0;
    p.poseUntil = 0;
    p.setPose('rest');
    p.setExpression('smile');
    people[f.name] = p;
  }

  // ---- Rosa's room
  rosaRoom = buildRosaRoom({ candleGltfScene: candleG.scene });
  rosaRoom.setCandle('off');
  povRT = new THREE.WebGLRenderTarget(320, 240, { type: THREE.HalfFloatType });
  const ts = rosaRoom.tabletScreen;
  if (ts && ts.material) {
    ts.material.map = null; ts.material.emissiveMap = null;
    ts.material.emissive = new THREE.Color('#2a2f48'); ts.material.color = new THREE.Color('#000');
    ts.material.needsUpdate = true;
  }

  window.__bs = { scene, rosaRoom: () => rosaRoom, people, S, J, renderer, camera, controls, setView, dining: () => dining };
  buildLabels();
  wireUI();
  layout();
  setView('table', true);
  renderer.compile(scene, camera);
  $('#loader').classList.add('done');
  last = performance.now();
  requestAnimationFrame(frame);
  if (QUERY.get('state') === 'live') { ready(); setTimeout(join, 200); }
}

// ---------------------------------------------------------------- labels
const labels = [];
function buildLabels() {
  const host = $('#labels');
  for (const p of Object.values(people)) {
    const el = document.createElement('div');
    el.className = 'lbl';
    el.textContent = p.meta.name;
    host.appendChild(el);
    labels.push({ el, get: (v) => p.head.getWorldPosition(v).add(new THREE.Vector3(0, 0.33 * p.meta.scale, 0)), p });
  }
  const el = document.createElement('div');
  el.className = 'lbl rosa';
  el.textContent = 'Rosa';
  host.appendChild(el);
  labels.push({ el, get: (v) => v.set(-0.82, 1.2, 0), rosa: true });
}
const _v = new THREE.Vector3();
function updateLabels() {
  const W = innerWidth, H = innerHeight;
  const panelLeft = isNarrow() ? W : W - panelW();
  const camDist = camera.position.distanceTo(controls.target);
  for (const L of labels) {
    L.get(_v);
    const d = camera.position.distanceTo(_v);
    _v.project(camera);
    const x = (_v.x * 0.5 + 0.5) * W, y = (-_v.y * 0.5 + 0.5) * H;
    const vis = !(L.rosa && d < 1.15) && _v.z < 1 && x > 10 && x < panelLeft - 20 && y > 70 && y < (isNarrow() ? H * 0.46 : H) && d > 0.45 && camDist > 0.6;
    L.el.style.opacity = vis ? (L.rosa && S.phase !== 'live' ? 0.55 : 1) : 0;
    L.el.style.left = `${x}px`; L.el.style.top = `${y}px`;
  }
}

// ---------------------------------------------------------------- layout
const isNarrow = () => innerWidth <= 1100;
const panelW = () => ($('#panel').getBoundingClientRect().width + 32);
function layout() {
  const W = innerWidth, H = innerHeight;
  renderer.setSize(W, H, false);
  composer.setSize(W, H);
  const dock = $('#dock'), panel = $('#panel');
  if (isNarrow()) {
    if (dock.parentElement !== panel) { panel.appendChild(dock); dock.classList.add('in-panel'); const rc = $('#roomHole').closest('.card'); rc.style.maskImage = rc.style.webkitMaskImage = ''; maskCache.delete(rc); }
    const Ph = panel.getBoundingClientRect().height;
    // project the scene into the visible strip above the bottom sheet only
    const Hv = Math.max(200, H - Ph);
    camera.aspect = W / Hv;
    camera.setViewOffset(W, Hv, 0, 0, W, H);
    camera.fov = Math.min(70, 48 * Math.max(1, Hv / W));
    finish.uniforms.uCenter.value.set(0.5, 1 - Hv / 2 / H);
  } else {
    if (dock.parentElement !== document.body) { document.body.insertBefore(dock, panel); dock.classList.remove('in-panel'); maskCache.delete(panel); }
    const P = panelW();
    camera.aspect = (W + P) / H;
    camera.setViewOffset(W + P, H, P, 0, W, H);
    camera.fov = 38;
    finish.uniforms.uCenter.value.set((W - P) / 2 / W, 0.5);
  }
  finish.uniforms.uAspect.value = W / H;
  camera.updateProjectionMatrix();
}
addEventListener('resize', layout);

// ---------------------------------------------------------------- camera views
const VIEWS = {
  table: { pos: [-0.02, 1.36, 1.08], tgt: [-0.7, 0.98, -0.12] },
  seat: { pos: [-1.72, 1.36, 0.36], tgt: [0.5, 0.86, -0.1] },
  robot: { pos: [-0.3, 1.04, 0.56], tgt: [-0.82, 0.98, 0] },
};
const VIEWS_NARROW = {
  table: { pos: [0.3, 1.55, 1.75], tgt: [-0.5, 0.92, -0.2] },
  robot: { pos: [-0.2, 1.1, 0.75], tgt: [-0.82, 0.98, 0] },
};
let camTween = null;
function setView(name, instant = false) {
  const v = (isNarrow() && VIEWS_NARROW[name]) || VIEWS[name];
  document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  const to = { pos: new THREE.Vector3(...v.pos), tgt: new THREE.Vector3(...v.tgt) };
  if (instant) { camera.position.copy(to.pos); controls.target.copy(to.tgt); controls.update(); return; }
  camTween = { from: { pos: camera.position.clone(), tgt: controls.target.clone() }, to, t: 0, dur: 1.8 };
}
controls.addEventListener('start', () => { camTween = null; document.querySelectorAll('#views button').forEach((b) => b.classList.remove('on')); });

// ---------------------------------------------------------------- captions
let tCapTimer = 0, storyCapTimer = 0;
function tCap(who, text, dur = 3.4) {
  if (who) return; // no scripted dialogue on screen
  const el = $('#tCap');
  el.innerHTML = who ? `<b>${who}</b> ${text}` : text;
  el.classList.add('show');
  clearTimeout(tCapTimer);
  tCapTimer = setTimeout(() => el.classList.remove('show'), dur * 1000);
  document.querySelectorAll('.lbl').forEach((l) => l.classList.remove('speaking'));
  const L = labels.find((l) => l.p && l.p.meta.name === who);
  if (L) { L.el.classList.add('speaking'); setTimeout(() => L.el.classList.remove('speaking'), dur * 1000); }
}
function storyCap(text, dur = 0) {
  const el = $('#storyCap');
  clearTimeout(storyCapTimer);
  if (!text) { el.classList.remove('show'); return; }
  el.classList.remove('show');
  setTimeout(() => { el.textContent = text; el.classList.add('show'); }, 250);
  if (dur) storyCapTimer = setTimeout(() => el.classList.remove('show'), dur * 1000);
}

// ---------------------------------------------------------------- actions
const LINES = {
  Daniel: ['Hi Mum! The roast came out perfect.', 'We saved your seat, Mum.', 'Tell them about the garden, Mum.'],
  Mira: ['Rosa, you look lovely tonight.', 'I used your gravy recipe!', 'Ava has been waiting all day for you.'],
  Ava: ["Grandma! I'm seven today!", 'Did you see my hat?', 'Can you see the cake?'],
  Leo: ['Hi Grandma. I made the salad.', 'I got an A on my science test.', 'Grandma, watch this.'],
};
const lineIdx = { Daniel: 0, Mira: 0, Ava: 0, Leo: 0 };
const headPos = (p, v = new THREE.Vector3()) => p.head.getWorldPosition(v).add(new THREE.Vector3(0, 0.1 * p.meta.scale, 0));
const robotFace = new THREE.Vector3(-0.82, 1.08, 0);

function aimRobot(world) {
  const p = robot.worldToLocal(world.clone());
  J.pan.target = Math.atan2(-p.x, -p.z);
  J.tilt.target = clamp(Math.atan2(p.y - 0.33, Math.hypot(p.x, p.z)), -0.4, 0.5);
}

function focusAll(target, secs) {
  const until = S.t + secs;
  for (const p of Object.values(people)) { p.lookAt = target; p.focusUntil = until; }
}
function poseFor(p, pose, secs) { p.setPose(pose); p.poseUntil = S.t + secs; }

function ready() {
  if (S.phase !== 'idle') return;
  S.phase = 'ready';
  rosaRoom.setCandle('flicker');
  $('#tLock').classList.add('hidden');
  $('#tCall').classList.remove('hidden');
  $('#ready').disabled = true; $('#ready').textContent = 'Waiting…';
  rosaRoom.rosa.setExpression('big');
  sfx.chime();
}

function join() {
  if (S.phase === 'idle') ready();
  if (S.phase !== 'ready') return;
  S.phase = 'live';
  S.screenTarget = 1;
  $('#tCall').classList.add('hidden');
  $('#ctrl').classList.remove('off');
  $('#cake').disabled = false;
  $('#ready').textContent = 'Rosa is here';
  rosaRoom.setCandle('on');
  rosaRoom.rosa.setExpression('smile');
  const t = ts();
  if (t) { t.material.map = povRT.texture; t.material.emissiveMap = povRT.texture; t.material.emissive.set('#ffffff'); t.material.color.set('#ffffff'); t.material.needsUpdate = true; }
  J.tilt.target = 0.05; J.pan.target = 0.12;
  robotAct = { type: 'wave', t0: S.t + 0.6, dur: 2.2 };
  focusAll(robotFace, 4.5);
  for (const p of Object.values(people)) p.setExpression('big');
  setTimeout(() => { for (const p of Object.values(people)) p.setExpression('smile'); }, 3200);
  poseFor(people.Ava, 'wave', 2.6);
  poseFor(people.Daniel, 'wave', 1.8);
  setTimeout(() => tCap('Ava', "Grandma's here!"), 700);
  $('#tHint').classList.add('show');
  setTimeout(() => $('#tHint').classList.remove('show'), 4200);
  sfx.pop();
}
const ts = () => rosaRoom && rosaRoom.tabletScreen;

function lookAtPerson(name) {
  if (S.phase !== 'live') return;
  S.lookName = name;
  document.querySelectorAll('#faces button').forEach((b) => b.classList.toggle('on', b.dataset.look === name));
  if (name === 'all') { aimRobot(new THREE.Vector3(0.55, 1.0, 0)); return; }
  const p = people[name];
  aimRobot(headPos(p));
  p.lookAt = robotFace; p.focusUntil = S.t + 4;
  poseFor(p, name === 'Ava' && S.cakeStage === 0 ? 'wave' : 'talk', 3);
  p.setExpression('big');
  setTimeout(() => p.setExpression('smile'), 2500);
  const line = LINES[name][lineIdx[name]++ % LINES[name].length];
  setTimeout(() => tCap(name, line), 450);
  document.querySelectorAll('#faces button').forEach((b) => b.classList.remove('nudge'));
}

function raiseHand(force) {
  if (S.phase !== 'live') return;
  S.raise = force ?? !S.raise;
  $('[data-act="raise"]').classList.toggle('on', S.raise);
  robotAct = null;
  if (S.raise) {
    focusAll(robotFace, 6);
    rosaRoom.rosa.setPose('raiseHand');
    sfx.tick();
    S.raiseUntil = S.t + 7;
  } else {
    rosaRoom.rosa.setPose('holdTablet');
  }
}

function wave() {
  if (S.phase !== 'live') return;
  S.raise = false; $('[data-act="raise"]').classList.remove('on');
  robotAct = { type: 'wave', t0: S.t, dur: 2.6 };
  rosaRoom.rosa.setPose('wave');
  setTimeout(() => !S.raise && rosaRoom.rosa.setPose('holdTablet'), 2600);
  const near = nearestPerson();
  if (near) { poseFor(near, 'wave', 2.2); near.lookAt = robotFace; near.focusUntil = S.t + 3; }
}

function nod() {
  if (S.phase !== 'live') return;
  robotAct = { type: 'nod', t0: S.t, dur: 1.6 };
  rosaRoom.rosa.setExpression('big');
  setTimeout(() => rosaRoom.rosa.setExpression('smile'), 1600);
}

function toast() {
  if (S.phase !== 'live') return;
  S.raise = false; $('[data-act="raise"]').classList.remove('on');
  robotAct = { type: 'toast', t0: S.t, dur: 4.2 };
  aimRobot(new THREE.Vector3(0.45, 1.05, 0));
  const center = new THREE.Vector3(0.25, 1.1, 0);
  for (const p of Object.values(people)) { poseFor(p, 'toast', 4); p.lookAt = Math.random() < 0.6 ? robotFace : center; p.focusUntil = S.t + 4.5; p.setExpression('big'); }
  setTimeout(() => { for (const p of Object.values(people)) p.setExpression('smile'); }, 4200);
  rosaRoom.rosa.setPose('toast'); rosaRoom.rosa.setExpression('big');
  setTimeout(() => { rosaRoom.rosa.setPose(S.raise ? 'raiseHand' : 'holdTablet'); rosaRoom.rosa.setExpression('smile'); }, 4200);
  setTimeout(() => sfx.clink(), 1150);
  setTimeout(() => tCap('Daniel', 'To Grandma Rosa!'), 600);
  $('[data-act="toast"]').classList.add('on');
  setTimeout(() => $('[data-act="toast"]').classList.remove('on'), 4000);
}

function cake() {
  if (S.phase !== 'live') return;
  const ava = people.Ava;
  const cakePos = new THREE.Vector3(); dining.cake.getWorldPosition(cakePos); cakePos.y += 0.12;
  if (S.cakeStage === 0 || S.cakeStage === 2) {
    S.cakeStage = 1;
    dining.cake.visible = true;
    cakeAnim = { t0: S.t, relight: dining.cake.scale.x > 0.5 };
    if (!cakeAnim.relight) dining.cake.scale.setScalar(0.001);
    dining.cakeFlames.forEach((f) => f.scale.setScalar(1));
    focusAll(cakePos, 3.5);
    ava.setExpression('big');
    $('#cake').textContent = 'Blow out candles';
    tCap('Mira', 'Make a wish, sweetheart!');
    if (S.lookName !== 'Ava') document.querySelector('[data-look="Ava"]').classList.add('nudge');
  } else if (S.cakeStage === 1) {
    S.cakeStage = 2;
    ava.lookAt = cakePos; ava.focusUntil = S.t + 3;
    poseFor(ava, 'blow', 1.8);
    ava.setExpression('o');
    blowAnim = { t0: S.t };
    sfx.blow();
    setTimeout(() => {
      ava.setExpression('big');
      for (const p of Object.values(people)) { if (p !== ava) poseFor(p, 'clap', 2.4); p.setExpression('big'); }
      sfx.applause(2.4);
      rosaRoom.rosa.setPose('clap');
      setTimeout(() => { rosaRoom.rosa.setPose(S.raise ? 'raiseHand' : 'holdTablet'); for (const p of Object.values(people)) p.setExpression('smile'); }, 2600);
      setTimeout(() => { ava.lookAt = robotFace; ava.focusUntil = S.t + 3; tCap('Ava', 'Did you see, Grandma?!'); }, 900);
    }, 1500);
    $('#cake').textContent = 'Relight';
  }
}
let cakeAnim = null, blowAnim = null;

function leave() {
  if (S.phase === 'idle') return;
  S.phase = 'idle'; S.screenTarget = 0; S.raise = false; S.lookName = null;
  robotAct = null; J.arm.target = 0; J.tilt.target = -0.32; J.pan.target = 0;
  $('#tLock').classList.remove('hidden'); $('#tCall').classList.add('hidden');
  $('#ctrl').classList.add('off');
  $('#ready').disabled = false; $('#ready').textContent = "We're ready";
  $('#cake').disabled = true;
  document.querySelectorAll('#faces button, .acts button').forEach((b) => b.classList.remove('on', 'nudge'));
  rosaRoom.setCandle('off'); rosaRoom.rosa.setPose('holdTablet');
  const t = ts();
  if (t) { t.material.map = null; t.material.emissiveMap = null; t.material.emissive.set('#2a2f48'); t.material.color.set('#000'); t.material.needsUpdate = true; }
}
function resetScene() {
  leave();
  S.cakeStage = 0; dining.cake.visible = false; cakeAnim = null; blowAnim = null;
  dining.cakeFlames.forEach((f) => f.scale.setScalar(1));
  $('#cake').textContent = 'Bring out the cake';
}

function nearestPerson() {
  let best = null, bd = 9;
  for (const p of Object.values(people)) {
    const l = robot.worldToLocal(headPos(p));
    const d = Math.abs(Math.atan2(-l.x, -l.z) - J.pan.x);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// ---------------------------------------------------------------- story
let story = null;
const STORY = [
  [0.2, () => { resetScene(); setView('table'); storyCap('Rosa, 81, lives across town.'); }],
  [5.2, () => { ready(); storyCap('Dinner is ready. Her candle flickers.'); }],
  [10.2, () => { join(); storyCap('She joins, in her own seat.'); }],
  [15.0, () => { setView('seat'); lookAtPerson('Daniel'); storyCap('She turns to whoever is talking.'); }],
  [18.6, () => lookAtPerson('Mira')],
  [22.0, () => { setView('table'); cake(); lookAtPerson('Ava'); storyCap("Ava's birthday cake."); }],
  [26.0, () => { cake(); storyCap('She sees every candle go out.'); }],
  [31.0, () => { setView('robot'); raiseHand(true); storyCap('She raises her hand to speak.'); }],
  [36.0, () => { raiseHand(false); setView('table'); toast(); storyCap('She joins the toast.'); }],
  [41.5, () => { storyCap('A seat at the table for anyone who can\'t be there.'); }],
  [47.0, () => { stopStory(); storyCap('Your turn.', 5); }],
];
window.__storyT = () => (story ? story.t : 999);
function playStory() {
  sfx.init();
  story = { t: 0, i: 0 };
  $('#playStory').classList.add('playing');
  $('#playStory span').textContent = 'Stop story';
}
function stopStory() {
  story = null;
  $('#playStory').classList.remove('playing');
  $('#playStory span').textContent = 'Play the story';
}

// ---------------------------------------------------------------- UI wiring
function wireUI() {
  const user = (fn) => (e) => { sfx.init(); if (story && !e.currentTarget.closest('#top')) { stopStory(); storyCap(''); } fn(e); };
  $('#playStory').onclick = () => { sfx.init(); if (story) { stopStory(); storyCap(''); } else playStory(); };
  document.querySelectorAll('#views button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('#mute').onclick = () => { sfx.setMuted(!sfx.muted); $('#mute').classList.toggle('muted', sfx.muted); };
  $('#ready').onclick = user(ready);
  $('#join').onclick = user(join);
  $('#cake').onclick = user(cake);
  $('#leave').onclick = user(leave);
  document.querySelectorAll('#faces button').forEach((b) => (b.onclick = user(() => lookAtPerson(b.dataset.look))));
  const acts = { raise: () => raiseHand(), wave, nod, toast };
  document.querySelectorAll('.acts button').forEach((b) => (b.onclick = user(acts[b.dataset.act])));
  $('#ctrl').classList.add('off');

  // drag on the tablet to steer the robot directly
  const hole = $('#tabletHud');
  let drag = null;
  hole.addEventListener('pointerdown', (e) => {
    if (S.phase !== 'live' || e.target.closest('button')) return;
    drag = { x: e.clientX, y: e.clientY, pan: J.pan.target, tilt: J.tilt.target };
    hole.setPointerCapture(e.pointerId);
    if (story) { stopStory(); storyCap(''); }
    S.lookName = null;
    document.querySelectorAll('#faces button').forEach((b) => b.classList.remove('on'));
  });
  hole.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = hole.getBoundingClientRect();
    J.pan.target = clamp(drag.pan + ((e.clientX - drag.x) / r.width) * 1.6, J.pan.min, J.pan.max);
    J.tilt.target = clamp(drag.tilt - ((e.clientY - drag.y) / r.height) * 0.9, J.tilt.min, J.tilt.max);
  });
  const end = () => (drag = null);
  hole.addEventListener('pointerup', end);
  hole.addEventListener('pointercancel', end);

  const tick = () => { const d = new Date(); $('#lockTime').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, ''); };
  tick(); setInterval(tick, 20000);
}


// ---------------------------------------------------------------- see-through holes
// Panels sit above the WebGL canvas. Each "hole" is cut out of its panel with an SVG mask so the
// scissored 3D views underneath show through; the tablet's overlays float in a HUD layer above.
const maskCache = new Map();
function cutHoles(container, holes) {
  const c = container.getBoundingClientRect();
  const parts = holes.map((h) => {
    const r = h.getBoundingClientRect();
    const rad = parseFloat(getComputedStyle(h).borderTopLeftRadius) || 0;
    return `<rect x="${(r.left - c.left).toFixed(1)}" y="${(r.top - c.top).toFixed(1)}" width="${r.width.toFixed(1)}" height="${r.height.toFixed(1)}" rx="${rad}" fill="black"/>`;
  });
  const key = `${c.width.toFixed(1)}x${c.height.toFixed(1)}|${parts.join('')}`;
  if (maskCache.get(container) === key) return;
  maskCache.set(container, key);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}"><defs><mask id="m"><rect width="100%" height="100%" fill="white"/>${parts.join('')}</mask></defs><rect width="100%" height="100%" fill="white" mask="url(#m)"/></svg>`;
  const url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  for (const p of ['maskImage', 'webkitMaskImage']) container.style[p] = url;
  for (const p of ['maskSize', 'webkitMaskSize']) container.style[p] = '100% 100%';
  for (const p of ['maskRepeat', 'webkitMaskRepeat']) container.style[p] = 'no-repeat';
}
function syncHoles() {
  const panel = $('#panel'), th = $('#tabletHole'), rh = $('#roomHole');
  const roomCard = rh.closest('.card');
  if (isNarrow()) cutHoles(panel, [th, rh]);
  else { cutHoles(panel, [th]); cutHoles(roomCard, [rh]); }
  const r = th.getBoundingClientRect(), pr = panel.getBoundingClientRect();
  const hud = $('#tabletHud');
  hud.style.left = `${r.left}px`; hud.style.top = `${r.top}px`;
  hud.style.width = `${r.width}px`; hud.style.height = `${r.height}px`;
  const ct = Math.max(0, pr.top - r.top), cb = Math.max(0, r.bottom - pr.bottom);
  hud.style.clipPath = ct || cb ? `inset(${ct}px 0 ${cb}px 0)` : '';
}

// ---------------------------------------------------------------- per-frame
let last = 0, frameN = 0, perf = { acc: 0, n: 0, checked: false };
const _q = new THREE.Quaternion();

function updateRobot(dt) {
  if (S.raise && S.raiseUntil && S.t > S.raiseUntil) raiseHand(false);
  // scripted gestures
  let armT = S.raise ? 2.72 : 0, tiltOff = 0;
  if (robotAct) {
    const k = (S.t - robotAct.t0) / robotAct.dur;
    if (k >= 1) robotAct = null;
    else if (k >= 0) {
      const env = Math.sin(Math.PI * Math.min(1, k * 1.6)) > 0 ? Math.min(1, Math.sin(Math.PI * k) * 3) : 0;
      if (robotAct.type === 'wave') armT = 2.35 + Math.sin(k * Math.PI * 7) * 0.32 * env;
      if (robotAct.type === 'nod') tiltOff = -Math.sin(k * Math.PI * 4) * 0.16 * Math.sin(Math.PI * k);
      if (robotAct.type === 'toast') armT = k < 0.85 ? 2.05 + (k > 0.24 && k < 0.34 ? 0.18 * Math.sin((k - 0.24) / 0.1 * Math.PI) : 0) : 0;
    }
  }
  J.arm.target = armT;
  if (S.phase !== 'live') { J.pan.target = 0; J.tilt.target = -0.32; J.arm.target = 0; }
  // keep tracking the selected person (they move a little)
  if (S.phase === 'live' && S.lookName && S.lookName !== 'all' && !robotAct?.type?.match(/toast/)) {
    const p = robot.worldToLocal(headPos(people[S.lookName]));
    J.pan.target = Math.atan2(-p.x, -p.z);
    J.tilt.target = clamp(Math.atan2(p.y - 0.33, Math.hypot(p.x, p.z)), -0.4, 0.5);
  }
  const tiltBase = J.tilt.target;
  J.tilt.target = tiltBase + tiltOff;
  for (const j of Object.values(J)) j.update(dt);
  J.tilt.target = tiltBase;
  rig.pan.rotation.z = J.pan.x;
  rig.tilt.rotation.x = J.tilt.x;
  rig.arm.rotation.x = J.arm.x;
  sfx.servo((Math.abs(J.pan.v) + Math.abs(J.tilt.v) + Math.abs(J.arm.v) * 0.5) * 0.6);

  // screen
  S.screen = damp(S.screen, S.screenTarget, 3.2, dt);
  for (const m of screenMats) m.emissiveIntensity = S.screen * m.userData.full;
  const on = S.screen > 0.04;
  faceMeshes.forEach((m) => (m.visible = on));
  if (rig.mouth) {
    const talking = S.phase === 'live' && (robotAct?.type === 'toast' || S.raise);
    rig.mouth.scale.z = talking ? 1 + Math.abs(Math.sin(S.t * 11)) * 1.6 : damp(rig.mouth.scale.z, 1, 8, dt);
  }
}

function updatePeople(dt) {
  const list = Object.values(people);
  for (const p of list) {
    if (p.poseUntil && S.t > p.poseUntil) { p.poseUntil = 0; p.setPose('rest'); }
    if (S.t > p.focusUntil) {
      p.next -= dt;
      if (p.next <= 0) {
        p.next = 1.8 + Math.random() * 3.5;
        const others = list.filter((o) => o !== p);
        const r = Math.random();
        if (S.phase === 'live' && r < 0.42) p.lookAt = robotFace;
        else if (r < 0.85) p.lookAt = headPos(others[Math.floor(Math.random() * others.length)]);
        else p.lookAt = null;
        if (!p.poseUntil && Math.random() < 0.22) poseFor(p, 'talk', 1.6 + Math.random() * 1.6);
      }
    }
    p.setLook(p.lookAt);
    p.update(dt, S.t, 0.75);
  }
}

function updateCake(dt) {
  if (cakeAnim && !cakeAnim.relight) {
    const k = clamp((S.t - cakeAnim.t0) / 0.9, 0, 1);
    const s = k < 1 ? 1 + Math.sin(k * Math.PI) * 0.08 - (1 - ease(k)) : 1;
    dining.cake.scale.setScalar(Math.max(0.001, s));
    if (k >= 1) cakeAnim = null;
  }
  let lit = 0;
  dining.cakeFlames.forEach((f, i) => {
    if (blowAnim) {
      const k = clamp((S.t - blowAnim.t0 - 0.6 - i * 0.07) / 0.25, 0, 1);
      f.scale.setScalar(1 - k);
    }
    lit += f.scale.x;
  });
  if (dining.cakeLight) dining.cakeLight.intensity = dining.cake.visible ? (lit / Math.max(1, dining.cakeFlames.length)) * 1.4 * (0.9 + Math.random() * 0.15) * dining.cake.scale.x : 0;
  if (blowAnim && S.t - blowAnim.t0 > 2) blowAnim = null;
}

function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
  S.t += dt; frameN++;

  if (story) {
    story.t += dt;
    while (story && story.i < STORY.length && story.t >= STORY[story.i][0]) { STORY[story.i][1](); if (story) story.i++; }
  }
  if (camTween) {
    camTween.t += dt / camTween.dur;
    const k = ease(Math.min(1, camTween.t));
    camera.position.lerpVectors(camTween.from.pos, camTween.to.pos, k);
    controls.target.lerpVectors(camTween.from.tgt, camTween.to.tgt, k);
    if (camTween.t >= 1) camTween = null;
  }
  controls.update();
  camera.position.x = clamp(camera.position.x, -2.75, 2.75);
  camera.position.z = clamp(camera.position.z, -2.25, 2.25);
  camera.position.y = clamp(camera.position.y, 0.3, 2.5);

  updateRobot(dt);
  updatePeople(dt);
  updateCake(dt);
  dining.update(dt, S.t);
  rosaRoom.update(dt, S.t);

  scene.updateMatrixWorld();
  povHelper.getWorldPosition(povCam.position);
  povHelper.getWorldQuaternion(povCam.quaternion);

  // Rosa's in-room tablet texture
  if (S.phase === 'live' && frameN % 3 === 0) {
    renderer.shadowMap.needsUpdate = true;
    povCam.aspect = 4 / 3; povCam.updateProjectionMatrix();
    renderer.setRenderTarget(povRT); renderer.render(scene, povCam); renderer.setRenderTarget(null);
  }

  // main view
  finish.uniforms.uTime.value = S.t;
  renderer.shadowMap.needsUpdate = true;
  renderer.setScissorTest(false);
  composer.render(dt);

  // tablet (Rosa's point of view)
  const H = innerHeight;
  renderer.setRenderTarget(null);
  renderer.setScissorTest(true);
  const tr = $('#tabletHole').getBoundingClientRect();
  if (tr.width > 2 && tr.bottom > 0 && tr.top < H && S.phase !== 'idle') {
    povCam.aspect = tr.width / tr.height; povCam.updateProjectionMatrix();
    renderer.setViewport(tr.left, H - tr.bottom, tr.width, tr.height);
    renderer.setScissor(tr.left, H - tr.bottom, tr.width, tr.height);
    renderer.render(scene, povCam);
  }
  const rr = $('#roomHole').getBoundingClientRect();
  if (rr.width > 2 && rr.bottom > 0 && rr.top < H) {
    rosaRoom.camera.aspect = rr.width / rr.height; rosaRoom.camera.updateProjectionMatrix();
    renderer.setViewport(rr.left, H - rr.bottom, rr.width, rr.height);
    renderer.setScissor(rr.left, H - rr.bottom, rr.width, rr.height);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(rosaRoom.scene, rosaRoom.camera);
  }
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);

  syncHoles();
  updateLabels();

  // adaptive quality after warm-up
  if (!perf.checked && S.t > 1.5) {
    perf.acc += dt; perf.n++;
    if (perf.acc > 2.5) {
      perf.checked = true;
      const ms = (perf.acc / perf.n) * 1000;
      if (ms > 26 && !QUERY.has('hq')) {
        gtao.enabled = false; pixelRatio = 1; renderer.setPixelRatio(1); layout();
      }
    }
  }
  requestAnimationFrame(frame);
}

init().catch((e) => {
  console.error(e);
  $('.loader-sub').textContent = 'Something went wrong loading the scene. Please reload.';
});
