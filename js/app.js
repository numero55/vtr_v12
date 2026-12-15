// VITTORIA V12 — application: state, car simulation, controls, panels
import { AudioEngine } from './audio.js';
import { Transport, RELEASES } from './sequencer.js';
import { FACTORY, PACKS, MODES, ENGINES, OSCS, OSC_LABEL, RANGES, sanitize, clone, toDNA, fromDNA, variation, combine, morph as morphPresets, genesis } from './presets.js';
import { NOTE_NAMES, SCALE_NAMES, PROGS, chordFromNote, noteToDeg, degToNote, noteName, midiToHz } from './music.js';
import { view, Knob, Tach, Car, drawBoost, drawScope, buildKeys, toLocalDelta, toLocalPoint, stageRect } from './ui.js';
import { initDownloads, deliver } from './recorder.js';

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const GEAR_RATIO = [0, 3.2, 2.2, 1.6, 1.25, 1.0, .82];
const CYL = [6, 8, 10, 12, 3, 0];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r3 = (x) => Math.round(x * 1000) / 1000;

/* ============ STATE ============ */
const audio = new AudioEngine();
const app = {
  audio, mode: 'GLO', root: 9, scale: 'MAJOR', oct: 0, preset: sanitize(FACTORY[0]), presetIdx: 0,
  engineOn: false, booting: false, bootT: 0,
  heldNotes: () => arpHeld,
};
const ctl = { thr: 0, thrTarget: 0, thrLock: false, thrKey: false, gear: 1, keyLock: true, boostMax: .65, traction: .85, nitroHeld: false, cruise: false, chord: false, dmode: 0, idle: .25, explicit: true, maxV: 12, sustain: false };
const sim = { rpm: 0, boost: 0, tank: 1, nitro: 0, engCut: 0, limiter: false, lim: 0, limRate: 13, blip: 0, lastThr: 0, pop: 0, cutOff: 0, phase: '' };
let transport = new Transport(app); app.transport = transport;
const active = new Map(); const latched = new Set(); const arpHeld = new Set();
let userBank = []; let slotA = null, slotB = null;

/* ============ LAYOUT ============ */
let keysReady = false;
function fit() {
  const vp = document.getElementById('viewport'), W = vp.clientWidth || innerWidth, H = vp.clientHeight || innerHeight, portrait = H > W * 1.15;
  // phone held upright: dedicated thumb layout (430x820), no rotation
  const phone = portrait && W < 620;
  if (phone !== view.phone) { view.phone = phone; stage.classList.toggle('phone', phone); if (!phone) stage.style.height = ''; if (keysReady) rebuildKeys(); }
  if (phone) {
    // taller screens get a taller stage: all the extra height goes to the keys
    const sW = W / 430, dh = H / sW >= 820 ? Math.min(1000, Math.floor(H / sW)) : 820, s = dh > 820 ? sW : Math.min(sW, H / 820);
    view.rot = false; view.s = s; stage.style.height = dh + 'px';
    view.tx = (W - 430 * s) / 2; view.ty = Math.max(0, (H - dh * s) / 2);
    stage.style.setProperty('--tf', `translate(${view.tx}px,${view.ty}px) scale(${s})`);
    return;
  }
  view.rot = portrait;
  const sw = portrait ? H : W, sh = portrait ? W : H, s = Math.min(sw / 1280, sh / 720);
  view.s = s;
  if (!portrait) { view.tx = (W - 1280 * s) / 2; view.ty = (H - 720 * s) / 2; stage.style.setProperty('--tf', `translate(${view.tx}px,${view.ty}px) scale(${s})`); }
  else { view.tx = (W + 720 * s) / 2; view.ty = (H - 1280 * s) / 2; stage.style.setProperty('--tf', `translate(${view.tx}px,${view.ty}px) rotate(90deg) scale(${s})`); }
}
addEventListener('resize', fit); fit();

/* ============ MESSAGES ============ */
let msgT = 0;
function msg(t) { const m = $('#msg'); m.textContent = t; clearTimeout(msgT); msgT = setTimeout(() => (m.textContent = ''), 3500); }

/* ============ BUILD CONTROLS ============ */
const macros = {};
const MACRO_DEF = [['comb', 'COMBUSTION'], ['harm', 'HARMONIC'], ['filter', 'FILTER'], ['drive', 'DRIVE'], ['space', 'SPACE'], ['motion', 'MOTION']];
for (const [k, n] of MACRO_DEF) macros[k] = new Knob($('#macros'), { name: n, value: app.preset.m[k], onChange: (v) => { app.preset.m[k] = v; dirty(); } });
const carKnobs = {
  boost: new Knob($('#carKnobs'), { name: 'BOOST', small: true, value: ctl.boostMax, def: .65, onChange: (v) => (ctl.boostMax = v) }),
  traction: new Knob($('#carKnobs'), { name: 'TRACTION', small: true, value: ctl.traction, def: .85, onChange: (v) => (ctl.traction = v) }),
  idle: new Knob($('#carKnobs'), { name: 'IDLE', small: true, value: ctl.idle, def: .25, fmt: (v) => Math.round(v * 100) + '%', onChange: (v) => (ctl.idle = v) }),
};
// selectors
function selGroup(el, items, cur, on) {
  el.innerHTML = '';
  items.forEach((it, i) => { const b = document.createElement('button'); b.className = 'selbtn'; b.textContent = it; b.dataset.i = i; b.onclick = () => on(i); el.appendChild(b); });
  return (i) => [...el.children].forEach((b, j) => b.classList.toggle('on', j === i));
}
const engSel = selGroup($('#engSel'), ['V6', 'V8', 'V10', 'V12', 'ROT', 'EV'], 3, (i) => { app.preset.eng = i; dirty(); refreshDisplays(); msg(ENGINES[i] + ' — architettura cambiata'); });
const modeSel = selGroup($('#modeSel'), ['GLO', 'INDUSTR', 'COSMIC', 'ASCENS'], 0, (i) => setMode(MODES[i], true));
const driveSel = selGroup($('#driveSel'), ['STREET', 'RACE', 'DRIFT', 'LAP'], 0, (i) => setDriveMode(i));
// LEDs
const LED_C = ['--acc', '--acc', '--acc', '--acc', '--acc2', '--acc2', '--acc2', '--red', '--red', '--red'];
$('#leds').innerHTML = LED_C.map(c => `<i style="--c:var(${c})"></i>`).join('');
const leds = [...$('#leds').children];
// instruments
const tach = new Tach($('#tachC')), car = new Car($('#carC'));
document.fonts && document.fonts.ready.then(() => (tach.faceKey = ''));

/* ============ KEYBOARD ============ */
const KB = 'awsedftgyhujkolp;\''.split('');
let keyEls = new Map();
function rebuildKeys() {
  const lo = 48 + 12 * app.oct, labels = {};
  if (view.phone) { // one octave, wide keys for fingers
    const c = lo + 12; labels[c] = noteName(c); labels[c + 12] = noteName(c + 12);
    keyEls = buildKeys($('#keys'), c, c + 16, labels);
  } else {
    KB.forEach((k, i) => (labels[lo + 12 + i] = k.toUpperCase()));
    labels[lo] = noteName(lo);
    keyEls = buildKeys($('#keys'), lo, lo + 24, labels);
  }
  $('#octVal').textContent = (app.oct > 0 ? '+' : '') + app.oct;
}
rebuildKeys(); keysReady = true;
function lightKey(n, on) { const k = keyEls.get(n); if (k) k.classList.toggle('down', on); }

