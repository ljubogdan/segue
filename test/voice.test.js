const test = require('node:test');
const assert = require('node:assert/strict');
const Voice = require('../voice.js');

test('keeps the singer, drops the band', () => {
  const sr = 22050, bar = Math.round(sr * 240 / 100), n = bar * 10, beat = bar / 4, voice = new Float32Array(n), L = new Float32Array(n), R = new Float32Array(n);
  let ph = 0, seed = 7; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, notes = Array.from({ length: 80 }, () => (r() < 0.25 ? 0 : 190 + 160 * r()));
  for (let i = 0; i < n; i++) { const k = Math.floor(i / (beat / 2)), u = (i % (beat / 2)) / (beat / 2), f = notes[k % 80]; ph += f / sr; const on = f ? Math.sin(Math.PI * u) ** 0.4 : 0; voice[i] = on * 0.1 * [1, 2, 3, 4, 5, 6].reduce((s, h) => s + Math.sin(2 * Math.PI * h * ph) / h ** 0.6, 0);
    const b = (i % beat) / sr, h = ((i + beat / 2) % beat) / sr, chord = [220, 277, 330][Math.floor((i % bar) / (bar / 2))] ; const kick = 0.6 * Math.sin(330 * b) * Math.exp(-b * 14), keys = 0.12 * (Math.sin(6.283 * chord * (i % bar) / sr) + Math.sin(6.283 * chord * 1.5 * (i % bar) / sr)) * Math.exp(-(i % (beat)) / sr * 3), hat = 0.1 * Math.sin((i % 97) * (i % 89)) * Math.exp(-h * 60);
    L[i] = voice[i] + kick + keys + hat; R[i] = voice[i] + kick + keys * 0.8 + hat; }
  const { voice: out } = Voice.lift(L, R, sr, bar), dot = (a, b) => { let s = 0; for (let i = bar; i < n - bar; i++) s += a[i] * b[i]; return s; }, band = L.map((x, i) => x - voice[i]);
  const like = (x, y) => dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y)); assert.ok(like(out, voice) > 0.75, 'voice ' + like(out, voice)); assert.ok(Math.abs(like(out, band)) < 0.2, 'band ' + like(out, band)); assert.ok(like(L, voice) < 0.7, 'the mix itself: ' + like(L, voice));
  const h = Voice.hook(L, R, sr, bar, bar); assert.equal(h.clip.length, 2 * bar); assert.ok(h.clip.every((x) => Math.abs(x) <= 0.91));
});
test('silence and odd input are fine', () => { const z = new Float32Array(60000), h = Voice.hook(z, z, 22050, 8000, 0); assert.ok(h.clip.every(Number.isFinite)); assert.equal(Voice.hook(new Float32Array(3000), new Float32Array(3000), 22050, 8000, 0), null); });
