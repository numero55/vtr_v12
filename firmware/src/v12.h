/* SPDX-License-Identifier: GPL-3.0-only */
/* The engine of VITTORIA V12, Racing Synthesizer (js/dsp/engine-worklet.js), in integers: per voice an oscillator
 * (supersaw, pulse, FM, additive, wavetable, pluck, granular) + sub + gear, the COMBUSTION of an engine's cylinders,
 * the ASCENSION formant choir, a 12 / 24 dB filter; then drive, chorus, ping-pong echo, hall.
 * Runs in the audio ISR. Audio 1.0 = 2^20 in the voices, 2^14 after the drive; pitches are MIDI notes in Q12. */
#include "v12_tables.h"
#include "chops.h"
#define XV 6u
#include "sound_shape.h"
#define ONE 1048576
static volatile uint32_t x_thr, x_morph = 50, x_gear = 1, x_drv = 50;   /* 0..100: THROTTLE; MORPH, DRIVE: 50 = as the preset has it; gear 1..6 */
typedef struct { int32_t c1, c2, lp, bp; } svf_t;
typedef struct { int32_t a1, a2, a3, k; } co_t;    /* Q30, Q30, Q30; k = 1/Q in Q12 */
typedef struct {
    uint32_t p0, p1, p2, ps, pg, pm, pc, pw, inc, togo_j, age;
    int32_t togo, cenv, fmfb, cur, pe, vol0;
    int32_t env, fenv;                             /* Q30 */
    uint32_t pa[12];
    svf_t body, exh, met, f1, f2;
    co_t cb, ce, cm, cf, cf2;
    struct { uint32_t on, pos, ph, len; } gr[4];
    int32_t gt, kslp, exc;
    uint32_t c_pos, c_end, c_rate, c_n, c_len, c_stut, c_from; uint8_t c_rev;
    uint32_t ksw, ksn, ksf, ksfb;
    uint8_t on, gate, note, vel, st, fst, pi, quick;
} xv_t;
static xv_t xv[XV];
static int16_t x_ks[XV][4096] __attribute__((section(".pool")));
static uint32_t x_max = XV, x_ease;                /* voices allowed: fewer while the chip runs late (x_guard) */
static volatile uint32_t x_load;                   /* the audio ISR, % of its time (GLOBAL shows it) */
static uint32_t x_p, x_age, x_noise = 22222, x_lfoph, x_tick;
static int32_t x_lfo, x_sh, x_last, x_thrs, x_mors, x_drvs;   /* slewed, Q12 of 0..1 (drive: 0..100 Q8) */
static co_t x_cfo[3];                              /* the formants: one choir for all voices (linear filters: before or after
                                                    * the voices are summed is the same, and it saves 18 filters a frame) */
static svf_t x_fo[2][3];
static int32_t x_dc[4];

/* CHOP (oscillator 7): eight chops of a record on the keys. From F3 up: white keys the chops, then the same an octave
 * up the keyboard pitched +5; black keys the chops backwards, the last three stuttering. x_cut: 0 a chop plays on, 100: 40 ms */
static volatile uint32_t x_cut, x_pitch = 12;      /* x_pitch: 12 = as it is, 0..24 semitones */
static volatile int32_t x_shift;                   /* the panel's octave, taken back out of the note */
#define CHOP_ON() (V12_PATCH[x_p].osc == 7u)
static inline int32_t mq30(int32_t a, int32_t b) { return (int32_t)(((int64_t)a * b) >> 30); }
static inline int32_t nz15(void) { x_noise = x_noise * 1664525u + 1013904223u; return (int32_t)x_noise >> 16; }
static inline int32_t sin15(uint32_t ph)           /* interpolated */
{
    int32_t a = V_SIN[ph >> 20], b = V_SIN[((ph >> 20) + 1u) & 4095u];
    return a + (((b - a) * (int32_t)((ph >> 12) & 255u)) >> 8);
}
static inline int32_t tanh15(int32_t x)            /* x: Q14 -> Q15 */
{
    int32_t n = x < 0, k;
    if (n) x = -x;
    if (x > 131071) x = 131071;
    k = x >> 8;
    k = V_TANH[k] + (((V_TANH[k + 1] - V_TANH[k]) * (x & 255)) >> 8);
    return n ? -k : k;
}
static void svf_set(co_t *c, int32_t note, int32_t k)   /* note Q12, k = 1/Q Q12 */
{
    uint32_t i, g, den, x, p;
    if (note < 0) note = 0;
    if (note > 135 << 12) note = 135 << 12;
    i = (uint32_t)note >> 12;
    g = V12_TAN[i] + (uint32_t)(((uint64_t)(V12_TAN[i + 1u] - V12_TAN[i]) * ((uint32_t)note & 4095u)) >> 12);
    den = (1u << 24) + (uint32_t)(((uint64_t)g * (g + ((uint32_t)k << 12))) >> 24);      /* 1 + g (g + k), Q24 */
    x = (0x80000000u / (den >> 10)) << 13;                                               /* 1 / den, Q30: a guess ... */
    p = (uint32_t)(((uint64_t)den * x) >> 24);
    x = (uint32_t)(((uint64_t)x * (0x80000000u - p)) >> 30);                              /* ... and one Newton step */
    c->a1 = (int32_t)x;
    x = (uint32_t)(((uint64_t)x * g) >> 24);
    c->a2 = (int32_t)x;
    c->a3 = (int32_t)(((uint64_t)x * g) >> 24);
    c->k = k;
}
static inline void svf_tick(svf_t *s, const co_t *c, int32_t v0)
{
    int32_t v3 = v0 - s->c2, v1, v2;
    v1 = (int32_t)(((int64_t)c->a1 * s->c1 + (int64_t)c->a2 * v3) >> 30);
    v2 = s->c2 + (int32_t)(((int64_t)c->a2 * s->c1 + (int64_t)c->a3 * v3) >> 30);
    s->c1 = 2 * v1 - s->c1; s->c2 = 2 * v2 - s->c2;
    s->lp = v2; s->bp = v1;
}
#define NBP(s, c) ((int32_t)(((int64_t)(s).bp * (c).k) >> 12))
static inline int32_t saw20(uint32_t ph, uint32_t dt, uint32_t dq)   /* band-limited saw, 1.0 = 2^20; dq = dt >> 15 */
{
    int32_t s = (int32_t)(ph ^ 0x80000000u) >> 11, t;
    if (ph < dt) { t = (int32_t)(ph / dq); if (t > 32768) t = 32768; s -= (2 * t - ((t * (t >> 1)) >> 14) - 32768) * 32; }
    else if (ph > 0u - dt) { t = (int32_t)((0u - ph) / dq); if (t > 32768) t = 32768; s -= (((t * (t >> 1)) >> 14) - 2 * t + 32768) * 32; }
    return s;
}