const ptrNotes = new Map();
function keyAt(cx, cy) { const e = document.elementFromPoint(cx, cy); return e && e.closest && e.closest('.key'); }
function velFor(key, cx, cy) {
  const p = toLocalPoint(cx, cy), r = stageRect(key);
  return clamp(.42 + .58 * (p.y - r.y) / r.h, .3, 1);
}
const keysEl = $('#keys');
keysEl.addEventListener('pointerdown', (e) => {
  e.preventDefault(); keysEl.setPointerCapture(e.pointerId);
  const k = keyAt(e.clientX, e.clientY); if (!k) return;
  const n = +k.dataset.n; ptrNotes.set(e.pointerId, n); pressNote(n, velFor(k, e.clientX, e.clientY), 'p' + e.pointerId);
});
keysEl.addEventListener('pointermove', (e) => {
  if (!ptrNotes.has(e.pointerId)) return;
  const k = keyAt(e.clientX, e.clientY); if (!k) return;
  const n = +k.dataset.n, old = ptrNotes.get(e.pointerId);
  if (n !== old) { releaseNote(old, 'p' + e.pointerId); ptrNotes.set(e.pointerId, n); pressNote(n, velFor(k, e.clientX, e.clientY), 'p' + e.pointerId); }
});
const ptrUp = (e) => { if (ptrNotes.has(e.pointerId)) { releaseNote(ptrNotes.get(e.pointerId), 'p' + e.pointerId); ptrNotes.delete(e.pointerId); } };
keysEl.addEventListener('pointerup', ptrUp); keysEl.addEventListener('pointercancel', ptrUp);

/* ============ NOTES ============ */
function pressNote(n, v, src) {
  if (!app.engineOn) { msg('Premi ENGINE START per accendere il motore'); return; }
  const id = src + ':' + n; if (active.has(id)) return;
  const T = transport; lightKey(n, true);
  if (T.seq.on && !T.hot.on) { T.seq.tr = noteToDeg(app.root, app.scale, n); T.ensure(); active.set(id, { notes: [], silent: true, n }); return; }
  if (T.arp.on && !T.hot.on) { arpHeld.add(n); T.ensure(); active.set(id, { notes: [n], arp: true, n }); return; }
  const notes = ctl.chord ? chordFromNote(app.root, app.scale, n, app.mode) : [n];
  const now = audio.now();
  notes.forEach(x => { if (latched.has(x)) { audio.noteOff(x); latched.delete(x); } audio.noteOn(x, v); });
  const rec = notes.map(x => T.recNote(x, v, now)).filter(Boolean);
  active.set(id, { notes, t: now, rec, n });
  sim.blip = Math.min(1, sim.blip + v * .35);
}
function releaseNote(n, src) {
  const id = src + ':' + n, a = active.get(id); if (!a) return;
  active.delete(id); lightKey(n, [...active.values()].some(x => x.n === n));
  if (a.silent) return;
  const hold = ctl.cruise || ctl.sustain;
  if (a.arp) { if (!hold) arpHeld.delete(n); return; }
  const now = audio.now();
  for (const e of a.rec || []) e.dur = Math.max(.25, (now - a.t) / transport.spb());
  if (hold) { a.notes.forEach(x => latched.add(x)); return; }
  a.notes.forEach(x => audio.noteOff(x));
}
function releaseLatched() {
  for (const x of latched) audio.noteOff(x); latched.clear();
  const phys = new Set([...active.values()].filter(a => a.arp).map(a => a.n));
  for (const x of [...arpHeld]) if (!phys.has(x)) arpHeld.delete(x);
}
app.onSeqNote = (n, v, t) => { const d = Math.max(0, (t - audio.now()) * 1000); setTimeout(() => { lightKey(n, true); setTimeout(() => lightKey(n, [...active.values()].some(x => x.n === n)), 110); }, d); sim.blip = Math.min(1, sim.blip + .12); };

// computer keyboard
const down = new Set();
addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input,textarea,select')) return;
  const k = e.key.toLowerCase(); if (e.repeat) { if (k === ' ' || k === 'b') e.preventDefault(); return; }
  const i = KB.indexOf(k);
  if (i >= 0 && !e.metaKey && !e.ctrlKey) { const n = 60 + 12 * app.oct + i; down.add(k); pressNote(n, .85, 'k'); e.preventDefault(); return; }
  switch (k) {
    case 'z': setOct(app.oct - 1); break; case 'x': setOct(app.oct + 1); break;
    case 'arrowup': shift(1); e.preventDefault(); break; case 'arrowdown': shift(-1); e.preventDefault(); break;
    case ' ': ctl.nitroHeld = true; e.preventDefault(); break;
    case 'b': ctl.thrKey = true; break;
    case 'enter': $('#dropBtn').click(); e.preventDefault(); break;
    case 'escape': kill(); break;
    case 'c': $('#chordBtn').click(); break; case 'v': $('#cruiseBtn').click(); break;
    case 'shift': ctl.sustain = true; break;
  }
});
addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase(); const i = KB.indexOf(k);
  if (i >= 0 && down.has(k)) { down.delete(k); releaseNote(60 + 12 * app.oct + i, 'k'); return; }
  if (k === ' ') ctl.nitroHeld = false;
  if (k === 'b') ctl.thrKey = false;
  if (k === 'shift') { ctl.sustain = false; if (!ctl.cruise) releaseLatched(); }
});
addEventListener('blur', () => { for (const [id, a] of [...active]) if (id.startsWith('k:')) releaseNote(a.n, 'k'); down.clear(); ctl.nitroHeld = false; ctl.thrKey = false; });

/* ============ MIDI ============ */
let midiOn = false;
function initMIDI() {
  if (!navigator.requestMIDIAccess) { $('#midiSt') && ($('#midiSt').textContent = 'Web MIDI non supportato da questo browser'); return; }
  let req; try { req = navigator.requestMIDIAccess(); } catch { app.midiErr = 'MIDI bloccato in questa vista'; return; }
  req.then((acc) => {
    const bind = () => { let n = 0; for (const inp of acc.inputs.values()) { inp.onmidimessage = onMidi; n++; } midiOn = n > 0; app.midiNames = [...acc.inputs.values()].map(i => i.name); };
    bind(); acc.onstatechange = bind;
  }).catch(() => { app.midiErr = 'Accesso MIDI negato o bloccato in questa vista'; });
}
function onMidi(e) {
  const [st, d1, d2] = e.data, c = st & 0xf0;
  if (c === 0x90 && d2 > 0) pressNote(d1, d2 / 127, 'm');
  else if (c === 0x80 || (c === 0x90 && d2 === 0)) releaseNote(d1, 'm');
  else if (c === 0xB0) {
    if (d1 === 1) { ctl.thrTarget = d2 / 127; }
    else if (d1 === 64) { ctl.sustain = d2 >= 64; if (!ctl.sustain && !ctl.cruise) releaseLatched(); }
    else if (d1 === 74) { macros.filter.set(d2 / 127, true); }
    else if (d1 === 71) { macros.drive.set(d2 / 127, true); }
  } else if (c === 0xE0) { app.bend = (((d2 << 7) | d1) - 8192) / 8192 * 2; }
}

/* ============ ENGINE START / STOP ============ */
let suspendT = 0;
async function startEngine() {
  clearTimeout(suspendT);
  if (!audio.ready) {
    try { await audio.init(); } catch (err) { msg('Audio non disponibile: ' + err.message); return; }
    initMIDI();
  } else await audio.ctx.resume();
  app.booting = true; app.bootT = 0;
  stage.classList.remove('off'); stage.classList.add('booting');
  [...stage.querySelectorAll('#cockpit>*, #deck, #perf')].forEach((el, i) => el.style.setProperty('--bd', (i * .09) + 's'));
  setTimeout(() => stage.classList.remove('booting'), 1600);
  $('#tachMsg').textContent = 'SYSTEM CHECK';
  setTimeout(() => { audio.evt('crank', 0, { dur: .85 }); $('#tachMsg').textContent = 'CRANKING'; }, 1250);
  setTimeout(() => { app.engineOn = true; app.booting = false; sim.rpm = 2200; $('#tachMsg').textContent = ''; msg('Motore acceso · ' + ENGINES[app.preset.eng] + ' · ' + app.preset.name); }, 2100);
}
function stopEngine() {
  app.engineOn = false; app.booting = false;
  transport.stop(); hotUI(); releaseAll(); audio.allOff();
  stage.classList.add('off'); $('#tachMsg').textContent = 'PRESS ENGINE START';
  if (audio.rec && audio.rec.on) stopRec();
  suspendT = setTimeout(() => { if (!app.engineOn && audio.ctx) audio.ctx.suspend(); }, 2500);
}
$('#startBtn').addEventListener('click', () => { if (app.engineOn || app.booting) stopEngine(); else startEngine(); });

