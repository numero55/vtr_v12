/* SPDX-License-Identifier: GPL-3.0-only */
/* SHAPE for the V12 engine (sound.h has the rest). 50 = the preset's own number, untouched */
#pragma once
#define NOSC 8u
static volatile uint32_t s_atk = 50, s_dec = 50, s_sus = 50, s_rel = 50;
static volatile uint32_t s_alg, s_osc;                   /* 0: the preset's; FM routing 1..32, oscillator 1..7 */
static uint32_t shape_step(uint32_t inc, uint32_t v, int32_t per)   /* a rise per block: twice as slow every `per` */
{
    uint64_t x;
    if (v == 50u) return inc;
    x = ((uint64_t)inc * pitch_q16((50 - (int32_t)v) * (12 * 4096) / per)) >> 16;
    return x < 1000u ? 1000u : x > (1u << 30) ? 1u << 30 : (uint32_t)x;
}
static uint32_t shape_coef(uint32_t k, uint32_t v)        /* a decay factor per block, Q30 */
{
    uint32_t d;
    if (v == 50u) return k;
    d = shape_step((1u << 30) - k, v, 9);
    return (1u << 30) - (d > 900000000u ? 900000000u : d);
}
static uint32_t shape_sus(uint32_t s)
{
    uint32_t v = s_sus;
    if (v == 50u) return s;
    if (v < 50u) return s / 50u * v;
    return s + ((1u << 30) - s) / 50u * (v - 50u);
}
