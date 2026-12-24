/* SPDX-License-Identifier: GPL-3.0-only */
/* every sound through app_audio: chords, extreme notes and knobs; no overflow (UBSan), no stuck voice, sane levels */
#define main host_main
#include "../firmware/src/vittoria.c"
#undef main
int main(void)
{
    static int32_t out[512];
    uint32_t n, t, b, i, bad = 0;
    clk_tempo = 130;
    for (n = 0; n < NPATCH; n++) for (t = 0; t < 4; t++) {
        static const uint8_t N[4][6] = {{60, 64, 67, 71, 74, 77}, {24, 27, 31, 34, 36, 39}, {96, 103, 108, 115, 120, 127}, {0, 12, 60, 127, 48, 36}};
        int32_t pk = 0, tail = 0; double e = 0; uint32_t c = 0;
        x_thr = t == 0 ? 0 : 100; x_drv = p_drive = t == 0 ? 50 : t == 1 ? 100 : 0; x_gear = t == 0 ? 1 : 6; x_morph = t == 2 ? 100 : t == 3 ? 0 : 50;
        push(Q_PATCH, n, 0);
        for (b = 0; b < 1000; b++) {
            if (b == 10) for (i = 0; i < 6; i++) push(Q_ON, N[t][i], 100);
            if (b == 200) for (i = 0; i < 6; i++) push(Q_OFF, N[t][i], 0);
            if (b == 990) push(Q_PANIC, 0, 0);
            for (i = 0; i < 512; i++) out[i] = 0;
            app_audio(out, 256);
            for (i = 0; i < 512; i++) { int32_t a = out[i] < 0 ? -out[i] : out[i]; if (a > pk) pk = a; if (b > 980 && b < 990 && a > tail) tail = a; if (b > 20 && b < 200) { e += (double)out[i] * out[i]; c++; } }
        }
        for (b = 0; b < 40; b++) app_audio(out, 256);
        if (m_on || pk > 32767) { bad++; printf("BAD "); }
        if (t == 0 || m_on || pk > 32767) printf("%2u %-17s chord %5.1f dB peak %5d tail %d\n", n + 1, patch_name(n), 10 * log10(e / c / 1.07e9 + 1e-12), pk, tail);
    }
    printf(bad ? "%u BAD\n" : "stress: all %u clean\n", bad ? bad : NPATCH * 4);
    return bad != 0;
}
