// people.js — stylized clay family members + Grandma Rosa's room.
// Exports: makePerson(opts), buildRosaRoom({ candleGltfScene })
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI;
const UP = new THREE.Vector3(0, 1, 0);
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Materials & textures
// ---------------------------------------------------------------------------
function canvasTex(w, h, draw, { color = true, repeat = null, wrap = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  if (wrap || repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

function clay(color, o = {}) {
  const c = new THREE.Color(color);
  const sheenColor = c.clone().lerp(new THREE.Color('#ffffff'), o.sheenMix ?? 0.3);
  const m = new THREE.MeshPhysicalMaterial({
    color: o.map ? 0xffffff : c,
    map: o.map || null,
    roughness: o.rough ?? 0.62,
    metalness: o.metal ?? 0,
    sheen: o.sheen ?? 0.35,
    sheenRoughness: o.sheenRough ?? 0.55,
    sheenColor,
    clearcoat: o.clearcoat ?? 0,
    clearcoatRoughness: o.clearcoatRough ?? 0.35,
    bumpMap: o.bump || null,
    bumpScale: o.bumpScale ?? 1,
    emissive: new THREE.Color(o.emissive ?? 0x000000),
    emissiveIntensity: o.emissiveIntensity ?? 1,
  });
  if (o.side) m.side = o.side;
  return m;
}

let _knitBump = null;
function knitBump() {
  if (_knitBump) return _knitBump;
  _knitBump = canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    // little V stitches
    for (let y = 0; y < h; y += 8) {
      for (let x = 0; x < w; x += 16) {
        const gr1 = g.createLinearGradient(x, y, x + 8, y + 8);
        gr1.addColorStop(0, '#c8c8c8'); gr1.addColorStop(1, '#6a6a6a');
        g.fillStyle = gr1;
        g.beginPath(); g.ellipse(x + 4, y + 4, 3.2, 5, -0.5, 0, PI * 2); g.fill();
        g.beginPath(); g.ellipse(x + 12, y + 4, 3.2, 5, 0.5, 0, PI * 2); g.fill();
      }
    }
  }, { color: false, repeat: [28, 14] });
  return _knitBump;
}

let _glassMat = null;
function glassMat() {
  if (_glassMat) return _glassMat;
  _glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.22,
    clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 1, envMapIntensity: 2.5,
    side: THREE.DoubleSide, depthWrite: false,
  });
  return _glassMat;
}
const liquidMats = {};
function liquidMat(kind) {
  if (liquidMats[kind]) return liquidMats[kind];
  const spec = {
    wine: { c: '#6a0f22', o: 0.94, e: '#2a0008' },
    juice: { c: '#ffa21f', o: 0.95, e: '#5a2a00' },
    water: { c: '#cfe9f5', o: 0.35, e: '#000000' },
  }[kind];
  liquidMats[kind] = new THREE.MeshPhysicalMaterial({
    color: spec.c, roughness: 0.12, transparent: true, opacity: spec.o, clearcoat: 1,
    emissive: spec.e, emissiveIntensity: 0.4, depthWrite: kind !== 'water',
  });
  return liquidMats[kind];
}

function shadowAll(obj, cast = true, recv = true) {
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = recv; } });
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
// Rounded limb along +Y from y=0 (radius r0) to y=len (radius r1), hemispherical caps.
function limbGeo(r0, r1, len, seg = 20, puff = 0) {
  const pts = [];
  const N = 7;
  for (let k = 0; k <= N; k++) {
    const a = -PI / 2 + (k / N) * (PI / 2);
    pts.push(new THREE.Vector2(Math.max(1e-4, r0 * Math.cos(a)), r0 * Math.sin(a)));
  }
  const M = 6;
  for (let k = 1; k < M; k++) {
    const t = k / M;
    pts.push(new THREE.Vector2(lerp(r0, r1, t) + puff * Math.sin(t * PI), len * t));
  }
  for (let k = 0; k <= N; k++) {
    const a = (k / N) * (PI / 2);
    pts.push(new THREE.Vector2(Math.max(1e-4, r1 * Math.cos(a)), len + r1 * Math.sin(a)));
  }
  return new THREE.LatheGeometry(pts, seg);
}

function placeSegment(mesh, a, b) {
  mesh.position.copy(a);
  const d = _tmpA.subVectors(b, a).normalize();
  mesh.quaternion.setFromUnitVectors(UP, d);
}
const _tmpA = new THREE.Vector3();

// Bend a flat (XY) feature geometry so it hugs a sphere of radius R (feature placed at surface).
function conform(geo, R, out = 0) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, p.getZ(i) - (x * x + y * y) / (2 * R) + out);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// Orient an object on a sphere (center 0) at yaw/pitch; local +Z = surface normal.
const _bm = new THREE.Matrix4();
function onSphere(obj, R, yaw, pitch, out = 0) {
  const n = V3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  obj.position.copy(n).multiplyScalar(R + out);
  const x = V3().crossVectors(UP, n).normalize();
  const y = V3().crossVectors(n, x);
  _bm.makeBasis(x, y, n);
  obj.quaternion.setFromRotationMatrix(_bm);
  return obj;
}

// Arc tube (torus segment) centred at bottom (smile) or top (brow) of the arc
function arcGeo(radius, tube, arc, smile = true) {
  const g = new THREE.TorusGeometry(radius, tube, 12, 40, arc);
  if (smile) { g.rotateZ(-PI / 2 - arc / 2); g.translate(0, radius, 0); }
  else { g.rotateZ(PI / 2 - arc / 2); g.translate(0, -radius, 0); }
  // round end caps
  const cap = new THREE.SphereGeometry(tube, 10, 8);
  const ends = [];
  for (const s of [-1, 1]) {
    const a = (smile ? -PI / 2 : PI / 2) + s * arc / 2;
    const c = cap.clone();
    c.translate(Math.cos(a) * radius, Math.sin(a) * radius + (smile ? radius : -radius), 0);
    ends.push(c);
  }
  const m = mergeGeometries([g.toNonIndexed(), ...ends.map((e) => e.toNonIndexed())]);
  return m;
}

// ---------------------------------------------------------------------------
// Springs
// ---------------------------------------------------------------------------
class Spring3 {
  constructor(v, w = 9, z = 0.85) { this.x = v.clone(); this.v = V3(); this.t = v.clone(); this.w = w; this.z = z; }
  step(dt) {
    const w = this.w, z = this.z;
    const ax = (this.t.x - this.x.x) * w * w - this.v.x * 2 * z * w;
    const ay = (this.t.y - this.x.y) * w * w - this.v.y * 2 * z * w;
    const az = (this.t.z - this.x.z) * w * w - this.v.z * 2 * z * w;
    this.v.x += ax * dt; this.v.y += ay * dt; this.v.z += az * dt;
    this.x.addScaledVector(this.v, dt);
  }
  snap(v) { this.x.copy(v); this.t.copy(v); this.v.set(0, 0, 0); }
}
class Spring1 {
  constructor(x = 0, w = 8, z = 0.9) { this.x = x; this.v = 0; this.t = x; this.w = w; this.z = z; }
  step(dt) { const a = (this.t - this.x) * this.w * this.w - this.v * 2 * this.z * this.w; this.v += a * dt; this.x += this.v * dt; }
}

// ---------------------------------------------------------------------------
// Style presets
// ---------------------------------------------------------------------------
const STYLES = {
  short:    { outfit: 'sweater',  headR: 0.118, eyeS: 1.0,  nose: 1.15, wf: 1.0,  fem: false, glasses: '#2b211d' },
  bun:      { outfit: 'top',      headR: 0.114, eyeS: 1.02, nose: 0.88, wf: 0.92, fem: true,  glasses: '#3a2a22' },
  pigtails: { outfit: 'dress',    headR: 0.13,  eyeS: 1.2,  nose: 0.72, wf: 0.95, fem: true,  child: true, glasses: '#c04a6a' },
  curly:    { outfit: 'hoodie',   headR: 0.121, eyeS: 1.08, nose: 0.95, wf: 0.94, fem: false, teen: true, glasses: '#222' },
  greyBun:  { outfit: 'cardigan', headR: 0.116, eyeS: 0.96, nose: 1.05, wf: 0.93, fem: true,  elder: true, glasses: '#b48d55' },
};

// Hairline: pitch boundary as a function of |yaw| (0 = front, PI = back)
const HAIRLINES = {
  short:    [[0, 0.50], [0.55, 0.45], [1.1, 0.24], [1.33, -0.10], [1.47, -0.08], [1.66, 0.24], [2.1, -0.22], [2.6, -0.42], [PI, -0.46]],
  bun:      [[0, 0.52], [0.5, 0.45], [1.0, 0.24], [1.38, 0.10], [1.75, 0.14], [2.2, -0.30], [2.7, -0.50], [PI, -0.52]],
  greyBun:  [[0, 0.58], [0.5, 0.48], [1.0, 0.20], [1.38, 0.06], [1.75, 0.12], [2.2, -0.30], [2.7, -0.48], [PI, -0.50]],
  pigtails: [[0, 0.33], [0.45, 0.31], [0.85, 0.18], [1.3, -0.02], [1.75, 0.04], [2.3, -0.34], [PI, -0.42]],
  curly:    [[0, 0.44], [0.6, 0.40], [1.15, 0.20], [1.45, 0.05], [1.7, 0.22], [2.2, -0.22], [PI, -0.36]],
};
function hairBoundary(style, yaw) {
  const pts = HAIRLINES[style] || HAIRLINES.short;
  const a = Math.abs(yaw);
  let b = pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a0, b0] = pts[i], [a1, b1] = pts[i + 1];
    if (a >= a0 && a <= a1) { b = lerp(b0, b1, smooth(0, 1, (a - a0) / (a1 - a0))); break; }
  }
  if (style === 'short') {
    // side-swept fringe on the person's left (+X): hairline dips in a soft swoop
    b -= 0.11 * Math.exp(-Math.pow((yaw - 0.32) / 0.28, 2));
    b += 0.04 * Math.exp(-Math.pow((yaw + 0.25) / 0.2, 2)); // parting side a bit higher
  }
  if (style === 'pigtails') b -= 0.03 * Math.cos(yaw * 9) * smooth(0.7, 0, Math.abs(yaw)); // scalloped bangs
  if (style === 'greyBun' || style === 'bun') { b -= 0.02 * Math.cos(yaw * 6) * smooth(0.9, 0.2, Math.abs(yaw)); b += 0.07 * Math.exp(-Math.pow(yaw / 0.32, 2)); }
  return b;
}

