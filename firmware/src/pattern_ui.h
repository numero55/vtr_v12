/* SPDX-License-Identifier: GPL-3.0-only */
/* PATTERN's page (pattern.h plays it).
 *
 *   keys          write a note, or hold up to three: a chord. Let go: on to the next step
 *   SELECT        moves along the steps         SEL   a rest here, on to the next
 *   KNOB 1        LEN: the step's length, and of the notes to come    KNOB 2   GRD: 1/8 or 1/16
 *   KNOB 3        BAR: 1, 2, 4, 8               KNOB 4   tempo        ALGORITHM   pattern 1..8     PRESETS   the sound
 *   PLAY          plays it                      REC   live: a bar of clicks, then what you play lands on the grid
 *                 (afterwards the keys only play, until SELECT moves or it stops)
 *   SAVE          keeps it                      FX FX clears it      SEQ, HOME   the dashboard (the pattern plays on) */
#define C_RED RGB(255, 70, 80)
enum { PD_HEAD = 1, PD_GRID = 2, PD_INFO = 4, PD_HINT = 8, PD_CELLS = 16, PD_ALL = 31 };
static uint32_t pt_dirty, pt_draw, pt_t;        /* patterns to save (bits); what to draw; the last change */
static uint32_t pt_cur, pt_ent, pt_n, pt_held;  /* the cursor (slot); the step the held keys write, their number, their mask */
static uint32_t pt_clear_t;
static uint32_t pt_jam;                          /* just recorded and still playing: the keys only play, until SELECT moves or it stops */
static struct { uint8_t st, code, slot; uint32_t t0, dur, due; } pt_live[27];   /* recording: 1 held, 2 let go (dur ticks); written once
                                                 * its step has passed (tick due), else it would sound twice */

static pat_t *pt(void) { return &pat[p_pat % NPAT]; }
static uint32_t pt_slots(void) { return pt()->bars * 16u; }
static uint32_t pt_unit(void) { return pt()->grid == 8u ? 2u : 1u; }
static void pt_changed(void) { pt_dirty |= 1u << (p_pat % NPAT); pt_t = fm1_ms; pt_draw |= PD_GRID | PD_INFO | PD_CELLS; }
static void pt_blank(pat_t *p)
{
    uint32_t i;
    for (i = 0; i < PSLOT; i++) p->st[i] = 0;
    p->ver = PAT_VER; p->bars = 1; p->grid = 16; p->len = 1;
}
static void pt_load(void)
{
    uint32_t i, k;
    for (i = 0; i < NPAT; i++) {
        pat_t *p = &pat[i];
        pt_blank(p);
        if (blob_load(i, p, sizeof *p)) continue;
        if (p->ver != PAT_VER || (p->bars != 1u && p->bars != 2u && p->bars != 4u && p->bars != 8u) || (p->grid != 8u && p->grid != 16u)) { pt_blank(p); continue; }
        if (!p->len || p->len > PSLOT) p->len = 1;
        for (k = 0; k < PSLOT; k++) if (PS_LEN(p->st[k]) > PSLOT || !(p->st[k] & 0x7F7F7Fu)) p->st[k] = 0;
    }
}
static uint32_t pt_save(void)                   /* the changed ones; only in silence. 1: the flash said no */
{
    uint32_t i, bad = 0;
    for (i = 0; i < NPAT; i++) if (pt_dirty >> i & 1u) {
        if (blob_save(i, (const void *)&pat[i], sizeof pat[i])) bad = 1; else pt_dirty &= ~(1u << i);
    }
    if (bad) pt_dirty = 0;                      /* (they stay in RAM; the next change tries again) */
    return bad;
}
static uint32_t pt_code(uint32_t note)          /* a key as a pattern keeps it (CHOP: without the octave, which it ignores) */
{
    return (uint32_t)clampi((int32_t)note - p_key0 + 64, 1, 127);
}
static uint32_t pt_add(uint32_t s, uint32_t c, uint32_t len)   /* one more note in a step; a fourth takes the third's place */
{
    uint32_t k;
    for (k = 0; k < 3u; k++) if (PS_NOTE(s, k) == c) break;
    if (k == 3u) {
        for (k = 0; k < 2u && PS_NOTE(s, k); k++) ;
        s = (s & ~(127u << (8u * k))) | c << (8u * k);
    }
    if (len < PS_LEN(s)) len = PS_LEN(s);
    return (s & 0xFFFFFFu) | len << 24;
}
static void pt_put(uint32_t slot, uint32_t s)   /* a step written on the grid as it is shown: 1/8 owns both its slots */
{
    pt()->st[slot] = s;
    if (pt_unit() == 2u) pt()->st[slot | 1u] = 0;
    pt_changed();
}
static void pt_move(int32_t e)
{
    int32_t n = (int32_t)(pt_slots() / pt_unit()), c = ((int32_t)(pt_cur / pt_unit()) + e) % n;
    pt_cur = (uint32_t)(c < 0 ? c + n : c) * pt_unit();
    pt_draw |= PD_GRID | PD_INFO | PD_CELLS;
}
static void pt_fit(void)                        /* the grid or the bars changed: the cursor and LEN onto it */
{
    pat_t *p = pt();
    pt_cur = pt_cur % pt_slots() / pt_unit() * pt_unit();
    if (p->len < pt_unit()) p->len = (uint8_t)pt_unit();
    if (p->len > pt_slots()) p->len = (uint8_t)pt_slots();
    pt_n = pt_held = 0;
    pt_draw |= PD_ALL;
}