function releaseAll() { for (const a of active.values()) a.notes.forEach(x => audio.noteOff(x)); active.clear(); latched.clear(); arpHeld.clear(); for (const k of keyEls.values()) k.classList.remove('down'); }
function kill() {
  audio.kill(); transport.stop(); transport.drop = null; releaseAll();
  ctl.cruise = false; $('#cruiseBtn').classList.remove('on'); ctl.nitroHeld = false; sim.nitro = 0;
  ['arp', 'seq'].forEach(k => { transport[k].on = false; }); transport.loop.state = 'off';
  updateTransportUI(); hotUI(); msg('KILL SWITCH — tutto fermo');
}
$('#killBtn').addEventListener('click', kill);

/* ============ THROTTLE / MORPH / SHIFT / NITRO ============ */
(function lever() {
  const tr = $('#throttle .track'); let id = null;
  const setFrom = (e) => { const p = toLocalPoint(e.clientX, e.clientY), r = stageRect(tr); ctl.thrTarget = clamp(1 - (p.y - r.y - 17) / (r.h - 34), 0, 1); };
  tr.addEventListener('pointerdown', (e) => { e.preventDefault(); tr.setPointerCapture(e.pointerId); id = e.pointerId; setFrom(e); });
  tr.addEventListener('pointermove', (e) => { if (e.pointerId === id) setFrom(e); });
  const up = (e) => { if (e.pointerId === id) { id = null; if (!ctl.thrLock) ctl.thrTarget = 0; } };
  tr.addEventListener('pointerup', up); tr.addEventListener('pointercancel', up);
  $('#thrLock').onclick = () => { ctl.thrLock = !ctl.thrLock; $('#thrLock').classList.toggle('on', ctl.thrLock); if (!ctl.thrLock) ctl.thrTarget = 0; msg(ctl.thrLock ? 'Hand throttle: la leva resta in posizione' : 'Leva a ritorno (pedale)'); };
})();
(function morphSlider() {
  const tr = $('#morphTrack'); let id = null;
  const setFrom = (e) => { const p = toLocalPoint(e.clientX, e.clientY), r = stageRect(tr); app.preset.x.morph = clamp((p.x - r.x - 19) / (r.w - 38), 0, 1); dirty(); };
  tr.addEventListener('pointerdown', (e) => { e.preventDefault(); tr.setPointerCapture(e.pointerId); id = e.pointerId; setFrom(e); });
  tr.addEventListener('pointermove', (e) => { if (e.pointerId === id) setFrom(e); });
  tr.addEventListener('pointerup', () => (id = null));
})();
function shift(d) {
  const g = clamp(ctl.gear + d, 1, 6); if (g === ctl.gear) return;
  const old = ctl.gear; ctl.gear = g;
  if (app.engineOn) {
    sim.rpm = clamp(sim.rpm * GEAR_RATIO[g] / GEAR_RATIO[old], 900, 11800);
    if (d > 0 && sim.boost > .35 && ctl.idle > .05) audio.evt('bov');
  }
  $('#gearBig').textContent = g;
}
$('#gUp').onclick = () => shift(1); $('#gDn').onclick = () => shift(-1);
$('#keyLockBtn').onclick = () => { ctl.keyLock = !ctl.keyLock; $('#keyLockBtn').classList.toggle('on', ctl.keyLock); msg(ctl.keyLock ? 'KEY LOCK: le marce usano intervalli in tonalità' : 'KEY LOCK off: rapporti inarmonici liberi'); };
const nb = $('#nitroBtn');
nb.addEventListener('pointerdown', (e) => { e.preventDefault(); nb.setPointerCapture(e.pointerId); ctl.nitroHeld = true; });
['pointerup', 'pointercancel'].forEach(ev => nb.addEventListener(ev, () => (ctl.nitroHeld = false)));
$('#cruiseBtn').onclick = () => { ctl.cruise = !ctl.cruise; $('#cruiseBtn').classList.toggle('on', ctl.cruise); if (!ctl.cruise) releaseLatched(); else { for (const a of active.values()) a.notes.forEach(x => latched.add(x)); } msg(ctl.cruise ? 'CRUISE: note e accordi restano tenuti' : 'CRUISE off'); };
$('#chordBtn').onclick = () => { ctl.chord = !ctl.chord; $('#chordBtn').classList.toggle('on', ctl.chord); msg(ctl.chord ? 'CHORD: un tasto = accordo ' + app.mode + ' in ' + NOTE_NAMES[app.root] + ' ' + app.scale : 'CHORD off'); };
function setOct(o) { app.oct = clamp(o, -2, 2); rebuildKeys(); }
$('#octDn').onclick = () => setOct(app.oct - 1); $('#octUp').onclick = () => setOct(app.oct + 1);

/* ============ MODES / PRESETS ============ */
function setMode(m, loadFirst) {
  app.mode = m; MODES.forEach(x => stage.classList.toggle('mode-' + x, x === m));
  modeSel(MODES.indexOf(m));
  if (loadFirst) {
    const i = FACTORY.findIndex(p => p.mode === m); loadPreset(FACTORY[i], i);
    app.scale = PROGS[m].scale; setBPM(PROGS[m].bpm); refreshDisplays();
    msg(m + ' · scala ' + app.scale + ' · ' + PROGS[m].bpm + ' BPM');
  }
}
function setDriveMode(i) {
  ctl.dmode = i; driveSel(i);
  const names = ['STREET: pulito e melodico', 'RACE: aggressivo, saturo, modulazioni rapide', 'DRIFT: instabile, pitch bend, stereo in movimento', 'LAP: sequenze e loop — ARP e CRUISE agganciati'];
  if (i === 3) { transport.arp.on = true; ctl.cruise = true; $('#cruiseBtn').classList.add('on'); for (const a of active.values()) a.notes.forEach(x => latched.add(x)); if (app.engineOn) transport.ensure(); updateTransportUI(); }
  msg(names[i]);
}
const BUILTIN = [...FACTORY, ...PACKS];
function allPresets() { return [...BUILTIN, ...userBank]; }
function loadPreset(p, idx) {
  app.preset = sanitize(p); app.presetIdx = idx;
  if (p.oct != null) { setOct(p.oct); app.octAuto = true; } else if (app.octAuto) { setOct(0); app.octAuto = false; }
  for (const k in macros) macros[k].set(app.preset.m[k]);
  if (app.preset.mode !== app.mode) setMode(app.preset.mode, false);
  refreshDisplays(); dirty(); if (panelOpen === 'adv') openPanel('adv'); if (panelOpen === 'dna') openPanel('dna');
  save();
}
function stepPreset(d) {
  const L = allPresets(); const n = L.length; let i = app.presetIdx;
  // stay inside the current mode when browsing
  for (let k = 0; k < n; k++) { i = (i + d + n) % n; if (L[i].mode === app.mode) break; }
  loadPreset(L[i], i); msg(L[i].name);
}
$('#prevP').onclick = () => stepPreset(-1); $('#nextP').onclick = () => stepPreset(1);
function refreshDisplays() {
  const p = app.preset;
  $('#pName').textContent = p.name;
  $('#pInfo').textContent = `${p.mode} · ${ENGINES[p.eng]} · ${OSC_LABEL[p.osc]}`;
  $('#cylLbl').textContent = CYL[p.eng] ? (p.eng === 4 ? '3 ROTOR FACES' : CYL[p.eng] + ' CYL') : 'E-MOTOR';
  engSel(p.eng); modeSel(MODES.indexOf(app.mode));
  $('#keyBtn').textContent = NOTE_NAMES[app.root]; $('#scaleBtn').textContent = app.scale.replace('_', ' ');
  $('#morphKnob').style.left = `calc(19px + ${p.x.morph} * (100% - 38px))`;
}
function setBPM(b) { transport.bpm = clamp(Math.round(b), 60, 200); $('#bpmVal').textContent = transport.bpm; save(); }
$('#bpmDn').onclick = () => setBPM(transport.bpm - 1); $('#bpmUp').onclick = () => setBPM(transport.bpm + 1);
let taps = [];
$('#tapBtn').onclick = () => { const t = performance.now(); taps = taps.filter(x => t - x < 2500); taps.push(t); if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBPM(60000 / d); } };
$('#keyBtn').onclick = () => { app.root = (app.root + 1) % 12; refreshDisplays(); save(); };
$('#scaleBtn').onclick = () => { app.scale = SCALE_NAMES[(SCALE_NAMES.indexOf(app.scale) + 1) % SCALE_NAMES.length]; refreshDisplays(); save(); };
$('#fsBtn').onclick = () => { const d = document; try { if (!d.fullscreenElement) (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen).call(d.documentElement).catch(() => msg('Schermo intero non consentito qui')); else d.exitFullscreen(); } catch { msg('Schermo intero non disponibile'); } };