static void x_on(uint32_t note, uint32_t vel)
{
    const v12_patch_t *p = &V12_PATCH[x_p];
    uint32_t i, k = 0, best = 0xFFFFFFFFu;
    xv_t *v;
    for (i = 0; i < x_max; i++) {
        uint32_t s = xv[i].on && xv[i].gate && xv[i].note == note ? 0u : !xv[i].on ? 1u : (xv[i].gate ? 0x80000000u : 2u) + (xv[i].age & 0x3FFFFFFFu);
        if (s < best) { best = s; k = i; }
    }
    v = &xv[k];
    m_last = note;
    if (!v->on) {
        uint8_t *b = (uint8_t *)v;
        for (i = 0; i < sizeof *v; i++) b[i] = 0;
        v->p1 = 0x54000000u; v->p2 = 0xA8000000u;
    }
    v->cur = p->glide && x_last ? x_last : (int32_t)note << 12;
    x_last = (int32_t)note << 12;
    v->note = (uint8_t)note; v->vel = (uint8_t)(vel > 113u ? 127u : vel + 14u);
    v->st = v->fst = 1; v->gate = v->on = 1; v->quick = 0; v->age = ++x_age; v->pe = 1 << 30;
    v->gt = 0; v->kslp = 0; v->ksn = 0;
    if (CHOP_ON()) {
        static const uint8_t WH[12] = {0, 8, 1, 9, 2, 10, 3, 4, 11, 5, 12, 6};    /* F F# G G# A A# B C C# D D# E: white 0..6, black 8..12 */
        int32_t rel = (int32_t)note - 53 - x_shift, oc = 0, st;
        uint32_t w, c, q = clk_ext_quarter ? clk_ext_quarter : 60u * FS / (clk_tempo ? clk_tempo : 120u);
        while (rel < 0) rel += 24;
        while (rel >= 27) rel -= 24;
        while (rel >= 12) { rel -= 12; oc++; }
        w = WH[rel];
        st = (int32_t)p->fmr - 24 + (int32_t)x_pitch - 12 + x_shift;
        v->c_rev = 0; v->c_stut = 0;
        if (w < 8u) { c = w + 7u * (uint32_t)oc; if (c >= 8u) st += 5; c &= 7u; }
        else { c = w - 8u + 5u * (uint32_t)oc; if (c < 8u) v->c_rev = 1; else { v->c_stut = q / 8u; c = (c - 8u) * 3u & 7u; } }
        if (x_gear > 1u && !v->c_rev && !v->c_stut) { static const uint8_t RO[7] = {1, 1, 2, 3, 4, 6, 8}; v->c_stut = q / RO[x_gear > 6u ? 6u : x_gear]; }   /* ROLL */
        v->c_from = CHOP[p->wtf].s[c];
        v->c_end = CHOP[p->wtf].n;
        v->c_pos = v->c_rev ? (c < 7u ? CHOP[p->wtf].s[c + 1u] : v->c_end) - 4u : v->c_from;
        v->c_pos <<= 12;
        v->c_rate = (uint32_t)(((uint64_t)pitch_q16(st * 4096) * 1858u) >> 16);                                                    /* 20000 / 44100 */
        if (!v->c_rate) v->c_rate = 1;
        v->c_n = 0;
        v->c_len = x_cut ? 1764u + (100u - x_cut) * 220u : 0xFFFFFFFFu;
        for (i = 0; i < XV; i++) if (i != k && xv[i].on) { xv[i].gate = 0; xv[i].st = xv[i].fst = 4; xv[i].quick = 1; }   /* one chop at a time, as on the machines */
        v->env = 0;
    }
}
static void x_off(uint32_t note)
{
    uint32_t i;
    for (i = 0; i < XV; i++) if (xv[i].on && xv[i].gate && xv[i].note == note) { xv[i].gate = 0; xv[i].st = xv[i].fst = 4; }
}
static void x_silence(void)
{
    uint32_t i;
    for (i = 0; i < XV; i++) if (xv[i].on) { xv[i].gate = 0; xv[i].st = xv[i].fst = 4; xv[i].quick = 1; }
}