function hairGeometry(style, R) {
  const geo = style === 'curly' ? new THREE.SphereGeometry(R, 72, 48) : new THREE.SphereGeometry(R, 104, 72);
  const p = geo.attributes.position;
  const n = V3();
  for (let i = 0; i < p.count; i++) {
    n.set(p.getX(i), p.getY(i), p.getZ(i)).normalize();
    const yaw = Math.atan2(n.x, n.z);
    const pitch = Math.asin(clamp(n.y, -1, 1));
    const s = pitch - hairBoundary(style, yaw);
    const w = smooth(-0.035, 0.06, s);
    let T;
    const top = Math.max(0, n.y);
    switch (style) {
      case 'short': T = 0.011 + 0.022 * top * top + 0.008 * smooth(0.0, 0.8, n.z) * top + 0.006 * smooth(0.2, -0.6, n.z); break;
      case 'bun': T = 0.005 + 0.014 * top * top + 0.004 * smooth(0.3, -0.5, n.z); break;
      case 'greyBun': T = 0.012 + 0.014 * top + 0.012 * Math.pow(1 - Math.abs(n.z), 2) * smooth(-0.3, 0.3, n.y); break;
      case 'pigtails': T = 0.010 + 0.012 * top; break;
      case 'curly': T = 0.012 + 0.012 * top; break;
      default: T = 0.012;
    }
    // sculpted strands radiating from the crown
    const fadePole = Math.pow(Math.max(0, 1 - n.y * n.y), 0.6);
    const strands = style === 'curly' ? 0 : 0.0024 * Math.sin(yaw * 22 + pitch * 3) * fadePole;
    if (style === 'bun' || style === 'greyBun' || style === 'curly') T *= lerp(0.25, 1, smooth(0.0, 0.45, s) * 0.6 + smooth(0.3, -0.4, n.z) * 0.4);
    if ((style === 'bun' || style === 'greyBun' || style === 'pigtails') && n.z > -0.2) T -= 0.007 * Math.exp(-Math.pow(n.x / 0.035, 2)) * smooth(0.2, 0.7, n.y + n.z * 0.5);
    const r = R * 0.985 + w * (R * 0.015 + T + strands);
    p.setXYZ(i, n.x * r, n.y * r, n.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

function curlsGeometry(R, style) {
  const parts = [];
  const N = 540;
  const ga = PI * (3 - Math.sqrt(5));
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const rr = Math.sqrt(1 - y * y);
    const th = ga * i;
    const n = V3(Math.cos(th) * rr, y, Math.sin(th) * rr);
    const yaw = Math.atan2(n.x, n.z), pitch = Math.asin(n.y);
    const s = pitch - hairBoundary(style, yaw);
    if (s < 0.06) continue;
    const cr = 0.015 + rnd() * 0.006;
    const g = new THREE.IcosahedronGeometry(cr, 1);
    const nr = g.attributes.position.array.slice();
    for (let k = 0; k < nr.length; k++) nr[k] /= cr;
    g.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    const d = R + 0.008 + 0.012 * Math.max(0, n.y) + rnd() * 0.004;
    g.translate(n.x * d, n.y * d, n.z * d);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

function bunGeometry(r) {
  const g = new THREE.SphereGeometry(r, 40, 28);
  const p = g.attributes.position;
  const v = V3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i));
    const a = Math.atan2(v.z, v.x);
    const k = 1 + 0.05 * Math.sin(a * 5 + (v.y / r) * 5.5);
    v.multiplyScalar(k);
    p.setXYZ(i, v.x, v.y * 0.86, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// Face skin texture: soft blush + subtle shading (+ laugh lines for elders)
function headTexture(skin, elder) {
  const base = new THREE.Color(skin);
  const css = (c) => `#${c.getHexString()}`;
  return canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = css(base); g.fillRect(0, 0, w, h);
    // slightly warmer/darker under-chin
    const gr = g.createLinearGradient(0, h * 0.55, 0, h);
    gr.addColorStop(0, 'rgba(120,50,40,0)'); gr.addColorStop(1, 'rgba(120,50,40,0.18)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const uvx = (yaw) => ((PI / 2 + yaw) / (2 * PI)) * w;
    const uvy = (pitch) => ((PI / 2 - pitch) / PI) * h;
    for (const s of [-1, 1]) {
      const x = uvx(s * 0.52), y = uvy(-0.17);
      const rg = g.createRadialGradient(x, y, 0, x, y, 34);
      rg.addColorStop(0, 'rgba(236,96,92,0.42)'); rg.addColorStop(1, 'rgba(236,96,92,0)');
      g.fillStyle = rg; g.beginPath(); g.ellipse(x, y, 40, 30, 0, 0, PI * 2); g.fill();
    }
    // nose tip warmth
    {
      const x = uvx(0), y = uvy(-0.1);
      const rg = g.createRadialGradient(x, y, 0, x, y, 22);
      rg.addColorStop(0, 'rgba(220,100,90,0.25)'); rg.addColorStop(1, 'rgba(220,100,90,0)');
      g.fillStyle = rg; g.fillRect(x - 30, y - 30, 60, 60);
    }
    if (elder) {
      g.strokeStyle = 'rgba(120,60,50,0.28)'; g.lineWidth = 2.2; g.lineCap = 'round';
      for (const s of [-1, 1]) {
        // crow's feet
        const x = uvx(s * 0.62), y = uvy(0.02);
        for (let k = -1; k <= 1; k++) {
          g.beginPath(); g.moveTo(x, y + k * 6); g.lineTo(x + s * 14, y + k * 10); g.stroke();
        }
        // smile (nasolabial) lines
        g.beginPath();
        g.moveTo(uvx(s * 0.2), uvy(-0.14));
        g.quadraticCurveTo(uvx(s * 0.3), uvy(-0.28), uvx(s * 0.24), uvy(-0.42));
        g.stroke();
      }
      // forehead line
      g.strokeStyle = 'rgba(120,60,50,0.16)';
      g.beginPath(); g.moveTo(uvx(-0.25), uvy(0.38)); g.quadraticCurveTo(uvx(0), uvy(0.40), uvx(0.25), uvy(0.38)); g.stroke();
    }
  });
}

// Torso texture: base colour + outfit painting (lathe UVs: u=0.5 is front, v along profile index)
function torsoTexture(P, shirt, skin, vAtY) {
  const sc = new THREE.Color(shirt);
  const css = (c) => `#${new THREE.Color(c).getHexString()}`;
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = css(sc); g.fillRect(0, 0, w, h);
    const yPix = (y) => (1 - vAtY(y)) * h;
    const cx = w * 0.5;
    if (P.outfit === 'cardigan') {
      // cream blouse V
      g.fillStyle = '#f3ebdc';
      g.beginPath(); g.moveTo(cx - 62, yPix(0.53)); g.lineTo(cx, yPix(0.20)); g.lineTo(cx + 62, yPix(0.53)); g.closePath(); g.fill();
      // placket edges
      g.strokeStyle = css(sc.clone().multiplyScalar(0.8)); g.lineWidth = 7;
      g.beginPath(); g.moveTo(cx - 62, yPix(0.53)); g.lineTo(cx, yPix(0.20)); g.lineTo(cx + 62, yPix(0.53)); g.stroke();
      g.beginPath(); g.moveTo(cx, yPix(0.20)); g.lineTo(cx, yPix(0.0)); g.stroke();
      // ribbed hem
      g.fillStyle = css(sc.clone().multiplyScalar(0.88));
      g.fillRect(0, yPix(0.06), w, yPix(0.0) - yPix(0.06));
    } else if (P.outfit === 'top') {
      // scoop neckline
      g.fillStyle = css(skin);
      g.beginPath(); g.ellipse(cx, yPix(0.56), 70, yPix(0.43) - yPix(0.56), 0, 0, PI * 2); g.fill();
      g.strokeStyle = css(sc.clone().multiplyScalar(0.85)); g.lineWidth = 6;
      g.beginPath(); g.ellipse(cx, yPix(0.56), 70, yPix(0.43) - yPix(0.56), 0, 0, PI); g.stroke();
    } else if (P.outfit === 'sweater') {
      g.fillStyle = css(sc.clone().multiplyScalar(0.86));
      g.fillRect(0, yPix(0.06), w, yPix(0.0) - yPix(0.06));
      // subtle cable pattern stripes front
      g.strokeStyle = css(sc.clone().multiplyScalar(0.9)); g.lineWidth = 5;
      for (const dx of [-36, 36]) {
        g.beginPath();
        for (let y = yPix(0.47); y < yPix(0.07); y += 4) {
          const x = cx + dx + Math.sin(y * 0.18) * 7;
          if (y === yPix(0.47)) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    } else if (P.outfit === 'hoodie') {
      g.fillStyle = css(sc.clone().multiplyScalar(0.85));
      g.fillRect(0, yPix(0.06), w, yPix(0.0) - yPix(0.06));
      // small chest logo
      g.fillStyle = '#f2c14e';
      g.beginPath(); g.arc(cx + 34, yPix(0.36), 9, 0, PI * 2); g.fill();
    } else if (P.outfit === 'dress') {
      // tiny white polka dots
      g.fillStyle = 'rgba(255,255,255,0.75)';
      for (let y = 6; y < h; y += 26) for (let x = ((y / 26) % 2) * 13; x < w; x += 26) { g.beginPath(); g.arc(x, y, 3.2, 0, PI * 2); g.fill(); }
    }
  });
}

// ---------------------------------------------------------------------------
// Cups
// ---------------------------------------------------------------------------
function makeCup(kind) {
  const g = new THREE.Group();
  g.name = 'cup';
  let gripH, gripR;
  const glass = glassMat();
  if (kind === 'wine') {
    const prof = [
      [0.0005, 0], [0.032, 0.0], [0.033, 0.003], [0.02, 0.005], [0.005, 0.01], [0.0042, 0.02], [0.0042, 0.065],
      [0.012, 0.075], [0.028, 0.088], [0.038, 0.108], [0.040, 0.128], [0.037, 0.152], [0.033, 0.17],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const m = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), glass);
    m.renderOrder = 3;
    g.add(m);
    const lp = [[0.0005, 0.077], [0.012, 0.079], [0.027, 0.090], [0.035, 0.105], [0.0375, 0.118], [0.0005, 0.118]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const liq = new THREE.Mesh(new THREE.LatheGeometry(lp, 36), liquidMat('wine'));
    liq.renderOrder = 2;
    g.add(liq);
    gripH = 0.068; gripR = 0.006;
  } else {
    const water = kind === 'water';
    const R = water ? 0.033 : 0.031, H = water ? 0.105 : 0.09;
    const prof = [[0.0005, 0], [R * 0.9, 0], [R * 0.93, 0.004], [R, H]].map(([r, y]) => new THREE.Vector2(r, y));
    const outer = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), glass);
    outer.renderOrder = 3;
    g.add(outer);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.9, R * 0.9, 0.008, 36), glass);
    base.position.y = 0.004; base.renderOrder = 3; g.add(base);
    const fill = water ? 0.07 : 0.065;
    const liq = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.93, R * 0.88, fill, 36), liquidMat(kind));
    liq.position.y = 0.009 + fill / 2; liq.renderOrder = 2;
    g.add(liq);
    if (!water) {
      // a jaunty straw for the 7-year-old
      const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.13, 10), clay('#ff6b8a', { rough: 0.4 }));
      straw.position.set(0.008, 0.075, -0.004); straw.rotation.z = -0.25; straw.castShadow = true;
      g.add(straw);
    }
    gripH = H * 0.48; gripR = R;
  }
  g.userData = { gripH, gripR };
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}

// ---------------------------------------------------------------------------
// Person
// ---------------------------------------------------------------------------
const TORSO_PROFILE = [
  [0.0, 0.0], [0.13, 0.004], [0.168, 0.035], [0.18, 0.10], [0.176, 0.19], [0.168, 0.29], [0.165, 0.36],
  [0.155, 0.415], [0.128, 0.465], [0.085, 0.497], [0.045, 0.512], [0.0, 0.516],
];
const TORSO_DEPTH = 0.72;
const TORSO_PIVOT_Y = 0.05;
const SHOULDER_Y = 0.405; // in torso space
const ARM_A = 0.245, ARM_B = 0.215, HAND_OFF = 0.042;
const PALM_HALF = 0.036 * 0.58;
const GRIP_N = V3(0.93, 0, 0.36).normalize(); // right hand palm → cup (person-local)

