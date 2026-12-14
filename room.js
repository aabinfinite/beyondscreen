// room.js — the Parkers' dining room (BeyondScreen interactive site)
// Owner: agent "room". See CONTRACT.md, section "room.js".
//
// export function buildDining(scene, { renderer }) => {
//   cake, cakeFlames, cakeLight, robotMat, update(dt, t), lights: { pendant, ... }
// }
//
// Everything is procedural: geometry from primitives / lathes / rounded boxes,
// textures painted on canvases. Units are meters, Y up.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI;
const V2 = (x, y) => new THREE.Vector2(x, y);

// ---------------------------------------------------------------- utilities

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let ANISO = 8;

function canvasTex(w, h, draw, { repeat = null, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

function noiseFill(g, w, h, base, amp, seed, alpha = 1) {
  const r = rng(seed);
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amp;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.9));
    d[i + 3] = d[i + 3] * alpha;
  }
  g.putImageData(img, 0, 0);
}

// soft blotches for organic variation
function blotches(g, w, h, n, color, rmin, rmax, seed, alpha = 0.06) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rad = rmin + r() * (rmax - rmin);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, color.replace('A', alpha));
    gr.addColorStop(1, color.replace('A', 0));
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
}

// wood grain drawn along X into the rect
function woodGrain(g, x0, y0, w, h, base, dark, seed, { lines = 26, wav = 1, knot = 0.25 } = {}) {
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(x0, y0, w, h);
  // broad colour bands
  for (let i = 0; i < 6; i++) {
    const yy = y0 + r() * h, hh = h * (0.08 + r() * 0.25);
    g.fillStyle = dark.replace('A', 0.05 + r() * 0.08);
    g.fillRect(x0, yy, w, hh);
  }
  g.lineCap = 'round';
  for (let i = 0; i < lines; i++) {
    const yb = y0 + r() * h;
    const amp = (1.5 + r() * 4) * wav;
    const f = 0.004 + r() * 0.012;
    const ph = r() * 10;
    g.strokeStyle = dark.replace('A', 0.08 + r() * 0.22);
    g.lineWidth = 0.6 + r() * 1.8;
    g.beginPath();
    for (let x = x0; x <= x0 + w; x += 6) {
      const y = yb + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.7 + ph * 2) * amp * 0.3;
      if (x === x0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  if (r() < knot) {
    const kx = x0 + r() * w, ky = y0 + r() * h;
    for (let k = 6; k > 0; k--) {
      g.strokeStyle = dark.replace('A', 0.12);
      g.lineWidth = 1.2;
      g.beginPath();
      g.ellipse(kx, ky, k * 4, k * 1.6, 0, 0, PI * 2);
      g.stroke();
    }
  }
}

function setShadow(o, cast = true, receive = true) {
  o.traverse((m) => {
    if (m.isMesh) { m.castShadow = cast; m.receiveShadow = receive; }
  });
  return o;
}

function mesh(geo, mat, { cast = true, receive = true, name } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast; m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}

function rbox(w, h, d, r = 0.01, seg = 3) {
  const rr = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  return new RoundedBoxGeometry(w, h, d, seg, Math.max(rr, 0.0005));
}

// bend a geometry so that z += k * x^2 (curved chair backs, curtain rods etc.)
function bendZ(geo, k) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setZ(i, p.getZ(i) + k * x * x);
  }
  geo.computeVertexNormals();
  return geo;
}

function lathe(pts, seg = 40) {
  return new THREE.LatheGeometry(pts.map((p) => V2(p[0], p[1])), seg);
}

// smooth profile helper: catmull-rom through control points
function smoothProfile(ctrl, n = 32) {
  const curve = new THREE.SplineCurve(ctrl.map((p) => V2(p[0], p[1])));
  return curve.getPoints(n).map((v) => [Math.max(v.x, 0), v.y]);
}

// ----------------------------------------------------------------- materials

function makeMaterials() {
  const M = {};

  // walnut (table, sideboard, chairs, frames)
  const walnutTex = canvasTex(1024, 512, (g, w, h) => {
    woodGrain(g, 0, 0, w, h, '#6a4129', 'rgba(38,18,8,A)', 11, { lines: 70, wav: 1.4, knot: 0.6 });
    blotches(g, w, h, 30, 'rgba(140,90,50,A)', 20, 90, 12, 0.08);
    noiseFill(g, w, h, null, 10, 13);
  });
  M.walnut = new THREE.MeshPhysicalMaterial({
    map: walnutTex, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.35, color: 0xffffff,
  });
  M.walnutLight = new THREE.MeshPhysicalMaterial({
    map: walnutTex, color: 0xd9b48e, roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.5,
  });

  // honey oak floor planks with bump for seams
  const plankW = 1024;
  const floorDraw = (bump) => (g, w, h) => {
    const r = rng(bump ? 21 : 21);
    const rows = 12; // planks across 2m -> ~0.167m wide
    const ph = h / rows;
    for (let i = 0; i < rows; i++) {
      let x = -r() * w * 0.5;
      while (x < w) {
        const len = w * (0.35 + r() * 0.5);
        const shade = r();
        if (bump) {
          g.fillStyle = '#ffffff';
          g.fillRect(x, i * ph, len, ph);
        } else {
          const base = `hsl(${30 + shade * 6}, ${45 + shade * 12}%, ${54 + shade * 10}%)`;
          woodGrain(g, x, i * ph, len, ph, base, 'rgba(90,50,20,A)', (i * 97 + Math.floor(x)) | 0, { lines: 10, wav: 0.5, knot: 0.15 });
        }
        // seams
        g.fillStyle = bump ? '#000000' : 'rgba(60,35,15,0.55)';
        g.fillRect(x, i * ph, 2, ph);
        x += len;
      }
      g.fillStyle = bump ? '#000000' : 'rgba(60,35,15,0.55)';
      g.fillRect(0, i * ph, w, 2);
    }
    if (!bump) noiseFill(g, w, h, null, 8, 22);
    else {
      g.filter = 'blur(1px)';
      g.drawImage(g.canvas, 0, 0);
      g.filter = 'none';
    }
  };
  const floorMap = canvasTex(plankW, plankW, floorDraw(false), { repeat: [3, 2.5] });
  const floorBump = canvasTex(plankW, plankW, floorDraw(true), { repeat: [3, 2.5], srgb: false });
  M.floor = new THREE.MeshPhysicalMaterial({
    map: floorMap, bumpMap: floorBump, bumpScale: 1.2, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.45,
  });

  // plaster walls
  const plaster = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#ecdcc2';
    g.fillRect(0, 0, w, h);
    blotches(g, w, h, 60, 'rgba(200,170,130,A)', 30, 120, 31, 0.05);
    blotches(g, w, h, 40, 'rgba(255,250,240,A)', 30, 100, 32, 0.06);
    noiseFill(g, w, h, null, 7, 33);
  }, { repeat: [0.6, 0.6] });
  M.wall = new THREE.MeshStandardMaterial({ map: plaster, roughness: 0.95 });
  M.ceiling = new THREE.MeshStandardMaterial({ map: plaster, color: 0xfbf4ea, roughness: 0.95 });
  M.trim = new THREE.MeshStandardMaterial({ color: 0xf3eadb, roughness: 0.55 });
  M.wainscot = new THREE.MeshStandardMaterial({ color: 0x7c8f7f, roughness: 0.7 });

  // fabrics
  const linen = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const r = rng(41);
    for (let y = 0; y < h; y += 2) { g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.05})`; g.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 2) { g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.05})`; g.fillRect(x, 0, 1, h); }
    noiseFill(g, w, h, null, 14, 42);
  }, { repeat: [6, 6] });
  M.linenTex = linen;
  const fabric = (color, sheenColor, rough = 0.9) => new THREE.MeshPhysicalMaterial({
    color, map: linen, roughness: rough, sheen: 1, sheenColor: new THREE.Color(sheenColor), sheenRoughness: 0.45,
  });
  M.curtain = fabric(0xc8714f, 0xffc9a8);
  M.cushion = fabric(0xe3d3b8, 0xfff2dc);
  M.cushionSage = fabric(0x9cc3ae, 0xdff2e6);
  M.napkin = fabric(0xa9c7b6, 0xeefaf2);
  M.napkinTerra = fabric(0xd88a66, 0xffd7bf);

  // ceramics
  M.ceramic = new THREE.MeshPhysicalMaterial({ color: 0xf7f0e4, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
  M.ceramicTerra = new THREE.MeshPhysicalMaterial({ color: 0xc9704c, roughness: 0.45, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  M.ceramicSage = new THREE.MeshPhysicalMaterial({ color: 0x9cc3ae, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.12 });
  M.ceramicMustard = new THREE.MeshPhysicalMaterial({ color: 0xd9a441, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.12 });
  M.ceramicBlue = new THREE.MeshPhysicalMaterial({ color: 0x5f7ea3, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.12 });
  M.terracotta = new THREE.MeshStandardMaterial({ color: 0xbd6a47, roughness: 0.85 });

  // metals
  M.brass = new THREE.MeshStandardMaterial({ color: 0xd2a764, metalness: 1, roughness: 0.32 });
  M.steel = new THREE.MeshStandardMaterial({ color: 0xd8d6d2, metalness: 1, roughness: 0.25 });
  M.blackMetal = new THREE.MeshStandardMaterial({ color: 0x2a2623, metalness: 0.6, roughness: 0.5 });

  // plants
  M.leaf = new THREE.MeshStandardMaterial({ color: 0x4f7a4e, roughness: 0.55, side: THREE.DoubleSide });
  M.leafLight = new THREE.MeshStandardMaterial({ color: 0x77a35f, roughness: 0.55, side: THREE.DoubleSide });
  M.stem = new THREE.MeshStandardMaterial({ color: 0x5b6b3a, roughness: 0.8 });
  M.soil = new THREE.MeshStandardMaterial({ color: 0x3b2a1f, roughness: 1 });
  return M;
}

// ------------------------------------------------------------------- framed art

function paintArt(kind) {
  return canvasTex(512, 512, (g, w, h) => {
    const r = rng(kind.length * 31 + kind.charCodeAt(0));
    if (kind === 'landscape') {
      // soft Matisse-ish dusk landscape in the palette
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#f3dcc0'); gr.addColorStop(1, '#efc9a6');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = '#e48a5c'; g.beginPath(); g.arc(w * 0.66, h * 0.36, w * 0.13, 0, PI * 2); g.fill();
      const hill = (y, amp, col, f, ph) => {
        g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + ph) * amp);
        g.lineTo(w, h); g.fill();
      };
      hill(h * 0.55, 30, '#9cc3ae', 0.012, 1);
      hill(h * 0.66, 26, '#6f9a85', 0.016, 3);
      hill(h * 0.78, 22, '#c9704c', 0.011, 5);
      hill(h * 0.9, 14, '#7a4b33', 0.02, 2);
    } else if (kind === 'arches') {
      g.fillStyle = '#f2e6d3'; g.fillRect(0, 0, w, h);
      const cols = ['#c9704c', '#9cc3ae', '#d9a441', '#5f7ea3'];
      for (let i = 0; i < 4; i++) {
        g.strokeStyle = cols[i]; g.lineWidth = 38;
        g.beginPath(); g.arc(w / 2, h * 0.82, 60 + i * 46, PI, 0); g.stroke();
      }
      g.fillStyle = '#c9704c'; g.beginPath(); g.arc(w / 2, h * 0.82, 30, PI, 0); g.fill();
    } else if (kind === 'botanical') {
      g.fillStyle = '#f5ecdd'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#4f6b55'; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(w / 2, h * 0.92); g.quadraticCurveTo(w * 0.45, h * 0.5, w * 0.55, h * 0.1); g.stroke();
      for (let i = 0; i < 7; i++) {
        const y = h * (0.82 - i * 0.1), s = i % 2 ? 1 : -1;
        g.fillStyle = i % 3 === 0 ? '#9cc3ae' : '#6f9a85';
        g.save(); g.translate(w / 2 + (i * 3), y); g.rotate(s * 0.9);
        g.beginPath(); g.ellipse(s * 50, 0, 58, 20, 0, 0, PI * 2); g.fill(); g.restore();
      }
    } else if (kind === 'sun') {
      g.fillStyle = '#e9d6bb'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#d9a441'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.2, 0, PI * 2); g.fill();
      g.strokeStyle = '#c9704c'; g.lineWidth = 12;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * PI * 2;
        g.beginPath(); g.moveTo(w / 2 + Math.cos(a) * w * 0.26, h / 2 + Math.sin(a) * h * 0.26);
        g.lineTo(w / 2 + Math.cos(a) * w * 0.38, h / 2 + Math.sin(a) * h * 0.38); g.stroke();
      }
    } else if (kind === 'family') {
      // a family snapshot: Rosa in the middle (grey bun) with the Parkers, at the seaside
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#9fc3dd'); gr.addColorStop(0.55, '#d8e6ea'); gr.addColorStop(0.56, '#7fa9bf'); gr.addColorStop(0.7, '#e9d8b4'); gr.addColorStop(1, '#e2cc9f');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      const people = [
        { x: 0.17, s: 1.0, skin: '#e0b08f', hair: '#4a3020', shirt: '#5f7ea3' },
        { x: 0.37, s: 0.95, skin: '#e8bea0', hair: '#7a4a28', shirt: '#c9704c' },
        { x: 0.55, s: 0.92, skin: '#efc9ae', hair: '#cfcac4', shirt: '#9cc3ae' }, // Rosa
        { x: 0.74, s: 0.8, skin: '#e8bea0', hair: '#3a2618', shirt: '#d9a441' },
        { x: 0.88, s: 0.62, skin: '#efc6a8', hair: '#8a5530', shirt: '#e88d9a' },
      ];
      for (const p of people) {
        const cx = p.x * w, base = h * 0.98, s = p.s * w;
        g.fillStyle = p.shirt;
        g.beginPath(); g.ellipse(cx, base, s * 0.12, s * 0.33, 0, PI, 0); g.fill();
        g.fillStyle = p.skin;
        g.beginPath(); g.arc(cx, base - s * 0.4, s * 0.075, 0, PI * 2); g.fill();
        g.fillStyle = p.hair;
        g.beginPath(); g.arc(cx, base - s * 0.42, s * 0.078, PI, 0); g.fill();
        if (p.hair === '#cfcac4') { g.beginPath(); g.arc(cx, base - s * 0.5, s * 0.035, 0, PI * 2); g.fill(); }
        g.fillStyle = '#3a2a22';
        g.fillRect(cx - s * 0.03, base - s * 0.405, s * 0.012, s * 0.012);
        g.fillRect(cx + s * 0.018, base - s * 0.405, s * 0.012, s * 0.012);
      }
      noiseFill(g, w, h, null, 10, 77);
    } else if (kind === 'abstract') {
      g.fillStyle = '#efe4d2'; g.fillRect(0, 0, w, h);
      const shapes = ['#9cc3ae', '#c9704c', '#d9a441', '#2f4a5c', '#e7b7a3'];
      for (let i = 0; i < 7; i++) {
        g.fillStyle = shapes[i % shapes.length];
        g.globalAlpha = 0.9;
        g.beginPath();
        g.ellipse(r() * w, r() * h, 40 + r() * 110, 30 + r() * 90, r() * PI, 0, PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  });
}

function makeFrame(w, h, art, M, { depth = 0.03, border = 0.035, mat = 0.04, frameMat } = {}) {
  const grp = new THREE.Group();
  const fm = frameMat || M.walnut;
  const b = border;
  const parts = [
    [w, b, 0, h / 2 - b / 2], [w, b, 0, -h / 2 + b / 2],
    [b, h - 2 * b, -w / 2 + b / 2, 0], [b, h - 2 * b, w / 2 - b / 2, 0],
  ];
  for (const [pw, ph, px, py] of parts) {
    const m = mesh(rbox(pw, ph, depth, 0.006, 2), fm, { cast: false });
    m.position.set(px, py, depth / 2);
    grp.add(m);
  }
  const back = mesh(new THREE.PlaneGeometry(w - 2 * b, h - 2 * b), new THREE.MeshStandardMaterial({ color: 0xf6efe3, roughness: 0.9 }), { cast: false });
  back.position.z = depth * 0.35;
  grp.add(back);
  const pic = mesh(new THREE.PlaneGeometry(w - 2 * b - 2 * mat, h - 2 * b - 2 * mat),
    new THREE.MeshStandardMaterial({ map: art, roughness: 0.8 }), { cast: false });
  pic.position.z = depth * 0.35 + 0.001;
  grp.add(pic);
  // faint glazing
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * b, h - 2 * b),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.06, depthWrite: false }));
  glass.position.z = depth * 0.8;
  grp.add(glass);
  return grp;
}

