const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Alac = require('../alac.js');

// The fixtures were encoded from this signal: tones, silence, noise, tones with noise, and full-scale squares.
const signal = (i, c, bits) => {
  const m = 2 ** (bits - 1) - 1, part = Math.floor(i / 4000) % 5;
  let h = Math.imul(i * 2 + c + 1, 2654435761) >>> 0; h = (Math.imul(h ^ h >>> 15, 2246822519) >>> 0) / 4294967296 * 2 - 1;
  const s = Math.sin(i * (0.031 + 0.004 * c)) * 0.5 + Math.sin(i * 0.2) * 0.2;
  return Math.round(m * [s, 0, h * 0.99, s * 0.9 + h * 0.002, i % 200 < 100 ? 1 : -1][part]);
};
const file = (n) => { const b = fs.readFileSync(path.join(__dirname, 'fixtures', n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

for (const [name, bits, channels, rate] of [['stereo16', 16, 2, 44100], ['mono16', 16, 1, 44100], ['stereo24', 24, 2, 48000]]) test(`Apple Lossless, ${name}: every sample is exact`, () => {
  const r = Alac.decode(file(name + '.m4a'));
  assert.equal(r.rate, rate); assert.equal(r.channels.length, channels); assert.equal(r.channels[0].length, 20500);
  r.channels.forEach((x, c) => x.forEach((v, i) => { if (v !== signal(i, c, bits) / 2 ** (bits - 1)) assert.fail(`channel ${c}, sample ${i}: ${v * 2 ** (bits - 1)} instead of ${signal(i, c, bits)}`); }));
});
test('other files are left alone', () => {
  assert.equal(Alac.decode(new ArrayBuffer(0)), null);
  assert.equal(Alac.decode(new TextEncoder().encode('RIFF....WAVEfmt ....').buffer), null);
});
test('damaged files fail cleanly and quickly', () => {
  let seed = 5; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, t0 = Date.now();
  for (let k = 0; k < 150; k++) {
    const b = new Uint8Array(file('stereo16.m4a')); for (let i = 0; i < 1 + k % 20; i++) b[Math.floor(rnd() * b.length)] = rnd() * 256;
    try { const r = Alac.decode(k % 3 ? b.buffer : b.buffer.slice(0, Math.floor(rnd() * b.length))); for (const c of r?.channels ?? []) assert.ok(c.every(Number.isFinite)); } catch (e) { assert.ok(e instanceof Error && e.name !== 'AssertionError', e.message); }
  }
  assert.ok(Date.now() - t0 < 20000);
});
