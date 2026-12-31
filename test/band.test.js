const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const M = require('../moves.js');
const Brain = require('../brain.js')(C);

// A track with levels and an ear: chords change every bar, `lead` and `quiet` are functions of the beat.
const CHORDS = [21, 5, 0, 7]; // A minor, F, C, G
function track(bpm, { lead = () => 0, quiet = () => false, sure = 90, beats = 288, walks = true } = {}) {
  const P = 60 / bpm, fps = 100, n = Math.round(beats * P * fps), of = (f, hit = 0) => Uint8Array.from({ length: n }, (_, i) => { const b = i / fps / P, x = b % 1; return f(Math.floor(b)) * (hit === 1 ? 0.5 + 1.3 * Math.exp(-x * 7) : hit === 2 ? 0.6 + 1.6 * Math.exp(-x * 9) * (Math.floor(b) % 2) : 1); }), duration = beats * P;
  const parts = Array.from({ length: beats / 16 }, (_, i) => ({ at: i * 16 * P, power: i % 6 === 5 ? 0.6 : 0.9, bass: 0.9 }));
  return { bpm, confidence: 8, anchor: 0, down: 0, phrase: 0, drifts: false, duration, start: 0, end: duration, in: 0, out: duration, drop: 64 * P, best: 64 * P, outro: duration, key: { root: 9, minor: true }, parts, fps, onset: new Uint16Array(n), loud: 0.2, full: of((b) => (quiet(b) ? 6 : 64)), low: of((b) => (quiet(b) ? 2 : 38), 1), high: of((b) => (quiet(b) ? 2 : 22), 2),
    ear: { from: 0, step: P, tuning: 0.1, key: { root: 9, minor: true }, chord: Array.from({ length: beats }, (_, b) => CHORDS[(b >> 2) % 4]), sure: new Array(beats).fill(sure), low: Array.from({ length: beats * 2 }, (_, i) => { const c = CHORDS[(i >> 3) % 4], third = c > 11 ? 3 : 4; return walks ? (c + [0, 0, 7, 0, third, third, 0, 7][i % 8]) % 12 : -1; }), lead: Array.from({ length: beats }, (_, b) => 100 * lead(b)) } };
}
const FADES = Object.keys(M).filter((k) => M[k].type === 'fade'), all = [...FADES, 'blend', 'filter'];
function mix(wish, a, b, over = {}) {
  const m = Brain.nextMove({ a, b, entered: 0, style: 'wild', wish, chance: [0.4, 0.3, 0.7], energy: 7, ...over }), aPos = m.leave - 2;
  return { m, aPos, p: Brain.planMove(m, { a, aPos, aRate: 1, b, now: 0, lock: true }) };
}
const floor = (p, a, aPos, b) => p.times.slice(0, p.solo).map((t, k) => { const h = Brain.hands(p, (k + 0.5) / p.solo), beat = p.times[1] - p.times[0]; return Math.hypot(Brain.sounds(a, aPos + t, beat, h.from, Math.min(1, 2 * (1 - h.x))), Brain.sounds(b, p.bPos + (t - p.bStart) * p.bRate, beat, h.to, Math.min(1, 2 * h.x))); });

