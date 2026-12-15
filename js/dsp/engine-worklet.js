/* VITTORIA V12 — DSP core (AudioWorklet)
 * Three synthesis layers per voice: COMBUSTION -> HARMONIC -> ASCENSION, morphable.
 * Plus: car drone (rpm driven), turbo/BOV/starter, drum/impact kit, shimmer, output tap.
 * Pure JS, no allocations in the audio loop.
 */
const SR = sampleRate;
const TAU = Math.PI * 2;
const TBL = 4096;
const SIN = new Float32Array(TBL + 1);
for (let i = 0; i <= TBL; i++) SIN[i] = Math.sin((i / TBL) * TAU);
function sinp(ph) { // phase in cycles, any value
  ph -= Math.floor(ph);
  const x = ph * TBL, i = x | 0, f = x - i;
  return SIN[i] + (SIN[i + 1] - SIN[i]) * f;
}
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
let seed = 22222;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function nz() { return rnd() * 2 - 1; }
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

class SVF { // Simper TPT state variable filter
  constructor() { this.ic1 = 0; this.ic2 = 0; this.a1 = 1; this.a2 = 0; this.a3 = 0; this.k = 1; this.lp = 0; this.bp = 0; }
  set(fc, Q) {
    fc = clamp(fc, 10, SR * 0.45);
    const g = Math.tan(Math.PI * fc / SR), k = 1 / Math.max(0.3, Q);
    this.k = k; this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  tick(v0) {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2; this.bp = v1;
    return v2;
  }
  nbp() { return this.bp * this.k; } // unity-peak bandpass
  reset() { this.ic1 = this.ic2 = 0; }
}

/* ---------- ENGINE ARCHITECTURES ----------
 * ang: firing positions within one engine cycle (0..1)
 * ampM: musical pulse amplitudes (patterns with power-of-two periods -> octave-related sub content)
 * ampR: realistic amplitudes for the car drone (e.g. cross-plane V8 bank burble)
 * revs: crank revolutions per cycle (4-stroke = 2, rotary = 1)
 */
const ENGINES = [
  { id: 'V6', ord: [.2,.5,.9,.3,.1,.5], n: 6, revs: 2, ang: [0, 1, 2, 3, 4, 5].map(i => i / 6), ampM: [1, .85, 1, .85, 1, .85], ampR: [1, .9, 1, .93, 1, .88],
    body: 1.1, res: 2.5, resQ: 7, met: 5.31, metAmt: .25, dec: .45, noise: .22, pipe: 230, lfo: 3,
    add: { r: [1, 2, 3, 4, 5, 6, 8, 10], w: [1, .55, .38, .12, .22, .06, .08, .04] }, fmr: 2, jit: .004 },
  { id: 'V8', ord: [.5,.6,.3,.9,.2,.4], n: 8, revs: 2, ang: [0, 95, 180, 265, 360, 455, 540, 625].map(a => a / 720), ampM: [1, .7, 1, .7, 1, .7, 1, .7], ampR: [1, .72, 1, 1, .72, 1, .72, .72],
    body: 1.0, res: 2.0, resQ: 5, met: 4.13, metAmt: .18, dec: .7, noise: .3, pipe: 150, lfo: 2,
    add: { r: [.5, 1, 2, 3, 4, 5, 6, 7], w: [.65, 1, .7, .45, .3, .2, .12, .08] }, fmr: 1, jit: .006 },
  { id: 'V10', ord: [.15,.4,.2,.3,.9,.3], n: 10, revs: 2, ang: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => i / 10), ampM: [1, .96, 1, .96, 1, .96, 1, .96, 1, .96], ampR: [1, .95, 1, .97, .96, 1, .95, 1, .97, .96],
    body: 1.3, res: 3.5, resQ: 11, met: 6.71, metAmt: .3, dec: .35, noise: .2, pipe: 330, lfo: 1,
    add: { r: [1, 3, 5, 7, 9, 11, 13, 2], w: [1, .62, .5, .42, .35, .28, .22, .15] }, fmr: 3, jit: .003 },
  { id: 'V12', ord: [.1,.35,.5,.3,.1,.9], n: 12, revs: 2, ang: Array.from({ length: 12 }, (_, i) => i / 12), ampM: Array(12).fill(1), ampR: Array(12).fill(1),
    body: 1.2, res: 4, resQ: 9, met: 7.07, metAmt: .15, dec: .4, noise: .14, pipe: 420, lfo: 0,
    add: { r: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16], w: [1, .62, .46, .38, .32, .27, .23, .2, .17, .15, .12, .09] }, fmr: 1.5, jit: .002 },
  { id: 'ROTARY', ord: [.6,.3,.9,.2,.1,.5], n: 3, revs: 1, ang: [0, 1 / 3, 2 / 3], ampM: [1, 1, 1], ampR: [1, 1, 1],
    body: 1.6, res: 6, resQ: 14, met: 9.37, metAmt: .2, dec: 1.4, noise: .12, pipe: 620, lfo: 3,
    add: { r: [1, 3, 6, 9, 3.01, 12, 2, 4.5], w: [1, .7, .55, .35, .3, .2, .15, .1] }, fmr: 3.5, jit: .002 },
  { id: 'ELECTRIC', ord: [0,0,0,0,0,0], n: 0, revs: 1, ang: [], ampM: [], ampR: [],
    body: 1, res: 8, resQ: 20, met: 7.0, metAmt: .1, dec: .3, noise: .02, pipe: 0, lfo: 0,
    add: { r: [1, 2, 4, 7.0, 11.3, 3], w: [1, .3, .15, .12, .08, .1] }, fmr: 7, jit: 0 },
];

// Vowel formants (F1,F2,F3) a e i o u
const VOW = [[800, 1150, 2900], [400, 1700, 2600], [300, 2100, 2950], [450, 800, 2830], [325, 700, 2530]];
const VAMP = [1, 0.5, 0.28];

const OSC = { saw: 0, square: 1, fm: 2, add: 3, wt: 4, pluck: 5, grain: 6 };
const WT_N = 2048, WT_F = 5;

class Voice {
  constructor(i) {
    this.i = i; this.active = false; this.gate = false; this.note = 60; this.f = 261.6; this.ft = 261.6; this.vel = 1;
    this.env = 0; this.st = 0; this.fenv = 0; this.fst = 0; this.age = 0; this.cut = 1000;
    this.p0 = 0; this.p1 = .33; this.p2 = .66; this.ps = 0; this.pg = 0; this.pc = 0; this.pm = 0; this.pw = 0; this.fmfb = 0;
    this.pa = new Float64Array(16);
    this.ct = 0; this.nextT = 0; this.pi = 0; this.base = 0; this.cEnv = 0;
    this.body = new SVF(); this.exh = new SVF(); this.met = new SVF();
    this.flt = new SVF(); this.flt2 = new SVF();
    this.fo = [new SVF(), new SVF(), new SVF()];
    this.ks = new Float32Array(4096); this.ksW = 0; this.ksLP = 0; this.exc = 0;
    this.gr = []; for (let g = 0; g < 4; g++) this.gr.push({ on: false, pos: 0, ph: 0, len: 1, rate: 1, pan: 0 });
    this.gTimer = 0; this.gNext = 0;
    this.pan = 0; this.jit = 0; this.jitT = 0; this.dcx = 0; this.dcy = 0;
  }
}

