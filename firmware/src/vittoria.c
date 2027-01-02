/* SPDX-License-Identifier: GPL-3.0-only */
/* VITTORIA V12 OS for the M-VAVE FM-1. "Drive your sound."
 * The app; platform, kit and loader are Dinghy's (zvenson), on Felucca (Leo Kuroshita) and SLOOP (isod89).
 *
 *   keys          play                         MASTER   volume
 *   PRESETS       the 43 sounds of VITTORIA V12, then IGNITION / V12 SUB / ALIENBELLS    SEL   the next bank
 *   KNOB 1        DRIVE                        KNOB 4   tempo                    ALGORITHM   GEAR 1..6
 *   CHOP          KNOB 2 CUT (shorter chops), KNOB 3 PITCH; white keys chops, black keys backwards and stutter
 *   KNOB 2        THROTTLE (V12), ACCEL: IGNITION's run-up in ms, DETUNE (the other FM sounds)
 *   KNOB 3        MORPH combustion > harmonic > choir (V12), IDLE: where IGNITION's run-up starts, FEEDBACK (the other FM sounds)
 *   SEQ           PATTERN: your own sequence (pattern_ui.h has its keys); PLAY then plays that
 *   ARP           back to AUTOPILOT, then a new phrase          LFO      AUTOPILOT: HOLD / VARY / REF
 *   PLAY          on / off                     REC      tap tempo
 *   SELECT        CUTOFF                       FX       KNOB 1-4: the FILTER (cutoff, resonance, envelope, LFO), SELECT its kind
 *   ENV           KNOB 1-4: the SHAPE (attack, decay, sustain, release), SELECT the oscillator of a V12 sound
 *   ALGORITHM     FM sounds: 32 routings; V12: GEAR; CHOP: ROLL         HOME HOME   the sound as it was made
 *   EDIT, SAVE    GARAGE (8 setups): SELECT picks, SEL recalls, SAVE stores
 *   GLO           GLOBAL: KNOB 1 MIDI channel, KNOB 2 sync, KNOB 3 click         HOME     the dashboard
 *
 * Integers only. The audio ISR owns the voices: the main loop talks to it through a ring of commands. */
#include <stdint.h>
#define APP_NAME "VITTORIA V12"
#define STORE_MAGIC 0x32315656u                 /* "VV12" */
#define BACKUP_TAG0 'V'
#define BACKUP_TAG1 'V'
#define CV_MAX (240u * 172u)
#ifdef DINGHY_HOST
#define FM1_TICKS_PER_US 24u
static uint32_t fm1_ticks(void) { return 0; }
#endif
static void app_idle(void);
static void clock_rt(uint32_t st);
#define LCD_IDLE app_idle
#define MIDI_RT_HOOK(st) clock_rt(st)
#define LCD_MIRROR 1
#include "platform.c"
#include "vittoria_tables.h"
#include "v12_tables.h"
#include "fmlab.h"

/* ---- parameters: the main loop writes, the ISR reads */
#define NP5 (NV12 + 3u + NCHOPS)            /* what 0.5 had: the 43 of VITTORIA V12, the FM-1's own three, CHOP */
#define NPATCH (NP5 + NFML)                 /* ... then FM LAB, at the end: saved setups keep their numbers */
#define IS_X(n) ((n) < NV12 || ((n) >= NV12 + 3u && (n) < NP5))   /* the V12 engine plays it (else FM) */
#define XI(n) ((n) < NV12 ? (n) : (n) - 3u)     /* its place in V12_PATCH */
#define IS_CHOP(n) ((n) >= NV12 + 3u && (n) < NP5)
#define VI(n) ((n) < NP5 ? (n) - NV12 : (n) - NP5 + 3u)   /* an FM sound's number */
static const v_patch_t *vp(uint32_t i) { return i < 3u ? &V_PATCH[i] : &FML_PATCH[i - 3u]; }
static volatile uint32_t p_drive = 50, p_accel = 1050, p_depth = 12, p_mode, p_seed = 126, p_click;
static volatile int32_t p_oct;
static volatile uint32_t v_x = 1;                         /* a V12 sound is on (else v_patch, FM) */
static const char *const MODE[3] = {"HOLD", "VARY", "REF"};

/* ---- commands, main loop -> ISR */
enum { Q_ON = 1, Q_OFF, Q_PANIC, Q_PATCH };
#define QN 512u
static volatile uint32_t q_cmd[QN], q_w, q_r, q_lost;
static void push(uint32_t c, uint32_t a, uint32_t b)
{
    uint32_t w = q_w;
    if (w - q_r >= QN) { q_lost = 1; return; }  /* (full: the ISR silences everything, no note can hang) */
    q_cmd[w % QN] = c << 16 | a << 8 | b;
    q_w = w + 1u;
}

/* ---- the engine: six operators as three pairs (2>1, 4>3, 6>5), feedback on 6 */
#define CB 32u                                  /* control block, frames */
#define NV 6u
#define INC_A4 42852281u                        /* 440 Hz */
typedef struct { uint32_t ph, inc; int32_t lev, amp, tgt; uint8_t st; } opr_t;   /* lev: 0..99 Q16; st 0..2, 3 sustain, 4 release, 5 done */
typedef struct {
    opr_t op[6];
    int32_t cur, pit, fb1, fb2, fade;           /* cur: the pitch now, 1/4096 semitone; pit: pitch envelope Q16; fade Q15 */
    uint32_t age;
    uint8_t on, gate, note, vel, pst, kill;
} voice_t;
static voice_t vo[NV];
static uint32_t v_patch, v_age, v_since_off = 0xFFFFFFu;
static uint8_t held[16], held_vel[16];          /* mono: the keys down, last on top */
static uint32_t nheld;
static int32_t d_lp;
static volatile uint32_t m_lit[4];              /* what sounds (notes), for the LEDs and the screen */
static volatile int32_t m_level, m_semis;       /* meters: peak Q15, the pitch envelope now, 1/4096 semitone */
static volatile uint32_t m_note, m_on, m_last = 255;

static int32_t amp_of(int32_t lev, uint32_t out)   /* 2^-((99-out + 99-lev)/8), Q15 */
{
    uint32_t x;
    if (!out || lev <= 32768) return 0;
    x = (uint32_t)((int32_t)((198u - out) << 16) - lev);
    return (int32_t)((uint32_t)V_EXP[(x >> 13) & 63u] >> (x >> 19));
}

static void trigger(voice_t *v, uint32_t note, uint32_t vel, uint32_t repitch)
{
    const v_patch_t *p = vp(v_patch);
    uint32_t i;
    for (i = 0; i < 6u; i++) {
        opr_t *o = &v->op[i];
        if (!v->on) { o->lev = (int32_t)p->op[i].l[3] << 16; o->amp = 0; if (p->sync) o->ph = 0; }
        o->st = 0;
    }
    if (!v->on) v->fb1 = v->fb2 = 0;
    if (repitch) { v->pit = (int32_t)p->pl[3] << 16; v->pst = 0; }
    else if (v->pst >= 4u) v->pst = 2;
    v->on = v->gate = 1; v->kill = 0; v->fade = 32767;
    v->note = (uint8_t)note; v->vel = (uint8_t)vel; v->age = ++v_age;
}
static void release(voice_t *v)
{
    uint32_t i;
    v->gate = 0; v->pst = 4;
    for (i = 0; i < 6u; i++) v->op[i].st = 4;
}
static void v_on(uint32_t note, uint32_t vel)
{
    uint32_t i, k = 0, best = 0xFFFFFFFFu;
    m_last = note;
    if (vp(v_patch)->mono) {
        voice_t *v = &vo[0];
        uint32_t legato = nheld && v->on && v->gate, again;
        for (i = 0; i < nheld; i++) if (held[i] != note) { held[k] = held[i]; held_vel[k++] = held_vel[i]; }
        if (k == 16u) { for (i = 1; i < 16u; i++) { held[i - 1u] = held[i]; held_vel[i - 1u] = held_vel[i]; } k = 15; }
        held[k] = (uint8_t)note; held_vel[k] = (uint8_t)vel; nheld = k + 1u;
        if (legato) { v->note = (uint8_t)note; return; }              /* fingered glide */
        again = v_patch == 0u && v_since_off < FS * 6u / 10u;         /* still in revs 0.6 s after the release */
        v->cur = (int32_t)note << 12;
        trigger(v, note, vel, !again);
        return;
    }
    for (i = 0; i < NV; i++) {                  /* the same note, a free voice, a released one, the oldest */
        uint32_t s = vo[i].on && vo[i].note == note ? 0u : !vo[i].on ? 1u : (vo[i].gate ? 0x80000000u : 2u) + (vo[i].age & 0x3FFFFFFFu);
        if (s < best) { best = s; k = i; }
    }
    vo[k].cur = (int32_t)note << 12;
    trigger(&vo[k], note, vel, 1);
}
static void v_off(uint32_t note)
{
    uint32_t i, k = 0;
    if (vp(v_patch)->mono) {
        for (i = 0; i < nheld; i++) if (held[i] != note) { held[k] = held[i]; held_vel[k++] = held_vel[i]; }
        if (k == nheld) return;
        nheld = k;
        if (k) vo[0].note = held[k - 1u];
        else if (vo[0].on && vo[0].gate) { release(&vo[0]); v_since_off = 0; }
        return;
    }
    for (i = 0; i < NV; i++) if (vo[i].on && vo[i].gate && vo[i].note == note) release(&vo[i]);
}

/* ---- effects of ALIENBELLS: an echo on the dotted eighth and a small hall */
#define EN 16384u
static int16_t e_buf[EN] __attribute__((section(".pool")));
#define C0 1557u
#define C1 1617u
#define C2 1491u
#define C3 1422u
static int16_t h_c[4][1700] __attribute__((section(".pool")));
static int16_t h_a[2][600] __attribute__((section(".pool")));
static uint32_t e_w, h_i[4], h_j[2];
static int32_t h_lp[4];
static const uint16_t H_LEN[4] = {C0, C1, C2, C3}, A_LEN[2] = {225, 556};
static uint32_t fx_clear;                       /* bytes still to wipe, in steps: never a long ISR */
static uint32_t fx_quiet;                       /* frames of silence: the tail is over, the effects rest */