// ------------------------------------------------------------------------ chair

function makeChair(M, seatMat, { rosa = false } = {}) {
  const g = new THREE.Group();
  const legGeo = lathe(smoothProfile([[0.0, 0], [0.016, 0], [0.019, 0.12], [0.022, 0.3], [0.024, 0.4]], 12), 14);
  const legs = [[0.19, 0.17], [-0.19, 0.17]];
  for (const [x, z] of legs) {
    const l = mesh(legGeo, M.walnut); l.position.set(x, 0, z); g.add(l);
  }
  // back posts: rise from floor to the top rail, slightly raked
  const postGeo = lathe(smoothProfile([[0, 0], [0.017, 0], [0.02, 0.4], [0.017, 0.86], [0.0, 0.88]], 12), 14);
  for (const x of [0.19, -0.19]) {
    const p = mesh(postGeo, M.walnut);
    p.position.set(x, 0, -0.19);
    p.rotation.x = -0.09;
    g.add(p);
  }
  // seat frame + cushion (cushion top at 0.46)
  const frame = mesh(rbox(0.46, 0.045, 0.44, 0.015), M.walnut);
  frame.position.set(0, 0.4, -0.005);
  g.add(frame);
  const cush = mesh(rbox(0.43, 0.055, 0.41, 0.025, 4), seatMat);
  cush.position.set(0, 0.4325, 0);
  g.add(cush);
  // stretchers
  const sGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.36, 8);
  for (const z of [0.17, -0.19]) {
    const s = mesh(sGeo, M.walnut); s.rotation.z = PI / 2; s.position.set(0, 0.14, z); g.add(s);
  }
  for (const x of [0.19, -0.19]) {
    const s = mesh(sGeo, M.walnut); s.rotation.x = PI / 2; s.position.set(x, 0.12, -0.01); s.scale.y = 1.0; g.add(s);
  }
  // curved backrest: top rail + mid rail + spindles
  const rail = mesh(bendZ(rbox(0.44, 0.12, 0.03, 0.012, 3), 0.55), M.walnut);
  rail.position.set(0, 0.86, -0.255);
  rail.rotation.x = -0.09;
  g.add(rail);
  const rail2 = mesh(bendZ(rbox(0.4, 0.04, 0.025, 0.01, 3), 0.55), M.walnut);
  rail2.position.set(0, 0.58, -0.23);
  rail2.rotation.x = -0.09;
  g.add(rail2);
  const spGeo = new THREE.CylinderGeometry(0.008, 0.009, 0.24, 8);
  for (const x of [-0.1, 0, 0.1]) {
    const s = mesh(spGeo, M.walnut);
    s.position.set(x, 0.71, -0.243 + 0.55 * x * x);
    s.rotation.x = -0.09;
    g.add(s);
  }
  if (rosa) {
    // Rosa's knitted throw draped over the back + a little lumbar cushion
    const knit = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#c9704c'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        for (let x = 0; x < w; x += 16) {
          c.fillStyle = 'rgba(255,220,190,0.25)';
          c.beginPath(); c.ellipse(x + 4, y + 8, 3.5, 7, 0.5, 0, PI * 2); c.fill();
          c.beginPath(); c.ellipse(x + 12, y + 8, 3.5, 7, -0.5, 0, PI * 2); c.fill();
        }
      }
      c.fillStyle = '#f1e2c6';
      for (let y = 40; y < h; y += 96) c.fillRect(0, y, w, 14);
      noiseFill(c, w, h, null, 16, 91);
    }, { repeat: [2, 2] });
    const knitMat = new THREE.MeshPhysicalMaterial({ map: knit, roughness: 0.95, sheen: 1, sheenColor: new THREE.Color(0xffd1b0), sheenRoughness: 0.6 });
    const throwGeo = new THREE.PlaneGeometry(0.42, 0.5, 20, 24);
    const p = throwGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      // drape over the rail: top section bends back over, folds ripple downwards
      const tt = (0.25 - y); // 0 at top
      let z = 0.012 * Math.sin(x * 40 + y * 6) * Math.min(1, tt * 4);
      z += 0.55 * x * x;
      p.setXYZ(i, x * (1 - tt * 0.1), y, z + 0.01);
    }
    throwGeo.computeVertexNormals();
    const thr = mesh(throwGeo, knitMat);
    thr.position.set(0, 0.68, -0.235);
    thr.rotation.x = -0.09;
    g.add(thr);
    const pill = mesh(rbox(0.3, 0.2, 0.08, 0.04, 4), M.cushionSage);
    pill.position.set(0, 0.57, -0.175);
    pill.rotation.x = -0.25;
    g.add(pill);
  }
  return g;
}

// --------------------------------------------------------------- place setting

function makePlate(M, r = 0.13, mat = M.ceramic, rimMat = null) {
  const g = new THREE.Group();
  const prof = [
    [0.0, 0.0], [r * 0.62, 0.0], [r * 0.66, 0.004], [r * 0.72, 0.006],
    [r * 0.9, 0.012], [r * 0.99, 0.019], [r, 0.021], [r * 0.985, 0.023],
    [r * 0.9, 0.0165], [r * 0.72, 0.0105], [r * 0.6, 0.0085], [0.0, 0.0085],
  ];
  g.add(mesh(lathe(prof, 48), mat));
  if (rimMat) {
    const rim = mesh(new THREE.TorusGeometry(r * 0.985, 0.0022, 6, 64), rimMat, { cast: false });
    rim.rotation.x = PI / 2; rim.position.y = 0.0215;
    g.add(rim);
  }
  return g;
}

function makeCutlery(M) {
  const knife = new THREE.Group();
  const kh = mesh(rbox(0.016, 0.006, 0.1, 0.003), M.steel); kh.position.set(0, 0.004, 0.05); knife.add(kh);
  const kb = mesh(rbox(0.018, 0.0025, 0.1, 0.001), M.steel); kb.position.set(0.001, 0.002, -0.05); knife.add(kb);
  const fork = new THREE.Group();
  const fh = mesh(rbox(0.014, 0.006, 0.11, 0.003), M.steel); fh.position.set(0, 0.004, 0.055); fork.add(fh);
  const fn = mesh(rbox(0.022, 0.003, 0.03, 0.0012), M.steel); fn.position.set(0, 0.003, -0.012); fork.add(fn);
  for (let i = 0; i < 4; i++) {
    const tine = mesh(rbox(0.003, 0.0025, 0.045, 0.001), M.steel, { cast: false });
    tine.position.set(-0.0075 + i * 0.005, 0.003, -0.048); fork.add(tine);
  }
  return { knife, fork };
}

function makeFoodPortion(M, food, seed) {
  const g = new THREE.Group();
  const r = rng(seed);
  for (let i = 0; i < 3; i++) {
    const p = mesh(food.potatoGeo, food.potato);
    p.position.set((r() - 0.5) * 0.06 - 0.02, 0.022, (r() - 0.5) * 0.05 + 0.02);
    p.scale.setScalar(0.75 + r() * 0.3);
    p.rotation.set(r() * 3, r() * 3, r() * 3);
    g.add(p);
  }
  const slice = mesh(rbox(0.07, 0.014, 0.045, 0.006), food.roastSlice);
  slice.position.set(0.035, 0.022, -0.015); slice.rotation.y = 0.5;
  g.add(slice);
  for (let i = 0; i < 6; i++) {
    const l = mesh(food.greenGeo, i % 2 ? M.leafLight : M.leaf);
    l.position.set(-0.035 + (r() - 0.5) * 0.04, 0.02 + r() * 0.006, -0.04 + (r() - 0.5) * 0.03);
    l.rotation.set(r() * 0.6, r() * 6, r() * 0.6);
    l.scale.setScalar(0.6 + r() * 0.4);
    g.add(l);
  }
  for (let i = 0; i < 3; i++) {
    const c = mesh(food.carrotGeo, food.carrot);
    c.position.set(0.0 + (r() - 0.5) * 0.04, 0.022, 0.045 + (r() - 0.5) * 0.02);
    c.rotation.set(PI / 2, 0, r() * 6);
    g.add(c);
  }
  return g;
}

function makePlaceSetting(M, food, { napkinMat, rimMat, plateR = 0.125, seed = 1, withFood = true, kid = false }) {
  // local frame: diner sits at +Z looking toward -Z (setting faces the diner)
  const g = new THREE.Group();
  const mat = mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.004, 48), food.placemat, { cast: false });
  mat.position.y = 0.002;
  g.add(mat);
  const plate = makePlate(M, plateR, kid ? M.ceramicSage : M.ceramic, rimMat);
  plate.position.y = 0.004;
  g.add(plate);
  if (withFood) {
    const f = makeFoodPortion(M, food, seed);
    f.position.y = 0.004;
    if (kid) f.scale.setScalar(0.8);
    g.add(f);
  }
  const { knife, fork } = makeCutlery(M);
  // diner's right is -X in this local frame (diner faces -Z)... diner at +Z facing -Z: right hand = -X
  knife.position.set(-(plateR + 0.04), 0.004, 0.02);
  fork.position.set(plateR + 0.035, 0.004, 0.02);
  // knife/fork lie along Z with handles toward the diner (+Z)
  g.add(knife, fork);
  // rolled linen napkin through a brass ring
  const napkin = mesh(new THREE.CapsuleGeometry(0.017, 0.11, 6, 16), napkinMat);
  napkin.rotation.x = PI / 2; napkin.scale.set(1, 1, 0.85);
  napkin.position.set(plateR + 0.1, 0.0165, 0.02);
  g.add(napkin);
  const ring = mesh(new THREE.TorusGeometry(0.0205, 0.0045, 10, 28), M.brass);
  ring.scale.set(1, 0.88, 1.6);
  ring.position.set(plateR + 0.1, 0.0165, 0.02);
  g.add(ring);
  return g;
}