class DrumHit { constructor() { this.on = false; this.k = 0; this.t = 0; this.v = 1; this.p = 1; this.ph = 0; this.ph2 = 0; this.f = new SVF(); this.f2 = new SVF(); this.ph3 = 0; this.ph4 = 0; } }
const DK = { kick: 0, snare: 1, hat: 2, ohat: 3, clap: 4, impact: 5, metal: 6, click: 7, timp: 8, sub: 9, crash: 10, k808: 11, rkick: 12, rsnare: 13, tom: 14, rim: 15, ride: 16 };

class V12Engine extends AudioWorkletProcessor {
  constructor() {
    super();
    this.v = []; for (let i = 0; i < 12; i++) this.v.push(new Voice(i));
    this.dr = []; for (let i = 0; i < 16; i++) this.dr.push(new DrumHit());
    this.q = []; // timed events
    this.P = {
      eng: 3, osc: 0, comb: .4, harm: .8, morph: .5, cut: .6, res: .2, envAmt: .4, fsus: .3, drive: .2, slope: 12,
      choir: 0, vowel: 0, motion: .2, lfoRate: 1, detune: .3, A: .01, D: .4, S: .7, R: .6, glide: 0, sub: .2,
      fmr: 2, fmi: .5, wt: .3, grain: .1, gspread: .2, pdecay: 2, bright: .6, stereo: .5, vol: .7,
      rpm: 900, thr: 0, boost: 0, nitro: 0, traction: 1, gear: 1, keyLock: 1, dmode: 0, drift: 0,
      engLvl: 0, engOn: 0, engReal: 1, engCut: 0, droneNote: 45, droneMusic: 0,
      cutOff: 0, driveAdd: 0, pitchOff: 0, drumLvl: .7, srcRoot: 110, maxV: 12, lim: 0, limRate: 13, penv: 0,
    };
    this.S = { cut: .6, drive: .2, comb: .4, harm: .8, morph: .5, rpm: 900, thr: 0, boost: 0, nitro: 0, engLvl: 0, vol: .7, choir: 0, motion: .2, cutOff: 0 };
    this.lfoPh = 0; this.lfo = 0; this.shV = 0; this.driftV = 0; this.driftT = 0; this.bend = 0;
    // wavetable frames
    this.wt = new Float32Array(WT_F * WT_N);
    this.buildWT();
    // granular source (default: synthesized engine recording at 110 Hz)
    this.src = this.renderEngineSource(); this.srcRate = 1;
    // drone state
    this.d = { ct: 0, nextT: 0, pi: 0, base: 0, cEnv: 0, body: new SVF(), exh: new SVF(), pipe: new SVF(), intake: new SVF(), tick: new SVF(),
      mph: 0, mph2: 0, mph3: 0, turbPh: 0, hiss: new SVF(), bov: 0, bovF: new SVF(), crank: 0, crankPh: 0, crankPh2: 0, pop: 0, popF: new SVF(),
      mu1: 0, mu2: 0, muF: new SVF(), muf: 110, dcx: 0, dcy: 0 };
    this.dcL = { x: 0, y: 0 }; this.dcR = { x: 0, y: 0 };
    this.statT = 0; this.fires = 0; this.peak = 0; this.limPh = 0; this.limCut = false; this.limOn = false; this.sg = 1; this.d.gate = 1; this.d.rough = 0;
    this.port.onmessage = (e) => this.msg(e.data);
  }

  buildWT() {
    const e = ENGINES[this.P.eng] || ENGINES[3];
    for (let f = 0; f < WT_F; f++) {
      for (let i = 0; i < WT_N; i++) {
        const x = i / WT_N; let s = 0;
        if (f === 0) s = Math.sin(TAU * x);
        else if (f === 1) { let n = 0; for (let k = 0; k < e.add.r.length; k++) { const r = Math.max(1, Math.round(e.add.r[k])); s += e.add.w[k] * Math.sin(TAU * x * r); n += e.add.w[k]; } s /= n * .7; }
        else if (f === 2) { for (let k = 1; k <= 24; k++) s += Math.sin(TAU * x * k) / k; s *= .55; }
        else if (f === 3) { for (let k = 1; k <= 23; k += 2) s += Math.sin(TAU * x * k) / k; s *= .9; }
        else { for (let k = 1; k <= 20; k++) { const fm = Math.exp(-((k - 7) ** 2) / 6) + Math.exp(-((k - 15) ** 2) / 10) * .6 + (k === 1 ? .6 : 0); s += fm * Math.sin(TAU * x * k); } s *= .45; }
        this.wt[f * WT_N + i] = s;
      }
    }
  }

  renderEngineSource() {
    const len = Math.floor(SR * 2), out = new Float32Array(len), e = ENGINES[1];
    const b = new SVF(), x = new SVF(), m = new SVF(); let ct = 0, nt = 0, pi = 0, base = 0, ce = 0; const f = 110;
    b.set(f * 1.1, 2); x.set(f * 2.5, 6); m.set(f * 5.3, 25);
    for (let i = 0; i < len; i++) {
      ct += f / 8 / SR; let imp = 0;
      if (ct >= nt) { imp = e.ampM[pi] * .25 * SR / f; ce = 1; pi++; if (pi >= 8) { pi = 0; base++; } nt = base + e.ang[pi]; }
      const n = nz() * ce * .3; ce *= .9985;
      b.tick(imp + n); x.tick(imp + n); m.tick(imp + n);
      out[i] = Math.tanh((b.lp * .6 + x.nbp() * .7 + m.nbp() * .3) * .8);
    }
    return out;
  }

  msg(m) {
    switch (m.type) {
      case 'p': {
        const prevEng = this.P.eng;
        Object.assign(this.P, m.p);
        if (this.P.eng !== prevEng) this.buildWT();
        break;
      }
      case 'on': case 'off': case 'drum': case 'evt':
        if (m.t && m.t > currentTime + 0.001) { this.q.push(m); this.q.sort((a, b) => a.t - b.t); }
        else this.exec(m, 0);
        break;
      case 'sample':
        this.src = m.data; this.srcRate = m.sr / SR; this.P.srcRoot = m.root || 261.63; break;
      case 'clearq': this.q.length = 0; break;
    }
  }

