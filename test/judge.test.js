const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js'), M = require('../moves.js'), Brain = require('../brain.js')(C);

const songs = [0, 1, 2, 3].map((i) => { const [l, r] = C.demo(i, C.RATE, 48); return { t: i, info: C.analyze(C.mono([l, r])) }; });

test('beat one follows the chords when the loudness points elsewhere', () => {
  const sr = C.RATE, P = 0.5, x = new Float32Array(sr * 96); // equal kicks on every beat, shakers that come and go on beat three, chords that change on beat one
  let seed = 7; const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741824 - 1;
  for (let i = 0; i < x.length; i++) { const t = i / sr, b = t / P, bt = (b % 1) * P, f = [440, 523.3, 392, 493.9][Math.floor(b / 4) % 4], loud = Math.floor((b + 2) / 4) % 2; x[i] = 0.6 * Math.sin(330 * bt) * Math.exp(-bt * 14) + 0.09 * (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * 1.5 * t)) + (loud ? 0.12 : 0.01) * noise() * Math.exp(-((b * 2) % 1) * 6); }
  const t = C.analyze(x), first = (t.anchor + t.down * 60 / t.bpm) % 2; assert.ok(Math.min(first, 2 - first) < 0.08, `beat one at ${first.toFixed(2)}`);
});
test('the grid follows what the beat model heard', () => {
  const t = { ...songs[1].info }, P = 60 / 124, beats = Array.from({ length: 120 }, (_, i) => 0.01 + i * P), downs = beats.filter((_, i) => i % 4 === 3);
  C.adopt(t, { beats, downs }); assert.equal(t.meter, 4); assert.ok(Math.abs(t.bpm - 124) < 0.05); const first = t.anchor + t.down * 60 / t.bpm; assert.ok(Math.abs(((first - downs[0]) / (4 * P)) % 1) < 0.03);
});
test('an unsure beat model changes nothing', () => { const t = { ...songs[0].info }, was = [t.bpm, t.anchor, t.down]; C.adopt(t, { beats: Array.from({ length: 60 }, (_, i) => i * 0.5 + (i % 3) * 0.13), downs: [] }); assert.deepEqual([t.bpm, t.anchor, t.down], was); });
test('the judge dislikes big tempo jumps and early entries', () => {
  const a = songs[1].info, b = C.entry(songs[2].info, 'best'), base = { a, b, aPos: 20, now: 0 }, m = { clash: 0, shift: 0 };
  const p = { kind: 'blend', synced: true, when: 0, dur: 16, bStart: 0, solo: 32, bRate: 1, fit: 0.8, bPos: b.best - 16 }, good = Brain.judge({ ...base, m, p }), early = Brain.judge({ ...base, m, p: { ...p, bPos: Math.max(0, b.best - 30) } });
  assert.ok(early.parts.entry > good.parts.entry); assert.ok(Brain.judge({ ...base, b: { ...b, bpm: b.bpm * 1.15 }, m, p }).parts.tempo > good.parts.tempo + 1);
});
test('choosing is repeatable and returns a complete draft', () => {
  const near = C.earshot(songs), a = songs[0].info, list = songs.slice(1).map((s) => ({ t: s.t, b: C.entry(s.info, 'best'), level: 5, apart: near(a, s.info) })), go = () => { let n = 4; return Brain.choose(list, { a, entered: a.in, aRate: 1, lock: true, levelA: 5, energy: 6, style: 'club', recent: [] }, { random: () => (n = (n * 48271) % 2147483647) / 2147483647 }); };
  const x = go(); assert.deepEqual(x, go()); assert.ok(x.chance.length === 3 && Number.isFinite(x.cost) && (M[x.kind] || ['blend', 'filter', 'echo', 'wash', 'double', 'loop', 'bridge'].includes(x.kind)));
});
test('genres: kin stay together, strangers cost something, and no tag means no verdict', () => {
  for (const [a, b] of [['Deep House', 'Techno'], ['Hip-Hop/Rap', 'Trap'], ['Turbo Folk', 'Narodna'], ['R&B', 'Hip Hop'], ['Rock', ''], [undefined, 'Jazz'], ['Soundtrack', 'House'], ['Pop', 'Dance Pop']]) assert.equal(C.strangers(a, b), 0, a + ' / ' + b);
  for (const [a, b] of [['House', 'Metal'], ['Jazz', 'Techno'], ['Narodna', 'Trap']]) assert.equal(C.strangers(a, b), 1, a + ' / ' + b);
  const list = songs.map((s) => ({ info: s.info, level: 5, title: String(s.t) })), plain = C.pickNext(list, list[0], 1, [], 5, true, 'list'), moved = C.pickNext(list, list[0], 1, [], 5, true, 'list', (t) => (t === plain[0] ? 50 : 0)); assert.equal(moved.at(-1), plain[0], 'a clash sends a song to the back');
});
test('volume is what the ear hears: bass counts less than voices', () => {
  const tone = (hz, g = 0.3) => C.analyze(Float32Array.from({ length: C.RATE * 12 }, (_, i) => g * Math.sin(2 * Math.PI * hz * i / C.RATE))), db = (a, b) => 20 * Math.log10(a.volume / b.volume);
  assert.ok(Math.abs(db(tone(1000, 0.3), tone(1000, 0.15)) - 6.02) < 0.05); assert.ok(db(tone(1000), tone(40)) > 4); assert.ok(db(tone(3000), tone(1000)) > 2); assert.equal(C.analyze(new Float32Array(C.RATE * 12)).volume ?? 0, 0);
});