static int32_t sat16(int32_t x) { return x > 32767 ? 32767 : x < -32767 ? -32767 : x; }

static void v_silence(void)
{
    uint32_t i;
    for (i = 0; i < NV; i++) if (vo[i].on) { vo[i].gate = 0; vo[i].kill = 1; }
    nheld = 0; v_since_off = 0xFFFFFFu;
}
static void x_set(uint32_t n);
static void x_silence(void);
static void v_set_patch(uint32_t n)
{
    uint32_t i;
    for (i = 0; i < NV; i++) vo[i].on = 0;      /* (the output's own fade hides the cut: see x_fade) */
    nheld = 0; v_since_off = 0xFFFFFFu; d_lp = 0;
    n %= NPATCH;
    v_x = IS_X(n);
    if (v_x) x_set(XI(n)); else { v_patch = VI(n); x_silence(); }
}
static uint32_t x_next = 255;                   /* a patch waiting for the fade-out */
static int32_t x_fade = 32767;

/* ---- AUTOPILOT: the web version's generator, bit for bit (same seed, same phrase) */
typedef struct { int8_t d; uint8_t len; } step_t;   /* len 0: rest */
static step_t ph_st[64];
static uint32_t ph_vari, ph_seed_used = 0xFFFFFFFFu, ph_off_in, ph_note = 255, r_s;
static uint32_t rnd(void)                       /* mulberry32 */
{
    uint32_t t;
    r_s += 0x6D2B79F5u;
    t = (r_s ^ r_s >> 15) * (1u | r_s);
    t = (t + (t ^ t >> 7) * (61u | t)) ^ t;
    return t ^ t >> 14;
}
#define P(x) ((uint32_t)((x) * 42949673u))      /* x percent of 2^32 (integers) */
static int32_t clamp_deg(int32_t d) { return d < -2 ? -2 : d > 9 ? 9 : d; }
static void make_pattern(step_t *s, int32_t d)
{
    uint32_t i, b, any;
    for (i = 0; i < 16u; i++) {
        uint32_t strong = i % 4u == 0u, r = rnd();
        s[i].len = 0;
        if (i && r >= (strong ? P(92) : i % 2u == 0u ? P(74) : P(60))) continue;
        if (i) {
            r = rnd();
            d += r < P(35) ? 1 : r < P(70) ? -1 : r < P(82) ? 2 : r < P(94) ? -2 : rnd() < 0x80000000u ? 4 : -3;
        }
        d = clamp_deg(d);
        if (strong) {
            int32_t m = (d + 7) % 7;
            if (m == 1 || m == 3 || m == 5) d--;
            else if (m == 6) d++;
        }
        s[i].d = (int8_t)d; s[i].len = 1;
    }
    for (b = 0; b < 2u; b++) {
        for (any = 0, i = b * 8u; i < b * 8u + 8u; i++) any |= s[i].len;
        if (!any) rnd();
    }
}
static void build_phrase(uint32_t seed, uint32_t vari)
{
    step_t *A = ph_st, *P2 = ph_st + 16, *B = ph_st + 32, *P4 = ph_st + 48;
    uint32_t i;
    r_s = seed * 2654435761u;
    make_pattern(A, 0);
    make_pattern(B, 4);
    for (i = 0; i < 16u; i++) P2[i] = P4[i] = A[i];
    P2[12].d = 4; P2[12].len = 2; P2[13].len = 0; P2[14].len = 0; P2[15].len = 0;
    if (rnd() < 0x80000000u) { P2[14].d = 6; P2[14].len = 1; }
    P4[10].d = 2; P4[10].len = 1; P4[11].d = 1; P4[11].len = 1; P4[12].d = 0; P4[12].len = 3;
    P4[13].len = P4[14].len = P4[15].len = 0;
    if (vari) {
        int32_t last = 0;
        r_s = seed * 2654435761u ^ (vari * 40503u + 977u);
        for (i = 1; i < 58u; i++) {
            step_t *s = &ph_st[i];
            if (i % 4u == 0u) { if (s->len) last = s->d; continue; }
            if (i >= 28u && i < 32u) continue;
            if (s->len) {
                if (rnd() < P(22)) s->d = (int8_t)clamp_deg(s->d + (rnd() < 0x80000000u ? 1 : -1));
                if (rnd() < P(6)) s->len = 0; else last = s->d;
            } else if (rnd() < P(6)) { s->d = (int8_t)last; s->len = 1; }
        }
    }
    r_s = seed * 69069u + 12345u;
    for (i = 0; i < 63u; i++)
        if (ph_st[i].len == 1u && !ph_st[i + 1u].len && rnd() < 0x80000000u) ph_st[i].len = 2;
}
static int32_t deg_semis(int32_t d)
{
    static const uint8_t AM[7] = {0, 2, 3, 5, 7, 8, 10};
    return d < 0 ? AM[d + 7] - 12 : AM[d % 7] + 12 * (d / 7);
}
static uint32_t x_p;
static int32_t base_note(void) { return (v_x && V12_PATCH[x_p].osc == 7u ? 56 : v_x ? 60 + 12 * V12_PATCH[x_p].oct : vp(v_patch)->mono ? 36 : 60) + 12 * p_oct; }

/* 24 a quarter; what falls due waits for its control block */
#define TQ 40u
static struct { uint16_t ofs; uint8_t what, note; } tq[TQ];
static uint32_t tq_n, ck_left, ck_ph, ck_inc;
static void tq_put(uint32_t ofs, uint32_t what, uint32_t note)
{
    if (tq_n < TQ) { tq[tq_n].ofs = (uint16_t)ofs; tq[tq_n].what = (uint8_t)what; tq[tq_n++].note = (uint8_t)note; }
}
#include "pattern.h"
static void app_tick(uint32_t tick, uint32_t ofs)
{
    static const uint8_t REF[16] = {3, 7, 10, 9, 5, 7, 9, 7, 1, 5, 8, 10, 9, 7, 6, 5}, WK[7] = {0, 2, 4, 5, 7, 9, 11};
    uint32_t st = tick / 12u % 64u, len = 0;
    int32_t n = 0;
    if (tick == 0u) { ph_vari = 0; ph_seed_used = 0xFFFFFFFFu; ph_off_in = 0; }
    if (ph_off_in && --ph_off_in == 0u) { tq_put(ofs, Q_OFF, ph_note); ph_note = 255; }
    pat_release(ofs);
    if (tick % 24u == 0u && (p_click || p_rec)) tq_put(ofs, tick % 96u ? 10u : 11u, 0);
    if (p_src) { pat_tick(tick, ofs); return; }
    if (tick % 12u) return;
    if (st == 0u && tick && p_mode == 1u) { ph_vari++; ph_seed_used = 0xFFFFFFFFu; }
    if (ph_seed_used != p_seed) { ph_seed_used = p_seed; build_phrase(ph_seed_used, p_mode == 1u ? ph_vari : 0u); }
    if (p_mode == 2u) { uint32_t k = REF[st % 16u] - 1u; n = WK[k % 7u] + 12 * (int32_t)(k / 7u) + 3; len = 1; }
    else if (ph_st[st].len) { n = deg_semis(ph_st[st].d); len = ph_st[st].len; }
    if (!len) return;
    if (ph_note != 255u) tq_put(ofs, Q_OFF, ph_note);
    ph_note = (uint32_t)(base_note() - 3 + n) & 127u;
    ph_off_in = len * 12u - 1u;                 /* a breath before the next one */
    tq_put(ofs, Q_ON, ph_note);
}
#define CLOCK_TICK(tick, ofs) app_tick(tick, ofs)
#include "kit_clock.h"

static void note_on(uint32_t n, uint32_t v) { push(Q_ON, n, v); }
#define MIDI_NOTE(on, note, vel) ((on) ? note_on(note, vel) : push(Q_OFF, note, 0))
#define MIDI_PANIC() push(Q_PANIC, 0, 0)
static void set_patch(uint32_t n);
#define MIDI_PROGRAM(n) do { if ((n) < NPATCH) set_patch(n); } while (0)
static void midi_cc(uint32_t n, uint32_t v);
#define MIDI_CC(n, v) midi_cc(n, v)
#include "kit_midi.h"

#include "v12.h"
#include "sound.h"

static int32_t e_sh[4], e_sus = 50;                       /* SHAPE, this block: added to the rates; the sustain */
static uint32_t rate_sh(uint32_t r, uint32_t i) { int32_t x = (int32_t)r + e_sh[i]; return x < 0 ? 0u : x > 99 ? 99u : (uint32_t)x; }
static void env_step(opr_t *o, const uint8_t *r, const uint8_t *l, uint32_t car)
{
    int32_t tg, u;
    if (o->st == 4u) { tg = (int32_t)l[3] << 16; u = V_ARATE[rate_sh(r[3], 3)]; }
    else if (o->st < 3u) {
        tg = (int32_t)l[o->st] << 16; u = V_ARATE[rate_sh(r[o->st], o->st)];
        if (o->st == 2u && car && e_sus != 50) tg = e_sus < 50 ? tg / 50 * e_sus : tg + ((99 << 16) - tg) / 50 * (e_sus - 50);
    }
    else return;
    if (tg > o->lev) { u *= 4; if (tg - o->lev > u) { o->lev += u; return; } }
    else if (o->lev - tg > u) { o->lev -= u; return; }
    o->lev = tg;
    o->st++;                                    /* 0 1 2 > 3 sustain; 4 > 5 done */
}

