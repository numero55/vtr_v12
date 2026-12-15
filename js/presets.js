// VITTORIA V12 — preset library, DNA system, GENESIS generator
export const MODES = ['GLO', 'INDUSTRIAL', 'COSMIC', 'ASCENSION'];
export const ENGINES = ['V6', 'V8', 'V10', 'V12', 'ROTARY', 'ELECTRIC'];
export const OSCS = ['saw', 'square', 'fm', 'add', 'wt', 'pluck', 'grain'];
export const OSC_LABEL = { saw: 'SUPERSAW', square: 'PULSE', fm: 'FM', add: 'ADDITIVE', wt: 'WAVETABLE', pluck: 'PLUCK', grain: 'GRANULAR' };

export const RANGES = {
  m: { comb: [0, 1], harm: [0, 1], filter: [0, 1], drive: [0, 1], space: [0, 1], motion: [0, 1] },
  a: { A: [0.001, 3], D: [0.02, 4], S: [0, 1], R: [0.02, 6], res: [0, 0.9], detune: [0, 1], vol: [0.2, 0.9], delay: [0, 0.7], fb: [0, 0.85], stereo: [0, 1], glide: [0, 0.5] },
  x: { morph: [0, 1], sub: [0, 1], fmr: [0.5, 8], fmi: [0, 3], wt: [0, 1], vowel: [0, 4], lfo: [0.05, 8], env: [0, 1], fsus: [0, 1], slope: [12, 24], grain: [0, 1], gspread: [0, 1], pdecay: [0.2, 8], bright: [0, 1], penv: [0, 24] },
};
const LOG_KEYS = new Set(['A', 'D', 'R', 'lfo', 'pdecay', 'fmr']);

const BASE = {
  m: { comb: .3, harm: .8, filter: .6, drive: .15, space: .4, motion: .3 },
  a: { A: .005, D: .5, S: .6, R: .6, res: .2, detune: .3, vol: .7, delay: .2, fb: .35, stereo: .6, glide: 0 },
  x: { morph: .5, sub: .2, fmr: 2, fmi: .6, wt: .3, vowel: 0, lfo: 1, env: .4, fsus: .3, slope: 12, grain: .2, gspread: .3, pdecay: 2, bright: .6, penv: 0 },
};
function P(name, mode, eng, osc, m, a = {}, x = {}) {
  const [comb, harm, filter, drive, space, motion] = m;
  return { name, mode, eng: ENGINES.indexOf(eng), osc, m: { comb, harm, filter, drive, space, motion }, a: { ...BASE.a, ...a }, x: { ...BASE.x, ...x } };
}

