# VITTORIA V12 OS

Firmware per M-VAVE FM-1. *Drive your sound.*

![Il cruscotto](docs/screen.png)

**Stato: 0.6.** La 0.1 e la 0.2 sono state installate su un FM-1 vero. Il sequencer PATTERN della 0.4 è provato nel simulatore.

## Cosa contiene

68 suoni, con i dodici FM LAB in fondo alla lista: i 43 di VITTORIA V12, Racing Synthesizer (GLO, INDUSTRIAL, COSMIC, ASCENSION, BASS + 808, KEYS) e i tre
dell'FM-1 (IGNITION, V12 SUB, ALIENBELLS), con i loro effetti, e i dieci CHOP: finti dischi creati da
`tools/gen_chops.py`, tagliati in otto. Tasti bianchi: i tagli, poi gli stessi più acuti. Tasti neri: al contrario, e gli
ultimi tre a raffica. KNOB 2 = CUT (tagli più corti), KNOB 3 = PITCH.

| Comando | Cosa fa |
| --- | --- |
| PRESETS | cambia suono |
| SEL | passa al gruppo di suoni successivo |
| KNOB 1 | DRIVE (50 = come nel preset) |
| KNOB 2 | THROTTLE; IGNITION: ACCEL, il tempo di salita; altri suoni FM: DETUNE |
| KNOB 3 | MORPH, combustione > armonico > coro; IGNITION: IDLE, i giri di partenza; altri suoni FM: FEEDBACK |
| KNOB 4 | tempo |
| ALGORITHM | GEAR, marcia da 1 a 6; suoni FM: 32 algoritmi; CHOP: ROLL |
| SELECT | CUTOFF, la frequenza del filtro |
| FX | FILTER: KNOB 1-4 = cutoff, risonanza, inviluppo, LFO a tempo; SELECT = tipo di filtro |
| ENV | SHAPE: KNOB 1-4 = attacco, decadimento, sustain, rilascio; SELECT = oscillatore dei suoni V12 |
| SAVE | apre GARAGE |
| PLAY | acceso o spento: AUTOPILOT, o il tuo PATTERN |
| ARP | torna ad AUTOPILOT; se c'è già, nuova frase |
| SEQ | PATTERN, il tuo sequencer (vedi sotto) |
| LFO | AUTOPILOT: HOLD, VARY, REF |
| REC | tap tempo |
| EDIT | GARAGE, 8 configurazioni: SELECT sceglie, SEL carica, SAVE salva |
| GLO | canale MIDI, sync, click, carico del processore |
| HOME | torna al cruscotto; due volte: il suono com'era all'origine |

## PATTERN

8 pattern da 1, 2, 4 o 8 battute in 4/4, fino a 3 note per passo. Le note seguono il suono e la sua ottava.

| Comando | Cosa fa |
| --- | --- |
| tasti | scrivono il passo: una nota, o fino a 3 tenute insieme; al rilascio si va avanti |
| SELECT | sposta il cursore |
| SEL | pausa e avanti |
| KNOB 1 | LEN, lunghezza della nota |
| KNOB 2 | GRD, ottavi (8) o sedicesimi (16) |
| KNOB 3 | BAR, 1, 2, 4 o 8 battute |
| KNOB 4 | tempo |
| ALGORITHM | pattern da 1 a 8 |
| REC | registra dal vivo: una battuta di click, poi suoni; REC di nuovo per finire |
| SAVE | salva (ferma il suono) |
| FX due volte | cancella il pattern |
| SEQ, HOME | torna al cruscotto; il pattern continua |

## Cosa manca rispetto alla pagina web

NITRO, DROP, batteria, rumore dell'auto, modalità DRIFT e RACE, looper, registrazione, DNA e il riverbero shimmer.
Al massimo 6 voci (12 sul web); se il processore rallenta, il firmware ne usa meno.

## Compilare

Su GitHub la compilazione parte da sola a ogni modifica del ramo `firmware-0.6`. Il pacchetto `vittoria-0.6.fwsc` è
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
