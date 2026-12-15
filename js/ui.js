// VITTORIA V12 — dashboard instruments and controls (canvas + DOM)
export const view = { s: 1, tx: 0, ty: 0, rot: false, phone: false };
const DEG = Math.PI / 180;

// screen -> stage-local conversions (stage may be scaled and rotated 90deg on portrait phones)
export function toLocalDelta(dx, dy) { return view.rot ? { x: dy / view.s, y: -dx / view.s } : { x: dx / view.s, y: dy / view.s }; }
export function toLocalPoint(cx, cy) {
  const x = cx - view.tx, y = cy - view.ty;
  return view.rot ? { x: y / view.s, y: -x / view.s } : { x: x / view.s, y: y / view.s };
}
export function stageRect(el) { // untransformed rect in stage coordinates
  let x = 0, y = 0, e = el; const st = document.getElementById('stage');
  while (e && e !== st) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
export const css = (name) => getComputedStyle(document.getElementById('stage')).getPropertyValue(name).trim();

/* ---------------- KNOB ---------------- */
export class Knob {
  constructor(parent, o) {
    this.o = o; this.v = o.value ?? 0; this.def = o.def ?? this.v;
    const el = this.el = document.createElement('div');
    el.className = 'knob' + (o.small ? ' sm' : '');
    el.innerHTML = `<div class="ring"><div class="cap"></div></div><span class="val"></span><span class="name"></span>`;
    el.querySelector('.name').textContent = o.name;
    el.setAttribute('role', 'slider'); el.setAttribute('aria-label', o.name); el.tabIndex = 0;
    parent.appendChild(el);
    this.cap = el.querySelector('.cap'); this.ring = el.querySelector('.ring'); this.valEl = el.querySelector('.val');
    let last = null, id = null, lastTap = 0;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); el.setPointerCapture(e.pointerId); id = e.pointerId; last = { x: e.clientX, y: e.clientY }; el.classList.add('drag');
      const t = performance.now(); if (t - lastTap < 300) { this.set(this.def, true); } lastTap = t;
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const d = toLocalDelta(e.clientX - last.x, e.clientY - last.y); last = { x: e.clientX, y: e.clientY };
      const k = e.shiftKey ? 600 : 170;
      this.set(this.v + (-d.y + d.x * .6) / k, true);
    });
    const up = (e) => { if (e.pointerId === id) { id = null; el.classList.remove('drag'); } };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.set(this.v - Math.sign(e.deltaY) * .02, true); }, { passive: false });
    el.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { this.set(this.v + .02, true); e.preventDefault(); } if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { this.set(this.v - .02, true); e.preventDefault(); } });
    this.render();
  }
  set(v, user = false) {
    v = Math.min(1, Math.max(0, v)); if (v === this.v && !user) return;
    this.v = v; this.render(); if (user && this.o.onChange) this.o.onChange(v);
  }
  render() {
    const deg = this.v * 270;
    this.cap.style.transform = `rotate(${deg - 135}deg)`;
    this.ring.style.setProperty('--deg', deg + 'deg');
    this.valEl.textContent = this.o.fmt ? this.o.fmt(this.v) : Math.round(this.v * 100);
    this.el.setAttribute('aria-valuenow', Math.round(this.v * 100));
  }
}