export function makePerson(opts = {}) {
  const style = opts.hairStyle || 'short';
  const P = { ...(STYLES[style] || STYLES.short) };
  if (opts.outfit) P.outfit = opts.outfit;
  const skin = new THREE.Color(opts.skin || '#e8b896');
  const hairC = new THREE.Color(opts.hair || (style === 'greyBun' ? '#c4bfba' : '#3a2a20'));
  const shirtC = new THREE.Color(opts.shirt || { sweater: '#b85a3c', top: '#8c9a6b', dress: '#f5c842', hoodie: '#27345a', cardigan: '#b8a2d4' }[P.outfit]);
  const pantsC = new THREE.Color(opts.pants || (P.outfit === 'dress' ? '#f4efe6' : '#3b3f4c'));
  const wf = P.wf;
  const name = opts.name || 'person';

  const root = new THREE.Group();
  root.name = name;
  root.scale.setScalar(opts.scale || 1);

  // --- materials
  const skinMat = clay(skin, { rough: 0.52, sheen: 0.2, sheenMix: 0.3, emissive: skin.clone().multiplyScalar(0.04) });
  const headMat = clay(skin, { map: headTexture(skin, P.elder), rough: 0.5, sheen: 0.2, sheenMix: 0.3, emissive: skin.clone().multiplyScalar(0.04) });
  const knitty = P.outfit === 'sweater' || P.outfit === 'cardigan';
  const vAtY = (y) => {
    const pr = TORSO_PROFILE;
    for (let i = 0; i < pr.length - 1; i++) {
      if (y >= pr[i][1] && y <= pr[i + 1][1]) return (i + (y - pr[i][1]) / (pr[i + 1][1] - pr[i][1])) / (pr.length - 1);
    }
    return y < 0 ? 0 : 1;
  };
  const torsoMat = clay(shirtC, {
    map: torsoTexture(P, shirtC, skin, vAtY), rough: 0.78, sheen: knitty ? 0.35 : 0.2, sheenMix: 0.2,
    bump: knitty ? knitBump() : null, bumpScale: 0.6,
  });
  const sleeveMat = clay(shirtC, { rough: 0.78, sheen: knitty ? 0.35 : 0.2, sheenMix: 0.2, bump: knitty ? knitBump() : null, bumpScale: 0.6 });
  const trimMat = clay(shirtC.clone().multiplyScalar(0.84), { rough: 0.8, sheen: 0.5 });
  const pantsMat = clay(pantsC, { rough: 0.75, sheen: 0.35 });
  const shoeC = P.child ? '#d8465a' : P.elder ? '#6b4a3a' : P.teen ? '#f2f2f2' : '#3a2c26';
  const shoeMat = clay(shoeC, { rough: 0.5, clearcoat: P.child ? 0.6 : 0.2 });
  const hairMat = clay(hairC, { rough: 0.58, sheen: style === 'greyBun' ? 0.4 : 0.25, sheenMix: 0.15, clearcoat: style === 'curly' ? 0.05 : 0.18, clearcoatRough: 0.5 });
  const darkMat = new THREE.MeshPhysicalMaterial({ color: '#1e1512', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1 });
  const browMat = clay(style === 'greyBun' ? '#a9a39c' : hairC.clone().multiplyScalar(0.8), { rough: 0.7 });
  const mouthMat = new THREE.MeshStandardMaterial({ color: '#4a1a1d', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const lipMat = clay(skin.clone().lerp(new THREE.Color('#b8474e'), 0.55), { rough: 0.5 });

  // --- lower body (static)
  const lower = new THREE.Group();
  root.add(lower);
  const hips = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), pantsMat);
  hips.scale.set(0.17 * wf, 0.095, 0.15); hips.position.set(0, 0.085, -0.01);
  lower.add(hips);
  for (const s of [-1, 1]) {
    const hipP = V3(s * 0.085 * wf, 0.09, 0.0), knee = V3(s * 0.095 * wf, 0.085, 0.39), ankle = V3(s * 0.1 * wf, -0.37, 0.42);
    const th = new THREE.Mesh(limbGeo(0.078, 0.064, hipP.distanceTo(knee), 22), pantsMat);
    placeSegment(th, hipP, knee); lower.add(th);
    const sh = new THREE.Mesh(limbGeo(0.058, 0.045, knee.distanceTo(ankle), 20), pantsMat);
    placeSegment(sh, knee, ankle); lower.add(sh);
    const shoe = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), shoeMat);
    shoe.scale.set(0.05, 0.038, 0.09); shoe.position.set(ankle.x, -0.405, ankle.z + 0.04);
    lower.add(shoe);
  }
  if (P.outfit === 'dress') {
    // flared skirt draped over the lap
    const prof = [[0.0, 0.2], [0.12, 0.2], [0.165, 0.16], [0.21, 0.09], [0.245, 0.03], [0.25, 0.005], [0.23, -0.005]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const skirtGeo = new THREE.LatheGeometry(prof, 48);
    const p = skirtGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const a = Math.atan2(x, z);
      const lowness = smooth(0.2, 0.0, y);
      const fold = 1 + 0.06 * Math.sin(a * 9) * lowness;
      x *= fold * wf; z *= fold;
      if (z > 0) z *= 1 + 0.9 * lowness;
      p.setXYZ(i, x, y, z);
    }
    skirtGeo.computeVertexNormals();
    const skirt = new THREE.Mesh(skirtGeo, clay(shirtC, { rough: 0.7, sheen: 0.6, side: THREE.DoubleSide }));
    lower.add(skirt);
  }

  // --- torso
  const torso = new THREE.Group();
  torso.position.y = TORSO_PIVOT_Y;
  torso.rotation.order = 'YXZ';
  root.add(torso);
  const torsoGeo = new THREE.LatheGeometry(TORSO_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)), 48, PI);
  const torsoMesh = new THREE.Mesh(torsoGeo, torsoMat);
  torsoMesh.scale.set(wf, 1, TORSO_DEPTH);
  torso.add(torsoMesh);
  const rAtY = (y) => {
    const pr = TORSO_PROFILE;
    for (let i = 0; i < pr.length - 1; i++) if (y >= pr[i][1] && y <= pr[i + 1][1]) return lerp(pr[i][0], pr[i + 1][0], (y - pr[i][1]) / (pr[i + 1][1] - pr[i][1]));
    return 0;
  };
  const frontZ = (y) => rAtY(y) * TORSO_DEPTH;

  // neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.047, 0.13, 24), skinMat);
  neck.position.set(0, 0.505, 0.0);
  torso.add(neck);

  // outfit details
  if (P.outfit === 'sweater') {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 12, 32), trimMat);
    collar.rotation.x = PI / 2; collar.position.set(0, 0.498, 0.004); collar.scale.set(1, 0.85, 1);
    torso.add(collar);
  } else if (P.outfit === 'hoodie') {
    const hood = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.034, 14, 32, PI * 1.25), sleeveMat);
    hood.rotation.set(PI / 2 - 0.35, 0, PI / 2 + PI * 0.625 - PI / 2 + PI / 2);
    hood.position.set(0, 0.49, -0.025);
    torso.add(hood);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.012, 10, 32), trimMat);
    ring.rotation.x = PI / 2; ring.position.set(0, 0.505, 0.0); torso.add(ring);
    const strMat = clay('#f0eee8', { rough: 0.6 });
    for (const s of [-1, 1]) {
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.1, 8), strMat);
      st.position.set(s * 0.028, 0.43, frontZ(0.43) + 0.008); st.rotation.x = 0.12; torso.add(st);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.014, 8), clay('#c9c4bb'));
      tip.position.set(s * 0.028, 0.375, frontZ(0.375) + 0.012); torso.add(tip);
    }
    const pocket = new THREE.Mesh(new RoundedBoxGeometry(0.19, 0.075, 0.02, 3, 0.01), trimMat);
    pocket.position.set(0, 0.17, frontZ(0.17) - 0.002);
    torso.add(pocket);
  } else if (P.outfit === 'cardigan') {
    const btnMat = clay('#f6efe2', { rough: 0.3, clearcoat: 0.8 });
    for (const y of [0.29, 0.22, 0.15, 0.08]) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 14, 10), btnMat);
      b.scale.z = 0.5; b.position.set(0, y, frontZ(y) + 0.001); torso.add(b);
    }
    // pearl necklace in the V
    const pearl = clay('#fbf6ee', { rough: 0.25, clearcoat: 1, sheen: 0.8 });
    const pg = new THREE.SphereGeometry(0.0062, 10, 8);
    for (let i = 0; i <= 14; i++) {
      const a = -PI * 0.42 + (i / 14) * PI * 0.84;
      const x = Math.sin(a) * 0.052, y = 0.468 - Math.cos(a) * 0.045;
      const pm = new THREE.Mesh(pg, pearl); pm.position.set(x, y, Math.max(frontZ(y), 0.03) + 0.004); torso.add(pm);
    }
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.013, 10, 32), trimMat);
    collar.rotation.x = PI / 2; collar.position.set(0, 0.5, -0.006); collar.scale.set(1, 0.9, 1); torso.add(collar);
  } else if (P.outfit === 'top') {
    const gold = new THREE.MeshPhysicalMaterial({ color: '#d4a84f', metalness: 1, roughness: 0.3 });
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.0018, 6, 40, PI * 0.9), gold);
    chain.rotation.set(-1.15, 0, -PI / 2 - PI * 0.45); chain.position.set(0, 0.49, 0.02); torso.add(chain);
    const pend = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), gold);
    pend.position.set(0, 0.437, frontZ(0.437) + 0.004); torso.add(pend);
  } else if (P.outfit === 'dress') {
    const white = clay('#fffaf2', { rough: 0.6 });
    for (const sd of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(0.034, 20, 12), white);
      c.scale.set(1.0, 0.32, 0.8);
      c.position.set(sd * 0.03, 0.49, 0.042); c.rotation.set(0.45, 0, sd * -0.35);
      torso.add(c);
    }
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), clay('#ff6f91', { rough: 0.4 }));
    bow.position.set(0, 0.475, 0.066); torso.add(bow);
  }

  // --- head
  const head = new THREE.Group();
  head.name = name + '_head';
  head.rotation.order = 'YXZ';
  head.position.set(0, 0.525, 0.005);
  torso.add(head);
  const R = P.headR;
  const face = new THREE.Group(); // scaled egg space; features on sphere radius R
  face.position.set(0, R * 0.93, 0.014);
  face.scale.set(1, 1.04, 0.98);
  head.add(face);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(R, 56, 40), headMat);
  face.add(skull);
  // jaw/cheek fullness
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(R * 0.8, 40, 28), headMat);
  jaw.position.set(0, -R * 0.3, R * 0.07); jaw.scale.set(1.0, 0.8, 0.95);
  face.add(jaw);

  // ears
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.03, 20, 14), skinMat);
    onSphere(ear, R, s * 1.52, -0.05, -0.006);
    ear.scale.set(0.8, 1.05, 0.42);
    const inner = new THREE.Mesh(new THREE.SphereGeometry(0.016, 14, 10), clay(skin.clone().lerp(new THREE.Color('#c0605a'), 0.25)));
    inner.position.set(0, 0, 0.008); inner.scale.set(1, 1.1, 0.4);
    ear.add(inner);
    face.add(ear);
  }

  // eyes
  const eyeS = P.eyeS;
  const eyes = [];
  const eyeYaw = P.child ? 0.37 : 0.34;
  const eyePitch = P.child ? -0.02 : 0.02;
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const s of [-1, 1]) {
    const eg = new THREE.Group();
    onSphere(eg, R, s * eyeYaw, eyePitch, -0.004);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0175 * eyeS, 24, 18), darkMat);
    eye.scale.set(0.8, 1.08, 0.5);
    eg.add(eye);
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.0046 * eyeS, 10, 8), hlMat);
    hl.position.set(0.0045 * eyeS, 0.0068 * eyeS, 0.0078 * eyeS);
    eg.add(hl);
    const hl2 = new THREE.Mesh(new THREE.SphereGeometry(0.002 * eyeS, 8, 6), hlMat);
    hl2.position.set(-0.004 * eyeS, -0.006 * eyeS, 0.0075 * eyeS);
    eg.add(hl2);
    face.add(eg);
    eyes.push(eg);
    if (P.elder) {
      // soft upper lid gives a kind, slightly sleepy look
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.019 * eyeS, 20, 12, 0, PI * 2, 0, PI * 0.42), skinMat);
      lid.scale.set(0.95, 1.0, 0.62);
      lid.rotation.x = -0.25;
      lid.position.set(0, 0.0015, 0.0005);
      eg.add(lid);
    }
  }
  // brows
  const brows = [];
  for (const s of [-1, 1]) {
    const bg = new THREE.Group();
    onSphere(bg, R, s * (eyeYaw + 0.02), eyePitch + 0.2 + (P.child ? 0.02 : 0), 0.0);
    const bgeo = conform(arcGeo(0.032, P.elder ? 0.0052 : 0.006, 1.05, false), R, 0.001);
    const b = new THREE.Mesh(bgeo, browMat);
    b.rotation.z = -s * 0.1;
    bg.add(b);
    face.add(bg);
    brows.push(bg);
  }
  // nose
  {
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.02 * P.nose, 24, 16), clay(skin.clone().lerp(new THREE.Color('#d9786a'), 0.12), { rough: 0.5, sheen: 0.3 }));
    onSphere(nose, R, 0, -0.1, -0.004);
    nose.scale.set(1.05, 0.88, 0.85);
    face.add(nose);
  }
  // cheeks (soft apples)
  const cheeks = [];
  for (const s of [-1, 1]) {
    const cg = new THREE.Group();
    onSphere(cg, R, s * 0.5, -0.17, -0.017);
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.032, 20, 14), clay(skin.clone().lerp(new THREE.Color('#f07f78'), 0.2), { rough: 0.5 }));
    c.scale.set(1, 0.82, 0.5);
    cg.add(c);
    face.add(cg);
    cheeks.push(cg);
  }
  // mouth
  const mouth = new THREE.Group();
  onSphere(mouth, R, 0, -0.33, 0.0);
  face.add(mouth);
  const mSmile = new THREE.Mesh(conform(arcGeo(0.027, 0.0038, 1.8, true), R, 0.001), mouthMat);
  const mNeutral = new THREE.Mesh(conform(arcGeo(0.05, 0.0036, 0.6, true), R, 0.001), mouthMat);
  mNeutral.position.y = 0.006;
  const mBig = new THREE.Group();
  {
    const dg = new THREE.CircleGeometry(1, 32, PI, PI); dg.scale(0.031, 0.025, 1);
    mBig.add(new THREE.Mesh(conform(dg, R, 0.0015), mouthMat));
    const tg = new THREE.CircleGeometry(1, 24, PI, PI); tg.scale(0.017, 0.010, 1); tg.translate(0, -0.014, 0);
    const tongue = new THREE.Mesh(conform(tg, R, 0.0022), new THREE.MeshStandardMaterial({ color: '#e0707a', roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    mBig.add(tongue);
    const teeth = new THREE.PlaneGeometry(0.036, 0.0055); teeth.translate(0, -0.0032, 0);
    mBig.add(new THREE.Mesh(conform(teeth, R, 0.0024), new THREE.MeshStandardMaterial({ color: '#fbf7f0', roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
    // upper lip line
    const ul = new THREE.Mesh(conform(arcGeo(0.2, 0.0035, 0.16, true), R, 0.0015), mouthMat);
    mBig.add(ul);
    mBig.position.y = 0.005;
  }
  const mO = new THREE.Group();
  {
    const ring = new THREE.Mesh(conform(new THREE.TorusGeometry(0.011, 0.0055, 10, 28), R, 0.004), lipMat);
    mO.add(ring);
    const hole = new THREE.Mesh(conform(new THREE.CircleGeometry(0.0115, 24), R, 0.003), mouthMat);
    mO.add(hole);
    mO.position.y = -0.002;
    mO.scale.set(1, 1.15, 1);
  }
  mouth.add(mSmile, mNeutral, mBig, mO);
  const mouths = { smile: mSmile, neutral: mNeutral, big: mBig, o: mO };
  const mouthW = {};
  for (const k in mouths) mouthW[k] = new Spring1(k === 'smile' ? 1 : 0, 14, 1);
  const baseOScale = mO.scale.clone();

  // hair
  const hair = new THREE.Mesh(hairGeometry(style, R), hairMat);
  face.add(hair);
  if (style === 'curly') face.add(new THREE.Mesh(curlsGeometry(R, style), hairMat));
  if (style === 'bun' || style === 'greyBun') {
    const br = style === 'bun' ? 0.054 : 0.05;
    const bun = new THREE.Mesh(bunGeometry(br), hairMat);
    const pitch = style === 'bun' ? 0.62 : 0.95;
    onSphere(bun, R, PI, pitch, br * 0.75);
    face.add(bun);
    if (style === 'greyBun') {
      // tortoiseshell hair pin
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.09, 8), clay('#7a4a2a', { rough: 0.3, clearcoat: 1 }));
      pin.position.set(0.0, 0.0, 0.0); pin.rotation.set(0.0, 0.0, 1.0);
      bun.add(pin);
    } else {
      const band = new THREE.Mesh(new THREE.TorusGeometry(br * 0.62, 0.006, 8, 24), clay('#5b6b48'));
      band.position.z = -br * 0.55; bun.add(band);
    }
  }
  if (style === 'pigtails') {
    const tieMat = clay('#ff6f91', { rough: 0.4, clearcoat: 0.5 });
    for (const s of [-1, 1]) {
      const pg = new THREE.Group();
      onSphere(pg, R, s * 1.95, 0.02, 0.012);
      face.add(pg);
      const tie = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), tieMat);
      pg.add(tie);
      const prof = [[0.0005, 0], [0.016, 0.0], [0.03, -0.03], [0.034, -0.06], [0.027, -0.095], [0.012, -0.125], [0.0005, -0.135]]
        .map(([r, y]) => new THREE.Vector2(r, y));
      const tg = new THREE.LatheGeometry(prof.reverse(), 24);
      const tail = new THREE.Mesh(tg, hairMat);
      tail.position.set(0, 0, 0.012);
      // tail droops down and out; parent group z is outward normal
      tail.rotation.set(0.0, 0, 0);
      const holder = new THREE.Group();
      holder.add(tail);
      // align: tail local -Y should point down/outward in face space → set world-ish via quaternion
      pg.add(holder);
      // compute holder rotation so tail (-Y) points along desired dir in face space
      const want = V3(s * 0.55, -0.85, -0.25).normalize();
      const qInv = pg.quaternion.clone().invert();
      const wantLocal = want.applyQuaternion(qInv);
      holder.quaternion.setFromUnitVectors(V3(0, -1, 0), wantLocal);
    }
  }
  if (opts.partyHat) {
    const hatTex = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#5ec4c9'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ff6f91';
      for (let i = -4; i < 8; i++) { g.save(); g.translate(i * 40, 0); g.rotate(0.5); g.fillRect(0, -50, 16, 400); g.restore(); }
      g.fillStyle = '#ffe066';
      for (let i = 0; i < 18; i++) { g.beginPath(); g.arc((i * 61) % w, (i * 97) % h, 7, 0, PI * 2); g.fill(); }
    });
    const hat = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.056, 0.15, 40, 1, true), clay('#ffffff', { map: hatTex, rough: 0.5, side: THREE.DoubleSide }));
    cone.position.y = 0.075;
    hat.add(cone);
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.018, 2), clay('#ffe066', { rough: 0.9, sheen: 1 }));
    pom.position.y = 0.152; hat.add(pom);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.006, 8, 32), clay('#ffe066', { rough: 0.8, sheen: 1 }));
    rim.rotation.x = PI / 2; rim.position.y = 0.004; hat.add(rim);
    const n = V3(Math.sin(-0.5) * Math.cos(1.2), Math.sin(1.2), Math.cos(-0.5) * Math.cos(1.2));
    hat.position.copy(n).multiplyScalar(R + 0.012);
    hat.quaternion.setFromUnitVectors(UP, n);
    face.add(hat);
  }
  if (opts.glasses) {
    const gm = new THREE.MeshPhysicalMaterial({ color: P.glasses, roughness: 0.3, metalness: P.elder ? 0.9 : 0.1, clearcoat: 1 });
    const lensMat = new THREE.MeshPhysicalMaterial({ color: '#dfefff', transparent: true, opacity: 0.12, roughness: 0, clearcoat: 1, envMapIntensity: 3, depthWrite: false });
    const rimR = 0.025 * Math.max(1, eyeS);
    const thick = P.elder ? 0.0022 : 0.0032;
    for (const s of [-1, 1]) {
      const rg = new THREE.Group();
      onSphere(rg, R, s * eyeYaw, eyePitch + 0.01, 0.013);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(rimR, thick, 8, 36), gm);
      rim.scale.set(1.08, P.elder ? 0.86 : 0.9, 1);
      rg.add(rim);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(rimR, 30), lensMat);
      lens.scale.copy(rim.scale);
      lens.renderOrder = 4;
      rg.add(lens);
      face.add(rg);
      // temple arm toward ear
      const a = V3(), b = V3();
      rg.updateMatrix();
      a.set(s * rimR * 1.08, 0.002, 0).applyMatrix4(rg.matrix);
      const eg = new THREE.Object3D(); onSphere(eg, R, s * 1.42, 0.07, 0.004); b.copy(eg.position);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(thick * 0.9, thick * 0.9, a.distanceTo(b), 6), gm);
      arm.position.copy(a).add(b).multiplyScalar(0.5);
      arm.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
      face.add(arm);
    }
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.012, thick * 0.9, 6, 12, PI * 0.8), gm);
    onSphere(bridge, R, 0, eyePitch + 0.02, 0.018);
    bridge.rotateZ(PI * 0.1);
    face.add(bridge);
  }

  // --- arms
  const shoulderMat = sleeveMat;
  const arms = {};
  for (const [key, side] of [['L', 1], ['R', -1]]) {
    const sh = new THREE.Mesh(new THREE.SphereGeometry(P.outfit === 'dress' ? 0.066 : 0.052, 24, 16), shoulderMat);
    sh.position.set(side * 0.148 * wf, SHOULDER_Y + 0.004, -0.005);
    if (P.outfit === 'dress') sh.scale.set(1, 0.9, 1);
    torso.add(sh);
    const upper = new THREE.Mesh(limbGeo(0.05, 0.043, ARM_A, 20, 0.004), sleeveMat);
    const fore = new THREE.Mesh(limbGeo(0.043, 0.036, ARM_B, 20), sleeveMat);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.009, 8, 24), P.outfit === 'dress' ? skinMat : trimMat);
    cuff.rotation.x = PI / 2; cuff.position.y = ARM_B - 0.006;
    fore.add(cuff);
    if (P.outfit === 'dress') { fore.material = skinMat; cuff.visible = false; }
    const hand = new THREE.Group();
    const mitt = new THREE.Mesh(new THREE.SphereGeometry(0.036, 24, 16), skinMat);
    mitt.scale.set(1.0, 0.58, 1.3); mitt.position.z = HAND_OFF;
    hand.add(mitt);
    const ts = -side;
    const thumb = new THREE.Mesh(new THREE.SphereGeometry(0.014, 14, 10), skinMat);
    thumb.scale.set(1, 0.9, 1.9); thumb.position.set(ts * 0.03, 0.002, 0.04); thumb.rotation.y = ts * 0.55;
    hand.add(thumb);
    const wrist = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), skinMat);
    wrist.position.z = 0.006; hand.add(wrist);
    root.add(upper, fore, hand);
    arms[key] = {
      side, upper, fore, hand,
      S: V3(), H: new Spring3(V3(side * 0.16, 0.3, 0.3), 9, 0.82),
      f: new Spring3(V3(0, 0, 1), 11, 0.9), p: new Spring3(V3(0, -1, 0), 11, 0.9),
      pole: new Spring3(V3(side * 0.6, -1, -0.4).normalize(), 7, 1),
      osc: new Spring1(0, 6, 1),
    };
  }

  // --- cup
  let cup = null;
  const cupKind = opts.cup && opts.cup !== 'none' ? opts.cup : null;
  if (cupKind) { cup = makeCup(cupKind); root.add(cup); }
  const cupState = { attached: true, pos: V3() };

  shadowAll(root);
  // glasses lenses & glass shouldn't cast heavy shadows
  root.traverse((o) => { if (o.isMesh && o.material && o.material.transparent && o.material.opacity < 0.5) o.castShadow = false; });

  // --- state
  let pose = 'rest';
  let expression = 'smile';
  let lookTarget = null;
  const lean = new Spring1(0, 5, 0.9);
  const lookYaw = new Spring1(0, 6, 0.9), lookPitch = new Spring1(0, 6, 0.9);
  const squint = new Spring1(0, 10, 1), cheekUp = new Spring1(0, 10, 1), browUp = new Spring1(0, 10, 1), puff = new Spring1(0, 10, 1);
  const phase = Math.random() * 100;
  let blinkT = 1 + Math.random() * 3, blinkPhase = -1;
  let initialized = false;

  const tabletGrip = {
    L: V3(0.13, 0.36, 0.27), R: V3(-0.13, 0.36, 0.27),
    fL: V3(0, 1, 0.2).normalize(), fR: V3(0, 1, 0.2).normalize(),
    pL: V3(-1, 0, 0), pR: V3(1, 0, 0),
  };

  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = V3(), tmpV2 = V3();

  function tableLocalY(tableYWorld) {
    root.updateWorldMatrix(true, false);
    const p = V3(0, 0, 0.35).applyMatrix4(root.matrixWorld);
    p.y = tableYWorld;
    tmpM.copy(root.matrixWorld).invert();
    return p.applyMatrix4(tmpM).y;
  }

  function gripFromCup(C) {
    // hand centre that grips a cup standing with base at C
    const off = PALM_HALF + (cup ? cup.userData.gripR : 0.03) + 0.002;
    return V3(C.x - GRIP_N.x * off, C.y + (cup ? cup.userData.gripH : 0.05), C.z - GRIP_N.z * off);
  }
  function cupFromHand(H) {
    const off = PALM_HALF + (cup ? cup.userData.gripR : 0.03) + 0.002;
    return V3(H.x + GRIP_N.x * off, H.y - (cup ? cup.userData.gripH : 0.05), H.z + GRIP_N.z * off);
  }

  function targets(t, tl) {
    const T = {
      L: { H: V3(0.165, tl + 0.022, 0.36), f: V3(-0.25, 0, 1), p: V3(0, -1, 0), pole: V3(0.7, -1, -0.5), osc: 0 },
      R: { H: V3(-0.165, tl + 0.022, 0.36), f: V3(0.25, 0, 1), p: V3(0, -1, 0), pole: V3(-0.7, -1, -0.5), osc: 0 },
      lean: 0, wantsCup: !!cup, cupPose: null,
    };
    const restCup = V3(-0.115, tl, 0.39);
    const gripF = V3(-GRIP_N.z, 0.15, GRIP_N.x).normalize(); // fingers wrap forward around glass
    const gripRest = () => ({ H: gripFromCup(restCup), f: gripF.clone(), p: GRIP_N.clone(), pole: V3(-0.9, -1, -0.4), osc: 0 });
    if (cup) T.R = gripRest();
    T.restCup = restCup;
    switch (pose) {
      case 'toast': {
        const C = V3(-0.035, 0.5, 0.44);
        T.R = { H: gripFromCup(C), f: gripF.clone(), p: GRIP_N.clone(), pole: V3(-1, -0.7, -0.2), osc: 1, kind: 'toast' };
        if (!cup) T.R = { H: V3(-0.06, 0.62, 0.36), f: V3(0, 1, 0.3), p: V3(1, 0, 0), pole: V3(-1, -0.7, -0.2), osc: 1, kind: 'toast' };
        T.lean = 0.1;
        break;
      }
      case 'wave':
        T.L = { H: V3(0.29, 0.73, 0.15), f: V3(0, 1, 0.08), p: V3(0, 0.05, 1), pole: V3(1, -0.55, -0.1), osc: 1, kind: 'wave' };
        T.lean = -0.02;
        break;
      case 'clap':
        T.wantsCup = false;
        T.L = { H: V3(0.022, 0.45, 0.30), f: V3(0.0, 0.55, 1), p: V3(-1, 0, 0), pole: V3(1, -1, -0.3), osc: 1, kind: 'clap' };
        T.R = { H: V3(-0.022, 0.45, 0.30), f: V3(0.0, 0.55, 1), p: V3(1, 0, 0), pole: V3(-1, -1, -0.3), osc: 1, kind: 'clap' };
        T.lean = 0.04;
        break;
      case 'raiseHand':
        T.wantsCup = false;
        T.R = { H: V3(-0.25, 0.88, 0.12), f: V3(0, 1, 0.05), p: V3(0, 0, 1), pole: V3(-1, -0.4, -0.1), osc: 1, kind: 'raise' };
        T.lean = -0.03;
        break;
      case 'talk':
        T.L = { H: V3(0.15, tl + 0.1, 0.3), f: V3(-0.25, 0.25, 1), p: V3(-0.45, 0.9, 0), pole: V3(0.8, -1, -0.4), osc: 1, kind: 'talk' };
        break;
      case 'blow':
        T.lean = 0.32;
        T.L.H.set(0.18, tl + 0.022, 0.31);
        if (!cup) T.R.H.set(-0.18, tl + 0.022, 0.31);
        break;
      case 'holdTablet':
        T.wantsCup = false;
        T.L = { H: tabletGrip.L.clone(), f: tabletGrip.fL.clone(), p: tabletGrip.pL.clone(), pole: V3(0.9, -1, -0.5), osc: 0 };
        T.R = { H: tabletGrip.R.clone(), f: tabletGrip.fR.clone(), p: tabletGrip.pR.clone(), pole: V3(-0.9, -1, -0.5), osc: 0 };
        T.lean = 0.03;
        break;
      default: break;
    }
    return T;
  }

  function solveArm(A, S, W, pole, E) {
    const d0 = tmpV.subVectors(W, S);
    let d = d0.length();
    const u = d0.clone().divideScalar(Math.max(d, 1e-5));
    d = clamp(d, Math.abs(ARM_A - ARM_B) + 0.01, ARM_A + ARM_B - 0.002);
    const x = (ARM_A * ARM_A - ARM_B * ARM_B + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, ARM_A * ARM_A - x * x));
    const pv = pole.clone().addScaledVector(u, -pole.dot(u));
    if (pv.lengthSq() < 1e-6) pv.set(0, -1, 0);
    pv.normalize();
    E.copy(S).addScaledVector(u, x).addScaledVector(pv, h);
    return S.clone().addScaledVector(u, d); // reachable wrist
  }

  function update(dt, t, tableYWorld = 0.75) {
    dt = Math.min(dt, 1 / 20);
    const tl = tableLocalY(tableYWorld);
    const T = targets(t, tl);

    // cup logic (right hand)
    if (cup) {
      const R = arms.R;
      if (!initialized) { cupState.attached = true; cupState.pos.copy(T.restCup); }
      if (cupState.attached && !T.wantsCup) {
        // put the glass back down first
        if (cupState.pos.distanceTo(T.restCup) < 0.012) cupState.attached = false;
        else { const g = T.R; T.R = { H: gripFromCup(T.restCup), f: V3(-GRIP_N.z, 0.15, GRIP_N.x).normalize(), p: GRIP_N.clone(), pole: V3(-0.9, -1, -0.4), osc: 0 }; void g; }
      } else if (!cupState.attached && T.wantsCup) {
        const gp = gripFromCup(cupState.pos);
        if (R.H.x.distanceTo(gp) < 0.02) cupState.attached = true;
        else T.R = { H: gp, f: V3(-GRIP_N.z, 0.15, GRIP_N.x).normalize(), p: GRIP_N.clone(), pole: V3(-0.9, -1, -0.4), osc: 0 };
      }
    }

    for (const k of ['L', 'R']) {
      const A = arms[k], tg = T[k];
      A.H.t.copy(tg.H); A.f.t.copy(tg.f).normalize(); A.p.t.copy(tg.p).normalize(); A.pole.t.copy(tg.pole).normalize();
      A.osc.t = tg.osc; A.kind = tg.kind || A.kind;
      if (!initialized) { A.H.snap(tg.H); A.f.snap(A.f.t); A.p.snap(A.p.t); A.pole.snap(A.pole.t); A.osc.x = tg.osc; }
    }
    lean.t = T.lean;
    // expression targets
    const ex = pose === 'blow' ? 'o' : expression;
    for (const k in mouthW) mouthW[k].t = k === ex ? 1 : 0;
    squint.t = ex === 'big' ? 1 : ex === 'smile' ? 0.15 : 0;
    cheekUp.t = ex === 'big' ? 1 : ex === 'smile' ? 0.4 : 0;
    browUp.t = ex === 'big' ? 1 : ex === 'o' ? 0.6 : 0;
    puff.t = ex === 'o' ? 1 : 0;

    // look
    let ty = 0, tp = 0;
    if (lookTarget) {
      head.parent.updateWorldMatrix(true, false);
      const lp = head.parent.worldToLocal(tmpV2.copy(lookTarget));
      lp.sub(head.position); lp.y -= R * 0.9;
      // yaw computed in torso space but torso itself follows a fraction → total target relative to root
      ty = clamp(Math.atan2(lp.x, lp.z) + torso.rotation.y, -1.1, 1.1);
      tp = clamp(-Math.atan2(lp.y, Math.hypot(lp.x, lp.z)) + torso.rotation.x, -0.55, person.lookPitchDownMax);
    }
    lookYaw.t = ty; lookPitch.t = tp;

    // integrate springs with substeps
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      for (const k of ['L', 'R']) { const A = arms[k]; A.H.step(h); A.f.step(h); A.p.step(h); A.pole.step(h); A.osc.step(h); }
      lean.step(h); lookYaw.step(h); lookPitch.step(h);
      for (const k in mouthW) mouthW[k].step(h);
      squint.step(h); cheekUp.step(h); browUp.step(h); puff.step(h);
    }
    if (!initialized) { lean.x = lean.t; initialized = true; }

    // torso: lean, breathing, sway, follow look a little
    const br = Math.sin((t + phase) * (2 * PI / 4.2));
    torso.rotation.x = lean.x + 0.012 * br;
    torso.rotation.z = 0.012 * Math.sin((t + phase) * 0.45);
    torso.rotation.y = lookYaw.x * 0.22;
    torso.scale.set(1 + 0.006 * br, 1 + 0.008 * br, 1 + 0.01 * br);
    torso.updateMatrix();

    // head
    const sway = 0.025 * Math.sin((t + phase) * 0.37) + 0.012 * Math.sin((t + phase) * 0.93);
    head.rotation.y = lookYaw.x * 0.78 + sway;
    head.rotation.x = lookPitch.x - lean.x * 0.6 + 0.015 * Math.sin((t + phase) * 0.6);
    head.rotation.z = -lookYaw.x * 0.1 + 0.02 * Math.sin((t + phase) * 0.29);

    // arms
    for (const k of ['L', 'R']) {
      const A = arms[k], side = A.side;
      A.S.set(side * 0.152 * wf, SHOULDER_Y, -0.005).applyMatrix4(torso.matrix);
      const H = A.H.x.clone();
      const f = A.f.x.clone().normalize();
      let pn = A.p.x.clone().normalize();
      const o = A.osc.x;
      if (o > 0.001) {
        if (A.kind === 'wave') {
          const s = Math.sin(t * 2 * PI * 1.7);
          H.x += 0.04 * s * o;
          const ang = 0.38 * s * o;
          f.set(Math.sin(ang) * 1, Math.cos(ang), f.z).normalize();
        } else if (A.kind === 'clap') {
          const c = 0.5 - 0.5 * Math.cos(t * 2 * PI * 2.3);
          H.x += side * 0.06 * Math.pow(c, 0.7) * o;
        } else if (A.kind === 'talk') {
          H.x += 0.022 * Math.sin(t * 2.3 + 1.3) * o;
          H.y += 0.02 * Math.sin(t * 3.1) * Math.sin(t * 1.1) * o;
          H.z += 0.015 * Math.sin(t * 1.7 + 0.5) * o;
          const r = 0.3 * Math.sin(t * 2.6) * o;
          pn.applyAxisAngle(f, r);
        } else if (A.kind === 'toast') {
          H.y += 0.008 * Math.sin(t * 2.1) * o;
        } else if (A.kind === 'raise') {
          H.x += 0.012 * Math.sin(t * 3.0) * o;
        }
      }
      const W = H.clone().addScaledVector(f, -HAND_OFF);
      const E = V3();
      const Wr = solveArm(A, A.S, W, A.pole.x.clone().normalize(), E);
      placeSegment(A.upper, A.S, E);
      placeSegment(A.fore, E, Wr);
      // hand basis: z = fingers, y = back of hand (−palm)
      let y = pn.clone().negate();
      y.addScaledVector(f, -y.dot(f));
      if (y.lengthSq() < 1e-6) y.set(0, 1, 0);
      y.normalize();
      const x = V3().crossVectors(y, f);
      tmpM.makeBasis(x, y, f);
      A.hand.quaternion.setFromRotationMatrix(tmpM);
      A.hand.position.copy(Wr);
      A.handCenter = Wr.clone().addScaledVector(f, HAND_OFF);
    }

    // cup placement, kept upright in world space
    if (cup) {
      if (cupState.attached) cupState.pos.copy(cupFromHand(arms.R.handCenter));
      cupState.pos.y = Math.max(cupState.pos.y, tl);
      cup.position.copy(cupState.pos);
      root.getWorldQuaternion(tmpQ);
      const e = new THREE.Euler().setFromQuaternion(tmpQ, 'YXZ');
      const yawQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, e.y, 0));
      cup.quaternion.copy(tmpQ.invert().multiply(yawQ));
    }

    // face: blink, expression
    blinkT -= dt;
    if (blinkT <= 0 && blinkPhase < 0) { blinkPhase = 0; }
    let lidOpen = 1;
    if (blinkPhase >= 0) {
      blinkPhase += dt / 0.15;
      lidOpen = 1 - Math.sin(clamp(blinkPhase, 0, 1) * PI) * 0.92;
      if (blinkPhase >= 1) { blinkPhase = -1; blinkT = Math.random() < 0.15 ? 0.18 : 2 + Math.random() * 3.5; }
    }
    const eyeY = lidOpen * (1 - 0.32 * squint.x);
    for (const e of eyes) e.scale.set(1, Math.max(0.06, eyeY), 1);
    for (const [i, c] of cheeks.entries()) {
      c.children[0].position.y = 0.005 * cheekUp.x;
      const pf = 1 + 0.35 * puff.x;
      c.children[0].scale.set(pf, 0.82 * pf, 0.5 * (1 + 0.6 * puff.x));
      void i;
    }
    for (const b of brows) b.children[0].position.y = 0.006 * browUp.x;
    // talking mouth flap
    let talkJ = 0;
    if (pose === 'talk') talkJ = clamp(0.5 + 0.5 * Math.sin(t * 9.3) * Math.sin(t * 3.7 + 1), 0, 1) * 0.8;
    for (const k in mouths) {
      let w = mouthW[k].x;
      if (pose === 'talk' && ex !== 'o') { if (k === 'big') w = Math.max(w, talkJ); else w *= 1 - talkJ; }
      const m = mouths[k];
      w = clamp(w, 0, 1.2);
      m.visible = w > 0.02;
      if (k === 'o') m.scale.set(baseOScale.x * w, baseOScale.y * w, 1);
      else if (k === 'big') m.scale.set(0.6 + 0.4 * w, w, 1);
      else m.scale.set(w, w, 1);
    }
  }

  const person = {
    root, head,
    cup,
    tabletGrip,
    lookPitchDownMax: 0.65,
    setLook(v) { lookTarget = v ? v.clone() : null; },
    setPose(name) { pose = name; },
    setExpression(name) { expression = name; },
    update,
    get pose() { return pose; },
  };
  return person;
}

