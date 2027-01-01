// Where somebody really sings, and the voice on its own. Spleeter 2 stems (Deezer, MIT code and models), 2 x 20 MB, 44.1 kHz stereo.
function SegueVoiceNet(ort, vocals, rest) {
  const N = 4096, H = 1024, K = 1024, T = 512, win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), C = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), S = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
  function fft(re, im) {
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) { const h = len >> 1, d = N / len; for (let k = 0; k < h; k++) { const c = C[k * d], s = S[k * d]; for (let i = k; i < N; i += len) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } } }
  }
  // Share of the sound that is voice, once per frame (23 ms), and how loud that voice is. L, R at 44.1 kHz.
  async function sung(L, R) {
    const n = Math.max(1, Math.floor((L.length - N) / H) + 1), share = new Float32Array(n), level = new Float32Array(n), re = new Float64Array(N), im = new Float64Array(N);
    for (let f0 = 0; f0 < n; f0 += T) {
      const x = new Float32Array(2 * T * K);
      for (let t = 0; t < T && f0 + t < n; t++) { const o = (f0 + t) * H; for (let i = 0; i < N; i++) { re[i] = (L[o + i] ?? 0) * win[i]; im[i] = (R[o + i] ?? 0) * win[i]; } fft(re, im);
        for (let k = 0; k < K; k++) { const j = (N - k) % N; x[t * K + k] = Math.hypot(re[k] + re[j], im[k] - im[j]) / 2; x[(T + t) * K + k] = Math.hypot(im[k] + im[j], re[j] - re[k]) / 2; } }
      const feed = { x: new ort.Tensor('float32', x, [2, 1, T, K]) }, v = Object.values(await vocals.run({ ...feed }))[0].data, r = Object.values(await rest.run({ x: new ort.Tensor('float32', x, [2, 1, T, K]) }))[0].data;
      for (let t = 0; t < T && f0 + t < n; t++) { let a = 0, all = 0; for (const c of [0, T]) for (let k = 5; k < K; k++) { const i = (c + t) * K + k, V = v[i] * v[i], A = r[i] * r[i], e = x[i] * x[i]; a += e * (V / (V + A + 1e-10)) ** 2; all += e; } share[f0 + t] = a / (all + 1e-9); level[f0 + t] = Math.sqrt(a) / N; }
    }
    return { share, level, hop: H / 44100 };
  }
  return { sung };
}
if (typeof module !== 'undefined') module.exports = SegueVoiceNet;