static void voice_block(voice_t *v, int32_t *mix, int32_t bend, int32_t idx)
{
    const v_patch_t *p = vp(v_patch);
    uint32_t i, s, done = 1, base, a0, a1, a2, a3, a4, a5;
    int32_t semis = 0, fbk = p->fb ? (int32_t)((2u * V_IDX_FULL * 100u / 1312u) >> (7u - p->fb)) : 0, vel;
    opr_t *o = v->op;
    static const uint16_t NORM[7] = {4096, 4096, 2896, 2365, 2048, 1832, 1672};    /* 1 / sqrt(carriers) */
    uint32_t own = v_patch < 3u ? 4u : FML_ALG[v_patch - 3u], al = s_alg ? (s_alg - 1u) & 31u : own, car = V_ALG[al].car, nc = 0, no = 0;
    int32_t norm;
    fbk += (int32_t)((2u * V_IDX_FULL * 100u / 1312u) * s_fbk / 100u);
    if (fbk > (int32_t)(2u * V_IDX_FULL * 100u / 1312u)) fbk = (int32_t)(2u * V_IDX_FULL * 100u / 1312u);
    for (i = 0; i < 6u; i++) { nc += car >> i & 1u; no += V_ALG[own].car >> i & 1u; }
    norm = al == own ? 4096 : NORM[nc] * 4096 / NORM[no];
    if (v->pst != 3u && v->pst < 5u) {          /* the pitch envelope: ACCEL sets IGNITION's stages 2 and 3 */
        int32_t tg = (int32_t)p->pl[v->pst == 4u ? 3u : v->pst] << 16, u = V_PRATE[p->pr[v->pst == 4u ? 3u : v->pst]];
        if (v_patch == 0u && (v->pst == 1u || v->pst == 2u)) {
            u = (int32_t)((uint32_t)u * V_NATURAL_MS / p_accel);
            if (u < 1) u = 1;
        }
        if (tg - v->pit > u) v->pit += u;
        else if (v->pit - tg > u) v->pit -= u;
        else { v->pit = tg; v->pst++; }
    }
    semis = (v->pit - (50 << 16)) >> 8;         /* Q8 units */
    semis = v_patch == 0u ? (semis * (int32_t)(p_depth * 228u)) >> 8 : semis * 8;   /* depth / 18 a unit; else 1/2 semitone */
    if (p->mono) v->cur += (((int32_t)v->note << 12) - v->cur) * 71 >> 13;          /* fingered glide, 25 */
    if (v == &vo[0]) { m_semis = semis; m_note = v->note; }
    base = pitch_q16(v->cur - (69 << 12) + semis + bend);
    base = (uint32_t)(((uint64_t)INC_A4 * base) >> 16);
    vel = 48 + (v->vel * 80 >> 7);              /* 100 -> 110 / 128 */
    for (i = 0; i < 6u; i++) {
        static const int8_t DR[6] = {3, -5, -7, 6, 9, -4};
        uint64_t inc = ((uint64_t)base * p->op[i].ratio) >> 16;
        if (s_det) inc = (uint64_t)((int64_t)inc + (int64_t)(inc >> 16) * DR[i] * (int32_t)s_det);
        o[i].inc = inc > 0x7A000000u ? 0x7A000000u : (uint32_t)inc;
        env_step(&o[i], p->op[i].r, p->op[i].l, car >> i & 1u);
        o[i].tgt = amp_of(o[i].lev, p->op[i].out);
        if (!(car >> i & 1u)) o[i].tgt = (o[i].tgt * idx) >> 12;
        else {
            o[i].tgt = (o[i].tgt * vel) >> 7;
            if (norm != 4096) { o[i].tgt = (int32_t)(((int64_t)o[i].tgt * norm) >> 12); if (o[i].tgt > 65535) o[i].tgt = 65535; }
            if (p->op[i].out && (v->gate || (o[i].st != 5u && o[i].lev > 32768))) done = 0;
        }
    }
    if (p->mono && !v->kill) v->fade = 32767;   /* (0.5 kept a killed note alive here: PANIC left it hanging) */
#define SIN(ph) ((int32_t)V_SIN[(ph) >> 20])
#define GLIDE(k) o[k].amp += (o[k].tgt - o[k].amp) >> 3
    if (al != 4u) {                             /* any routing: operator by operator, 6 down to 1 */
        static int32_t mb[6][CB];
        const v_alg_t *g = &V_ALG[al];
        uint32_t live = 0, k, n;
        for (i = 6; i-- > 0u;) {
            uint32_t a = o[i].ph, in = o[i].inc, src = 0, sn[6];
            int32_t *d = mb[i];
            if (!o[i].amp && !o[i].tgt) { o[i].ph = a + in * CB; continue; }
            live |= 1u << i;
            for (k = i + 1u; k < 6u; k++) if (g->m[i] & live & 1u << k) sn[src++] = k;
            for (s = 0; s < CB; s++) {
                uint32_t x = a;
                if (!(s & 3u)) GLIDE(i);
                for (n = 0; n < src; n++) x += (uint32_t)mb[sn[n]][s] * V_IDX_FULL;
                if (g->fb == i && fbk) { x += (uint32_t)((v->fb1 + v->fb2) >> 1) * (uint32_t)fbk * 2u; d[s] = (SIN(x) * (o[i].amp >> 3)) >> 12; v->fb2 = v->fb1; v->fb1 = d[s]; }
                else d[s] = (SIN(x) * (o[i].amp >> 3)) >> 12;
                a += in;
            }
            o[i].ph = a;
        }
        for (s = 0; s < CB; s++) {
            int32_t y = 0;
            for (i = 0; i < 6u; i++) if (car & live & 1u << i) y += mb[i][s];
            if (v->kill) { v->fade -= 64; if (v->fade < 0) v->fade = 0; y = (y >> 2) * (v->fade >> 2) >> 11; }
            mix[s] += y;
        }
        for (i = 0, k = 0; i < 6u; i++) if (car >> i & 1u) { if (!v->gate && done && o[i].amp < 8) o[i].amp = 0; k |= (uint32_t)o[i].amp; }
        if ((v->kill && !v->fade) || (!v->gate && done && !k)) v->on = 0;
        return;
    }
    a0 = o[0].ph; a1 = o[1].ph; a2 = o[2].ph; a3 = o[3].ph; a4 = o[4].ph; a5 = o[5].ph;
    for (s = 0; s < CB; s++) {
        int32_t y, m;
        if (!(s & 3u)) { GLIDE(0); GLIDE(1); GLIDE(2); GLIDE(3); GLIDE(4); GLIDE(5); }
        m = (SIN(a1) * (o[1].amp >> 3)) >> 12;
        y = (SIN(a0 + (uint32_t)m * V_IDX_FULL) * o[0].amp) >> 15;
        m = (SIN(a3) * (o[3].amp >> 3)) >> 12;
        y += (SIN(a2 + (uint32_t)m * V_IDX_FULL) * o[2].amp) >> 15;
        if (o[4].amp) {
            m = (SIN(a5 + (uint32_t)((v->fb1 + v->fb2) >> 1) * (uint32_t)fbk * 2u) * (o[5].amp >> 3)) >> 12;
            v->fb2 = v->fb1; v->fb1 = m;
            y += (SIN(a4 + (uint32_t)m * V_IDX_FULL) * o[4].amp) >> 15;
        }
        a0 += o[0].inc; a1 += o[1].inc; a2 += o[2].inc; a3 += o[3].inc; a4 += o[4].inc; a5 += o[5].inc;
        if (v->kill) { v->fade -= 64; if (v->fade < 0) v->fade = 0; y = (y >> 2) * (v->fade >> 2) >> 11; }
        mix[s] += y;
    }
    o[0].ph = a0; o[1].ph = a1; o[2].ph = a2; o[3].ph = a3; o[4].ph = a4; o[5].ph = a5;
    if ((v->kill && !v->fade) || (!v->gate && done && !o[0].amp)) v->on = 0;
    else if (!v->gate && done) for (i = 0; i < 6u; i += 2u) if (o[i].amp < 8) o[i].amp = 0;
}

static void fx_block(int32_t *l, int32_t *r)    /* mono in l, stereo out; Q12 */
{
    uint32_t s, k, dly = ((clk_ext_quarter ? clk_ext_quarter : 60u * FS / (clk_tempo ? clk_tempo : 120u)) * 3u) >> 2;
    if (dly > EN - 2u) dly = EN - 2u;
    for (s = 0; s < CB; s++) {
        int32_t x = l[s], e = e_buf[(e_w - dly) % EN], w = 0, w2 = 0, in;
        e_buf[e_w++ % EN] = (int16_t)sat16(x + ((e * 1434) >> 12));       /* feedback .35 */
        in = x >> 2;
        for (k = 0; k < 4u; k++) {
            int32_t c = h_c[k][h_i[k]];
            h_lp[k] += ((c - h_lp[k]) * 2700) >> 12;                      /* the highs die first */
            h_c[k][h_i[k]] = (int16_t)sat16(in + ((h_lp[k] * 3560) >> 12));
            if (++h_i[k] >= H_LEN[k]) h_i[k] = 0;
            if (k & 1u) w2 += c; else w += c;
        }
        in = w; w = w + w2; w2 = in - w2;
        for (k = 0; k < 2u; k++) {
            int32_t c = h_a[k][h_j[k]], v = (w >> 1) + (c >> 1);
            h_a[k][h_j[k]] = (int16_t)sat16(v);
            if (++h_j[k] >= A_LEN[k]) h_j[k] = 0;
            w = (c - (v >> 1)) * 2;
        }
        l[s] = x + (e >> 2) + ((w * 1300) >> 12) + ((w2 * 500) >> 12);
        r[s] = x + (e >> 2) + ((w * 1300) >> 12) - ((w2 * 500) >> 12);
    }
}

