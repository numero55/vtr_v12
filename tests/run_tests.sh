#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Host tests, no FM-1 needed. The update path is tested only after a build (build/vittoria.fwsc).
set -e
export AC79_SDK="${AC79_SDK:-$HOME/fw-AC79_AIoT_SDK}"
cd "$(dirname "$0")/.."
OUT=build/host; mkdir -p "$OUT"
I="-w -DDINGHY_HOST -DAPP_VER=\"t\" -Itests -Ifirmware/hal -Ifirmware/src -Ifirmware/gen"
fail=0; run() { echo "== $1"; shift; "$@" || fail=1; }
run "the app: every page, sounds, AUTOPILOT" sh tests/run_host.sh tests/scripts/vittoria.txt
cc -O1 $I -include math.h -o "$OUT/stress" tests/stress.c -lm
run "every sound under stress" "$OUT/stress"
cc -O1 $I -o "$OUT/chop_test" tests/chop_test.c -lm
run "CHOP: every key, its chop, its speed, its end" "$OUT/chop_test"
cc -O1 $I -o "$OUT/pattern_test" tests/pattern_test.c
run "PATTERN: steps, live recording, timing, saving" sh -c "$OUT/pattern_test > $OUT/pattern.log; rc=\$?; grep -v MIDI $OUT/pattern.log | tail -5; exit \$rc"
for s in 1 2 3 4 5 6; do run "PATTERN: random controls $s" sh -c "$OUT/pattern_test $s > $OUT/pattern.log; rc=\$?; tail -1 $OUT/pattern.log; exit \$rc"; done
cc -O1 $I -include math.h -fsanitize=signed-integer-overflow,shift-exponent,bounds,integer-divide-by-zero -o "$OUT/sound_test" tests/sound_test.c -lm
run "filters, algorithms, oscillators, shape: every one on every kind of sound" "$OUT/sound_test"
run "USB audio: no gaps at any CPU load" python3 tests/uac_ring_test.py
if [ -f build/vittoria.fwsc ]; then
    cc -O1 -w -o "$OUT/ota_test" tests/ota_test.c
    run "update entry" "$OUT/ota_test" build/vittoria.fwsc
    head -c 60000 build/vittoria.bin > "$OUT/old_app.bin"
    python3 tools/fm1pkg_make.py "$OUT/old_app.bin" build/loader/ota.bin "$OUT/old.fwsc" >/dev/null
    cc -O1 -w -o "$OUT/ldr_test" tests/ldr_test.c
    run "update loader: another app -> this build" "$OUT/ldr_test" "$OUT/old.fwsc" build/vittoria.fwsc
fi
[ "$fail" = 0 ] && echo "ALL TESTS PASSED" || echo "SOME TESTS FAILED"
exit $fail
