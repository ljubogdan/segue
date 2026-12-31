const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const M = require('../moves.js');
const Brain = require('../brain.js')(C);

// A track described by its shape: one number per 16 beats.
function track(bpm, shape, key = { root: 9, minor: true }) {
  const P = 60 / bpm, parts = shape.map((power, i) => ({ at: i * 16 * P, power, bass: power > 0.45 ? 1 : 0.1 })), duration = shape.length * 16 * P;
  const jump = parts.findIndex((p, i) => i && p.power > 0.85 && p.power - parts[i - 1].power > 0.2), drop = jump > 0 ? parts[jump].at : 0;
  return { bpm, confidence: 8, anchor: 0, down: 0, phrase: 0, drifts: false, duration, start: 0, end: duration, in: 0, out: duration, drop, best: drop, outro: duration, key, parts, fps: 100, onset: new Uint16Array(10), loud: 0.2 };
}
const CLUB = [0.4, 0.4, 0.6, 0.6, 0.6, 0.6, 1, 1, 1, 1, 0.4, 0.4, 1, 1, 1, 1, 0.5, 0.4], at = (t, i) => t.parts[i].at;
const ask = (over) => Brain.nextMove({ a: track(124, CLUB), b: track(125, CLUB), entered: 0, ...over });

test('leaves when the energy falls, not at a fixed time', () => {
  const t = track(124, CLUB), P16 = 16 * 60 / 124;
  assert.equal(Brain.leave(t, { entered: 6 * P16, level: 5 }).at, at(t, 16));
  assert.equal(Brain.leave(t, { entered: 0, level: 5 }).at, at(t, 10));
  const lengths = new Set([[2, 3], [5, 5], [9, 9]].flatMap(([level, energy]) => [100, 124, 140].map((bpm) => { const x = track(bpm, [...CLUB, ...CLUB, ...CLUB]); return Math.round(Brain.leave(x, { entered: 0, level, energy }).at); })));
  assert.ok(lengths.size >= 4, [...lengths].join());
});
test('never leaves during a build-up into a drop', () => {
  for (let bpm = 90; bpm < 140; bpm += 3) for (const w of [-1, 0, 1]) { const t = track(bpm, CLUB), x = Brain.leave(t, { entered: 0, wiggle: w }).at; assert.ok(![at(t, 6), at(t, 12)].includes(x), `${bpm}: left right on the drop`); }
});
test('double drop puts both drops on the same beat', () => {
  const a = track(124, CLUB), b = track(126, CLUB), m = ask({ a, b, chance: [0.5, 0.2, 0.5] }); assert.equal(m.kind, 'double');
  const p = Brain.planMove(m, { a, aPos: m.leave - 1, aRate: 1, b, now: 50, lock: true }), t = p.when + 16 * 60 / 124;
  assert.ok(Math.abs(m.leave - 1 + (t - 50) - m.drop) < 0.01, 'old drop'); assert.ok(Math.abs(p.bPos + (t - p.bStart) * p.bRate - b.drop) < 0.01, 'new drop');
  assert.notEqual(ask({ lock: false, b: track(126, CLUB, { root: 10, minor: true }) }).kind, 'double');
});
test('a drum bridge glides from one tempo to the other', () => {
  for (const [x, y] of [[95, 126], [128, 92], [100, 150], [174, 120]]) {
    const a = track(x, CLUB), b = track(y, CLUB), m = ask({ a, b }); assert.equal(m.kind, 'bridge', `${x} to ${y}`);
    const p = Brain.planMove(m, { a, aPos: m.leave - 1, aRate: 1, b, now: 0, lock: true }), bpm = (k) => 60 / (p.times[k + 1] - p.times[k]);
    assert.ok(Math.abs(bpm(0) - x) < 0.01 && [y, y * 2, y / 2].some((q) => Math.abs(bpm(24) - q) < 0.01), `${bpm(0)} to ${bpm(24)}`);
    for (let k = 0; k < 40; k++) assert.ok(Math.abs(bpm(k + 1) / bpm(k) - 1) < 0.045, 'tempo jumps');
    assert.equal(p.bStart, p.times[24]); assert.equal(p.bRate, 1);
    assert.ok(Brain.score(p, m, b.key).filter((e) => e.sound === 'kick').every((e) => p.times.some((q) => Math.abs(q - e.t) < 1e-9)));
  }
});
test('keeps changing tricks and respects the style', () => {
  let seed = 3; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, recent = [], kinds = new Set();
  for (let i = 0; i < 40; i++) { const m = ask({ a: track(124, [...CLUB, 1, 1]), b: track(122, CLUB, { root: 4, minor: true }), recent, chance: [r(), r(), r()], energy: 7 }); recent.push(m.kind); kinds.add(m.kind); assert.ok(!(recent.at(-2) === m.kind && recent.at(-3) === m.kind), 'three in a row: ' + recent.slice(-3)); }
  assert.ok(kinds.size >= 12, [...kinds].join());
  for (let i = 0; i < 40; i++) { const m = ask({ style: 'clean', chance: [r(), r(), r()], b: track(80 + i * 2, CLUB) }); assert.ok((['blend', 'filter', 'echo', 'wash'].includes(m.kind) || M[m.kind]?.soft) && !m.band.length, m.kind); }
});
test('every plan and every note is playable', () => {
  let seed = 11; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (x) => x[Math.floor(r() * x.length)];
  for (let i = 0; i < 20000; i++) {
    const shape = () => Array.from({ length: Math.floor(r() * 24) }, () => 0.2 + 0.8 * r()), make = () => { const t = track(60 + r() * 130, shape(), r() < 0.2 ? null : { root: Math.floor(r() * 12), minor: r() < 0.5 }); if (r() < 0.15) t.confidence = 1; if (!t.parts.length) Object.assign(t, { duration: 1 + r() * 20 }, { end: 1, out: 1, outro: 1 }); return t; };
    const a = make(), b = make(), aRate = 0.93 + r() * 0.14, now = r() * 500, entered = r() * a.duration * 0.5, style = pick(['clean', 'club', 'wild']), soon = r() < 0.3, aPos = r() * a.duration;
    const m = Brain.nextMove({ a, b, entered, aRate, levelA: 1 + r() * 9, levelB: 1 + r() * 9, energy: 1 + r() * 9, style, recent: [pick(['blend', 'loop'])], maxPlay: pick([null, null, Infinity, 45]), beats: pick([null, 16, 64]), chance: [r(), r(), r()], now: soon, wish: r() < 0.6 ? pick(Object.keys(M)) : pick([null, null, 'loop', 'bridge', 'double', 'echo', 'wash', 'chop', 'pump', 'rise', 'slam', 'scratch', 'stutter']) });
    assert.ok(Number.isFinite(m.leave) && m.leave <= a.duration + 0.01, JSON.stringify(m)); if (soon) { m.leave = aPos; m.now = true; }
    const p = Brain.planMove(m, { a, aPos, aRate, b, now, lock: r() < 0.5 }), what = JSON.stringify([i, m.kind, { ...p, times: p.times.length }, aPos, a.duration, b.duration]);
    for (const k of ['when', 'dur', 'bStart', 'bPos', 'bRate', 'hold']) assert.ok(Number.isFinite(p[k]), k + ' ' + what);
    assert.ok(p.when > now && p.dur > 0 && p.bStart >= p.when - 1e-9 && p.bPos >= 0 && p.bPos < b.duration, what);
    assert.ok(p.times.every((t, k) => !k || t > p.times[k - 1]), 'beats out of order ' + what);
    for (const e of Brain.score(p, m, b.key)) assert.ok(e.t >= p.when - 1e-9 && e.gain >= 0 && e.gain <= 1.01 && (e.len === undefined || e.len > 0), JSON.stringify(e) + what);
  }
});
test('touches stay inside the track and out of the way', () => {
  const t = track(124, CLUB), x = Brain.touches(t, 0, at(t, 16), 'club', 0.3), P = 60 / 124;
  assert.ok(x.filter((q) => q.kind === 'lift').some((q) => Math.abs(q.at + 8 * P - at(t, 12)) < 0.01), JSON.stringify(x));
  assert.ok(x.every((q, i) => !i || q.at >= x[i - 1].at + x[i - 1].beats * P - 0.01));
  assert.deepEqual(Brain.touches(t, 0, 100, 'clean'), []);
});

