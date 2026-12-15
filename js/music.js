// VITTORIA V12 — music theory helpers
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES = {
  MAJOR: [0, 2, 4, 5, 7, 9, 11],
  MINOR: [0, 2, 3, 5, 7, 8, 10],
  DORIAN: [0, 2, 3, 5, 7, 9, 10],
  PHRYGIAN: [0, 1, 3, 5, 7, 8, 10],
  LYDIAN: [0, 2, 4, 6, 7, 9, 11],
  HARM_MIN: [0, 2, 3, 5, 7, 8, 11],
  PENTA_MIN: [0, 3, 5, 7, 10],
  HUNGARIAN: [0, 2, 3, 6, 7, 8, 11],
};
export const SCALE_NAMES = Object.keys(SCALES);

export function noteName(n) { return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1); }

// degree (can be negative / > len) -> midi note
export function degToNote(root, scale, deg, baseOct = 4) {
  const s = SCALES[scale] || SCALES.MINOR, L = s.length;
  const o = Math.floor(deg / L), i = ((deg % L) + L) % L;
  return 12 * (baseOct + 1) + root + s[i] + 12 * o;
}
// nearest degree for a midi note
export function noteToDeg(root, scale, note) {
  const s = SCALES[scale] || SCALES.MINOR, L = s.length;
  const rel = note - root - 60; // relative to octave 4
  const o = Math.floor(rel / 12), pc = ((rel % 12) + 12) % 12;
  let best = 0, bd = 99;
  s.forEach((x, i) => { const d = Math.abs(x - pc); if (d < bd) { bd = d; best = i; } });
  return best + o * L;
}
export function quantize(root, scale, note) { return degToNote(root, scale, noteToDeg(root, scale, note)); }

// chord shapes in scale steps
export const CHORD_TYPES = {
  GLO: [0, 2, 4, 6, 8],        // maj7/9 shimmer
  INDUSTRIAL: [0, 4, 7],       // power: root, fifth, octave
  COSMIC: [0, 1, 4, 8],        // sus2 + 9 spread
  ASCENSION: [-7, 0, 2, 4, 7], // wide triad with octave doubling
};
export function chordFromNote(root, scale, note, mode) {
  const deg = noteToDeg(root, scale, note);
  const shift = note - degToNote(root, scale, deg); // keep pressed octave
  return (CHORD_TYPES[mode] || CHORD_TYPES.GLO).map(st => degToNote(root, scale, deg + st) + shift);
}

// HOT LAP progressions (scale degrees + chord steps), per mode
export const PROGS = {
  GLO: { scale: 'MAJOR', bpm: 140, prog: [[0], [5], [3], [4]], steps: [0, 2, 4, 6], arp: 'updown', arpRate: 4, bars: 1 },
  INDUSTRIAL: { scale: 'PHRYGIAN', bpm: 128, prog: [[0], [0], [1], [0]], steps: [0, 4, 7], arp: 'bass', arpRate: 4, bars: 1 },
  COSMIC: { scale: 'LYDIAN', bpm: 96, prog: [[0], [3], [5], [2]], steps: [0, 1, 4, 8], arp: 'random', arpRate: 2, bars: 2 },
  ASCENSION: { scale: 'MINOR', bpm: 120, prog: [[0], [5], [2], [6]], steps: [-7, 0, 2, 4, 7], arp: 'up', arpRate: 2, bars: 1 },
};

export function midiToHz(n) { return 440 * Math.pow(2, (n - 69) / 12); }