  exec(m) {
    if (m.type === 'on') this.noteOn(m.n, m.v == null ? .9 : m.v);
    else if (m.type === 'off') this.noteOff(m.n);
    else if (m.type === 'drum') this.drum(m.k, m.v == null ? 1 : m.v, m.p || 1);
    else if (m.type === 'evt') {
      if (m.e === 'kill') { this.q.length = 0; for (const v of this.v) { v.active = false; v.gate = false; v.env = 0; v.ks.fill(0); } for (const d of this.dr) d.on = false; this.d.crank = 0; this.d.bov = 0; }
      else if (m.e === 'alloff') { for (const v of this.v) if (v.gate) { v.gate = false; v.st = 4; v.fst = 4; } }
      else if (m.e === 'bov') this.d.bov = 1;
      else if (m.e === 'crank') this.d.crank = Math.floor(SR * (m.dur || .9));
      else if (m.e === 'pop') this.d.pop = 1;
    }
  }

  noteOn(n, vel) {
    // retrigger same note
    let v = this.v.find(x => x.active && x.note === n && x.gate);
    const pool = this.v.slice(0, clamp(this.P.maxV | 0, 2, 12));
    if (!v) v = pool.find(x => !x.active);
    if (!v) { // steal: oldest released, else oldest
      let best = null;
      for (const x of pool) if (!x.gate && (!best || x.age > best.age)) best = x;
      if (!best) for (const x of pool) if (!best || x.age > best.age) best = x;
      v = best;
    }
    const f = 440 * Math.pow(2, (n - 69) / 12);
    const wasActive = v.active;
    v.note = n; v.ft = f; v.vel = vel; v.gate = true; v.st = 1; v.fst = 1; v.age = 0; v.pe = 1;
    const P = this.P;
    if (!wasActive || P.glide < 0.005) {
      // pick glide source: last played voice for mono-like portamento feel
      if (P.glide > 0.005 && this.lastF) v.f = this.lastF; else v.f = f;
      if (!wasActive) { v.env = 0; v.fenv = 0; v.body.reset(); v.exh.reset(); v.met.reset(); v.flt.reset(); v.flt2.reset(); for (const fo of v.fo) fo.reset(); v.ct = 0; v.nextT = 0; v.pi = 0; v.base = 0; }
    }
    this.lastF = f;
    v.active = true;
    v.pan = ((v.i % 2) ? -1 : 1) * (0.25 + ((v.i * 0.37) % 1) * 0.75);
    // Karplus excitation
    v.exc = Math.max(2, Math.floor(SR / f));
    v.ksLP = 0;
    v.gTimer = 0;
  }

  noteOff(n) {
    for (const v of this.v) if (v.active && v.gate && v.note === n) { v.gate = false; v.st = 4; v.fst = 4; }
  }

  drum(kind, vel, pitch) {
    const k = typeof kind === 'number' ? kind : DK[kind];
    if (k == null) return;
    let d = this.dr.find(x => !x.on);
    if (!d) { d = this.dr[0]; for (const x of this.dr) if (x.t > d.t) d = x; }
    d.on = true; d.k = k; d.t = 0; d.v = vel; d.p = pitch; d.ph = 0; d.ph2 = 0; d.ph3 = 0; d.ph4 = 0; d.f.reset(); d.f2.reset();
    if (k === DK.snare) { d.f.set(3200 * pitch, 1.2); }
    if (k === DK.hat || k === DK.ohat) { d.f.set(8000, .8); }
    if (k === DK.clap) { d.f.set(1500, 1.5); }
    if (k === DK.impact || k === DK.crash) { d.f.set(9000, .7); }
    if (k === DK.metal) { d.f.set(2800 * pitch, 6); }
    if (k === DK.rkick) { d.f.set(2600, 1.2); }
    if (k === DK.rsnare) { d.f.set(2300, .8); d.f2.set(5200, .7); }
    if (k === DK.tom) { d.f.set(900 * pitch, 1); }
    if (k === DK.ride) { d.f.set(6500, .8); }
  }

  /* --- drone: the car itself --- */
  droneSample(e, P, S, dt) {
    const d = this.d; let out = 0;
    const lvl = S.engLvl; if (lvl < 0.0005 && d.crank <= 0 && d.bov < 0.001 && d.pop < 0.001) return 0;
    const rpm = S.rpm, thr = S.thr;
    const real = P.engReal;
    // starter motor
    if (d.crank > 0) {
      d.crank--; d.crankPh += 160 / SR; d.crankPh2 += 7.5 / SR;
      const chug = 0.35 + 0.65 * Math.max(0, Math.sin(TAU * d.crankPh2));
      const s = (2 * (d.crankPh % 1) - 1) * 0.5 + sinp(d.crankPh * 2) * .3;
      out += s * chug * .22 * Math.min(1, d.crank / (SR * .05));
    }
    if (P.engOn > 0.5 && lvl > 0.0005) {
      if (e.n > 0 && real > 0.01) {
        const fc = rpm / 60 / e.revs; // cycles per second
        const fFire = fc * e.n;
        const cut = P.engCut > 0.5 || this.limCut;
        d.gate += ((cut ? 0 : 1) - d.gate) * .03;
        if (d.pi >= e.n) d.pi = 0;
        d.ct += fc / SR;
        let imp = 0;
        if (d.ct >= d.nextT) {
          let a = e.ampR[d.pi] * (1 + nz() * .06);
          if (cut) a = 0;
          else this.fires++;
          imp = a * .25 * SR / Math.max(20, fFire) * (0.55 + thr * .6);
          d.cEnv = a;
          if (!cut && thr < .08 && rpm > 4500 && rnd() < 4 / fFire) d.pop = Math.max(d.pop, .6 + rnd() * .4); // overrun pops
          d.pi++; if (d.pi >= e.n) { d.pi = 0; d.base++; if (d.base > 1e6) { d.base = 0; d.ct -= 1e6; } }
          d.nextT = d.base + e.ang[d.pi] + nz() * e.jit;
        }
        const n = nz() * d.cEnv * (e.noise * .6 + thr * .1);
        d.cEnv *= Math.exp(-fFire * 3 / SR);
        const x = imp + n;
        d.body.tick(x); d.exh.tick(x); d.pipe.tick(x); d.tick.tick(n);
        // engine orders: half-order harmonics of the crank give the howl its body
        const ow = e.ord; let ord = 0;
        for (let k = 0; k < 6; k++) ord += ow[k] * sinp(d.ct * (k + 1) + k * .13);
        d.rough += (nz() - d.rough) * .01;
        ord *= (.25 + .75 * thr) * (1 + d.rough * 1.5);
        let s = d.body.lp * .4 + d.exh.nbp() * .4 + d.pipe.nbp() * .5 + d.tick.nbp() * .05 + ord * .55;
        d.intake.tick(nz()); s += d.intake.nbp() * thr * (.3 + rpm / 12000) * .12; // intake roar (low)
        s = Math.tanh(s * (1.2 + thr * 1.6)) * d.gate;
        s += (1 - d.gate) * sinp(d.ct * 2) * .04; // drivetrain keeps spinning during the cut
        out += s * real * lvl * (.7 + .6 * thr);
      }
      if (e.n === 0 && real > 0.01) { // electric motor
        const fm = rpm / 60 * 4; d.mph += fm / SR; d.mph2 += fm * 3.02 / SR; d.mph3 += (1200 + rpm * .45) / SR;
        const s = sinp(d.mph) * .5 + sinp(d.mph2) * .18 + sinp(d.mph3) * .07 * (.3 + thr) + nz() * .015 * thr;
        out += s * real * lvl * .7;
      }
      if (real < 0.99) { // musical drone: quantized pitch following rpm
        const f = 440 * Math.pow(2, (P.droneNote - 69) / 12);
        d.muf += (f - d.muf) * 0.0025;
        d.mu1 += d.muf / SR; d.mu2 += d.muf * 1.005 / SR;
        const s1 = 2 * (d.mu1 % 1) - 1 - blep(d.mu1 % 1, d.muf / SR), s2 = 2 * (d.mu2 % 1) - 1 - blep(d.mu2 % 1, d.muf * 1.005 / SR);
        const s = d.muF.tick((s1 + s2) * .4 + sinp(d.mu1 * .5) * .3);
        out += s * (1 - real) * lvl * .9;
      }
      // turbo whine + hiss
      const b = S.boost;
      if (b > 0.01) {
        const tf = 1400 + b * 5200 * Math.sqrt(rpm / 12000);
        d.turbPh += tf / SR;
        d.hiss.tick(nz());
        out += (sinp(d.turbPh) * .025 * b * b + d.hiss.nbp() * .02 * b) * lvl * 2 * (real * .7 + .3);
      }
    }
    // blow off valve
    if (d.bov > 0.001) { d.bovF.tick(nz()); out += d.bovF.nbp() * d.bov * .45; d.bov *= Math.exp(-1 / (SR * .09)); }
    if (d.pop > 0.001) { d.popF.tick(nz() * d.pop + (d.pop > .5 ? nz() * 2 : 0)); out += d.popF.lp * d.pop * .7; d.pop *= Math.exp(-1 / (SR * .018)); }
    // dc block
    const y = out - d.dcx + .995 * d.dcy; d.dcx = out; d.dcy = y;
    return y;
  }

