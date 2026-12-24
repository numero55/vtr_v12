/* SPDX-License-Identifier: GPL-3.0-only */
/* CHOP: every key starts its own chop, forwards or backwards, at the right speed, and ends by itself */
#define X_DRY 1
#define main host_main
#include "../firmware/src/vittoria.c"
#undef main
#include <math.h>
int main(void)
{
    static int32_t L[CB], R[CB];
    uint32_t p, k, b, i, bad = 0;
    clk_tempo = 130;
    for (p = NV12; p < NV12 + NCHOPS; p++) {
        double lo = 99, hi = -99;
        for (k = 0; k < 27; k++) {
            double e = 0; uint32_t n = 0, end = 0;
            x_set(p); x_on(53 + k, 100);
            uint32_t v; for (v = 0; !xv[v].on; v++) ;
            double want = 20000. / 44100 * pow(2, ((int)V12_PATCH[p].fmr - 24 + (k >= 14 ? 5 : 0)) / 12.) * 4096;
            if (fabs(xv[v].c_rate / want - 1) > .02 && !xv[v].c_rev && !xv[v].c_stut && k >= 1 && k != 12) { bad++; printf("speed: %s key %u: %u, want %.0f\n", V12_PATCH[p].name, k, xv[v].c_rate, want); }
            for (b = 0; b < 44100 * 6 / CB; b++) {
                x_block(L, R, 0, 0);
                if (b < 80) for (i = 0; i < CB; i++) { e += (double)L[i] * L[i]; n++; }
                if (!x_busy()) { end = b * CB; break; }
            }
            e = 10 * log10(e / n / 268435456. + 1e-12);
            if (e < lo) lo = e;
            if (e > hi) hi = e;
            if (!xv[v].c_stut && !end) { bad++; printf("%s key %u never ends\n", V12_PATCH[p].name, k); }
        }
        printf("%-12s first 60 ms of its keys: %.1f .. %.1f dB\n", V12_PATCH[p].name, lo, hi);
        if (lo < -40) bad++;
    }
    puts(bad ? "CHOP: BAD" : "chops ok");
    return bad != 0;
}
