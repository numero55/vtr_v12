#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""CHOP: six short "records" that never existed, played by this script (no sample of anyone's music), in A minor.
Eight chops each -> firmware/gen/chops.h, 20 kHz, 8-bit mu-law. With an argument: also WAVs to listen to, in that folder."""
import sys
from pathlib import Path
import numpy as np
from scipy.signal import butter, sosfilt, lfilter, resample_poly
SR, OUT = 40000, 20000
rng = np.random.default_rng(5)
hz = lambda n: 440 * 2 ** ((np.asarray(n, float) - 69) / 12)
def filt(x, kind, f, o=2): return sosfilt(butter(o, np.asarray(f) / (SR / 2), kind, output="sos"), x)
def env(n, a, d, s=0.0, r=.02):
    t = np.arange(n) / SR
    e = np.minimum(1, t / a) * (s + (1 - s) * np.exp(-np.maximum(0, t - a) / d))
    k = int(r * SR); e[-k:] *= np.linspace(1, 0, k); return e
def saw(f):                                    # f: an array, Hz; band-limited enough at 40 kHz with this blep
    dt = f / SR; p = (np.cumsum(dt) + rng.random()) % 1; y = 2 * p - 1
    a = p < dt; t = p[a] / dt[a]; y[a] -= 2 * t - t * t - 1
    b = p > 1 - dt; t = (p[b] - 1) / dt[b]; y[b] -= t * t + 2 * t + 1
    return y
VOW = dict(a=(780, 1200, 2750, 3500), o=(470, 850, 2650, 3400), e=(480, 1850, 2600, 3500), i=(310, 2250, 3000, 3600), u=(340, 760, 2500, 3300))
def reson(x, f, bw):
    r = np.exp(-np.pi * bw / SR); return lfilter([1 - r], [1, -2 * r * np.cos(2 * np.pi * f / SR), r * r], x) * (1 - r) * 30
def voice(note, dur, v0, v1, slide=0, br=.05, up=1.0, singers=1):
    """a sung note from vowel v0 to v1, scooped up by `slide` semitones"""
    n = int(dur * SR); t = np.arange(n) / SR; y = np.zeros(n)
    for _ in range(singers):
        vib = np.minimum(1, t / .25) * np.sin(2 * np.pi * (5.3 + rng.normal(0, .3)) * t + rng.random() * 6) * .28
        drift = np.interp(t, np.linspace(0, dur, 9), rng.normal(0, .07, 9))
        f = hz(note + vib + drift + rng.normal(0, .06) - slide * np.exp(-t / .05))
        g = filt(saw(f), "low", 5200, 1) + rng.normal(0, br, n) * (1 + .5 * saw(f))
        a, b = VOW[v0], VOW[v1]; m = np.clip(t / (dur * .6), 0, 1); s = np.zeros(n)
        for k in range(4):
            w = (1, .85, .7, .45)[k]
            s += w * ((1 - m) * reson(g, a[k] * up, 80 + 40 * k) + m * reson(g, b[k] * up, 80 + 40 * k))
        y += s * env(n, .018 + rng.random() * .012, .9, .55, .05)
    return y / singers ** .5
def rhodes(note, dur, vel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR; f = hz(note)
    y = np.sin(2 * np.pi * f * t + (1.5 * vel * np.exp(-t / .35) + .25) * np.sin(2 * np.pi * f * t)) + .35 * vel * np.exp(-t / .06) * np.sin(2 * np.pi * f * 7.02 * t)
    return y * env(n, .002, .9) * (1 + .18 * np.sin(2 * np.pi * 5 * t))
def section(note, dur, a, cut, det=.09, k=5, bright=0):
    n = int(dur * SR); t = np.arange(n) / SR; y = np.zeros(n)
    for _ in range(k):
        y += saw(hz(note + rng.normal(0, det) + .12 * np.minimum(1, t / .2) * np.sin(2 * np.pi * (5.5 + rng.random()) * t + rng.random() * 6)))
    e = env(n, a, .5, .55, .04); y = filt(y, "low", cut)
    if bright: y = y * (1 - .5) + .9 * filt(y, "high", 900) * np.exp(-t / .16)
    return y * e / k ** .5
def pluck(note, dur, br=.55):
    n = int(dur * SR); p = SR / hz(note); N = int(p); fr = p - N
    x = np.zeros(n); x[:N] = filt(rng.uniform(-1, 1, N), "low", 6500, 1)
    a = np.zeros(N + 3); a[0] = 1; g = .994; a[N] -= g * br * (1 - fr); a[N + 1] -= g * (br * fr + (1 - br) * (1 - fr)); a[N + 2] -= g * (1 - br) * fr
    return lfilter([1], a, x) * env(n, .001, .5)
def room(x, amt, dec=.35):
    n = int(dec * 2 * SR); ir = rng.normal(0, 1, n) * np.exp(-np.arange(n) / SR / (dec / 3)); ir = filt(ir, "low", 4500, 1); ir[: int(.008 * SR)] = 0
    L = len(x) + n; w = np.fft.irfft(np.fft.rfft(x, L) * np.fft.rfft(ir, L), L)[: len(x)]
    return x + amt * w / (np.abs(w).max() + 1e-9) * np.abs(x).max()
def record(parts, total, lo=90, hi=7000, sat=1.6, dust=1.0, rm=.3):
    """mixed, a small room, tape, a worn pressing"""
    n = int(total * SR); x = np.zeros(n)
    for at, y, g in parts:
        i = int(at * SR); y = y[: n - i]; x[i:i + len(y)] += g * y
    x /= np.abs(x).max(); x = room(x, rm)
    e = np.sqrt(filt(x * x, "low", 12, 1).clip(1e-5)); x = x / (e + .4)                    # glued by a compressor
    wow = np.cumsum(1 + .0012 * np.sin(2 * np.pi * 1.1 * np.arange(n) / SR)); x = np.interp(wow, np.arange(n), x)
    x = np.tanh(sat * x / np.abs(x).max() * 1.4)
    x = filt(filt(x, "high", lo), "low", hi)
    c = np.zeros(n); k = rng.integers(0, n, int(26 * total * dust)); c[k] = rng.normal(0, .12, len(k)); x += filt(c, "band", (900, 6000), 1) * 2 + rng.normal(0, .0022 * dust, n)
    x[-600:] *= np.linspace(1, 0, 600)
    return x / np.abs(x).max() * .97
def chord(fn, at, notes, dur, g=1.0, strum=0.0, **k): return [(at + strum * i, fn(n, dur, **k), g / len(notes) ** .5) for i, n in enumerate(notes)]
def times(d): return list(np.concatenate([[0], np.cumsum(d)[:-1]])), float(np.sum(d))
def slots(T, L): return [b - a + .025 for a, b in zip(T, T[1:] + [L])]    # each hit makes way for the next
SETS = []
# 0 soul: a trio of singers over a soft organ-like bed
T, L = times([.30, .15, .20, .30, .15, .20, .20, .30])
C = [((69, 72, 76), "o", "a"), ((71, 74, 79), "a", "a"), ((72, 76, 81), "u", "e"), ((69, 72, 77), "o", "o"), ((74, 77, 81), "a", "e"), ((72, 76, 79), "u", "a"), ((71, 76, 80), "e", "a"), ((69, 76, 81), "a", "o")]
p = []
for t, (c, a, b), d in zip(T, C, slots(T, L)): p += chord(voice, t, c, d, slide=1.5, v0=a, v1=b, singers=2, up=1.08) + [(t, rhodes(c[0] - 24, d), .5)]
SETS.append(("soul", record(p, L), T))
# 1 keys: electric piano, ninths
T, L = times([.25, .15, .25, .15, .25, .15, .20, .30])
C = [(57, 60, 64, 67, 71), (72, 76), (53, 60, 64, 67, 69), (71, 74), (50, 60, 64, 65, 69), (76, 79), (52, 62, 68, 71, 79), (57, 60, 64, 71, 74)]
p = []
for t, c, d in zip(T, C, slots(T, L)): p += chord(rhodes, t, c, d, vel=1.1 if len(c) < 3 else .8, strum=.006)
SETS.append(("keys", record(p, L, hi=5200, dust=1.6), T))
# 2 strings: a section with runs up to the chords
T, L = times([.35, .10, .10, .10, .30, .20, .15, .35])
C = [(57, 64, 69, 72, 76), (77,), (79,), (81,), (62, 65, 69, 74, 81), (64, 68, 71, 76), (83, 84), (57, 64, 72, 76, 84)]
p = []
for t, c, d in zip(T, C, slots(T, L)): p += chord(section, t, c, d, a=.022, cut=5200)
SETS.append(("strings", record(p, L, lo=140, hi=7500), T))
# 3 brass: stabs, a fall, a shake
T, L = times([.20, .15, .30, .15, .20, .15, .20, .30])
C = [(57, 64, 67, 72, 76), (60, 64, 69), (53, 60, 65, 69, 72, 76), (62, 65, 69), (55, 62, 65, 71, 74), (64, 67, 72), (56, 62, 68, 71, 76), (57, 64, 69, 76, 81)]
p = []
for t, c, d in zip(T, C, slots(T, L)): p += chord(section, t, c, d - .04, a=.008, cut=3600, det=.05, k=2, bright=1)
SETS.append(("brass", record(p, L, lo=120, hi=6500, sat=2.2, rm=.22), T))
# 4 vox: one voice, cut syllables
T, L = times([.20, .15, .20, .15, .20, .15, .20, .35])
C = [(76, "a", "i", 2), (79, "o", "o", 1), (81, "e", "a", 3), (76, "u", "a", 1), (74, "a", "o", 2), (72, "i", "e", 1), (76, "o", "u", 2), (69, "a", "a", 4)]
p = []
for t, (c, a, b, s), d in zip(T, C, slots(T, L)):
    n = int(.03 * SR); k = filt(rng.normal(0, 1, n), "high", 3000) * np.linspace(1, 0, n) ** 2      # a consonant
    p += [(t, voice(c, d, a, b, slide=s, br=.08, up=1.14), 1.0), (t, voice(c + 12, d, a, b, slide=s, br=.2, up=1.2), .16), (t, k, .12)]
SETS.append(("vox", record(p, L, lo=170, hi=8500, dust=.5, rm=.2), T))
# 5 guitar: muted scratches and double stops
T, L = times([.25, .12, .13, .25, .12, .13, .25, .30])
C = [(57, 64, 67, 72), (72, 76), (74, 77), (60, 64, 69, 74), (76, 79), (69, 72), (52, 62, 68, 74), (57, 64, 72, 76)]
p = []
for t, c, d in zip(T, C, slots(T, L)):
    p += chord(pluck, t, c, d, strum=.009)
    n = int(.018 * SR); p.append((t - .0 if t else 0, filt(rng.normal(0, 1, n), "band", (1500, 5000)) * np.linspace(1, 0, n), .15))
g = record(p, L, lo=130, hi=7000, sat=2.0, rm=.15)
SETS.append(("guitar", g, T))
o = ["/* generated by tools/gen_chops.py: do not edit. Every sound in it was synthesized there */", "#pragma once", f"#define NCHOP {len(SETS)}u"]
data, meta = [], []
for name, x, T in SETS:
    y = resample_poly(x, OUT, SR); y = y / np.abs(y).max() * .97
    at = []
    for t in T:                                # start on the attack's nearest zero crossing
        i = int(t * OUT); w = y[i:i + 60]; z = np.where(np.diff(np.signbit(w)))[0]; at.append(i + (int(z[0]) + 1 if len(z) and i else 0))
    m = np.sign(y) * np.log1p(255 * np.abs(y)) / np.log(256)
    q = np.clip(np.round(m * 127), -127, 127).astype(int)
    meta.append((len(data), len(q), at)); data += q.tolist()
    if len(sys.argv) > 1:
        import wave
        with wave.open(str(Path(sys.argv[1]) / f"{name}.wav"), "wb") as f: f.setnchannels(1); f.setsampwidth(2); f.setframerate(OUT); f.writeframes((y * 32000).astype("<i2").tobytes())
    print(f"{name:8} {len(q) / OUT:.2f} s  rms {20 * np.log10(np.sqrt((y ** 2).mean())):.1f} dB")
o.append(f"static const int8_t CHOP_D[{len(data)}] = {{" + ",".join(map(str, data)) + "};")
o.append("static const struct { uint32_t at, n; uint16_t s[8]; } CHOP[NCHOP] = {" + ",".join("{%d,%d,{%s}}" % (a, n, ",".join(map(str, s))) for a, n, s in meta) + "};")
mu = [int(round(np.sign(i) * (256 ** (abs(i) / 127) - 1) / 255 * 32767)) for i in range(-127, 128)]
o.append("static const int16_t CHOP_MU[255] = {" + ",".join(map(str, mu)) + "};")
Path(__file__).resolve().parent.parent.joinpath("firmware/gen/chops.h").write_text("\n".join(o) + "\n")
print("chops.h", len(data), "bytes of flash")