  drumSample() {
    let L = 0, R = 0; this.clickS = 0;
    for (const d of this.dr) {
      if (!d.on) continue;
      const t = d.t; d.t += 1 / SR; let s = 0, done = false;
      switch (d.k) {
        case DK.kick: {
          const f = 42 * d.p + 170 * Math.exp(-t / .028); d.ph += f / SR;
          const a = Math.exp(-t / .32); s = Math.tanh(sinp(d.ph) * a * 1.6) * .9 + nz() * Math.exp(-t / .002) * .25; done = t > 1.2; break;
        }
        case DK.sub: { const f = 55 * d.p * (1 + .4 * Math.exp(-t / .04)); d.ph += f / SR; s = Math.tanh(sinp(d.ph) * 2.2) * Math.exp(-t / .9) * .7; done = t > 3; break; }
        case DK.snare: {
          d.ph += 185 * d.p / SR; d.f.tick(nz());
          s = sinp(d.ph) * Math.exp(-t / .05) * .55 + d.f.nbp() * Math.exp(-t / .16) * .9 + nz() * Math.exp(-t / .03) * .25; done = t > .7; break;
        }
        case DK.hat: case DK.ohat: { d.f.tick(nz()); const hp = nz() - d.f.lp; s = hp * Math.exp(-t / (d.k === DK.hat ? .035 : .22)) * .35; done = t > (d.k === DK.hat ? .3 : 1); break; }
        case DK.clap: {
          d.f.tick(nz()); const bursts = (t < .03) ? (Math.exp(-((t * 1000) % 10) / 2)) : Math.exp(-(t - .03) / .12);
          s = d.f.nbp() * bursts * 1.1; done = t > .8; break;
        }
        case DK.impact: {
          const f = 30 + 26 * Math.exp(-t / .25); d.ph += f / SR;
          d.f.set(800 + 9000 * Math.exp(-t / .5), .7); d.f.tick(nz());
          s = Math.tanh(sinp(d.ph) * 2.5) * Math.exp(-t / 1.4) * .7 + d.f.lp * Math.exp(-t / .7) * .45 + nz() * Math.exp(-t / .01) * .6; done = t > 5; break;
        }
        case DK.crash: { d.f.tick(nz()); s = (nz() - d.f.lp) * Math.exp(-t / .9) * .25; done = t > 4; break; }
        case DK.metal: {
          const f0 = 310 * d.p; d.ph += f0 / SR; d.ph2 += f0 * 1.47 / SR; d.ph3 += f0 * 2.09 / SR; d.ph4 += f0 * 2.83 / SR;
          d.f.tick(nz());
          s = (sinp(d.ph) + sinp(d.ph2) * .8 + sinp(d.ph3) * .6 + sinp(d.ph4) * .5) * Math.exp(-t / .35) * .2 + d.f.nbp() * Math.exp(-t / .04) * .9; done = t > 2; break;
        }
        case DK.k808: { // long tuned 808 kick
          const f = 45 * d.p + 110 * Math.exp(-t / .03); d.ph += f / SR;
          s = Math.tanh(sinp(d.ph) * 2.4) * Math.exp(-t / 1.1) * .85 + nz() * Math.exp(-t / .0015) * .2; done = t > 4; break;
        }
        case DK.rkick: { // acoustic-style kick: body + beater
          const f = 58 + 95 * Math.exp(-t / .018); d.ph += f / SR; d.f.tick(nz());
          s = sinp(d.ph) * Math.exp(-t / .17) * 1.0 + d.f.nbp() * Math.exp(-t / .007) * .7; done = t > .8; break;
        }
        case DK.rsnare: { // snare with shell tone and wires
          d.ph += 196 * d.p / SR; d.ph2 += 331 * d.p / SR; d.f.tick(nz()); d.f2.tick(nz());
          s = (sinp(d.ph) + sinp(d.ph2) * .6) * Math.exp(-t / .07) * .5 + (d.f.nbp() * .8 + d.f2.nbp() * .6) * Math.exp(-t / .2) * .9 + nz() * Math.exp(-t / .004) * .4; done = t > 1; break;
        }
        case DK.tom: {
          const f = 105 * d.p * (1 + .45 * Math.exp(-t / .05)); d.ph += f / SR; d.f.tick(nz());
          s = sinp(d.ph) * Math.exp(-t / .32) * .9 + d.f.nbp() * Math.exp(-t / .02) * .4; done = t > 1.4; break;
        }
        case DK.rim: {
          d.ph += 1720 / SR; d.ph2 += 430 / SR;
          s = (sinp(d.ph) * .6 + (sinp(d.ph2) > 0 ? .35 : -.35)) * Math.exp(-t / .018) + nz() * Math.exp(-t / .003) * .3; done = t > .15; break;
        }
        case DK.ride: {
          d.ph += 3180 / SR; d.ph2 += 4710 / SR; d.ph3 += 6240 / SR; d.ph4 += 8930 / SR; d.f.tick(nz());
          s = (sinp(d.ph) + sinp(d.ph2) * .8 + sinp(d.ph3) * .7 + sinp(d.ph4) * .5) * Math.exp(-t / .6) * .07 + (nz() - d.f.lp) * Math.exp(-t / .25) * .12 + nz() * Math.exp(-t / .002) * .15; done = t > 2.5; break;
        }
        case DK.click: { d.ph += (d.p > 1.2 ? 1800 : 1200) / SR; s = sinp(d.ph) * Math.exp(-t / .012) * .4; done = t > .1; break; }
        case DK.timp: {
          const f = (70 + 25 * Math.exp(-t / .08)) * d.p; d.ph += f / SR; d.ph2 += f * 1.5 / SR;
          d.f.set(400, 1); d.f.tick(nz());
          s = (sinp(d.ph) + sinp(d.ph2) * .3) * Math.exp(-t / 1.1) * .8 + d.f.lp * Math.exp(-t / .3) * .4; done = t > 4; break;
        }
      }
      if (done) { d.on = false; continue; }
      s *= d.v;
      if (d.k === DK.click) { this.clickS += s; continue; } // metronome: monitor only, never recorded
      L += s; R += s;
    }
    return L;
  }