test('a wish is carried out as itself', () => {
  for (const [kind, bpm] of [['loop', 125], ['loop', 90], ['hook', 125], ['chop', 125], ['spin', 90], ['slam', 90], ['stutter', 125], ['scratch', 125], ['bridge', 90], ['wash', 90], ['rise', 125]]) {
    const a = track(124, CLUB), b = track(bpm, CLUB), m = ask({ a, b, wish: kind }); assert.equal(m.kind, kind); assert.equal(Brain.planMove(m, { a, aPos: m.leave - 1, aRate: 1, b, now: 0, lock: true }).kind, kind);
  }
});

test('the book: every recipe is complete, distinct and tidy at both ends', () => {
  const s = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }, seen = new Map(); assert.ok(Object.keys(M).length >= 36, String(Object.keys(M).length));
  for (const [name, r] of Object.entries(M)) {
    assert.ok(r.label && r.w > 0 && r.energy[0] < r.energy[1] && ['fade', 'cut'].includes(r.type), name);
    const shape = JSON.stringify([r.hand, r.slice, r.gate, r.sound, r.drums, r.beats, [0.1, 0.3, 0.45, 0.55, 0.7, 0.9].map((u) => r.do?.(u, s))]); assert.ok(!seen.has(shape), `${name} is the same as ${seen.get(shape)}`); seen.set(shape, name);
    for (let u = 0; u <= 1.0001; u += 0.01) { const h = r.do?.(u, s) ?? {}; for (const v of [h.x ?? 0, h.swap ?? 0, h.send ?? 0, h.jet ?? 0, h.crush ?? 0, h.wob ?? 0]) assert.ok(v >= -1e-9 && v <= 1 + 1e-9, `${name} at ${u}`); for (const side of [h.from, h.to]) for (const k in side ?? {}) assert.ok(['low', 'mid', 'high', 'filter'].includes(k) && Math.abs(side[k]) <= 1, `${name} ${k}`); }
    if (r.type === 'fade') { const a = r.do(0, s), b = r.do(1, s); assert.ok(a.x < 0.01 && b.x > 0.99, name + ' crossfader'); assert.ok(Object.values(b.to ?? {}).every((v) => Math.abs(v) < 0.01), name + ' leaves the new track altered'); if (name !== 'chop') assert.ok(a.swap < 0.05 && b.swap > 0.99, name + ' bass'); }
  }
});

test('no transition is just one track fading down and the other up', () => {
  const s = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  for (const [name, r] of Object.entries(M)) if (r.type === 'fade' && !r.words) {
    for (let u = 0.25; u <= 0.7; u += 0.05) assert.ok(Math.abs(r.do(u, s).x - 0.5) < 0.01, `${name}: a fader is moving in the middle, at ${u.toFixed(2)}`);
    if (r.gate === 'chop') continue;
    const mid = r.do(0.5, s), knobs = (u) => { const h = r.do(u, s); return [h.swap, h.send, h.wash, h.jet, h.crush, h.wob, ...['low', 'mid', 'high', 'filter'].flatMap((k) => [h.from?.[k], h.to?.[k]])].map((v) => v ?? 0); };
    const moved = knobs(0.12).filter((v, i) => Math.abs(v - knobs(0.88)[i]) > 0.15).length; assert.ok(moved + (r.gate || r.drums ? 1 : 0) >= 3 || r.beats === 64, `${name}: too little happens besides the faders (${moved})`);
  }
});
