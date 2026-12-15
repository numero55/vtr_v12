// VITTORIA V12 — transport: clock, metronome, arpeggiator, step sequencer, loop, HOT LAP, DROP
import { degToNote, noteToDeg, chordFromNote, PROGS, CHORD_TYPES, midiToHz } from './music.js';

const GEAR_RATIO = [0, 3.2, 2.2, 1.6, 1.25, 1.0, .82];
export const RELEASES = ['AUTO', 'BASS', 'CHORD', 'LEAD', 'CHOIR'];

export class Transport {
  constructor(app) {
    this.app = app; this.a = app.audio;
    this.bpm = 140; this.running = false; this.step = 0; this.nextTime = 0; this.timer = null;
    this.metro = false;
    this.arp = { on: false, mode: 'up', rate: 4, oct: 1, i: 0, dir: 1 };
    this.seq = { on: false, steps: Array.from({ length: 16 }, (_, i) => ({ on: [0, 3, 6, 8, 10, 12, 14].includes(i), deg: [0, 0, 0, 2, 0, 4, 0, 0, 7, 0, 4, 0, 6, 0, 4, 0][i], acc: i % 4 === 0 })), tr: 0, gate: .5, bars: 1 };
    this.loop = { state: 'off', bars: 2, ev: [], start: 0, len: 32 };
    this.hot = { on: false, bar: 0, lap: 1 };
    this.beat = { on: false, kit: 'TRAP' };
    this.drop = null; this.dropCfg = { bars: 4, rel: 2, intensity: .8, release: 'AUTO', explicit: true, auto: false, rec: false, quant: true };
    this.pending = []; // notes this transport turned on: [{n, off}]
    this.beatCb = null;
  }
  spb() { return 60 / this.bpm / 4; }
  setSeqBars(n) { // 1, 2, 4 or 8 bars: new bars start as copies of the existing pattern
    const S = this.seq, len = 16 * n, old = S.steps;
    S.steps = Array.from({ length: len }, (_, i) => ({ ...old[i % old.length] })); S.bars = n;
  }
  start() {
    if (this.running) return;
    this.running = true; this.step = 0; this.nextTime = this.a.now() + .08;
    this.timer = setInterval(() => this.tick(), 20);
  }
  stop() {
    this.running = false; clearInterval(this.timer); this.timer = null;
    this.hot.on = false; this.beat.on = false; this.arp.i = 0;
    if (this.loop.state === 'rec') this.loop.state = this.loop.ev.length ? 'off' : 'off';
    this.a.synth && this.a.synth.port.postMessage({ type: 'clearq' });
    for (const p of this.pending) this.a.noteOff(p.n);
    this.pending = [];
  }
  ensure() { if (!this.running) this.start(); }
  barStep() { return Math.ceil(this.step / 16) * 16; }
  timeOfStep(s) { return this.nextTime + (s - this.step) * this.spb(); }

  play(n, v, t, dur) {
    this.a.noteOn(n, v, t); this.a.noteOff(n, t + dur);
    this.pending.push({ n, off: t + dur });
    if (this.pending.length > 256) this.pending.splice(0, 128);
    this.app.onSeqNote && this.app.onSeqNote(n, v, t);
  }

  tick() {
    const now = this.a.now();
    while (this.nextTime < now + .12) {
      this.schedule(this.step, this.nextTime);
      this.nextTime += this.spb(); this.step++;
    }
    this.pending = this.pending.filter(p => p.off > now - .5);
  }

  schedule(step, t) {
    const s16 = step % 16, beat = s16 % 4 === 0, spb = this.spb(), app = this.app;
    if (beat && this.beatCb) { const d = (t - this.a.now()) * 1000; setTimeout(() => this.beatCb(s16 / 4, step), Math.max(0, d)); }
    if (this.metro && beat) this.a.drum('click', .7, t, s16 === 0 ? 1.5 : 1);
    if (this.drop && this.drop.blocking(t)) return; // DROP owns the timeline
    // auto drop during HOT LAP every 16 bars
    if (this.hot.on && this.dropCfg.auto && s16 === 0 && step > 0 && (step / 16) % 16 === 12) this.startDrop(t);

    // HOT LAP
    if (this.hot.on) this.hotLap(step, t);
    else if (this.beat.on) this.drumBeat(step, t);
    // ARP
    if (this.arp.on && !this.hot.on) {
      const every = 4 / this.arp.rate;
      if (step % every === 0) {
        const notes = this.arpNotes();
        if (notes.length) this.play(notes[this.nextArp(notes.length)], .85, t, spb * every * .8);
      }
    }
    // STEP SEQ
    if (this.seq.on && !this.hot.on) {
      const st = this.seq.steps[step % this.seq.steps.length];
      if (st.on) this.play(degToNote(app.root, app.scale, st.deg + this.seq.tr, 3 + app.oct), st.acc ? 1 : .72, t, spb * (st.acc ? .9 : this.seq.gate * 1.6));
    }
    // LOOP
    const L = this.loop;
    if (L.state === 'arm' && s16 === 0) { L.state = 'rec'; L.start = step; L.ev = []; L.len = L.bars * 16; }
    if (L.state === 'rec' && step - L.start >= L.len) { L.state = 'play'; }
    if (L.state === 'play') {
      const pos = (step - L.start) % L.len;
      for (const e of L.ev) if (Math.floor(e.pos) === pos) {
        const tt = t + (e.pos - pos) * spb;
        this.play(e.n, e.v, tt, Math.max(.05, e.dur * spb));
      }
    }
  }

