/* SPDX-License-Identifier: GPL-3.0-only */
/* 0.6: what the knobs do to any sound. The FILTER (nine kinds, over the whole voice mix, with an envelope and an LFO on
 * the beat), the SHAPE (attack, decay, sustain, release, around what the preset has), the oscillator of a V12 sound,
 * the routing of an FM sound, CHOP's roll. At their rest positions nothing here changes a sample.
 * The main loop writes, the audio ISR reads. */
#pragma once
enum { FT_OFF, FT_LOW12, FT_LOW24, FT_HIGH12, FT_HIGH24, FT_BAND, FT_NOTCH, FT_PEAK, FT_VOWEL, FT_COMB, NFT };
static const char *const FT_NAME[NFT] = {"OFF", "LOW 12", "LOW 24", "HIGH 12", "HIGH 24", "BAND", "NOTCH", "PEAK", "VOWEL", "COMB"};
static const char *const OSC_NAME[NOSC] = {"PRESET", "SUPERSAW", "PULSE", "FM", "ADDITIVE", "WAVETABLE", "PLUCK", "GRAIN"};
static volatile uint32_t s_det, s_fbk;                   /* FM sounds: the operators drift apart; more feedback than the sound has */
static volatile uint32_t s_ft, s_cut = 100, s_res, s_env = 50, s_lfo;   /* FILTER; env: 50 = none */