  process(_in, outputs) {
    const o0 = outputs[0], o1 = outputs[1];
    const L = o0[0], R = o0[1] || o0[0];
    const DL = o1 ? o1[0] : null, DR = o1 ? (o1[1] || o1[0]) : null;
    const o2 = outputs[2], CL = o2 ? o2[0] : null, CR = o2 ? (o2[1] || o2[0]) : null;
    const N = L.length;
    const P = this.P, S = this.S;
    const e = ENGINES[P.eng] || ENGINES[3];

    // --- block-rate smoothing
    const k = 0.12;
    S.cut += (P.cut - S.cut) * k; S.drive += (P.drive + P.driveAdd - S.drive) * k; S.comb += (P.comb - S.comb) * k;
    S.harm += (P.harm - S.harm) * k; S.morph += (P.morph - S.morph) * k; S.rpm += (P.rpm - S.rpm) * .25;
    S.thr += (P.thr - S.thr) * .2; S.boost += (P.boost - S.boost) * .1; S.nitro += (P.nitro - S.nitro) * .08;
    S.engLvl += ((P.engOn ? P.engLvl : 0) - S.engLvl) * .05; S.vol += (P.vol - S.vol) * .1; S.choir += (P.choir - S.choir) * k;
    S.motion += (P.motion - S.motion) * k; S.cutOff += (P.cutOff - S.cutOff) * .2;

    // --- rev limiter: sample-clocked hard ignition cut (fire / cut cycle)
    if (P.lim > .5 && P.engOn) {
      if (!this.limOn) { this.limOn = true; this.limPh = .5; }
      this.limPh += P.limRate * N / SR;
      const c = (this.limPh % 1) >= .5;
      if (c && !this.limCut) this.d.pop = Math.max(this.d.pop, .55 + rnd() * .45); // unburnt fuel bang
      this.limCut = c;
    } else { this.limOn = false; this.limCut = false; }

    // --- LFO (rate follows RPM)
    const rpmN = clamp((S.rpm - 800) / 11200, 0, 1);
    const lrate = P.lfoRate * (0.35 + rpmN * 2.2) * (P.dmode === 1 ? 1.8 : 1);
    this.lfoPh += lrate * N / SR; if (this.lfoPh > 1) { this.lfoPh -= 1; this.shV = nz(); }
    const lp = this.lfoPh % 1;
    switch (e.lfo) {
      case 1: this.lfo = lp < .5 ? 1 : -1; break;              // square (V10: hard)
      case 2: this.lfo = 1 - 2 * Math.abs(2 * lp - 1); break; // triangle (V8)
      case 3: this.lfo = this.lfo + (this.shV - this.lfo) * .2; break; // smoothed S&H (V6, rotary)
      default: this.lfo = sinp(lp);
    }
    const lfo = this.lfo;
    // drift / traction instability
    const instab = clamp((1 - P.traction) + P.drift * .6, 0, 1.4);
    this.driftT -= N;
    if (this.driftT <= 0) { this.driftT = SR * (.08 + rnd() * .3); this.driftV = nz() * instab; }
    this.bend += (this.driftV * (P.drift ? 0.9 : 0.35) - this.bend) * .02;

    // --- block-rate voice params
    const morph = S.morph;
    const wC = Math.max(0, 1 - 2 * morph), wH = 1 - Math.abs(2 * morph - 1), wA = Math.max(0, 2 * morph - 1);
    const cLvl = S.comb * (0.2 + 0.8 * wC + 0.25 * wH);
    const hLvl = S.harm * (0.25 + 0.75 * wH + 0.5 * wC * 0) + S.harm * 0.45 * wA;
    const aMix = clamp(wA + S.choir * .6, 0, 1);
    const gearIdx = clamp(P.gear | 0, 1, 6) - 1;
    const GEAR_LOCK = [0.5, 1, 1.5, 2, 3, 4], GEAR_FREE = [0.5, 1.0, 1.335, 2.01, 2.76, 3.53];
    const gR = (P.keyLock ? GEAR_LOCK : GEAR_FREE)[gearIdx];
    const gearLvl = (gearIdx === 1 ? 0 : 0.28) * (0.4 + S.harm * .6);
    const nitro = S.nitro;
    const thr = S.thr, boost = S.boost;
    const A = Math.max(0.001, P.A), D = Math.max(0.005, P.D), Sus = clamp(P.S, 0, 1), Rr = Math.max(0.01, P.R);
    const aInc = N / (A * SR), dK = Math.exp(-4.6 * N / (D * SR)), rK = Math.exp(-4.6 * N / (Rr * SR));
    const fD = D * 1.2, fdK = Math.exp(-4.6 * N / (fD * SR));
    const glideK = P.glide > 0.005 ? 1 - Math.exp(-N / (P.glide * SR * .3)) : 1;
    const baseCut = 30 * Math.pow(2, S.cut * 9.4);
    const vowel = clamp(P.vowel + lfo * S.motion * .5 + nitro * .3, 0, 3.999);
    const vi = Math.floor(vowel), vf = vowel - vi;
    const vn = Math.min(4, vi + 1); const F = [0, 0, 0]; for (let j = 0; j < 3; j++) F[j] = VOW[vi][j] + (VOW[vn][j] - VOW[vi][j]) * vf;
    const osc = P.osc | 0;
    const wtPos = clamp(P.wt + lfo * S.motion * .35 + rpmN * .25 * S.motion, 0, .999) * (WT_F - 1);
    const wtF = Math.floor(wtPos), wtX = wtPos - wtF;
    const detR = P.detune * 0.0145 * (1 + nitro * 1.5);
    const ksG = Math.pow(0.001, 1 / Math.max(.05, P.pdecay)); // per second
    const resQ = 0.6 + P.res * 11 * (1 - Math.min(.6, S.drive * .5));
    const voiceGain = 0.28;
    const subLvl = P.sub;
    const fmI = P.fmi * (1 + thr * .8 + nitro);
    let active = 0;

    for (let i = 0; i < N; i++) { L[i] = 0; R[i] = 0; if (DL) { DL[i] = 0; DR[i] = 0; } }

    // timed events (sample accurate)
    const blockEnd = currentTime + N / SR;

    // Split block at event boundaries
    let start = 0;
    while (start < N) {
      let end = N;
      if (this.q.length && this.q[0].t < blockEnd) {
        const off = Math.max(0, Math.min(N, Math.round((this.q[0].t - currentTime) * SR)));
        if (off <= start) { this.exec(this.q.shift()); continue; }
        end = off;
      }
      this.renderVoices(start, end, L, R, {
        e, P, osc, cLvl, hLvl, aMix, wA, gR, gearLvl, nitro, thr, boost, aInc: aInc * (end - start) / N, dK: Math.pow(dK, (end - start) / N), rK: Math.pow(rK, (end - start) / N), fdK: Math.pow(fdK, (end - start) / N), Sus,
        glideK, baseCut, F, wtF, wtX, detR, ksG, resQ, voiceGain, subLvl, fmI, lfo, rpmN, instab,
      });
      start = end;
    }
    for (const v of this.v) if (v.active) active++;

    // --- synth bus: drive + dc block
    const dm = [0.6, 1.5, 1.1, 1.0][P.dmode] || 1;
    const g = 1 + S.drive * S.drive * 22 * dm + boost * 5 + nitro * 9;
    const bias = S.drive * .25;
    const comp = 1 / Math.max(1, Math.sqrt(g) * .8);
    const tb = Math.tanh(bias);
    const vol = S.vol;
    let pk = 0;
    let bad = false; const sgT = this.limCut ? .2 : 1;
    for (let i = 0; i < N; i++) {
      let l = L[i], r = R[i];
      if (!(l === l && r === r && Math.abs(l) < 1e6 && Math.abs(r) < 1e6)) { l = 0; r = 0; bad = true; }
      if (g > 1.05) { l = (Math.tanh(l * g + bias) - tb) * comp; r = (Math.tanh(r * g + bias) - tb) * comp; }
      // dc blocker
      let y = l - this.dcL.x + .997 * this.dcL.y; this.dcL.x = l; this.dcL.y = y; l = y;
      y = r - this.dcR.x + .997 * this.dcR.y; this.dcR.x = r; this.dcR.y = y; r = y;
      this.sg += (sgT - this.sg) * .012;
      L[i] = l * vol * this.sg; R[i] = r * vol * this.sg;
      const a = Math.abs(L[i]); if (a > pk) pk = a;
    }

    if (bad) this.recover();
    // --- drone + drums to output 1
    const d = this.d;
    if (DL) {
      if (e.n > 0) { d.body.set(clamp(S.rpm / 60 / e.revs * e.n * e.body, 20, 8000), 1.8); d.exh.set(clamp(S.rpm / 60 / e.revs * e.n * e.res * .5, 40, 9000), e.resQ * .6); d.pipe.set(e.pipe, 6); d.tick.set(3100, 12); d.intake.set(350 + S.rpm * .06, 1); }
      d.hiss.set(5200, 2); d.bovF.set(2400 + d.bov * 1800, 1.5); d.popF.set(380, 1);
      d.muF.set(200 + Math.pow(rpmN, 1.5) * 7000 + thr * 1000, 1.5 + rpmN * 4);
      const dl = P.drumLvl;
      for (let i = 0; i < N; i++) {
        const s = this.droneSample(e, P, S) * .8;
        const dr = this.drumSample() * dl;
        let x = s + dr;
        if (!(x === x) || Math.abs(x) > 1e6) { x = 0; for (const k of ['body', 'exh', 'pipe', 'intake', 'tick', 'hiss', 'bovF', 'popF', 'muF']) d[k].reset(); d.dcx = d.dcy = 0; for (const h of this.dr) h.on = false; }
        DL[i] = x; DR[i] = x;
        if (CL) { CL[i] = this.clickS; CR[i] = this.clickS; }
        const a = Math.abs(x); if (a > pk) pk = a;
      }
    }
    this.peak = Math.max(pk, this.peak * .9);
    this.statT += N;
    if (this.statT > SR * 0.033) {
      this.statT = 0;
      this.port.postMessage({ type: 'st', a: active, f: this.fires, pk: this.peak });
      this.fires = 0;
    }
    return true;
  }