// ---------------------------------------------------------------------------
// Rosa's room
// ---------------------------------------------------------------------------
function woodTex(base = '#7a5236', w = 1024, h = 1024, planks = 8) {
  return canvasTex(w, h, (g) => {
    const c = new THREE.Color(base);
    const ph = h / planks;
    for (let i = 0; i < planks; i++) {
      const k = 0.85 + ((i * 37) % 11) / 40;
      g.fillStyle = `#${c.clone().multiplyScalar(k).getHexString()}`;
      g.fillRect(0, i * ph, w, ph);
      for (let j = 0; j < 40; j++) {
        g.strokeStyle = `rgba(40,20,10,${0.05 + ((j * 13) % 7) / 80})`;
        g.lineWidth = 1 + (j % 3);
        const y = i * ph + ((j * 29) % ph);
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= w; x += 64) g.lineTo(x, y + Math.sin(x * 0.01 + j) * 3);
        g.stroke();
      }
      g.fillStyle = 'rgba(30,15,8,0.55)'; g.fillRect(0, i * ph, w, 3);
      const off = ((i * 389) % w);
      g.fillRect(off, i * ph, 3, ph);
    }
  }, { repeat: [2, 2] });
}

function envTexture() {
  const t = canvasTex(256, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#3a2c26'); gr.addColorStop(0.5, '#2a1f1b'); gr.addColorStop(1, '#140e0c');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const blob = (x, y, r, c) => { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, c); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, w, h); };
    blob(w * 0.62, h * 0.32, 40, 'rgba(255,190,120,0.9)');
    blob(w * 0.2, h * 0.42, 34, 'rgba(110,140,210,0.6)');
    blob(w * 0.9, h * 0.5, 28, 'rgba(255,160,90,0.5)');
  });
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