/* ============ TRANSPORT BUTTONS ============ */
function updateTransportUI() {
  const T = transport;
  $('#arpBtn').classList.toggle('on', T.arp.on); $('#seqBtn').classList.toggle('on', T.seq.on); $('#metroBtn').classList.toggle('on', T.metro);
  const L = T.loop.state; $('#loopSt').textContent = { off: 'OFF', arm: 'ARM', rec: 'REC', play: 'PLAY' }[L];
  $('#loopBtn').classList.toggle('on', L !== 'off');
}
function needEngine() { if (!app.engineOn) { msg('Premi ENGINE START'); return false; } return true; }
$('#metroBtn').onclick = () => { if (!needEngine()) return; transport.metro = !transport.metro; if (transport.metro) transport.ensure(); updateTransportUI(); };
$('#arpBtn').onclick = () => {
  if (!needEngine()) return; const T = transport; T.arp.on = !T.arp.on;
  if (T.arp.on) { for (const a of active.values()) a.notes.forEach(x => { audio.noteOff(x); arpHeld.add(x); }); T.ensure(); }
  else arpHeld.clear();
  updateTransportUI(); msg(T.arp.on ? 'ARP ' + T.arp.mode.toUpperCase() + ' · tieni premuti i tasti' : 'ARP off');
};
$('#seqBtn').onclick = () => { if (!needEngine()) return; const T = transport; T.seq.on = !T.seq.on; if (T.seq.on) T.ensure(); updateTransportUI(); msg(T.seq.on ? 'STEP SEQ: i tasti trasportano la sequenza (modifica in SEQ)' : 'STEP SEQ off'); };
$('#loopBtn').onclick = () => {
  if (!needEngine()) return; const L = transport.loop;
  if (L.state === 'off') { L.state = 'arm'; transport.ensure(); msg('LOOP: registrazione dalla prossima battuta per ' + L.bars + ' battute'); }
  else if (L.state === 'arm' || L.state === 'rec') { L.state = L.ev.length ? 'play' : 'off'; }
  else { L.state = 'off'; L.ev = []; msg('Loop cancellato'); }
  updateTransportUI();
};
function hotUI() { $('#hotBtn').classList.toggle('on', transport.hot.on); $('#lapInfo').textContent = transport.hot.on ? 'L' + transport.hot.lap : ''; }
$('#hotBtn').onclick = () => {
  if (!needEngine()) return; const T = transport;
  if (T.hot.on) { T.hot.on = false; msg('HOT LAP terminato'); }
  else { T.hot.on = true; T.hot.lap = 1; if (!T.running) T.start(); else T.step = Math.ceil(T.step / 16) * 16; msg('HOT LAP · ' + app.mode + ' · ' + NOTE_NAMES[app.root] + ' ' + app.scale + ' · guida il suono con acceleratore, marce e NITRO'); }
  hotUI();
};

/* ============ DROP ============ */
$('#dropBtn').addEventListener('click', async () => {
  if (transport.drop) { transport.drop = null; audio.synth.port.postMessage({ type: 'clearq' }); audio.allOff(); msg('DROP annullato'); return; }
  if (!app.engineOn) { if (!audio.ready || !app.booting) { await startEngine(); await new Promise(r => setTimeout(r, 2200)); } }
  if (!app.engineOn) return;
  transport.startDrop();
});
app.onDropStart = (d) => { $('#dropBtn').classList.add('live'); msg(`DROP · ${transport.dropCfg.bars} battute · release ${d.rtype} · ${NOTE_NAMES[app.root]} ${app.scale}`); };
app.onDropEnd = (d) => {
  $('#dropBtn').classList.remove('live'); $('#dropPhase').textContent = 'READY';
  if (d.recByDrop) setTimeout(() => stopRec(), 1800);
};

/* ============ RECORDING ============ */
app.startRec = (silent) => { if (!audio.ready) return; audio.rec.start(); $('#recBtn').classList.add('on'); if (!silent) msg('REC: registrazione dell\'uscita master'); };
async function stopRec() {
  if (!audio.rec || !audio.rec.on) return;
  $('#recBtn').classList.remove('on');
  const wav = await audio.rec.stop();
  if (!wav) { msg('Registrazione vuota'); return; }
  const d = new Date(), pad = (x) => String(x).padStart(2, '0');
  const name = `VITTORIA-V12_${app.preset.name.replace(/[^A-Z0-9]+/g, '-')}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.wav`;
  app.lastWav = { name, wav };
  msg('WAV pronto (' + (wav.length / 1048576).toFixed(1) + ' MB) — tocca SALVA in SETUP o attendi');
  const st = await deliver(name, wav, 'audio/wav');
  msg(st);
}
$('#recBtn').onclick = () => { if (!needEngine()) return; if (audio.rec.on) stopRec(); else app.startRec(); };