export const FACTORY = [
  // GLO — luminous, crystalline, nostalgic
  P('NEON PLUCK', 'GLO', 'V12', 'pluck', [.15, .9, .72, .08, .55, .3], { A: .002, D: .6, S: 0, R: .9, res: .2, delay: .35, fb: .45 }, { morph: .55, bright: .75, pdecay: 2.5, sub: .15 }),
  P('GLASS RUNWAY', 'GLO', 'V10', 'fm', [.1, .9, .78, .05, .6, .25], { A: .003, D: 1.2, S: .12, R: 1.6, delay: .3 }, { morph: .55, fmr: 3.5, fmi: 1.1, env: .5, sub: .1 }),
  P('CANDY LEAD', 'GLO', 'V12', 'saw', [.12, .85, .62, .12, .45, .35], { A: .006, D: .4, S: .75, R: .45, detune: .5, glide: .08, res: .28 }, { morph: .5, env: .45, sub: .25 }),
  P('AFTERGLOW PAD', 'GLO', 'V6', 'wt', [.1, .85, .55, .05, .8, .6], { A: .9, D: 1.6, S: .8, R: 2.6, detune: .6 }, { morph: .65, wt: .2, lfo: .4, env: .2 }),
  P('Y2K BELLS', 'GLO', 'ROTARY', 'add', [.12, .9, .8, .05, .6, .4], { A: .002, D: 1.5, S: .05, R: 1.8, delay: .35, fb: .5 }, { morph: .5, env: .3, sub: 0 }),
  P('MIDNIGHT ARP', 'GLO', 'V6', 'square', [.2, .8, .58, .15, .5, .35], { A: .002, D: .25, S: .2, R: .3, delay: .4, fb: .5, res: .35 }, { morph: .5, env: .6, fsus: .1 }),
  // INDUSTRIAL — aggressive, mechanical, combustion
  P('PISTON BASS', 'INDUSTRIAL', 'V8', 'saw', [.7, .7, .35, .72, .15, .2], { A: .002, D: .3, S: .6, R: .15, res: .35, delay: 0, detune: .2, stereo: .2 }, { morph: .3, sub: .6, slope: 24, env: .5, fsus: .2 }),
  P('COMBUSTION', 'INDUSTRIAL', 'V8', 'add', [1, .35, .5, .6, .2, .4], { A: .003, D: .6, S: .8, R: .3, res: .25, delay: .1 }, { morph: .05, sub: .4, env: .3 }),
  P('TURBINE LEAD', 'INDUSTRIAL', 'V10', 'square', [.45, .8, .6, .6, .3, .45], { A: .004, D: .3, S: .7, R: .3, res: .42, glide: .05, delay: .25 }, { morph: .35, env: .5, lfo: 3 }),
  P('FORGE HIT', 'INDUSTRIAL', 'V6', 'fm', [.6, .7, .55, .7, .3, .2], { A: .001, D: .35, S: 0, R: .3, delay: .2 }, { morph: .3, fmr: 1.41, fmi: 2.4, env: .6, fsus: 0 }),
  P('REDLINE GROWL', 'INDUSTRIAL', 'V10', 'wt', [.55, .75, .45, .8, .2, .7], { A: .003, D: .5, S: .8, R: .2, res: .45, stereo: .3 }, { morph: .35, sub: .5, wt: .5, lfo: 2.2, slope: 24 }),
  P('STEEL PRESS', 'INDUSTRIAL', 'ROTARY', 'grain', [.6, .6, .5, .55, .35, .5], { A: .01, D: .8, S: .7, R: .5, res: .3 }, { morph: .25, grain: .15, gspread: .4, sub: .3 }),
  // COSMIC — extraterrestrial, drones, evolving
  P('ORBITAL DRONE', 'COSMIC', 'ROTARY', 'grain', [.3, .8, .5, .1, .9, .7], { A: 2, D: 2, S: .9, R: 4, stereo: 1, delay: .3, fb: .6 }, { morph: .7, grain: .55, gspread: .85, lfo: .2, sub: .3 }),
  P('ALIEN FREQ', 'COSMIC', 'ELECTRIC', 'fm', [.2, .85, .6, .15, .75, .6], { A: .4, D: 1.5, S: .6, R: 2.5, stereo: .9, delay: .4, fb: .55 }, { morph: .55, fmr: 7, fmi: .9, lfo: .3 }),
  P('NEBULA', 'COSMIC', 'V12', 'wt', [.15, .9, .5, .05, .95, .75], { A: 1.6, D: 2, S: .85, R: 4.5, detune: .7, stereo: 1 }, { morph: .72, wt: .6, lfo: .15, sub: .2 }),
  P('EVENT HORIZON', 'COSMIC', 'V8', 'add', [.45, .7, .35, .25, .8, .55], { A: 1.2, D: 2, S: .9, R: 3.5, res: .3 }, { morph: .5, sub: .7, lfo: .1 }),
  P('SOLAR WIND', 'COSMIC', 'ELECTRIC', 'saw', [.15, .8, .45, .1, .85, .85], { A: 1, D: 2, S: .8, R: 3, detune: .9, stereo: 1, res: .4 }, { morph: .6, lfo: .25, env: .2 }),
  P('DARK MATTER', 'COSMIC', 'V10', 'grain', [.35, .75, .32, .3, .9, .6], { A: 1.4, D: 2, S: .85, R: 4, stereo: .9 }, { morph: .65, grain: .8, gspread: 1, sub: .5, lfo: .08 }),
  // ASCENSION — choirs, organs, triumph
  P('SYNTH CHOIR', 'ASCENSION', 'V12', 'saw', [.1, .9, .7, .05, .85, .4], { A: .35, D: 1.5, S: .9, R: 2.2, detune: .45, stereo: .9 }, { morph: .95, vowel: 0, lfo: .3, sub: .15 }),
  P('CATHEDRAL ENGINE', 'ASCENSION', 'V12', 'add', [.18, .95, .75, .1, .8, .25], { A: .06, D: 1, S: 1, R: 1.4, stereo: .8 }, { morph: .78, vowel: 1, sub: .35 }),
  P('TRIUMPH', 'ASCENSION', 'V10', 'saw', [.25, .9, .58, .3, .65, .3], { A: .08, D: .8, S: .8, R: 1, detune: .4, res: .2 }, { morph: .58, env: .45, vowel: .5 }),
  P('SERAPH', 'ASCENSION', 'ROTARY', 'wt', [.1, .9, .7, .05, .9, .5], { A: .8, D: 2, S: .9, R: 3, stereo: 1 }, { morph: .9, vowel: 3, wt: .7, lfo: .2 }),
  P('VICTORY PAD', 'ASCENSION', 'V8', 'square', [.2, .85, .6, .15, .85, .45], { A: .5, D: 1.5, S: .9, R: 2.5, detune: .5 }, { morph: .85, vowel: 2, sub: .25 }),
  P('TRANSCEND', 'ASCENSION', 'ELECTRIC', 'fm', [.12, .9, .7, .05, .95, .5], { A: 1, D: 2, S: .9, R: 4, stereo: 1 }, { morph: .9, fmr: 2, fmi: .5, vowel: 4, lfo: .15 }),
];

