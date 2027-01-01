// The DJ's ear: which chord sounds on every beat, how the track is tuned, and where someone sings or plays a lead.
// The band needs the first two to play along, the mixer needs the third to keep two singers apart.
function SegueEar() {
  const plans = {};
  function fft(re, im) {
    const n = re.length, tw = plans[n] ??= { c: Float64Array.from({ length: n / 2 }, (_, i) => Math.cos(2 * Math.PI * i / n)), s: Float64Array.from({ length: n / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / n)), w: Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) };
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) { const h = len >> 1, d = n / len; for (let k = 0; k < h; k++) { const c = tw.c[k * d], s = tw.s[k * d]; for (let i = k; i < n; i += len) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } } }
  }
  const window = (n) => { if (!plans[n]) fft(new Float64Array(n), new Float64Array(n)); return plans[n].w; };
  const TRIADS = Array.from({ length: 24 }, (_, c) => { const r = c % 12, t = new Float64Array(12); t[r] = 1; t[(r + (c > 11 ? 3 : 4)) % 12] = 0.85; t[(r + 7) % 12] = 0.85; return t; });
  function like(v, w) { let a = 0, b = 0; for (let i = 0; i < 12; i++) { a += v[i] / 12; b += w[i] / 12; } let s = 0, x = 0, y = 0; for (let i = 0; i < 12; i++) { const p = v[i] - a, q = w[i] - b; s += p * q; x += p * p; y += q * q; } return x && y ? s / Math.sqrt(x * y) : 0; }

  // Returns one value per beat. chord: 0 to 11 major, 12 to 23 minor. sure and lead: 0 to 100. tuning: semitones off A440.
  function listen(channels, t, sr) {
    if (!(t.bpm > 0 && t.confidence > 2)) return null;
    const L = channels[0], R = channels[1] ?? L, P = 60 / t.bpm, beats = Math.floor((t.duration - t.anchor) / P);
    if (beats < 16) return null;
    const h = harmony(L, R, t, sr, P, beats);
    return { from: t.anchor, step: P, tuning: h.tuning, key: home(h, t.key), clear: h.sure.reduce((s, x) => s + x, 0) / beats > 72, // chords this plain can be followed in any key
      chord: h.chord, sure: h.sure, lead: lead(L, R, t, sr, P, beats) };
  }

  const STEPS = { minor: [[0, 1, 1.15], [5, 1, 1], [7, 1, 1], [7, 0, 1], [3, 0, 1], [8, 0, 1], [10, 0, 1], [5, 0, 0.5]], major: [[0, 0, 1.15], [5, 0, 1], [7, 0, 1], [2, 1, 1], [4, 1, 1], [9, 1, 1], [10, 0, 0.5]] };
  // The key that explains most of the chords. null when nothing does.
  function home({ chord, sure }, key) {
    const count = new Float64Array(24); let all = 0; chord.forEach((c, i) => { if (sure[i] > 45) { count[c]++; all++; } }); if (!all) return null;
    let best = null; for (let root = 0; root < 12; root++) for (const mode of ['minor', 'major']) { const v = STEPS[mode].reduce((s, [d, m, w]) => s + w * count[(root + d) % 12 + 12 * m], 0) / all + (key && key.root === root && key.minor === (mode === 'minor') ? 0.08 : 0); if (!best || v > best.v) best = { root, minor: mode === 'minor', v }; }
    return best.v > 0.75 ? { root: best.root, minor: best.minor } : null;
  }

  function harmony(L, R, t, sr, P, beats) {
    const N = 4096, win = window(N), re = new Float64Array(N), im = new Float64Array(N), found = [];
    let cs = 0, sn = 0;
    for (let b = 0; b < beats; b++) {
      const list = [];
      for (const half of [0, 0.5]) {
        const o = Math.round((t.anchor + (b + half) * P) * sr); if (o < 0 || o + N > L.length) continue;
        for (let i = 0; i < N; i++) { re[i] = (L[o + i] + R[o + i]) * win[i]; im[i] = 0; }
        fft(re, im);
        let l = 0, m = Math.hypot(re[14], im[14]);
        for (let i = 15, r; i < 1700 * N / sr; i++, l = m, m = r) { // bin i - 1 is the peak
          r = Math.hypot(re[i], im[i]); if (m <= l || m < r) continue;
          const p = 69 + 12 * Math.log2((i - 1 + 0.5 * (l - r) / (l - 2 * m + r || 1)) * sr / N / 440), w = Math.sqrt(m);
          list.push(p, w); if (p > 45) { cs += w * Math.cos(2 * Math.PI * p); sn += w * Math.sin(2 * Math.PI * p); }
        }
      }
      found.push(list);
    }
    const tuning = Math.atan2(sn, cs) / (2 * Math.PI);
    const all = [], low = [];
    for (const list of found) {
      const c = new Float64Array(12), bass = new Float64Array(12);
      for (let i = 0; i < list.length; i += 2) { const p = list[i] - tuning, n = Math.round(p), w = list[i + 1] * Math.max(0, 1 - 2.2 * Math.abs(p - n)); (n < 50 ? bass : c)[((n % 12) + 12) % 12] += n < 50 ? w : w * (n > 84 ? 0.5 : 1); }
      all.push(c); low.push(bass);
    }
    // The likeliest path through the chords: they change rarely, and mostly at the start of a bar.
    const home = t.key ? (t.key.minor ? [[0, 1], [5, 1], [7, 1], [7, 0], [3, 0], [8, 0], [10, 0]] : [[0, 0], [5, 0], [7, 0], [2, 1], [4, 1], [9, 1]]).map(([d, m]) => (t.key.root + d) % 12 + 12 * m) : [];
    let score = new Float64Array(24); const back = [];
    for (let b = 0; b < beats; b++) {
      const bar = (((b - t.down) % 4) + 4) % 4, move = [0.35, 1.1, 0.55, 1.1][bar], peak = Math.max(1e-9, ...low[b]);
      let best = 0; for (let c = 1; c < 24; c++) if (score[c] > score[best]) best = c;
      const next = new Float64Array(24), from = new Uint8Array(24);
      for (let c = 0; c < 24; c++) { const stay = score[c] >= score[best] - move; from[c] = stay ? c : best; next[c] = (stay ? score[c] : score[best] - move) + like(all[b], TRIADS[c]) + 0.3 * low[b][c % 12] / peak + (home.includes(c) ? 0.12 : 0); }
      back.push(from); score = next;
    }
    const chord = new Array(beats), sure = new Array(beats).fill(0);
    let c = 0; for (let k = 1; k < 24; k++) if (score[k] > score[c]) c = k;
    for (let b = beats - 1; b >= 0; b--) { chord[b] = c; c = back[b][c]; }
    // How well the chord explains what is heard for as long as it lasts.
    for (let b = 0, e; b < beats; b = e) { e = b + 1; while (e < beats && chord[e] === chord[b] && e - b < 8) e++; const sum = new Float64Array(12); for (let i = b; i < e; i++) for (let k = 0; k < 12; k++) sum[k] += all[i][k]; const v = Math.round(100 * Math.max(0, like(sum, TRIADS[chord[b]]))); for (let i = b; i < e; i++) sure[i] = v; }
    return { chord, sure, tuning: Math.round(tuning * 1000) / 1000 };
  }

  // A singer or a soloist sits in the middle of the stereo picture and doesn't repeat every bar like the backing does.
  function lead(L, R, t, sr, P, beats) {
    const N = 2048, win = window(N), re = new Float64Array(N), im = new Float64Array(N), lo = Math.round(220 * N / sr), K = Math.round(3400 * N / sr) - lo, n = beats * 2;
    const mag = new Float32Array(n * K), mid = new Float32Array(n * K);
    for (let f = 0; f < n; f++) {
      const o = Math.round((t.anchor + f * P / 2) * sr); if (o < 0 || o + N > L.length) continue;
      for (let i = 0; i < N; i++) { re[i] = L[o + i] * win[i]; im[i] = R[o + i] * win[i]; }
      fft(re, im);
      for (let k = 0; k < K; k++) { // two real signals from one transform
        const a = k + lo, b = N - a, lr = re[a] + re[b], li = im[a] - im[b], rr = im[a] + im[b], ri = re[b] - re[a], m = Math.hypot(lr + rr, li + ri), s = Math.hypot(lr - rr, li - ri);
        mag[f * K + k] = Math.max(m, s); mid[f * K + k] = Math.max(0, m - s);
      }
    }
    const raw = new Float64Array(beats), near = [8, -8, 16, -16, 32, -32, 64, -64], v = new Float64Array(8); // one, two, four and eight bars away
    let loud = 0; for (const x of mag) loud += x * x; loud /= n;
    for (let f = 0; f < n; f++) {
      let own = 0, total = 0; const o = f * K;
      for (let k = 1; k < K - 1; k++) {
        const m = mid[o + k], all = mag[o + k]; total += all * all; if (m <= 0 || all < mag[o + k - 1] || all < mag[o + k + 1]) continue;
        let c = 0; for (const d of near) { const g = f + d; if (g >= 0 && g < n) { const q = g * K + k; v[c++] = Math.max(mag[q], 0.7 * mag[q - 1], 0.7 * mag[q + 1]); } }
        if (!c) continue; const usual = v.subarray(0, c).sort()[c - (c > 5 ? 3 : 2)] ?? v[0], left = m - usual; if (left > 0) own += left * left;
      }
      raw[f >> 1] += 0.5 * own / (total + 0.15 * loud || 1);
    }
    // Smoothed over a bar, then measured against the track itself.
    const soft = Array.from(raw, (_, b) => { let s = 0, w = 0; for (let j = Math.max(0, b - 2); j <= Math.min(beats - 1, b + 2); j++) { s += raw[j]; w++; } return s / w; });
    const order = [...soft].sort((a, b) => a - b), at = (q) => order[Math.floor(q * (beats - 1))], floor = Math.min(at(0.1), 0.04), top = Math.max(at(0.8), 0.06);
    return soft.map((x) => Math.round(100 * Math.min(1, Math.max(0, (x - floor) / (top - floor)))));
  }

  // ---------- looking things up; positions are seconds into the track ----------
  const beatAt = (e, pos) => Math.min(e.chord.length - 1, Math.max(0, Math.floor((pos - e.from) / e.step + 0.1)));
  function chordAt(e, pos, shift = 0) { const i = beatAt(e, pos), c = e.chord[i]; return { root: (c % 12 + shift + 12) % 12, minor: c > 11, sure: e.sure[i] / 100, tuning: e.tuning }; }
  function mean(list, e, pos, sec) { let s = 0, n = 0; for (let i = beatAt(e, pos), z = Math.max(i + 1, Math.ceil((pos + sec - e.from) / e.step - 0.1)); i < z && i < list.length; i++) { s += list[i]; n++; } return n ? s / n / 100 : 0; }
  // How much singing or soloing there is in a stretch, and how clear its chords are. Both 0 to 1.
  const leadAt = (e, pos, sec) => (e ? mean(e.lead, e, pos, sec) : 0), sureAt = (e, pos, sec) => (e ? mean(e.sure, e, pos, sec) : 0);
  // The voice model hears how much of the sound is a voice, many times a second. Kept as one number per beat, 0 to 100, averaged
  // over a second. A share of 0.08 is where singing begins, and it comes out as 50, the same line `lead` is judged by.
  function voice(e, share, hop, edge = 2048 / 44100) {
    const sum = new Float64Array(share.length + 1); share.forEach((v, i) => { sum[i + 1] = sum[i] + v; }); const at = (s) => Math.min(share.length, Math.max(0, Math.round((s - edge) / hop)));
    return e.chord.map((_, b) => { const mid = e.from + (b + 0.5) * e.step, half = Math.max(0.5, e.step / 2), x = at(mid - half), y = at(mid + half); return y > x ? Math.round(100 * Math.min(1, (sum[y] - sum[x]) / (y - x) / 0.16)) : 0; });
  }
  // Singing in a stretch of track t, 0 to 1: the real voice if the model heard it, otherwise whatever stands out.
  const sungAt = (t, pos, sec) => (t.voice && t.ear ? mean(t.voice, t.ear, pos, sec) : leadAt(t.ear, pos, sec));
  return { listen, voice, chordAt, leadAt, sungAt, sureAt };
}
if (typeof module !== 'undefined') module.exports = SegueEar();
