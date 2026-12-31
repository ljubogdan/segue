const test = require('node:test');
const assert = require('node:assert/strict');

// Just enough of the AudioWorklet scope to run the player in Node.
const SR = 44100;
global.sampleRate = SR; global.currentFrame = 0;
global.AudioWorkletProcessor = class { constructor() { this.port = { postMessage: (m) => (this.sent ??= []).push(m) }; } };
const Player = require('../player.js')();

function run(ch, seconds, play, events = []) {
  global.currentFrame = 0;
  const p = new Player(), send = (data) => p.port.onmessage({ data });
  send({ load: ch }); send({ play: { id: 1, start: 0, pos: 0, rate: 1, loop: null, lock: true, ...play } });
  const n = Math.ceil(seconds * SR / 128), out = new Float32Array(n * 128);
  for (let b = 0; b < n; b++) {
    for (const e of events) if (!e.done && currentFrame >= e.when) { e.done = true; send(e.msg); }
    const o = [new Float32Array(128), new Float32Array(128)];
    p.process(null, [o]); out.set(o[0], b * 128); global.currentFrame += 128;
  }
  return { out, p, v: p.now };
}
const tone = (hz, s, amp = 0.5) => { const x = Float32Array.from({ length: s * SR }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / SR)); return [x, x]; };
const freq = (x, a, b) => { let first = 0, last = 0, c = 0; for (let i = a * SR; i < b * SR; i++) if (x[i - 1] < 0 && x[i] >= 0) { const z = i - x[i] / (x[i] - x[i - 1]); if (!c) first = z; last = z; c++; } return (c - 1) * SR / (last - first); };
const step = (x) => { let m = 0; for (let i = 300; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };

test('key lock keeps pitch while tempo changes', () => {
  for (const rate of [0.93, 1.04, 1.08]) for (const hz of [55, 220, 880]) {
    const { out, v } = run(tone(hz, 8), 5, { rate });
    assert.ok(Math.abs(freq(out, 1, 4) / hz - 1) < 0.006, `${hz} Hz at ${rate}: ${freq(out, 1, 4)}`);
    assert.ok(Math.abs(v.pos - out.length * rate) < 1);
    assert.ok(Math.abs(v.head - v.pos) < 0.012 * SR, `head off by ${(v.head - v.pos) / SR}`);
  }
});
test('without key lock pitch follows tempo', () => assert.ok(Math.abs(freq(run(tone(440, 8), 4, { rate: 1.05, lock: false }).out, 1, 3) - 462) < 0.5));
test('key lock does not add clicks', () => {
  const clean = step(tone(110, 6)[0]);
  assert.ok(step(run(tone(110, 6), 4, { rate: 1.06 }).out) < clean * 2.5);
});
test('original tempo is bit-exact', () => {
  const x = tone(330, 2), { out } = run(x, 1, {});
  for (let i = 100; i < 40000; i += 97) assert.equal(out[i], x[0][i]);
});
test('late commands are caught up', () => {
  const late = { when: SR, msg: { rate: { at: SR / 2, rate: 1.05 } } };
  const { v } = run(tone(100, 8), 2, {}, [late]);
  assert.ok(Math.abs(v.pos - (SR / 2 + (currentFrame - SR / 2) * 1.05)) < 0.01);
});
test('loops repeat, stops are on time, the end is reported', () => {
  const ramp = Float32Array.from({ length: SR * 3 }, (_, i) => i / (SR * 3));
  const { out } = run([ramp, ramp], 2, { loop: { from: SR / 2, to: SR } });
  assert.ok(Math.abs(out[SR * 1.25] - ramp[SR * 0.75]) < 1e-3 && Math.abs(out[SR * 1.75] - ramp[SR * 0.75]) < 1e-3);
  const s = run([ramp, ramp], 2, {}, [{ when: 0, msg: { stop: SR } }]);
  assert.ok(s.out[SR - 1] > 0.3 && s.out[SR + 400] === 0);
  assert.deepEqual(s.p.sent, [{ ended: 1 }]);
});
test('drum hits stay on time with key lock', () => {
  const beat = SR / 2, x = new Float32Array(SR * 12);
  for (let b = 0; b < 24; b++) for (let i = 0; i < 6000; i++) x[b * beat + i] = Math.sin(2 * Math.PI * 55 * i / SR) * Math.exp(-i / 1500) * 0.8;
  const { out } = run([x, x], 10, { rate: 1.05 });
  let worst = 0;
  for (let b = 2; b < 20; b++) { const want = b * beat / 1.05; let i = Math.round(want - 0.03 * SR); while (Math.abs(out[i]) < 0.1 && i < want + 3000) i++; worst = Math.max(worst, Math.abs(i - want) / SR); }
  assert.ok(worst < 0.012, `${(worst * 1000).toFixed(1)} ms`);
});

test('a deck that misses some audio under load stays on time', () => {
  global.currentFrame = 0;
  const x = tone(200, 20), p = new Player(), send = (data) => p.port.onmessage({ data }), step = () => { p.process(null, [[new Float32Array(128), new Float32Array(128)]]); global.currentFrame += 128; };
  send({ load: x }); send({ play: { id: 1, start: 64, pos: 0, rate: 1.04, loop: null, lock: true } });
  for (let i = 0; i < 100; i++) step();
  global.currentFrame += 128 * 9; // the browser skipped nine blocks
  send({ rate: { at: currentFrame - 128 * 4, rate: 0.97 } });
  const turn = currentFrame - 128 * 4;
  for (let i = 0; i < 100; i++) step();
  assert.ok(Math.abs(p.now.pos - ((turn - 64) * 1.04 + (currentFrame - turn) * 0.97)) < 0.5, `off by ${p.now.pos - ((turn - 64) * 1.04 + (currentFrame - turn) * 0.97)}`);
  assert.ok(Math.abs(p.now.head - p.now.pos) < 0.012 * SR);
});

test('a block that is asked for twice does not push the deck ahead', () => {
  global.currentFrame = 0;
  const x = tone(200, 20), p = new Player(), send = (data) => p.port.onmessage({ data }), once = () => p.process(null, [[new Float32Array(128), new Float32Array(128)]]);
  send({ load: x }); send({ play: { id: 1, start: 30, pos: 500, rate: 1, loop: null, lock: true } });
  for (let i = 0; i < 60; i++) { once(); if (i % 7 === 0) once(); if (i % 20 === 9) { currentFrame -= 256; once(); currentFrame += 256; } currentFrame += 128; }
  assert.equal(p.now.pos, 500 + currentFrame - 30);
});

test('hands on the record: every trick sounds, stays clean and lets the track run on', () => {
  for (const type of ['brake', 'spin', 'scratch', 'chirp', 'reverse', 'stutter']) {
    const x = tone(300, 10), at = SR, len = SR * 0.8, { out, v } = run(x, 3, { pos: SR }, [{ when: SR / 2, msg: { hand: { type, at, len, slice: SR / 8 } } }]);
    assert.ok(Math.abs(v.pos - (SR + out.length)) < 1, type + ' moved the track');
    const rms = (a, b) => Math.sqrt(out.subarray(a, b).reduce((s, q) => s + q * q, 0) / (b - a));
    assert.ok(rms(at + 2000, at + len / 2) > 0.05, type + ' is silent'); assert.ok(out.every((q) => Math.abs(q) < 1.2), type + ' is too loud');
    for (let i = at + len + 400; i < out.length; i += 111) assert.equal(out[i], x[0][SR + i], type + ' did not let go');
  }
  const { out } = run(tone(300, 10), 2, {}, [{ when: 1000, msg: { hand: { type: 'reverse', at: 2000, len: SR * 9, slice: 1 } } }, { when: SR, msg: { letgo: true } }]);
  assert.ok(Math.abs(out[SR * 1.5] - 0.5 * Math.sin(2 * Math.PI * 300 * 1.5)) < 1e-4, 'let go early');
});

test('moving the key changes pitch and nothing else', () => {
  for (const n of [-1, 1]) for (const rate of [1, 0.96, 1.05]) for (const hz of [110, 440]) {
    const { out, v } = run(tone(hz, 9), 5, { rate, shift: 2 ** (n / 12) }), want = hz * 2 ** (n / 12);
    assert.ok(Math.abs(freq(out, 1, 4) / want - 1) < 0.008, `${n} semitones at ${rate}: ${freq(out, 1, 4).toFixed(1)} instead of ${want.toFixed(1)}`);
    assert.ok(Math.abs(v.pos - out.length * rate) < 1 && Math.abs(v.head - v.pos) < 0.03 * SR, `off by ${(v.head - v.pos) / SR}`);
  }
});

test('a moved key is spliced rarely enough to stay smooth', () => {
  for (const [rate, n] of [[1, 1], [1, -1], [1.03, 1], [0.97, -1], [1.04, 0]]) {
    global.currentFrame = 0; const p = new Player(), x = tone(196, 12), h = tone(311, 12)[0]; for (let i = 0; i < h.length; i++) x[0][i] += h[i];
    p.port.onmessage({ data: { load: x } }); p.port.onmessage({ data: { play: { id: 1, start: 0, pos: 0, rate, loop: null, lock: true, shift: 2 ** (n / 12) } } });
    let splices = 0, was = 0; for (let k = 0; k < 8 * SR / 128; k++) { p.process(null, [[new Float32Array(128), new Float32Array(128)]]); if (p.now.fade > was) splices++; was = p.now.fade; global.currentFrame += 128; }
    assert.ok(splices / 8 < 5, `${splices / 8} splices a second at ${rate}, ${n}`);
  }
});
test('copying audio out never holds up a block', () => {
  global.currentFrame = 0; const n = SR * 40, x = [new Float32Array(n), new Float32Array(n)], p = new Player(), got = []; for (let i = 0; i < n; i += 1000) x[0][i] = i; p.port.postMessage = (m) => m.cut && got.push(m);
  p.port.onmessage({ data: { load: x } }); p.port.onmessage({ data: { cut: [SR, SR * 30] } });
  for (let k = 0; k < 400 && !got.at(-1)?.last; k++) { p.process(null, [[new Float32Array(128), new Float32Array(128)]]); global.currentFrame += 128; }
  assert.ok(got.every((m) => m.cut[0].length <= 8192)); assert.equal(got.reduce((s, m) => s + m.cut[0].length, 0), SR * 29); assert.equal(got[0].cut[0][900], x[0][SR + 900]);
});