/* Sound packs. `oct` moves the keyboard to the register the sound is meant for. */
const PK = (pack, oct, p) => Object.assign(p, { pack, oct });
const MONO = { detune: 0, delay: 0, stereo: 0 };
export const PACKS = [
  // BASS & 808
  PK('BASS', -2, P('808 LONG', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .5, .3, 0, 0], { ...MONO, A: .002, D: 3.2, S: 0, R: .5, res: .05, vol: .85 }, { morph: .5, fmi: 0, sub: 0, env: .15, fsus: .2, penv: 12 })),
  PK('BASS', -2, P('808 PUNCH', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .55, .6, 0, 0], { ...MONO, A: .001, D: 1.4, S: 0, R: .3, res: .05, vol: .8 }, { morph: .5, fmi: .15, fmr: 1, sub: 0, env: .3, fsus: .1, penv: 16 })),
  PK('BASS', -2, P('808 DIST', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .64, .88, 0, 0], { ...MONO, A: .001, D: 2.4, S: 0, R: .4, res: .1, vol: .7 }, { morph: .5, fmi: .3, fmr: 1, sub: 0, env: .25, fsus: .2, penv: 14 })),
  PK('BASS', -2, P('808 GLIDE', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .5, .4, 0, 0], { ...MONO, A: .002, D: 3.6, S: .1, R: .5, res: .05, glide: .14, vol: .85 }, { morph: .5, fmi: 0, sub: 0, env: .15, fsus: .2, penv: 6 })),
  PK('BASS', -2, P('SUB CLEAN', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .45, 0, 0, 0], { ...MONO, A: .004, D: 1.5, S: .85, R: .25, res: 0, vol: .85 }, { morph: .5, fmi: 0, sub: 0, env: .05 })),
  PK('BASS', -2, P('BOOM BAP SUB', 'INDUSTRIAL', 'ELECTRIC', 'fm', [0, 1, .5, .2, 0, 0], { ...MONO, A: .002, D: .5, S: .3, R: .2, res: .05, vol: .85 }, { morph: .5, fmi: .25, fmr: 1, sub: 0, env: .3, penv: 5 })),
  PK('BASS', -1, P('REESE RAP', 'INDUSTRIAL', 'V8', 'saw', [.15, .9, .32, .35, .05, .25], { A: .004, D: .6, S: .85, R: .2, res: .25, detune: .6, delay: 0, stereo: .3 }, { morph: .45, sub: .5, slope: 24, env: .2, fsus: .4, lfo: .4 })),
  PK('BASS', -2, P('ROCK PICK BASS', 'INDUSTRIAL', 'V8', 'pluck', [.1, 1, .55, .3, .05, 0], { ...MONO, A: .002, D: 1.2, S: .2, R: .3, res: .1 }, { morph: .5, bright: .5, pdecay: 3, sub: .1, env: .4 })),
  PK('BASS', -2, P('FUZZ BASS', 'INDUSTRIAL', 'V8', 'square', [.3, .9, .5, .9, .05, .1], { ...MONO, A: .003, D: .4, S: .8, R: .15, res: .2, vol: .65 }, { morph: .4, sub: .3, env: .35, fsus: .4 })),
  // TRAP KEYS: bright romplers-style bells, plucks, leads and pads
  PK('KEYS', 0, P('DARK BELL', 'GLO', 'V12', 'fm', [.05, .95, .7, .05, .65, .2], { A: .002, D: 1.8, S: 0, R: 2, res: .1, detune: .2, delay: .3, fb: .45, stereo: .7 }, { morph: .52, fmr: 3.5, fmi: 1.6, env: .35, sub: .1 })),
  PK('KEYS', 0, P('ICE PLUCK', 'GLO', 'V12', 'pluck', [.05, .95, .8, .05, .5, .2], { A: .002, D: .5, S: 0, R: .8, delay: .4, fb: .5, stereo: .8 }, { morph: .55, bright: .85, pdecay: 1.6, sub: 0 })),
  PK('KEYS', 0, P('TRAP PIANO', 'GLO', 'V12', 'fm', [.05, .95, .62, .08, .35, .1], { A: .002, D: 1.4, S: .15, R: .6, res: .1, detune: .15, delay: .15, stereo: .5 }, { morph: .5, fmr: 1, fmi: .9, env: .5, fsus: .2, sub: .1 })),
  PK('KEYS', 0, P('GLASS KEYS', 'GLO', 'ROTARY', 'add', [.05, .95, .78, .03, .55, .3], { A: .002, D: 1.2, S: .1, R: 1.4, delay: .3, fb: .45, stereo: .8 }, { morph: .5, env: .3, sub: 0 })),
  PK('KEYS', 0, P('SIREN LEAD', 'GLO', 'V10', 'saw', [.08, .9, .66, .15, .4, .3], { A: .005, D: .4, S: .8, R: .25, res: .3, detune: .35, glide: .09, delay: .3, fb: .4 }, { morph: .5, env: .4, sub: .15, lfo: 2 })),
  PK('KEYS', 0, P('WHISTLE', 'GLO', 'ELECTRIC', 'fm', [0, .95, .8, 0, .45, .45], { A: .03, D: .5, S: .9, R: .2, res: .05, detune: 0, glide: .05, delay: .25, stereo: .4 }, { morph: .5, fmr: 2, fmi: .08, lfo: 5, env: .1, sub: 0 })),
  PK('KEYS', 0, P('CHOIR STAB', 'ASCENSION', 'V12', 'saw', [.05, .95, .7, .05, .6, .2], { A: .01, D: .5, S: .3, R: .5, detune: .4, stereo: .9 }, { morph: .9, vowel: 0, env: .3, sub: .1 })),
  PK('KEYS', 0, P('DARK STRINGS', 'ASCENSION', 'V12', 'saw', [.08, .95, .52, .05, .6, .3], { A: .25, D: 1, S: .85, R: .9, detune: .7, stereo: 1 }, { morph: .55, env: .2, sub: .2, lfo: .5 })),
  PK('KEYS', 0, P('BRASS STAB', 'ASCENSION', 'V10', 'saw', [.12, .95, .42, .2, .35, .1], { A: .02, D: .35, S: .55, R: .25, res: .15, detune: .3 }, { morph: .5, env: .7, fsus: .3, sub: .15 })),
  PK('KEYS', 0, P('GOTHIC ORGAN', 'ASCENSION', 'V12', 'add', [.1, .95, .7, .08, .55, .15], { A: .005, D: .5, S: 1, R: .15, stereo: .7 }, { morph: .55, sub: .4, env: .1 })),
];