  recover() { // numerical safety net: reset every stateful element
    for (const v of this.v) { v.body.reset(); v.exh.reset(); v.met.reset(); v.flt.reset(); v.flt2.reset(); for (const f of v.fo) f.reset(); v.ks.fill(0); v.ksLP = 0; v.pi = 0; v.fmfb = 0; }
    this.dcL.x = this.dcL.y = this.dcR.x = this.dcR.y = 0;
  }

  renderVoices(s0, s1, L, R, c) {
    const { e, P } = c;
    const n = s1 - s0; if (n <= 0) return;
    for (const v of this.v) {
      if (!v.active) continue;
      v.age += n;
      // envelopes (block rate)
      if (v.st === 1) { v.env += c.aInc; if (v.env >= 1) { v.env = 1; v.st = 2; } }
      else if (v.st === 2 || v.st === 3) { v.env = c.Sus + (v.env - c.Sus) * c.dK; }
      else if (v.st === 4) { v.env *= c.rK; if (v.env < 0.0003) { v.active = false; v.env = 0; continue; } }
      if (v.fst === 1) { v.fenv += c.aInc * 1.5; if (v.fenv >= 1) { v.fenv = 1; v.fst = 2; } }
      else if (v.fst === 2) { v.fenv = P.fsus + (v.fenv - P.fsus) * c.fdK; }
      else if (v.fst === 4) { v.fenv *= c.rK; }
      const env0 = v.envPrev == null ? v.env : v.envPrev; const env1 = v.env; v.envPrev = v.env;

      // pitch
      v.f += (v.ft - v.f) * c.glideK;
      v.jitT -= n; if (v.jitT <= 0) { v.jitT = SR * (.04 + rnd() * .12); v.jit = nz() * c.instab * .35; }
      const vib = c.lfo * this.S.motion * 0.12 + (c.wA > .3 ? Math.sin(v.age / SR * TAU * 5.3 + v.i) * .08 * c.wA : 0);
      v.pe = (v.pe || 0) * Math.exp(-n / (SR * .028)); // fast pitch drop at note start
      const semis = this.bend + v.jit + vib + P.pitchOff + c.nitro * 0.12 + P.penv * v.pe;
      const f = v.f * Math.pow(2, semis / 12);
      const dt = Math.min(0.45, f / SR);

      // filter cutoff (block)
      const key = Math.log2(f / 261.63) * .5;
      const oct = v.fenv * P.envAmt * 6 + key + c.lfo * this.S.motion * 1.2 + c.thr * 2.2 + c.boost * 1 + c.nitro * 1.8 + this.S.cutOff + (P.dmode === 1 ? .5 : 0);
      const fc = clamp(c.baseCut * Math.pow(2, oct), 25, SR * 0.44);
      v.flt.set(fc, c.resQ); if (P.slope === 24) v.flt2.set(fc, c.resQ * .6);
      // combustion filters
      const doC = c.cLvl > 0.002 && e.n > 0;
      if (doC) { v.body.set(f * e.body, 2); v.exh.set(f * e.res, e.resQ * (0.6 + this.S.comb)); v.met.set(f * e.met, 24); }
      const doA = c.aMix > 0.002;
      if (doA) for (let j = 0; j < 3; j++) v.fo[j].set(c.F[j] * (1 + (v.i % 3) * .02), c.F[j] / (60 + j * 40));
      const pDec = Math.exp(-f * (3 / e.dec) / SR / Math.max(1, e.n / 2));
      const ksLen = clamp(SR / f, 2, 4000);
      const ksFb = Math.pow(c.ksG, 1 / f) ;
      const bright = 0.15 + P.bright * .8;
      const panL = Math.sqrt(0.5 * (1 - v.pan * P.stereo)), panR = Math.sqrt(0.5 * (1 + v.pan * P.stereo));
      const dRatio = 1 + c.detR, dRatio2 = 1 - c.detR;
      const gdt = Math.min(.45, dt * c.gR);
      const pulseH = .25 / Math.max(dt, 1e-5);
      const ampN = e.n ? e.ampM : null;
      const cycInc = e.n ? dt / e.n : 0;
      const jit = e.jit * (1 + c.instab * 8);
      const noiseAmt = e.noise * (0.5 + this.S.comb) + c.thr * .1;
      const vel = v.vel;
      const wtBase = c.wtF * WT_N, wtNext = Math.min(WT_F - 1, c.wtF + 1) * WT_N;
      const srcRate = (f / P.srcRoot) * this.srcRate;

      for (let i = s0; i < s1; i++) {
        const envI = env0 + (env1 - env0) * ((i - s0) / n);
        // ===== HARMONIC
        let h = 0;
        switch (c.osc) {
          case 0: { // supersaw trio
            v.p0 += dt; if (v.p0 >= 1) v.p0 -= 1;
            const d1 = dt * dRatio, d2 = dt * dRatio2;
            v.p1 += d1; if (v.p1 >= 1) v.p1 -= 1; v.p2 += d2; if (v.p2 >= 1) v.p2 -= 1;
            h = ((2 * v.p0 - 1 - blep(v.p0, dt)) + (2 * v.p1 - 1 - blep(v.p1, d1)) * .75 + (2 * v.p2 - 1 - blep(v.p2, d2)) * .75) * .42;
            break;
          }
          case 1: { // pulse, PWM by motion
            v.p0 += dt; if (v.p0 >= 1) v.p0 -= 1;
            const pw = clamp(.5 + c.lfo * this.S.motion * .4, .08, .92);
            let p2 = v.p0 + pw; if (p2 >= 1) p2 -= 1;
            h = ((2 * v.p0 - 1 - blep(v.p0, dt)) - (2 * p2 - 1 - blep(p2, dt))) * .5;
            v.p1 += dt * dRatio; if (v.p1 >= 1) v.p1 -= 1;
            h += (2 * v.p1 - 1 - blep(v.p1, dt * dRatio)) * .25;
            break;
          }
          case 2: { // FM (phase modulation) with feedback
            v.pm += dt * P.fmr; if (v.pm >= 1) v.pm -= Math.floor(v.pm);
            v.pc += dt; if (v.pc >= 1) v.pc -= 1;
            const mod = sinp(v.pm + v.fmfb * .15);
            v.fmfb = mod;
            const I = c.fmI * (0.25 + 0.75 * v.fenv);
            h = sinp(v.pc + I * mod * .5) * .8;
            break;
          }
          case 3: { // additive from engine harmonic map
            const r = e.add.r, w = e.add.w; let sum = 0, nrm = 0;
            for (let j = 0; j < r.length; j++) {
              const pd = dt * r[j]; if (pd > .45) continue;
              v.pa[j] += pd; if (v.pa[j] >= 1) v.pa[j] -= 1;
              const ww = w[j] * (j > 2 ? (0.5 + 0.5 * Math.sin(TAU * (v.age / SR * .3 + j * .21)) * this.S.motion + .5 * (1 - this.S.motion)) : 1);
              sum += sinp(v.pa[j]) * ww; nrm += w[j];
            }
            h = sum / Math.max(.6, nrm) * 1.5;
            break;
          }
          case 4: { // wavetable morph
            v.p0 += dt; if (v.p0 >= 1) v.p0 -= 1;
            const x = v.p0 * WT_N, xi = x | 0, xf = x - xi, xn = (xi + 1) & (WT_N - 1);
            const a = this.wt[wtBase + xi] + (this.wt[wtBase + xn] - this.wt[wtBase + xi]) * xf;
            const b = this.wt[wtNext + xi] + (this.wt[wtNext + xn] - this.wt[wtNext + xi]) * xf;
            h = (a + (b - a) * c.wtX) * .8;
            v.p1 += dt * dRatio; if (v.p1 >= 1) v.p1 -= 1;
            const x2 = v.p1 * WT_N, x2i = x2 | 0;
            h += this.wt[wtBase + x2i] * .35 * P.detune;
            break;
          }
          case 5: { // Karplus-Strong pluck
            const rp = v.ksW - ksLen; let ri = Math.floor(rp); const rf = rp - ri;
            const a = v.ks[(ri + 4096) & 4095], b = v.ks[(ri + 1 + 4096) & 4095];
            const out = a + (b - a) * rf;
            v.ksLP += (out - v.ksLP) * bright;
            let inp = 0; if (v.exc > 0) { v.exc--; inp = nz() * vel * .9; }
            v.ks[v.ksW] = inp + v.ksLP * ksFb;
            v.ksW = (v.ksW + 1) & 4095;
            h = out * 1.1;
            break;
          }
          case 6: { // granular from source (engine recording or user sample)
            const src = this.src, sl = src.length;
            v.gTimer -= 1;
            if (v.gTimer <= 0) {
              const glen = Math.max(256, Math.floor(SR * (0.02 + P.grain * .25)));
              v.gTimer = glen / 3;
              for (const g of v.gr) if (!g.on) { g.on = true; g.ph = 0; g.len = glen; g.rate = srcRate * (1 + nz() * c.instab * .02); g.pos = Math.floor((.05 + rnd() * P.gspread * .9 + (1 - P.gspread) * .2) * (sl - glen * srcRate * 2 - 2)); break; }
            }
            let sum = 0;
            for (const g of v.gr) {
              if (!g.on) continue;
              const x = g.ph / g.len; if (x >= 1) { g.on = false; continue; }
              const w = sinp(x * .5); const p = g.pos + g.ph * g.rate; const pi = p | 0;
              const s = pi >= 0 && pi < sl - 1 ? src[pi] + (src[pi + 1] - src[pi]) * (p - pi) : 0;
              sum += s * w * w; g.ph++;
            }
            h = sum * .9;
            break;
          }
        }
        // sub + gear oscillator
        v.ps += dt * .5; if (v.ps >= 1) v.ps -= 1;
        h += sinp(v.ps) * c.subLvl * .7;
        if (c.gearLvl > 0) { v.pg += gdt; if (v.pg >= 1) v.pg -= 1; h += (sinp(v.pg) * .6 + (2 * v.pg - 1 - blep(v.pg, gdt)) * .25) * c.gearLvl * (1 + c.nitro); }

        // ===== COMBUSTION
        let cs = 0;
        if (doC) {
          if (v.pi >= e.n) v.pi = 0;
          v.ct += cycInc;
          let imp = 0;
          if (v.ct >= v.nextT) {
            imp = ampN[v.pi] * (1 + nz() * .08 * (1 + c.instab * 3)) * pulseH;
            v.cEnv = 1;
            v.pi++; if (v.pi >= e.n) { v.pi = 0; v.base++; if (v.base > 100000) { v.base = 0; v.ct -= 100000; } }
            v.nextT = v.base + e.ang[v.pi] + nz() * jit / e.n;
          }
          const nn = nz() * v.cEnv * noiseAmt; v.cEnv *= pDec;
          const x = imp + nn;
          v.body.tick(x); v.exh.tick(x); v.met.tick(x);
          cs = Math.tanh((v.body.lp * .45 + v.exh.nbp() * .9 + v.met.nbp() * e.metAmt * 1.2) * .9);
        } else if (e.n === 0 && c.cLvl > .002) { // electric: magnetic whine instead of pulses
          v.pw += dt * 7.0; if (v.pw >= 1) v.pw -= 1;
          cs = sinp(v.pw) * .25 + sinp(v.p0 * 3) * .2 + nz() * .02;
        }

        let pre = cs * c.cLvl + h * c.hLvl;
        // ===== ASCENSION (formant choir from the same material -> mechanical DNA survives)
        if (doA) {
          const src = pre + h * .3;
          let ch = 0;
          for (let j = 0; j < 3; j++) { v.fo[j].tick(src); ch += v.fo[j].nbp() * VAMP[j]; }
          pre = pre * (1 - c.aMix * .75) + ch * c.aMix * 2.6;
        }
        // ===== FILTER
        let y = v.flt.tick(pre);
        if (P.slope === 24) y = v.flt2.tick(y);
        y *= envI * vel * c.voiceGain;
        L[i] += y * panL; R[i] += y * panR;
      }
    }
  }
}
registerProcessor('v12-engine', V12Engine);