  // live input recording for LOOP
  recNote(n, v, time, dur16 = null) {
    const L = this.loop; if (L.state !== 'rec') return null;
    const pos = (this.step - L.start) - (this.nextTime - time) / this.spb();
    const e = { n, v, pos: ((pos % L.len) + L.len) % L.len, dur: dur16 || 1 };
    L.ev.push(e); return e;
  }

  arpNotes() {
    const held = [...this.app.heldNotes()].sort((a, b) => a - b);
    const out = [];
    for (let o = 0; o < this.arp.oct; o++) for (const n of held) out.push(n + 12 * o);
    return out;
  }
  nextArp(len) {
    const A = this.arp; let i;
    if (A.mode === 'up') { i = A.i % len; A.i++; }
    else if (A.mode === 'down') { i = len - 1 - (A.i % len); A.i++; }
    else if (A.mode === 'updown') {
      const per = Math.max(1, len * 2 - 2); const k = A.i % per; i = k < len ? k : per - k; A.i++;
    } else { i = Math.floor(Math.random() * len); }
    return Math.min(len - 1, Math.max(0, i));
  }

  /* ---------------- DRUM KIT BEATS ---------------- */
  tune808() { return midiToHz(degToNote(this.app.root, this.app.scale, 0, 1)) / 45; }
  drumBeat(step, t) {
    const s = step % 16, bar = Math.floor(step / 16), spb = this.spb(), a = this.a;
    switch (this.beat.kit) {
      case 'TRAP': {
        if ((bar % 2 ? [0, 6, 10] : [0, 10, 13]).includes(s)) { a.drum('k808', 1, t, this.tune808()); a.drum('kick', .55, t); }
        if (s === 8) { a.drum('clap', .9, t); a.drum('snare', .45, t, 1.15); }
        if (s % 2 === 0) a.drum('hat', s % 4 === 0 ? .5 : .34, t);
        if (bar % 2 === 1 && s === 14) for (let i = 0; i < 6; i++) a.drum('hat', .24 + i * .04, t + i * spb / 3);
        if (bar % 4 === 3 && s === 6) for (let i = 0; i < 4; i++) a.drum('hat', .3, t + i * spb / 2);
        if (bar % 4 === 1 && s === 12) a.drum('ohat', .4, t);
        break;
      }
      case 'RAP': {
        const tt = t + (s % 2 ? spb * .28 : 0); // swing
        if ([0, 7, 10].includes(s)) a.drum('kick', 1, tt);
        if (s === 0) a.drum('sub', .7, tt, this.tune808() * 45 / 55);
        if (s === 4 || s === 12) a.drum('snare', .9, tt, .85);
        if (s === 12 && bar % 2) a.drum('clap', .4, tt);
        if (s % 2 === 0 || (s === 15 && bar % 2)) a.drum('hat', s % 4 === 0 ? .45 : .3, tt);
        if (bar % 4 === 3 && s === 6) a.drum('ohat', .35, tt);
        break;
      }
      case 'ROCK': {
        const fill = bar % 4 === 3 && s >= 12;
        if (s === 0 && bar % 4 === 0) a.drum('crash', .6, t);
        if ([0, 8, 10].includes(s)) a.drum('rkick', 1, t);
        if (!fill && (s === 4 || s === 12)) a.drum('rsnare', 1, t);
        if (!fill && s % 2 === 0) a.drum(bar % 8 >= 4 ? 'ride' : 'hat', s % 4 === 0 ? .5 : .35, t);
        if (fill) a.drum('tom', .9, t, [1.4, 1.4, 1, .7][s - 12]);
        break;
      }
    }
  }

