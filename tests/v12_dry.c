/* SPDX-License-Identifier: GPL-3.0-only */
/* every V12 sound, one note, before the effects: raw float stereo to stdout (tests/v12_compare.mjs) */
#define X_DRY 1
#define main host_main
#include "../firmware/src/vittoria.c"
#undef main
int main(int c, char **v)
{
    uint32_t n = (uint32_t)atoi(v[1]), note = (uint32_t)atoi(v[2]), chord = c > 3 ? (uint32_t)atoi(v[3]) : 0, b, s, k;
    static int32_t L[CB], R[CB];
    x_set(n); x_silence();
    for (b = 0; b < 100; b++) x_block(L, R, 0, 0);
    x_on(note, 100);
    for (k = 1; k < chord; k++) x_on(note + 4 * k, 100);
    for (b = 0; b < 44100 * 14 / 10 / CB; b++) {
        if (b == 44100 / CB) { x_off(note); for (k = 1; k < chord; k++) x_off(note + 4 * k); }
        x_block(L, R, 0, 0);
        for (s = 0; s < CB; s++) { float o[2] = {L[s] / 16384.f, R[s] / 16384.f}; fwrite(o, 4, 2, stdout); }
    }
    return 0;
}