/* ---- the filter */
static svf_t f_s[2][3];
static co_t f_co[3];
static int16_t f_cb[2][2048] __attribute__((section(".pool")));
static uint32_t f_w, f_per, f_lph, f_run, f_was, f_xf;   /* f_xf: fades a new kind in, Q12 */
static int32_t f_note = 135 << 12, f_ev, f_wet;
static void flt_trig(void) { f_ev = 32768; }
static void flt_block(int32_t *L, int32_t *R)            /* CB frames, Q12 */
{
    uint32_t i, s, ty = s_ft, any = 0, c;
    int32_t k, tg, kk, res = (int32_t)s_res;
    f_ev -= (f_ev * 90 >> 15) + (f_ev > 0);               /* ~260 ms */
    if (f_ev < 0) f_ev = 0;
    {
        uint32_t q = clk_ext_quarter ? clk_ext_quarter : 60u * FS / (clk_tempo ? clk_tempo : 120u);
        f_lph += 0xFFFFFFFFu / q * CB;                    /* once a beat */
    }
    if (ty != f_was) {
        uint8_t *b = (uint8_t *)f_s;
        for (i = 0; i < sizeof f_s; i++) b[i] = 0;
        if (ty == FT_COMB) f_run = 0;
        f_was = ty; f_xf = 0;
    }
    if (ty == FT_OFF || ty >= NFT) return;
    for (s = 0; s < CB; s++) any |= (uint32_t)(L[s] | R[s]);
    if (any) f_run = FS * 3u; else if (f_run) f_run = f_run > CB ? f_run - CB : 0u;
    if (!f_run) return;
    tg = (22 << 12) + (int32_t)s_cut * 4628 + (int32_t)(((int64_t)f_ev * ((int32_t)s_env - 50) * 5243) >> 15)   /* +-64 semitones */
         + (V_SIN[f_lph >> 20] >> 3) * (int32_t)s_lfo * 30 / 100;
    if (tg < 22 << 12) tg = 22 << 12;
    if (tg > 135 << 12) tg = 135 << 12;
    f_note += (tg - f_note) >> 2;
    k = 205 + (100 - res) * (100 - res) * 5588 / 10000;    /* Q .7 .. 20 */
    if (ty == FT_VOWEL) {                                 /* the cutoff walks A E I O U */
        int32_t vw = (f_note - (22 << 12)) / 29, f; uint32_t v;
        if (vw < 0) vw = 0;
        if (vw > 15900) vw = 15900;
        v = (uint32_t)vw >> 12; f = vw & 4095;
        for (i = 0; i < 3u; i++)
            svf_set(&f_co[i], V12_VOW[v * 3u + i] + (((V12_VOW[v * 3u + 3u + i] - V12_VOW[v * 3u + i]) >> 2) * f >> 10),
                    (int32_t)V12_VOWK[v * 3u + i] + (((int32_t)V12_VOWK[v * 3u + 3u + i] - (int32_t)V12_VOWK[v * 3u + i]) * f >> 12));
    } else if (ty == FT_COMB) {
        uint32_t inc = (uint32_t)(((uint64_t)INC_A4 * pitch_q16(f_note - (69 << 12))) >> 16);
        f_per = 0xFFFFFFFFu / (inc >> 8);
        if (f_per > 2000u << 8) f_per = 2000u << 8;
        if (f_per < 2u << 8) f_per = 2u << 8;
    } else {
        svf_set(&f_co[0], f_note, k);
        if (ty == FT_LOW24 || ty == FT_HIGH24) svf_set(&f_co[1], f_note, 5793);
    }
    kk = f_co[0].k;
    f_wet = 1400 + res * 26;
    for (c = 0; c < 2u; c++) {
        int32_t *o = c ? R : L, x, y;
        svf_t *f = f_s[c];
        uint32_t xf = f_xf, w = f_w;
        for (s = 0; s < CB; s++) {
            x = o[s];
            if (x > 12288) x = 12288;
            if (x < -12288) x = -12288;
            switch (ty) {
            case FT_LOW12: svf_tick(f, f_co, x * 64); y = f->lp >> 6; break;
            case FT_LOW24: svf_tick(f, f_co, x * 64); svf_tick(f + 1, f_co + 1, f->lp); y = f[1].lp >> 6; break;
            case FT_HIGH12: svf_tick(f, f_co, x * 64); y = (x * 64 - (int32_t)(((int64_t)f->bp * kk) >> 12) - f->lp) >> 6; break;
            case FT_HIGH24:
                svf_tick(f, f_co, x * 64); y = x * 64 - (int32_t)(((int64_t)f->bp * kk) >> 12) - f->lp;
                svf_tick(f + 1, f_co + 1, y); y = (y - (int32_t)(((int64_t)f[1].bp * 5793) >> 12) - f[1].lp) >> 6; break;
            case FT_BAND: svf_tick(f, f_co, x * 64); y = (int32_t)(((int64_t)f->bp * kk) >> 17); break;   /* x2: what is left of a band is thin */
            case FT_NOTCH: svf_tick(f, f_co, x * 64); y = x - (int32_t)(((int64_t)f->bp * kk) >> 18); break;
            case FT_PEAK: svf_tick(f, f_co, x * 64); y = x * 3 / 4 + (int32_t)(((int64_t)f->bp * kk) >> 17); break;
            case FT_VOWEL:
                svf_tick(f, f_co, x * 64); svf_tick(f + 1, f_co + 1, x * 64); svf_tick(f + 2, f_co + 2, x * 64);
                y = (NBP(f[0], f_co[0]) + NBP(f[1], f_co[1]) * 3 / 4 + NBP(f[2], f_co[2]) / 2) >> 6;
                y = (x * (4000 - f_wet) >> 12) + (y * f_wet >> 10);
                break;
            default: {                                    /* COMB: a short echo that sings at the cutoff's note */
                uint32_t r = (w << 8) + (2048u << 8) - f_per, ri = r >> 8;
                int32_t a = f_cb[c][ri & 2047u], b = f_cb[c][(ri + 1u) & 2047u];
                a += ((b - a) * (int32_t)(r & 255u)) >> 8;
                y = x + (a * (res * 38) >> 12);           /* feedback up to .93 */
                f_cb[c][w & 2047u] = (int16_t)sat16(y);
                w++;
                y = y * (5200 - res * 24) >> 13;
            }
            }
            if (xf < 4096u) { y = x + ((y - x) * (int32_t)xf >> 12); xf += 8u; }
            o[s] = y;
        }
        if (c) { f_xf = xf; f_w = w & 2047u; }
    }
}
static void flt_wipe(void) { f_was = NFT; }               /* (the next block starts the filter afresh) */