export const clone = (o) => JSON.parse(JSON.stringify(o));
const clampv = (v, [a, b]) => Math.min(b, Math.max(a, v));

export function sanitize(p) {
  const q = clone(p);
  if (!MODES.includes(q.mode)) q.mode = 'GLO';
  q.eng = Math.max(0, Math.min(5, q.eng | 0));
  if (!OSCS.includes(q.osc)) q.osc = 'saw';
  for (const g of ['m', 'a', 'x']) {
    q[g] = { ...BASE[g], ...(q[g] || {}) };
    for (const k in RANGES[g]) { let v = +q[g][k]; if (!isFinite(v)) v = BASE[g][k]; q[g][k] = clampv(v, RANGES[g][k]); }
  }
  q.x.slope = q.x.slope >= 18 ? 24 : 12;
  // musical safety: avoid screaming resonance under heavy drive, cap loudness
  if (q.a.res > .6 && q.m.drive > .6) q.a.res = .6;
  if (q.x.fmi > 2.2 && q.m.drive > .6) q.m.drive = .6;
  if (q.a.fb > .7 && q.a.delay > .5) q.a.fb = .7;
  q.a.vol = Math.min(q.a.vol, .85);
  q.name = String(q.name || 'UNTITLED').toUpperCase().replace(/[^A-Z0-9 \-#]/g, '').slice(0, 18) || 'UNTITLED';
  return q;
}

/* ---------- DNA ---------- */
function checksum(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).slice(-4).padStart(4, '0').toUpperCase(); }
const r3 = (v) => Math.round(v * 1000) / 1000;
export function toDNA(p) {
  const q = sanitize(p);
  const arr = [1, q.name, MODES.indexOf(q.mode), q.eng, OSCS.indexOf(q.osc)];
  for (const g of ['m', 'a', 'x']) for (const k in RANGES[g]) arr.push(r3(q[g][k]));
  const json = JSON.stringify(arr);
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return 'V12-' + checksum(json) + '-' + b64;
}
export function fromDNA(str) {
  const m = String(str).trim().match(/^V12-([0-9A-F]{4})-([A-Za-z0-9_\-]+)$/);
  if (!m) throw new Error('Codice DNA non valido');
  let b = m[2].replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
  const json = decodeURIComponent(escape(atob(b)));
  if (checksum(json) !== m[1]) throw new Error('DNA corrotto (checksum)');
  const arr = JSON.parse(json); if (arr[0] !== 1) throw new Error('Versione DNA sconosciuta');
  const p = { name: arr[1], mode: MODES[arr[2]], eng: arr[3], osc: OSCS[arr[4]], m: {}, a: {}, x: {} };
  let i = 5; for (const g of ['m', 'a', 'x']) for (const k in RANGES[g]) p[g][k] = arr[i++];
  return sanitize(p);
}

/* ---------- variation / combine / morph ---------- */
function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; }
function lerpKey(k, a, b, t) { return LOG_KEYS.has(k) && a > 0 && b > 0 ? Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * t) : a + (b - a) * t; }