typedef struct { int32_t c, h, a, gear, sub, base, fmi, fk, wt, vib, motion, gearst; uint32_t osc, ainc, dk, rk, fdk, sus, fsus; } xg_t;   /* this block, for all voices */

static void x_voice(xv_t *v, const xg_t *g, int32_t *L, int32_t *R, uint32_t vi, int32_t bend)
{
    const v12_patch_t *p = &V12_PATCH[x_p];
    const v12_eng_t *e = &V12_ENG[p->eng];
    static int32_t buf[CB];
    int32_t rk = v->quick ? 1010000000 : (int32_t)g->rk, note, n, e0 = v->env, e1, pan, pl, pr, w[12];
    uint32_t s, k, inc, dq, i1, i2, q1, q2, gi, doc = g->c > 60, cyc = 0;
    /* envelopes */
    if (v->st == 1u) { uint32_t x = (uint32_t)v->env + g->ainc; if (x >= 1u << 30) { x = 1u << 30; v->st = 2; } v->env = (int32_t)x; }
    else if (v->st == 2u) v->env = (int32_t)g->sus + mq30(v->env - (int32_t)g->sus, (int32_t)g->dk);
    else if (v->st == 4u) { v->env = mq30(v->env, rk); if (v->env < 322000) { v->on = 0; return; } }
    if (v->fst == 1u) { uint32_t x = (uint32_t)v->fenv + g->ainc + g->ainc / 2u; if (x >= 1u << 30) { x = 1u << 30; v->fst = 2; } v->fenv = (int32_t)x; }
    else if (v->fst == 2u) v->fenv = (int32_t)g->fsus + mq30(v->fenv - (int32_t)g->fsus, (int32_t)g->fdk);
    else v->fenv = mq30(v->fenv, rk);
    if (v->st == 2u && !g->sus && v->env < 322000) { v->on = 0; v->gate = 0; return; }   /* (a pluck that has died out) */
    e1 = v->env;
    /* pitch */
    n = (int32_t)v->note << 12;
    if (p->glide) v->cur += (int32_t)(((int64_t)(n - v->cur) * p->glide) >> 15); else v->cur = n;
    v->pe = mq30(v->pe, 1046291000);                                     /* 28 ms */
    if (p->osc == 7u) v->cur = 60 << 12;
    note = v->cur + bend + g->vib + mq30(p->penv, v->pe);
    inc = pitch_q16(note - (69 << 12));
    { uint64_t x = ((uint64_t)INC_A4 * inc) >> 16; inc = x > 0x70000000u ? 0x70000000u : (uint32_t)x; }
    v->inc = inc;
    dq = (inc >> 15) + 1u;
    i1 = inc + (uint32_t)(((uint64_t)inc * p->det) >> 20); i2 = inc - (uint32_t)(((uint64_t)inc * p->det) >> 20);
    q1 = (i1 >> 15) + 1u; q2 = (i2 >> 15) + 1u;
    if (m_note == 255u || vi == 0u) m_note = v->note;
    /* filters */
    n = g->base + mq30(p->env, v->fenv) + (note - (60 << 12)) / 2;
    svf_set(&v->cf, n, g->fk);
    if (p->slope == 24u) svf_set(&v->cf2, n, g->fk * 5 / 3 > 13653 ? 13653 : g->fk * 5 / 3);
    if (doc && e->n && ((x_tick + vi) & 1u || !v->cb.a1)) {              /* (these only follow the pitch: every other block) */
        int32_t rq = (int32_t)(((uint32_t)e->resq * (2458u + p->comb)) >> 12) * 4;
        svf_set(&v->cb, note + e->body, 2048);
        svf_set(&v->ce, note + e->res, (1 << 24) / rq);
        svf_set(&v->cm, note + e->met, 171);
    }
    /* HARMONIC */
    switch (g->osc) {
    case 0: {
        uint32_t a = v->p0, b = v->p1, c = v->p2;
        for (s = 0; s < CB; s++) {
            a += inc; b += i1; c += i2;
            buf[s] = ((saw20(a, inc, dq) + (saw20(b, i1, q1) + saw20(c, i2, q2)) / 4 * 3) >> 5) * 13763 >> 10;
        }
        v->p0 = a; v->p1 = b; v->p2 = c;
        break;
    }
    case 1: {
        int32_t pw = 2048 + ((x_lfo * g->motion >> 12) * 1638 >> 12);
        uint32_t a = v->p0, b = v->p1, off;
        if (pw < 328) pw = 328;
        if (pw > 3768) pw = 3768;
        off = (uint32_t)pw << 20;
        for (s = 0; s < CB; s++) {
            a += inc; b += i1;
            buf[s] = (saw20(a, inc, dq) - saw20(a + off, inc, dq)) / 2 + saw20(b, i1, q1) / 4;
        }
        v->p0 = a; v->p1 = b;
        break;
    }
    case 2: {
        uint32_t mi = (uint32_t)(((uint64_t)inc * p->fmr) >> 16), a = v->pc, b = v->pm;
        int32_t I = (int32_t)(((int64_t)g->fmi * (1024 + 3 * (v->fenv >> 20))) >> 12), fb = v->fmfb;   /* Q12 */
        for (s = 0; s < CB; s++) {
            a += inc; b += mi;
            fb = sin15(b + (uint32_t)fb * 19661u);                       /* .15 of a cycle */
            buf[s] = sin15(a + (uint32_t)((fb * (I >> 2)) >> 8) * 16384u) * 26;   /* I / 2 cycles; 0.8 */
        }
        v->pc = a; v->pm = b; v->fmfb = fb;
        break;
    }
    case 3:
        for (s = 0; s < CB; s++) buf[s] = 0;
        for (k = 0; k < e->na; k++) {
            uint64_t d = ((uint64_t)inc * e->r[k]) >> 16;
            uint32_t a = v->pa[k], di = (uint32_t)d;
            if (d > 0x73333333u) continue;
            w[k] = e->w[k];
            if (k > 2u) {                                                 /* the upper harmonics breathe with MOTION */
                int32_t m = V_SIN[((v->ps >> 31) + (x_tick * 1u + v->age * 977u) * 9u / 10u + k * 860u) & 4095u];
                w[k] = w[k] * (4096 - g->motion / 2 + ((m * (g->motion / 2)) >> 15)) >> 12;
            }
            for (s = 0; s < CB; s++) { a += di; buf[s] += (V_SIN[a >> 20] * w[k]) >> 7; }
            v->pa[k] = a;
        }
        break;
    case 4: {
        static const uint8_t F[5] = {0, 0, 1, 2, 3};
        uint32_t fr = (uint32_t)g->wt >> 12, a = v->p0, b = v->p1, x = (uint32_t)g->wt & 4095u;
        const int16_t *A = V12_WT + 1024u * (fr == 1u ? 4u + p->wtf : F[fr]), *B = V12_WT + 1024u * (fr + 1u == 1u ? 4u + p->wtf : F[fr + 1u]);
        int32_t det = (int32_t)(((uint64_t)p->det * 4096u / 1u) >> 20);  /* detune * .0145, Q12 */
        det = det * 69 * 35 / 100;                                       /* detune * .35 */
        for (s = 0; s < CB; s++) {
            uint32_t i, j, f;
            int32_t ya, yb;
            a += inc; b += i1;
            i = a >> 22; j = (i + 1u) & 1023u; f = a >> 14 & 255u;
            ya = A[i] + (((A[j] - A[i]) * (int32_t)f) >> 8);
            yb = B[i] + (((B[j] - B[i]) * (int32_t)f) >> 8);
            ya += ((yb - ya) * (int32_t)(x >> 1)) >> 11;
            buf[s] = ya * 51 + ((A[b >> 22] * det) >> 6);
        }
        v->p0 = a; v->p1 = b;
        break;
    }
    case 5: {
        int16_t *ks = x_ks[vi];
        uint32_t len = (0xFFFFFFFFu / (inc >> 8)), f, y;                  /* the period, Q8 */
        int32_t br = p->bright * 8;
        if (len > 4000u << 8) len = 4000u << 8;
        if (len < 512u) len = 512;
        if (!v->ksn) {                                                    /* struck: a period of noise */
            v->ksn = 1; v->ksw = 0; v->exc = (int32_t)(len >> 8);
            for (k = 4096u - (len >> 8) - 2u; k < 4096u; k++) ks[k] = 0;
        }
        f = (uint32_t)(((uint64_t)inc * 705600u) >> 32) + 1u;             /* Hz, Q4 */
        y = (p->ksk / f) << 12;                                           /* 6.9 / (decay f), Q30 */
        y = (1u << 30) - y + (uint32_t)(((uint64_t)y * y) >> 31);
        for (s = 0; s < CB; s++) {
            uint32_t rp = (v->ksw << 8) + (4096u << 8) - len, ri = rp >> 8;
            int32_t a = ks[ri & 4095u], b = ks[(ri + 1u) & 4095u], o, in = 0;
            o = (a << 4) + (((b - a) * (int32_t)(rp & 255u)) >> 4);       /* Q18 */
            v->kslp += (int32_t)(((int64_t)(o - v->kslp) * br) >> 15);
            if (v->exc > 0) { v->exc--; in = (nz15() * v->vel >> 7) * 7; }
            a = (in + mq30(v->kslp, (int32_t)y) + 8) >> 4;
            ks[v->ksw] = (int16_t)sat16(a);
            v->ksw = (v->ksw + 1u) & 4095u;
            buf[s] = o * 4 + o / 2;
        }
        break;
    }
    case 7: {
        const int8_t *d = CHOP_D + CHOP[p->wtf].at;
        uint32_t rate = (uint32_t)(((uint64_t)v->c_rate * pitch_q16(bend)) >> 16), end = v->c_end - 2u;
        for (s = 0; s < CB; s++) {
            uint32_t i = v->c_pos >> 12;
            int32_t a;
            if (i >= end || (v->c_rev && i <= v->c_from) || v->c_n >= v->c_len) { buf[s] = 0; if (!v->quick) { v->gate = 0; v->st = v->fst = 4; v->quick = 1; } continue; }
            a = CHOP_MU[d[i] + 127];
            a += ((CHOP_MU[d[i + 1u] + 127] - a) * (int32_t)(v->c_pos >> 4 & 255u)) >> 8;
            if (v->c_n < 64u) a = a * (int32_t)v->c_n >> 6;               /* no click where the knife went in */
            if (end - i < 64u) a = a * (int32_t)(end - i) >> 6;
            if (v->c_rev && i - v->c_from < 64u) a = a * (int32_t)(i - v->c_from) >> 6;
            if (v->c_len - v->c_n < 128u) a = a * (int32_t)(v->c_len - v->c_n) >> 7;
            if (v->c_stut) { uint32_t m = v->c_n % v->c_stut, z = v->c_stut - m; if (m < 48u) a = a * (int32_t)m / 48; if (z < 96u) a = a * (int32_t)z / 96; }
            buf[s] = a * 32;
            v->c_n++;
            if (v->c_stut && v->c_n % v->c_stut == 0u) v->c_pos = v->c_from << 12;
            else if (v->c_rev) v->c_pos -= rate; else v->c_pos += rate;
        }
        break;
    }
    default: {
        uint32_t rate = (uint32_t)(((uint64_t)inc * 821061u) >> 32);              /* f / 110 / 2, Q12 */
        for (s = 0; s < CB; s++) buf[s] = 0;
        v->gt -= (int32_t)CB;
        if (v->gt <= 0) {
            v->gt += (int32_t)p->glen / 3;
            for (k = 0; k < 4u; k++) if (!v->gr[k].on) {
                uint32_t span = (uint32_t)(((uint64_t)p->glen * rate) >> 12), room, r;
                room = span + 2u < V12_SRCN ? V12_SRCN - span - 2u : 0u;
                nz15();
                r = 205u + ((((x_noise >> 16) * p->gspread) >> 16) * 9u / 10u) + (4096u - p->gspread) / 5u;   /* Q12 */
                v->gr[k].on = 1; v->gr[k].ph = 0; v->gr[k].len = p->glen;
                v->gr[k].pos = ((room * r) >> 12) << 12;
                break;
            }
        }
        for (k = 0; k < 4u; k++) if (v->gr[k].on) {
            uint32_t pos = v->gr[k].pos, wp = v->gr[k].ph * (0x7FFFFFFFu / v->gr[k].len), wi = 0x7FFFFFFFu / v->gr[k].len;
            for (s = 0; s < CB; s++) {
                uint32_t i = pos >> 12;
                int32_t a, wd;
                if (i >= V12_SRCN - 1u) break;
                a = V12_SRC[i] + (((V12_SRC[i + 1u] - V12_SRC[i]) * (int32_t)(pos >> 4 & 255u)) >> 8);
                wd = V_SIN[wp >> 20]; wd = (wd * wd) >> 15;
                buf[s] += ((a * wd) >> 15) * 29;                          /* .9 */
                pos += rate; wp += wi;
            }
            v->gr[k].pos = pos;
            v->gr[k].ph += CB;
            if (v->gr[k].ph + CB > v->gr[k].len) v->gr[k].on = 0;
        }
    }
    }
    /* sub and gear */
    gi = (uint32_t)(((uint64_t)inc * (uint32_t)g->gearst) >> 12);
    if (gi > 0x70000000u) gi = 0x70000000u;
    { uint32_t a = v->ps, b = v->pg, gq = (gi >> 15) + 1u;
      int32_t ss = g->sub * 7 / 10, gs = g->gear * 6 / 10, gw = g->gear / 4;
      for (s = 0; s < CB; s++) {
          int32_t h;
          a += inc >> 1;
          h = buf[s] + ((V_SIN[a >> 20] * ss) >> 7);
          if (g->gear) { b += gi; h += ((V_SIN[b >> 20] * gs) >> 7) + (((saw20(b, gi, gq) >> 6) * gw) >> 6); }
          buf[s] = (int32_t)(((int64_t)h * g->h) >> 12);
      }
      v->ps = a; v->pg = b;
    }
    /* COMBUSTION */
    if (doc && e->n) {
        int32_t ph = (int32_t)((0x80000000u / (inc >> 12)) << 7) , na, dec;
        cyc = inc / e->n;
        na = (int32_t)(((uint32_t)e->noise * (2048u + p->comb)) >> 12) + (x_thrs * 410 >> 12);
        dec = (int32_t)((1u << 30) - (uint32_t)(((uint64_t)inc * e->kd) >> 10));   /* 1 - f kd / SR */
        if (dec < 0) dec = 0;
        for (s = 0; s < CB; s++) {
            int32_t x = 0, m;
            v->togo -= (int32_t)cyc;
            if (v->togo <= 0) {
                int32_t j;
                x = (int32_t)(((int64_t)ph * e->amp[v->pi]) >> 12);
                x += (int32_t)(((int64_t)x * (nz15() / 9)) >> 15);
                v->cenv = 1 << 30;
                j = (int32_t)(((int64_t)nz15() * e->jit) >> 15);
                v->togo += (int32_t)e->gap[v->pi] - (int32_t)v->togo_j + j;
                v->togo_j = (uint32_t)j;
                if (++v->pi >= e->n) v->pi = 0;
            }
            x += ((nz15() * (v->cenv >> 18)) >> 12) * na >> 7;
            v->cenv = mq30(v->cenv, dec);
            svf_tick(&v->body, &v->cb, x); svf_tick(&v->exh, &v->ce, x);
            m = (v->body.lp >> 6) * 13 / 32 + (NBP(v->exh, v->ce) >> 6) * 26 / 32;
            if (g->c > 400) { svf_tick(&v->met, &v->cm, x); m += (((NBP(v->met, v->cm) >> 6) * e->ma) >> 12) * 35 / 32; }   /* (else under -40 dB) */
            buf[s] += (tanh15(m) * g->c) >> 7;
        }
    } else if (doc) {                                                     /* ELECTRIC: magnetic whine */
        uint32_t a = v->pw, d = inc < 0x10000000u ? inc * 7u : 0u, b = v->pg;
        for (s = 0; s < CB; s++) { a += d; buf[s] += (((V_SIN[a >> 20] >> 2) + nz15() / 50) * g->c) >> 7; }
        v->pw = a; (void)b;
    }
    /* the filter */
    pan = (vi & 1u ? -1 : 1) * (int32_t)(1024u + (vi * 1516u % 4096u) * 3u / 4u);
    pan = pan * p->stereo >> 12;                                          /* -1..1 Q12 */
    n = v->vel * 73;                                                      /* vel * .28 -> Q15 (127: 9271) */
    pl = (n * (2896 - (pan * 5 >> 2) * 9 / 8)) >> 12; pr = (n * (2896 + (pan * 5 >> 2) * 9 / 8)) >> 12;
    if (pl < 0) pl = 0;
    if (pr < 0) pr = 0;
    {
        int32_t ev = e0 >> 15, de = ((e1 >> 15) - (e0 >> 15)) / (int32_t)CB;
        for (s = 0; s < CB; s++) {
            int32_t x = buf[s], y;
            svf_tick(&v->f1, &v->cf, x); y = v->f1.lp;
            if (p->slope == 24u) { svf_tick(&v->f2, &v->cf2, y); y = v->f2.lp; }
            ev += de;
            y = (int32_t)(((int64_t)y * ev) >> 15);
            L[s] += (int32_t)(((int64_t)y * pl) >> 15);
            R[s] += (int32_t)(((int64_t)y * pr) >> 15);
        }
    }
}

