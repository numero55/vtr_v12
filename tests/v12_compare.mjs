// SPDX-License-Identifier: GPL-3.0-only
// Each V12 sound in the web engine (argv[2]: engine-worklet.js) against the firmware's integers: level and spectrum
import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import vm from 'node:vm';
import { FACTORY, PACKS, sanitize, OSCS } from '../tools/v12_presets.mjs';
const SR = 44100; let Eng;
const ctx = vm.createContext({ sampleRate: SR, currentTime: 0, AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {} }; } }, registerProcessor: (n, c) => { if (n === 'v12-engine') Eng = c; }, Math, Float32Array, Float64Array, console });
vm.runInContext(readFileSync(process.argv[2], 'utf8'), ctx);
const params = (raw) => { const p = sanitize(raw), { m, a, x } = p; return { eng: p.eng, osc: OSCS.indexOf(p.osc), comb: m.comb, harm: m.harm, morph: x.morph, cut: m.filter * .86 + .08, res: a.res, envAmt: x.env, fsus: x.fsus, drive: m.drive * .75, slope: x.slope, choir: m.space * .3, vowel: x.vowel, motion: m.motion, lfoRate: x.lfo * (.4 + m.motion * 1.2), detune: a.detune, A: a.A, D: a.D, S: a.S, R: a.R, glide: a.glide, penv: x.penv, sub: x.sub, fmr: x.fmr, fmi: x.fmi, wt: x.wt, grain: x.grain, gspread: x.gspread, pdecay: x.pdecay, bright: x.bright, stereo: a.stereo, vol: Math.min(1.4, a.vol * (raw.pack === 'BASS' ? 1.7 : 1) * ({ pluck: 1.7, grain: 1.35, fm: .9 }[p.osc] || 1) * (1 + Math.max(0, x.morph - .5) * .9) * (1 - m.drive * .25)), rpm: 950, thr: 0, boost: 0, nitro: 0, traction: .85, gear: 1, keyLock: 1, dmode: 0, drift: 0, engOn: 0, engLvl: 0 }; };
function web(raw, note) {
  const e = new Eng(); e.msg({ type: 'p', p: params(raw) });
  const L = new Float32Array(128), R = new Float32Array(128), out = [], run = (n, keep) => { for (let i = 0; i < n; i += 128) { e.process([], [[L, R]]); if (keep) for (let k = 0; k < 128; k++) out.push(L[k] + R[k]); } };
  run(22050); e.noteOn(note, .9); run(SR, 1); e.noteOff(note); run(SR * .4, 1); return out;
}
function bands(x, a, b) { // third-octave-ish energies by Goertzel-free FFT
  const N = 16384, re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = (x[a + i] || 0) * (.5 - .5 * Math.cos(2 * Math.PI * i / N));
  for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let l = 2; l <= N; l <<= 1) for (let i = 0; i < N; i += l) for (let k = 0; k < l / 2; k++) { const t = -2 * Math.PI * k / l, c = Math.cos(t), s = Math.sin(t), p = i + k, q = p + l / 2, r = re[q] * c - im[q] * s, m = re[q] * s + im[q] * c; re[q] = re[p] - r; im[q] = im[p] - m; re[p] += r; im[p] += m; }
  const out = []; for (let f = 40; f < 14000; f *= 1.414) { let s = 1e-9; for (let k = Math.floor(f * N / SR); k < f * 1.414 * N / SR; k++) s += re[k] ** 2 + im[k] ** 2; out.push(10 * Math.log10(s)); } return out;
}
const rms = (x) => 20 * Math.log10(Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) + 1e-9);
let bad = 0;
[...FACTORY, ...PACKS].forEach((raw, i) => {
  const note = 60 + 12 * (raw.oct || 0), w = web(raw, note), b = execFileSync('build/host/v12_dry', [i, note], { maxBuffer: 1 << 26 }), f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), x = [];
  let pk = 0; for (let k = 0; k < f.length; k += 2) { x.push(f[k] + f[k + 1]); pk = Math.max(pk, Math.abs(f[k])); }
  const at = 14000, A = bands(w, at), B = bands(x, at), top = Math.max(...A); let d = 0, n = 0; A.forEach((v, k) => { if (v > top - 40) { d += Math.abs(v - B[k]); n++; } });
  const lv = rms(x) - rms(w), sp = d / n, ok = Math.abs(lv) < 3 && sp < 5; if (!ok) bad++;
  console.log(`${String(i + 1).padStart(2)} ${raw.name.padEnd(17)} ${raw.osc.padEnd(6)} web ${rms(w).toFixed(1).padStart(6)} dB  level ${lv.toFixed(1).padStart(5)} dB  spectrum ${sp.toFixed(1).padStart(5)} dB  peak ${pk.toFixed(2)} ${ok ? '' : '<<<'}`);
});
console.log(bad ? `${bad} to look at` : 'all within 3 dB / 5 dB');
