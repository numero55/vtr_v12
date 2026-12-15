// VITTORIA V12 — performance recorder, WAV encoder, file delivery
export class Recorder {
  constructor(tapNode, sr) {
    this.tap = tapNode; this.sr = sr; this.chunks = []; this.on = false; this.t0 = 0; this.frames = 0;
    this.tap.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'buf') { this.chunks.push([d.l, d.r]); this.frames += d.l.length; }
      else if (d.type === 'done' && this._res) { const r = this._res; this._res = null; r(this.build()); }
    };
  }
  start() { this.chunks = []; this.frames = 0; this.on = true; this.t0 = performance.now(); this.tap.port.postMessage('start'); }
  stop() {
    if (!this.on) return Promise.resolve(null);
    this.on = false;
    return new Promise((res) => { this._res = res; this.tap.port.postMessage('stop'); setTimeout(() => { if (this._res) { this._res = null; res(this.build()); } }, 800); });
  }
  seconds() { return this.on ? (performance.now() - this.t0) / 1000 : this.frames / this.sr; }
  build() {
    const n = this.chunks.reduce((s, c) => s + c[0].length, 0);
    if (!n) return null;
    const L = new Float32Array(n), R = new Float32Array(n); let o = 0;
    for (const [l, r] of this.chunks) { L.set(l, o); R.set(r, o); o += l.length; }
    // trim leading silence (> -80 dB)
    let s = 0; while (s < n && Math.abs(L[s]) < 1e-4 && Math.abs(R[s]) < 1e-4) s++;
    s = Math.max(0, s - 64);
    return encodeWAV(L.subarray(s), R.subarray(s), this.sr);
  }
}

// 24-bit PCM stereo WAV
export function encodeWAV(L, R, sr) {
  const n = L.length, bps = 3, block = 2 * bps, dataLen = n * block;
  const buf = new ArrayBuffer(44 + dataLen), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * block, true); v.setUint16(32, block, true); v.setUint16(34, 24, true); w(36, 'data'); v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (const ch of [L, R]) {
    let x = Math.max(-1, Math.min(1, ch[i])); let iv = Math.round(x * 8388607);
    if (iv < 0) iv += 16777216;
    v.setUint8(o, iv & 255); v.setUint8(o + 1, (iv >> 8) & 255); v.setUint8(o + 2, (iv >> 16) & 255); o += 3;
  }
  return new Uint8Array(buf);
}

/* minimal ZIP (store) — the artifact viewer only allows certain extensions, so WAVs travel inside a .zip */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export function zipStore(files) { // [{name, data:Uint8Array}]
  const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + sz;
  }
  const cdLen = central.reduce((s, p) => s + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdLen, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

let dlCap = null;
export function initDownloads() {
  try { if (window.claude && window.claude.use) dlCap = window.claude.use('downloads').catch(() => null); } catch { dlCap = null; }
}
// returns a status string
export async function deliver(filename, data, mime) {
  const cap = dlCap ? await Promise.race([dlCap, new Promise(r => setTimeout(() => r(null), 1500))]) : null;
  if (cap) {
    let name = filename, payload = data;
    if (/\.wav$/i.test(filename)) { payload = zipStore([{ name: filename, data }]); name = filename.replace(/\.wav$/i, '.zip'); }
    try { await cap.save({ filename: name, data: payload instanceof Uint8Array ? new Blob([payload], { type: mime }) : payload }); return 'SAVED ' + name; }
    catch (e) { return e && e.code === 'declined' ? 'SAVE CANCELLED' : 'SAVE ERROR ' + (e && e.code || ''); }
  }
  // standalone fallback
  try {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return 'DOWNLOAD ' + filename;
  } catch { return 'DOWNLOAD BLOCKED'; }
}