  /* ---------------- HOT LAP ---------------- */
  hotLap(step, t) {
    const app = this.app, mode = app.mode, P = PROGS[mode], s16 = step % 16, spb = this.spb();
    const bar = Math.floor(step / 16);
    const chordIdx = Math.floor(bar / P.bars) % P.prog.length;
    if (s16 === 0) { this.hot.bar = bar; if (bar % (P.prog.length * P.bars) === 0 && bar > 0) this.hot.lap++; }
    const deg = P.prog[chordIdx][0];
    const chord = P.steps.map(st => degToNote(app.root, app.scale, deg + st, 4 + app.oct));
    const root = degToNote(app.root, app.scale, deg, 2);
    const subP = midiToHz(root) / 55;
    const r = (p) => Math.random() < p;
    switch (mode) {
      case 'GLO': {
        if ([0, 10].includes(s16) || (s16 === 7 && bar % 2)) { this.a.drum('kick', .9, t); this.a.drum('sub', .8, t, subP); }
        if (s16 === 8) this.a.drum('clap', .8, t);
        if (s16 % 2 === 0 || (s16 > 12 && bar % 2)) this.a.drum('hat', s16 % 4 === 0 ? .5 : .32, t);
        if (s16 === 14 && bar % 4 === 3) for (let k = 0; k < 3; k++) this.a.drum('hat', .3, t + k * spb / 3);
        const per = Math.max(1, chord.length * 2 - 2), k = step % per, i = k < chord.length ? k : per - k;
        this.play(chord[i] + 12, .7 + (s16 % 4 === 0 ? .2 : 0), t, spb * .9);
        break;
      }
      case 'INDUSTRIAL': {
        if (s16 % 4 === 0) this.a.drum('kick', 1, t);
        if (s16 === 4 || s16 === 12) this.a.drum('snare', .8, t);
        if (s16 % 4 === 2) this.a.drum('hat', .4, t);
        if (s16 === 6 || s16 === 15) this.a.drum('metal', .55, t, 1 + (bar % 2) * .2);
        const pat = [0, 0, 7, 0, 0, 0, 1, 0, 0, 7, 0, 0, 1, 0, 7, 0], acc = [1, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 0, 1, 0];
        if (s16 % 4 !== 3 || acc[s16]) this.play(degToNote(app.root, app.scale, deg + pat[s16], 2 + app.oct), acc[s16] ? 1 : .7, t, spb * .7);
        break;
      }
      case 'COSMIC': {
        if (s16 === 0 && bar % P.bars === 0) { this.a.drum('kick', .55, t); this.a.drum('sub', .6, t, subP); for (const n of chord) this.play(n - 12, .6, t, spb * 16 * P.bars * .97); }
        if (s16 % 2 === 0 && r(.35)) this.play(chord[Math.floor(Math.random() * chord.length)] + 12, .45, t, spb * 1.5);
        if (s16 === 8 && r(.5)) this.a.drum('hat', .25, t);
        break;
      }
      case 'ASCENSION': {
        if (s16 === 0) { for (const n of chord) this.play(n - 12, .75, t, spb * 15.6); if (bar % 4 === 0) this.a.drum('crash', .5, t); }
        if (s16 === 0 || s16 === 10) this.a.drum('timp', .7, t, midiToHz(root) / 70);
        if (s16 === 0 || s16 === 8) this.a.drum('kick', .7, t);
        if (s16 === 4 || s16 === 12) this.a.drum('snare', .55, t);
        if (s16 % 4 === 2) this.play(chord[(s16 / 2) % chord.length] + 12, .5, t, spb * 1.8);
        break;
      }
    }
  }