/* Shimmer: +12 st two-tap pitch shifter with damping, used inside the reverb feedback loop */
class Shimmer extends AudioWorkletProcessor {
  constructor() { super(); this.n = 4096; this.b = [new Float32Array(4096), new Float32Array(4096)]; this.w = 0; this.ph = 0; this.lp = [0, 0]; }
  process(ins, outs) {
    const inp = ins[0], out = outs[0]; if (!inp || !inp.length) return true;
    const N = out[0].length, win = 2048;
    for (let i = 0; i < N; i++) {
      this.ph += 1 / win; if (this.ph >= 1) this.ph -= 1; // tap moves at rate 2 -> +1 octave
      for (let c = 0; c < out.length; c++) {
        const x = (inp[c] || inp[0])[i]; const b = this.b[c] || this.b[0];
        b[this.w] = x;
        const d1 = this.ph * win, d2 = ((this.ph + .5) % 1) * win;
        const r1 = (this.w - win + d1 + 4096 * 2) % 4096, r2 = (this.w - win + d2 + 4096 * 2) % 4096;
        const i1 = r1 | 0, i2 = r2 | 0;
        const s1 = b[i1] + (b[(i1 + 1) & 4095] - b[i1]) * (r1 - i1);
        const s2 = b[i2] + (b[(i2 + 1) & 4095] - b[i2]) * (r2 - i2);
        const w1 = Math.sin(Math.PI * this.ph), w2 = Math.sin(Math.PI * ((this.ph + .5) % 1));
        let y = s1 * w1 + s2 * w2;
        this.lp[c] = (this.lp[c] || 0) + (y - (this.lp[c] || 0)) * .35;
        out[c][i] = Math.tanh(this.lp[c]);
      }
      this.w = (this.w + 1) & 4095;
    }
    return true;
  }
}
registerProcessor('v12-shimmer', Shimmer);

