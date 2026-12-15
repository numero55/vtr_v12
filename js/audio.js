// VITTORIA V12 — Web Audio graph: DSP worklet -> FX (chorus, ping-pong delay, dual reverb + shimmer) -> limiter -> tap
import { Recorder } from './recorder.js';

function makeIR(ctx, secs, decay, bright) {
  const len = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len, env = Math.pow(1 - t, decay);
      const k = bright * (1 - t * .85);
      lp += ((Math.random() * 2 - 1) - lp) * k;
      d[i] = lp * env * (i < 40 ? i / 40 : 1);
    }
  }
  return b;
}

export class AudioEngine {
  constructor() { this.ctx = null; this.ready = false; this.sent = {}; this.status = { a: 0, f: 0, pk: 0 }; this.onStatus = null; }

  async init() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    this.ctx = ctx;
    await ctx.audioWorklet.addModule(new URL('./dsp/engine-worklet.js', import.meta.url));
    const synth = new AudioWorkletNode(ctx, 'v12-engine', { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [2, 2, 2] });
    this.synth = synth;
    synth.port.onmessage = (e) => { if (e.data.type === 'st') { this.status = e.data; this.onStatus && this.onStatus(e.data); } };

    const G = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const mix = G(1); this.mix = mix;
    // synth bus split
    const synthBus = G(1); synth.connect(synthBus, 0);
    const dry = G(1); synthBus.connect(dry); dry.connect(mix);
    // chorus / stereo widening
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    const cdl = ctx.createDelay(.05), cdr = ctx.createDelay(.05); cdl.delayTime.value = .012; cdr.delayTime.value = .017;
    const clfo = ctx.createOscillator(); clfo.frequency.value = .35; const cdep = G(.003), cdep2 = G(-.003);
    clfo.connect(cdep); clfo.connect(cdep2); cdep.connect(cdl.delayTime); cdep2.connect(cdr.delayTime); clfo.start();
    synthBus.connect(split); split.connect(cdl, 0); split.connect(cdr, 1); cdl.connect(merge, 0, 1); cdr.connect(merge, 0, 0);
    const chorusWet = G(0); merge.connect(chorusWet); chorusWet.connect(mix);
    this.chorusWet = chorusWet; this.clfo = clfo;
    // ping-pong delay
    const dSend = G(0), dl = ctx.createDelay(2), dr = ctx.createDelay(2), fb = G(.4), dlp = ctx.createBiquadFilter(), dmerge = ctx.createChannelMerger(2), dOut = G(.8);
    dlp.type = 'lowpass'; dlp.frequency.value = 3800;
    synthBus.connect(dSend); dSend.connect(dl); dl.connect(dr); dr.connect(dlp); dlp.connect(fb); fb.connect(dl);
    dl.connect(dmerge, 0, 0); dr.connect(dmerge, 0, 1); dmerge.connect(dOut); dOut.connect(mix);
    Object.assign(this, { dSend, dl, dr, dfb: fb, dOut });
    // reverb: short (A) + huge (B) + shimmer feedback
    const rSend = G(0), rA = ctx.createConvolver(), rB = ctx.createConvolver(), rAg = G(1), rBg = G(0), rOut = G(1);
    this.irA = makeIR(ctx, 2.2, 2.6, .55); this.irB = makeIR(ctx, 7.5, 1.8, .4);
    rA.buffer = this.irA; rB.buffer = this.irB;
    synthBus.connect(rSend); rSend.connect(rA); rSend.connect(rB); rA.connect(rAg); rB.connect(rBg); rAg.connect(rOut); rBg.connect(rOut); rOut.connect(mix);
    const shim = new AudioWorkletNode(ctx, 'v12-shimmer', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    const shimFb = G(0), shimHp = ctx.createBiquadFilter(); shimHp.type = 'highpass'; shimHp.frequency.value = 400;
    rOut.connect(shimHp); shimHp.connect(shim); shim.connect(shimFb); shimFb.connect(rB);
    Object.assign(this, { rSend, rA, rB, rAg, rBg, rOut, shimFb });
    // drums + car drone bus (output 1)
    const engBus = G(1); synth.connect(engBus, 1); engBus.connect(mix);
    // metronome goes straight to the speakers, after the recorder tap
    const clickBus = G(.8); synth.connect(clickBus, 2); clickBus.connect(ctx.destination); this.clickBus = clickBus;
    const engRev = G(.12); engBus.connect(engRev); engRev.connect(rA);
    this.engRev = engRev;
    // master
    const master = G(.9); mix.connect(master);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = .003; comp.release.value = .18;
    master.connect(comp);
    const tap = new AudioWorkletNode(ctx, 'v12-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    comp.connect(tap);
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = .3;
    tap.connect(an); tap.connect(ctx.destination);
    Object.assign(this, { master, comp, tap, analyser: an, scopeBuf: new Float32Array(2048), specBuf: new Uint8Array(1024) });
    this.rec = new Recorder(tap, ctx.sampleRate);
    this.ready = true;
    return this;
  }

  now() { return this.ctx ? this.ctx.currentTime : 0; }
  params(p) { // only send changed values
    if (!this.ready) return;
    const out = {}; let n = 0;
    for (const k in p) { const v = p[k]; if (this.sent[k] !== v) { out[k] = v; this.sent[k] = v; n++; } }
    if (n) this.synth.port.postMessage({ type: 'p', p: out });
  }
  noteOn(n, v = .9, t = 0) { this.ready && this.synth.port.postMessage({ type: 'on', n, v, t }); }
  noteOff(n, t = 0) { this.ready && this.synth.port.postMessage({ type: 'off', n, t }); }
  drum(k, v = 1, t = 0, p = 1) { this.ready && this.synth.port.postMessage({ type: 'drum', k, v, t, p }); }
  evt(e, t = 0, extra = {}) { this.ready && this.synth.port.postMessage({ type: 'evt', e, t, ...extra }); }
  allOff() { this.evt('alloff'); }

  fx({ delay, fb, delayTime, space, stereo, motion, shimmer }) {
    if (!this.ready) return;
    const t = this.ctx.currentTime, s = (p, v) => p.setTargetAtTime(v, t, .05);
    s(this.dSend.gain, delay); s(this.dfb.gain, Math.min(.88, fb));
    s(this.dl.delayTime, delayTime); s(this.dr.delayTime, delayTime);
    const big = Math.max(0, (space - .45) / .55);
    s(this.rSend.gain, space * .75); s(this.rAg.gain, 1 - big * .7); s(this.rBg.gain, big * 1.1);
    s(this.shimFb.gain, Math.min(.42, shimmer * .42));
    s(this.chorusWet.gain, stereo * .45 + motion * .2);
    s(this.clfo.frequency, .2 + motion * 1.2);
  }

  kill() {
    if (!this.ready) return;
    this.synth.port.postMessage({ type: 'clearq' });
    this.evt('kill');
    const t = this.ctx.currentTime;
    for (const g of [this.dOut.gain, this.rOut.gain, this.shimFb.gain]) { g.cancelScheduledValues(t); g.setValueAtTime(0, t); }
    const fbv = this.dfb.gain.value; this.dfb.gain.setValueAtTime(0, t);
    setTimeout(() => {
      // reassigning IRs clears convolver state
      this.rA.buffer = this.irA; this.rB.buffer = this.irB;
      const t2 = this.ctx.currentTime;
      this.dOut.gain.setTargetAtTime(.8, t2, .02); this.rOut.gain.setTargetAtTime(1, t2, .02); this.dfb.gain.setValueAtTime(fbv, t2);
    }, 2200);
  }

  async loadSample(file, root) {
    const buf = await this.ctx.decodeAudioData(await file.arrayBuffer());
    const n = Math.min(buf.length, buf.sampleRate * 20), mono = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels; }
    let pk = 0; for (const x of mono) pk = Math.max(pk, Math.abs(x)); if (pk > 0) for (let i = 0; i < n; i++) mono[i] *= .9 / pk;
    this.synth.port.postMessage({ type: 'sample', data: mono, sr: buf.sampleRate, root }, [mono.buffer]);
    return { secs: n / buf.sampleRate };
  }

  scope() { this.analyser.getFloatTimeDomainData(this.scopeBuf); return this.scopeBuf; }
}