export function variation(p, amt = .25) {
  const q = clone(sanitize(p));
  for (const g of ['m', 'a', 'x']) for (const k in RANGES[g]) {
    const [lo, hi] = RANGES[g][k];
    if (k === 'slope') continue;
    if (k === 'vol') continue;
    if (k === 'penv' && q.x.penv < .5) continue;
    if (LOG_KEYS.has(k)) q[g][k] = q[g][k] * Math.exp(gauss() * amt * 1.2);
    else q[g][k] = q[g][k] + gauss() * amt * (hi - lo) * .5;
  }
  if (Math.random() < amt * .3) q.eng = Math.floor(Math.random() * 6);
  q.name = mutateName(q.name);
  return sanitize(q);
}
export function combine(a, b) {
  const A = sanitize(a), B = sanitize(b), q = clone(A);
  for (const g of ['m', 'a', 'x']) for (const k in RANGES[g]) {
    const r = Math.random();
    q[g][k] = r < .35 ? A[g][k] : r < .7 ? B[g][k] : lerpKey(k, A[g][k], B[g][k], Math.random());
  }
  q.eng = Math.random() < .5 ? A.eng : B.eng; q.osc = Math.random() < .5 ? A.osc : B.osc; q.mode = Math.random() < .5 ? A.mode : B.mode;
  q.name = (A.name.split(' ')[0] + ' ' + (B.name.split(' ').slice(-1)[0] || 'X')).slice(0, 18);
  return sanitize(q);
}
export function morph(a, b, t) {
  const A = sanitize(a), B = sanitize(b), q = clone(t < .5 ? A : B);
  for (const g of ['m', 'a', 'x']) for (const k in RANGES[g]) q[g][k] = lerpKey(k, A[g][k], B[g][k], t);
  q.x.slope = t < .5 ? A.x.slope : B.x.slope;
  q.name = 'MORPH ' + Math.round(t * 100) + '%';
  return sanitize(q);
}
function mutateName(n) { const base = n.replace(/ MK\d+$/, ''); const mk = (+(n.match(/MK(\d+)$/) || [0, 1])[1]) + 1; return (base.slice(0, 13) + ' MK' + mk); }