// -------------------------------------------------------------------- center food

function makeFoodKit(M) {
  const F = {};
  const roastTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b8642c'; g.fillRect(0, 0, w, h);
    blotches(g, w, h, 60, 'rgba(110,50,15,A)', 8, 40, 61, 0.35);
    blotches(g, w, h, 40, 'rgba(240,170,80,A)', 8, 30, 62, 0.35);
    noiseFill(g, w, h, null, 20, 63);
  });
  F.roast = new THREE.MeshPhysicalMaterial({ map: roastTex, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  F.roastSlice = new THREE.MeshStandardMaterial({ color: 0xe9c6a5, roughness: 0.7 });
  F.potato = new THREE.MeshPhysicalMaterial({ color: 0xe3a64a, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.3 });
  F.carrot = new THREE.MeshStandardMaterial({ color: 0xe8772e, roughness: 0.5 });
  F.tomato = new THREE.MeshPhysicalMaterial({ color: 0xd8382a, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  F.crust = new THREE.MeshStandardMaterial({ color: 0xc58a4a, roughness: 0.75 });
  F.crumb = new THREE.MeshStandardMaterial({ color: 0xf1dfbd, roughness: 0.9 });
  F.water = new THREE.MeshPhysicalMaterial({ color: 0xbfd6e0, roughness: 0.05, metalness: 0, clearcoat: 1 });
  F.potatoGeo = new THREE.IcosahedronGeometry(0.016, 2);
  F.potatoGeo.scale(1, 0.8, 1.15);
  F.greenGeo = new THREE.SphereGeometry(0.014, 10, 6);
  F.greenGeo.scale(1, 0.25, 0.7);
  F.carrotGeo = new THREE.CapsuleGeometry(0.0055, 0.03, 4, 8);
  const placemat = canvasTex(512, 512, (g, w, h) => {
    // woven rattan rings
    g.fillStyle = '#d8b98a'; g.fillRect(0, 0, w, h);
    for (let rr = 4; rr < w / 2; rr += 7) {
      g.strokeStyle = rr % 14 < 7 ? 'rgba(140,95,50,0.45)' : 'rgba(255,235,200,0.35)';
      g.lineWidth = 3;
      g.beginPath(); g.arc(w / 2, h / 2, rr, 0, PI * 2); g.stroke();
    }
    for (let a = 0; a < 96; a++) {
      g.strokeStyle = 'rgba(120,80,40,0.12)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(w / 2, h / 2);
      g.lineTo(w / 2 + Math.cos(a / 96 * PI * 2) * w, h / 2 + Math.sin(a / 96 * PI * 2) * h); g.stroke();
    }
    noiseFill(g, w, h, null, 14, 64);
  });
  F.placemat = new THREE.MeshPhysicalMaterial({ map: placemat, roughness: 0.85, sheen: 0.5, sheenColor: new THREE.Color(0xfff0d0) });
  return F;
}

function makeRoast(M, F) {
  const g = new THREE.Group();
  // oval platter
  const platter = makePlate(M, 0.15, M.ceramic, M.ceramicTerra);
  platter.scale.set(1.35, 1, 0.9);
  g.add(platter);
  const body = mesh(new THREE.SphereGeometry(1, 40, 24), F.roast);
  body.scale.set(0.085, 0.055, 0.064);
  body.position.set(0, 0.06, 0);
  g.add(body);
  const breast = mesh(new THREE.SphereGeometry(1, 32, 20), F.roast);
  breast.scale.set(0.06, 0.04, 0.035);
  for (const s of [-1, 1]) {
    const b = breast.clone(); b.position.set(0.012, 0.085, s * 0.026); g.add(b);
  }
  const legGeo = new THREE.CapsuleGeometry(0.022, 0.04, 6, 14);
  const boneGeo = new THREE.CylinderGeometry(0.006, 0.007, 0.03, 8);
  for (const s of [-1, 1]) {
    const leg = mesh(legGeo, F.roast);
    leg.position.set(0.06, 0.055, s * 0.05);
    leg.rotation.set(s * 0.35, 0, -1.2);
    g.add(leg);
    const bone = mesh(boneGeo, M.ceramic);
    bone.position.set(0.105, 0.07, s * 0.055);
    bone.rotation.z = -1.2;
    g.add(bone);
  }
  const r = rng(71);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * PI * 2 + r() * 0.2;
    const p = mesh(F.potatoGeo, F.potato);
    p.position.set(Math.cos(a) * 0.15, 0.03, Math.sin(a) * 0.095);
    p.scale.setScalar(1 + r() * 0.5);
    p.rotation.set(r() * 3, r() * 3, r() * 3);
    g.add(p);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2 + 0.2;
    const c = mesh(F.carrotGeo, F.carrot);
    c.position.set(Math.cos(a) * 0.12, 0.028, Math.sin(a) * 0.07);
    c.rotation.set(PI / 2, 0, a);
    g.add(c);
  }
  // rosemary sprigs
  const sprig = new THREE.CylinderGeometry(0.0015, 0.0015, 0.06, 4);
  const needle = new THREE.SphereGeometry(0.004, 6, 4); needle.scale(0.5, 0.5, 2);
  for (let i = 0; i < 3; i++) {
    const sg = new THREE.Group();
    sg.add(mesh(sprig, M.stem));
    for (let k = 0; k < 8; k++) {
      const n = mesh(needle, M.leaf, { cast: false });
      n.position.y = -0.025 + k * 0.007; n.rotation.y = k * 1.3; n.position.x = 0.003 * (k % 2 ? 1 : -1);
      sg.add(n);
    }
    sg.rotation.set(PI / 2, 0, 0.5 + i * 1.6);
    sg.position.set(-0.04 + i * 0.03, 0.105 - i * 0.012, -0.01 + i * 0.01);
    g.add(sg);
  }
  return g;
}

function makeSalad(M, F) {
  const g = new THREE.Group();
  const prof = smoothProfile([[0, 0], [0.05, 0], [0.06, 0.006], [0.1, 0.035], [0.115, 0.07], [0.112, 0.075], [0.095, 0.04], [0.055, 0.012], [0, 0.01]], 40);
  g.add(mesh(lathe(prof, 48), M.walnutLight));
  const r = rng(81);
  const leafGeo = new THREE.SphereGeometry(0.03, 12, 8); leafGeo.scale(1, 0.22, 0.65);
  const im = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }), 46);
  const dummy = new THREE.Object3D();
  const cols = [0x6fa356, 0x8bbd5e, 0x4f8a45, 0xa8c97a, 0x7a3b5a];
  for (let i = 0; i < 46; i++) {
    const a = r() * PI * 2, rad = Math.sqrt(r()) * 0.085;
    dummy.position.set(Math.cos(a) * rad, 0.06 + (0.085 - rad) * 0.25 + r() * 0.02, Math.sin(a) * rad);
    dummy.rotation.set((r() - 0.5) * 1.2, r() * 6, (r() - 0.5) * 1.2);
    dummy.scale.setScalar(0.7 + r() * 0.5);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
    im.setColorAt(i, new THREE.Color(cols[Math.floor(r() * cols.length)]).convertSRGBToLinear());
  }
  im.castShadow = true; im.receiveShadow = true;
  g.add(im);
  const tomGeo = new THREE.SphereGeometry(0.012, 16, 10);
  for (let i = 0; i < 7; i++) {
    const a = r() * PI * 2, rad = 0.02 + r() * 0.06;
    const t = mesh(tomGeo, F.tomato); t.position.set(Math.cos(a) * rad, 0.082 + r() * 0.01, Math.sin(a) * rad);
    g.add(t);
  }
  // salad servers
  const srv = mesh(rbox(0.012, 0.006, 0.17, 0.003), M.walnutLight);
  srv.position.set(0.05, 0.095, 0.02); srv.rotation.set(0.3, 0.5, 0);
  g.add(srv);
  return g;
}

function makeBread(M, F) {
  const g = new THREE.Group();
  const board = mesh(rbox(0.3, 0.02, 0.16, 0.008), M.walnutLight);
  board.position.y = 0.01; g.add(board);
  const loaf = mesh(new THREE.CapsuleGeometry(0.045, 0.11, 8, 20), F.crust);
  loaf.rotation.z = PI / 2; loaf.scale.set(0.85, 1, 1); loaf.position.set(-0.03, 0.055, 0);
  g.add(loaf);
  const cutGeo = new THREE.TorusGeometry(0.03, 0.004, 6, 16, PI);
  for (let i = 0; i < 3; i++) {
    const c = mesh(cutGeo, F.crumb, { cast: false });
    c.position.set(-0.08 + i * 0.045, 0.06, 0);
    c.rotation.set(0, PI / 2, 0); c.scale.set(1, 1.2, 1);
    c.position.y = 0.06;
    g.add(c);
  }
  for (let i = 0; i < 2; i++) {
    const s = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.012, 24), F.crumb);
    s.rotation.z = PI / 2 - 0.25 - i * 0.12; s.scale.set(1, 1, 0.85);
    s.position.set(0.075 + i * 0.022, 0.045, 0.01);
    g.add(s);
  }
  return g;
}

function makeJug(M, F) {
  const g = new THREE.Group();
  const prof = smoothProfile([[0, 0], [0.04, 0], [0.05, 0.02], [0.055, 0.08], [0.045, 0.15], [0.042, 0.19], [0.048, 0.205], [0.045, 0.206], [0.036, 0.19], [0.036, 0.12], [0, 0.12]], 40);
  g.add(mesh(lathe(prof, 40), M.ceramicTerra));
  const water = mesh(new THREE.CircleGeometry(0.037, 32), F.water, { cast: false });
  water.rotation.x = -PI / 2; water.position.y = 0.17; g.add(water);
  const handle = mesh(new THREE.TorusGeometry(0.035, 0.007, 10, 24, PI * 1.1), M.ceramicTerra);
  handle.position.set(-0.05, 0.12, 0); handle.rotation.z = PI / 2 + 0.2;
  g.add(handle);
  return g;
}

function makeFlowerVase(M) {
  const g = new THREE.Group();
  const prof = smoothProfile([[0, 0], [0.025, 0], [0.034, 0.03], [0.03, 0.07], [0.014, 0.1], [0.017, 0.115], [0.014, 0.116], [0.0, 0.1]], 32);
  g.add(mesh(lathe(prof, 32), M.ceramicSage));
  const r = rng(91);
  const petalGeo = new THREE.SphereGeometry(0.009, 10, 6); petalGeo.scale(1, 0.4, 1.6); petalGeo.translate(0, 0, 0.011);
  const centerGeo = new THREE.SphereGeometry(0.006, 10, 6);
  const cols = [0xf6efe4, 0xeab6a8, 0xd9a441, 0xf3d3c4, 0xc9704c];
  for (let i = 0; i < 6; i++) {
    const h = 0.17 + r() * 0.07;
    const lean = (r() - 0.5) * 0.5, yaw = r() * PI * 2;
    const stem = mesh(new THREE.CylinderGeometry(0.0016, 0.0018, h, 5), M.stem);
    const sg = new THREE.Group();
    stem.position.y = h / 2; sg.add(stem);
    const fl = new THREE.Group();
    const pm = new THREE.MeshPhysicalMaterial({ color: cols[i % cols.length], roughness: 0.6, sheen: 0.6, sheenColor: new THREE.Color(0xffffff), side: THREE.DoubleSide });
    const n = 6;
    for (let k = 0; k < n; k++) {
      const p = mesh(petalGeo, pm); p.rotation.y = (k / n) * PI * 2; p.rotation.x = -0.35; fl.add(p);
    }
    fl.add(mesh(centerGeo, M.ceramicMustard));
    fl.position.y = h;
    fl.rotation.x = 0.3;
    sg.add(fl);
    sg.rotation.set(lean, yaw, (r() - 0.5) * 0.4);
    sg.position.y = 0.08;
    g.add(sg);
  }
  // a couple of leafy sprigs
  const leafGeo = new THREE.SphereGeometry(0.012, 8, 6); leafGeo.scale(0.5, 0.15, 1.4);
  for (let i = 0; i < 6; i++) {
    const l = mesh(leafGeo, M.leafLight);
    l.position.set((r() - 0.5) * 0.04, 0.12 + r() * 0.06, (r() - 0.5) * 0.04);
    l.rotation.set(r() * 1.5, r() * 6, r());
    g.add(l);
  }
  return g;
}

function makeSaltPepper(M) {
  const g = new THREE.Group();
  const prof = smoothProfile([[0, 0], [0.014, 0], [0.016, 0.01], [0.012, 0.035], [0.014, 0.05], [0.008, 0.06], [0, 0.062]], 20);
  const a = mesh(lathe(prof, 20), M.ceramic); a.position.x = -0.02; g.add(a);
  const b = mesh(lathe(prof, 20), M.walnut); b.position.x = 0.02; g.add(b);
  return g;
}

// ------------------------------------------------------------------------- cake

