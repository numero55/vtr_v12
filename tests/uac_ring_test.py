#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""USB audio: the real ring code of usb.c, fed after each whole render as platform.c does, at every CPU load."""
import os, re, subprocess, sys, tempfile
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
s = open(os.path.join(root, "firmware/src/usb.c"), encoding="utf-8").read()
a = s[s.index("#define UA_N "):s.index("#endif\n\nstatic struct {\n    uint8_t up, config")]
b = s[s.index("static __attribute__((noinline)) void uac_render_start"):s.index("/* TIMER5, 2 kHz, also nested")]
pre = """#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define FELUCCA_UAC 1
#define FELUCCA_UAC_48K 1
#define HALF_FRAMES 256u
#define RING_PUBLISH() __asm__ volatile("" ::: "memory")
static struct { uint8_t config; } usb = {1};
"""
main = """
int main(void) {
    static int32_t o[512]; static uint32_t pk[64]; int bad = 0;
    for (int r48 = 0; r48 < 2; r48++) for (int load = 5; load <= 95; load += 5) {
        double T = 256 / 44117.6 * 1e6, tp = 0;
        memset(&uac, 0, sizeof uac); ua_w = ua_r = 0; uac.alt = uac.flowing = 1; uac.r48 = r48;
        for (int h = 0; h < 20000; h++) {
            double t = h * T, end = t + T * load / 100;
            while (tp < t) { uac_packet(pk); tp += 1000; }
            uac_render_start();
            while (tp < end) { uac_packet(pk); tp += 1000; }
            for (uint32_t k = 0; k < 256; k += 32) uac_tap(o + 2 * k, 32);
        }
        if (uac.underruns || uac.overruns) { bad = 1; printf("CPU %d%% %s: %u empty, %u full\\n", load, r48 ? "48" : "44.1", uac.underruns, uac.overruns); }
    }
    puts(bad ? "FAILED" : "no gaps up to 95 % CPU, 44.1 and 48 kHz"); return bad;
}
"""
with tempfile.TemporaryDirectory() as d:
    c = os.path.join(d, "t.c"); open(c, "w").write(pre + a + b + main)
    subprocess.check_call(["cc", "-O1", "-w", "-I", os.path.join(root, "firmware/src"), "-o", os.path.join(d, "t"), c])
    sys.exit(subprocess.call([os.path.join(d, "t")]))