/* ---- effects: chorus, ping-pong echo on the dotted eighth, hall (a four-line feedback network) */
#define XEN 24576u
static int16_t x_eb[2][XEN] __attribute__((section(".pool")));
static int16_t x_cb[2][1024] __attribute__((section(".pool")));
static int32_t h_in, h_l, h_r, h_pl, h_pr;
static int16_t x_h[4][2048] __attribute__((section(".pool")));
static int16_t x_ha[2][1024] __attribute__((section(".pool")));
static const uint16_t X_HL[4] = {1237, 1483, 1777, 2003}, X_AL[2] = {173, 389};
static uint32_t x_ew, x_cw, x_hw, x_cph, x_wipe, x_still;
static int32_t x_elp, x_hlp[4], x_lim = 32768;

static void x_fx(int32_t *L, int32_t *R)          /* Q14 */
{
    const v12_patch_t *p = &V12_PATCH[x_p];
    uint32_t s, k, q = clk_ext_quarter ? clk_ext_quarter : 60u * FS / (clk_tempo ? clk_tempo : 120u), dly = q * 3u / 4u, c1, c2;
    int32_t cw = (int32_t)(p->stereo * 45u / 100u + p->motion / 5u), big = (int32_t)p->space > 1843 ? ((int32_t)p->space - 1843) * 7447 >> 12 : 0;
    int32_t hs = p->space * 3 / 8, hfb = 13200 + (big * 2300 >> 12), send = p->delay, fb = p->fb > 3604 ? 3604 : p->fb;   /* hfb Q14 */
    while (dly > XEN - 2u) dly /= 2u;                                     /* (a very slow tempo: half the time) */
    x_cph += (uint32_t)((820u + p->motion * 12u / 10u) * 761u);           /* .2 + motion 1.2 Hz */
    c1 = (uint32_t)((529 << 8) + V_SIN[x_cph >> 20] * 34 / 33 );
    c2 = (uint32_t)((750 << 8) - V_SIN[x_cph >> 20] * 34 / 33 );
    for (s = 0; s < CB; s++) {
        int32_t l = L[s], r = R[s], a, b, d[4], t, wl, wr, in, el, er;
        uint32_t w = x_cw;
        x_cb[0][w & 1023u] = (int16_t)sat16(l); x_cb[1][w & 1023u] = (int16_t)sat16(r);
        k = w - (c1 >> 8); a = x_cb[0][k & 1023u]; a += ((x_cb[0][(k - 1u) & 1023u] - a) * (int32_t)(c1 & 255u)) >> 8;
        k = w - (c2 >> 8); b = x_cb[1][k & 1023u]; b += ((x_cb[1][(k - 1u) & 1023u] - b) * (int32_t)(c2 & 255u)) >> 8;
        x_cw++;
        wl = l + ((b * cw) >> 12); wr = r + ((a * cw) >> 12);
        k = x_ew >= dly ? x_ew - dly : x_ew + XEN - dly;                  /* echo */
        el = x_eb[0][k]; er = x_eb[1][k];
        x_elp += ((er - x_elp) * 13700) >> 15;                            /* 3.8 kHz */
        x_eb[0][x_ew] = (int16_t)sat16((((l + r) / 2 * send) >> 12) + ((x_elp * fb) >> 12));
        x_eb[1][x_ew] = (int16_t)el;
        if (++x_ew >= XEN) x_ew = 0;
        wl += el * 13 >> 4; wr += er * 13 >> 4;
        if (s & 1u) {                                                     /* hall, at half the rate: its highs are damped anyway */
            in = ((l + r + h_in) >> 2) * hs >> 12;
            for (k = 0; k < 2u; k++) {
                int32_t c = x_ha[k][(x_hw - X_AL[k]) & 1023u], v = in + (c * 5 >> 3);
                x_ha[k][x_hw & 1023u] = (int16_t)sat16(v);
                in = c - (v * 5 >> 3);
            }
            for (k = 0; k < 4u; k++) {
                int32_t c = x_h[k][(x_hw - X_HL[k]) & 2047u];
                x_hlp[k] += ((c - x_hlp[k]) * 26000) >> 15;
                d[k] = (x_hlp[k] * hfb) >> 14;
            }
            t = (d[0] + d[1] + d[2] + d[3]) >> 1;                         /* Householder: lossless mixing */
            for (k = 0; k < 4u; k++) x_h[k][x_hw & 2047u] = (int16_t)sat16(in + d[k] - t);
            x_hw++;
            h_pl = h_l; h_pr = h_r; h_l = d[0] + d[2]; h_r = d[1] + d[3];
            L[s] = wl + h_l; R[s] = wr + h_r;
        } else { h_in = l + r; L[s] = wl + ((h_pl + h_l) >> 1); R[s] = wr + ((h_pr + h_r) >> 1); }
    }
}