static void do_cmd(uint32_t c, uint32_t a, uint32_t b)
{
#ifdef NOTE_TRACE
    NOTE_TRACE(c, a);                           /* (tests/pattern_test.c) */
#endif
    if (c == Q_ON) { flt_trig(); if (v_x) x_on(a & 127u, b); else v_on(a & 127u, b); }
    else if (c == Q_OFF) { if (v_x) x_off(a & 127u); else v_off(a & 127u); }
    else if (c == Q_PANIC) { v_silence(); x_silence(); fx_clear = EN; x_wipe = XEN; }
    else if (c == Q_PATCH) x_next = a;
}

static void app_audio(int32_t *out, uint32_t n)
{
    static int32_t L[CB], R[CB];
    static uint32_t was_run;
    uint32_t f, i, s, lit[4] = {0, 0, 0, 0}, on = 0;
    int32_t bend, idx, vol = midi_vol_q15(), pk = m_level;
    uint32_t t_in = fm1_ticks();
    tq_n = 0;
    clock_audio(n);
    if (was_run && !clk_run && ph_note != 255u) { do_cmd(Q_OFF, ph_note, 0); ph_note = 255; ph_off_in = 0; }
    if (was_run && !clk_run) for (i = 0; i < PA; i++) if (pa[i].left) { pa[i].left = 0; do_cmd(Q_OFF, pa[i].note, 0); }
    was_run = clk_run;
    if (q_lost) { q_lost = 0; v_silence(); x_silence(); }
    m_note = v_x ? 255u : m_note;
    while (q_r != q_w) {
        uint32_t c = q_cmd[q_r % QN];
        if (x_next != 255u && c >> 16 != Q_PATCH) break;   /* notes after a patch change wait for the new patch */
        q_r++;
        do_cmd(c >> 16, c >> 8 & 255u, c & 255u);
    }
    bend = bend_q12() ;
    for (f = 0; f + CB <= n; f += CB) {
        const v_patch_t *p;
        uint32_t d = p_drive > 100u ? 100u : p_drive, busy = 0;
        for (i = 0; i < tq_n; i++)              /* the sequencer's events of these frames */
            if (tq[i].ofs >= f && tq[i].ofs < f + CB) {
                if (tq[i].what >= 10u) { ck_left = 265; ck_ph = 0; ck_inc = tq[i].what == 10u ? 155826907u : 233740360u; }
                else if (x_next == 255u) do_cmd(tq[i].what, tq[i].note, 100);
            }
        if (x_next != 255u && !x_fade) { v_set_patch(x_next); x_next = 255; fx_clear = EN; flt_wipe(); }
        p = vp(v_patch);
        idx = V_IDX[d];
        if (v_patch < 3u) d += 101u * v_patch;  /* (0.5 and before gave all three IGNITION's tone) */
        for (i = 0; i < 4u; i++) e_sh[i] = 50 - (int32_t)(i == 0u ? s_atk : i == 3u ? s_rel : s_dec);
        e_sus = (int32_t)s_sus;
        for (s = 0; s < CB; s++) L[s] = 0;
        if (v_since_off < 0xFFFFFFu) v_since_off += CB;
        if (!v_x) for (i = 0; i < NV; i++)
            if (vo[i].on) { busy = 1; voice_block(&vo[i], L, bend + ((SIN(clk_frames * 535735u + f * 535735u) * (int32_t)midi_mod) >> 11), idx); }
        if (v_x) x_block(L, R, bend, (SIN(clk_frames * 535735u + f * 535735u) * (int32_t)midi_mod) >> 11);
        else if (p->dist) {                          /* the exhaust: saturation, tone, level */
            int32_t pre = V_PRE[d], a = V_LP[d], g = V_GAIN[d];
            if (busy || d_lp > 8 || d_lp < -8)
            for (s = 0; s < CB; s++) {
                int32_t x = (L[s] * pre) >> 10, neg = x < 0, k, y;
                if (neg) x = -x;
                if (x > 512 * 256 - 1) x = 512 * 256 - 1;
                k = x >> 8;
                y = V_TANH[k] + (((V_TANH[k + 1] - V_TANH[k]) * (x & 255)) >> 8);
                if (neg) y = -y;
                d_lp += ((y - d_lp) * a) >> 15;
                L[s] = (d_lp * g) >> 15;
            }
            for (s = 0; s < CB; s++) R[s] = L[s];
        } else {
            for (s = 0; s < CB; s++) L[s] = ((L[s] >> 2) * (int32_t)(v_patch < 3u ? V_GAIN[d] : FML_GAIN[v_patch - 3u])) >> 13;
            if (busy) fx_quiet = 0; else if (fx_quiet < FS * 8u) fx_quiet += CB;
            if (!fx_clear && fx_quiet < FS * 8u) fx_block(L, R);
            else for (s = 0; s < CB; s++) R[s] = L[s];
        }
        if (fx_clear) {                         /* wipe the tails, 1024 cells a block */
            uint32_t a = EN - fx_clear, k;
            for (k = 0; k < 1024u; k++) {
                e_buf[a + k] = 0;
                if (a + k < 1700u) { h_c[0][a + k] = 0; h_c[1][a + k] = 0; h_c[2][a + k] = 0; h_c[3][a + k] = 0; }
                if (a + k < 600u) { h_a[0][a + k] = 0; h_a[1][a + k] = 0; }
            }
            if (!(fx_clear -= 1024u)) h_lp[0] = h_lp[1] = h_lp[2] = h_lp[3] = 0;
        }
        flt_block(L, R);
        for (s = 0; s < CB; s++) {
            int32_t x, y, c = 0, k;
            if (x_next != 255u) { x_fade -= 100; if (x_fade < 0) x_fade = 0; }
            else if (x_fade < 32767) { x_fade += 100; if (x_fade > 32767) x_fade = 32767; }
            if (ck_left) { ck_ph += ck_inc; c = SIN(ck_ph) * (int32_t)ck_left / 1060; ck_left--; }
            for (k = 0; k < 2; k++) {
                x = k ? R[s] : L[s];
                if (x > 6144) x = 6144;
                if (x < -6144) x = -6144;
                y = x - ((((x * x) >> 12) * x >> 12) * 607 >> 12);        /* soft knee, 1.5 -> 1.0 */
                y = (y * 7 * (x_fade >> 3)) >> 12;
                y = (y * (vol >> 3)) >> 12;
                if (y > pk) pk = y;
                out[2u * (f + s) + (uint32_t)k] += y + c;
            }
        }
    }
    for (i = 0; i < NV; i++) if (vo[i].on && vo[i].gate) { lit[vo[i].note >> 5 & 3u] |= 1u << (vo[i].note & 31u); }
    for (i = 0; i < NV; i++) if (vo[i].on) on = 1;
    if (v_x) for (i = 0; i < XV; i++) if (xv[i].on) { on = 1; if (xv[i].gate) lit[xv[i].note >> 5 & 3u] |= 1u << (xv[i].note & 31u); }
    for (i = 0; i < 4u; i++) m_lit[i] = lit[i];
    m_on = on;
    m_level = pk - (pk >> 3);
    {
        uint32_t us = (fm1_ticks() - t_in) / FM1_TICKS_PER_US, old = 0xFFFFFFFFu, k = NV;
        x_guard(us);
        if (!v_x && us > 4180u) {               /* FM, over 72 %: a voice goes before it crackles, one let go first */
            for (i = 0; i < NV; i++) if (vo[i].on && !vo[i].kill) {
                uint32_t g = (vo[i].gate ? 0x40000000u : 0u) + (vo[i].age & 0x3FFFFFFFu);
                if (g < old) { old = g; k = i; }
            }
            if (k < NV) { vo[k].gate = 0; vo[k].kill = 1; }
        }
    }
}

/* ---- main loop */
static uint32_t cur_patch;
static const char *patch_name(uint32_t n) { return IS_X(n) ? V12_PATCH[XI(n)].name : vp(VI(n))->name; }
static uint32_t patch_bank(uint32_t n) { return IS_X(n) ? V12_PATCH[XI(n)].bank : n < NP5 ? 6u : 8u; }
static const char *bank_name(uint32_t b) { return b < 8u ? V12_BANK[b] : "FM LAB"; }
static int32_t patch_key0(uint32_t n) { return 53 + (IS_X(n) ? 12 * V12_PATCH[XI(n)].oct : vp(VI(n))->mono ? -12 : 0); }
static uint32_t patch_mono(uint32_t n) { return !IS_X(n) && vp(VI(n))->mono; }
static void set_key0(void) { p_key0 = patch_key0(cur_patch) + (IS_CHOP(cur_patch) ? 12 * p_oct : 0); }   /* (CHOP takes the octave back out) */
static uint32_t alg_keep;                         /* apply(): the setup brings its own */
static void set_patch(uint32_t n) { if (!alg_keep && cur_patch != n % NPATCH) s_alg = s_osc = s_det = s_fbk = 0; cur_patch = n % NPATCH; set_key0(); push(Q_PATCH, cur_patch, 0); }
static int quiet(void) { return !m_on && q_r == q_w; }
#include "kit_mirror.h"
#define BACKUP_STOP() (push(Q_PANIC, 0, 0), clock_stop())
#include "kit_backup.h"

