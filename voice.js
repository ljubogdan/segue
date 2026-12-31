// Lifts the singing out of a short stretch of a song. Three clues: the backing repeats every bar and a voice
// doesn't, voices sit in the middle of the stereo picture, and they live between the bass and the hiss.
function SegueVoice() {
  const N = 2048, HOP = 512, win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  function fft(re, im, back) {
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) { const w = (back ? 2 : -2) * Math.PI / len, h = len >> 1; for (let k = 0; k < h; k++) { const c = Math.cos(w * k), s = Math.sin(w * k); for (let i = k; i < N; i += len) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } } }
  }
  // left, right: the stretch, starting on a downbeat. bar: samples in a bar. Returns the voice for all of it.
  function lift(left, right, sr, bar) {
    const frames = Math.max(1, Math.floor((left.length - N) / HOP) + 1), K = N / 2 + 1, lo = Math.round(170 * N / sr), hi = Math.min(K - 1, Math.round(9000 * N / sr)), W = hi - lo;
    const Mr = [], Mi = [], mag = [], mid = [], re = new Float32Array(N), im = new Float32Array(N);
    for (let f = 0; f < frames; f++) {
      const o = f * HOP; for (let i = 0; i < N; i++) { re[i] = left[o + i] * win[i]; im[i] = right[o + i] * win[i]; }
      fft(re, im);
      const mr = new Float32Array(W), mi = new Float32Array(W), m = new Float32Array(W), c = new Float32Array(W);
      for (let k = 0; k < W; k++) { // two real signals from one transform
        const a = k + lo, b = N - a, lr = (re[a] + re[b]) / 2, li = (im[a] - im[b]) / 2, rr = (im[a] + im[b]) / 2, ri = (re[b] - re[a]) / 2;
        mr[k] = (lr + rr) / 2; mi[k] = (li + ri) / 2; m[k] = Math.hypot(mr[k], mi[k]); const side = Math.hypot(lr - rr, li - ri) / 2; c[k] = Math.max(0, 1 - 1.4 * side / (m[k] + 1e-9));
      }
      Mr.push(mr); Mi.push(mi); mag.push(m); mid.push(c);
    }
    const per = bar / HOP, bars = Math.floor(frames / per), out = new Float32Array(left.length), norm = new Float32Array(left.length), v = [], level = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      re.fill(0); im.fill(0); const peers = []; for (let b = -bars; b <= bars; b++) { const g = Math.round(f + b * per); if (b && g >= 0 && g < frames) peers.push(mag[g]); }
      let e = 0;
      for (let k = 0; k < W; k++) {
        let bed = 0; if (peers.length > 1) { v.length = 0; for (const p of peers) v.push(p[k]); v.sort((x, y) => x - y); bed = v[Math.floor(v.length * 0.4)]; }
        const m = mag[f][k], new_ = Math.max(0, m - 1.1 * bed) / (m + 1e-9), hit = f > 1 && f < frames - 2 ? Math.min(1, 2 * Math.max(mag[f - 2][k], mag[f + 2][k]) / (m + 1e-9)) : 1; // drum hits come and go at once
        const g = Math.min(1, new_ * 1.3) ** 1.2 * mid[f][k] * hit, a = k + lo, r = Mr[f][k] * g, i = Mi[f][k] * g; re[a] = r; im[a] = i; re[N - a] = r; im[N - a] = -i; e += r * r + i * i;
      }
      level[f] = Math.sqrt(e); fft(re, im, true);
      const o = f * HOP; for (let i = 0; i < N; i++) { out[o + i] += re[i] / N * win[i]; norm[o + i] += win[i] * win[i]; }
    }
    for (let i = 0; i < out.length; i++) out[i] /= Math.max(0.3, norm[i]);
    let total = 0; for (const m of mag) for (const x of m) total += x * x;
    return { voice: out, level, share: Math.sqrt(level.reduce((s, x) => s + x * x, 0) / (total + 1e-9)) };
  }
  // The best few words: eight beats, full of voice, that begin after a breath.
  function hook(left, right, sr, bar, from = 0) {
    const r = lift(left, right, sr, bar), beat = bar / 4, len = 2 * bar, avg = (a, b) => { let s = 0, n = 0; for (let f = Math.max(0, Math.floor(a / HOP)); f < Math.min(r.level.length, b / HOP); f++) { s += r.level[f]; n++; } return n ? s / n : 0; };
    const all = avg(0, left.length) + 1e-9; let best = null;
    for (let a = from; a + len <= left.length - N; a += bar) { const s = avg(a, a + len) / all + 0.5 * Math.max(0, avg(a, a + beat) - avg(a - beat / 2, a)) / all; if (!best || s > best.s) best = { a, s }; }
    if (!best) return null;
    const a = Math.round(best.a), n = Math.round(len), clip = r.voice.slice(a, a + n), fade = Math.round(sr * 0.012); let peak = 1e-9, e = 0;
    for (let i = 0; i < fade; i++) { clip[i] *= i / fade; clip[n - 1 - i] *= i / fade; } for (const x of clip) { peak = Math.max(peak, Math.abs(x)); e += x * x; }
    const gain = Math.min(0.9 / peak, 0.16 / (Math.sqrt(e / n) + 1e-9)); for (let i = 0; i < n; i++) clip[i] *= gain;
    return { clip, share: r.share, at: a };
  }
  return { lift, hook };
}
if (typeof module !== 'undefined') module.exports = SegueVoice();