  /* ---------------- DROP ---------------- */
  startDrop(atTime = null) {
    const app = this.app, cfg = this.dropCfg, spb = this.spb(), beat = spb * 4;
    this.ensure();
    let t0 = atTime;
    if (t0 == null) {
      if (cfg.quant && (this.hot.on || this.seq.on || this.arp.on || this.loop.state === 'play') && this.step > 4) t0 = this.timeOfStep(this.barStep());
      else t0 = this.a.now() + .06;
    }
    const build = cfg.bars * beat * 4, sus = beat, rel = cfg.rel * beat * 4;
    const I = cfg.intensity;
    let rtype = cfg.release;
    if (rtype === 'AUTO') rtype = { GLO: 'LEAD', INDUSTRIAL: 'BASS', COSMIC: 'CHORD', ASCENSION: 'CHOIR' }[app.mode];
    const d = this.drop = {
      t0, build, sus, rel, end: t0 + build + sus + rel, rtype, I, explicit: cfg.explicit, gears: Math.min(5, 2 + cfg.bars / 2 | 0),
      engineWasOn: app.engineOn,
      blocking: (t) => t >= t0 - .001 && t < t0 + build + sus + rel,
    };
    if (this.hot.on) this.hot.paused = true;
    // clear anything scheduled inside the drop window
    this.a.synth.port.postMessage({ type: 'clearq' });
    for (const p of this.pending) this.a.noteOff(p.n, t0);
    // ---- schedule music ----
    const root = app.root, sc = app.scale, mode = app.mode;
    const tonic = (CHORD_TYPES[mode] || CHORD_TYPES.GLO).map(st => degToNote(root, sc, st, 3 + app.oct));
    const accS = t0 + build * .08, limS = t0 + build * .82, hit = t0 + build + sus;
    if (!app.engineOn) this.a.evt('crank', t0, { dur: Math.min(.9, build * .07) });
    // riser chord through the whole acceleration
    for (const n of tonic) this.play(n, .55 + .35 * I, accS, (t0 + build) - accS - .01);
    // drums: kicks then accelerating snare roll
    const beats = Math.round(build / beat);
    for (let b = 0; b < beats; b++) {
      const tb = t0 + b * beat; if (tb < accS) continue;
      const f = (tb - t0) / build;
      if (f < .6) this.a.drum('kick', .6 + .3 * I, tb);
      const div = f < .35 ? 1 : f < .6 ? 2 : f < .82 ? 4 : 8;
      for (let k = 0; k < div; k++) {
        const ts = tb + k * beat / div; if (ts >= t0 + build) break;
        const ff = (ts - t0) / build;
        if (ff > .25) this.a.drum('snare', (.25 + .7 * ff) * (.5 + .5 * I), ts, 1 + ff * .9);
      }
    }
    // suspension: blow-off + reverse tension (no notes)
    this.a.evt('bov', t0 + build + .005);
    // release
    this.a.drum('impact', .9 + .1 * I, hit); this.a.drum('crash', .7, hit); this.a.drum('kick', 1, hit);
    const P = PROGS[mode], relBars = cfg.rel;
    const prog = P.prog.map(p => p[0]);
    for (let b = 0; b < relBars; b++) {
      const tb = hit + b * beat * 4, deg = prog[b % prog.length];
      const chord = (CHORD_TYPES[mode] || CHORD_TYPES.GLO).map(st => degToNote(root, sc, deg + st, 3 + app.oct));
      const bassN = degToNote(root, sc, deg, 2 + app.oct);
      for (let s = 0; s < 16; s++) {
        const ts = tb + s * spb;
        // drums by type
        if (rtype === 'BASS') { if (s % 4 === 0) this.a.drum('kick', 1, ts); if (s === 4 || s === 12) this.a.drum('snare', .8, ts); if (s % 4 === 2) this.a.drum('hat', .45, ts); if (s === 6 || s === 14) this.a.drum('metal', .6, ts); }
        else if (rtype === 'LEAD') { if ([0, 10].includes(s)) { this.a.drum('kick', .95, ts); this.a.drum('sub', .85, ts, midiToHz(bassN) / 55); } if (s === 8) this.a.drum('clap', .85, ts); if (s % 2 === 0) this.a.drum('hat', .35, ts); }
        else if (rtype === 'CHORD') { if (s === 0 || s === 8) { this.a.drum('kick', .85, ts); this.a.drum('sub', .7, ts, midiToHz(bassN) / 55); } if (s === 4 || s === 12) this.a.drum('clap', .6, ts); if (s % 2 === 1) this.a.drum('hat', .25, ts); }
        else { if (s === 0 || s === 10) this.a.drum('timp', .8, ts, midiToHz(bassN) / 70); if (s === 0 || s === 8) this.a.drum('kick', .8, ts); if (s === 4 || s === 12) this.a.drum('snare', .6, ts); }
        // notes by type
        if (rtype === 'BASS') {
          const pat = [0, 0, 7, 0, 0, 1, 0, 7, 0, 0, 7, 0, 1, 0, 7, 3], on = [1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1];
          if (on[s]) this.play(degToNote(root, sc, deg + pat[s], 2 + app.oct), s % 4 === 0 ? 1 : .8, ts, spb * .75);
        } else if (rtype === 'LEAD') {
          const rh = [0, 3, 6, 8, 10, 12, 14], mel = [4, 2, 0, 2, 4, 5, 4];
          const k = rh.indexOf(s); if (k >= 0) this.play(degToNote(root, sc, deg + mel[(k + b) % mel.length] + 7, 3 + app.oct), .9, ts, spb * (s === 14 ? 1.8 : 1.6));
          if (s === 0) for (const n of chord) this.play(n, .55, ts, spb * 3);
        } else if (rtype === 'CHORD') {
          if (s === 0) for (const n of chord) this.play(n, .9, ts, spb * 15.5);
          if (s === 0) this.play(bassN, .9, ts, spb * 15.5);
        } else { // CHOIR
          if (s === 0) for (const st of [-7, 0, 2, 4, 7, 9]) this.play(degToNote(root, sc, deg + st, 3 + app.oct), .85, ts, spb * 15.6);
        }
      }
    }
    if (cfg.rec && !app.audio.rec.on) { app.startRec(true); d.recByDrop = true; }
    app.onDropStart && app.onDropStart(d);
    return d;
  }