/* what survives a power-off */
#define SET_VER 3u
#define NGAR 8u
/* mode: bits 0-1 AUTOPILOT's, bit 2 PLAY plays a pattern, bits 4-6 which (0.3 reads such a mode as HOLD) */
typedef struct { uint16_t accel; uint8_t used, patch, drive, depth, mode, tempo; int8_t oct; uint8_t thr, morph, gear; uint32_t seed; } setup2_t;       /* (0.5) */
typedef struct { setup2_t o; uint8_t ft, cut, res, env, lfo, atk, dec, sus, rel, alg, osc, det, fbk, spare[3]; } setup_t;
static struct { uint8_t ver, ch, sync_int, click; setup_t now, gar[NGAR]; } set;
static int32_t clampi(int32_t v, int32_t lo, int32_t hi) { return v < lo ? lo : v > hi ? hi : v; }
static void snd_rest(setup_t *s)                 /* the filter open, the shape the preset's */
{
    s->ft = s->res = s->lfo = s->alg = s->osc = s->det = s->fbk = s->spare[0] = s->spare[1] = s->spare[2] = 0; s->cut = 100;
    s->env = s->atk = s->dec = s->sus = s->rel = 50;
}
static void setup_check(setup_t *s)
{
    setup2_t *g = &s->o;
    if (s->ft >= NFT || s->cut > 100u || s->res > 100u || s->env > 100u || s->lfo > 100u || s->atk > 100u || s->dec > 100u || s->sus > 100u || s->rel > 100u || s->alg > 32u || s->osc >= NOSC || s->det > 100u || s->fbk > 100u) snd_rest(s);
    g->patch = (uint8_t)(g->patch % NPATCH);
    if (g->drive > 100u) g->drive = 50;
    if (g->depth > 24u) g->depth = 12;
    if (g->thr > 100u) g->thr = 0;
    if (g->morph > 100u) g->morph = 50;
    if (g->gear < 1u || g->gear > 6u) g->gear = 1;
    if (g->accel < 200u || g->accel > 6000u) g->accel = 1050;
    if ((g->mode & 3u) == 3u || g->mode & 0x88u) g->mode = 0;
    if (g->tempo < 40u || g->tempo > 240u) g->tempo = 130;
    if (g->oct < -2 || g->oct > 2) g->oct = 0;
    if (!g->seed || g->seed > 999999u) g->seed = 126;
}
static void snd_apply(const setup_t *s)
{
    s_ft = s->ft; s_cut = s->cut; s_res = s->res; s_env = s->env; s_lfo = s->lfo;
    s_atk = s->atk; s_dec = s->dec; s_sus = s->sus; s_rel = s->rel; s_alg = s->alg; s_osc = s->osc; s_det = s->det; s_fbk = s->fbk;
}
static void apply(const setup_t *s)
{
    const setup2_t *g = &s->o;
    snd_apply(s);
    p_drive = g->drive; p_accel = g->accel; p_depth = g->depth; p_mode = g->mode & 3u; p_src = g->mode >> 2 & 1u; p_pat = g->mode >> 4 & 7u; p_seed = g->seed; p_oct = g->oct;
    clk_tempo = g->tempo;
    x_drv = g->drive; x_thr = g->thr; x_morph = g->morph; x_gear = g->gear;
    alg_keep = 1; set_patch(g->patch); alg_keep = 0;
}
static void capture(setup_t *s)
{
    setup2_t *g = &s->o;
    s->ft = (uint8_t)s_ft; s->cut = (uint8_t)s_cut; s->res = (uint8_t)s_res; s->env = (uint8_t)s_env; s->lfo = (uint8_t)s_lfo;
    s->atk = (uint8_t)s_atk; s->dec = (uint8_t)s_dec; s->sus = (uint8_t)s_sus; s->rel = (uint8_t)s_rel; s->alg = (uint8_t)s_alg; s->osc = (uint8_t)s_osc; s->det = (uint8_t)s_det; s->fbk = (uint8_t)s_fbk;
    g->used = 1; g->patch = (uint8_t)cur_patch; g->drive = (uint8_t)p_drive; g->accel = (uint16_t)p_accel; g->depth = (uint8_t)p_depth;
    g->mode = (uint8_t)(p_mode | p_src << 2 | p_pat << 4); g->seed = p_seed; g->oct = (int8_t)p_oct; g->tempo = (uint8_t)clk_tempo;
    g->thr = (uint8_t)x_thr; g->morph = (uint8_t)x_morph; g->gear = (uint8_t)x_gear;
}
static void set_load(void)
{
    uint32_t i;
    if (settings_load(&set, sizeof set) || set.ver != SET_VER) {
        uint8_t *b = (uint8_t *)&set;
        static struct { uint8_t ver, ch, sync_int, click; setup2_t now, gar[NGAR]; } old;
        for (i = 0; i < sizeof set; i++) b[i] = 0;
        set.now.o.drive = 50; set.now.o.depth = 12; set.now.o.morph = 50; set.now.o.gear = 1;
        if (!settings_load(&old, sizeof old) && old.ver == 2u) {       /* 0.5's settings and GARAGE come along */
            set.ch = old.ch; set.sync_int = old.sync_int; set.click = old.click; set.now.o = old.now;
            for (i = 0; i < NGAR; i++) set.gar[i].o = old.gar[i];
        }
        set.ver = SET_VER;
        snd_rest(&set.now);
        for (i = 0; i < NGAR; i++) snd_rest(&set.gar[i]);
    }
    if (set.ch > 16u) set.ch = 0;
    set.sync_int &= 1u; set.click &= 1u;
    setup_check(&set.now);
    for (i = 0; i < NGAR; i++) setup_check(&set.gar[i]);
}

/* ---- the screen: VITTORIA V12's cockpit. Violet and acid green, chrome, carbon, as the web page */
#include "dash.h"
#define DH 172u                                 /* the dial's canvas, at y = 18 */
#define C_ACC RGB(182, 255, 31)
#define C_VIO RGB(155, 77, 255)
#define C_INK RGB(233, 240, 244)
#define C_MUTE RGB(150, 138, 186)
#define C_EDGE RGB(50, 40, 74)
#define C_PANEL RGB(20, 14, 34)
static uint16_t lut_on[256], lut_off[256], lut_cr[32];   /* the scale lit and dark; chrome, dark to bright */
static uint16_t mix565(uint32_t bg, uint32_t fg, uint32_t k)   /* k 0..32 */
{
    uint32_t a = (bg | bg << 16) & 0x07E0F81Fu, b = (fg | fg << 16) & 0x07E0F81Fu;
    a = ((a * (32u - k) + b * k) >> 5) & 0x07E0F81Fu;
    return (uint16_t)(a | a >> 16);
}
static void theme_init(void)
{
    static const uint8_t AT[6] = {0, 110, 146, 198, 199, 255}, ST[6][3] = {{112, 32, 255}, {190, 92, 255}, {120, 236, 70}, {182, 255, 31}, {240, 250, 255}, {255, 255, 255}};
    uint32_t i, k = 0, c;
    for (i = 0; i < 256u; i++) {
        uint32_t v[3], n, d;
        while (k < 4u && i > AT[k + 1u]) k++;
        n = i - AT[k]; d = AT[k + 1u] - AT[k];
        for (c = 0; c < 3u; c++) v[c] = (ST[k][c] * (d - n) + ST[k + 1u][c] * n) / d;
        lut_on[i] = RGB(v[0], v[1], v[2]);
        lut_off[i] = i >= 198u ? RGB(66, 60, 84) : RGB(16u + v[0] / 7u, 10u + v[1] / 9u, 26u + v[2] / 9u);
    }
    for (i = 0; i < 32u; i++) {                 /* shadows lean to violet, lights are cold white */
        uint32_t g = i * 255u / 31u;
        lut_cr[i] = RGB(g * 90u / 100u + 8u, g * 88u / 100u + g * g / 2200u, g * 92u / 100u + (255u - g) / 9u);
    }
}
static uint16_t carbon(uint32_t x, uint32_t y)
{
    return ((x + y) >> 2 ^ y >> 2) & 1u ? RGB(16, 12, 24) : RGB(0, 0, 8);
}
static void cv_carbon(uint32_t w, uint32_t h, uint32_t y0)
{
    uint32_t x, y;
    cv_begin(w, h, C_BLACK);
    for (y = 0; y < cv_h; y++) for (x = 0; x < w; x++) cv_px[y * w + x] = swap16(carbon(x, y + y0));
}
/* text over what is there (cv_text assumes black) */
#define CHROME 1u                               /* as a colour: polished metal, a horizon across the letters */
static int32_t vt(int32_t x, int32_t y, const felucca_font_t *f, const char *s, uint16_t col)
{
    uint32_t c = col;
    for (; *s; s++) {
        uint32_t gi = glyph(f, (uint8_t)*s), gx, gy, w = f->bw[gi], bpr = (w + 1u) / 2u;
        const uint8_t *gd = f->data + f->off[gi];
        for (gy = 0; gy < f->h; gy++) {
            if (col == CHROME) {                /* white, grey, the horizon, white again, dark */
                uint32_t q = gy * 100u / f->h;
                c = lut_cr[q < 46u ? 31u - q * 11u / 46u : q < 54u ? 15u : q < 72u ? 31u : 31u - (q - 72u) * 12u / 28u];
            }
            for (gx = 0; gx < w; gx++) {
                uint32_t v = gd[gy * bpr + gx / 2u];
                int32_t px = x - f->pad + (int32_t)gx, py = y + (int32_t)gy;
                v = gx & 1u ? v & 15u : v >> 4;
                if (v && (uint32_t)px < cv_w && (uint32_t)py < cv_h) {
                    uint16_t *q = &cv_px[(uint32_t)py * cv_w + (uint32_t)px];
                    *q = swap16(mix565(swap16(*q), c, (v * 32u + 7u) / 15u));
                }
            }
        }
        x += f->adv[gi];
    }
    return x;
}
static void vtc(int32_t cx, int32_t y, const felucca_font_t *f, const char *s, uint16_t c) { vt(cx - text_w(f, s) / 2, y, f, s, c); }
static void vtr(int32_t x1, int32_t y, const felucca_font_t *f, const char *s, uint16_t c) { vt(x1 - text_w(f, s), y, f, s, c); }