/* ---------- GENESIS: constrained intelligent generation ---------- */
const GEN = {
  GLO: { osc: ['pluck', 'fm', 'saw', 'wt', 'add', 'square'], eng: [3, 2, 0, 4], m: { comb: [.05, .3], harm: [.75, 1], filter: [.5, .85], drive: [0, .2], space: [.35, .75], motion: [.15, .55] }, morph: [.45, .65], A: [.001, .02], R: [.3, 2], S: [0, .8], words: [['NEON', 'CANDY', 'GLASS', 'HALO', 'LUCID', 'CHROME', 'DREAM', 'PRISM'], ['PLUCK', 'BELLS', 'RUNWAY', 'MIRAGE', 'TEARS', 'SPARK', 'GLOW', 'LOOP']] },
  INDUSTRIAL: { osc: ['saw', 'square', 'fm', 'wt', 'add', 'grain'], eng: [1, 2, 0], m: { comb: [.45, 1], harm: [.4, .85], filter: [.3, .65], drive: [.45, .85], space: [.05, .35], motion: [.15, .7] }, morph: [.05, .4], A: [.001, .01], R: [.08, .5], S: [.4, .9], words: [['PISTON', 'STEEL', 'FORGE', 'TORQUE', 'IRON', 'CRANK', 'GRIND', 'RIVET'], ['BASS', 'PRESS', 'HAMMER', 'GROWL', 'SLAM', 'DRIVE', 'BURN', 'GEAR']] },
  COSMIC: { osc: ['grain', 'wt', 'fm', 'saw', 'add'], eng: [4, 5, 3, 2], m: { comb: [.1, .45], harm: [.6, .95], filter: [.3, .6], drive: [0, .3], space: [.75, 1], motion: [.5, .9] }, morph: [.45, .75], A: [.4, 2.5], R: [2, 5], S: [.7, 1], words: [['ORBIT', 'NEBULA', 'VOID', 'QUASAR', 'ZERO-G', 'COMET', 'PULSAR', 'ION'], ['DRIFT', 'FIELD', 'HALO', 'SIGNAL', 'DUST', 'WAVE', 'DRONE', 'ECHO']] },
  ASCENSION: { osc: ['saw', 'add', 'wt', 'square', 'fm'], eng: [3, 2, 4, 1], m: { comb: [.05, .3], harm: [.8, 1], filter: [.55, .8], drive: [0, .3], space: [.65, .95], motion: [.2, .5] }, morph: [.75, 1], A: [.05, 1], R: [1, 4], S: [.8, 1], words: [['SERAPH', 'VICTORY', 'HYMN', 'GLORIA', 'APEX', 'THRONE', 'AURORA', 'SUMMIT'], ['CHOIR', 'PAD', 'ORGAN', 'RISE', 'CROWN', 'GATE', 'LIGHT', 'VOW']] },
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rr = ([a, b]) => a + Math.random() * (b - a);
const rlog = ([a, b]) => Math.exp(Math.log(a) + Math.random() * (Math.log(b) - Math.log(a)));
export function genesis(mode) {
  const g = GEN[mode] || GEN.GLO;
  const q = clone(BASE); q.mode = mode; q.eng = pick(g.eng); q.osc = pick(g.osc);
  for (const k in g.m) q.m[k] = rr(g.m[k]);
  q.a.A = rlog(g.A); q.a.R = rlog(g.R); q.a.S = rr(g.S); q.a.D = rlog([.15, 2]);
  q.a.res = rr([.05, mode === 'INDUSTRIAL' ? .5 : .35]); q.a.detune = rr([.1, .7]);
  q.a.delay = rr([0, mode === 'INDUSTRIAL' ? .2 : .45]); q.a.fb = rr([.2, .6]); q.a.stereo = rr([.4, 1]); q.a.glide = Math.random() < .25 ? rr([.03, .12]) : 0;
  q.a.vol = .7;
  q.x.morph = rr(g.morph); q.x.sub = rr([0, mode === 'INDUSTRIAL' || mode === 'COSMIC' ? .7 : .3]);
  q.x.fmr = pick([1, 1.5, 2, 3, 3.5, 4, 7, 1.41]); q.x.fmi = rr([.3, mode === 'INDUSTRIAL' ? 2.4 : 1.3]);
  q.x.wt = rr([0, 1]); q.x.vowel = rr([0, 4]); q.x.lfo = rlog(mode === 'COSMIC' ? [.05, .5] : [.2, 4]);
  q.x.env = rr([.15, .6]); q.x.fsus = rr([0, .6]); q.x.slope = mode === 'INDUSTRIAL' && Math.random() < .6 ? 24 : 12;
  q.x.grain = rr([.05, .7]); q.x.gspread = rr([.1, 1]); q.x.pdecay = rlog([.6, 5]); q.x.bright = rr([.4, .9]);
  // keep pluck/grain sensible
  if (q.osc === 'pluck') { q.a.A = .002; q.a.S = Math.min(q.a.S, .3); }
  q.name = pick(g.words[0]) + ' ' + pick(g.words[1]);
  return sanitize(q);
}