/* Output tap: final peak protection (soft knee clip) + recorder feed */
class Tap extends AudioWorkletProcessor {
  constructor() {
    super(); this.rec = false; this.bl = null; this.br = null; this.bi = 0; this.CH = 8192; this.pk = 0; this.clips = 0;
    this.port.onmessage = (e) => { if (e.data === 'start') { this.rec = true; this.alloc(); } else if (e.data === 'stop') { this.flush(); this.rec = false; this.port.postMessage({ type: 'done' }); } };
  }
  alloc() { this.bl = new Float32Array(this.CH); this.br = new Float32Array(this.CH); this.bi = 0; }
  flush() { if (this.bi > 0 && this.bl) { this.port.postMessage({ type: 'buf', l: this.bl.slice(0, this.bi), r: this.br.slice(0, this.bi) }); } this.alloc(); }
  process(ins, outs) {
    const inp = ins[0], out = outs[0]; const N = out[0].length;
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < out.length; c++) {
        let x = inp && inp.length ? (inp[c] || inp[0])[i] : 0;
        const a = Math.abs(x);
        if (a > .85) { x = Math.sign(x) * (.85 + .15 * Math.tanh((a - .85) / .15)); this.clips++; }
        out[c][i] = x;
      }
      if (this.rec) { this.bl[this.bi] = out[0][i]; this.br[this.bi] = (out[1] || out[0])[i]; this.bi++; if (this.bi >= this.CH) { this.port.postMessage({ type: 'buf', l: this.bl, r: this.br }); this.alloc(); } }
    }
    return true;
  }
}
registerProcessor('v12-tap', Tap);