function makeCake(M) {
  const cake = new THREE.Group();
  cake.name = 'cake';
  // ceramic stand
  const standProf = smoothProfile([[0, 0], [0.075, 0], [0.078, 0.006], [0.05, 0.014], [0.022, 0.03], [0.02, 0.055], [0.06, 0.068], [0.15, 0.072], [0.152, 0.078], [0.0, 0.078]], 48);
  cake.add(mesh(lathe(standProf, 56), M.ceramic));
  const top = 0.078;
  const sponge = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#f7d9d2'; g.fillRect(0, 0, w, h);
    // piped vertical ridges
    for (let x = 0; x < w; x += 16) {
      const gr = g.createLinearGradient(x, 0, x + 16, 0);
      gr.addColorStop(0, 'rgba(200,140,140,0.2)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(200,140,140,0.2)');
      g.fillStyle = gr; g.fillRect(x, 0, 16, h);
    }
    noiseFill(g, w, h, null, 6, 101);
  });
  const frostMat = new THREE.MeshPhysicalMaterial({ map: sponge, roughness: 0.55, sheen: 0.6, sheenColor: new THREE.Color(0xffffff), clearcoat: 0.2 });
  const creamMat = new THREE.MeshPhysicalMaterial({ color: 0xfbf3e6, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.3 });
  const body = mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.1, 64, 1, false), frostMat);
  body.position.y = top + 0.05;
  cake.add(body);
  const capTop = top + 0.1;
  // creamy top with rounded edge
  const capProf = smoothProfile([[0, 0.0], [0.105, 0.0], [0.118, 0.004], [0.12, 0.01], [0.112, 0.016], [0.0, 0.016]], 20);
  const cap = mesh(lathe(capProf, 64), creamMat);
  cap.position.y = capTop - 0.006;
  cake.add(cap);
  // drips
  const r = rng(111);
  const dripGeo = new THREE.CapsuleGeometry(0.008, 1, 4, 8);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * PI * 2 + r() * 0.08;
    const len = 0.01 + r() * 0.03;
    const d = mesh(dripGeo, creamMat, { cast: false });
    d.scale.set(1, len, 0.7);
    d.position.set(Math.cos(a) * 0.115, capTop - len * 0.5 - 0.004, Math.sin(a) * 0.115);
    d.rotation.y = -a;
    cake.add(d);
  }
  // piped rosettes around the bottom + top edge
  const roseGeo = new THREE.TorusKnotGeometry(0.008, 0.004, 32, 6, 2, 3);
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * PI * 2;
    const p = mesh(roseGeo, creamMat, { cast: false });
    p.position.set(Math.cos(a) * 0.117, top + 0.007, Math.sin(a) * 0.117);
    p.rotation.x = PI / 2; p.scale.setScalar(0.9);
    cake.add(p);
  }
  // berries on top
  const berryMat = new THREE.MeshPhysicalMaterial({ color: 0xc23a4a, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  const berryGeo = new THREE.SphereGeometry(0.009, 14, 10);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * PI * 2 + 0.2;
    const b = mesh(berryGeo, berryMat); b.position.set(Math.cos(a) * 0.092, capTop + 0.014, Math.sin(a) * 0.092); cake.add(b);
  }
  // sprinkles (instanced)
  const sprGeo = new THREE.CapsuleGeometry(0.0012, 0.005, 2, 4);
  const spr = new THREE.InstancedMesh(sprGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }), 140);
  const dummy = new THREE.Object3D();
  const sc = [0x9cc3ae, 0xd9a441, 0x5f7ea3, 0xe88d9a, 0xffffff, 0xc9704c];
  for (let i = 0; i < 140; i++) {
    const a = r() * PI * 2, rad = Math.sqrt(r()) * 0.08;
    dummy.position.set(Math.cos(a) * rad, capTop + 0.0105, Math.sin(a) * rad);
    dummy.rotation.set(PI / 2, 0, r() * PI * 2);
    dummy.updateMatrix();
    spr.setMatrixAt(i, dummy.matrix);
    spr.setColorAt(i, new THREE.Color(sc[i % sc.length]).convertSRGBToLinear());
  }
  cake.add(spr);
  // 7 candles
  const stripe = canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = '#fbf3e6'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e88d9a'; g.lineWidth = 12;
    for (let y = -w; y < h + w; y += 40) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + w); g.stroke(); }
  });
  const candleMats = [0xffffff, 0xd9f0e3, 0xfff1c9].map((c) => new THREE.MeshPhysicalMaterial({ color: c, map: stripe, roughness: 0.4, clearcoat: 0.3 }));
  const candleGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.065, 14);
  const wickGeo = new THREE.CylinderGeometry(0.0008, 0.0008, 0.008, 4);
  const wickMat = new THREE.MeshStandardMaterial({ color: 0x1d1612, roughness: 1 });
  // flame teardrop, origin at its base so scale(0) shrinks to the wick
  const fprof = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const rr = 0.0062 * Math.pow(Math.sin(PI * Math.min(1, t * 1.05)), 0.85) * (1 - 0.45 * t);
    fprof.push(V2(Math.max(rr, 0), t * 0.03));
  }
  const flameGeo = new THREE.LatheGeometry(fprof, 16).scale(1.35, 1.35, 1.35);
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.55, 0.45), transparent: true, opacity: 0.92, depthWrite: false });
  const coreGeo = flameGeo.clone().scale(0.5, 0.55, 0.5);
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.4, 2.4) });
  const flames = [];
  const flameCores = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * PI * 2 + 0.3;
    const cg = new THREE.Group();
    cg.position.set(Math.cos(a) * 0.062, capTop + 0.008, Math.sin(a) * 0.062);
    const c = mesh(candleGeo, candleMats[i % 3]);
    c.position.y = 0.0325;
    cg.add(c);
    const w = mesh(wickGeo, wickMat, { cast: false }); w.position.y = 0.068; cg.add(w);
    const f = new THREE.Mesh(flameGeo, flameMat);
    f.name = `cakeFlame${i}`;
    f.position.y = 0.069;
    f.castShadow = false; f.receiveShadow = false;
    f.userData.phase = i * 1.37;
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.y = 0.001;
    f.add(core);
    cg.add(f);
    cake.add(cg);
    flames.push(f);
    flameCores.push(core);
  }
  cake.userData.flameTipY = capTop + 0.008 + 0.069 + 0.02;
  return { cake, flames, flameCores };
}

// ---------------------------------------------------------------- the outdoors

function makeOutdoors() {
  const g = new THREE.Group();
  const sky = canvasTex(2048, 1024, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#22315e');
    gr.addColorStop(0.32, '#45578e');
    gr.addColorStop(0.55, '#8c87b5');
    gr.addColorStop(0.7, '#d79fa6');
    gr.addColorStop(0.8, '#f4b886');
    gr.addColorStop(1.0, '#f7c98e');
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    const r = rng(121);
    // stars
    for (let i = 0; i < 160; i++) {
      const y = r() * h * 0.45;
      c.fillStyle = `rgba(255,250,235,${(0.3 + r() * 0.6) * (1 - y / (h * 0.45))})`;
      c.beginPath(); c.arc(r() * w, y, 0.8 + r() * 1.4, 0, PI * 2); c.fill();
    }
    // crescent moon
    const mx = w * 0.64, my = h * 0.2;
    const mg = c.createRadialGradient(mx, my, 10, mx, my, 120);
    mg.addColorStop(0, 'rgba(255,240,210,0.35)'); mg.addColorStop(1, 'rgba(255,240,210,0)');
    c.fillStyle = mg; c.fillRect(mx - 120, my - 120, 240, 240);
    c.fillStyle = '#fff3d6'; c.beginPath(); c.arc(mx, my, 28, 0, PI * 2); c.fill();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath(); c.arc(mx + 12, my - 8, 25, 0, PI * 2); c.fill();
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = gr; // nothing
    // soft clouds
    for (let i = 0; i < 9; i++) {
      const cx = r() * w, cy = h * (0.45 + r() * 0.2);
      c.fillStyle = 'rgba(250,200,190,0.18)';
      c.beginPath(); c.ellipse(cx, cy, 140 + r() * 200, 12 + r() * 14, 0, 0, PI * 2); c.fill();
    }
    // distant hills
    const hill = (y0, amp, col, f, ph) => {
      c.fillStyle = col; c.beginPath(); c.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) c.lineTo(x, y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 2.7) * amp * 0.3);
      c.lineTo(w, h); c.fill();
    };
    hill(h * 0.78, 22, '#6a6a96', 0.004, 1);
    hill(h * 0.83, 16, '#4d5180', 0.006, 2.3);
    // rooftops with warm windows
    let x = 0;
    while (x < w) {
      const bw = 80 + r() * 140, bh = 50 + r() * 90, base = h * 0.92;
      c.fillStyle = '#323659';
      c.fillRect(x, base - bh, bw, bh + 40);
      c.beginPath(); c.moveTo(x - 8, base - bh); c.lineTo(x + bw / 2, base - bh - 30 - r() * 30); c.lineTo(x + bw + 8, base - bh); c.fill();
      for (let k = 0; k < 3; k++) {
        if (r() < 0.55) {
          c.fillStyle = r() < 0.7 ? '#ffc970' : '#ffe2a8';
          c.shadowColor = '#ffb347'; c.shadowBlur = 14;
          c.fillRect(x + 12 + k * (bw - 30) / 3, base - bh + 16 + r() * 18, 12, 14);
          c.shadowBlur = 0;
        }
      }
      x += bw + 10 + r() * 40;
    }
    // trees
    for (let i = 0; i < 18; i++) {
      const tx = r() * w, ty = h * (0.86 + r() * 0.05), tr = 30 + r() * 50;
      c.fillStyle = '#2a3150';
      c.beginPath(); c.ellipse(tx, ty, tr * 0.8, tr, 0, 0, PI * 2); c.fill();
    }
    c.fillStyle = '#262b46'; c.fillRect(0, h * 0.95, w, h * 0.05);
  });
  const skyMat = new THREE.MeshBasicMaterial({ map: sky, fog: false });
  const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 8), skyMat);
  skyMesh.position.set(0, 3.3, -7.5);
  skyMesh.name = 'sky';
  g.add(skyMesh);
  // near garden: hedge + fence silhouettes (alpha)
  const hedge = canvasTex(1024, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const r = rng(131);
    c.fillStyle = '#3b3a4a';
    for (let i = 0; i < 80; i++) {
      c.fillStyle = i % 2 ? '#2c3a3a' : '#34443f';
      const x = r() * w, y = h * (0.55 + r() * 0.45);
      c.beginPath(); c.arc(x, y, 18 + r() * 34, 0, PI * 2); c.fill();
    }
    // a garden lantern glow
    const lx = w * 0.22, ly = h * 0.55;
    const gl = c.createRadialGradient(lx, ly, 2, lx, ly, 60);
    gl.addColorStop(0, 'rgba(255,200,120,0.9)'); gl.addColorStop(1, 'rgba(255,200,120,0)');
    c.fillStyle = gl; c.fillRect(lx - 60, ly - 60, 120, 120);
  });
  const hedgeMesh = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.2), new THREE.MeshBasicMaterial({ map: hedge, transparent: true, alphaTest: 0.02, fog: false, color: 0xcfcfe0 }));
  hedgeMesh.position.set(0, 0.35, -4.2);
  g.add(hedgeMesh);
  return g;
}

// ------------------------------------------------------------------ plants

function makeLeafGeo(len = 0.22, wid = 0.13, bend = 1.2) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(wid * 0.6, len * 0.1, wid * 0.55, len * 0.75, 0, len);
  s.bezierCurveTo(-wid * 0.55, len * 0.75, -wid * 0.6, len * 0.1, 0, 0);
  const geo = new THREE.ShapeGeometry(s, 10);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, -bend * (y / len) * (y / len) * len * 0.3 + Math.abs(x) * 0.35);
  }
  geo.computeVertexNormals();
  return geo;
}

function makeBigPlant(M, seed = 5, potMat) {
  const g = new THREE.Group();
  const r = rng(seed);
  const potProf = smoothProfile([[0, 0], [0.15, 0], [0.17, 0.02], [0.19, 0.3], [0.2, 0.36], [0.205, 0.38], [0.19, 0.38], [0.18, 0.36], [0, 0.34]], 32);
  g.add(mesh(lathe(potProf, 40), potMat || M.terracotta));
  const soil = mesh(new THREE.CircleGeometry(0.18, 32), M.soil, { cast: false });
  soil.rotation.x = -PI / 2; soil.position.y = 0.345; g.add(soil);
  const leafGeo = makeLeafGeo(0.26, 0.16, 1.4);
  const stems = 5;
  for (let s = 0; s < stems; s++) {
    const h = 0.9 + r() * 0.7;
    const lean = 0.08 + r() * 0.18, yaw = (s / stems) * PI * 2 + r();
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.34, 0),
      new THREE.Vector3(Math.cos(yaw) * lean * 0.3, 0.34 + h * 0.4, Math.sin(yaw) * lean * 0.3),
      new THREE.Vector3(Math.cos(yaw) * lean, 0.34 + h, Math.sin(yaw) * lean),
    ]);
    g.add(mesh(new THREE.TubeGeometry(curve, 16, 0.009, 6), M.stem));
    const nl = 6 + Math.floor(r() * 4);
    for (let k = 0; k < nl; k++) {
      const t = 0.35 + (k / nl) * 0.65;
      const pos = curve.getPoint(t);
      const l = mesh(leafGeo, k % 3 === 0 ? M.leafLight : M.leaf);
      l.position.copy(pos);
      l.rotation.set(-0.9 + r() * 0.8, yaw + k * 2.4, (r() - 0.5) * 0.6, 'YXZ');
      l.scale.setScalar(0.75 + r() * 0.5);
      g.add(l);
    }
  }
  return g;
}

