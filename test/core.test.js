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

// Rougher material than four-on-the-floor. Letters are 16 steps: k kick, s snare, h hat, b bass note.
function groove(bpm, rows, { bars = 40, swing = 0, noise = 0.01, off = 0.2 } = {}) {
  const SR = C.RATE, step = 15 / bpm, x = new Float32Array(Math.ceil((bars * 16 * step + off + 1) * SR));
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 1073741824 - 1;
  const hit = { k: (t) => 0.8 * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 35)))) * Math.exp(-t * 10), s: (t) => (0.5 * rnd() + 0.2 * Math.sin(1200 * t)) * Math.exp(-t * 16), h: (t) => 0.12 * rnd() * Math.exp(-t * 50), b: (t) => 0.35 * Math.sin(2 * Math.PI * 65 * t) * Math.exp(-t * 5) };
  for (let i = 0; i < bars * 16; i++) for (const [name, row] of Object.entries(rows)) {
    const quiet = Math.floor(i / 16) < 8 && name === 'b';
    if (row[i % row.length] !== 'x' || quiet) continue;
    const at = Math.round((off + (i + (i % 2 ? swing : 0)) * step) * SR);
    for (let j = 0; j < SR * 0.35 && at + j < x.length; j++) x[at + j] += hit[name](j / SR);
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * rnd();
  return x;
}
const GROOVES = {
  'house 122': [122, { k: 'x...', s: '....x.......x...', h: '..x.', b: '..xx..x...x..x..' }],
  'pop 104': [104, { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.', b: 'x...x...x...x...' }],
  'hip hop 92, swung': [92, { k: 'x..x......x.....', s: '....x.......x...', h: 'x.', b: 'x..x......x.....' }, { swing: 0.25 }],
  'reggaeton 95': [95, { k: 'x...', s: '...x..x.', h: 'x.', b: 'x..x..x.' }],
  'techno 138': [138, { k: 'x...', h: '..x.', b: '.xxx' }],
  'drums and busy bass 126': [126, { k: 'x...', s: '....x.......x...', h: '..x.', b: '..x...x...x...x.' }],
  'breakbeat 130': [130, { k: 'x.........x.....', s: '....x..x.x..x...', h: 'x.x.', b: 'x.......x.......' }],
  'trap 140': [140, { k: 'x.....x...x.....', s: '........x.......', h: 'x.', b: 'x.....x...x.....' }, {}, 'half-time trap is ambiguous: use the ½ beat pad'],
  'rock 118': [118, { k: 'x.....x.x.......', s: '....x.......x...', h: 'x.', b: 'x.x.x.x.' }],
  'dembow 100': [100, { k: 'x...', s: '...x..x.', h: '..x.', b: 'x.....x.' }],
  'funk 108, swung': [108, { k: 'x..x..x...x..x..', s: '....x.......x...', h: 'x.', b: 'x..x..x...x.....' }, { swing: 0.12 }],
  'disco 118': [118, { k: 'x...', s: '....x.......x...', h: '..x.', b: 'x.x.x.x.' }],
  'drum and bass 174': [174, { k: 'x.........x.....', s: '....x.......x...', h: 'x.', b: 'x.....x...x.....' }],
};
for (const [name, args] of Object.entries(GROOVES)) test(`beat grid: ${name}`, { todo: args[3] }, () => {
  const t = C.analyze(groove(...args)), r = [1, 2, 0.5].map((k) => t.bpm * k / args[0]).find((q) => Math.abs(q - 1) < 0.002);
  assert.ok(r, `found ${t.bpm.toFixed(2)}`);
  const P = 60 / args[0], err = phaseErr(C.beatNear(t, 40).time - 0.2, t.bpm > args[0] * 1.5 ? P / 2 : P);
  assert.ok(err < 0.025, `beat off by ${(err * 1000).toFixed(0)} ms`);
});

test('grid edits', () => {
  const t = structuredClone(info[1]), bar = 240 / 124;
  C.scaleGrid(t, 0.5); assert.ok(Math.abs(t.bpm - 62) < 0.05);
  C.scaleGrid(t, 2); assert.ok(Math.abs(t.bpm - 124) < 0.05);
  C.setDown(t, 10 * bar + bar / 4); assert.ok(phaseErr(C.downbeatAfter(t, 30) - bar / 4, bar) < 0.01);
  C.shiftGrid(t, 0.01); assert.ok(phaseErr(C.downbeatAfter(t, 30) - bar / 4 - 0.01, bar) < 0.01);
  C.setTempo(t, 124.8, 0); assert.ok(Math.abs(t.bpm - 124) < 0.05);
});

test('a breakdown is not the outro', () => {
  const x = groove(124, { k: 'x...', s: '....x.......x...', h: '..x.', b: '..x...x...x...x.' }, { bars: 64 }), bar = 240 / 124;
  const quieter = (from, to, g) => { for (let i = Math.round((0.2 + from * bar) * C.RATE); i < (0.2 + to * bar) * C.RATE && i < x.length; i++) x[i] *= g; };
  quieter(40, 48, 0.2); quieter(56, 65, 0.4);
  assert.ok(Math.abs((C.analyze(x).outro - 0.2) / bar - 56) < 0.1, `outro at bar ${(C.analyze(x).outro - 0.2) / bar}`);
});

test('a drifting drummer is followed, a click track is not second-guessed', () => {
  const x = groove(120, { k: 'x...', h: '..x.' }, { bars: 60 }), wobble = (s) => s + 0.03 * Math.sin(s / 14);
  assert.equal(C.analyze(x).drifts, false);
  const y = Float32Array.from(x, (_, i) => { const p = wobble(i / C.RATE) * C.RATE, j = Math.floor(p); return (x[j] ?? 0) + (p - j) * ((x[j + 1] ?? 0) - (x[j] ?? 0)); }), t = C.analyze(y);
  assert.equal(t.drifts, true);
  for (const at of [22, 44, 66, 88]) { const b = C.beatNear(t, at).time; assert.ok(phaseErr(wobble(b) - 0.2, 0.5) < 0.02, `${at}s off by ${phaseErr(wobble(b) - 0.2, 0.5)}`); }
});

// Something like speech: irregular syllables with pitch and formants, hiss and pauses.
function talk(sec, seed) {
  const SR = C.RATE, x = new Float32Array(Math.round(sec * SR)), r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0.1; t < sec - 0.4; t += 0.25 + r() * 0.7) for (const end = t + 1.2 + r() * 2.6; t < end && t < sec - 0.4;) {
    const len = 0.09 + r() * 0.2, f0 = 105 + r() * 60, F = [300 + r() * 500, 900 + r() * 1300].map((f) => 2 * Math.sin(Math.PI * f / SR)), hiss = r() < 0.35, a = 0.25 + r() * 0.25, l = [0, 0], b = [0, 0]; let ph = 0;
    for (let i = 0, n = len * SR, o = Math.round(t * SR); i < n && o + i < x.length; i++) { const u = i / n, src = ((ph += f0 * (1 - 0.15 * u) / SR) % 1) < 0.1 ? 1 : -0.11; F.forEach((g, k) => { b[k] += g * (src - l[k] - 0.15 * b[k]); l[k] += g * b[k]; }); x[o + i] += a * Math.sin(Math.PI * u) ** 0.6 * (0.25 * b[0] + 0.15 * b[1]) + (hiss && u < 0.35 ? a * 0.2 * (r() * 2 - 1) : 0); }
    t += len + (r() < 0.3 ? 0.03 + r() * 0.09 : 0.01);
  }
  return x;
}
test('talking before and after the music is skipped', () => {
  for (const [bpm, before, seed] of [[96, 31.4, 3], [124, 12.7, 5], [128, 48.2, 7], [104, 21.1, 11]]) {
    const song = groove(bpm, { k: 'x...', s: '....x.......x...', h: '..x.', b: '..x...x...x...x.' }, { bars: 56, off: 0 }), end = before + 56 * 240 / bpm, x = new Float32Array(Math.round((end + 18) * C.RATE));
    x.set(talk(before, seed)); x.set(song, Math.round(before * C.RATE)); x.set(talk(18, seed + 90), Math.round(end * C.RATE));
    const t = C.analyze(x), bar = 240 / bpm;
    assert.ok(Math.abs(t.bpm - bpm) < 0.1, `tempo ${t.bpm}`);
    assert.ok(Math.abs(t.in - before) < 0.06, `${bpm}: comes in at ${t.in} instead of ${before}`);
    assert.ok(Math.abs(t.out - end) < bar * 1.1, `${bpm}: ends at ${t.out} instead of ${end}`);
    assert.ok(t.best >= t.in - 0.01 && C.mixOut(t, 32) + 32 * 60 / bpm < end + 0.1, 'would play into the talking');
    for (const mode of ['beat', 'best']) { const m = C.planMix({ a: info[1], aPos: 50, aRate: 1, b: C.entry(t, mode), now: 0, beats: 16 }); assert.ok(m.bPos > before - 0.1, `${mode} starts in the talking, at ${m.bPos}`); }
  }
});
test('music from the first second is not cut', () => {
  for (const t of info) { assert.ok(t.in < 0.05, `in at ${t.in}`); assert.ok(t.out > t.duration - 5, `out at ${t.out} of ${t.duration}`); }
  const calm = Float32Array.from({ length: C.RATE * 60 }, (_, i) => 0.3 * Math.sin(i * 0.11) * (1 + Math.sin(i / 9000))), q = C.analyze(calm);
  assert.ok(q.in === q.start && q.out === q.end, 'a track without drums should be left whole');
});
test('the best part is the full-on section', () => {
  const x = groove(124, { k: 'x...', h: '..x.' }, { bars: 80, off: 0 }), more = groove(124, { s: '....x..x....x..x', h: 'xxxx' }, { bars: 16, off: 0, noise: 0 }), bar = 240 / 124;
  for (const from of [32, 56]) { const o = Math.round(from * bar * C.RATE); for (let i = 0; i < more.length && o + i < x.length; i++) x[o + i] += more[i] + (i < 16 * bar * C.RATE ? 0.15 * Math.sin(i * 0.25) : 0); }
  assert.ok(Math.abs(C.analyze(x).best / bar - 32) < 0.1, `bar ${C.analyze(x).best / bar}`);
});

test('long bass notes do not hide the beat', () => {
  for (const [bpm, hz] of [[98, 41.4], [126, 41.4], [140, 48], [88, 55], [120, 36]]) {
    const x = groove(bpm, { k: 'x...', h: '..x.' }, { bars: 40 }); for (let i = 0; i < x.length; i++) x[i] += 0.3 * Math.sin(2 * Math.PI * hz * i / C.RATE) * (Math.floor(i / C.RATE / (960 / bpm)) % 2);
    const t = C.analyze(x); assert.ok([1, 2, 0.5].some((k) => Math.abs(t.bpm * k / bpm - 1) < 0.002), `${bpm} with ${hz} Hz: ${t.bpm.toFixed(2)}`);
  }
});
test('the grid sits on the sound itself', () => {
  for (const bpm of [90, 124, 150]) { const t = C.analyze(groove(bpm, { k: 'x...', s: '....x.......x...', h: '..x.' })), e = ((C.beatNear(t, 30).time - 0.2 + 30 / bpm) % (60 / bpm)) - 30 / bpm; assert.ok(Math.abs(e) < 0.006, `${bpm}: ${(e * 1000).toFixed(1)} ms`); }
});

test('tempo holds across the whole range', () => {
  const rows = [{ k: 'x...', s: '....x.......x...', h: '..x.', b: '..x...x...x...x.' }, { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.' }, { k: 'x...', h: '..x.', b: 'x..x..x.' }], wrong = [];
  for (let bpm = 78; bpm <= 160; bpm += 4) rows.forEach((r, i) => { const t = C.analyze(groove(bpm + 0.37, r, { bars: 28 })); if (![1, 2, 0.5].some((k) => Math.abs(t.bpm * k / (bpm + 0.37) - 1) < 0.003)) wrong.push(`${bpm + 0.37} groove ${i}: ${t.bpm.toFixed(1)}`); });
  assert.deepEqual(wrong, []);
});

test('steady tones and pads do not hide the beat', () => {
  const wrong = [];
  for (const bpm of [84, 98, 126, 130, 145]) for (const [a, b, c, d] of [[41, 83, 103, 684], [44, 90, 105, 970], [55, 110, 165, 440]]) {
    const P = 60 / bpm, n = Math.round(C.RATE * 128 * P), x = Float32Array.from({ length: n }, (_, i) => { const t = i / C.RATE, u = t % P, on = Math.floor(t / P / 16) % 4; return 0.55 * Math.sin(330 * u) * Math.exp(-u * 13) + 0.1 * on * Math.sin(6.283 * a * t) + 0.06 * on * Math.sin(6.283 * b * t) + 0.04 * Math.sin(6.283 * c * t) + 0.06 * on * (Math.sin(6.283 * d * t) + Math.sin(6.283 * d * 1.42 * t)); }), t = C.analyze(x);
    if (![1, 2, 0.5].some((k) => Math.abs(t.bpm * k / bpm - 1) < 0.003)) wrong.push(`${bpm} over ${a} Hz: ${t.bpm.toFixed(1)}`);
  }
  assert.deepEqual(wrong, []);
});

test('grooves lock even when the grids disagree by half a beat', () => {
  const rows = { k: 'x..x..x.x..x..x.', s: '....x.......x...', h: 'x.x.' };
  for (const by of [0, 2, 4, -2]) {
    const a = C.analyze(groove(96, rows, { bars: 24 })), b = C.analyze(groove(98, rows, { bars: 24 })), step = 15 / b.bpm, P = 15 / a.bpm, bar = 240 / b.bpm;
    const g = C.lockGrooves(a, 0.2 + 32 * P, b, 0.2 + 4 * bar - by * step); assert.equal(((g.steps - by) % 16 + 16) % 16, 0, `moved ${g.steps}, wanted ${by}`); assert.ok(g.after > 0.9);
  }
});

test('two nights are not the same, but every step still fits', () => {
  let seed = 9; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, keys = [0, 7, 2, 5], lib = Array.from({ length: 60 }, (_, i) => ({ i, level: 1 + i % 10, info: { ...info[0], bpm: 92 + (i * 7) % 30, key: { root: keys[i % 4], minor: false } } }));
  const night = () => { const recent = [], out = []; let cur = null; for (let k = 0; k < 20; k++) { const n = C.pickNext(lib, cur, 1, recent, 5, true, r); assert.ok(!recent.includes(n)); if (cur) assert.ok(Math.abs(C.matchRate(cur.info.bpm, n.info) - 1) < 0.08, 'tempo jump'); recent.push(n); out.push(n.i); cur = n; } return out; };
  const a = night(), b = night(), firsts = new Set(Array.from({ length: 30 }, () => C.pickNext(lib, null, 1, [], 4, true, r).i));
  assert.ok(a.filter((x, k) => x === b[k]).length < 5, 'same order again'); assert.ok(firsts.size >= 5, 'always starts with the same few: ' + firsts.size);
});

test('a song stays away for dozens of tracks, also when it is there twice', () => {
  let seed = 4; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const n of [36, 75, 575]) {
    const lib = Array.from({ length: n }, (_, i) => ({ title: 'Song ' + i, artist: 'X', level: 1 + i % 10, info: { ...info[0], bpm: 90 + (i * 7) % 40 } })); lib.push({ ...lib[3], title: 'Song 3 (Official Video)' });
    const recent = [], out = [], name = (t) => t.title.replace(' (Official Video)', ''); let cur = null;
    for (let k = 0; k < n * 3; k++) { cur = C.pickNext(lib, cur, 1, recent, 1 + k % 10, true, r); recent.push(cur); while (recent.length > C.restFor(lib.length)) recent.shift(); const back = out.lastIndexOf(name(cur)); assert.ok(back < 0 || k - back > 30 || n < 40 && k - back > 28, `${name(cur)} came back after ${k - back} of ${n}`); out.push(name(cur)); }
  }
});
