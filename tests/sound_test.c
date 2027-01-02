/* SPDX-License-Identifier: GPL-3.0-only */
/* 0.6's sound controls through app_audio: every routing on every FM sound, every filter kind at its extremes, every
 * oscillator in every V12 sound, the SHAPE's ends. Nothing may hang, overflow (UBSan) or fall silent. */
#define main host_main
#include "../firmware/src/vittoria.c"
#undef main
static int32_t out[512];
static void rest(void) { setup_t x; snd_rest(&x); snd_apply(&x); x_gear = 1; x_thr = 0; x_morph = 50; x_drv = p_drive = 50; }
static uint32_t bad;
static double run(const char *what, uint32_t a, uint32_t b, uint32_t n, uint32_t ms_on, int must)   /* a chord; dB */
{
    static const uint8_t N[3] = {60, 64, 67};
    uint32_t i, k, on = ms_on * 441u / 2560u, c = 0; double e = 0; int32_t pk = 0;
    push(Q_PATCH, n, 0);
    for (k = 0; k < on + 60u; k++) {
        if (k == 6u) for (i = 0; i < 3u; i++) push(Q_ON, N[i] - (patch_mono(n) ? 24 : 0), 100);
        if (k == on) push(Q_PANIC, 0, 0);
        for (i = 0; i < 512u; i++) out[i] = 0;
        app_audio(out, 256);
        for (i = 0; i < 512u; i++) { int32_t v = out[i] < 0 ? -out[i] : out[i]; if (v > pk) pk = v; if (k > 7u && k < on) { e += (double)out[i] * out[i]; c++; } }
    }
    e = 10 * log10(e / c / 1.07e9 + 1e-12);
    if (m_on || pk > 32767 || (must && e < -50)) { bad++; printf("BAD %s %u/%u %s: %.1f dB peak %d on %d\n", what, a, b, patch_name(n), e, pk, (int)m_on); }
    return e;
}
int main(void)
{
    uint32_t n, a, i; double lo, hi, d;
    clk_tempo = 130; rest();
    for (n = NP5; n < NPATCH; n++) { rest(); printf("%-17s %5.1f dB, algorithm %u\n", patch_name(n), run("sound", 0, 0, n, 700, 1), FML_ALG[n - NP5] + 1u); }
    for (n = NV12; n < NV12 + 3u; n++) { rest(); printf("%-17s %5.1f dB\n", patch_name(n), run("sound", 0, 0, n, 700, 1)); }
    for (a = 1; a <= 32u; a++) for (lo = 99, hi = -99, i = 0; i < NFML + 3u; i++) {
        rest(); s_alg = a; d = run("algorithm", a, 0, i < 3u ? NV12 + i : NP5 + i - 3u, 250, 1); if (d < lo) lo = d; if (d > hi) hi = d;
        if (i == NFML + 2u) printf("algorithm %2u  %5.1f .. %5.1f dB\n", a, lo, hi);
    }
    for (a = 1; a < NFT; a++) for (i = 0; i < 16u; i++) for (n = 0; n < NPATCH; n += 9u) {
        rest(); s_ft = a; s_cut = i & 1u ? 100 : 0; s_res = i & 2u ? 100 : 0; s_env = i & 4u ? 100 : 0; s_lfo = i & 8u ? 100 : 0;
        run("filter", a, i, n, 200, 0);
    }
    for (a = 1; a < NFT; a++) for (i = 0; i < 2u; i++) { rest(); s_ft = a; s_cut = 55; s_res = i ? 90 : 20; printf("%-8s res %2u  %5.1f dB\n", FT_NAME[a], i ? 90u : 20u, run("filter mid", a, i, 0, 400, 1)); }
    for (a = 1; a < NOSC; a++) for (lo = 99, hi = -99, n = 0; n < NV12; n++) {
        rest(); s_osc = a; d = run("oscillator", a, 0, n, 400, 1); if (d < lo) lo = d; if (d > hi) hi = d;
        if (n == NV12 - 1u) printf("%-10s %5.1f .. %5.1f dB over the V12 sounds\n", OSC_NAME[a], lo, hi);
    }
    for (i = 0; i < 16u; i++) for (n = 0; n < NPATCH; n += 3u) {
        rest(); s_atk = i & 1u ? 100 : 0; s_dec = i & 2u ? 100 : 0; s_sus = i & 4u ? 100 : 0; s_rel = i & 8u ? 100 : 0;
        run("shape", i, 0, n, 300, 0);
    }
    for (a = 1; a <= 32u; a += 3u) for (i = 0; i < NFML + 3u; i++) { rest(); s_alg = a; s_det = s_fbk = 100; run("detune, feedback", a, 0, i < 3u ? NV12 + i : NP5 + i - 3u, 250, 1); }
    for (a = 2; a <= 6u; a++) for (n = NV12 + 3u; n < NP5; n++) { rest(); x_gear = a; run("roll", a, 0, n, 400, 1); }
    {                                           /* 0.5's settings and GARAGE are taken over */
        static struct { uint8_t ver, ch, sync_int, click; setup2_t now, gar[NGAR]; } o5;
        o5.ver = 2; o5.ch = 5; o5.now.patch = 44; o5.now.drive = 61; o5.now.gear = 3; o5.now.tempo = 99; o5.now.seed = 77; o5.now.accel = 900; o5.now.morph = 40;
        o5.gar[3] = o5.now; o5.gar[3].used = 1; o5.gar[3].patch = 50; o5.gar[3].tempo = 141;
        settings_save(&o5, sizeof o5); set_load();
        i = set.ch == 5u && set.now.o.patch == 44u && set.now.o.drive == 61u && set.now.o.seed == 77u && set.now.cut == 100u && set.now.atk == 50u
            && set.gar[3].o.used && set.gar[3].o.patch == 50u && set.gar[3].o.tempo == 141u && !set.gar[3].ft && !set.gar[2].o.used;
        apply(&set.gar[3]); s_ft = FT_COMB; s_cut = 33; s_alg = 9; capture(&set.gar[4]); settings_save(&set, sizeof set);
        for (a = 0; a < sizeof set; a++) ((uint8_t *)&set)[a] = 0;
        set_load(); i = i && set.gar[4].ft == FT_COMB && set.gar[4].cut == 33u && set.gar[4].alg == 9u && set.gar[4].o.patch == 50u && set.now.o.drive == 61u;
        printf("settings of 0.5 taken over, 0.6's kept: %s\n", i ? "ok" : "BAD"); bad += !i;
    }
    printf(bad ? "%u BAD\n" : "sound controls: all clean\n", bad);
    return bad != 0;
}
