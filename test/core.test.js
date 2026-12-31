const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

const info = C.DEMOS.map((_, i) => {
  const [l, r] = C.demo(i, C.RATE);
  return C.analyze(l.map((v, j) => (v + r[j]) / 2));
});
const phaseErr = (t, P) => { const m = ((t % P) + P) % P; return Math.min(m, P - m); };

test('detects tempo', () => info.forEach((t, i) => assert.ok(Math.abs(t.bpm - C.DEMOS[i].bpm) < 0.05, `${t.bpm} instead of ${C.DEMOS[i].bpm}`)));

test('finds beats and downbeats', () => info.forEach((t, i) => {
  const bar = 240 / C.DEMOS[i].bpm;
  for (const p of [0, 20, 60]) assert.ok(phaseErr(C.downbeatAfter(t, p), bar) < 0.02, `track ${i}, ${p}s: ${C.downbeatAfter(t, p)}`);
}));

test('keeps both tracks beat-aligned through a transition', () => {
  const a = info[1], b = info[2], now = 100, aPos = 50, aRate = 1.01;
  const m = C.planMix({ a, aPos, aRate, b, now, phrase: true });
  assert.ok(m.synced && m.when > now);
  for (const dt of [0, m.dur]) {
    const pa = (aPos + (m.when + dt - now) * aRate) / (60 / 124), pb = (m.bPos + dt * m.bRate) / (60 / 126);
    const err = phaseErr(pa - pb, 1) * 60 / 124;
    assert.ok(err < 0.025, `off by ${err}s`);
  }
});

test('echoes out instead of stretching when tempos are too far apart', () => {
  const m = C.planMix({ a: { ...info[0], bpm: 100 }, aPos: 10, aRate: 1, b: info[3], now: 0 });
  assert.equal(m.kind, 'echo');
  assert.equal(m.bRate, 1);
  assert.equal(m.bPos, info[3].drop);
});

test('matches half and double time', () => assert.ok(Math.abs(C.matchRate(124, { bpm: 62 }) - 1) < 1e-9));

test('picks by tempo, key and energy without repeating recent tracks', () => {
  const am = { root: 9, minor: true }, gis = { root: 8, minor: true };
  const mk = (bpm, key, level) => ({ level, info: { ...info[0], bpm, key } });
  const cur = mk(124, am, 5), near = mk(125, am, 5), far = mk(150, am, 5), clash = mk(125, gis, 5), hot = mk(125, am, 10);
  assert.equal(C.pickNext([cur, far, clash, near], cur, 1, [cur]), near);
  assert.equal(C.pickNext([cur, near, hot], cur, 1, [cur], 10), hot);
  assert.notEqual(C.pickNext([cur, near, hot], cur, 1, [cur, near]), near);
  assert.equal(C.pickNext([cur], cur, 1, []), null);
});

test('survives silence', () => {
  const t = C.analyze(new Float32Array(C.RATE * 20));
  assert.equal(C.steady(t), false);
  assert.ok(C.planMix({ a: info[0], aPos: 5, aRate: 1, b: t, now: 0 }).dur > 0);
});

test('Camelot codes and key compatibility', () => {
  assert.equal(C.keyName({ root: 0, minor: false }), '8B');
  assert.equal(C.keyName({ root: 9, minor: true }), '8A');
  assert.equal(C.keyName({ root: 7, minor: false }), '9B');
  assert.equal(C.keyClash({ root: 9, minor: true }, 1, { root: 0, minor: false }, 1), 1);
  assert.ok(C.keyClash({ root: 9, minor: true }, 1, { root: 10, minor: true }, 1) > 1.5);
});

test('detects key', () => {
  const x = new Float32Array(C.RATE * 20);
  for (let i = 0; i < x.length; i++) for (const m of [57, 60, 64, 69, 62, 65, 71]) x[i] += (m === 57 || m === 64 || m === 60 || m === 69 ? 0.12 : 0.04) * Math.sin(2 * Math.PI * 440 * 2 ** ((m - 69) / 12) * i / C.RATE);
  for (let i = 0; i < x.length; i++) if (i % (C.RATE / 2) < 400) x[i] += 0.3 * Math.sin(i * 0.03);
  assert.equal(C.keyName(C.analyze(x).key), '8A');
});

test('finds drop, outro and phrases', () => info.forEach((t, i) => {
  const bar = 240 / C.DEMOS[i].bpm;
  assert.ok([8, 16, 28].some((b) => Math.abs(t.drop - b * bar) < 0.05), `drop at bar ${t.drop / bar}`);
  assert.ok(Math.abs(t.outro - 40 * bar) < 0.05, `outro at bar ${t.outro / bar}`);
  assert.ok(phaseErr(C.downbeatAfter(t, 30, 32), 8 * bar) < 0.03);
}));

test('lands the drop when the old track is gone', () => {
  const m = C.planMix({ a: info[1], aPos: 50, aRate: 1, b: info[2], now: 0, beats: 16, phrase: true, style: 'blend' });
  assert.ok(Math.abs(m.bPos + m.dur * m.bRate - info[2].drop) < 0.05);
});