/* ---- recording */
static void pt_commit(uint32_t k)
{
    uint32_t u = pt_unit() * 6u, d = clk_tick > pt_live[k].t0 ? clk_tick - pt_live[k].t0 : 0u, len, s;
    if (pt_live[k].st == 2u) d = pt_live[k].dur;
    len = (d + u / 2u) / u;
    len = (uint32_t)clampi((int32_t)(len ? len : 1u), 1, (int32_t)(pt_slots() / pt_unit())) * pt_unit();
    s = pt()->st[pt_live[k].slot];
    pt()->st[pt_live[k].slot] = pt_add(s, pt_live[k].code, len);
    pt_live[k].st = 0;
    pt_changed();
}
static void pt_rec_end(void)
{
    uint32_t k;
    for (k = 0; k < 27u; k++) if (pt_live[k].st) pt_commit(k);
    p_rec = 0; pt_jam = 1;
    pt_draw |= PD_HEAD | PD_HINT;
}
static void pt_rec_poll(void)
{
    uint32_t k;
    if (!p_rec) { if (!clk_run && clk_req != 1u) { p_cin = 0; if (pt_jam) { pt_jam = 0; pt_draw |= PD_HINT; } } return; }
    if (clk_run) { if (p_rec == 1u) { p_rec = 2; pt_draw |= PD_HEAD; } }
    else if (p_rec == 2u) { pt_rec_end(); return; }
    for (k = 0; k < 27u; k++) if (pt_live[k].st == 2u && (clk_tick > pt_live[k].due || clk_tick < pt_live[k].t0)) pt_commit(k);
}
static void pt_key(uint32_t on, uint32_t k, uint32_t note)   /* a key of the panel, on this page */
{
    if (p_rec) {
        uint32_t u = pt_unit() * 6u, q;
        int32_t pos = (int32_t)clk_tick - 1 - (int32_t)p_cin;
        if (on) {
            if (pt_live[k].st) pt_commit(k);
            if (p_rec != 2u || pos + (int32_t)(u / 2u) < 0) return;      /* still counting in */
            q = (uint32_t)(pos + (int32_t)(u / 2u)) / u;
            pt_live[k].st = 1; pt_live[k].code = (uint8_t)pt_code(note); pt_live[k].t0 = clk_tick;
            pt_live[k].slot = (uint8_t)(q * pt_unit() % pt_slots());
            pt_live[k].due = q * u + p_cin;
        } else if (pt_live[k].st == 1u) {
            pt_live[k].dur = clk_tick - pt_live[k].t0;
            pt_live[k].st = 2;
        }
        return;
    }
    if (on) {
        if (pt_jam) return;
        if (!pt_held) { pt_ent = pt_cur; pt_n = 0; }
        pt_held |= 1u << k;
        if (pt_n < 3u) { pt_put(pt_ent, pt_add(pt_n ? pt()->st[pt_ent] : 0u, pt_code(note), pt()->len)); pt_n++; }
    } else if (pt_held) {
        pt_held &= ~(1u << k);
        if (!pt_held && pt_n) {
            pt_n = 0;
            if (pt_cur == pt_ent) pt_move((int32_t)((PS_LEN(pt()->st[pt_ent]) + pt_unit() - 1u) / pt_unit()));
        }
    }
}

