/* SPDX-License-Identifier: GPL-3.0-only */
/* PATTERN, the sequencer you write yourself: 8 patterns of 1, 2, 4 or 8 bars in 4/4, up to 3 notes a step.
 * A pattern is always 16 slots a bar; the 1/8 grid shows and writes every second one, so changing the grid or the number
 * of bars never loses a note. This half plays (audio ISR); pattern_ui.h writes and draws (main loop).
 * A slot: three notes (0 none, else the distance from the sound's lowest key + 64, so a pattern follows the sound's own
 * octave), then the length in slots. One 32-bit store: the ISR never sees half a step. */
#define NPAT 8u
#define PSLOT 128u
#define PAT_VER 1u
typedef struct { uint8_t ver, bars, grid, len; volatile uint32_t st[PSLOT]; } pat_t;   /* grid 8 or 16; len: of the next note, in slots */
_Static_assert(sizeof(pat_t) <= SECTOR_MAX && NPAT <= NBLOB, "a pattern fits a blob");
static pat_t pat[NPAT];
static volatile uint32_t p_src, p_pat;          /* PLAY plays: 0 AUTOPILOT, 1 pattern p_pat */
static volatile uint32_t p_rec, p_cin;          /* 1 starting, 2 recording (the click is on); the count-in, in ticks */
static volatile int32_t p_key0;                 /* the sound's lowest key */
#define PS_NOTE(s, k) ((s) >> (8u * (k)) & 127u)
#define PS_LEN(s) ((s) >> 24)
#define PA 12u
static struct { uint8_t note; uint16_t left; } pa[PA];   /* what the pattern holds down, ticks to go */

static void pat_note(uint32_t note, uint32_t ticks, uint32_t ofs)
{
    uint32_t i, k = 0, best = 0xFFFFFFFFu;
    for (i = 0; i < PA; i++) {                  /* the same note again, a free place, the one that ends first */
        uint32_t s = !pa[i].left ? 1u : pa[i].note == note ? 0u : 2u + pa[i].left;
        if (s < best) { best = s; k = i; }
    }
    if (pa[k].left) tq_put(ofs, Q_OFF, pa[k].note);
    pa[k].note = (uint8_t)note; pa[k].left = (uint16_t)ticks;
    tq_put(ofs, Q_ON, note);
}
static void pat_release(uint32_t ofs)           /* the notes whose time is up; every tick, whatever PLAY plays */
{
    uint32_t i;
    for (i = 0; i < PA; i++) if (pa[i].left && --pa[i].left == 0u) tq_put(ofs, Q_OFF, pa[i].note);
}
static void pat_tick(uint32_t tick, uint32_t ofs)
{
    const pat_t *p = &pat[p_pat % NPAT];
    uint32_t s, k;
    if (tick < p_cin || (tick -= p_cin) % 6u) return;
    s = p->st[tick / 6u % (p->bars * 16u)];
    if (!PS_LEN(s)) return;
    for (k = 0; k < 3u; k++)
        if (PS_NOTE(s, k)) {
            int32_t n = p_key0 + (int32_t)PS_NOTE(s, k) - 64;
            if (n >= 0 && n < 128) pat_note((uint32_t)n, PS_LEN(s) * 6u - 1u, ofs);   /* a breath before the next one */
        }
}
