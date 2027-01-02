const test = require('node:test'), assert = require('node:assert/strict'), C = require('../core.js'), Ear = require('../ear.js'), M = require('../moves.js'), Brain = require('../brain.js')(C);
// A song at 120 whose sections begin three bars later than an even grid would say: 11, 19, 27 ... with a new chord loop each time.
const RATE = C.RATE, P = 0.5, BARS = 84, ODD = 3;
const notes = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], full = (bar) => bar >= ODD && Math.floor((bar - ODD) / 8) % 3 !== 2, x = Float32Array.from({ length: BARS * 4 * P * RATE }, (_, i) => { const s = i / RATE, b = s / P, u = (b % 1) * P, bar = Math.floor(b / 4), c = notes[((bar - ODD) % 4 + 4) % 4]; let v = 0; for (const n of c) v += 0.06 * Math.sin(2 * Math.PI * 440 * 2 ** ((n - 69) / 12) * s); return v + (full(bar) ? 0.7 * Math.sin(330 * u) * Math.exp(-u * 13) + 0.12 * Math.sin(2 * Math.PI * 55 * s) + (b % 1 > 0.5 ? 0.15 * (((i * 7919) % 101) / 50 - 1) * Math.exp(-(u - 0.25) * 40) : 0) : 0.25 * Math.sin(330 * u) * Math.exp(-u * 13)); });
const song = C.analyze(x); C.setDown(song, 0); song.ear = Ear.listen([x, x], song, RATE); C.turnings(song);
const barOf = (s) => s / (4 * P);

test('cues fall where the song really changes, not on an even grid', () => {
  const strong = song.cues.filter((c) => c.n > 1).map((c) => Math.round(barOf(c.at))); assert.ok(strong.length >= 4, 'cues at ' + strong);
  const real = strong.filter((b) => (b - ODD) % 8 === 0); assert.ok(real.length / strong.length > 0.5, 'cues at ' + strong); assert.equal((Math.round(barOf(song.best)) - ODD + 80) % 8, 0, 'the best part starts at bar ' + barOf(song.best));
  assert.ok(song.parts.every((p, i) => !i || p.at > song.parts[i - 1].at)); assert.equal(C.cueAt(song, -50), 0);
});
const voiced = (from, to, t = song) => ({ ...t, voice: t.ear.chord.map((_, i) => { const s = t.ear.from + i * t.ear.step; return from(s) ? 100 : 0; }), ...to });
test('the voice adds cues where a line ends and where singing starts', () => { const t = voiced((s) => s > 20 && s < 37.5); C.cues(t); const n = (q, at) => q.cues.find((c) => Math.abs(c.at - at) < 0.1)?.n ?? 0, before = song.cues; const plain = { cues: before }; for (const at of [20, 38]) assert.ok(n(t, at) > n(plain, at), 'at ' + at + ': ' + n(t, at)); C.cues(song); });
test('hard limits: cut singers, two at once, and no verdict without the voice', () => {
  const plan = (a, b, wish, leave) => { const m = { ...Brain.nextMove({ a, b, entered: a.in, wish, chance: [0.4, 0.3, 0.7] }), leave, kind: wish }; return { a, b, aPos: leave - 2, now: 0, entered: a.in, m, p: Brain.planMove(m, { a, aPos: leave - 2, aRate: 1, b, now: 0, lock: true }) }; }, b = C.entry(song, 'best'), sings = voiced(() => true), rests = voiced(() => false);
  assert.ok(Brain.faults(plan(sings, { ...b, voice: rests.voice }, 'clean', 86)).includes('cuts the singer')); assert.ok(!Brain.faults(plan(rests, { ...b, voice: rests.voice }, 'clean', 86)).includes('cuts the singer'));
  assert.ok(Brain.faults(plan(rests, { ...b, voice: sings.voice }, 'clean', 86)).includes('starts mid-line')); assert.ok(Brain.faults(plan(sings, { ...b, voice: sings.voice }, 'spin', 86)).includes('effect over singing'));
  for (const f of Brain.faults(plan(song, b, 'clean', 86))) assert.ok(!/sing|line/.test(f), f); assert.ok(Brain.faults(plan(song, b, 'clean', 20)).includes('barely played'));
});
test('the chooser keeps drafts that break nothing, and still answers when all do', () => {
  const a = voiced(() => false), b = C.entry(song, 'best'), ok = { t: 'good', b: { ...b, voice: a.voice }, level: 5, apart: 0.2 }, bad = { t: 'far', b: { ...b, voice: a.voice }, level: 5, apart: 0.99 }, base = { a, entered: a.in, aRate: 1, lock: true, levelA: 5, energy: 5, style: 'club', recent: [] };
  for (let s = 1; s < 8; s++) { let n = s; const random = () => (n = (n * 48271) % 2147483647) / 2147483647; assert.equal(Brain.choose([bad, ok], base, { random }).song, 'good'); assert.equal(Brain.choose([bad], base, { random }).song, 'far'); }
});