/* ---- the page */
static void pt_controls(uint32_t b, uint32_t *chg, uint32_t *store)
{
    pat_t *p = pt();
    int32_t e;
    if ((e = fm1_enc_take(ENC_SELECT)) != 0) { pt_move(e); if (pt_jam) { pt_jam = 0; pt_draw |= PD_HINT; } }
    if ((e = fm1_enc_take(ENC_ALGORITHM)) != 0) {
        if (p_rec) pt_rec_end();
        p_pat = (uint32_t)clampi((int32_t)p_pat + e, 0, (int32_t)NPAT - 1);
        p = pt(); pt_cur = 0; pt_fit(); *chg = 1;
    }
    if ((e = fm1_enc_take(ENC_KNOB1)) != 0) {
        uint32_t s = p->st[pt_cur], l = s ? PS_LEN(s) : p->len, u = pt_unit();
        l = (uint32_t)clampi((int32_t)((l + u - 1u) / u) + e, 1, (int32_t)(pt_slots() / u)) * u;
        p->len = (uint8_t)l;
        if (s) p->st[pt_cur] = (s & 0xFFFFFFu) | l << 24;
        pt_changed(); knob(1);
    }
    if ((e = fm1_enc_take(ENC_KNOB2)) != 0) {
        uint32_t g = e > 0 ? 16u : 8u;
        if (g != p->grid) { if (p_rec) pt_rec_end(); if (p->len == 2u && g == 16u) p->len = 1; p->grid = (uint8_t)g; pt_fit(); pt_changed(); }
        knob(2);
    }
    if ((e = fm1_enc_take(ENC_KNOB3)) != 0) {
        uint32_t n = e > 0 ? p->bars * 2u : p->bars / 2u;
        if (n >= 1u && n <= 8u) { if (p_rec) pt_rec_end(); p->bars = (uint8_t)n; pt_fit(); pt_changed(); }
        knob(3);
    }
    if ((e = fm1_enc_take(ENC_KNOB4)) != 0) { clk_tempo = (uint32_t)clampi((int32_t)clk_tempo + e, 40, 240); knob(4); *chg = 1; }
    if (b & 1u << BTN_SEL) { pt_put(pt_cur, 0); pt_move(1); }
    if (b & 1u << BTN_REC) {
        if (p_rec) { pt_rec_end(); say("RECORDED", 0, 0); }
        else {
            pt_n = pt_held = 0;
            if (!clk_run) { p_cin = 96; clock_start(); }   /* a bar of clicks first */
            p_rec = 1; say("PLAY ON THE CLICK", 0, 0);
        }
        pt_draw |= PD_HEAD;
    }
    if (b & 1u << BTN_FX) {
        if (pt_clear_t && fm1_ms - pt_clear_t < 2000u) {
            uint32_t i;
            for (i = 0; i < PSLOT; i++) p->st[i] = 0;
            pt_clear_t = 0; pt_cur = 0; pt_changed(); say("CLEARED", 0, 0);
        } else { pt_clear_t = fm1_ms | 1u; say("FX AGAIN TO CLEAR", 0, 0); }
    }
    if (b & 1u << BTN_SAVE) { if (p_rec) pt_rec_end(); pt_dirty |= 1u << p_pat; *store = 1; clock_stop(); push(Q_PANIC, 0, 0); }
}
static uint32_t pt_pos(void)                    /* the slot that plays now; ~0: none */
{
    uint32_t t = clk_tick ? clk_tick - 1u : 0u;
    return clk_run && p_src && t >= p_cin ? (t - p_cin) / 6u % pt_slots() / pt_unit() * pt_unit() : ~0u;
}
static void pt_head(void)
{
    char s[16];
    uint32_t i, cnt = p_rec && clk_tick <= p_cin && p_cin;
    cv_carbon(240, 32, 0);
    cv_rect(4, 7, 3, 14, C_ACC);
    put_u(put(s, "PATTERN "), p_pat + 1u);
    vt(12, 7, &F_N2, s, CHROME);
    if (cnt) { put_u(put(s, "IN "), 4u - (clk_tick ? clk_tick - 1u : 0u) / 24u % 4u); vtr(234, 6, &F_M, s, C_RED); }
    else if (p_rec) { cv_rect(188, 10, 9, 9, C_RED); vtr(234, 6, &F_M, "REC", C_RED); }
    else vtr(234, 6, &F_M, clk_run ? "PLAY" : "4/4", clk_run ? C_ACC : C_MUTE);
    for (i = 0; i < 240u; i++) cv_rect((int32_t)i, 28, 1, 2, p_rec ? C_RED : lut_on[i * 197u / 239u]);
    cv_blit(0, 0);
}
static void pt_grid(uint32_t pos)
{
    const pat_t *p = pt();
    uint32_t n = pt_slots(), u = pt_unit(), i, k, end = 0;
    int32_t rh = p->bars < 5u ? 32 : 16, y0, h = rh - (p->bars < 5u ? 6 : 3);
    char s[4];
    y0 = (130 - rh * (int32_t)p->bars) / 2;
    cv_carbon(240, 130, 32);
    for (i = 0; i < n; i += u) {
        uint32_t st = p->st[i], odd = u == 2u && p->st[i + 1u], here = i == pt_cur, c;
        int32_t x = 13 + (int32_t)(i % 16u) * 14, y = y0 + (int32_t)(i / 16u) * rh, w = 14 * (int32_t)u - 2;
        if (i % 16u == 0u) { put_u(s, i / 16u + 1u); vt(2, y + h / 2 - 5, &F_S, s, C_MUTE); }
        c = i == pos ? (st ? C_WHITE : C_ACC) : st ? C_VIO : i < end ? RGB(74, 38, 124) : i % 4u ? RGB(26, 20, 42) : RGB(48, 38, 72);
        cv_rect(x, y, w, h, c);
        if (st) {                               /* chords: a bar for each note */
            for (k = 0; k < 3u; k++) if (PS_NOTE(st, k)) cv_rect(x + 2, y + h - 3 - (int32_t)k * 3, w - 4, 2, i == pos ? C_VIO : C_INK);
            end = i + PS_LEN(st);
        }
        if (odd) { cv_rect(x + 15, y, w - 15, h, C_VIO); if (i + 1u + PS_LEN(p->st[i + 1u]) > end) end = i + 1u + PS_LEN(p->st[i + 1u]); }
        if (here) {
            cv_rect(x - 1, y - 1, w + 2, 2, C_ACC); cv_rect(x - 1, y + h - 1, w + 2, 2, C_ACC);
            cv_rect(x - 1, y - 1, 2, h + 2, C_ACC); cv_rect(x + w - 1, y - 1, 2, h + 2, C_ACC);
        }
    }
    cv_blit(0, 32);
}
static void pt_info(void)
{
    char s[32], *q;
    uint32_t st = pt()->st[pt_cur], k;
    cv_carbon(240, 27, 162);
    plate(4, 0, 232, 26, 0);
    q = put(s, "BAR "); q = put_u(q, pt_cur / 16u + 1u); q = put(q, "  STEP "); put_u(q, pt_cur % 16u / pt_unit() + 1u);
    vt(12, 8, &F_T, s, C_MUTE);
    q = s; *q = 0;
    for (k = 0; k < 3u; k++) if (PS_NOTE(st, k)) {
        if (q != s) q = put(q, " ");
        q = put_note(q, (uint32_t)clampi(p_key0 + (int32_t)PS_NOTE(st, k) - 64, 0, 127));
    }
    vtr(228, st ? 6 : 8, st ? &F_M : &F_T, st ? s : "EMPTY", st ? C_ACC : C_MUTE);
    cv_blit(0, 162);
}
static void pt_hint(void)
{
    cv_carbon(240, 25, 189);
    vtc(120, 6, &F_T, msg_on ? msg : p_rec ? "PLAY. REC TO STOP" : pt_jam ? "SELECT TO WRITE STEPS" : clk_run ? "SEQ TO DRIVE, IT PLAYS ON" : "SEL REST  REC LIVE  SAVE", msg_on ? C_ACC : C_MUTE);
    cv_blit(0, 189);
}
static void pt_cells(void)
{
    const pat_t *p = pt();
    uint32_t s = p->st[pt_cur], u = pt_unit();
    cv_carbon(240, 26, 214);
    cell(0, "LEN", ((s ? PS_LEN(s) : p->len) + u - 1u) / u, pt_slots() / u);
    cell(1, "GRD", p->grid, 16);
    cell(2, "BAR", p->bars, 8);
    cell(3, clk_ext() ? "SYN" : "BPM", (clock_bpm10() + 5u) / 10u, 240);
    cv_blit(0, 214);
}
static void pt_page(void)                       /* draws what changed, one part a pass: the keys never wait long */
{
    static uint32_t pos_seen = ~0u, head_seen, bpm_seen;
    uint32_t pos = pt_pos(), h = clk_run | p_rec << 1 | (p_rec && clk_tick <= p_cin ? 8u + clk_tick / 24u : 0u) << 3, bpm = (clock_bpm10() + 5u) / 10u;
    if (pos != pos_seen) { pos_seen = pos; pt_draw |= PD_GRID; }
    if (h != head_seen) { head_seen = h; pt_draw |= PD_HEAD | PD_HINT; }
    if (bpm != bpm_seen) { bpm_seen = bpm; pt_draw |= PD_CELLS; }
    if (bottom_dirty) { bottom_dirty = 0; pt_draw |= PD_HINT | PD_CELLS; }
    if (knob_hot && fm1_ms - knob_t > 900u) { knob_hot = 0; pt_draw |= PD_CELLS; }
    if (msg_on && fm1_ms - msg_t > 1800u) { msg_on = 0; pt_draw |= PD_HINT; }
    if (pt_draw & PD_GRID) { pt_draw &= ~(uint32_t)PD_GRID; pt_grid(pos); }
    else if (pt_draw & PD_HEAD) { pt_draw &= ~(uint32_t)PD_HEAD; pt_head(); }
    else if (pt_draw & PD_INFO) { pt_draw &= ~(uint32_t)PD_INFO; pt_info(); }
    else if (pt_draw & PD_CELLS) { pt_draw &= ~(uint32_t)PD_CELLS; pt_cells(); }
    else if (pt_draw & PD_HINT) { pt_draw &= ~(uint32_t)PD_HINT; pt_hint(); }
}
