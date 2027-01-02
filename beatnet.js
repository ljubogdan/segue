// Beat This! (JKU Linz, ISMIR 2024, MIT) for Mixbandit: log-mel front end, chunked inference, peaks.
// Returns beats and downbeats in seconds, 20 ms steps. Needs onnxruntime-web and the 10 MB small model.
// LEN is how many 20 ms frames it hears at once. 750 (15 s) needs about 300 MB while it runs; 1500 needs 750 MB for one more song in fifty.
function SegueBeatNet(ort, session, LEN = 750) {
  const SR = 22050, N = 1024, H = 441, M = 128, EDGE = 6;
  const mel = (f) => (f >= 1000 ? 15 + Math.log(f / 1000) / (Math.log(6.4) / 27) : f / (200 / 3)), hz = (m) => (m >= 15 ? 1000 * Math.exp(Math.log(6.4) / 27 * (m - 15)) : m * 200 / 3);
  const lo = mel(30), hi = mel(11000), pts = Array.from({ length: M + 2 }, (_, i) => hz(lo + (hi - lo) * i / (M + 1)));
  const bank = Array.from({ length: M }, (_, m) => { const w = []; for (let k = 0; k <= N / 2; k++) { const f = k * (SR / 2) / (N / 2), v = Math.min((f - pts[m]) / (pts[m + 1] - pts[m]), (pts[m + 2] - f) / (pts[m + 2] - pts[m + 1])); if (v > 0) w.push([k, v]); } return w; });
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), C = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), S = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
  function fft(re, im) {
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) { const h = len >> 1, d = N / len; for (let k = 0; k < h; k++) { const c = C[k * d], s = S[k * d]; for (let i = k; i < N; i += len) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } } }
  }
  function spectrum(x) { // x: mono at 22050 Hz
    const at = (i) => (i < 0 ? x[-i] : i >= x.length ? x[2 * x.length - 2 - i] : x[i]) ?? 0, T = 1 + Math.floor(x.length / H), out = new Float32Array(T * M), re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2 + 1);
    for (let t = 0; t < T; t += 2) { // two frames from one transform
      const a = t * H - N / 2, b = a + H; for (let i = 0; i < N; i++) { re[i] = at(a + i) * win[i]; im[i] = t + 1 < T ? at(b + i) * win[i] : 0; }
      fft(re, im);
      for (const q of [0, 1]) { if (t + q >= T) break;
        for (let k = 0; k <= N / 2; k++) { const j = (N - k) % N, r = q ? (im[k] + im[j]) / 2 : (re[k] + re[j]) / 2, i = q ? (re[j] - re[k]) / 2 : (im[k] - im[j]) / 2; mag[k] = Math.hypot(r, i) / Math.sqrt(N); }
        for (let m = 0; m < M; m++) { let v = 0; for (const [k, w] of bank[m]) v += w * mag[k]; out[(t + q) * M + m] = Math.log1p(1000 * v); } }
    }
    return { data: out, frames: T };
  }
  async function track(x) {
    const { data, frames: T } = spectrum(x), beat = new Float32Array(T).fill(-1000), down = new Float32Array(T).fill(-1000), starts = [];
    for (let s = -EDGE; s < T - EDGE; s += LEN - 2 * EDGE) starts.push(s); if (T > LEN - 2 * EDGE) starts[starts.length - 1] = T - (LEN - EDGE);
    for (const s of starts.reverse()) { // overlaps: the earlier piece wins
      const piece = new Float32Array(LEN * M), from = Math.max(0, s), to = Math.min(T, s + LEN); piece.set(data.subarray(from * M, to * M), (from - s) * M);
      const r = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', piece, [1, LEN, M]) }), B = r.beat.data, D = r.downbeat.data;
      for (let i = EDGE; i < LEN - EDGE; i++) { const t = s + i; if (t >= 0 && t < T) { beat[t] = B[i]; down[t] = D[i]; } }
    }
    const peaks = (v) => { const out = []; for (let i = 0; i < T; i++) { if (v[i] <= 0) continue; let top = true; for (let j = Math.max(0, i - 3); j <= Math.min(T - 1, i + 3); j++) if (v[j] > v[i]) { top = false; break; } if (top && !(out.length && i - out.at(-1) <= 1)) out.push(i); } return out.map((i) => i / 50); };
    return { beats: peaks(beat), downs: peaks(down), beat, down };
  }
  return { SR, spectrum, track };
}
if (typeof module !== 'undefined') module.exports = SegueBeatNet;