/* ============ PARAMS ============ */
let dirtyFlag = true; function dirty() { dirtyFlag = true; }
const LOGK = new Set(['A', 'D', 'R', 'lfo', 'pdecay', 'fmr']);
function computeParams(o) {
  const p = app.preset, m = p.m, a = p.a, x = p.x, ov = (o && o.ovr) || {}, dm = ctl.dmode;
  let morph = x.morph; if (ov.morphTo != null) morph = morph + (ov.morphTo - morph) * .85;
  let comb = m.comb + (dm === 1 ? .12 : 0); if (ov.comb != null) comb = Math.max(comb, ov.comb);
  const nitro = sim.nitro;
  const rootN = degToNote(app.root, app.scale, Math.floor(clamp((sim.rpm - 900) / 10600, 0, 1) * 14), 2);
  return {
    eng: p.eng, osc: OSCS.indexOf(p.osc), comb: r3(clamp(comb, 0, 1)), harm: r3(m.harm), morph: r3(morph),
    cut: r3(clamp(m.filter * .86 + .08 + (ov.cutAdd || 0) * .08, 0, 1)), res: r3(a.res), envAmt: r3(x.env), fsus: r3(x.fsus),
    drive: r3(m.drive * (dm === 0 ? .75 : 1)), slope: x.slope, choir: r3(m.space * .3 + (ov.spaceAdd || 0)), vowel: r3(x.vowel), motion: r3(clamp(m.motion + (dm === 2 ? .15 : 0), 0, 1)),
    lfoRate: r3(x.lfo * (.4 + m.motion * 1.2)), detune: r3(a.detune), A: a.A, D: r3(a.D * (dm === 1 ? .7 : 1)), S: r3(a.S), R: r3(a.R),
    glide: r3(a.glide + (dm === 2 ? .06 : 0) + (ov.glide || 0)), penv: r3(x.penv || 0), sub: r3(x.sub), fmr: r3(x.fmr), fmi: r3(x.fmi), wt: r3(x.wt), grain: r3(x.grain), gspread: r3(x.gspread), pdecay: r3(x.pdecay), bright: r3(x.bright),
    stereo: r3(a.stereo), vol: r3(clamp(a.vol * (p.pack === 'BASS' ? 1.7 : 1) * ({ pluck: 1.7, grain: 1.35, fm: .9 }[p.osc] || 1) * (1 + Math.max(0, morph - .5) * .9) * (1 - m.drive * .25), 0, 1.4)),
    rpm: Math.round(sim.rpm), thr: r3(ctl.thr), boost: r3(sim.boost), nitro, traction: r3(ctl.traction * (dm === 2 ? .45 : 1)), gear: ctl.gear, keyLock: ctl.keyLock ? 1 : 0, dmode: dm, drift: dm === 2 ? 1 : 0,
    engLvl: r3(ov.engLvl != null ? ov.engLvl : ctl.idle * (dm === 0 ? .7 : 1) * .8), engOn: app.engineOn ? 1 : 0, engReal: ov.engReal != null ? ov.engReal : (ctl.explicit ? 1 : 0), engCut: sim.engCut, lim: sim.lim ? 1 : 0, limRate: r3(sim.limRate || 13),
    droneNote: rootN, cutOff: r3(sim.cutOff), driveAdd: r3(ov.driveAdd || 0), pitchOff: r3(app.bend || 0), maxV: ctl.maxV,
  };
}
let lastFx = '';
function pushFx(o) {
  const p = app.preset, m = p.m, a = p.a, ov = (o && o.ovr) || {};
  const space = clamp(m.space + (ov.spaceAdd || 0), 0, 1);
  const shimmer = Math.max(0, (space - .55) / .45) * (app.mode === 'COSMIC' || app.mode === 'ASCENSION' ? 1 : .45) + sim.nitro * .25;
  const fx = { delay: r3(a.delay + m.space * .08), fb: r3(a.fb), delayTime: r3(60 / transport.bpm * .75), space: r3(space), stereo: r3(a.stereo), motion: r3(m.motion), shimmer: r3(shimmer) };
  const key = JSON.stringify(fx); if (key !== lastFx) { lastFx = key; audio.fx(fx); }
}