/* ---------------- TACHOMETER ---------------- */
export class Tach {
  constructor(canvas) { this.c = canvas; this.g = canvas.getContext('2d'); this.face = null; this.faceKey = ''; }
  a(rpm) { return (135 + Math.min(12500, Math.max(0, rpm)) / 12000 * 270) * DEG; }
  buildFace(acc, acc2) {
    const W = this.c.width, f = document.createElement('canvas'); f.width = f.height = W; const g = f.getContext('2d');
    const cx = W / 2, R = W / 2 - 6;
    // chrome bezel
    let gr = g.createLinearGradient(0, 0, W, W); gr.addColorStop(0, '#f5f8fa'); gr.addColorStop(.3, '#5d666d'); gr.addColorStop(.5, '#e2e7ea'); gr.addColorStop(.7, '#3a4147'); gr.addColorStop(1, '#c9d0d5');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cx, R, 0, 7); g.fill();
    g.fillStyle = '#000'; g.beginPath(); g.arc(cx, cx, R - 14, 0, 7); g.fill();
    // face
    gr = g.createRadialGradient(cx, cx * .8, 10, cx, cx, R); gr.addColorStop(0, '#1b2026'); gr.addColorStop(.7, '#07090b'); gr.addColorStop(1, '#000');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cx, R - 18, 0, 7); g.fill();
    // fine carbon rings
    g.strokeStyle = 'rgba(255,255,255,.04)'; for (let r = 40; r < R - 20; r += 6) { g.beginPath(); g.arc(cx, cx, r, 0, 7); g.stroke(); }
    // red zone
    g.lineWidth = 22; g.strokeStyle = '#ff2a2a'; g.shadowColor = '#ff2a2a'; g.shadowBlur = 20;
    g.beginPath(); g.arc(cx, cx, R - 44, this.a(10500), this.a(12000)); g.stroke(); g.shadowBlur = 0;
    // ticks
    for (let r = 0; r <= 12000; r += 250) {
      const an = this.a(r), maj = r % 1000 === 0, mid = r % 500 === 0;
      const r1 = R - 32, r2 = r1 - (maj ? 30 : mid ? 18 : 10);
      g.strokeStyle = r >= 10500 ? '#ffb0b0' : maj ? '#f2f6f8' : '#8a959c'; g.lineWidth = maj ? 5 : 2;
      g.beginPath(); g.moveTo(cx + Math.cos(an) * r1, cx + Math.sin(an) * r1); g.lineTo(cx + Math.cos(an) * r2, cx + Math.sin(an) * r2); g.stroke();
      if (maj) {
        const rn = R - 96; g.fillStyle = r >= 11000 ? '#ff5050' : '#eef3f6'; g.font = `700 ${W * .056}px Orbitron, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(r / 1000, cx + Math.cos(an) * rn, cx + Math.sin(an) * rn);
      }
    }
    g.fillStyle = '#8a959c'; g.font = `700 ${W * .026}px Rajdhani, sans-serif`; g.textAlign = 'center';
    g.fillText('×1000 r/min', cx, cx - R * .56);
    g.fillStyle = acc; g.font = `900 ${W * .03}px Orbitron, sans-serif`; g.fillText('VITTORIA', cx, cx + R * .64);
    this.face = f; this.faceKey = acc + acc2;
  }
  draw(s) {
    const g = this.g, W = this.c.width, cx = W / 2, R = W / 2 - 6;
    if (this.faceKey !== s.acc + s.acc2) this.buildFace(s.acc, s.acc2);
    g.clearRect(0, 0, W, W);
    g.globalAlpha = s.on ? 1 : .55; g.drawImage(this.face, 0, 0); g.globalAlpha = 1;
    // live arc
    const a0 = this.a(0), a1 = this.a(s.rpm);
    g.lineCap = 'round'; g.lineWidth = 10;
    g.strokeStyle = s.limiter ? '#ff2a2a' : s.acc; g.shadowColor = g.strokeStyle; g.shadowBlur = 24;
    if (s.rpm > 20) { g.beginPath(); g.arc(cx, cx, R - 26, a0, a1); g.stroke(); }
    g.shadowBlur = 0;
    // digital rpm
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = s.limiter ? '#ff4040' : s.acc; g.shadowColor = g.fillStyle; g.shadowBlur = 14;
    g.font = `${W * .085}px "Share Tech Mono", monospace`;
    if (s.on) g.fillText(String(Math.round(s.rpm / 10) * 10).padStart(5, '0'), cx, cx + R * .36);
    g.font = `900 ${W * .12}px Orbitron, sans-serif`; g.fillStyle = s.on ? '#fff' : '#555'; g.shadowColor = s.acc; g.shadowBlur = s.on ? 20 : 0;
    g.fillText(s.on ? (s.gear === 0 ? 'N' : s.gear) : '–', cx, cx - R * .27);
    g.shadowBlur = 0;
    g.font = `700 ${W * .028}px Rajdhani, sans-serif`; g.fillStyle = '#9aa5ac'; g.fillText(s.phase || '', cx, cx + R * .5);
    // needle
    const an = this.a(s.rpm);
    g.save(); g.translate(cx, cx); g.rotate(an);
    g.shadowColor = '#ff3030'; g.shadowBlur = 18;
    const ng = g.createLinearGradient(0, 0, R - 34, 0); ng.addColorStop(0, '#ff9a6a'); ng.addColorStop(1, '#ff1e1e');
    g.fillStyle = ng; g.beginPath(); g.moveTo(-26, -6); g.lineTo(R - 36, -1.5); g.lineTo(R - 36, 1.5); g.lineTo(-26, 6); g.closePath(); g.fill();
    g.restore(); g.shadowBlur = 0;
    // hub
    const hg = g.createRadialGradient(cx - 6, cx - 6, 2, cx, cx, 30); hg.addColorStop(0, '#f4f7f9'); hg.addColorStop(.5, '#5b646b'); hg.addColorStop(1, '#0c0e10');
    g.fillStyle = hg; g.beginPath(); g.arc(cx, cx, 26, 0, 7); g.fill();
    g.fillStyle = s.acc; g.beginPath(); g.arc(cx, cx, 6, 0, 7); g.fill();
  }
}

/* ---------------- BOOST GAUGE ---------------- */
export function drawBoost(c, boost, acc) {
  const g = c.getContext('2d'), W = c.width, H = c.height, cx = W / 2, cy = H * .86, R = Math.min(W / 2, H) * .8;
  g.clearRect(0, 0, W, H);
  const A = (b) => Math.PI + (b + 1) / 3 * Math.PI; // -1..2 bar
  g.lineWidth = 12; g.strokeStyle = '#151a1e'; g.beginPath(); g.arc(cx, cy, R, Math.PI, 0); g.stroke();
  const bar = -0.7 + boost * 2.4;
  g.strokeStyle = boost > .8 ? '#ff3a3a' : acc; g.shadowColor = g.strokeStyle; g.shadowBlur = 14;
  g.beginPath(); g.arc(cx, cy, R, Math.PI, A(bar)); g.stroke(); g.shadowBlur = 0;
  g.fillStyle = '#9aa5ac'; g.font = '700 18px Rajdhani'; g.textAlign = 'center';
  for (const b of [-1, 0, 1, 2]) { const a = A(b); g.fillText(b, cx + Math.cos(a) * (R - 24), cy + Math.sin(a) * (R - 24) + 6); }
  g.fillStyle = '#fff'; g.font = '30px "Share Tech Mono"'; g.fillText((bar >= 0 ? '+' : '') + bar.toFixed(1), cx, cy - 8);
  g.fillStyle = '#7d8a93'; g.font = '700 16px Rajdhani'; g.fillText('BOOST BAR', cx, cy + 14);
}

/* ---------------- OSCILLOSCOPE ---------------- */
export function drawScope(c, buf, acc, on) {
  const g = c.getContext('2d'), W = c.width, H = c.height;
  g.fillStyle = 'rgba(2,4,5,.55)'; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1;
  for (let x = 0; x <= W; x += W / 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y <= H; y += H / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  if (!on || !buf) return;
  let s = 0; for (let i = 1; i < buf.length / 2; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { s = i; break; }
  const n = 700, k = W / n;
  g.strokeStyle = acc; g.lineWidth = 2.5; g.shadowColor = acc; g.shadowBlur = 10; g.beginPath();
  for (let i = 0; i < n; i++) { const y = H / 2 - Math.max(-1, Math.min(1, buf[s + i] * 1.8)) * H * .45; i ? g.lineTo(i * k, y) : g.moveTo(0, y); }
  g.stroke(); g.shadowBlur = 0;
}

/* ---------------- 3D WIREFRAME SUPERCAR ---------------- */
function buildCar() {
  const st = [], N = 15;
  const lerp = (pts, z) => { for (let i = 1; i < pts.length; i++) if (z <= pts[i][0]) { const [z0, v0] = pts[i - 1], [z1, v1] = pts[i]; return v0 + (v1 - v0) * (z - z0) / (z1 - z0); } return pts[pts.length - 1][1]; };
  const belt = [[-1, .24], [-.6, .33], [0, .4], [.7, .44], [1, .42]];
  const roof = [[-1, .24], [-.6, .34], [-.32, .4], [-.08, .66], [.22, .66], [.55, .52], [.85, .48], [1, .44]];
  const wid = [[-1, .36], [-.6, .48], [0, .5], [.6, .54], [1, .5]];
  const rw = [[-1, .3], [-.32, .36], [-.08, .3], [.22, .3], [.55, .38], [1, .42]];
  for (let i = 0; i < N; i++) {
    const z = -1 + 2 * i / (N - 1), w = lerp(wid, z), b = lerp(belt, z), h = lerp(roof, z), r = lerp(rw, z);
    st.push([[-w * .92, .1, z], [-w, b * .62, z], [-w * .96, b, z], [-r, h, z], [r, h, z], [w * .96, b, z], [w, b * .62, z], [w * .92, .1, z]]);
  }
  const lines = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < 8; j++) {
    if (i < N - 1) lines.push([st[i][j], st[i + 1][j]]);
    if (j < 7 && (i % 2 === 0 || i === N - 1)) lines.push([st[i][j], st[i][j + 1]]);
  }
  // rear wing
  const wz = .93, wy = .62, ww = .52;
  lines.push([[-ww, wy, wz], [ww, wy, wz]], [[-ww, wy, wz + .08], [ww, wy, wz + .08]], [[-ww, wy, wz], [-ww, wy, wz + .08]], [[ww, wy, wz], [ww, wy, wz + .08]], [[-.3, .44, .9], [-.3, wy, wz + .04]], [[.3, .44, .9], [.3, wy, wz + .04]]);
  return { lines, wheels: [[-.53, -.6], [.53, -.6], [-.56, .62], [.56, .62]] };
}
export class Car {
  constructor(canvas) { this.c = canvas; this.g = canvas.getContext('2d'); this.m = buildCar(); this.ang = .6; this.wheel = 0; this.fireFlash = 0; this.flame = 0; }
  draw(s, dt) {
    const g = this.g, W = this.c.width, H = this.c.height;
    g.clearRect(0, 0, W, H);
    // grid floor
    this.ang += dt * (.18 + s.rpm / 60000);
    this.wheel += dt * s.rpm / 60 / (1 + s.gear * .6) * .5;
    const ca = Math.cos(this.ang), sa = Math.sin(this.ang), tilt = .32, ct = Math.cos(tilt), stt = Math.sin(tilt);
    const shake = s.on ? (Math.random() - .5) * (.004 + s.rpm / 12000 * .01 + s.nitro * .02) : 0;
    const P = (x, y, z) => {
      let X = x * ca - z * sa, Z = x * sa + z * ca, Y = y - .3 + shake;
      const Y2 = Y * ct - Z * stt, Z2 = Y * stt + Z * ct + 3.2;
      const f = H * 1.55 / Z2; return [W / 2 + X * f, H * .56 - Y2 * f];
    };
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1;
    for (let k = -4; k <= 4; k++) { let a = P(k * .35, 0, -1.6), b = P(k * .35, 0, 1.6); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); a = P(-1.4, 0, k * .4); b = P(1.4, 0, k * .4); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); }
    // body
    g.lineWidth = 1.6; g.strokeStyle = s.acc; g.shadowColor = s.acc; g.shadowBlur = s.on ? 8 : 0; g.globalAlpha = s.on ? .95 : .45;
    g.beginPath();
    for (const [a, b] of this.m.lines) { const p = P(...a), q = P(...b); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
    g.stroke();
    // wheels
    g.strokeStyle = s.acc2; g.shadowColor = s.acc2;
    for (const [x, z] of this.m.wheels) {
      g.beginPath();
      for (let i = 0; i <= 20; i++) { const a = i / 20 * Math.PI * 2, p = P(x, .17 + Math.sin(a) * .17, z + Math.cos(a) * .17); i ? g.lineTo(...p) : g.moveTo(...p); }
      for (let k = 0; k < 5; k++) { const a = this.wheel + k / 5 * Math.PI * 2, p = P(x, .17, z), q = P(x, .17 + Math.sin(a) * .15, z + Math.cos(a) * .15); g.moveTo(...p); g.lineTo(...q); }
      g.stroke();
    }
    g.globalAlpha = 1;
    // engine cylinders (mid-rear), flash with real firing count from the DSP
    this.fireFlash = Math.max(this.fireFlash * .8, s.fires > 0 ? 1 : 0);
    const n = s.cyl;
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1, row = Math.floor(i / 2), rows = Math.ceil(n / 2);
      const p = P(side * .15, .47, .3 + row / Math.max(1, rows - 1) * .4 - (n === 3 ? .1 : 0));
      const lit = s.on && ((s.tick + i) % n === 0 ? this.fireFlash : this.fireFlash * .25);
      g.fillStyle = lit > .5 ? '#ff6a2a' : s.acc; g.globalAlpha = .25 + lit * .75; g.shadowColor = g.fillStyle; g.shadowBlur = lit * 14;
      g.beginPath(); g.arc(p[0], p[1], 3.5, 0, 7); g.fill();
    }
    g.globalAlpha = 1; g.shadowBlur = 0;
    // exhaust flame
    this.flame = Math.max(this.flame * .85, s.pop || s.nitro ? 1 : 0);
    if (this.flame > .05) {
      for (const x of [-.18, .18]) {
        const p = P(x, .2, 1.02), q = P(x, .2 + (Math.random() - .5) * .05, 1.02 + .25 * this.flame + Math.random() * .1);
        const gr = g.createLinearGradient(p[0], p[1], q[0], q[1]); gr.addColorStop(0, '#fff'); gr.addColorStop(.3, s.nitro ? '#6aa0ff' : '#ff8a1a'); gr.addColorStop(1, 'transparent');
        g.strokeStyle = gr; g.lineWidth = 8 * this.flame; g.lineCap = 'round'; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke();
      }
    }
  }
}

/* ---------------- KEYBOARD ---------------- */
export function buildKeys(el, lo, hi, labels) {
  el.innerHTML = '';
  const whites = []; for (let n = lo; n <= hi; n++) if (![1, 3, 6, 8, 10].includes(n % 12)) whites.push(n);
  const W = el.offsetWidth || 1252, kw = W / whites.length, keys = new Map();
  whites.forEach((n, i) => {
    const k = document.createElement('div'); k.className = 'key w'; k.dataset.n = n;
    k.style.left = (i * kw) + 'px'; k.style.width = (kw - 1) + 'px';
    if (labels[n]) k.innerHTML = `<span class="kl">${labels[n]}</span>`;
    el.appendChild(k); keys.set(n, k);
  });
  for (let n = lo; n <= hi; n++) if ([1, 3, 6, 8, 10].includes(n % 12)) {
    const i = whites.indexOf(n - 1); const k = document.createElement('div'); k.className = 'key b'; k.dataset.n = n;
    k.style.left = ((i + 1) * kw - kw * .31) + 'px'; k.style.width = (kw * .62) + 'px';
    if (labels[n]) k.innerHTML = `<span class="kl">${labels[n]}</span>`;
    el.appendChild(k); keys.set(n, k);
  }
  return keys;
}