static int x_busy(void) { uint32_t i; for (i = 0; i < XV; i++) if (xv[i].on) return 1; return 0; }

static void x_block(int32_t *L, int32_t *R, int32_t bend, int32_t mod)   /* CB frames, out in Q12 */
{
    const v12_patch_t *p = &V12_PATCH[x_p];
    const v12_eng_t *e = &V12_ENG[p->eng];
    static const uint16_t GR[6] = {2048, 4096, 6144, 8192, 12288, 16384};
    uint32_t i, s, busy = 0, dd;
    int32_t mo, wc, wh, wa, vw, pk = 0, gl;
    xg_t g;
    x_tick++;
    x_thrs += (((int32_t)(p->osc == 7u ? 0u : x_thr) * 41) - x_thrs + 15) >> 4;                 /* the levers ease */
    x_mors += (((int32_t)p->morph + (p->osc == 7u ? 0 : (int32_t)x_morph - 50) * 82) - x_mors) >> 4;
    { int32_t t = ((int32_t)p->drive + (int32_t)x_drv - 50) * 256; x_drvs += ((t < 0 ? 0 : t > 25600 ? 25600 : t) - x_drvs) >> 4; }
    mo = x_mors < 0 ? 0 : x_mors > 4096 ? 4096 : x_mors;
    {   /* LFO: faster with the revs, its wave is the engine's */
        uint32_t old = x_lfoph;
        x_lfoph += (uint32_t)(((uint64_t)p->lfo * (uint32_t)(1434 + (x_thrs * 9011 >> 12))) >> 12);
        if (x_lfoph < old) x_sh = nz15() >> 3;
        switch (e->lfo) {
        case 1: x_lfo += ((x_lfoph < 0x80000000u ? 4096 : -4096) - x_lfo) >> 2; break;
        case 2: { int32_t t = (int32_t)(x_lfoph >> 18); x_lfo = 4096 - (t < 8192 ? 8192 - t : t - 8192); break; }
        case 3: x_lfo += (x_sh - x_lfo) / 16; break;
        default: x_lfo = V_SIN[x_lfoph >> 20] >> 3;
        }
    }
    wc = 4096 - 2 * mo; if (wc < 0) wc = 0;
    wa = 2 * mo - 4096; if (wa < 0) wa = 0;
    wh = 2 * mo - 4096; wh = 4096 - (wh < 0 ? -wh : wh);
    g.c = p->comb * ((819 + (wc * 4 / 5) + wh / 4)) >> 12;
    g.h = p->harm * (1024 + wh * 3 / 4 + wa * 45 / 100) >> 12;
    g.a = wa + p->space * 18 / 100; if (g.a > 4096) g.a = 4096;
    g.motion = p->motion;
    g.osc = p->osc != 7u && s_osc && s_osc < NOSC ? s_osc - 1u : p->osc;
    g.ainc = shape_step(p->ainc, s_atk, 5);
    g.dk = shape_coef(p->dk, s_dec); g.fdk = shape_coef(p->fdk, s_dec); g.rk = shape_coef(p->rk, s_rel);
    g.sus = shape_sus(p->sus); g.fsus = shape_sus(p->fsus);
    gl = (int32_t)x_gear - 1; if (gl < 0) gl = 0; if (gl > 5) gl = 5;
    g.gearst = GR[gl];
    g.gear = gl == 1 || p->osc == 7u ? 0 : 1147 * (1638 + p->harm * 6 / 10) >> 12;
    g.sub = p->sub;
    g.fmi = p->fmi * (4096 + x_thrs * 4 / 5) >> 12;
    g.vib = (x_lfo * p->motion >> 12) * 12 / 100 + mod + (wa > 1229 ? (V_SIN[(x_tick * 1575u / 100u * 1u) & 4095u] >> 3) * 8 / 100 * wa >> 12 : 0);
    g.base = p->cut + ((x_lfo * p->motion >> 12) * 144 / 10) + x_thrs * 264 / 10;
    g.wt = p->wt + (x_lfo * p->motion >> 12) * 35 / 100 + (((x_thrs * p->motion) >> 12) >> 2);
    if (g.wt < 0) g.wt = 0;
    if (g.wt > 4091) g.wt = 4091;
    g.wt *= 4;
    dd = (uint32_t)(x_drvs + 128) >> 8; if (dd > 100u) dd = 100;
    { int32_t q = 2458 + (p->resq * 4 * (100 - (int32_t)(dd / 2u)) / 100); g.fk = (1 << 24) / q; }
    if ((x_tick & 7u) == 1u || !x_cfo[0].a1) {                            /* the vowel */
        uint32_t f, vi2;
        vw = p->vowel + (x_lfo * p->motion >> 13);
        if (vw < 0) vw = 0;
        if (vw > 16380) vw = 16380;
        vi2 = (uint32_t)vw >> 12; f = (uint32_t)vw & 4095u;
        for (i = 0; i < 3u; i++)
            svf_set(&x_cfo[i], V12_VOW[vi2 * 3u + i] + (((V12_VOW[vi2 * 3u + 3u + i] - V12_VOW[vi2 * 3u + i]) >> 2) * (int32_t)f >> 10),
                    (int32_t)V12_VOWK[vi2 * 3u + i] + (((int32_t)V12_VOWK[vi2 * 3u + 3u + i] - (int32_t)V12_VOWK[vi2 * 3u + i]) * (int32_t)f >> 12));
    }
    for (s = 0; s < CB; s++) L[s] = R[s] = 0;
    for (i = 0; i < XV; i++) if (xv[i].on) { busy = 1; x_voice(&xv[i], &g, L, R, i, bend); }
    if (busy) x_still = 0; else if (x_still < FS * 10u) x_still += CB;
    for (i = 0; i < 2u; i++) {                                            /* ASCENSION, drive, the DC blocker, the preset's volume */
        int32_t *o = i ? R : L, gn = V12_DG[dd], cp = V12_DC[dd], bi = V12_DB[dd], tb = V12_DT[dd], x1 = x_dc[i * 2u], y1 = x_dc[i * 2u + 1u];
        svf_t *fo = x_fo[i];
        int32_t dry = 4096 - g.a * 3 / 4, wet = g.a * 26 / 10;
        if (g.a > 8 && x_still < FS / 2u) for (s = 0; s < CB; s++) {
            int32_t x = o[s], ch;
            svf_tick(&fo[0], &x_cfo[0], x); svf_tick(&fo[1], &x_cfo[1], x); svf_tick(&fo[2], &x_cfo[2], x);
            ch = NBP(fo[0], x_cfo[0]) + NBP(fo[1], x_cfo[1]) / 2 + NBP(fo[2], x_cfo[2]) * 9 / 32;
            o[s] = (int32_t)(((int64_t)x * dry + (int64_t)ch * wet) >> 12);
        }
        for (s = 0; s < CB; s++) {
            int32_t x = o[s] >> 6;                                        /* Q14 */
            if (gn > 268) {
                if (x > 131071) x = 131071;
                if (x < -131071) x = -131071;
                x = ((tanh15(((x * (gn >> 2)) >> 6) + bi) - tb) * cp) >> 13;
            }
            x *= 16;
            y1 = x - x1 + y1 - (y1 >> 8) - (y1 >> 11);
            x1 = x;
            o[s] = (int32_t)(((int64_t)y1 * p->vol) >> 16);
        }
        x_dc[i * 2u] = x1; x_dc[i * 2u + 1u] = y1;
    }
#ifdef X_DRY
    return;                                                               /* (tests: before the effects, Q14) */
#endif
    if (x_wipe) {                                                         /* clear the tails in steps */
        uint32_t a = XEN - x_wipe;
        for (s = a; s < a + 768u; s++) {
            x_eb[0][s] = x_eb[1][s] = 0;
            if (s < 2048u) x_h[0][s] = x_h[1][s] = x_h[2][s] = x_h[3][s] = 0;
            if (s < 1024u) x_ha[0][s] = x_ha[1][s] = x_cb[0][s] = x_cb[1][s] = 0;
        }
        if (!(x_wipe -= 768u)) { x_elp = 0; x_hlp[0] = x_hlp[1] = x_hlp[2] = x_hlp[3] = 0; }
    } else if (x_still < FS * 10u) x_fx(L, R);
    for (s = 0; s < CB; s++) {                                            /* a limiter: chords stay clean */
        int32_t a, b;
        L[s] *= 2; R[s] *= 2;                                             /* (the web page's compressor lifts it too) */
        a = L[s] < 0 ? -L[s] : L[s]; b = R[s] < 0 ? -R[s] : R[s];
        if (b > a) a = b;
        if (a > pk) pk = a;
    }
    { int32_t t = pk > 14000 ? (14000 << 15) / pk : 32768, st;
      if (t < x_lim) st = (t - x_lim) / (int32_t)CB - 1; else st = (t - x_lim) >> 11;
      for (s = 0; s < CB; s++) {
          x_lim += st;
          L[s] = (int32_t)(((int64_t)L[s] * x_lim) >> 17);                /* Q14 -> Q12 */
          R[s] = (int32_t)(((int64_t)R[s] * x_lim) >> 17);
      }
    }
}
static void x_set(uint32_t n)
{
    uint32_t i;
    for (i = 0; i < XV; i++) xv[i].on = 0;
    x_p = n; x_last = 0; x_dc[0] = x_dc[1] = x_dc[2] = x_dc[3] = 0;
    x_mors = V12_PATCH[n].morph + (V12_PATCH[n].osc == 7u ? 0 : (int32_t)x_morph - 50) * 82; x_wipe = XEN;
}

/* after each block: us it took of the 5805 there are. Late = crackles, so voices go before that happens */
static void x_guard(uint32_t us)
{
    uint32_t load = us * 100u / 5805u, i, k = XV, old = 0xFFFFFFFFu;
    x_load = load > x_load ? load : x_load - (x_load - load) / 16u;
    if (load > 72u) {
        x_ease = 0;
        if (x_max > 2u) x_max--;
        for (i = 0; i < XV; i++) if (xv[i].on && !xv[i].quick && (i >= x_max || !xv[i].gate) && xv[i].age < old) { old = xv[i].age; k = i; }
        if (k < XV) { xv[k].gate = 0; xv[k].st = xv[k].fst = 4; xv[k].quick = 1; }
    } else if (load < 45u && x_max < XV && ++x_ease > 700u) { x_ease = 0; x_max++; }   /* 4 s of ease: one back */
}
