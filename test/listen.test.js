const test = require('node:test'), assert = require('node:assert'), C = require('../core.js'), Ear = require('../ear.js'), Brain = require('../brain.js')(C);
// A plain song at 120 with a clear bar, and what a listening model would say about it.
const make = (bpm = 120, sec = 90) => { const P = 60 / bpm, x = new Float32Array(C.RATE * sec); for (let i = 0; i < x.length; i++) { const t = i / C.RATE, b = t / P, u = (b % 1) * P; x[i] = (b % 4 < 1 ? 0.9 : 0.5) * Math.sin(345 * u) * Math.exp(-u * 14) + 0.1 * Math.sin((1100 + 200 * (Math.floor(b / 4) % 4)) * t); } return C.analyze(x); };
const song = make(), heard = (from, { bpm = 120, off = 0, bar = 4, one = 0 } = {}) => { const P = 60 / bpm, beats = [], downs = []; for (let k = Math.ceil(from / P); k * P < from + 30; k++) { beats.push(k * P + off); if ((k - one) % bar === 0) downs.push(k * P + off); } return { beats, downs }; };
const oneAt = (t) => { const d = t.anchor + t.down * 60 / t.bpm; return d - Math.round(d / (240 / t.bpm)) * (240 / t.bpm); };

test('one clear listen settles the grid', () => {
  const t = C.settle(song, [heard(30, { one: 2 })]);
  assert.ok(C.clear(t) && !t.shaky && t.meter === 4); assert.ok(Math.abs(t.bpm - 120) < 0.1 && Math.abs(Math.abs(oneAt(t)) - 1) < 0.05, 'bar one moved to where the model heard it');
  assert.ok(!song.net, 'the first analysis stays as it was');
});
test('a second listen that agrees keeps the grid, one that disagrees marks it unsure', () => {
  const vague = { ...heard(30), downs: [30, 32.5, 34, 37.5, 39, 43.5] }, fine = C.settle(song, [vague, heard(50)]);
  assert.ok(C.clear(fine) && !fine.shaky); assert.ok(C.settle(song, [vague, heard(50, { bpm: 97 })]).shaky);
  assert.ok(C.settle(song, [vague, { beats: [], downs: [] }]).shaky, 'no second opinion and no clear first one');
});
test('unsure songs and mixed meters are never beat-matched', () => {
  const plain = { ...song, entered: 0 }, pick = (a, b) => new Set(Array.from({ length: 60 }, (_, i) => Brain.nextMove({ a, b, entered: a.in, chance: [(i * 0.37) % 1, (i * 0.61) % 1, (i * 0.83) % 1] }).kind));
  for (const [a, b] of [[{ ...plain, shaky: true }, plain], [plain, { ...plain, shaky: true }], [{ ...plain, meter: 3 }, { ...plain, meter: 4 }], [plain, { ...plain, meter: 3 }]]) { assert.ok(!C.mates(a, b)); assert.deepEqual([...pick(a, b)].filter((k) => !['wash', 'echo'].includes(k)), []); }
  assert.ok(C.mates(plain, { ...plain, meter: 4 }) && C.mates({ ...plain, meter: 3 }, { ...plain, meter: 3 })); assert.ok(pick(plain, plain).size > 3);
  const p = C.planMix({ a: { ...plain, shaky: true }, b: plain, aPos: 10, aRate: 1, now: 0 }); assert.ok(!p.synced && p.bRate === 1);
});
test('fixing the grid by hand makes an unsure song sure again', () => { const t = { ...song, shaky: true }; C.setDown(t, t.anchor); assert.ok(!t.shaky && C.mates(t, song)); });
test('singing from the voice model replaces the guess, beat by beat', () => {
  const ear = { from: 0, step: 0.5, chord: Array(40).fill(0), sure: Array(40).fill(0), lead: Array(40).fill(90) }, hop = 1024 / 44100, share = Float32Array.from({ length: Math.floor(20 / hop) }, (_, i) => (i * hop > 5 && i * hop < 10 ? 0.3 : 0.01));
  const t = { ear }; assert.ok(Ear.sungAt(t, 15, 2) > 0.8, 'without the model the guess stands'); t.voice = Ear.voice(ear, share, hop); assert.equal(t.voice.length, 40);
  assert.ok(Ear.sungAt(t, 6, 3) > 0.9 && Ear.sungAt(t, 1, 3) < 0.1 && Ear.sungAt(t, 12, 5) < 0.1); assert.ok(Ear.leadAt(ear, 15, 2) > 0.8);
});
test('two waltzes meet bar one on bar one, and the band stays out', () => {
  const w = (off, one) => C.settle(song, [heard(30, { bar: 3, one, off })]), a = w(0, 1), b = w(0, 2); assert.equal(a.meter, 3); assert.notEqual(a.three, b.three);
  const beat = (t, pos) => (pos - t.anchor) * t.bpm / 60 - t.three; for (let i = 0; i < 40; i++) { const m = Brain.nextMove({ a, b, entered: a.in, style: 'wild', band: 'more', chance: [(i * 0.37) % 1, (i * 0.61) % 1, (i * 0.83) % 1] }), p = Brain.planMove(m, { a, aPos: m.leave - 2, aRate: 1, b, now: 0, lock: true }); assert.ok(!m.band.length && !m.player, 'band in ' + m.kind); if (!p.synced || p.kind === 'echo' || p.kind === 'wash') continue; const d = beat(a, m.leave - 2 + p.bStart) - beat(b, p.bPos); assert.ok(Math.abs(d - 3 * Math.round(d / 3)) < 0.1, p.kind + ' is off by ' + d); }
});
