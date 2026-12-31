/* SPDX-License-Identifier: GPL-3.0-only */
/* PATTERN: steps, chords, rests, lengths, the grid, live recording, timing, saving; then a fuzz of every control.
 *   pattern_test          the scenarios
 *   pattern_test SEED     two minutes of random keys, buttons, knobs: nothing may hang or leave its range */
#include <stdint.h>
static uint32_t tr_n; static struct { uint32_t t, c, n; } tr[400000];
static volatile uint32_t clk_tick_now(void);
#define NOTE_TRACE(c, a) do { if (tr_n < 400000u) { tr[tr_n].t = clk_tick_now(); tr[tr_n].c = c; tr[tr_n++].n = a; } } while (0)
#define main host_main
#include "../firmware/src/vittoria.c"
#undef main
static volatile uint32_t clk_tick_now(void) { return clk_tick; }
static host_ev_t ev[60000]; static uint32_t nev, bad, fuzz;
static void add(uint32_t t, int btn, int enc, int n, uint32_t keys, int iskeys)
{ host_ev_t e = {t, iskeys ? keys : 0, btn, 0, 0, 0, (int8_t)enc, (int8_t)n}; ev[nev++] = e; }
#define BTN(t, b) add(t, b, -1, 0, 0, 0)
#define ENC(t, e, n) add(t, -1, e, n, 0, 0)
#define KEYS(t, m) add(t, -1, -1, 0, m, 1)
#define CHECK(x) do { if (!(x)) { bad++; printf("  FAILED line %d: %s\n", __LINE__, #x); } } while (0)
static uint32_t C(uint32_t k) { return 64u + k; }                       /* key k as a pattern keeps it */
#define K0 ((uint32_t)patch_key0(0))
#define ST(len, a, b_, c_) ((uint32_t)(len) << 24 | (uint32_t)(c_) << 16 | (uint32_t)(b_) << 8 | (uint32_t)(a))
static void range(void)
{
    uint32_t i, k;
    for (i = 0; i < NPAT; i++) {
        const pat_t *p = &pat[i];
        CHECK(p->bars == 1 || p->bars == 2 || p->bars == 4 || p->bars == 8); CHECK(p->grid == 8 || p->grid == 16); CHECK(p->len >= 1 && p->len <= p->bars * 16u);
        for (k = 0; k < PSLOT; k++) { uint32_t s = p->st[k]; CHECK(!(s & 0x808080u)); CHECK(!s || (PS_LEN(s) >= 1 && PS_LEN(s) <= PSLOT && PS_NOTE(s, 0))); }
    }
    CHECK(pt_cur < pt_slots());
}
static void at_end(void)
{
    uint32_t i, k, n = 0, gates = 0;
    static pat_t was[NPAT];
    range();
    for (i = 0; i < XV; i++) gates += xv[i].on && xv[i].gate;
    for (i = 0; i < NV; i++) gates += vo[i].on && vo[i].gate;
    CHECK(!clk_run); CHECK(!gates);                                    /* nothing hangs */
    if (fuzz) { printf("fuzz %u: %u notes, %s\n", fuzz, tr_n, bad ? "BAD" : "ok"); fflush(stdout); _exit(bad != 0); }
    /* pattern 1: key 0, chord 4 7 11 (a fourth key replaces nothing new: three at most), a rest, key 2 for two steps, 1/16 */
    CHECK(pat[0].st[0] == ST(1, C(0), 0, 0));
    CHECK(pat[0].st[1] == ST(1, C(4), C(7), C(11)));
    CHECK(pat[0].st[2] == 0);
    CHECK(pat[0].st[3] == ST(2, C(2), 0, 0));
    CHECK(pat[0].st[4] == 0); CHECK(pat[0].st[5] == ST(2, C(5), 0, 0));
    CHECK(pat[0].bars == 1 && pat[0].grid == 16);
    /* pattern 2: live at 120, 1/8: quarter notes, the third one long */
    CHECK(pat[1].grid == 8 && pat[1].bars == 2);
    CHECK(pat[1].st[0] == ST(2, C(0), 0, 0)); CHECK(pat[1].st[4] == ST(2, C(3), 0, 0)); CHECK(pat[1].st[8] == ST(8, C(7), 0, 0)); CHECK(pat[1].st[18] == ST(2, C(10), 0, 0));
    for (i = 0, k = 0; i < PSLOT; i++) k += pat[1].st[i] != 0; CHECK(k == 4);
    /* pattern 3: cleared */
    for (i = 0, k = 0; i < PSLOT; i++) k += pat[2].st[i] != 0; CHECK(k == 0);
    /* saved: a power-off gives them back */
    memcpy(was, (void *)pat, sizeof was); memset((void *)pat, 0x55, sizeof pat); pt_load(); CHECK(!memcmp(was, (void *)pat, sizeof was));
    /* timing: the first playing of pattern 1, two rounds: each note on its tick, off a tick before its end */
    {
        static const struct { uint8_t t, c, k; } W[] = {{0,1,0},{5,2,0},{6,1,4},{6,1,7},{6,1,11},{11,2,4},{11,2,7},{11,2,11},{18,1,2},{29,2,2},{30,1,5},{41,2,5}};
        uint32_t base = 0, w = 0, r;
        for (i = 0; i < tr_n && !(tr[i].c == Q_ON && tr[i].t); i++) ;    /* the first note with the clock running */
        for (r = 0; r < 2u; r++) for (w = 0; w < sizeof W / sizeof W[0]; w++, i++) {
            uint32_t t = tr[i].t - 1u;                                  /* (clk_tick has moved on: a block holds one tick here) */
            if (!w && !r) base = t;
            if (t - base > r * 96u + W[w].t + 1u || t - base < r * 96u + W[w].t || tr[i].c != W[w].c || tr[i].n != K0 + W[w].k) { bad++; printf("  note %u.%u: tick %u cmd %u note %u, want %u %u %u\n", r, w, t - base, tr[i].c, tr[i].n, r * 96u + W[w].t, W[w].c, K0 + W[w].k); }
            n++;
        }
    }
    printf("steps, chords, rests, lengths, live, clear, save, timing (%u notes): %s\n", n, bad ? "BAD" : "ok");
    fflush(stdout); _exit(bad != 0);
}
int main(int argc, char **argv)
{
    uint32_t t = 1500, i;
    atexit(at_end);
    host_out = "build/host/pattern";
    if (argc > 1) {
        uint32_t keys = 0;
        fuzz = (uint32_t)atoi(argv[1]); srand(fuzz);
        while (t < 120000u) {
            int r = rand() % 100;
            if (r < 55) { keys = rand() % 3 ? keys ^ 1u << rand() % 27 : 0; KEYS(t, keys); }
            else if (r < 75) { int d = rand() % 7 - 3; ENC(t, rand() % 7, d ? d : 1); }
            else if (r < 82) BTN(t, BTN_SEQ); else if (r < 88) BTN(t, BTN_REC); else BTN(t, rand() % 14);
            t += (uint32_t)(rand() % 160);
        }
        KEYS(t, 0); BTN(t + 100, BTN_HOME); BTN(t + 200, BTN_SEQ); BTN(t + 300, BTN_SAVE); BTN(t + 700, BTN_SAVE);
        end_ms = t + 9000;
    } else {
        BTN(t, BTN_SEQ); t += 100;
        KEYS(t, 1u << 0); KEYS(t + 80, 0); t += 200;
        KEYS(t, 1u << 4); KEYS(t + 20, 1u << 4 | 1u << 7); KEYS(t + 40, 1u << 4 | 1u << 7 | 1u << 11); KEYS(t + 90, 0); t += 200;
        BTN(t, BTN_SEL); t += 100;
        ENC(t, ENC_KNOB1, 1); t += 50;
        KEYS(t, 1u << 2); KEYS(t + 80, 0); t += 200;
        KEYS(t, 1u << 5); KEYS(t + 80, 0); t += 200;
        ENC(t, ENC_KNOB2, -1); ENC(t + 50, ENC_KNOB2, 1); ENC(t + 100, ENC_KNOB3, 1); ENC(t + 150, ENC_KNOB3, -1); t += 1500;   /* there and back: nothing lost */
        BTN(t, BTN_PLAY); t += 5000; BTN(t, BTN_PLAY); t += 500;
        ENC(t, ENC_ALGORITHM, 1); ENC(t + 20, ENC_KNOB2, -1); ENC(t + 40, ENC_KNOB3, 1); ENC(t + 60, ENC_KNOB4, -10); t += 300;   /* 130 - 10 */
        BTN(t, BTN_REC); t += 2000;                                     /* 4 clicks at 120, then: */
        KEYS(t - 20, 1u << 0); KEYS(t + 150, 0);                        /* a little early */
        KEYS(t + 530, 1u << 3); KEYS(t + 700, 0);                       /* a little late */
        KEYS(t + 1010, 1u << 7); KEYS(t + 2010, 0);
        KEYS(t + 2270, 1u << 10); KEYS(t + 2400, 0);
        t += 3500; BTN(t, BTN_REC); t += 100;
        KEYS(t, 1u << 20); KEYS(t + 80, 0); t += 300;                   /* playing along: writes nothing */
        BTN(t, BTN_PLAY); t += 500;
        ENC(t, ENC_ALGORITHM, 1); t += 100;
        for (i = 0; i < 20u; i++) { KEYS(t, 1u << i); KEYS(t + 40, 0); t += 80; }
        BTN(t, BTN_FX); BTN(t + 300, BTN_FX); t += 600;
        BTN(t, BTN_SAVE); t += 4000;
        end_ms = t;
    }
    for (i = 1; i < nev; i++) { host_ev_t x = ev[i]; uint32_t j = i; while (j && ev[j - 1u].t > x.t) { ev[j] = ev[j - 1u]; j--; } ev[j] = x; }
    script = ev; script_n = nev;
    app_main();
    return 1;
}