/* ============ SIMULATION LOOP ============ */
let lastT = performance.now(), tick = 0, fires = 0;
audio.onStatus = (s) => { fires += s.f; if (s.pk > .98) app.peakT = performance.now(); };
function frame(t) {
  const dt = Math.min(.05, (t - lastT) / 1000); lastT = t; tick++;
  const T = transport, now = audio.now();
  const D = audio.ready ? T.dropAutomation(now) : null;
  // throttle (lever eases; key 'b' floors it)
  const thrT = D && D.thr != null ? D.thr : (ctl.thrKey ? 1 : ctl.thrTarget);
  ctl.thr += (thrT - ctl.thr) * Math.min(1, dt * (thrT > ctl.thr ? 9 : 6));
  if (D && D.gear && D.gear !== ctl.gear) { ctl.gear = D.gear; $('#gearBig').textContent = ctl.gear; if (D.gear > 1 && ctl.idle > .02) audio.evt('bov'); }
  // rpm physics
  if (app.booting) {
    app.bootT += dt; const b = app.bootT;
    sim.rpm = b < .55 ? 12000 * Math.sin(b / .55 * Math.PI / 2) : b < 1.15 ? 12000 * Math.cos((b - .55) / .6 * Math.PI / 2) : 0;
  } else if (!app.engineOn) { sim.rpm *= Math.pow(.15, dt); sim.lim = 0; }
  else if (D && D.rpm != null) { sim.rpm += (D.rpm - sim.rpm) * Math.min(1, dt * 14); sim.engCut = D.engCut || 0; sim.lim = D.lim ? 1 : 0; sim.limRate = D.limRate || 13; }
  else {
    const idle = 950, gr = GEAR_RATIO[ctl.gear];
    const accel = ctl.thr * 16000 / (gr > 1 ? 1 + (gr - 1) * .15 : 1) / (.55 + ctl.gear * .22) + sim.blip * 3500;
    const drag = (sim.rpm - idle) * (.55 + (1 - ctl.thr) * 1.6);
    sim.rpm += (accel - drag) * dt;
    sim.engCut = 0;
    sim.limRate = 13;
    if (sim.lim) { if (ctl.thr < .55) sim.lim = 0; else sim.rpm = 11430 + 160 * Math.sin(t / 1000 * 2 * Math.PI * 13); }
    else if (sim.rpm >= 11600) sim.lim = 1;
    sim.rpm = clamp(sim.rpm, idle * .9, 11800);
  }
  sim.blip *= Math.pow(.02, dt);
  if (app.booting) sim.lim = 0;
  sim.limiter = !!sim.lim;
  // boost (spool with lag) + blow-off
  const bT = D && D.boost != null ? D.boost : ctl.boostMax * clamp((sim.rpm - 2500) / 6000, 0, 1) * ctl.thr;
  sim.boost += (bT - sim.boost) * Math.min(1, dt * (bT > sim.boost ? 1.3 : 4));
  if (!D && sim.lastThr > .55 && ctl.thr < .25 && sim.boost > .3 && app.engineOn && ctl.idle > .02) audio.evt('bov');
  sim.lastThr = ctl.thr;
  // nitro tank
  const wantN = (D && D.nitro) || (ctl.nitroHeld && sim.tank > 0 && app.engineOn);
  if (wantN) { sim.nitro = 1; if (!(D && D.nitro)) sim.tank = Math.max(0, sim.tank - dt / 4); } else { sim.nitro = 0; sim.tank = Math.min(1, sim.tank + dt / 12); }
  sim.cutOff = D && D.cutOff != null ? D.cutOff : 0;
  if (D) $('#dropPhase').textContent = D.phase;
  // push params
  if (audio.ready) { audio.params(computeParams(D)); pushFx(D); }

  // ---- draw
  if (!app.colors || app.colors.mode !== app.mode) { const cs = getComputedStyle(stage); app.colors = { mode: app.mode, acc: cs.getPropertyValue('--acc').trim(), acc2: cs.getPropertyValue('--acc2').trim() }; }
  const { acc, acc2 } = app.colors;
  const on = app.engineOn || app.booting;
  tach.draw({ rpm: sim.rpm, on, limiter: sim.limiter, gear: ctl.gear, phase: D ? D.phase : (T.hot.on ? 'HOT LAP · ' + (T.hot.bar % 4 + 1) + '/4' : ['STREET', 'RACE', 'DRIFT', 'LAP'][ctl.dmode]), acc, acc2 });
  if (!view.phone && tick % 2 === 0) drawBoost($('#boostC'), sim.boost, acc);
  if (!view.phone) drawScope($('#scopeC'), audio.ready ? audio.scope() : null, acc, on);
  if (!view.phone) car.draw({ rpm: sim.rpm, on, gear: ctl.gear, acc, acc2, nitro: sim.nitro, cyl: CYL[app.preset.eng], fires, tick: Math.floor(t / 60), pop: (sim.engCut || sim.lim) && ctl.idle > .02 }, dt);
  fires = 0;
  // LEDs
  const nL = app.booting ? Math.round(sim.rpm / 1200) : clamp(Math.floor((sim.rpm - 6500) / 4500 * 10) + 1, 0, 10);
  const flash = sim.limiter && Math.floor(t / 70) % 2;
  leds.forEach((l, i) => l.classList.toggle('lit', flash ? true : i < nL));
  // throttle visuals
  const tr = $('#throttle .track'), th = tr.offsetHeight - 34;
  $('#throttle .handle').style.bottom = (ctl.thr * th) + 'px'; $('#throttle .fill').style.height = (ctl.thr * th + 10) + 'px';
  $('#nosFill').style.width = (sim.tank * 100) + '%';
  nb.classList.toggle('on', !!sim.nitro); stage.classList.toggle('nos', !!sim.nitro); stage.classList.toggle('limiter', !!sim.limiter);
  // warning lights
  const W = { eng: app.engineOn, turbo: sim.boost > .6, nos: !!sim.nitro, lim: sim.limiter, sync: T.running, rec: audio.ready && audio.rec.on, midi: midiOn, clip: app.peakT && t - app.peakT < 400 };
  if (app.booting && app.bootT < 1.2) for (const k in W) W[k] = true;
  for (const el of document.querySelectorAll('#warn i')) el.classList.toggle('lit', !!W[el.dataset.w]);
  if (audio.ready && audio.rec.on) { const s = audio.rec.seconds(); $('#recTime').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
  if (tick % 10 === 0) { updateTransportUI(); hotUI(); if (panelOpen === 'seq') seqPlayhead(); }
  if (dirtyFlag) { dirtyFlag = false; refreshDisplays(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* ============ PANELS ============ */
let panelOpen = null;
const panel = $('#panel'), pbody = $('#pbody');
for (const b of document.querySelectorAll('#nav [data-panel]')) b.onclick = () => (panelOpen === b.dataset.panel ? closePanel() : openPanel(b.dataset.panel));
$('#pclose').onclick = closePanel;
function closePanel() { panel.hidden = true; panelOpen = null; for (const b of document.querySelectorAll('#nav [data-panel]')) b.classList.remove('on'); }
function el(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
function row(label, ...kids) { const r = el('div', 'prow'); if (label) r.appendChild(el('span', 'lbl', label)); kids.forEach(k => r.appendChild(k)); pbody.appendChild(r); return r; }
function btn(txt, on, cls = 'selbtn') { const b = el('button', cls, txt); b.onclick = on; return b; }
function choice(label, items, cur, on) { const bs = items.map((it, i) => { const b = btn(String(it), () => { bs.forEach(x => x.classList.remove('on')); b.classList.add('on'); on(it, i); }); if (it === cur) b.classList.add('on'); return b; }); return row(label, ...bs); }
const toV = (g, k, val) => { const [lo, hi] = RANGES[g][k]; return LOGK.has(k) ? Math.log(val / lo) / Math.log(hi / lo) : (val - lo) / (hi - lo); };
const fromV = (g, k, v) => { const [lo, hi] = RANGES[g][k]; return LOGK.has(k) ? lo * Math.pow(hi / lo, v) : lo + (hi - lo) * v; };
function paramKnob(parent, g, k, name, fmt) {
  return new Knob(parent, { name, small: true, value: toV(g, k, app.preset[g][k]), def: toV(g, k, app.preset[g][k]), fmt: (v) => fmt ? fmt(fromV(g, k, v)) : (Math.round(fromV(g, k, v) * 100) / 100), onChange: (v) => { app.preset[g][k] = fromV(g, k, v); dirty(); } });
}
function openPanel(name) {
  panelOpen = name; panel.hidden = false; pbody.innerHTML = '';
  for (const b of document.querySelectorAll('#nav [data-panel]')) b.classList.toggle('on', b.dataset.panel === name);
  ({ kit: panelKit, adv: panelAdv, seq: panelSeq, drop: panelDrop, dna: panelDNA, setup: panelSetup })[name]();
}
const sec = (v) => v < 1 ? Math.round(v * 1000) + 'ms' : v.toFixed(2) + 's';
const KITS = {
  TRAP: [['k808', '808', 0], ['kick', 'KICK', 1], ['snare', 'SNARE', 1.15], ['clap', 'CLAP', 1], ['hat', 'HAT', 1], ['ohat', 'OPEN HAT', 1], ['rim', 'RIM', 1], ['crash', 'CRASH', 1]],
  RAP: [['kick', 'KICK', 1], ['sub', 'SUB', 0], ['snare', 'SNARE', .85], ['clap', 'CLAP', 1], ['hat', 'HAT', 1], ['ohat', 'OPEN HAT', 1], ['rim', 'RIM', 1], ['metal', 'PERC', 1.3]],
  ROCK: [['rkick', 'KICK', 1], ['rsnare', 'SNARE', 1], ['tom', 'TOM HI', 1.4], ['tom', 'TOM MID', 1], ['tom', 'FLOOR', .7], ['hat', 'HAT', 1], ['ride', 'RIDE', 1], ['crash', 'CRASH', 1]],
};
function panelKit() {
  $('#ptitle').textContent = 'PACK · DRUM · BASSI · KEYS';
  const T = transport;
  choice('DRUM KIT', Object.keys(KITS), T.beat.kit, (v) => { T.beat.kit = v; openPanel('kit'); });
  const pads = el('div', 'pads'); pbody.appendChild(pads);
  for (const [kind, name, pitch] of KITS[T.beat.kit]) {
    const b = el('button', 'pad', name);
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (!needEngine()) return;
      const tune = T.tune808();
      audio.drum(kind, 1, 0, pitch || (kind === 'sub' ? tune * 45 / 55 : tune));
      b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 110);
    });
    pads.appendChild(b);
  }
  const beatBtn = btn(T.beat.on ? 'BEAT ON' : 'BEAT OFF', () => { if (!needEngine()) return; T.beat.on = !T.beat.on; if (T.beat.on) T.ensure(); openPanel('kit'); msg(T.beat.on ? 'Beat ' + T.beat.kit + ' a ' + T.bpm + ' BPM' : 'Beat fermo'); });
  if (T.beat.on) beatBtn.classList.add('on');
  row('BEAT PRONTO', beatBtn);
  const list = (label, pack) => { const r = row(label); PACKS.forEach((p, i) => { if (p.pack !== pack) return; const b = btn(p.name, () => { loadPreset(p, FACTORY.length + i); msg(p.name); openPanel('kit'); }); if (app.preset.name === p.name) b.classList.add('on'); r.appendChild(b); }); };
  list('BASSI E 808', 'BASS'); list('TRAP KEYS', 'KEYS');
  pbody.appendChild(el('p', 'note', 'I pad suonano il kit scelto; 808 e SUB sono intonati sulla tonalità impostata in alto. BEAT PRONTO fa partire un ritmo del kit ai BPM attuali, e ci suoni sopra. I bassi spostano da soli la tastiera nel registro grave. Sono tutti suoni originali, sintetizzati dal motore del V12.'));
}
function panelAdv() {
  $('#ptitle').textContent = 'ADVANCED · ' + app.preset.name;
  choice('OSCILLATORE', OSCS.map(o => OSC_LABEL[o]), OSC_LABEL[app.preset.osc], (_, i) => { app.preset.osc = OSCS[i]; dirty(); });
  const r1 = row(null); r1.classList.add('pgrid');
  paramKnob(r1, 'a', 'A', 'ATTACK', sec); paramKnob(r1, 'a', 'D', 'DECAY', sec); paramKnob(r1, 'a', 'S', 'SUSTAIN'); paramKnob(r1, 'a', 'R', 'RELEASE', sec);
  paramKnob(r1, 'a', 'res', 'RESONANCE'); paramKnob(r1, 'a', 'detune', 'DETUNE'); paramKnob(r1, 'a', 'vol', 'VOLUME'); paramKnob(r1, 'a', 'delay', 'DELAY'); paramKnob(r1, 'a', 'fb', 'FEEDBACK'); paramKnob(r1, 'a', 'stereo', 'STEREO'); paramKnob(r1, 'a', 'glide', 'GLIDE', sec);
  const r2 = row(null); r2.classList.add('pgrid');
  paramKnob(r2, 'x', 'sub', 'SUB OSC'); paramKnob(r2, 'x', 'env', 'ENV→FILT'); paramKnob(r2, 'x', 'fsus', 'F.SUSTAIN'); paramKnob(r2, 'x', 'lfo', 'LFO RATE', (v) => v.toFixed(2) + 'Hz'); paramKnob(r2, 'x', 'vowel', 'VOWEL', (v) => 'AEIOU'[Math.min(4, Math.round(v))]);
  paramKnob(r2, 'x', 'wt', 'WT POS'); paramKnob(r2, 'x', 'fmr', 'FM RATIO', (v) => v.toFixed(2)); paramKnob(r2, 'x', 'fmi', 'FM INDEX'); paramKnob(r2, 'x', 'grain', 'GRAIN'); paramKnob(r2, 'x', 'gspread', 'SPREAD'); paramKnob(r2, 'x', 'pdecay', 'PLUCK DEC', sec); paramKnob(r2, 'x', 'penv', 'PITCH ENV', (v) => v.toFixed(1) + 'st'); paramKnob(r2, 'x', 'bright', 'BRIGHT');
  choice('FILTRO', ['12 dB', '24 dB'], app.preset.x.slope === 24 ? '24 dB' : '12 dB', (_, i) => { app.preset.x.slope = i ? 24 : 12; dirty(); });
  choice('SUONO AUTO', ['ESPLICITO', 'MUSICALE'], ctl.explicit ? 'ESPLICITO' : 'MUSICALE', (_, i) => { ctl.explicit = i === 0; save(); });
  choice('POLIFONIA', [6, 8, 12], ctl.maxV, (v) => { ctl.maxV = v; save(); });
  pbody.appendChild(el('p', 'note', 'IDLE (sul deck) regola il volume del motore al minimo. MUSICALE sostituisce il rumore del motore con un drone intonato nella tonalità che segue i giri.'));
}
let seqPage = 0, seqFollow = false, seqDraw = null;
function seqPlayhead() {
  const len = transport.seq.steps.length, p = ((transport.step - 1) % len + len) % len, bar = Math.floor(p / 16);
  if (seqFollow && transport.running && bar !== seqPage && seqDraw) { seqPage = bar; seqDraw(); }
  for (const c of pbody.querySelectorAll('.seqgrid .c')) c.classList.toggle('play', +c.dataset.s === p && transport.running);
}
function panelSeq() {
  $('#ptitle').textContent = 'STEP SEQUENCER · ARP · LOOP';
  const T = transport, bar = el('div', 'prow'), grid = el('div', 'seqgrid'); pbody.appendChild(bar); pbody.appendChild(grid);
  if (seqPage >= T.seq.bars) seqPage = 0;
  const draw = () => {
    bar.innerHTML = ''; bar.appendChild(el('span', 'lbl', 'BATTUTA'));
    for (let b = 0; b < T.seq.bars; b++) { const x = btn(String(b + 1), () => { seqPage = b; draw(); }); if (b === seqPage) x.classList.add('on'); bar.appendChild(x); }
    const f = btn('SEGUI', () => { seqFollow = !seqFollow; draw(); }); if (seqFollow) f.classList.add('on'); bar.appendChild(f);
    grid.innerHTML = '';
    for (let deg = 11; deg >= -1; deg--) {
      grid.appendChild(el('span', 'rl', deg === -1 ? 'ACC' : noteName(degToNote(app.root, app.scale, deg, 3)).replace(/\d/, '')));
      for (let k = 0; k < 16; k++) {
        const s = seqPage * 16 + k, st = T.seq.steps[s], c = el('button', 'c' + (k % 4 === 0 ? ' beat' : '')); c.dataset.s = s;
        if (deg === -1) { if (st.acc) c.classList.add('acc'); c.onclick = () => { st.acc = !st.acc; draw(); }; }
        else { if (st.on && st.deg === deg) c.classList.add('on'); c.onclick = () => { if (st.on && st.deg === deg) st.on = false; else { st.on = true; st.deg = deg; } draw(); }; }
        grid.appendChild(c);
      }
    }
  };
  draw(); seqDraw = draw;
  choice('LUNGHEZZA (BATTUTE)', [1, 2, 4, 8], T.seq.bars, (v) => { T.setSeqBars(v); if (seqPage >= v) seqPage = 0; draw(); });
  row(null, btn('GENERA PATTERN', () => { T.seq.steps.forEach((st, i) => { st.on = i % 4 === 0 || Math.random() < .45; st.deg = [0, 0, 2, 4, 7, 4, 5, 9][Math.floor(Math.random() * 8)]; st.acc = i % 8 === 0; }); draw(); }), btn('PULISCI', () => { T.seq.steps.forEach(st => (st.on = false)); draw(); }), btn(T.seq.on ? 'SEQ ON' : 'SEQ OFF', () => $('#seqBtn').click()));
  choice('ARP MODO', ['up', 'down', 'updown', 'random'], T.arp.mode, (v) => (T.arp.mode = v));
  choice('ARP RATE', ['1/8', '1/16'], T.arp.rate === 2 ? '1/8' : '1/16', (_, i) => (T.arp.rate = i ? 4 : 2));
  choice('ARP OTTAVE', [1, 2, 3], T.arp.oct, (v) => (T.arp.oct = v));
  choice('LOOP BATTUTE', [1, 2, 4, 8], T.loop.bars, (v) => (T.loop.bars = v));
  pbody.appendChild(el('p', 'note', 'Le righe sono i gradi della scala attuale. La sequenza può durare 1, 2, 4 o 8 battute: scegli la battuta da modificare, oppure attiva SEGUI per vedere quella che sta suonando. Con SEQ attivo, premere un tasto traspone il pattern. LOOP registra ciò che suoni (dalla battuta successiva) e lo ripete; premi di nuovo per chiudere, una terza volta per cancellare.'));
}
function panelDrop() {
  $('#ptitle').textContent = 'DROP ENGINEERING';
  const C = transport.dropCfg;
  choice('BUILD (BATTUTE)', [2, 4, 8], C.bars, (v) => (C.bars = v));
  choice('RELEASE (BATTUTE)', [1, 2, 4], C.rel, (v) => (C.rel = v));
  choice('RILASCIO', RELEASES, C.release, (v) => (C.release = v));
  const rng = el('input'); rng.type = 'range'; rng.min = 0; rng.max = 100; rng.value = C.intensity * 100; rng.style.width = '260px'; rng.oninput = () => (C.intensity = rng.value / 100);
  row('INTENSITÀ', rng);
  choice('RUMORE AUTO', ['ESPLICITO', 'SOLO MUSICALE'], C.explicit ? 'ESPLICITO' : 'SOLO MUSICALE', (_, i) => (C.explicit = i === 0));
  choice('QUANTIZZA', ['ALLA BATTUTA', 'SUBITO'], C.quant ? 'ALLA BATTUTA' : 'SUBITO', (_, i) => (C.quant = i === 0));
  choice('AUTOMATICO', ['OFF', 'OGNI 16 BATTUTE IN HOT LAP'], C.auto ? 'OGNI 16 BATTUTE IN HOT LAP' : 'OFF', (_, i) => (C.auto = i === 1));
  choice('REGISTRA', ['NO', 'REGISTRA ED ESPORTA WAV'], C.rec ? 'REGISTRA ED ESPORTA WAV' : 'NO', (_, i) => (C.rec = i === 1));
  pbody.appendChild(el('p', 'note', `Sequenza: accensione → avviamento → accelerazione con cambi di marcia → turbo → limitatore → sospensione di un tempo → esplosione. Tonalità: ${NOTE_NAMES[app.root]} ${app.scale}, ${transport.bpm} BPM (modificabili in alto). Durante il DROP premi di nuovo il pulsante per annullare.`));
}
function panelDNA() {
  $('#ptitle').textContent = 'DNA · GENESIS';
  const dna = toDNA(app.preset);
  const code = el('div', 'dna', dna); pbody.appendChild(code);
  row(null, btn('COPIA DNA', async () => { try { await navigator.clipboard.writeText(dna); msg('DNA copiato'); } catch { msg('Copia non consentita: seleziona il testo a mano'); } }),
    btn('GENESIS ' + app.mode, () => { const p = genesis(app.mode); loadPreset(p, app.presetIdx); msg('GENESIS: ' + p.name); }),
    btn('VARIAZIONE', () => { const p = variation(app.preset, +vam.value / 100); loadPreset(p, app.presetIdx); msg('Variazione: ' + p.name); }));
  const vam = el('input'); vam.type = 'range'; vam.min = 5; vam.max = 60; vam.value = 25; vam.style.width = '200px'; row('QUANTITÀ VAR.', vam);
  const inp = el('input'); inp.placeholder = 'Incolla un codice V12-XXXX-…'; inp.style.flex = '1';
  row('IMPORTA DNA', inp, btn('CARICA', () => { try { const p = fromDNA(inp.value); loadPreset(p, app.presetIdx); msg('DNA caricato: ' + p.name); } catch (e) { msg(e.message); } }));
  const slotInfo = el('span', 'tiny', `A: ${slotA ? slotA.name : '—'}   B: ${slotB ? slotB.name : '—'}`);
  row('SLOT', btn('→ A', () => { slotA = clone(app.preset); openPanel('dna'); }), btn('→ B', () => { slotB = clone(app.preset); openPanel('dna'); }), slotInfo,
    btn('COMBINA A×B', () => { if (!slotA || !slotB) return msg('Riempi gli slot A e B'); loadPreset(combine(slotA, slotB), app.presetIdx); }));
  const mr = el('input'); mr.type = 'range'; mr.min = 0; mr.max = 100; mr.value = 50; mr.style.width = '260px';
  mr.oninput = () => { if (!slotA || !slotB) return; app.preset = morphPresets(slotA, slotB, mr.value / 100); for (const k in macros) macros[k].set(app.preset.m[k]); dirty(); };
  row('MORPH A↔B', mr);
  const nm = el('input'); nm.value = app.preset.name; nm.maxLength = 18;
  row('SALVA', nm, btn('SALVA NEL BANCO', () => { const p = sanitize({ ...app.preset, name: nm.value }); userBank.push(p); save(); loadPreset(p, BUILTIN.length + userBank.length - 1); msg('Salvato: ' + p.name); }),
    btn('ESPORTA .JSON', async () => { const s = await deliver('vittoria-v12-presets.json', JSON.stringify({ v12: 1, presets: [app.preset, ...userBank] }, null, 1), 'application/json'); msg(s); }));
  const fi = el('input'); fi.type = 'file'; fi.accept = '.json,application/json';
  fi.onchange = async () => { try { const j = JSON.parse(await fi.files[0].text()); const list = (j.presets || []).map(sanitize); userBank.push(...list); save(); msg(list.length + ' preset importati'); openPanel('dna'); } catch { msg('File non valido'); } };
  row('IMPORTA .JSON', fi);
  const ul = el('div', 'ulist'); pbody.appendChild(ul);
  userBank.forEach((p, i) => { const d = el('div'); d.appendChild(el('span', null, `${p.name} · ${p.mode}`)); d.appendChild(btn('CARICA', () => loadPreset(p, BUILTIN.length + i))); d.appendChild(btn('ELIMINA', () => { userBank.splice(i, 1); save(); openPanel('dna'); })); ul.appendChild(d); });
  if (!userBank.length) ul.appendChild(el('p', 'note', 'Nessun preset nel banco utente.'));
}
function panelSetup() {
  $('#ptitle').textContent = 'SETUP';
  const ms = el('span', 'note'); ms.id = 'midiSt';
  ms.textContent = midiOn ? 'MIDI collegato: ' + (app.midiNames || []).join(', ') : (app.midiErr || (audio.ready ? 'Nessun dispositivo MIDI rilevato' : 'Il MIDI si attiva con ENGINE START'));
  row('MIDI', ms);
  const fi = el('input'); fi.type = 'file'; fi.accept = 'audio/*';
  const root = el('select'); for (let n = 36; n <= 72; n++) { const o = el('option', null, noteName(n)); o.value = n; if (n === 60) o.selected = true; root.appendChild(o); }
  fi.onchange = async () => { if (!audio.ready) return msg('Accendi prima il motore'); try { const r = await audio.loadSample(fi.files[0], 440 * Math.pow(2, (+root.value - 69) / 12)); app.preset.osc = 'grain'; dirty(); msg(`Campione caricato (${r.secs.toFixed(1)} s) → oscillatore GRANULAR`); } catch { msg('Impossibile decodificare il file audio'); } };
  row('CAMPIONE AUTO', fi, el('span', 'lbl', 'NOTA RADICE'), root);
  pbody.appendChild(el('p', 'note', 'Carica una tua registrazione (minimo, accelerazione, scarico, turbina): diventa la sorgente della sintesi granulare e si suona intonata sulla tastiera.'));
  if (app.lastWav) row('ULTIMO WAV', btn('SALVA ' + app.lastWav.name, async () => msg(await deliver(app.lastWav.name, app.lastWav.wav, 'audio/wav'))));
  pbody.appendChild(el('p', 'note', 'TASTIERA: A W S E D F T G Y H U J K O L P = note · Z/X ottava · ↑/↓ marce · SPAZIO = NITRO · B = acceleratore a fondo · INVIO = DROP · ESC = KILL · C = CHORD · V = CRUISE · SHIFT = sustain. MIDI: note, CC1 acceleratore, CC64 sustain, CC74 FILTER, CC71 DRIVE, pitch bend ±2.'));
  if (audio.ready) pbody.appendChild(el('p', 'note', `Audio: ${audio.ctx.sampleRate} Hz · latenza base ${Math.round((audio.ctx.baseLatency || 0) * 1000)} ms · uscita ${Math.round((audio.ctx.outputLatency || 0) * 1000)} ms`));
  row(null, btn('RIPRISTINA DEFAULT', () => { try { localStorage.removeItem('v12.state'); } catch {} msg('Stato locale cancellato (il banco utente resta)'); }));
}

/* ============ STORAGE ============ */
function save() {
  try {
    localStorage.setItem('v12.user', JSON.stringify(userBank));
    localStorage.setItem('v12.state', JSON.stringify({ dna: toDNA(app.preset), idx: app.presetIdx, bpm: transport.bpm, root: app.root, scale: app.scale, explicit: ctl.explicit, maxV: ctl.maxV }));
  } catch { }
}
function restore() {
  try {
    userBank = (JSON.parse(localStorage.getItem('v12.user') || '[]') || []).map(sanitize);
    const s = JSON.parse(localStorage.getItem('v12.state') || 'null');
    if (s) {
      const p = fromDNA(s.dna); app.mode = p.mode; setMode(p.mode, false); loadPreset(p, s.idx || 0);
      setBPM(s.bpm || 140); app.root = s.root ?? 9; app.scale = SCALE_NAMES.includes(s.scale) ? s.scale : 'MAJOR'; ctl.explicit = s.explicit !== false; ctl.maxV = s.maxV || 12;
      return true;
    }
  } catch { }
  return false;
}
let firstRun = true; try { firstRun = !localStorage.getItem('v12.state'); } catch { }
if (!restore()) { setMode('GLO', false); loadPreset(FACTORY[0], 0); app.scale = 'MAJOR'; setBPM(140); }
if (firstRun && matchMedia('(pointer:coarse)').matches) ctl.maxV = 8;
refreshDisplays(); updateTransportUI(); setDriveMode(0); msg('Premi ENGINE START');
initDownloads();
window.V12 = { app, ctl, sim, audio, get transport() { return transport; }, pressNote, releaseNote, kill };

// installed-app support: offline cache (only when served from a real site, not inside a frame)
if ('serviceWorker' in navigator && window.self === window.top) navigator.serviceWorker.register('sw.js').catch(() => {});