function nightSkyTex() {
  return canvasTex(512, 640, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#060a1f'); gr.addColorStop(0.55, '#14204a'); gr.addColorStop(0.85, '#2d3460'); gr.addColorStop(1, '#4b3a55');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    let s = 11; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 160; i++) {
      const x = rnd() * w, y = rnd() * h * 0.6, r = rnd() * 1.6 + 0.3;
      g.fillStyle = `rgba(255,250,235,${0.4 + rnd() * 0.6})`; g.beginPath(); g.arc(x, y, r, 0, PI * 2); g.fill();
    }
    // moon
    const mx = w * 0.7, my = h * 0.2;
    const mg = g.createRadialGradient(mx, my, 10, mx, my, 110);
    mg.addColorStop(0, 'rgba(255,245,215,0.5)'); mg.addColorStop(1, 'rgba(255,245,215,0)');
    g.fillStyle = mg; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff6dc'; g.beginPath(); g.arc(mx, my, 34, 0, PI * 2); g.fill();
    g.fillStyle = 'rgba(200,190,170,0.35)'; g.beginPath(); g.arc(mx - 10, my + 6, 8, 0, PI * 2); g.fill(); g.beginPath(); g.arc(mx + 12, my - 10, 5, 0, PI * 2); g.fill();
    // city skyline across town
    for (let layer = 0; layer < 2; layer++) {
      let x = 0;
      const base = h * (layer ? 0.86 : 0.8);
      while (x < w) {
        const bw = 25 + rnd() * 50, bh = 30 + rnd() * (layer ? 90 : 140);
        g.fillStyle = layer ? '#0c0f22' : '#151a36';
        g.fillRect(x, base - bh, bw, h - base + bh);
        for (let wy = base - bh + 8; wy < h - 6; wy += 11) for (let wx = x + 5; wx < x + bw - 5; wx += 9) {
          if (rnd() < 0.33) { g.fillStyle = `rgba(255,${190 + rnd() * 50 | 0},120,${0.55 + rnd() * 0.45})`; g.fillRect(wx, wy, 4, 5); }
        }
        x += bw + 2;
      }
    }
  });
}