test('no recipe ever empties the floor', () => {
  const a = track(124), b = track(125);
  for (const kind of all) { const { p, aPos } = mix(kind, a, b); assert.equal(p.kind, kind); const v = floor(p, a, aPos, b); assert.ok(Math.min(...v) > 0.42, `${kind}: ${v.map((x) => x.toFixed(1)).join(' ')}`); }
});
test('the old song sinks a step at a time and is gone at the end', () => {
  const a = track(124), b = track(125);
  for (const kind of all.filter((k) => !['chop', 'hook'].includes(k))) {
    const { p, aPos } = mix(kind, a, b), beat = p.times[1] - p.times[0], left = Array.from({ length: p.solo }, (_, k) => { const h = Brain.hands(p, (k + 0.5) / p.solo), at = aPos + p.times[k]; return 20 * Math.log10(Math.max(1e-3, Brain.sounds(a, at, beat, h.from, Math.sin(Math.min(1, 2 * (1 - h.x)) * Math.PI / 2)) / Brain.sounds(a, at, beat, null))); }), say = `${kind}: ${left.map((x) => x.toFixed(0)).join(' ')}`;
    for (let k = 1; k < p.solo - 2; k++) assert.ok(left[k - 1] - left[k] < (p.solo < 20 ? 8 : 6), say);
    assert.ok(left[Math.floor(p.solo * 0.6)] > -12, say); if (kind !== 'gateout') assert.ok(left.at(-1) < -16, say); // its gate, which closes the rest, isn't counted here
  }
});
test('the band carries a passage where both songs are quiet', () => {
  const a = track(124, { quiet: (b) => b % 32 > 20 }), b = track(124, { quiet: (b) => b % 32 > 20 }), { m, p } = mix('blend', a, b);
  assert.ok(p.thin.some(Boolean)); const notes = Brain.score(p, m, b.key);
  p.thin.forEach((x, k) => { if (x) assert.ok(notes.some((e) => e.t >= p.times[k] - 0.01 && e.t < p.times[k + 1]), `beat ${k} is empty`); });
});
test('two singers never fight', () => {
  const a = track(124, { lead: () => 1 }), b = track(124, { lead: () => 1 });
  for (const kind of ['blend', 'longride', 'lift', 'handoff']) { const { p } = mix(kind, a, b); for (let u = 0.2; u < 0.8; u += 0.02) { const h = Brain.hands(p, u); assert.ok(Math.min(h.from.mid, h.to.mid) < -0.2, `${kind} at ${u.toFixed(2)}`); } }
});
test('players stay in the key and on the chord', () => {
  const a = track(124), b = track(124), scale = [9, 11, 0, 2, 4, 5, 7, 8]; let played = 0;
  for (const kind of ['bassbreak', 'strum', 'pianobreak', 'stringsup', 'bassrun', 'blend']) {
    const { m, p } = mix(kind, a, b); assert.equal(p.kind, kind);
    for (const e of Brain.score(p, m, b.key)) if (e.note !== undefined) { played++; assert.ok(e.note > 25 && e.note < 90 && e.len > 0 && e.gain <= 1, JSON.stringify(e)); assert.ok(scale.includes(Math.round(e.note - 0.1) % 12), `${kind}: ${e.note}`); }
    if (M[kind]?.star) assert.ok(Brain.score(p, m, b.key).some((e) => e.sound === M[kind].star), `${kind}: the player is missing`);
  }
  assert.ok(played > 200);
});
test('the bass doubles the line of the song and never takes its low end away', () => {
  const a = track(124), b = track(124); let played = 0;
  for (const kind of [...all, 'bassrun']) {
    const { m, p } = mix(kind, a, b), before = Brain.hands(p, 0.4).from.low;
    if (['bass', 'drums'].includes(M[kind]?.star) || kind === 'pianobreak') assert.ok(before > -0.1, `${kind} takes the bass out`);
    for (const e of Brain.score(p, m, b.key)) if (e.sound === 'bass') { const k = p.times.findLastIndex((t) => t <= e.t + 0.01); played++; assert.ok(p.thin?.[k] || (e.layer && e.note >= 40), `${kind}, beat ${k}`); }
  }
  assert.ok(played > 20);
});
test('soft basses creep in, the others start with a punch', () => {
  const a = track(124), line = (bass) => Brain.touchNotes({ at: 16 * 60 / 124, beats: 16, kind: 'bass', bass }, Array.from({ length: 17 }, (_, k) => k / 2), a, 0, 0).filter((e) => e.sound === 'bass');
  for (const kind of Object.keys(Brain.BASSES)) { const x = line(kind), full = Math.max(...x.map((e) => e.gain)); assert.ok(x.length > 5, kind); if (Brain.softly(kind, 16)) { assert.ok(x[0].gain < 0.55 * full && x.at(-1).gain < 0.95 * full, `${kind} jumps in`); x.forEach((e, i) => { if (i) assert.ok(e.open - x[i - 1].open < 0.55, `${kind} jumps at ${e.t}`); }); } else assert.ok(x[0].gain > 0.7 * full, kind); }
});
test('the bass plays the line of the song, and nothing at all when it is unclear', () => {
  const a = track(124), P = 60 / 124, line = Brain.lineOf(a, 32 * P, 16); let n = 0;
  line.forEach((beat, k) => beat.forEach((x) => { n++; assert.equal(x.note % 12, a.ear.low[2 * (32 + k) + (x.s >> 1)]); assert.ok(x.note >= 28 && x.note <= 43); }));
  assert.ok(n >= 16 && new Set(line.flat().map((x) => x.note)).size > 4, 'too plain');
  const vague = track(124, { walks: false }); assert.equal(Brain.lineOf(vague, 32 * P, 16), null);
  const flat = track(124); flat.ear.low.fill(9); assert.equal(Brain.lineOf(flat, 32 * P, 16), null, 'one note over and over is not a line');
  for (let c = 0.05; c < 1; c += 0.1) assert.ok(!Brain.touches(vague, 0, vague.duration - 20, 'wild', c, { level: 'more' }).some((x) => x.kind === 'bass'));
  for (const kind of ['blend', 'handoff']) { const { m, p } = mix(kind, vague, vague); assert.ok(!Brain.score(p, m, null).some((e) => e.sound === 'bass')); }
});
test('fast drums only announce a real drop, and never over a singer', () => {
  const P = 60 / 124, fast = (a, x) => Brain.touchNotes(x, Array.from({ length: x.beats + 1 }, (_, k) => k * P), a, 0, 3).some((e) => /^(tom|snare)/.test(e.sound)), find = (a) => Array.from({ length: 20 }, (_, i) => Brain.touches(a, 0, a.duration - 20, 'club', 0.02 + i / 20.5).filter((x) => fast(a, x)));
  const flat = track(124); for (const x of find(flat)) for (const e of x) { const at = e.at + e.beats * P, i = flat.parts.findIndex((p) => Math.abs(p.at - at) < 0.1); assert.ok(flat.parts[i].power - flat.parts[i - 1].power > 0.2, 'no drop there'); }
  assert.ok(find(flat).every((x) => x.length <= 1), 'more than once in a track'); assert.ok(find(flat).some((x) => x.length)); assert.ok(find(track(124, { lead: () => 1 })).every((x) => !x.length), 'over the singing');
});
test('nobody guesses: unclear chords mean no melody, and Off means off', () => {
  const vague = () => track(124, { sure: 20 }), { m, p } = mix('blend', vague(), vague()); assert.ok(Brain.score(p, m, null).every((e) => e.note === undefined));
  for (const kind of [null, 'blend', 'dropswap', 'spin']) { const x = mix(kind, track(124), track(124), { band: 'off' }); assert.deepEqual(Brain.score(x.p, x.m, null), []); }
  assert.deepEqual(Brain.touches(track(124), 0, 130, 'club', 0.5, { level: 'off' }), []);
});
test('sits in between mixes without overlapping itself', () => {
  const full = track(124, { lead: (b) => (b % 32 < 12 ? 1 : 0) }), P = 60 / 124; let seen = new Set();
  const light = { ...full, parts: full.parts.map((p) => ({ ...p, bass: 0.3 })) }; // no bass to take the place of, so the others get their turn
  for (let c = 0.05; c < 1; c += 0.1) for (const [style, a] of [['club', full], ['wild', full], ['club', light]]) {
    const list = Brain.touches(a, 0, a.duration - 30, style, c, { level: 'more' }).filter((x) => !['stutter', 'lift', 'fill'].includes(x.kind));
    list.forEach((x, i) => { seen.add(x.kind); if (i) assert.ok(x.at >= list[i - 1].at + list[i - 1].beats * P - 0.01, 'overlap'); const T = Array.from({ length: x.beats + 1 }, (_, k) => k * P), notes = Brain.touchNotes(x, T, a, 1, 5); assert.ok(notes.length, x.kind); for (const e of notes) assert.ok(e.t >= -0.01 && e.t < T.at(-1) + 0.01 && e.gain > 0); });
  }
  assert.ok(seen.has('sit in') && seen.has('answer'), [...seen].join());
});