static char *put(char *p, const char *a) { while (*a) *p++ = *a++; *p = 0; return p; }
static char *put_u(char *p, uint32_t v)
{
    char b[10];
    uint32_t n = 0;
    do { b[n++] = (char)('0' + v % 10u); v /= 10u; } while (v);
    while (n) *p++ = b[--n];
    *p = 0;
    return p;
}
static char *put_note(char *p, uint32_t n)
{
    static const char *const NAME[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    p = put(p, NAME[n % 12u]);
    if (n >= 12u) return put_u(p, n / 12u - 1u);
    return put(p, "-1");
}

static uint32_t alg_now(void) { uint32_t v = VI(cur_patch); return s_alg ? s_alg : v < 3u ? 5u : FML_ALG[v - 3u] + 1u; }   /* the FM routing, 1..32 */
static void draw_dial(int32_t rpm)              /* rpm 0..1024 */
{
    char s[16];
    int32_t n = clampi(rpm, 0, 1024) * 255 >> 6;   /* the needle, 1/16 of a step of the scale */
    uint32_t i, flash = rpm > 985 && (fm1_ms / 60u & 1u);   /* on the limiter the red zone flashes */
    cv_begin(240, DH, C_BLACK);
    for (i = 0; i < 240u * DH; i++) {
        uint32_t k = DIAL_K[i], a = DIAL_A[i], cov = k & 31u, c;
        int32_t d;
        if (!k) { cv_px[i] = swap16(carbon(i % 240u, i / 240u + 18u)); continue; }
        d = n - (int32_t)a * 16;                /* > 0: the needle is past this pixel */
        switch (k >> 5) {
        case 1:
            c = d >= 8 ? lut_on[a] : d <= -8 ? lut_off[a] : mix565(lut_off[a], lut_on[a], (uint32_t)(d + 8) * 2u);
            if (flash && a >= 198u) c = C_ACC;
            c = mix565(0, c, cov + 1u);
            break;
        case 7: c = lut_cr[cov]; break;
        case 2: if (d < -24 || n < 8) continue; c = mix565(0, lut_on[a], d < 0 ? cov * (uint32_t)(24 + d) / 24u : cov); break;
        case 3: c = mix565(0, d >= 0 && n > 8 ? C_MUTE : C_EDGE, cov + 1u); break;
        case 4: c = mix565(0, d >= 0 ? C_WHITE : a >= 190u ? C_ACC : C_MUTE, cov + 1u); break;
        default: c = mix565(0, C_VIO, cov * 2u / 3u); break;
        }
        if (k >> 5 == 6u || k >> 5 == 4u) {     /* the needle runs behind nothing: over the wash and the numbers */
            int32_t e = d < 0 ? -d : d;
            if (e < 24) c = mix565(c, C_ACC, (uint32_t)(e < 8 ? 32 : 32 - (e - 8) * 2));
        }
        cv_px[i] = swap16(c);
    }
    if (m_on && m_note < 128u && m_last < 128u) IS_CHOP(cur_patch) ? put(s, "CUT") : put_note(s, patch_mono(cur_patch) ? m_note : m_last); else put(s, "V12");
    vtc(119, 84, &F_NOTE, s, CHROME);
    if (IS_CHOP(cur_patch)) { char *p = put(s, "PITCH "); int32_t d = (int32_t)p_depth - 12; if (d) *p++ = d < 0 ? '-' : '+'; put_u(p, (uint32_t)(d < 0 ? -d : d)); }
    else if (cur_patch < NV12) { char *p = put(s, "GEAR "); put_u(p, x_gear); } else { char *p = put(s, "ALGO "); put_u(p, alg_now()); }
    vtc(120, 121, &F_T, s, C_ACC);
    for (i = 0; i < 4u; i++) {                  /* the beat */
        uint32_t b = (clk_tick ? clk_tick - 1u : 0u) / 24u % 4u;
        cv_rect(92 + (int32_t)i * 15, 147, 11, 4, clk_run && i == b ? (i ? C_VIO : C_ACC) : C_EDGE);
    }
    cv_blit(0, 18);
}
static char msg[40];                            /* what was just done: in the top line for a moment */
static uint32_t msg_t, msg_on, bottom_dirty, knob_hot, knob_t;   /* knob_hot: 1..4, the knob being turned */
static void say(const char *a, uint32_t v, const char *b)
{
    char *p = put(msg, a);
    if (b) { p = put_u(p, v); put(p, b); }
    msg_t = fm1_ms; msg_on = bottom_dirty = 1;
}
static void knob(uint32_t k) { knob_hot = k; knob_t = fm1_ms; bottom_dirty = 1; }
static uint32_t layer;
static const char *ft_line(void) { static char t[24]; put(put(t, "FILTER  "), FT_NAME[s_ft % NFT]); return t; }
static void draw_top(void)
{
    char s[24], *p;
    cv_carbon(240, 18, 0);
    cv_rect(4, 3, 3, 12, C_ACC);
    vt(12, 3, &F_T, msg_on ? msg : layer == 1u ? ft_line() : layer == 2u ? "SHAPE" : bank_name(patch_bank(cur_patch)), msg_on ? C_ACC : RGB(196, 150, 255));
    if (p_oct) {
        p = put(s, "OCT ");
        *p++ = p_oct < 0 ? '-' : '+'; *p++ = (char)('0' + (p_oct < 0 ? -p_oct : p_oct)); *p = 0;
    } else { p = put_u(s, cur_patch + 1u); p = put(p, "/"); put_u(p, NPATCH); }
    vtr(236, 3, &F_T, s, p_oct ? C_ACC : C_MUTE);
    cv_blit(0, 0);
}
static void plate(int32_t x, int32_t y, int32_t w, int32_t h, uint32_t hot)   /* a panel in a chrome frame, or lit */
{
    cv_rect(x, y, w, h, lut_cr[9]);
    cv_rect(x, y, w, 1, lut_cr[29]);
    cv_rect(x, y + 1, 1, h - 2, lut_cr[20]);
    cv_rect(x + 1, y + 1, w - 2, h - 2, hot ? C_ACC : C_PANEL);
}
static uint32_t cell_mid;                        /* the value that counts as 0, in the cells that go both ways */
static void cell(uint32_t i, const char *name, uint32_t v, uint32_t full)   /* a knob: its name, its value, a bar */
{
    char s[12];
    int32_t x = (int32_t)i * 60 + 1, w = clampi((int32_t)v, 0, (int32_t)full) * 50 / (int32_t)full, k;
    uint32_t hot = knob_hot == i + 1u;
    plate(x, 0, 58, 25, hot);
    vt(x + 5, 6, &F_S, name, hot ? C_BLACK : C_MUTE);
    if (cell_mid) { char *q = s; if (v != cell_mid) *q++ = v < cell_mid ? '-' : '+'; put_u(q, v < cell_mid ? cell_mid - v : v - cell_mid); }
    else if (name[0] == 'P') { char *q = s; if (v != 12u) *q++ = v < 12u ? '-' : '+'; put_u(q, v < 12u ? 12u - v : v - 12u); }   /* PIT: from the middle */
    else put_u(s, v);
    vtr(x + 54, 4, &F_T, s, hot ? C_BLACK : C_INK);
    cv_rect(x + 4, 19, 50, 3, hot ? RGB(110, 160, 20) : C_EDGE);
    for (k = 0; k < w; k++) cv_rect(x + 4 + k, 19, 1, 3, hot ? C_BLACK : lut_on[k * 4]);
}
/* layer: what KNOB 1-4 are: 0 DRIVE, 1 FILTER (FX), 2 SHAPE (ENV) */
static void draw_bottom(void)
{
    uint32_t v12 = cur_patch < NV12, chop = IS_CHOP(cur_patch);
    draw_top();
    cv_carbon(240, 26, 214);
    if (layer == 1u) {
        cell(0, "CUT", s_cut, 100); cell(1, "RES", s_res, 100); cell_mid = 50; cell(2, "ENV", s_env, 100); cell_mid = 0; cell(3, "LFO", s_lfo, 100);
        cv_blit(0, 214); return;
    }
    if (layer == 2u) {
        cell_mid = 50; cell(0, "ATK", s_atk, 100); cell(1, "DEC", s_dec, 100); cell(2, "SUS", s_sus, 100); cell(3, "REL", s_rel, 100); cell_mid = 0;
        cv_blit(0, 214); return;
    }
    cell(0, "DRV", p_drive, 100);
    if (v12) { cell(1, "GAS", x_thr, 100); cell(2, "MRP", x_morph, 100); }
    else if (chop) { cell(1, "CUT", x_thr, 100); cell(2, "PIT", p_depth, 24); }
    else if (cur_patch != NV12) { cell(1, "DET", s_det, 100); cell(2, "FBK", s_fbk, 100); }
    else { cell(1, "ACC", p_accel / 10u, 600); cell(2, "IDL", p_depth, 24); }
    cell(3, clk_ext() ? "SYN" : "BPM", (clock_bpm10() + 5u) / 10u, 240);
    cv_blit(0, 214);
}
static void draw_name(void)
{
    const char *n = patch_name(cur_patch);
    const felucca_font_t *f = text_w(&F_N1, n) <= 234 ? &F_N1 : text_w(&F_N2, n) <= 234 ? &F_N2 : &F_N3;
    cv_carbon(240, 24, 190);
    vtc(120, (22 - f->h) / 2, f, n, CHROME);
    cv_blit(0, 190);
}
static void say_bank(void) { bottom_dirty = 1; msg_on = 0; }
static void draw_splash(void)
{
    uint32_t i;
    for (i = 0; i < 240u; i += 80u) {
        cv_carbon(240, 80, i);
        if (i == 80u) {
            vtc(118, 4, &F_LOGO, "VITTORIA", CHROME);
            vtc(118, 44, &F_LOGO, "V12", C_ACC);
            cv_rect(20, 34, 200, 2, C_VIO);
            cv_rect(20, 75, 200, 2, C_ACC);
        }
        cv_blit(0, i);
    }
}
#include "pattern_ui.h"
static uint32_t gar_i;
static void draw_title(const char *a, const char *b)
{
    uint32_t i;
    for (i = 34; i < 219u; i += 37u) { cv_carbon(240, 37, i); cv_blit(0, i); }
    cv_carbon(240, 34, 0);
    vt(12, 7, &F_N2, a, CHROME);
    cv_rect(4, 7, 3, 14, C_ACC);
    for (i = 0; i < 240u; i++) cv_rect((int32_t)i, 29, 1, 2, lut_on[i * 197u / 239u]);
    cv_blit(0, 0);
    cv_carbon(240, 21, 219);
    vtc(120, 4, &F_T, b, C_MUTE);
    cv_blit(0, 219);
}
static void draw_garage(void)
{
    uint32_t i;
    char s[16], *p;
    draw_title("GARAGE", "SEL LOAD     SAVE STORE");
    for (i = 0; i < NGAR; i++) {
        const setup_t *g = &set.gar[i];
        uint32_t here = i == gar_i;
        cv_carbon(240, 21, 38u + i * 22u);
        plate(4, 0, 232, 20, here);
        put_u(s, i + 1u);
        vtc(17, 5, &F_T, s, here ? C_BLACK : C_MUTE);
        if (g->o.used) {
            cv_rect(29, 4, 3, 12, here ? C_BLACK : C_VIO);
            vt(40, 5, &F_T, patch_name(g->o.patch), here ? C_BLACK : C_INK);
            p = put_u(s, g->o.tempo); put(p, " BPM");
            vtr(230, 5, &F_T, s, here ? C_BLACK : C_MUTE);
        } else vt(40, 5, &F_T, "FREE", here ? C_BLACK : RGB(92, 80, 124));
        cv_blit(0, 38u + i * 22u);
    }
}
static void row(uint32_t y, const char *a, const char *b)
{
    cv_carbon(240, 27, y);
    plate(4, 0, 232, 26, 0);
    vt(12, 8, &F_T, a, C_MUTE);
    vtr(228, 6, &F_M, b, C_ACC);
    cv_blit(0, y);
}
static void draw_load(void)
{
    char s[32], *p = put_u(s, x_load);
    p = put(p, "%  "); p = put_u(p, x_max); put(p, " VOICES");
    row(134, "CPU", s);
}
static void draw_global(void)
{
    char s[16];
    draw_title("GLOBAL", "HOME TO DRIVE");
    if (set.ch) put_u(s, set.ch); else put(s, "OMNI");
    row(44, "K1  MIDI CHANNEL", s);
    row(74, "K2  SYNC", set.sync_int ? "INTERNAL" : "AUTO");
    row(104, "K3  CLICK", set.click ? "ON" : "OFF");
    draw_load();
    row(164, "FIRMWARE", APP_VER);
}

/* MIDI controllers, the usual numbers */
static volatile uint32_t cc_chg;
static void midi_cc(uint32_t n, uint32_t v)
{
    uint32_t x = v * 100u / 127u, k = n == 74u || n == 71u ? 1u : 0u;
    if (n == 74u) s_cut = x; else if (n == 71u) s_res = x; else if (n == 73u) s_atk = x; else if (n == 75u) s_dec = x; else if (n == 72u) s_rel = x;
    else if (n == 76u) s_env = x; else if (n == 77u) s_lfo = x; else if (n == 79u) s_sus = x; else return;
    if (k && !s_ft) s_ft = FT_LOW24;
    cc_chg = 1;
}
static uint32_t idle_ok;
static void app_idle(void) { if (idle_ok) midi_poll(1); }

static uint32_t next_seed(uint32_t s)
{
    uint32_t a = s * 7919u + 13u, t;
    a += 0x6D2B79F5u; t = (a ^ a >> 15) * (1u | a); t = (t + (t ^ t >> 7) * (61u | t)) ^ t; t ^= t >> 14;
    return 1u + (uint32_t)(((uint64_t)t * 999998u) >> 32);
}

static void app_main(void)
{
    uint32_t prev = 0, k, t_change = 0, dirty = 0, page = 0, redraw = 1, t_dial = 0, t_boot, name_seen = ~0u, bpm_seen = 0, store = 0, pstore = 0;
    int32_t needle = 0, rpm_drawn = -1, e;
    uint32_t dial_sig = ~0u;
    uint8_t heldk[27] = {0};
    set_load();
    pt_load();
    midi_ch = set.ch; clock_set_sync(set.sync_int); p_click = set.click;
    apply(&set.now);
    theme_init();
    draw_splash();
    t_boot = fm1_ms;
    for (;;) {
        uint32_t keys, down, up, rel, b, lit = 0, chg = 0, base;
        if (mirror_poll()) redraw = 1;
        if (backup_poll()) { platform_poll(); continue; }
        platform_poll();
        clock_poll();
        pt_rec_poll();
        set_key0();
        base = (uint32_t)(patch_key0(cur_patch) + 12 * p_oct);
        keys = fm1_in.notes; down = keys & ~prev; up = prev & ~keys; prev = keys;
        for (k = 0; k < 27u; k++) {
            if (down >> k & 1u) { heldk[k] = (uint8_t)(base + k); key_note(1, heldk[k], 100); if (page == 3u) pt_key(1, k, heldk[k]); }
            if (up >> k & 1u) { key_note(0, heldk[k], 0); if (page == 3u) pt_key(0, k, heldk[k]); }
        }
        b = fm1_input_edges(&rel);
#define HIT(x) (b & (1u << (x)))
        static const char *const OCT[5] = {"OCTAVE -2", "OCTAVE -1", "OCTAVE 0", "OCTAVE +1", "OCTAVE +2"};
        uint32_t was_page = page;
        if (HIT(BTN_OCT_DOWN) && p_oct > -2) { p_oct--; chg = 1; redraw |= 2u; if (page == 3u) say(OCT[p_oct + 2], 0, 0); }
        if (HIT(BTN_OCT_UP) && p_oct < 2) { p_oct++; chg = 1; redraw |= 2u; if (page == 3u) say(OCT[p_oct + 2], 0, 0); }
        if (HIT(BTN_PLAY)) {
            if (p_src) { say("PATTERN ", p_pat + 1u, clk_run ? " OFF" : " ON"); if (!clk_run) p_cin = 0; }
            else say(clk_run ? "AUTOPILOT OFF" : "AUTOPILOT ON", 0, 0);
            clock_toggle();
        }
        if (page != 3u) {
            if (HIT(BTN_ARP)) {                 /* from your pattern back to AUTOPILOT; there: a new phrase */
                if (p_src) { p_src = 0; ph_seed_used = 0xFFFFFFFFu; say("AUTOPILOT", 0, 0); }
                else { p_seed = next_seed(p_seed); say("PHRASE ", p_seed, ""); }
                chg = 1;
            }
            if (HIT(BTN_LFO)) { p_src = 0; p_mode = (p_mode + 1u) % 3u; ph_seed_used = 0xFFFFFFFFu; say("AUTOPILOT ", 0, 0); put(msg + 10, MODE[p_mode]); chg = 1; }
            if (HIT(BTN_REC)) { clock_tap(); knob(4); chg = 1; }
        }
        if (HIT(BTN_SEQ)) { page = page == 3u ? 0u : 3u; if (page) p_src = 1; chg = redraw = 1; }
        if (HIT(BTN_EDIT)) { page = page == 1u ? 0u : 1u; redraw = 1; }
        if (HIT(BTN_GLO)) { page = page == 2u ? 0u : 2u; redraw = 1; }
        if (page == 0u) {
            static uint32_t t_home;
            if (HIT(BTN_FX)) { layer = layer == 1u ? 0u : 1u; say(layer ? "SELECT: FILTER TYPE" : "DRIVE", 0, 0); }
            if (HIT(BTN_ENV)) { layer = layer == 2u ? 0u : 2u; say(layer ? cur_patch < NV12 ? "SELECT: OSCILLATOR" : "SHAPE" : "DRIVE", 0, 0); }
            if (HIT(BTN_HOME)) {                /* back to DRIVE; there, twice: the sound as it was made */
                if (layer) { layer = 0; say("DRIVE", 0, 0); }
                else if (t_home && fm1_ms - t_home < 1500u) { setup_t x; snd_rest(&x); snd_apply(&x); x_gear = 1; say("SOUND RESET", 0, 0); dial_sig = ~0u; chg = 1; t_home = 0; }
                else { t_home = fm1_ms; say("HOME AGAIN: RESET", 0, 0); }
            }
        }
        if (HIT(BTN_HOME) && page) { page = 0; redraw = 1; }
        if (HIT(BTN_SAVE) && was_page == 0u && page == 0u) { page = 1; redraw = 1; }   /* SAVE: to the GARAGE, pick a place, SAVE */
        if (was_page != page) { if (p_rec) pt_rec_end(); pt_n = pt_held = 0; if (page == 3u) { pt_fit(); msg_on = 0; } }
        if ((e = fm1_enc_take(ENC_PRESETS)) != 0) { set_patch((cur_patch + (e > 0 ? 1u : NPATCH - 1u)) % NPATCH); if (page == 3u) { say(patch_name(cur_patch), 0, 0); pt_draw |= PD_INFO; } else say_bank(); chg = 1; }
        if (HIT(BTN_SEL) && page == 0u) {       /* the next bank */
            uint32_t was = patch_bank(cur_patch), n = cur_patch;
            do n = (n + 1u) % NPATCH; while (patch_bank(n) == was);
            set_patch(n); say_bank(); chg = 1;
        }
        if (page == 3u) { if (was_page == 3u) pt_controls(b, &chg, &pstore); }
        else if (page == 2u) {
            if ((e = fm1_enc_take(ENC_KNOB1)) != 0) { set.ch = (uint8_t)clampi(set.ch + e, 0, 16); midi_ch = set.ch; chg = redraw = 1; }
            if ((e = fm1_enc_take(ENC_KNOB2)) != 0) { set.sync_int = e > 0; clock_set_sync(set.sync_int); chg = redraw = 1; }
            if ((e = fm1_enc_take(ENC_KNOB3)) != 0) { set.click = e > 0; p_click = set.click; chg = redraw = 1; }
        } else {
            if (layer && page == 0u) {
                static volatile uint32_t *const KN[2][4] = {{&s_cut, &s_res, &s_env, &s_lfo}, {&s_atk, &s_dec, &s_sus, &s_rel}};
                for (k = 0; k < 4u; k++) if ((e = fm1_enc_take(ENC_KNOB1 + k)) != 0) {
                    volatile uint32_t *v = KN[layer - 1u][k];
                    *v = (uint32_t)clampi((int32_t)*v + e * 2, 0, 100);
                    if (layer == 1u && !s_ft) { s_ft = FT_LOW24; say("FILTER  LOW 24", 0, 0); }
                    knob(k + 1u); chg = 1;
                }
            }
            if ((e = fm1_enc_take(ENC_KNOB1)) != 0) { p_drive = (uint32_t)clampi((int32_t)p_drive + e * 2, 0, 100); x_drv = p_drive; knob(1); chg = 1; }
            if ((e = fm1_enc_take(ENC_ALGORITHM)) != 0) {
                if (IS_X(cur_patch)) {
                    x_gear = (uint32_t)clampi((int32_t)x_gear + e, 1, 6);
                    if (!IS_CHOP(cur_patch)) say("GEAR ", x_gear, "");
                    else if (x_gear == 1u) say("ROLL OFF", 0, 0); else { static const uint8_t RO[7] = {1, 1, 2, 3, 4, 6, 8}; say("ROLL 1/", RO[x_gear] * 4u, ""); }
                } else { s_alg = (uint32_t)clampi((int32_t)alg_now() + e, 1, 32); say("ALGORITHM ", s_alg, ""); }
                dial_sig = ~0u; chg = 1;
            }
            if (IS_CHOP(cur_patch)) {
                if ((e = fm1_enc_take(ENC_KNOB2)) != 0) { x_thr = (uint32_t)clampi((int32_t)x_thr + e * 4, 0, 100); knob(2); chg = 1; }
                if ((e = fm1_enc_take(ENC_KNOB3)) != 0) { p_depth = (uint32_t)clampi((int32_t)p_depth + e, 0, 24); knob(3); dial_sig = ~0u; chg = 1; }
            }
            if (cur_patch < NV12) {
                if ((e = fm1_enc_take(ENC_KNOB2)) != 0) { x_thr = (uint32_t)clampi((int32_t)x_thr + e * 4, 0, 100); knob(2); chg = 1; }
                if ((e = fm1_enc_take(ENC_KNOB3)) != 0) { x_morph = (uint32_t)clampi((int32_t)x_morph + e * 2, 0, 100); knob(3); chg = 1; }
            }
            if (!IS_X(cur_patch) && cur_patch != NV12) {   /* (ACCEL and IDLE are IGNITION's) */
                if ((e = fm1_enc_take(ENC_KNOB2)) != 0) { s_det = (uint32_t)clampi((int32_t)s_det + e * 2, 0, 100); knob(2); chg = 1; }
                if ((e = fm1_enc_take(ENC_KNOB3)) != 0) { s_fbk = (uint32_t)clampi((int32_t)s_fbk + e * 2, 0, 100); knob(3); chg = 1; }
            }
            if ((e = fm1_enc_take(ENC_KNOB2)) != 0) { p_accel = (uint32_t)clampi((int32_t)p_accel + e * (p_accel < 1000u ? 50 : 200), 200, 6000); knob(2); chg = 1; }
            if ((e = fm1_enc_take(ENC_KNOB3)) != 0) { p_depth = (uint32_t)clampi((int32_t)p_depth + e, 0, 24); knob(3); chg = 1; }
            if ((e = fm1_enc_take(ENC_KNOB4)) != 0) { clk_tempo = (uint32_t)clampi((int32_t)clk_tempo + e, 40, 240); knob(4); chg = 1; }
        }
        e = fm1_enc_take(ENC_SELECT);
        if (page == 0u && e) {
            if (layer == 1u) { s_ft = (s_ft + (e > 0 ? 1u : NFT - 1u)) % NFT; msg_on = 0; bottom_dirty = 1; }
            else if (layer == 2u) {
                if (cur_patch < NV12) { s_osc = (s_osc + (e > 0 ? 1u : NOSC - 1u)) % NOSC; say(OSC_NAME[s_osc], 0, 0); }
                else say("OSCILLATOR: V12 SOUNDS", 0, 0);
            } else {
                if (!s_ft) s_ft = FT_LOW24;
                s_cut = (uint32_t)clampi((int32_t)s_cut + e * 2, 0, 100); say("CUTOFF ", s_cut, "");
            }
            chg = 1;
        }
        if (cc_chg) { cc_chg = 0; bottom_dirty = 1; }
        if (page == 1u) {
            if (e) { gar_i = (uint32_t)clampi((int32_t)gar_i + e, 0, (int32_t)NGAR - 1); redraw = 1; }
            if (HIT(BTN_SEL) && set.gar[gar_i].o.used) { apply(&set.gar[gar_i]); say("LOADED ", gar_i + 1u, ""); page = 0; chg = redraw = 1; }
            if (HIT(BTN_SAVE) && was_page == 1u) { capture(&set.gar[gar_i]); store = 1; clock_stop(); push(Q_PANIC, 0, 0); redraw = 1; }   /* an erase needs silence */
        }
        {                                       /* GLOBAL: the load, four times a second */
            static uint32_t t;
            if (page == 2u && fm1_ms - t > 250u) { t = fm1_ms; draw_load(); }
        }
        x_cut = x_thr; x_pitch = p_depth; x_shift = 12 * p_oct;
        if (chg) { dirty = 1; t_change = fm1_ms; }
        midi_poll(0);

        for (k = 0; k < 27u; k++) {
            uint32_t n = base + k;
            if (n < 128u && m_lit[n >> 5] >> (n & 31u) & 1u) lit |= 1u << k;
        }
        for (k = 0; k < 27u; k++) fm1_led_key(KEY_LED(k), lit >> k & 1u);
        fm1_led_key(BTN_OCT_DOWN, p_oct < 0); fm1_led_key(BTN_OCT_UP, p_oct > 0);
        fm1_led_key(BTN_EDIT, page == 1u); fm1_led_key(BTN_GLO, page == 2u); fm1_led_key(BTN_SEQ, page == 3u); fm1_led_key(BTN_REC, p_rec != 0u);
        fm1_led_key(BTN_FX, page == 0u && layer == 1u); fm1_led_key(BTN_ENV, page == 0u && layer == 2u);
        {
            static uint32_t seen, t;
            if (clk_ui_beat != seen) { seen = clk_ui_beat; t = fm1_ms; }
            fm1_led_key(BTN_PLAY, clk_run && fm1_ms - t > 90u);
        }

        idle_ok = 1;
        if (fm1_ms - t_boot >= 1100u) {         /* (the name stays a second) */
        if (redraw & 1u) {
            if (page == 1u) draw_garage();
            else if (page == 2u) draw_global();
            else if (page == 3u) pt_draw = PD_ALL;
            rpm_drawn = -1; name_seen = ~0u; bottom_dirty = 1;
        } else if (redraw & 2u && page == 0u) bottom_dirty = 1;
        redraw = 0;
        if (page == 3u) pt_page();
        }
        if (page == 0u && fm1_ms - t_boot >= 1100u) {
            if (cur_patch != name_seen) { name_seen = cur_patch; draw_name(); bottom_dirty = 1; dial_sig = ~0u; }
            if (knob_hot && fm1_ms - knob_t > 900u) { knob_hot = 0; bottom_dirty = 1; }
            if (msg_on && fm1_ms - msg_t > 1800u) { msg_on = 0; bottom_dirty = 1; }
            if ((clock_bpm10() + 5u) / 10u + (uint32_t)clk_ext() * 1000u != bpm_seen) { bpm_seen = (clock_bpm10() + 5u) / 10u + (uint32_t)clk_ext() * 1000u; bottom_dirty = 1; }
            if (bottom_dirty) { bottom_dirty = 0; draw_bottom(); }
            if (fm1_ms - t_dial >= 40u) {       /* 25 pictures a second, only when something moved */
                int32_t tg = m_level * 300 >> 15;
                uint32_t sig;
                t_dial = fm1_ms;
                if (fm1_ms - t_boot < 1700u) tg = 1024;                    /* the ignition check: a full sweep */
                else if (IS_CHOP(cur_patch)) tg = clampi(m_level * 1100 >> 15, 0, 1024);
                else if (cur_patch < NV12) tg = clampi(tg + (m_on ? 90 : 0) + (int32_t)x_thr * 82 / 10, 0, 1024);
                else if (m_on) {
                    int32_t r = (int32_t)(pitch_q16(m_semis) >> 6);       /* Q10 */
                    int32_t nn = clampi((int32_t)m_note - 24, 0, 60) * 1024 / 60;
                    tg = clampi((clampi(r, 0, 4096) * (307 + (nn * 410 >> 10)) >> 10) + tg, 0, 1024);
                }
                needle += (tg - needle) * 3 / 8;
                if (tg - needle < 4 && needle - tg < 4) needle = tg;
                sig = m_on << 8 | (m_on ? (patch_mono(cur_patch) ? m_note : m_last) : 0u) | (clk_run ? 1u + (clk_tick / 24u) % 4u : 0u) << 9;
                if (needle / 3 != rpm_drawn || sig != dial_sig || needle > 985) { rpm_drawn = needle / 3; dial_sig = sig; draw_dial(needle); }
            }
        }
        idle_ok = 0;

        if ((pstore || (pt_dirty && !clk_run && fm1_ms - pt_t > (page == 3u ? 15000u : 2000u))) && quiet() && !clk_run && clk_req != 1u) {
            uint32_t bad = pt_save();
            if (pstore || bad) say(bad ? "NOT SAVED" : "SAVED", 0, 0);
            pstore = 0;
        }
        if ((store || (dirty && !clk_run && fm1_ms - t_change > 2000u)) && quiet() && !clk_run) {   /* only in silence: an erase stops the sound */
            capture(&set.now);
            settings_save(&set, sizeof set);
            if (store) { page = 0; redraw = 1; say("STORED ", gar_i + 1u, ""); }
            dirty = store = 0;
        }
    }
}