function photoTex(bg, figs) {
  return canvasTex(256, 320, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (const [x, s, c, hc] of figs) {
      g.fillStyle = c; g.beginPath(); g.ellipse(x * w, h * 0.95, 50 * s, 90 * s, 0, PI, 0); g.fill();
      g.fillStyle = '#e9b896'; g.beginPath(); g.arc(x * w, h * 0.95 - 110 * s, 34 * s, 0, PI * 2); g.fill();
      g.fillStyle = hc; g.beginPath(); g.arc(x * w, h * 0.95 - 120 * s, 35 * s, PI, 0); g.fill();
    }
    g.fillStyle = 'rgba(255,240,210,0.12)'; g.fillRect(0, 0, w, h);
  });
}

export function buildRosaRoom({ candleGltfScene, renderer } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0908');
  scene.environment = envTexture();
  scene.environmentIntensity = 0.35;
  void renderer;

  const camera = new THREE.PerspectiveCamera(30, 16 / 10, 0.05, 20);

  // --- room shell
  const floorTex = woodTex('#6e4a33');
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), clay('#ffffff', { map: floorTex, rough: 0.55, sheen: 0.1, clearcoat: 0.25, clearcoatRough: 0.4 }));
  floor.rotation.x = -PI / 2; floor.receiveShadow = true;
  scene.add(floor);

  const wallTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#b98d74'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 64) { g.fillStyle = 'rgba(255,230,200,0.08)'; g.fillRect(x, 0, 30, h); }
    g.fillStyle = 'rgba(120,70,50,0.18)';
    for (let y = 32; y < h; y += 64) for (let x = 16 + ((y / 64) % 2) * 32; x < w; x += 64) {
      g.beginPath(); g.moveTo(x, y - 8); g.quadraticCurveTo(x + 8, y, x, y + 8); g.quadraticCurveTo(x - 8, y, x, y - 8); g.fill();
    }
  }, { repeat: [4, 2.4] });
  const wallMat = clay('#ffffff', { map: wallTex, rough: 0.9, sheen: 0.1 });
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.6), wallMat);
  backWall.position.set(0.3, 1.3, -0.95); backWall.receiveShadow = true;
  scene.add(backWall);
  const sideWall = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 2.6), wallMat);
  sideWall.rotation.y = -PI / 2; sideWall.position.set(1.55, 1.3, 0.8); sideWall.receiveShadow = true;
  scene.add(sideWall);
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 2.6), wallMat);
  leftWall.rotation.y = PI / 2; leftWall.position.set(-1.7, 1.3, 0.8); leftWall.receiveShadow = true;
  scene.add(leftWall);
  // wainscot + skirting
  const wainMat = clay('#5d3f33', { rough: 0.6, clearcoat: 0.2 });
  const wain = new THREE.Mesh(new THREE.BoxGeometry(4, 0.8, 0.03), clay('#7a5446', { rough: 0.7 }));
  wain.position.set(0.3, 0.4, -0.935); wain.receiveShadow = true; scene.add(wain);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(4, 0.04, 0.05), wainMat);
  rail.position.set(0.3, 0.8, -0.925); scene.add(rail);
  const wain2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.8, 3.5), clay('#7a5446', { rough: 0.7 }));
  wain2.position.set(1.535, 0.4, 0.8); scene.add(wain2);
  const rail2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 3.5), wainMat);
  rail2.position.set(1.525, 0.8, 0.8); scene.add(rail2);

  // window on side wall
  const win = new THREE.Group();
  win.position.set(1.54, 1.3, -0.25); win.rotation.y = -PI / 2;
  scene.add(win);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.0), new THREE.MeshBasicMaterial({ map: nightSkyTex() }));
  sky.position.z = -0.005; win.add(sky);
  const frameMat = clay('#efe6d8', { rough: 0.45, clearcoat: 0.3 });
  const fb = (w, h, x, y) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, 0.05, 2, 0.008), frameMat); m.position.set(x, y, 0.0); m.castShadow = true; win.add(m); };
  fb(0.9, 0.06, 0, 0.53); fb(0.9, 0.06, 0, -0.53); fb(0.06, 1.12, -0.43, 0); fb(0.06, 1.12, 0.43, 0); fb(0.03, 1.0, 0, 0); fb(0.8, 0.03, 0, 0.1);
  const sill = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.035, 0.14, 2, 0.01), frameMat);
  sill.position.set(0, -0.57, 0.05); win.add(sill);
  // curtains
  const curtTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9c4f52'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,220,190,0.12)';
    for (let y = 0; y < h; y += 32) for (let x = (y / 32 % 2) * 16; x < w; x += 32) { g.beginPath(); g.arc(x, y, 4, 0, PI * 2); g.fill(); }
  }, { repeat: [3, 4] });
  for (const s of [-1, 1]) {
    const cg = new THREE.PlaneGeometry(0.42, 1.45, 40, 4);
    const p = cg.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      const gather = 0.6 + 0.4 * smooth(-0.7, 0.4, y);
      p.setX(i, x * gather);
      p.setZ(i, 0.025 * Math.sin((x + 0.21) * 48) + 0.02);
    }
    cg.computeVertexNormals();
    const c = new THREE.Mesh(cg, clay('#ffffff', { map: curtTex, rough: 0.85, sheen: 0.8, side: THREE.DoubleSide }));
    c.position.set(s * 0.6, -0.05, 0.06); c.castShadow = true; c.receiveShadow = true;
    win.add(c);
  }
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.6, 12), new THREE.MeshPhysicalMaterial({ color: '#b48a4a', metalness: 1, roughness: 0.35 }));
  rod.rotation.z = PI / 2; rod.position.set(0, 0.7, 0.07); win.add(rod);

  // rug
  const rugTex = canvasTex(512, 512, (g, w, h) => {
    const cx = w / 2, cy = h / 2;
    const rings = ['#7d2f2b', '#c88a3e', '#7d2f2b', '#e7d3b0', '#2f4d55', '#c88a3e', '#7d2f2b', '#e7d3b0', '#a8453a'];
    rings.forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(cx, cy, w / 2 - i * 27, 0, PI * 2); g.fill(); });
    g.fillStyle = '#e7d3b0';
    for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2; g.beginPath(); g.arc(cx + Math.cos(a) * 150, cy + Math.sin(a) * 150, 9, 0, PI * 2); g.fill(); }
  });
  const rug = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.012, 64), [clay('#7d2f2b', { rough: 1, sheen: 1 }), clay('#ffffff', { map: rugTex, rough: 1, sheen: 1, sheenMix: 0.2 }), clay('#7d2f2b')]);
  rug.position.set(0.05, 0.006, 0.3); rug.receiveShadow = true;
  scene.add(rug);

  // --- armchair (wingback, velvet)
  const chair = new THREE.Group();
  scene.add(chair);
  const velvet = clay('#2c5d5e', { rough: 0.8, sheen: 0.7, sheenRough: 0.4, sheenMix: 0.22 });
  const legMat = clay('#4a2e20', { rough: 0.4, clearcoat: 0.5 });
  const rb = (w, h, d, r, x, y, z, m = velvet) => { const o = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), m); o.position.set(x, y, z); chair.add(o); return o; };
  rb(0.74, 0.2, 0.68, 0.06, 0, 0.27, -0.02);            // base
  rb(0.56, 0.1, 0.58, 0.045, 0, 0.395, 0.02);           // seat cushion
  const back = rb(0.72, 0.8, 0.16, 0.07, 0, 0.72, -0.33); // back
  back.rotation.x = -0.12;
  for (const s of [-1, 1]) {
    rb(0.11, 0.26, 0.66, 0.05, s * 0.33, 0.45, -0.01);  // arm
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.68, 24), velvet);
    roll.rotation.x = PI / 2; roll.position.set(s * 0.335, 0.58, -0.01); chair.add(roll);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 14), velvet); cap.scale.z = 0.35; cap.position.set(s * 0.335, 0.58, 0.33); chair.add(cap);
    const wing = rb(0.1, 0.42, 0.3, 0.05, s * 0.33, 0.92, -0.25); wing.rotation.z = s * 0.08;
    for (const z of [-0.28, 0.26]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.17, 12), legMat);
      leg.position.set(s * 0.31, 0.085, z); chair.add(leg);
    }
  }
  // throw pillow + knitted blanket over arm
  const pillow = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.3, 0.1, 5, 0.05), clay('#d9a441', { rough: 0.85, sheen: 1 }));
  pillow.position.set(-0.12, 0.62, -0.22); pillow.rotation.set(-0.25, 0.2, 0.12); chair.add(pillow);
  const blanket = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.36, 0.5, 3, 0.03), clay('#e8dcc6', { rough: 0.9, sheen: 1, bump: knitBump(), bumpScale: 1.2 }));
  blanket.position.set(0.335, 0.55, 0.03); chair.add(blanket);
  shadowAll(chair);

  // --- Rosa
  const rosa = makePerson({
    name: 'Rosa', skin: '#efc3a2', hair: '#c4bfba', hairStyle: 'greyBun', shirt: '#b7a0d6', pants: '#5a4f6a',
    glasses: true, partyHat: false, cup: 'none', scale: 1,
  });
  rosa.root.position.set(0, 0.45, 0.02);
  scene.add(rosa.root);
  rosa.setPose('holdTablet');
  rosa.setExpression('big');
  rosa.lookPitchDownMax = 0.32;

  // --- tablet in Rosa's hands (child of her root so it sits between the hand targets)
  const tabletRig = new THREE.Group();
  tabletRig.rotation.order = 'YXZ';
  tabletRig.position.set(0.1, 0.45, 0.34);
  tabletRig.rotation.set(-0.5, -0.62, 0);   // tilt the screen up toward her face, yawed toward the camera
  rosa.root.add(tabletRig);
  const TW = 0.25, TH = 0.175;
  const tabletBody = new THREE.Mesh(new RoundedBoxGeometry(TW, TH, 0.01, 4, 0.004), clay('#2a2a30', { rough: 0.35, clearcoat: 0.6 }));
  tabletRig.add(tabletBody);
  const tabletCase = new THREE.Mesh(new RoundedBoxGeometry(TW + 0.012, TH + 0.012, 0.008, 4, 0.006), clay('#c97a5a', { rough: 0.7, sheen: 0.6 }));
  tabletCase.position.z = -0.006; tabletRig.add(tabletCase);
  const screenMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.25, map: null, emissiveMap: null });
  const tabletScreen = new THREE.Mesh(new THREE.PlaneGeometry(TW - 0.016, TH - 0.016), screenMat);
  tabletScreen.position.z = 0.0052;
  tabletScreen.name = 'tabletScreen';
  tabletRig.add(tabletScreen);
  shadowAll(tabletRig);
  tabletScreen.castShadow = false;
  // the screen glow on Rosa's face
  const screenLight = new THREE.PointLight('#d8e6ff', 0.25, 1.2, 2);
  screenLight.position.set(0, 0, 0.12);
  tabletRig.add(screenLight);
  // grips on the tablet's side edges (person-local), palms facing the tablet
  tabletRig.updateMatrix();
  const rq = tabletRig.quaternion;
  const gL = V3(TW / 2 + 0.012, -0.01, -0.004).applyMatrix4(tabletRig.matrix);
  const gR = V3(-TW / 2 - 0.012, -0.01, -0.004).applyMatrix4(tabletRig.matrix);
  rosa.tabletGrip.L.copy(gL); rosa.tabletGrip.R.copy(gR);
  rosa.tabletGrip.pL.copy(V3(-1, 0, 0).applyQuaternion(rq));
  rosa.tabletGrip.pR.copy(V3(1, 0, 0).applyQuaternion(rq));
  rosa.tabletGrip.fL.copy(V3(0, 1, 0.15).normalize().applyQuaternion(rq));
  rosa.tabletGrip.fR.copy(V3(0, 1, 0.15).normalize().applyQuaternion(rq));
  // offset grips slightly so the mitten sits on the edge (hand centre beside the bezel)
  rosa.tabletGrip.L.addScaledVector(rosa.tabletGrip.pL, -PALM_HALF + 0.004).addScaledVector(rosa.tabletGrip.fL, -0.025);
  rosa.tabletGrip.R.addScaledVector(rosa.tabletGrip.pR, -PALM_HALF + 0.004).addScaledVector(rosa.tabletGrip.fR, -0.025);

  // --- side table with the BeyondScreen candle
  const sideTable = new THREE.Group();
  sideTable.position.set(-0.47, 0, 0.6);
  scene.add(sideTable);
  const tableWood = clay('#6b4129', { rough: 0.38, clearcoat: 0.5, clearcoatRough: 0.25 });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 48), tableWood);
  top.position.y = 0.545; sideTable.add(top);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.012, 10, 48), tableWood);
  lip.rotation.x = PI / 2; lip.position.y = 0.545; sideTable.add(lip);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.5, 20), tableWood);
  stem.position.y = 0.28; sideTable.add(stem);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.035, 36), tableWood);
  foot.position.y = 0.018; sideTable.add(foot);
  const doily = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.002, 12), clay('#f4ecde', { rough: 1, sheen: 1 }));
  doily.position.y = 0.561; sideTable.add(doily);
  // teacup & saucer
  const china = clay('#f7f1e6', { rough: 0.25, clearcoat: 0.9 });
  const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.04, 0.01, 32), china);
  saucer.position.set(0.1, 0.567, 0.06); sideTable.add(saucer);
  const tcup = new THREE.Mesh(new THREE.LatheGeometry([[0.0005, 0], [0.025, 0], [0.04, 0.045], [0.037, 0.045], [0.0005, 0.04]].map(([r, y]) => new THREE.Vector2(r, y)), 32), china);
  tcup.position.set(0.1, 0.572, 0.06); sideTable.add(tcup);
  const tea = new THREE.Mesh(new THREE.CircleGeometry(0.036, 24), new THREE.MeshStandardMaterial({ color: '#7a3d14', roughness: 0.1 }));
  tea.rotation.x = -PI / 2; tea.position.set(0.1, 0.61, 0.06); sideTable.add(tea);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.004, 8, 16), china);
  handle.position.set(0.145, 0.595, 0.06); sideTable.add(handle);
  // reading book
  const book = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.025, 0.2, 2, 0.004), clay('#2d4a6a', { rough: 0.6 }));
  book.position.set(-0.07, 0.574, -0.06); book.rotation.y = 0.4; sideTable.add(book);
  shadowAll(sideTable);

  // candle
  const candle = new THREE.Group();
  candle.position.set(-0.03, 0.562, 0.07);
  sideTable.add(candle);
  const candleInner = candleGltfScene ? candleGltfScene.clone(true) : new THREE.Group();
  candleInner.rotation.x = -PI / 2;
  candleInner.scale.setScalar(0.001);
  candle.add(candleInner);
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: '#f2e6d2', roughness: 0.5, sheen: 0.6, sheenColor: new THREE.Color('#fff4e0'), emissive: new THREE.Color('#ff7a1e'), emissiveIntensity: 0, clearcoat: 0.2 });
  const flameMat = new THREE.MeshPhysicalMaterial({ color: '#f6ecd9', roughness: 0.35, emissive: new THREE.Color('#ff9a2a'), emissiveIntensity: 0, sheen: 0.5, clearcoat: 0.3 });
  const footMat = clay('#5a3a28', { rough: 0.45, clearcoat: 0.4 });
  const darkPart = clay('#2b2b2e', { rough: 0.5 });
  candleInner.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry = toCreasedNormals(o.geometry, PI / 5);
    switch (o.name) {
      case 'body': o.material = bodyMat; break;
      case 'flame': o.material = flameMat; break;
      case 'foot': o.material = footMat; break;
      case 'esp32_board': o.material = clay('#1f5a3a'); break;
      default: o.material = darkPart;
    }
    o.castShadow = o.name === 'body' || o.name === 'foot' || o.name === 'flame';
    o.receiveShadow = true;
  });
  const candleLight = new THREE.PointLight('#ffa64d', 0, 2.5, 2);
  candleLight.position.set(0, 0.1, 0);
  candle.add(candleLight);
  // soft halo sprite so the glow reads at thumbnail size
  const haloTex = canvasTex(128, 128, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    rg.addColorStop(0, 'rgba(255,200,120,0.9)'); rg.addColorStop(0.3, 'rgba(255,160,70,0.35)'); rg.addColorStop(1, 'rgba(255,140,50,0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  });
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  halo.scale.set(0.2, 0.2, 1); halo.position.set(0, 0.07, 0);
  candle.add(halo);

  // --- floor lamp (behind, to Rosa's left)
  const lamp = new THREE.Group();
  lamp.position.set(0.72, 0, -0.62);
  scene.add(lamp);
  const brass = new THREE.MeshPhysicalMaterial({ color: '#b8904c', metalness: 1, roughness: 0.32 });
  const lbase = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.03, 36), brass); lbase.position.y = 0.015; lamp.add(lbase);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.45, 12), brass); pole.position.y = 0.74; lamp.add(pole);
  const shadeGeo = new THREE.CylinderGeometry(0.14, 0.22, 0.26, 40, 1, true);
  const shade = new THREE.Mesh(shadeGeo, new THREE.MeshPhysicalMaterial({ color: '#f1dcb6', emissive: '#ffc77a', emissiveIntensity: 0.9, roughness: 0.9, side: THREE.DoubleSide, sheen: 1, sheenColor: new THREE.Color('#fff0d0') }));
  shade.position.y = 1.5; lamp.add(shade);
  shadowAll(lamp);
  shade.castShadow = false;
  const lampLight = new THREE.PointLight('#ffbf73', 2.2, 6, 2);
  lampLight.position.set(0, 1.47, 0);
  lampLight.castShadow = true;
  lampLight.shadow.mapSize.set(1024, 1024);
  lampLight.shadow.bias = -0.002;
  lampLight.shadow.radius = 6;
  lamp.add(lampLight);
  const lampDown = new THREE.SpotLight('#ffc27e', 6, 4, 1.0, 0.8, 2);
  lampDown.position.set(0, 1.42, 0);
  lampDown.target.position.set(-0.6, 0.4, 0.7);
  lamp.add(lampDown, lampDown.target);
  lampDown.castShadow = true; lampDown.shadow.mapSize.set(1024, 1024); lampDown.shadow.bias = -0.0015; lampDown.shadow.radius = 5;

  // --- framed photos on the back wall
  const photos = [
    { x: -0.42, y: 1.48, w: 0.22, h: 0.28, bg: ['#f6d7a8', '#e0a87a'], figs: [[0.35, 0.8, '#b85a3c', '#3a2a20'], [0.65, 0.75, '#8c9a6b', '#4a3020']] },
    { x: -0.12, y: 1.55, w: 0.18, h: 0.22, bg: ['#bfe0e8', '#88b9c8'], figs: [[0.5, 0.9, '#f5c842', '#5a3a28']] },
    { x: 0.18, y: 1.45, w: 0.26, h: 0.2, bg: ['#d8c8f0', '#a890c8'], figs: [[0.25, 0.6, '#b7a0d6', '#d6d1cb'], [0.5, 0.65, '#27345a', '#2a1a10'], [0.75, 0.55, '#f5c842', '#5a3a28']] },
  ];
  const frameWood = clay('#3b2618', { rough: 0.4, clearcoat: 0.6 });
  const gilt = new THREE.MeshPhysicalMaterial({ color: '#c9a25a', metalness: 1, roughness: 0.35 });
  photos.forEach((ph, i) => {
    const fr = new THREE.Mesh(new RoundedBoxGeometry(ph.w + 0.04, ph.h + 0.04, 0.025, 2, 0.006), i === 1 ? gilt : frameWood);
    fr.position.set(ph.x, ph.y, -0.93); fr.castShadow = true; scene.add(fr);
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(ph.w, ph.h), new THREE.MeshStandardMaterial({ map: photoTex(ph.bg, ph.figs), roughness: 0.5 }));
    pic.position.set(ph.x, ph.y, -0.916); scene.add(pic);
  });
  // a little shelf with a plant by the window
  const plantPot = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.05, 0.12, 24), clay('#c06a45', { rough: 0.7 }));
  plantPot.position.set(1.38, 0.06, -0.75); scene.add(plantPot);
  const leafMat = clay('#4f7a46', { rough: 0.6, sheen: 0.5 });
  for (let i = 0; i < 9; i++) {
    const lf = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), leafMat);
    const a = i * 2.4;
    lf.scale.set(0.35, 1, 0.12);
    lf.position.set(1.38 + Math.cos(a) * 0.05, 0.2 + (i % 3) * 0.05, -0.75 + Math.sin(a) * 0.05);
    lf.rotation.set(Math.sin(a) * 0.6, a, Math.cos(a) * 0.6);
    lf.castShadow = true; scene.add(lf);
  }

  // --- ambient lighting: warm night
  const hemi = new THREE.HemisphereLight('#4a4466', '#2a1a12', 0.4);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight('#8ea6e0', 0.45);
  moon.position.set(3, 2.2, -0.6);
  moon.target.position.set(0, 0.6, 0.2);
  scene.add(moon, moon.target);
  const rim = new THREE.PointLight('#ffb070', 0.6, 3, 2);
  rim.position.set(0.5, 1.4, -0.5);
  scene.add(rim);

  // --- camera: tight on Rosa + candle
  camera.position.set(-0.92, 0.9, 1.72);
  const camTarget = V3(-0.12, 0.84, 0.12);
  camera.lookAt(camTarget);
  camera.fov = 33;
  camera.updateProjectionMatrix();

  // Rosa looks down at her screen
  const lookPt = V3();
  tabletRig.updateWorldMatrix(true, false);

  let candleState = 'off';
  let glow = 0;
  function setCandle(s) { candleState = s; }

  function update(dt, t) {
    dt = Math.min(dt || 0, 1 / 20);
    // where is the screen (world)?
    rosa.root.updateWorldMatrix(true, true);
    tabletScreen.getWorldPosition(lookPt);
    rosa.setLook(lookPt);
    rosa.update(dt, t, 0.75);

    // candle
    let target = 0;
    if (candleState === 'on') target = 0.95 + 0.04 * Math.sin(t * 1.3) + 0.015 * Math.sin(t * 3.7);
    else if (candleState === 'flicker') {
      const n = 0.5 * Math.sin(t * 7.3) + 0.3 * Math.sin(t * 13.1 + 1.7) + 0.2 * Math.sin(t * 23.7 + 0.4) + 0.25 * Math.sin(t * 2.1);
      const dip = Math.pow(Math.max(0, Math.sin(t * 1.13 + Math.sin(t * 0.37) * 2)), 12) * 0.5;
      target = clamp(0.78 + 0.22 * n - dip, 0.25, 1.15);
    }
    const k = candleState === 'flicker' ? 1 - Math.exp(-dt * 25) : 1 - Math.exp(-dt * 4);
    glow += (target - glow) * k;
    flameMat.emissiveIntensity = 1.25 * glow;
    bodyMat.emissiveIntensity = 0.75 * glow;
    candleLight.intensity = 0.6 * glow;
    halo.material.opacity = 0.85 * glow;
    halo.scale.setScalar(0.17 + 0.04 * glow);
  }

  update(0, 0);
  return { scene, camera, rosa, tabletScreen, setCandle, update, candle };
}