  // per-frame automation of the car + overrides during a DROP
  dropAutomation(now) {
    const d = this.drop; if (!d) return null;
    const t = now - d.t0;
    if (t < 0) return { phase: 'ARMED', ovr: {} };
    if (now > d.end) {
      const done = d; this.drop = null; if (this.hot.on) this.hot.paused = false;
      this.app.onDropEnd && this.app.onDropEnd(done);
      return null;
    }
    const B = d.build, I = d.I, o = { ovr: {} };
    o.ovr.engReal = d.explicit ? 1 : 0;
    o.ovr.engLvl = (d.explicit ? .55 : .4) * (.5 + .5 * I);
    if (t < B * .08) { // ignition
      const f = t / (B * .08);
      o.phase = 'IGNITION'; o.gear = 1; o.thr = 0;
      o.rpm = d.engineWasOn ? 1000 + Math.sin(f * Math.PI) * 3000 : (f < .6 ? 250 * f : 1000 + Math.sin((f - .6) / .4 * Math.PI) * 1800);
      o.boost = 0; o.cutOff = -2.5;
    } else if (t < B * .82) { // acceleration through gears
      const f = (t - B * .08) / (B * .74);
      const seg = Math.min(d.gears - 1, Math.floor(f * d.gears)), sf = f * d.gears - seg;
      o.phase = 'GEAR ' + (seg + 1); o.gear = seg + 1; o.thr = 1;
      const lo = seg === 0 ? 1500 : 10800 * GEAR_RATIO[seg + 1] / GEAR_RATIO[seg];
      o.rpm = lo + (11300 - lo) * Math.pow(sf, .8);
      o.boost = Math.min(1, f * 1.4) * (.6 + .4 * I); o.cutOff = -2.5 + f * 3.8;
    } else if (t < B) { // rev limiter
      const f = (t - B * .82) / (B * .18);
      o.phase = 'LIMITER'; o.gear = d.gears; o.thr = 1;
      const lr = this.bpm / 60 * 4; o.lim = 1; o.limRate = lr < 9 ? lr * 2 : lr; // cut cycle locked to the tempo
      o.rpm = 11430 + 160 * Math.sin(t * o.limRate * 2 * Math.PI); o.boost = 1 * (.6 + .4 * I);
      o.cutOff = 1.3 + f * 1; o.ovr.driveAdd = .15 * I;
    } else if (t < B + d.sus) { // suspension
      o.phase = 'SUSPENSION'; o.thr = 0; o.gear = d.gears; o.engCut = 1;
      o.rpm = 11500 - (t - B) / d.sus * 7000; o.boost = 0; o.cutOff = 2; o.ovr.engLvl = .08;
    } else { // release
      const tr = t - B - d.sus;
      o.phase = 'DROP · ' + d.rtype; o.gear = d.gears; o.thr = Math.max(0, .9 - tr / 3); o.boost = Math.max(0, .9 - tr / 2);
      o.rpm = 9500 - Math.min(1, tr / d.rel) * 6000; o.cutOff = 0;
      o.nitro = tr < this.spb() * 8 && I > .4 ? 1 : 0;
      o.ovr.engLvl = .12 * I;
      const R = { BASS: { driveAdd: .3 * I, morphTo: .2, comb: .75 }, CHORD: { driveAdd: .05, cutAdd: .5 }, LEAD: { driveAdd: .1, glide: .05, cutAdd: .7 }, CHOIR: { morphTo: .97, spaceAdd: .25 } }[d.rtype];
      Object.assign(o.ovr, R);
    }
    return o;
  }
}
