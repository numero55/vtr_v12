# VITTORIA V12 OS

Firmware per M-VAVE FM-1. *Drive your sound.*

![Il cruscotto](docs/screen.png)

**Stato: 0.3.** La 0.1 si è installata e avviata su un FM-1 vero. La grafica della 0.2 e i CHOP della 0.3 sono provati nel simulatore.

## Cosa contiene

56 suoni: i 43 di VITTORIA V12, Racing Synthesizer (GLO, INDUSTRIAL, COSMIC, ASCENSION, BASS + 808, KEYS) e i tre
dell'FM-1 (IGNITION, V12 SUB, ALIENBELLS), con i loro effetti, e i dieci CHOP: finti dischi creati da
`tools/gen_chops.py`, tagliati in otto. Tasti bianchi: i tagli, poi gli stessi più acuti. Tasti neri: al contrario, e gli
ultimi tre a raffica. KNOB 2 = CUT (tagli più corti), KNOB 3 = PITCH.

| Comando | Cosa fa |
| --- | --- |
| PRESETS | cambia suono |
| SEL | passa al gruppo di suoni successivo |
| KNOB 1 | DRIVE (50 = come nel preset) |
| KNOB 2 | THROTTLE; sui tre suoni FM: ACCEL, il tempo di salita di IGNITION |
| KNOB 3 | MORPH, combustione > armonico > coro; sui tre suoni FM: IDLE, i giri di partenza |
| KNOB 4 | tempo |
| ALGORITHM | GEAR, marcia da 1 a 6 |
| PLAY | AUTOPILOT acceso o spento |
| ARP | nuova frase |
| SEQ | AUTOPILOT: HOLD, VARY, REF |
| REC | tap tempo |
| EDIT | GARAGE, 8 configurazioni: SELECT sceglie, SEL carica, SAVE salva |
| GLO | canale MIDI, sync, click, carico del processore |
| HOME | torna al cruscotto |

## Cosa manca rispetto alla pagina web

NITRO, DROP, batteria, rumore dell'auto, modalità DRIFT e RACE, looper, registrazione, DNA e il riverbero shimmer.
Al massimo 6 voci (12 sul web); se il processore rallenta, il firmware ne usa meno.

## Compilare

Su GitHub la compilazione parte da sola a ogni modifica del ramo `vittoria-v12-os`. Il pacchetto `vittoria-0.3.fwsc` è
tra gli Artifacts del run, nella scheda Actions.
In locale: `tools/get_toolchain.sh`, l'AC79 SDK di JieLi, poi `./build.sh`.

## Prove

- `tests/run_host.sh tests/scripts/vittoria.txt`: il firmware nel simulatore, schermate e audio in `build/host`
- `tests/v12_compare.mjs`: ogni suono V12 a confronto con il motore della pagina web
- `tests/stress.c`: tutti i suoni con accordi, note estreme e manopole al massimo

## Prima di installare

Fai un backup dei suoni dell'FM-1: l'installazione può sovrascriverli. Per tornare indietro si reinstalla il firmware
ufficiale. Se l'FM-1 non parte, tieni premuto OCT- mentre lo accendi: entra in modalità recupero USB.

## Licenza

GPL-3.0-only. Si basa su Dinghy (zvenson), Felucca (Leo Kuroshita, Hügelton Instruments) e SLOOP (isod89): vedi
[LICENSING.md](LICENSING.md).
