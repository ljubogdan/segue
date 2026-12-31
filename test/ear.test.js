const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const Ear = require('../ear.js');

// Drums, a bass, chords on every beat and, when asked, a wandering voice in the middle.
function song({ bpm = 120, chords, bars = 32, detune = 0, sings = () => false, sr = C.RATE }) {
  const P = 60 / bpm, n = Math.round(bars * 4 * P * sr), L = new Float32Array(n), R = new Float32Array(n), hz = (m) => 440 * 2 ** ((m + detune - 69) / 12); let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, b = t / P, x = (b % 1) * P, bar = Math.floor(b / 4), [r, minor] = chords[bar % chords.length];
    let m = 0.5 * Math.sin(330 * x) * Math.exp(-x * 14) + (b % 2 >= 1 ? 0.12 * Math.sin(i * i) * Math.exp(-x * 25) : 0) + 0.2 * Math.sin(2 * Math.PI * hz(36 + r) * t), side = 0;
    [0, minor ? 3 : 4, 7].forEach((d, k) => { for (let h = 1; h < 5; h++) { const v = 0.06 / h * Math.sin(2 * Math.PI * h * hz(60 + r + d) * t) * Math.exp(-x * 2); m += v; side += (k - 1) * v * 0.6; } });
    if (sings(Math.floor(b))) { ph += hz(67 + 4 * Math.sin(t * 2.7) + 3 * Math.sin(t * 1.13)) / sr; for (let h = 1; h < 8; h++) m += 0.09 / h * Math.sin(2 * Math.PI * h * ph); }
    L[i] = (m + side) * 0.6; R[i] = (m - side) * 0.6;
  }
  return [L, R];
}
const listen = (o) => { const x = song(o), t = C.analyze(C.mono(x)); return { t, e: Ear.listen(x, t, C.RATE) }; };

test('hears the chords, in any key and tuning', () => {
  for (const [bpm, up, detune] of [[120, 0, 0], [98, 5, 0.3], [138, 9, -0.35]]) {
    const chords = [[9, 1], [5, 0], [0, 0], [7, 0]].map(([r, m]) => [(r + up) % 12, m]), { e } = listen({ bpm, chords, detune }), P = 60 / bpm;
    let right = 0, sure = 0; for (let b = 0; b < 124; b++) { const c = Ear.chordAt(e, (b + 0.3) * P), [r, m] = chords[Math.floor(b / 4) % 4]; right += c.root === r && c.minor === !!m; sure += c.sure / 124; }
    assert.ok(right > 112, `${bpm} BPM: ${right} of 124 beats`); assert.ok(sure > 0.6, `sure ${sure}`); assert.ok(Math.abs(e.tuning - detune) < 0.06, `tuning ${e.tuning}`);
  }
});
test('hears where somebody sings', () => {
  const { e } = listen({ chords: [[9, 1], [5, 0], [0, 0], [7, 0]], bars: 48, sings: (b) => b % 64 >= 32 }), P = 0.5;
  for (let s = 0; s < 160; s += 32) { const v = Ear.leadAt(e, (s + 3) * P, 26 * P); assert.ok(s % 64 ? v > 0.6 : v < 0.25, `beat ${s}: ${v}`); }
});
test('writes down the bassline', () => {
  const sr = C.RATE, P = 0.5, n = 128 * P * sr, L = new Float32Array(n), roots = [9, 5, 0, 7];
  let ph = 0; for (let i = 0; i < n; i++) { const t = i / sr, b = t / P, x = (b % 1) * P, h = Math.floor(b * 2), root = roots[Math.floor(b / 4) % 4], minor = root === 9, d = [0, 0, 7, 0, minor ? 3 : 4, minor ? 3 : 4, 7, 0][h % 8]; ph += 440 * 2 ** ((28 + ((root + d - 28) % 12 + 12) % 12 - 69) / 12) / sr; L[i] = 0.3 * Math.sin(2 * Math.PI * ph) + 0.5 * Math.sin(2 * Math.PI * (52 * x + 3 * (1 - Math.exp(-x * 40)))) * Math.exp(-x * 14); for (const q of [0, minor ? 3 : 4, 7]) L[i] += 0.05 * Math.sin(2 * Math.PI * 440 * 2 ** ((60 + root + q - 69) / 12) * t); }
  const e = Ear.listen([L], { bpm: 120, confidence: 9, anchor: 0, down: 0, duration: n / sr, key: { root: 9, minor: true } }, sr); let right = 0, told = 0;
  for (let h = 0; h < 250; h++) { const pos = (h + 0.3) * P / 2, v = Ear.lowAt(e, pos); if (v === null) continue; told++; const root = roots[Math.floor(h / 8) % 4], minor = root === 9; right += v === (root + [0, 0, 7, 0, minor ? 3 : 4, minor ? 3 : 4, 7, 0][h % 8]) % 12; }
  assert.ok(told > 130, `only ${told} told`); assert.ok(right / told > 0.8, `${right} of ${told}`);
});
test('moves chords along with the pitch and survives odd input', () => {
  const { e } = listen({ chords: [[9, 1]] });
  assert.equal(Ear.chordAt(e, 10, 1).root, 10); assert.equal(Ear.chordAt(e, 10, -1).root, 8);
  for (const p of [-5, 0, 1e6]) assert.ok(Number.isFinite(Ear.chordAt(e, p).root) && Number.isFinite(Ear.leadAt(e, p, 4)));
  assert.equal(Ear.listen([new Float32Array(9000)], { bpm: 0, confidence: 0 }, C.RATE), null);
  assert.equal(Ear.leadAt(null, 3, 4), 0);
});
