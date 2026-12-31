// Random input for the parts that must never produce nonsense: the mix planner and the audio engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test('mix plans are always playable', () => {
  const r = random(7), key = () => (r() < 0.2 ? null : { root: Math.floor(r() * 12), minor: r() < 0.5 });
  const track = () => {
    const duration = r() < 0.2 ? r() * 8 : 10 + r() * 500, start = r() * duration * 0.2, end = duration - r() * duration * 0.2, bpm = r() < 0.15 ? 0 : 60 + r() * 130;
    const onset = Uint16Array.from({ length: 400 }, () => r() * 65535);
    return { duration, start, end, bpm, anchor: bpm ? r() * 60 / bpm : 0, down: Math.floor(r() * 4), phrase: Math.floor(r() * 8), confidence: r() * 8, drifts: r() < 0.3, fps: C.FPS, onset, full: onset, low: onset, drop: start + r() * (end - start) * 0.4, outro: start + r() * (end - start), key: key(), loud: 0.2 };
  };
  for (let i = 0; i < 40000; i++) {
    const a = track(), b = track(), beats = [16, 32, 64][i % 3], aRate = 0.92 + r() * 0.16, now = r() * 1000;
    const out = C.mixOut(a, beats, r() < 0.5 ? Infinity : 45 + r() * 100, r() * a.duration);
    assert.ok(Number.isFinite(out), 'leaves at ' + out);
    const aPos = r() * a.duration, m = C.planMix({ a, aPos, aRate, b, now, from: Math.max(aPos, out), beats, phrase: r() < 0.5, lock: r() < 0.5 }), what = JSON.stringify([i, m, aPos, a.duration, b.duration]);
    for (const v of [m.when, m.dur, m.bStart, m.bPos, m.bRate]) assert.ok(Number.isFinite(v), what);
    assert.ok(m.when > now && m.dur > 0 && m.bStart >= m.when - 1e-9, what);
    assert.ok(m.bRate > 0.9 && m.bRate < 1.1, what);
    assert.ok(m.bPos >= 0 && m.bPos < b.duration, what);
    assert.ok(m.kind === 'echo' || m.bPos + m.dur * m.bRate < b.duration, 'runs out: ' + what);
  }
});

test('the engine survives random commands and always knows where it is', () => {
  const SR = 44100; global.sampleRate = SR; global.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
  const Player = require('../player.js')(), r = random(99), len = SR * 6, ch = [0, 1].map((c) => Float32Array.from({ length: len }, (_, i) => 0.5 * Math.sin(i * (0.02 + c * 0.003))));
  for (let round = 0; round < 60; round++) {
    global.currentFrame = Math.floor(r() * 1e6);
    const p = new Player(), send = (data) => p.port.onmessage({ data }); let want = null, id = 0;
    const at = (f) => want.pos + (f - want.start) * want.rate;
    send({ load: ch });
    for (let b = 0; b < 600; b++) {
      const k = r();
      if (k < 0.04) { // play, sometimes late, sometimes ahead, sometimes looped
        const from = r() * len * 0.7, loop = r() < 0.4 ? { from, to: from + 200 + r() * SR } : null; if (loop) loop.to = Math.min(loop.to, len);
        want = { start: currentFrame + Math.round((r() - 0.3) * 3000), pos: from, rate: 0.92 + r() * 0.16, loop };
        send({ play: { id: ++id, lock: r() < 0.6, ...want } });
      } else if (k < 0.08 && want && currentFrame > want.start + 3000) { const f = currentFrame + Math.round((r() - 0.3) * 1000), rate = 0.92 + r() * 0.16; want = { ...want, pos: at(f), start: f, rate }; send({ rate: { at: f, rate } }); for (let q = 0; q < 8; q++) step(); }
      else if (k < 0.09) { send({ stop: currentFrame + Math.floor(r() * 500) }); want = null; }
      step();
      if (want && p.voices.includes(p.now) && currentFrame > want.start + 128) assert.ok(Math.abs(p.now.pos - at(currentFrame)) < 0.5, `round ${round}: ${p.now.pos} instead of ${at(currentFrame)}`);
    }
    assert.ok(p.voices.length < 6, 'voices pile up: ' + p.voices.length);
    function step() { const o = [new Float32Array(128), new Float32Array(128)]; p.process(null, [o]); for (const c of o) for (const v of c) assert.ok(v > -1.2 && v < 1.2, 'output ' + v); global.currentFrame += 128; }
  }
});

test('analysis copes with strange sound', () => {
  const r = random(3), n = C.RATE * 15, kinds = { noise: () => r() * 2 - 1, constant: () => 0.7, clipped: (i) => (i % 5000 < 2500 ? 1 : -1), 'one click': (i) => (i === 9999 ? 1 : 0), tiny: (i) => 1e-7 * Math.sin(i), huge: (i) => 1e6 * Math.sin(i / 9), 'late start': (i) => (i > n - 4000 ? Math.sin(i / 5) : 0) };
  for (const [name, f] of Object.entries(kinds)) for (const len of [0, 1, 63, 700, n]) {
    const t = C.analyze(Float32Array.from({ length: len }, (_, i) => f(i)));
    for (const k of ['duration', 'bpm', 'anchor', 'start', 'end', 'drop', 'outro', 'energy', 'loud']) assert.ok(Number.isFinite(t[k]), `${name}, ${len} samples: ${k} is ${t[k]}`);
    assert.ok(t.start >= 0 && t.end <= t.duration + 0.02, `${name} ${len}: ${t.start} to ${t.end} of ${t.duration}`);
  }
});