function makeTrailingPlant(M, potMat, seed = 9) {
  const g = new THREE.Group();
  const r = rng(seed);
  const potProf = smoothProfile([[0, 0], [0.05, 0], [0.065, 0.06], [0.07, 0.1], [0.064, 0.1], [0, 0.09]], 20);
  g.add(mesh(lathe(potProf, 28), potMat));
  const lg = makeLeafGeo(0.05, 0.04, 0.6);
  for (let v = 0; v < 7; v++) {
    const yaw = r() * PI * 2;
    const len = 0.1 + r() * 0.35;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      pts.push(new THREE.Vector3(Math.cos(yaw) * (0.05 + t * 0.12), 0.1 + 0.04 * Math.sin(t * PI) - t * len, Math.sin(yaw) * (0.05 + t * 0.12)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    for (let k = 0; k < 9; k++) {
      const l = mesh(lg, k % 2 ? M.leafLight : M.leaf, { cast: false });
      l.position.copy(curve.getPoint(k / 9));
      l.rotation.set(r() * 2 - 1.5, r() * 6, r() - 0.5);
      g.add(l);
    }
  }
  return g;
}

// ------------------------------------------------------------------ main build

export function buildDining(scene, { renderer, envIntensity = 0.12 } = {}) {
  if (renderer && renderer.capabilities) ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  RectAreaLightUniformsLib.init();

  const root = new THREE.Group();
  root.name = 'dining';
  scene.add(root);
  const M = makeMaterials();
  const F = makeFoodKit(M);
  const animated = { curtains: [] };

  const W = 3, D = 2.5, H = 2.7;

  // ---------------- floor
  const floor = mesh(new THREE.PlaneGeometry(2 * W, 2 * D), M.floor, { cast: false, name: 'floor' });
  floor.rotation.x = -PI / 2;
  root.add(floor);

  // ---------------- rug under the table
  const rugTex = canvasTex(1024, 768, (c, w, h) => {
    c.fillStyle = '#efe0c6'; c.fillRect(0, 0, w, h);
    const b = 46;
    c.fillStyle = '#b8603f'; c.fillRect(b, b, w - 2 * b, h - 2 * b);
    c.strokeStyle = '#efe0c6'; c.lineWidth = 8; c.strokeRect(b + 26, b + 26, w - 2 * b - 52, h - 2 * b - 52);
    // diamond lattice
    c.strokeStyle = 'rgba(239,224,198,0.22)'; c.lineWidth = 3;
    const s = 34;
    c.save(); c.beginPath(); c.rect(b + 40, b + 40, w - 2 * b - 80, h - 2 * b - 80); c.clip();
    for (let x = -h; x < w + h; x += s) {
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x + h, h); c.stroke();
      c.beginPath(); c.moveTo(x, h); c.lineTo(x + h, 0); c.stroke();
    }
    c.restore();
    // medallion
    c.strokeStyle = 'rgba(239,224,198,0.6)'; c.lineWidth = 6;
    c.beginPath(); c.ellipse(w / 2, h / 2, 130, 96, 0, 0, PI * 2); c.stroke();
    c.fillStyle = '#c47a52';
    c.beginPath(); c.ellipse(w / 2, h / 2, 112, 80, 0, 0, PI * 2); c.fill();
    c.strokeStyle = 'rgba(217,164,65,0.7)'; c.lineWidth = 4;
    c.beginPath(); c.ellipse(w / 2, h / 2, 70, 50, 0, 0, PI * 2); c.stroke();
    // border motif
    c.fillStyle = '#7c8f7f';
    for (let x = b + 20; x < w - b; x += 40) { c.fillRect(x, b / 2 - 6, 16, 12); c.fillRect(x, h - b / 2 - 6, 16, 12); }
    for (let y = b + 20; y < h - b; y += 40) { c.fillRect(b / 2 - 6, y, 12, 16); c.fillRect(w - b / 2 - 6, y, 12, 16); }
    noiseFill(c, w, h, null, 22, 141);
  });
  const rugMat = new THREE.MeshPhysicalMaterial({ map: rugTex, roughness: 1, sheen: 1, sheenColor: new THREE.Color(0xffd9b8), sheenRoughness: 0.7 });
  const rug = new THREE.Group();
  const rugBase = mesh(rbox(3.2, 0.012, 2.3, 0.006, 2), new THREE.MeshStandardMaterial({ color: 0xe6d4b6, roughness: 1 }), { cast: false });
  rugBase.position.y = 0.006;
  rug.add(rugBase);
  const rugTop = mesh(new THREE.PlaneGeometry(3.18, 2.28), rugMat, { cast: false });
  rugTop.rotation.x = -PI / 2; rugTop.position.y = 0.0125;
  rug.add(rugTop);
  rug.position.set(0, 0, 0);
  root.add(rug);

  // ---------------- ceiling
  const ceil = mesh(new THREE.PlaneGeometry(2 * W, 2 * D), M.ceiling, { cast: false, name: 'ceiling' });
  ceil.rotation.x = PI / 2; ceil.position.y = H;
  root.add(ceil);

  // ---------------- walls (each wall is a group whose local +Z points into the room, local X runs along it)
  const walls = {
    back: { pos: [0, 0, -D], rot: 0, len: 2 * W, holes: [{ u0: -1.1, u1: 1.1, y0: 0.95, y1: 2.32 }] },
    front: { pos: [0, 0, D], rot: PI, len: 2 * W, holes: [{ u0: -2.2, u1: -1.3, y0: 0, y1: 2.12 }] },
    left: { pos: [-W, 0, 0], rot: PI / 2, len: 2 * D, holes: [] },
    right: { pos: [W, 0, 0], rot: -PI / 2, len: 2 * D, holes: [] },
  };
  const wallGroups = {};
  for (const [key, w] of Object.entries(walls)) {
    const grp = new THREE.Group();
    grp.name = `wall-${key}`;
    grp.position.set(...w.pos);
    grp.rotation.y = w.rot;
    root.add(grp);
    wallGroups[key] = grp;
    const L = w.len / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-L, 0); shape.lineTo(L, 0); shape.lineTo(L, H); shape.lineTo(-L, H); shape.lineTo(-L, 0);
    for (const h of w.holes) {
      if (h.y0 <= 0) {
        // door: cut the outline instead of a hole (holes must not touch the outline)
        continue;
      }
      const p = new THREE.Path();
      p.moveTo(h.u0, h.y0); p.lineTo(h.u0, h.y1); p.lineTo(h.u1, h.y1); p.lineTo(h.u1, h.y0); p.lineTo(h.u0, h.y0);
      shape.holes.push(p);
    }
    let wallShape = shape;
    const door = w.holes.find((h) => h.y0 <= 0);
    if (door) {
      wallShape = new THREE.Shape();
      wallShape.moveTo(-L, 0);
      wallShape.lineTo(door.u0, 0); wallShape.lineTo(door.u0, door.y1); wallShape.lineTo(door.u1, door.y1); wallShape.lineTo(door.u1, 0);
      wallShape.lineTo(L, 0); wallShape.lineTo(L, H); wallShape.lineTo(-L, H); wallShape.lineTo(-L, 0);
    }
    const wm = mesh(new THREE.ShapeGeometry(wallShape), M.wall, { cast: false, receive: true });
    grp.add(wm);

    // wainscoting (sage panels), chair rail, skirting, cornice — merged per wall
    const wain = [], trim = [];
    const box = (arr, w_, h_, d_, x, y, z) => {
      const g = new THREE.BoxGeometry(w_, h_, d_); g.translate(x, y, z); arr.push(g);
    };
    const segs = [];
    if (door) { segs.push([-L, door.u0 - 0.09]); segs.push([door.u1 + 0.09, L]); } else segs.push([-L, L]);
    const WH = 0.88;
    for (const [a, b] of segs) {
      const len = b - a;
      if (len <= 0.02) continue;
      box(wain, len, WH, 0.018, (a + b) / 2, WH / 2, 0.009);
      box(trim, len, 0.13, 0.026, (a + b) / 2, 0.065, 0.026); // skirting
      box(trim, len + 0.002, 0.028, 0.045, (a + b) / 2, WH + 0.005, 0.0225); // chair rail cap
      box(trim, len, 0.012, 0.03, (a + b) / 2, WH - 0.015, 0.02);
      const n = Math.max(1, Math.round((len - 0.1) / 0.62));
      const pw = (len - 0.1) / n;
      for (let i = 0; i < n; i++) {
        const cx = a + 0.05 + pw * (i + 0.5);
        const iw = pw - 0.12, ih = WH - 0.13 - 0.16, cy = 0.13 + 0.08 + ih / 2;
        if (iw <= 0.05) continue;
        // raised moulding frame
        box(wain, iw, 0.022, 0.016, cx, cy + ih / 2, 0.026);
        box(wain, iw, 0.022, 0.016, cx, cy - ih / 2, 0.026);
        box(wain, 0.022, ih, 0.016, cx - iw / 2, cy, 0.026);
        box(wain, 0.022, ih, 0.016, cx + iw / 2, cy, 0.026);
      }
    }
    // cornice
    box(trim, w.len, 0.07, 0.05, 0, H - 0.035, 0.025);
    box(trim, w.len, 0.03, 0.08, 0, H - 0.015, 0.04);
    const wainMesh = mesh(mergeGeometries(wain), M.wainscot, { cast: false });
    const trimMesh = mesh(mergeGeometries(trim), M.trim, { cast: false });
    grp.add(wainMesh, trimMesh);
  }

  // ---------------- window on the back wall
  {
    const grp = wallGroups.back;
    const h = walls.back.holes[0];
    const ww = h.u1 - h.u0, wh = h.y1 - h.y0, cx = (h.u0 + h.u1) / 2, cy = (h.y0 + h.y1) / 2;
    const depth = 0.22;
    // reveals (wall thickness)
    const revealMat = M.wall;
    const rl = mesh(new THREE.PlaneGeometry(depth, wh), revealMat, { cast: false });
    rl.rotation.y = PI / 2; rl.position.set(h.u0, cy, -depth / 2); grp.add(rl);
    const rr = mesh(new THREE.PlaneGeometry(depth, wh), revealMat, { cast: false });
    rr.rotation.y = -PI / 2; rr.position.set(h.u1, cy, -depth / 2); grp.add(rr);
    const rt = mesh(new THREE.PlaneGeometry(ww, depth), revealMat, { cast: false });
    rt.rotation.x = PI / 2; rt.position.set(cx, h.y1, -depth / 2); grp.add(rt);
    // backing wall outside (so nothing leaks around the reveal) — the exterior
    const ext = mesh(new THREE.PlaneGeometry(2 * W, H), new THREE.MeshStandardMaterial({ color: 0x40435f, roughness: 1 }), { cast: false });
    ext.position.set(0, H / 2, -depth - 0.001); ext.rotation.y = PI; // faces away (invisible from inside), safety only
    // sill
    const sill = mesh(rbox(ww + 0.16, 0.035, depth + 0.07, 0.008), M.trim, { cast: false, receive: true });
    sill.position.set(cx, h.y0 - 0.0175, -depth / 2 + 0.035);
    grp.add(sill);
    // casing around the opening
    const cas = [];
    const cb = (w_, h_, x, y) => { const g = new THREE.BoxGeometry(w_, h_, 0.025); g.translate(x, y, 0.0125); cas.push(g); };
    cb(ww + 0.2, 0.09, cx, h.y1 + 0.045);
    cb(0.09, wh + 0.09, h.u0 - 0.045, cy + 0.045 - 0.045);
    cb(0.09, wh + 0.09, h.u1 + 0.045, cy + 0.045 - 0.045);
    grp.add(mesh(mergeGeometries(cas), M.trim, { cast: false }));
    // sashes / mullions (painted white wood), set back in the reveal
    const mull = [];
    const mb = (w_, h_, x, y) => { const g = new THREE.BoxGeometry(w_, h_, 0.045); g.translate(x, y, -depth + 0.06); mull.push(g); };
    mb(ww, 0.06, cx, h.y0 + 0.03); mb(ww, 0.06, cx, h.y1 - 0.03);
    mb(0.06, wh, h.u0 + 0.03, cy); mb(0.06, wh, h.u1 - 0.03, cy);
    mb(0.07, wh, cx, cy); // centre stile
    mb(ww, 0.04, cx, h.y0 + wh * 0.68); // transom
    for (const s of [-1, 1]) mb(0.025, wh * 0.68, cx + s * ww * 0.25, h.y0 + wh * 0.34);
    for (const s of [-1, 1]) mb(ww / 2 - 0.05, 0.025, cx + s * ww * 0.25, h.y0 + wh * 0.34);
    grp.add(mesh(mergeGeometries(mull), new THREE.MeshStandardMaterial({ color: 0xf2ece2, roughness: 0.5 }), { cast: false }));
    // glass: faint reflective sheet
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh),
      new THREE.MeshPhysicalMaterial({ color: 0xdfe8ff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.08, depthWrite: false, envMapIntensity: 1.5 }));
    glass.position.set(cx, cy, -depth + 0.055);
    grp.add(glass);
    // a few things on the sill: little pots
    const sp1 = makeTrailingPlant(M, M.ceramicMustard, 17); sp1.position.set(cx - 0.75, h.y0 + 0.0, -0.06); sp1.scale.setScalar(0.9); grp.add(sp1);
    const sp2 = new THREE.Group();
    const cactusPot = mesh(lathe(smoothProfile([[0, 0], [0.04, 0], [0.045, 0.07], [0, 0.065]], 12), 24), M.ceramic); sp2.add(cactusPot);
    const cac = mesh(new THREE.CapsuleGeometry(0.025, 0.06, 6, 14), M.leaf); cac.position.y = 0.11; sp2.add(cac);
    const cac2 = mesh(new THREE.CapsuleGeometry(0.014, 0.03, 6, 10), M.leaf); cac2.position.set(0.03, 0.12, 0); cac2.rotation.z = -0.6; sp2.add(cac2);
    sp2.position.set(cx + 0.82, h.y0, -0.07); grp.add(sp2);

    // curtains (pleated linen, gentle sway in update)
    const rod = mesh(new THREE.CylinderGeometry(0.014, 0.014, ww + 1.3, 16), M.brass, { cast: false });
    rod.rotation.z = PI / 2; rod.position.set(cx, h.y1 + 0.16, 0.11); grp.add(rod);
    for (const s of [-1, 1]) {
      const fin = mesh(new THREE.SphereGeometry(0.028, 16, 12), M.brass, { cast: false });
      fin.position.set(cx + s * (ww / 2 + 0.66), h.y1 + 0.16, 0.11); grp.add(fin);
      const brk = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.11, 8), M.brass, { cast: false });
      brk.rotation.x = PI / 2; brk.position.set(cx + s * (ww / 2 + 0.5), h.y1 + 0.16, 0.055); grp.add(brk);
    }
    for (const s of [-1, 1]) {
      const cw = 0.78, ch = h.y1 + 0.14 - 0.02;
      const geo = new THREE.PlaneGeometry(cw, ch, 60, 30);
      const p = geo.attributes.position;
      const base = new Float32Array(p.array.length);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        const v = (y + ch / 2) / ch; // 0 bottom .. 1 top
        // pleats + gather toward the tie-back
        const gather = 1 - 0.35 * Math.exp(-Math.pow((v - 0.38) / 0.12, 2));
        const xx = x * gather + s * (1 - gather) * cw * 0.25;
        const z = 0.035 * Math.sin((x / cw) * PI * 13) * (0.7 + 0.3 * v) + 0.02 * (1 - v);
        p.setXYZ(i, xx, y, z);
      }
      base.set(p.array);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, M.curtain);
      m.material.side = THREE.DoubleSide;
      m.castShadow = false; m.receiveShadow = true;
      m.position.set(cx + s * (ww / 2 + 0.16), 0.02 + ch / 2, 0.07);
      grp.add(m);
      animated.curtains.push({ mesh: m, base, ch, cw, s });
      // tie-back
      const tie = mesh(new THREE.TorusGeometry(0.2, 0.03, 10, 32), M.curtain, { cast: false });
      tie.scale.set(1.0, 1.0, 0.28);
      tie.rotation.x = PI / 2;
      tie.position.set(cx + s * (ww / 2 + 0.16) + s * 0.05, 0.02 + ch * 0.38, 0.07);
      tie.scale.x = 0.62;
      grp.add(tie);
    }
    // small framed art right of window
    const art1 = makeFrame(0.42, 0.56, paintArt('botanical'), M, { frameMat: M.walnutLight });
    art1.position.set(2.35, 1.55, 0.0); grp.add(art1);
    const art1b = makeFrame(0.3, 0.3, paintArt('sun'), M, { frameMat: M.brass, border: 0.02 });
    art1b.position.set(2.35, 1.0 + 0.12, 0.0); grp.add(art1b);
  }
  // outdoors behind the window
  root.add(makeOutdoors());

  // ---------------- doorway on the front wall (to a warm hallway)
  {
    const grp = wallGroups.front;
    const d = walls.front.holes[0];
    const dw = d.u1 - d.u0, cx = (d.u0 + d.u1) / 2;
    const cas = [];
    const cb = (w_, h_, x, y) => { const g = new THREE.BoxGeometry(w_, h_, 0.028); g.translate(x, y, 0.014); cas.push(g); };
    cb(dw + 0.2, 0.1, cx, d.y1 + 0.05);
    cb(0.1, d.y1, d.u0 - 0.05, d.y1 / 2);
    cb(0.1, d.y1, d.u1 + 0.05, d.y1 / 2);
    grp.add(mesh(mergeGeometries(cas), M.trim, { cast: false }));
    // hallway volume
    const hall = new THREE.Group();
    const hallMat = new THREE.MeshStandardMaterial({ color: 0xd9c3a3, roughness: 0.95, side: THREE.BackSide });
    const hb = mesh(new THREE.BoxGeometry(dw + 0.8, H, 1.6), hallMat, { cast: false });
    hb.position.set(cx - 0.2, H / 2, -0.8);
    hall.add(hb);
    const hf = mesh(new THREE.PlaneGeometry(dw + 0.8, 1.6), M.floor, { cast: false });
    hf.rotation.x = -PI / 2; hf.position.set(cx - 0.2, 0.001, -0.8); hall.add(hf);
    // hall runner rug + a sconce glow + coat hooks
    const hr = mesh(new THREE.PlaneGeometry(0.6, 1.4), new THREE.MeshStandardMaterial({ color: 0x7c8f7f, roughness: 1 }), { cast: false });
    hr.rotation.x = -PI / 2; hr.position.set(cx, 0.004, -0.8); hall.add(hr);
    const sconce = mesh(new THREE.SphereGeometry(0.06, 20, 12, 0, PI * 2, 0, PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.6, 0.9) }), { cast: false });
    sconce.scale.set(1, 1.3, 1); sconce.rotation.z = -PI / 2;
    sconce.position.set(cx - 0.2 - (dw + 0.8) / 2 + 0.001, 1.75, -0.9);
    hall.add(sconce);
    const hallArt = makeFrame(0.36, 0.48, paintArt('abstract'), M, { frameMat: M.walnut });
    hallArt.position.set(cx, 1.5, -1.59); hall.add(hallArt);
    grp.add(hall);
    // gallery wall left of door (seen from inside) + console
    const ga = makeFrame(0.62, 0.48, paintArt('arches'), M, { frameMat: M.walnutLight });
    ga.position.set(0.35, 1.6, 0); grp.add(ga);
    const gb = makeFrame(0.34, 0.44, paintArt('botanical'), M, { frameMat: M.walnut });
    gb.position.set(-0.25, 1.62, 0); grp.add(gb);
    const gc = makeFrame(0.3, 0.3, paintArt('sun'), M, { frameMat: M.walnut, border: 0.025 });
    gc.position.set(0.95, 1.55, 0); grp.add(gc);
    // console table
    const con = new THREE.Group();
    const ct = mesh(rbox(1.1, 0.035, 0.32, 0.01), M.walnut); ct.position.y = 0.8; con.add(ct);
    const legG = new THREE.CylinderGeometry(0.016, 0.012, 0.78, 10);
    for (const [x, z] of [[-0.5, 0.12], [0.5, 0.12], [-0.5, -0.12], [0.5, -0.12]]) {
      const l = mesh(legG, M.walnut); l.position.set(x, 0.39, z); con.add(l);
    }
    const shelf = mesh(rbox(1.04, 0.02, 0.28, 0.006), M.walnut); shelf.position.y = 0.2; con.add(shelf);
    // things on the console
    const books = new THREE.Group();
    const bc = [0xc9704c, 0xe9dcc4, 0x5f7ea3];
    for (let i = 0; i < 3; i++) {
      const b = mesh(rbox(0.22 - i * 0.02, 0.035, 0.16 - i * 0.01, 0.004), new THREE.MeshStandardMaterial({ color: bc[i], roughness: 0.8 }));
      b.position.y = 0.0175 + i * 0.035; b.rotation.y = i * 0.12; books.add(b);
    }
    books.position.set(-0.3, 0.8175, 0); con.add(books);
    const bowl = mesh(lathe(smoothProfile([[0, 0], [0.04, 0], [0.09, 0.04], [0.1, 0.06], [0.09, 0.06], [0.0, 0.01]], 20), 36), M.ceramicTerra);
    bowl.position.set(0.25, 0.8175, 0); con.add(bowl);
    const vase = makeFlowerVase(M); vase.scale.setScalar(1.4); vase.position.set(0.0, 0.8175, -0.04); con.add(vase);
    con.position.set(0.35, 0, 0.17);
    grp.add(con);
    // basket under console
    const basket = mesh(lathe(smoothProfile([[0, 0], [0.14, 0], [0.16, 0.16], [0.155, 0.17], [0.0, 0.02]], 16), 24), F.placemat);
    basket.position.set(0.0, 0.0, 0.17); grp.add(basket);
  }

  // ---------------- right wall (x = +3): sideboard, lamp, framed family photo, big art
  let sideLamp;
  {
    const grp = wallGroups.right;
    const sb = new THREE.Group();
    const L = 1.7, Dp = 0.44, Hh = 0.78;
    const body = mesh(rbox(L, Hh - 0.16, Dp, 0.02, 3), M.walnut);
    body.position.set(0, 0.16 + (Hh - 0.16) / 2, Dp / 2);
    sb.add(body);
    const topSlab = mesh(rbox(L + 0.04, 0.035, Dp + 0.03, 0.012, 3), M.walnut);
    topSlab.position.set(0, Hh + 0.0175, Dp / 2 + 0.005);
    sb.add(topSlab);
    // doors with cane-ish texture panels
    const cane = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#d9bf91'; c.fillRect(0, 0, w, h);
      c.strokeStyle = 'rgba(110,70,30,0.6)'; c.lineWidth = 3;
      for (let i = -w; i < w * 2; i += 16) {
        c.beginPath(); c.moveTo(i, 0); c.lineTo(i + h, h); c.stroke();
        c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke();
      }
      c.fillStyle = 'rgba(60,35,15,0.5)';
      for (let y = 8; y < h; y += 16) for (let x = 0; x < w; x += 16) { c.beginPath(); c.arc(x + 8, y, 3, 0, PI * 2); c.fill(); }
    }, { repeat: [2, 3] });
    const caneMat = new THREE.MeshStandardMaterial({ map: cane, roughness: 0.8 });
    for (let i = 0; i < 4; i++) {
      const dx = -L / 2 + L / 8 + i * (L / 4);
      const frame = mesh(rbox(L / 4 - 0.03, Hh - 0.22, 0.02, 0.008), M.walnut);
      frame.position.set(dx, 0.16 + (Hh - 0.16) / 2, Dp + 0.008);
      sb.add(frame);
      const pnl = mesh(new THREE.PlaneGeometry(L / 4 - 0.1, Hh - 0.3), caneMat, { cast: false });
      pnl.position.set(dx, 0.16 + (Hh - 0.16) / 2, Dp + 0.0185);
      sb.add(pnl);
      const knob = mesh(new THREE.SphereGeometry(0.012, 12, 8), M.brass);
      knob.position.set(dx + (i % 2 ? -1 : 1) * (L / 8 - 0.04), 0.16 + (Hh - 0.16) / 2, Dp + 0.03);
      sb.add(knob);
    }
    const lg = lathe(smoothProfile([[0, 0], [0.014, 0], [0.02, 0.1], [0.024, 0.16], [0, 0.16]], 10), 12);
    for (const [x, z] of [[-L / 2 + 0.08, 0.06], [L / 2 - 0.08, 0.06], [-L / 2 + 0.08, Dp - 0.06], [L / 2 - 0.08, Dp - 0.06]]) {
      const l = mesh(lg, M.walnut); l.position.set(x, 0, z); sb.add(l);
    }
    sb.position.set(0, 0, 0.01);
    grp.add(sb);

    const topY = Hh + 0.035;
    // table lamp: ceramic gourd base + linen drum shade
    const lamp = new THREE.Group();
    const baseProf = smoothProfile([[0, 0], [0.07, 0], [0.095, 0.06], [0.1, 0.13], [0.06, 0.24], [0.03, 0.29], [0.035, 0.31], [0, 0.31]], 40);
    lamp.add(mesh(lathe(baseProf, 40), M.ceramicSage));
    const stemL = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 8), M.brass); stemL.position.y = 0.37; lamp.add(stemL);
    const shadeMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4e6cf, map: M.linenTex, roughness: 0.9, side: THREE.DoubleSide,
      emissive: new THREE.Color(0xffa860), emissiveIntensity: 0.9, sheen: 0.5, sheenColor: new THREE.Color(0xffffff),
    });
    const shade = mesh(new THREE.CylinderGeometry(0.12, 0.17, 0.22, 48, 1, true), shadeMat, { cast: false });
    shade.position.y = 0.45; lamp.add(shade);
    const bulbL = mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.2, 1.3) }), { cast: false });
    bulbL.position.y = 0.43; lamp.add(bulbL);
    lamp.position.set(-0.5, topY, 0.22);
    grp.add(lamp);
    sideLamp = new THREE.PointLight(0xffa458, 3.2, 0, 2);
    sideLamp.name = 'sideboardLamp';
    sideLamp.position.set(-0.5, topY + 0.43, 0.22);
    grp.add(sideLamp);

    // framed family photo (Rosa with the Parkers) on a little easel back
    const photo = makeFrame(0.24, 0.19, paintArt('family'), M, { frameMat: M.brass, border: 0.018, mat: 0.016, depth: 0.018 });
    photo.position.set(0.2, topY + 0.1, 0.2);
    photo.rotation.x = -0.12;
    grp.add(photo);
    const photo2 = makeFrame(0.14, 0.18, paintArt('sun'), M, { frameMat: M.walnut, border: 0.015, mat: 0.012, depth: 0.016 });
    photo2.position.set(0.42, topY + 0.09, 0.15); photo2.rotation.set(-0.12, -0.25, 0);
    grp.add(photo2);
    // fruit bowl
    const fb = new THREE.Group();
    fb.add(mesh(lathe(smoothProfile([[0, 0], [0.05, 0], [0.13, 0.05], [0.14, 0.07], [0.13, 0.07], [0, 0.02]], 24), 40), M.ceramic));
    const fruitCols = [0xe8a33a, 0xd9572e, 0xa7b84a, 0xe8a33a, 0xd9572e, 0xc23a4a];
    const r = rng(151);
    for (let i = 0; i < 7; i++) {
      const f = mesh(new THREE.SphereGeometry(0.035, 20, 14), new THREE.MeshPhysicalMaterial({ color: fruitCols[i % 6], roughness: 0.4, clearcoat: 0.6 }));
      const a = (i / 7) * PI * 2;
      f.position.set(Math.cos(a) * 0.06 * (i ? 1 : 0), 0.06 + (i ? 0 : 0.04), Math.sin(a) * 0.06 * (i ? 1 : 0));
      f.scale.setScalar(0.9 + r() * 0.2);
      fb.add(f);
    }
    fb.position.set(0.6, topY, 0.24);
    grp.add(fb);
    // candle sticks
    for (const x of [-0.12, -0.02]) {
      const cs = mesh(lathe(smoothProfile([[0, 0], [0.04, 0], [0.012, 0.03], [0.01, 0.14], [0.02, 0.16], [0, 0.16]], 16), 20), M.brass);
      cs.position.set(x, topY, 0.12); grp.add(cs);
      const ca = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.16 + (x > -0.1 ? 0.04 : 0), 14), new THREE.MeshStandardMaterial({ color: 0xf6eedf, roughness: 0.6 }));
      ca.position.set(x, topY + 0.16 + 0.08 + (x > -0.1 ? 0.02 : 0), 0.12); grp.add(ca);
    }
    // big landscape painting above
    const big = makeFrame(1.15, 0.78, paintArt('landscape'), M, { frameMat: M.walnut, border: 0.04, mat: 0.07 });
    big.position.set(0.05, 1.62, 0); grp.add(big);
    // corner plant on the right wall near the back
    const plant = makeBigPlant(M, 7, M.ceramic);
    plant.position.set(1.95, 0, 0.32); grp.add(plant);
    // wall sconces either side of the painting (decorative, emissive glow only)
    for (const s of [-1, 1]) {
      const sc = new THREE.Group();
      const plate = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 20), M.brass); plate.rotation.x = PI / 2; sc.add(plate);
      const arm = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 8), M.brass); arm.rotation.x = PI / 2; arm.position.z = 0.05; sc.add(arm);
      const sh = mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.09, 32, 1, true), shadeMat, { cast: false });
      sh.position.set(0, 0.03, 0.1); sc.add(sh);
      sc.position.set(s * 0.88, 1.66, 0); grp.add(sc);
    }
  }

  // ---------------- left wall (x = -3): bookshelf, plant, art
  {
    const grp = wallGroups.left;
    // left wall local X = world -Z ; bookshelf at world z = -1.25 -> u = +1.25
    const bs = new THREE.Group();
    const BW = 1.1, BH = 1.95, BD = 0.32;
    const side = rbox(0.035, BH, BD, 0.008);
    for (const s of [-1, 1]) { const m = mesh(side, M.walnut); m.position.set(s * (BW / 2 - 0.0175), BH / 2, BD / 2); bs.add(m); }
    const back = mesh(new THREE.PlaneGeometry(BW - 0.07, BH - 0.04), M.wainscot, { cast: false });
    back.position.set(0, BH / 2, 0.005); bs.add(back);
    const shelfGeo = rbox(BW - 0.07, 0.028, BD - 0.01, 0.006);
    const shelfYs = [0.06, 0.45, 0.83, 1.2, 1.57, BH - 0.014];
    for (const y of shelfYs) { const m = mesh(shelfGeo, M.walnut); m.position.set(0, y, BD / 2); bs.add(m); }
    // books (instanced)
    const r = rng(161);
    const bookGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.08);
    const bookMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
    const bookCols = [0xc9704c, 0x9cc3ae, 0xe9dcc4, 0x5f7ea3, 0xd9a441, 0x7c4a35, 0x6f8a7a, 0xb85a4a, 0xf1e6d2, 0x2f4a5c];
    const maxBooks = 160;
    const books = new THREE.InstancedMesh(bookGeo, bookMat, maxBooks);
    const dmy = new THREE.Object3D();
    let bi = 0;
    for (let si = 0; si < shelfYs.length - 1; si++) {
      const y0 = shelfYs[si] + 0.014;
      const maxH = shelfYs[si + 1] - y0 - 0.04;
      let x = -BW / 2 + 0.05;
      // leave a gap on some shelves for objects
      const gapStart = si % 2 ? 0.05 : -0.25, gapEnd = gapStart + 0.28;
      while (x < BW / 2 - 0.06 && bi < maxBooks) {
        if (x > gapStart && x < gapEnd && si !== 0) { x = gapEnd; continue; }
        const t = 0.02 + r() * 0.03, hh = Math.min(maxH, 0.18 + r() * 0.12), dd = 0.16 + r() * 0.08;
        const lean = r() < 0.08 ? 0.25 : 0;
        dmy.position.set(x + t / 2 + (lean ? 0.03 : 0), y0 + hh / 2, BD - dd / 2 - 0.03);
        dmy.rotation.set(0, 0, -lean);
        dmy.scale.set(t, hh, dd);
        dmy.updateMatrix();
        books.setMatrixAt(bi, dmy.matrix);
        books.setColorAt(bi, new THREE.Color(bookCols[Math.floor(r() * bookCols.length)]).convertSRGBToLinear());
        bi++;
        x += t + 0.002 + (lean ? 0.05 : 0);
      }
      // decor in the gap
      if (si !== 0) {
        const gx = (gapStart + gapEnd) / 2;
        if (si === 1) {
          const v = mesh(lathe(smoothProfile([[0, 0], [0.04, 0], [0.06, 0.08], [0.03, 0.17], [0.035, 0.19], [0, 0.18]], 20), 28), M.ceramicTerra);
          v.position.set(gx, y0, BD / 2); bs.add(v);
        } else if (si === 2) {
          const ph = makeFrame(0.16, 0.2, paintArt('family'), M, { frameMat: M.walnutLight, border: 0.015, mat: 0.01, depth: 0.015 });
          ph.position.set(gx, y0 + 0.1, BD / 2 - 0.05); ph.rotation.x = -0.1; bs.add(ph);
        } else if (si === 3) {
          const tp = makeTrailingPlant(M, M.ceramic, 23); tp.position.set(gx, y0, BD / 2); bs.add(tp);
        } else if (si === 4) {
          for (let k = 0; k < 3; k++) {
            const s = mesh(new THREE.SphereGeometry(0.03 - k * 0.006, 16, 12), [M.ceramicSage, M.ceramicMustard, M.ceramicBlue][k]);
            s.position.set(gx - 0.06 + k * 0.06, y0 + 0.03 - k * 0.006, BD / 2); bs.add(s);
          }
        }
      }
    }
    books.count = bi;
    books.castShadow = true; books.receiveShadow = true;
    bs.add(books);
    const topPlant = makeTrailingPlant(M, M.terracotta, 29); topPlant.position.set(0.3, BH, BD / 2); bs.add(topPlant);
    bs.position.set(1.25, 0, 0.0);
    grp.add(bs);
    // art on the left wall toward the front
    const art = makeFrame(0.7, 0.9, paintArt('abstract'), M, { frameMat: M.walnutLight, border: 0.035, mat: 0.06 });
    art.position.set(-0.55, 1.55, 0); grp.add(art);
    const plant = makeBigPlant(M, 13);
    plant.position.set(-1.8, 0, 0.32); grp.add(plant);
    // a small upholstered bench under the art
    const bench = new THREE.Group();
    const bc = mesh(rbox(0.9, 0.09, 0.36, 0.035, 4), M.cushionSage); bc.position.y = 0.43; bench.add(bc);
    const bf = mesh(rbox(0.92, 0.04, 0.38, 0.012), M.walnut); bf.position.y = 0.37; bench.add(bf);
    for (const [x, z] of [[-0.4, -0.14], [0.4, -0.14], [-0.4, 0.14], [0.4, 0.14]]) {
      const l = mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.36, 10), M.walnut); l.position.set(x, 0.18, z); bench.add(l);
    }
    const throwPillow = mesh(rbox(0.3, 0.26, 0.1, 0.05, 4), M.curtain);
    throwPillow.position.set(0.25, 0.6, -0.08); throwPillow.rotation.set(-0.25, 0.1, 0.12); bench.add(throwPillow);
    bench.position.set(-0.55, 0, 0.21);
    grp.add(bench);
  }

  // ---------------- pendant lamp + key light
  const pendantGroup = new THREE.Group();
  pendantGroup.name = 'pendant';
  const shadeBottom = 1.5;
  {
    const canopy = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.025, 32), M.brass, { cast: false });
    canopy.position.y = H - 0.0125; pendantGroup.add(canopy);
    const cordLen = H - (shadeBottom + 0.24);
    const cord = mesh(new THREE.CylinderGeometry(0.004, 0.004, cordLen, 6), M.blackMetal, { cast: false });
    cord.position.y = shadeBottom + 0.24 + cordLen / 2; pendantGroup.add(cord);
    const outerProf = smoothProfile([[0.03, 0.26], [0.05, 0.25], [0.1, 0.22], [0.17, 0.15], [0.22, 0.07], [0.25, 0.01], [0.255, 0.0]], 40);
    const outerMat = new THREE.MeshPhysicalMaterial({ color: 0xc96f4b, roughness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.3, side: THREE.FrontSide });
    // outer profile goes top -> bottom, so reverse for outward normals
    const outer = mesh(lathe([...outerProf].reverse(), 64), outerMat, { cast: false, receive: false });
    outer.position.y = shadeBottom; pendantGroup.add(outer);
    const innerMat = new THREE.MeshStandardMaterial({ color: 0xfff1dd, emissive: new THREE.Color(0xffc98f), emissiveIntensity: 1.3, roughness: 0.8, side: THREE.BackSide });
    const inner = mesh(lathe([...outerProf].reverse().map(([x, y]) => [x * 0.97, y - 0.004]), 64), innerMat, { cast: false, receive: false });
    inner.position.y = shadeBottom; pendantGroup.add(inner);
    const lip = mesh(new THREE.TorusGeometry(0.254, 0.006, 8, 64), M.brass, { cast: false });
    lip.rotation.x = PI / 2; lip.position.y = shadeBottom; pendantGroup.add(lip);
    const cap = mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.04, 20), M.brass, { cast: false });
    cap.position.y = shadeBottom + 0.26; pendantGroup.add(cap);
    const bulb = mesh(new THREE.SphereGeometry(0.045, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.6, 1.7) }), { cast: false, receive: false });
    bulb.position.y = shadeBottom + 0.09; pendantGroup.add(bulb);
    const rose = mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.02, 48), M.trim, { cast: false });
    rose.position.y = H - 0.01; pendantGroup.add(rose);
  }
  root.add(pendantGroup);

  const pendant = new THREE.SpotLight(0xffc68c, 30, 0, 0.98, 0.7, 2);
  pendant.name = 'pendantSpot';
  pendant.position.set(0, shadeBottom + 0.07, 0);
  pendant.target.position.set(0, 0.75, 0);
  pendant.castShadow = true;
  pendant.shadow.mapSize.set(2048, 2048);
  pendant.shadow.camera.near = 0.2;
  pendant.shadow.camera.far = 4;
  pendant.shadow.bias = -0.0002;
  pendant.shadow.normalBias = 0.012;
  pendant.shadow.radius = 6;
  pendant.shadow.blurSamples = 16;
  root.add(pendant, pendant.target);

  // upward glow from the top of the shade: warms the ceiling
  const pendantUp = new THREE.PointLight(0xffc088, 0.9, 0, 2);
  pendantUp.name = 'pendantUp';
  pendantUp.position.set(0, shadeBottom + 0.45, 0);
  root.add(pendantUp);

  // warm hemisphere ambience
  const hemi = new THREE.HemisphereLight(0xffdcb4, 0x3e2a22, 0.14);
  hemi.name = 'hemi';
  root.add(hemi);

  // soft warm fill from the room's front (reads faces of Mira/Ava who face +Z)
  const fill = new THREE.DirectionalLight(0xffd6ad, 0.22);
  fill.name = 'fill';
  fill.position.set(0.8, 2.0, 3.0);
  fill.target.position.set(0, 0.9, 0);
  root.add(fill, fill.target);

  // cool dusk light through the window
  const windowLight = new THREE.RectAreaLight(0x92a9e0, 4.5, 2.2, 1.37);
  windowLight.name = 'windowLight';
  windowLight.position.set(0, 1.63, -D + 0.02);
  windowLight.lookAt(0, 1.2, 0);
  root.add(windowLight);

  // hallway spill
  const hallLight = new THREE.PointLight(0xffb878, 0.8, 0, 2);
  hallLight.name = 'hallLight';
  hallLight.position.set(1.75, 1.9, D + 0.7);
  root.add(hallLight);

  // ---------------- table
  const table = new THREE.Group();
  table.name = 'table';
  {
    const top = mesh(rbox(2.1, 0.05, 1.0, 0.02, 4), M.walnut, { name: 'tableTop' });
    top.position.y = 0.725;
    table.add(top);
    const apronMat = M.walnut;
    const ax = mesh(rbox(1.86, 0.09, 0.03, 0.008), apronMat);
    for (const z of [-0.41, 0.41]) { const a = ax.clone(); a.position.set(0, 0.655, z); table.add(a); }
    const az = mesh(rbox(0.03, 0.09, 0.78, 0.008), apronMat);
    for (const x of [-0.94, 0.94]) { const a = az.clone(); a.position.set(x, 0.655, 0); table.add(a); }
    const legProf = smoothProfile([
      [0, 0], [0.024, 0], [0.026, 0.02], [0.03, 0.05], [0.036, 0.25], [0.04, 0.5], [0.038, 0.58],
      [0.045, 0.6], [0.045, 0.7], [0, 0.7],
    ], 40);
    const legGeo = lathe(legProf, 20);
    for (const [x, z] of [[-0.93, -0.4], [0.93, -0.4], [-0.93, 0.4], [0.93, 0.4]]) {
      const l = mesh(legGeo, M.walnut); l.position.set(x, 0, z); table.add(l);
    }
  }
  root.add(table);

  // runner: linen with woven stripes, kept clear of the robot spot (x > -0.58)
  {
    const runTex = canvasTex(1024, 256, (c, w, h) => {
      c.fillStyle = '#efe4d0'; c.fillRect(0, 0, w, h);
      const st = [[0.08, 8, '#9cc3ae'], [0.12, 3, '#c9704c'], [0.88, 3, '#c9704c'], [0.92, 8, '#9cc3ae']];
      for (const [y, t, col] of st) { c.fillStyle = col; c.fillRect(0, y * h - t, w, t * 2); }
      noiseFill(c, w, h, null, 14, 171);
    });
    const runMat = new THREE.MeshPhysicalMaterial({ map: runTex, roughness: 0.92, sheen: 1, sheenColor: new THREE.Color(0xfff4e0), sheenRoughness: 0.5 });
    const x0 = -0.56, x1 = 0.66;
    const runner = mesh(rbox(x1 - x0, 0.004, 0.36, 0.0018, 2), runMat, { cast: false, name: 'runner' });
    runner.position.set((x0 + x1) / 2, 0.752, 0);
    root.add(runner);
    // tassels at the ends
    for (const x of [x0, x1]) {
      for (let k = 0; k < 7; k++) {
        const t = mesh(new THREE.CylinderGeometry(0.002, 0.003, 0.02, 4), new THREE.MeshStandardMaterial({ color: 0x9cc3ae, roughness: 1 }), { cast: false });
        t.rotation.z = PI / 2; t.position.set(x + Math.sign(x) * 0.008, 0.752, -0.15 + k * 0.05); root.add(t);
      }
    }
  }

  // ---------------- robot placemat (felt coaster)
  const matTex = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#e4d6bd'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#9cc3ae'; c.lineWidth = 16;
    c.beginPath(); c.arc(w / 2, h / 2, w * 0.42, 0, PI * 2); c.stroke();
    c.strokeStyle = 'rgba(201,112,76,0.75)'; c.lineWidth = 4;
    c.setLineDash([10, 10]);
    c.beginPath(); c.arc(w / 2, h / 2, w * 0.36, 0, PI * 2); c.stroke();
    c.setLineDash([]);
    noiseFill(c, w, h, null, 18, 181);
  });
  const robotMat = mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.003, 64),
    new THREE.MeshPhysicalMaterial({ map: matTex, roughness: 1, sheen: 1, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.6 }),
    { cast: false, name: 'robotMat' });
  robotMat.position.set(-0.82, 0.7515, 0);
  root.add(robotMat);

  // ---------------- chairs
  const seats = {
    daniel: { p: [1.27, 0], r: -PI / 2, mat: M.cushion },
    mira: { p: [0.35, -0.7], r: 0, mat: M.cushion },
    ava: { p: [-0.35, -0.7], r: 0, mat: M.cushion, booster: true },
    leo: { p: [0.45, 0.7], r: PI, mat: M.cushion },
    rosa: { p: [-1.3, 0], r: PI / 2, mat: M.cushionSage, rosa: true },
  };
  const chairs = {};
  for (const [name, s] of Object.entries(seats)) {
    const ch = makeChair(M, s.mat, { rosa: !!s.rosa });
    ch.name = `chair-${name}`;
    ch.position.set(s.p[0], 0, s.p[1]);
    ch.rotation.y = s.r;
    if (s.booster) {
      const boosterTex = canvasTex(256, 256, (c, w, h) => {
        c.fillStyle = '#d98a6a'; c.fillRect(0, 0, w, h);
        c.fillStyle = '#f6e7cf';
        for (let y = 0; y < h; y += 32) for (let x = (y / 32) % 2 ? 16 : 0; x < w; x += 32) { c.beginPath(); c.arc(x + 8, y + 8, 5, 0, PI * 2); c.fill(); }
        noiseFill(c, w, h, null, 10, 191);
      }, { repeat: [1.5, 1.5] });
      const bMat = new THREE.MeshPhysicalMaterial({ map: boosterTex, roughness: 0.9, sheen: 1, sheenColor: new THREE.Color(0xffe0cc), sheenRoughness: 0.5 });
      const booster = mesh(rbox(0.38, 0.1, 0.36, 0.035, 4), bMat, { name: 'booster' });
      booster.position.set(0, 0.51, 0.01);
      ch.add(booster);
    }
    root.add(ch);
    chairs[name] = ch;
  }

  // ---------------- place settings
  // each setting's local +Z points toward the diner
  const settings = {};
  const settingDefs = {
    daniel: { pos: [0.83, 0], rotY: PI / 2, napkin: M.napkin, rim: M.ceramicTerra, seed: 3 },
    mira: { pos: [0.35, -0.3], rotY: PI, napkin: M.napkinTerra, rim: M.ceramicTerra, seed: 5 },
    ava: { pos: [-0.35, -0.33], rotY: PI, napkin: M.napkin, rim: M.ceramicMustard, seed: 7, kid: true, plateR: 0.1 },
    leo: { pos: [0.45, 0.3], rotY: 0, napkin: M.napkinTerra, rim: M.ceramicTerra, seed: 9 },
  };
  for (const [name, s] of Object.entries(settingDefs)) {
    const ps = makePlaceSetting(M, F, { napkinMat: s.napkin, rimMat: s.rim, plateR: s.plateR || 0.125, seed: s.seed, kid: s.kid });
    ps.name = `setting-${name}`;
    ps.position.set(s.pos[0], 0.75, s.pos[1]);
    ps.rotation.y = s.rotY;
    root.add(ps);
    settings[name] = ps;
  }

  // ---------------- centre food
  {
    const roast = makeRoast(M, F); roast.position.set(0.12, 0.754, 0.0); roast.rotation.y = 0.15; root.add(roast);
    const salad = makeSalad(M, F); salad.position.set(-0.3, 0.754, 0.13); root.add(salad);
    const bread = makeBread(M, F); bread.position.set(0.52, 0.752, 0.13); bread.rotation.y = -0.4; root.add(bread);
    const jug = makeJug(M, F); jug.position.set(0.6, 0.752, -0.15); jug.rotation.y = 2.4; root.add(jug);
    const vase = makeFlowerVase(M); vase.position.set(-0.12, 0.754, -0.08); vase.scale.setScalar(0.9); root.add(vase);
    const sp = makeSaltPepper(M); sp.position.set(0.42, 0.752, -0.02); sp.rotation.y = 0.5; root.add(sp);
    // gravy boat
    const gb = new THREE.Group();
    const gbody = mesh(lathe(smoothProfile([[0, 0], [0.03, 0], [0.05, 0.03], [0.055, 0.045], [0.05, 0.045], [0, 0.035]], 20), 28), M.ceramic);
    gbody.scale.set(1.4, 1, 0.9); gb.add(gbody);
    const gravy = mesh(new THREE.CircleGeometry(0.048, 24), new THREE.MeshPhysicalMaterial({ color: 0x6b3a1e, roughness: 0.2, clearcoat: 1 }), { cast: false });
    gravy.rotation.x = -PI / 2; gravy.position.y = 0.04; gravy.scale.set(1.4, 0.9, 1); gb.add(gravy);
    gb.position.set(-0.08, 0.752, 0.2); root.add(gb);
  }

  // ---------------- cake (hidden by default)
  const { cake, flames: cakeFlames, flameCores } = makeCake(M);
  cake.position.set(-0.35, 0.75, -0.2);
  cake.visible = false;
  root.add(cake);
  // the cake light lives outside the cake group so toggling cake.visible does not change the
  // light count (which would force shader recompiles); main.js drives its intensity.
  const cakeLight = new THREE.PointLight(0xffa64d, 0, 1.6, 2);
  cakeLight.name = 'cakeLight';
  cakeLight.position.set(-0.35, 0.75 + cake.userData.flameTipY + 0.04, -0.2);
  root.add(cakeLight);

  // ---------------- update
  // The room uses its own (lower) image-based-light level so the warm practical lights
  // shape it (evening mood) while scene.environmentIntensity stays free for the people/robot.
  // Applied lazily because main.js may assign scene.environment after buildDining().
  const roomMaterials = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m && m.isMeshStandardMaterial && !m.envMap) roomMaterials.add(m);
    }
  });
  let envApplied = null;
  const roomEnv = { intensity: envIntensity };
  function applyRoomEnv() {
    const env = scene.environment;
    if (!env || (envApplied === env && roomEnv._last === roomEnv.intensity)) return;
    for (const m of roomMaterials) {
      m.envMap = env;
      m.envMapIntensity = roomEnv.intensity * (m.userData.envBoost || 1);
      m.needsUpdate = envApplied !== env;
    }
    envApplied = env;
    roomEnv._last = roomEnv.intensity;
  }
  applyRoomEnv();

  const tmp = new THREE.Vector3();
  function update(dt, t) {
    applyRoomEnv();
    // curtains: slow breeze from the window gap
    for (const c of animated.curtains) {
      const p = c.mesh.geometry.attributes.position;
      const b = c.base;
      for (let i = 0; i < p.count; i++) {
        const y = b[i * 3 + 1];
        const v = 1 - (y + c.ch / 2) / c.ch; // 0 top .. 1 bottom
        const x = b[i * 3];
        const w = v * v * (0.012 * Math.sin(t * 0.7 + x * 5 + c.s) + 0.006 * Math.sin(t * 1.9 + y * 3));
        p.setZ(i, b[i * 3 + 2] + w);
        p.setX(i, x + v * v * 0.006 * Math.sin(t * 0.5 + c.s * 2));
      }
      p.needsUpdate = true;
      if ((Math.floor(t * 30) & 1) === 0) c.mesh.geometry.computeVertexNormals();
    }
    // candle flames: sway + core flicker (never touch flame.scale: main.js owns it)
    if (cake.visible) {
      for (let i = 0; i < cakeFlames.length; i++) {
        const f = cakeFlames[i];
        const ph = f.userData.phase;
        const n = Math.sin(t * 13 + ph) * 0.5 + Math.sin(t * 23.7 + ph * 2) * 0.3 + Math.sin(t * 7.1 + ph * 3) * 0.2;
        f.rotation.z = n * 0.12;
        f.rotation.x = Math.sin(t * 9.3 + ph) * 0.08;
        const core = flameCores[i];
        const k = 1 + n * 0.12;
        core.scale.set(1, k, 1);
      }
      tmp.set(Math.sin(t * 17) * 0.004, Math.sin(t * 11) * 0.003, Math.cos(t * 13) * 0.004);
      cakeLight.position.set(-0.35 + tmp.x, 0.75 + cake.userData.flameTipY + 0.04 + tmp.y, -0.2 + tmp.z);
    }
    // Ava's plate is cleared away when the cake arrives
    settings.ava.visible = !cake.visible;
  }

  return {
    root,
    roomEnv, // { intensity }: IBL strength used by room materials (default 0.12)
    cake,
    cakeFlames,
    cakeLight,
    robotMat,
    update,
    chairs,
    settings,
    lights: {
      pendant,
      pendantUp,
      hemi,
      fill,
      window: windowLight,
      sideboardLamp: sideLamp,
      hall: hallLight,
    },
  };
}
