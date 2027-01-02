// The band: drums, percussion, risers, and players who follow the chords, all made in code and played on the beat.
class SegueBand {
  constructor(ctx, out) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.connect(out); this.strings = {};
    // A small room, so the players stand in the same place as the music.
    const ir = this.room = ctx.createBuffer(2, Math.round(ctx.sampleRate * 0.9), ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let l = 0; for (let i = 0; i < d.length; i++) { l += 0.5 * (Math.random() * 2 - 1 - l); d[i] = l * Math.exp(-6 * i / d.length); } }
    const wave = (f, n = 24) => { const a = new Float32Array(n + 1); for (let i = 1; i <= n; i++) a[i] = f(i); return ctx.createPeriodicWave(new Float32Array(n + 1), a); };
    this.waves = { bow: wave((n) => (1 + 0.4 * Math.cos(n * 1.7)) / n), low: wave((n) => 1 / n ** 1.7, 8) };
    this.parts = []; this.sounds = {}; this.stage = null; this.early = []; this.count = 0;
    const sr = ctx.sampleRate, add = (name, sec, f) => { const b = ctx.createBuffer(1, Math.round(sec * sr), sr), d = b.getChannelData(0); let z = 0; const noise = () => Math.random() * 2 - 1, bright = () => { const n = noise(), v = n - z; z = n; return v; }; for (let i = 0; i < d.length; i++) d[i] = f(i / sr, noise, bright) * Math.min(1, (d.length - i) / (0.004 * sr)); this.sounds[name] = b; };
    const TAU = 2 * Math.PI, thump = (t, f, drop, fast) => Math.sin(TAU * (f * t + drop / fast * (1 - Math.exp(-t * fast))));
    add('kick', 0.32, (t, n) => 0.85 * thump(t, 48, 150, 38) * Math.exp(-t * 10) + (t < 0.002 ? 0.2 * n() : 0));
    add('clap', 0.22, (t, n, b) => 0.4 * b() * (t < 0.03 ? ((t * 100) % 1 < 0.5 ? 1 : 0.4) : 1) * Math.exp(-Math.max(0, t - 0.02) * 20));
    add('snare', 0.16, (t, n, b) => (0.3 * b() + 0.25 * Math.sin(TAU * 190 * t)) * Math.exp(-t * 24));
    add('shaker', 0.06, (t, n, b) => 0.16 * b() * Math.sin(Math.PI * Math.min(1, t / 0.06)) ** 0.7);
    add('hat', 0.14, (t, n, b) => 0.2 * b() * Math.exp(-t * 28));
    add('low', 0.24, (t) => 0.5 * thump(t, 175, 60, 60) * Math.exp(-t * 15));
    add('high', 0.16, (t) => 0.42 * thump(t, 310, 90, 80) * Math.exp(-t * 24));
    add('slap', 0.08, (t, n, b) => (0.25 * b() + 0.2 * Math.sin(TAU * 520 * t)) * Math.exp(-t * 50));
    add('dum', 0.42, (t, n) => 0.75 * thump(t, 78, 40, 45) * Math.exp(-t * 9) + (t < 0.004 ? 0.25 * n() : 0));
    add('tek', 0.13, (t, n, b) => (0.3 * b() + 0.32 * Math.sin(TAU * 860 * t) + 0.18 * Math.sin(TAU * 1390 * t)) * Math.exp(-t * 42));
    add('ka', 0.1, (t, n, b) => (0.3 * b() + 0.2 * Math.sin(TAU * 1040 * t)) * Math.exp(-t * 55));
    add('jingle', 0.2, (t, n, b) => (0.12 * b() + 0.07 * (Math.sin(TAU * 6300 * t) + Math.sin(TAU * 7940 * t) + Math.sin(TAU * 9210 * t))) * Math.exp(-t * 24));
    [[230, 'tom1'], [165, 'tom2'], [115, 'tom3']].forEach(([hz, name]) => add(name, 0.36, (t, n) => 0.7 * thump(t, hz, hz * 0.3, 30) * Math.exp(-t * 10) + (t < 0.003 ? 0.2 * n() : 0)));
    let l = 0; add('impact', 2.2, (t, n) => { l += 0.3 * (n() - l); return 0.6 * thump(t, 38, 60, 18) * Math.exp(-t * 3) + 0.45 * l * Math.exp(-t * 2.6); });
    // The classic air horn: three stacked saws with a pitch that sags at the end of each blast.
    let ph = [0, 0, 0]; const saw = (x) => 2 * (x % 1) - 1;
    add('horn', 1.5, (t) => { const blast = t < 0.12 ? t : t < 0.18 ? -1 : t < 0.3 ? t - 0.18 : t < 0.36 ? -1 : t - 0.36; if (blast < 0) return 0; const f = 1 - 0.05 * Math.exp(-blast * 40) - (t > 1.1 ? (t - 1.1) * 0.3 : 0); let v = 0; [466, 587, 698].forEach((hz, k) => { ph[k] += hz * f / sr; v += saw(ph[k]); }); return Math.tanh(v * 0.9) * 0.3 * Math.min(1, blast * 150) * (t > 1.1 ? Math.exp(-(t - 1.1) * 8) : 1); });
    let sp = 0; add('siren', 2.4, (t) => { sp += (650 + 450 * Math.sin(TAU * 1.25 * t - 1.57)) / sr; return 0.22 * Math.sign(Math.sin(TAU * sp)) * 0.5 + 0.2 * Math.sin(TAU * sp); });
    add('noise', 2, (t, n) => 0.5 * n());
  }

  // Every new sound node makes Chrome rebuild its audio graph, and that interrupts the music for a moment, even when the node is
  // silent. So the notes are played on paper first, a second or two ahead, in a context of their own, and one fixed node
  // (SegueStage) mixes the finished sound in.
  async open(ready) {
    await ready; const s = new AudioWorkletNode(this.ctx, 'segue-stage', { numberOfInputs: 0, outputChannelCount: [2] });
    s.connect(this.out); this.stage = s; for (const m of this.early.splice(0)) s.port.postMessage(m);
  }
  tell(m) { this.stage ? this.stage.port.postMessage(m, m.ch?.map((c) => c.buffer) ?? []) : this.early.push(m); }
  // Notes carry absolute times. `check` can end the part early, for example when its deck jumps.
  play(notes, { check = null, gain = 0.8 } = {}) {
    const part = { id: ++this.count, notes: [...notes], next: 0, gain, check, until: 0, busy: 0 };
    this.parts.push(part); this.tick();
    return part;
  }
  stop(part) {
    if (!part) return [...this.parts].forEach((p) => this.stop(p));
    if (!this.parts.includes(part)) return;
    this.parts.splice(this.parts.indexOf(part), 1); this.tell({ drop: part.id });
  }
  tick() {
    const now = this.ctx.currentTime;
    for (const p of [...this.parts]) {
      if (p.check && !p.check()) { this.stop(p); continue; }
      if (p.next < p.notes.length && p.notes[p.next].t < now + 1) { const some = []; while (p.next < p.notes.length && p.notes[p.next].t < now + 2.5) { const n = p.notes[p.next++]; if (n.len ? n.t + n.len > now : n.t > now - 0.02) some.push(n); } if (some.length) this.rehearse(p, some, now); }
      if (p.next >= p.notes.length && !p.busy && now > p.until) this.parts.splice(this.parts.indexOf(p), 1);
    }
  }
  // Plays a handful of notes into a buffer. One that is due this very moment starts a blink later, but whole.
  async rehearse(p, notes, now) {
    const sr = this.ctx.sampleRate, soon = now + 0.04, list = notes.map((n) => (n.t < soon ? { ...n, t: soon, ...(n.len && { len: n.len - (soon - n.t) }) } : n)).filter((n) => !(n.len <= 0)), from = Math.min(...list.map((n) => n.t)); if (!list.length) return;
    const long = (n) => n.t + (n.len !== undefined ? n.len + 0.6 : n.cut ?? (n.buffer ?? this.sounds[n.sound]).duration), to = Math.max(...list.map(long)) + this.room.duration;
    p.until = Math.max(p.until, to); p.busy++;
    try { const c = new OfflineAudioContext(2, Math.ceil((to - from) * sr) + 1, sr), bus = c.createGain(), room = c.createConvolver(), wet = c.createGain(); room.buffer = this.room; wet.gain.value = 0.11; bus.connect(c.destination); bus.connect(room).connect(wet).connect(c.destination); for (const n of list) this.note(c, bus, { ...n, t: n.t - from }); const b = await c.startRendering(); if (this.parts.includes(p)) this.tell({ add: p.id, at: Math.round(from * sr), gain: p.gain, ch: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice()) }); } finally { p.busy--; }
  }
  // Strings that are struck or plucked are worked out once, a few notes apart, and bent to the notes between.
  pluck(kind, note) {
    const base = 40 + 4 * Math.round((note - 40) / 4), id = kind + base; if (this.strings[id]) return { buffer: this.strings[id], base };
    const sr = this.ctx.sampleRate, hz = 440 * 2 ** ((base - 69) / 12), n = Math.round(sr * (kind === 'guitar' ? 1.1 : 1.6)), b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    if (kind === 'guitar') { const len = sr / hz - 0.5, N = Math.floor(len), f = len - N, line = new Float32Array(N + 1); let l = 0; for (let i = 0; i <= N; i++) { l += 0.6 * (Math.random() * 2 - 1 - l); line[i] = l; } let q = 0, last = 0, body = 0; for (let i = 0; i < n; i++) { const a = line[q], z = line[(q + 1) % (N + 1)], v = a * (1 - f) + z * f; line[q] = 0.9965 * (0.5 * v + 0.5 * last); last = v; q = (q + 1) % (N + 1); body += 0.12 * (v - body); d[i] = 0.75 * v + 0.6 * body; } }
    else for (let h = 1; h <= 9; h++) { const w = 2 * Math.PI * hz * h * Math.sqrt(1 + 0.0004 * h * h) / sr, c = 2 * Math.cos(w), r = Math.exp(-(1.6 + 0.9 * h) / sr); let y1 = Math.sin(w), y2 = 0, g = 0.5 / h ** 1.25; if (hz * h > sr * 0.45) break; for (let i = 0; i < n; i++) { d[i] += g * y1; const y = c * y1 - y2; y2 = y1; y1 = y; g *= r; } }
    let top = 1e-6; for (const v of d) top = Math.max(top, Math.abs(v)); for (let i = 0; i < n; i++) d[i] *= 0.7 / top * Math.min(1, i / (sr * 0.001), (n - i) / (sr * 0.02));
    this.strings[id] = b; return { buffer: b, base };
  }
  // One note by one player. How it starts, how bright it gets and how it lets go make the instrument.
  sing(c, n, at, g) {
    const { gain, len } = n, end = Math.max(at + 0.03, n.t + len), hz = 440 * 2 ** ((n.note - 69) / 12), loud = { strings: 0.15, bass: 0.62, guitar: 0.62, piano: 0.6 }[n.sound] * gain;
    if (n.sound === 'sub') { const o = c.createOscillator(); o.frequency.setValueAtTime(hz * 2.2, at); o.frequency.exponentialRampToValueAtTime(hz, at + 0.13); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.6 * gain, at + 0.006); g.gain.setTargetAtTime(0, at + 0.12, len / 3.5); o.connect(g); o.start(at); o.stop(end + 0.5); return; }
    if (n.sound === 'guitar' || n.sound === 'piano') { const { buffer, base } = this.pluck(n.sound, n.note), s = c.createBufferSource(); s.buffer = buffer; s.playbackRate.value = 2 ** ((n.note - base) / 12); g.gain.setValueAtTime(loud, at); g.gain.setTargetAtTime(0, end, 0.05); s.connect(g); s.start(at); s.stop(end + 0.3); return; }
    const [wave, spread, rise, fall, from, to] = { strings: ['bow', [-9, 0, 8], 0.22, 0.16, 1500, 2600], bass: ['low', [0], 0.008, 0.04, 900, 420] }[n.sound], f = c.createBiquadFilter();
    f.type = 'lowpass'; f.Q.value = 0.6; f.frequency.setValueAtTime(from, at); f.frequency.linearRampToValueAtTime(to, at + Math.min(0.12, (end - at) * 0.6)); f.connect(g);
    g.gain.setValueAtTime(0, at); g.gain.setTargetAtTime(loud, at, rise / 3); g.gain.setTargetAtTime(0, Math.max(at + 0.02, end - fall), fall / 2);
    let wob = null; if (len > 0.35 && n.sound === 'strings') { wob = c.createOscillator(); wob.frequency.value = 5.4; const depth = c.createGain(); depth.gain.setValueAtTime(0, at); depth.gain.linearRampToValueAtTime(12, at + 0.35); wob.connect(depth); wob.depth = depth; wob.start(at); wob.stop(end + 0.2); }
    for (const cents of spread) { const o = c.createOscillator(); o.setPeriodicWave(this.waves[wave]); o.frequency.value = hz; o.detune.value = cents; wob?.depth.connect(o.detune); o.connect(f); o.start(at); o.stop(end + 0.2); }
  }
  note(c, bus, n) {
    const { t, sound, gain, len, hz } = n;
    const end = t + (len ?? 0), g = c.createGain(), at = t; g.connect(bus);
    if (n.note !== undefined) return this.sing(c, n, at, g);
    if (sound === 'riser') {
      const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.sounds.noise; s.loop = true; f.type = 'bandpass'; f.Q.value = 1.4;
      f.frequency.setValueAtTime(300, at); f.frequency.exponentialRampToValueAtTime(7000, end); g.gain.setValueAtTime(0.001, at); g.gain.exponentialRampToValueAtTime(gain * 0.5, end); g.gain.setTargetAtTime(0, end, 0.01);
      s.connect(f).connect(g); s.start(at); s.stop(end + 0.08);
    } else if (sound === 'drone') {
      const f = c.createBiquadFilter(), fade = Math.min(4, len / 3); f.type = 'lowpass'; f.frequency.setValueAtTime(220, at); f.frequency.linearRampToValueAtTime(900, end);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain * 0.12, at + fade); g.gain.setValueAtTime(gain * 0.12, Math.max(at + fade, end - fade)); g.gain.linearRampToValueAtTime(0, end); f.connect(g);
      // Root and fifth only: they fit major and minor alike.
      [[2, -6], [2, 6], [3, 4], [4, -4]].forEach(([m, cents]) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz * m; o.detune.value = cents; o.connect(f); o.start(at); o.stop(end + 0.05); });
    } else { const s = c.createBufferSource(); s.buffer = n.buffer ?? this.sounds[sound]; g.gain.value = gain; s.connect(g); s.start(at); if (n.cut) { g.gain.setValueAtTime(gain, at + n.cut - 0.02); g.gain.linearRampToValueAtTime(0, at + n.cut); s.stop(at + n.cut + 0.02); } }
  }
}
// The fixed node. Mixes finished pieces of sound in at their exact moment; a dropped part fades out.
function SegueStage() {
  return class extends AudioWorkletProcessor {
    constructor() {
      super(); this.list = [];
      this.port.onmessage = ({ data: m }) => { if (m.add) this.list.push({ id: m.add, at: m.at, gain: m.gain, ch: m.ch, fade: 1, step: 1 }); else for (const x of this.list) if (x.id === m.drop) x.step = Math.exp(-1 / (0.03 * sampleRate)); };
    }
    process(_, [out]) {
      const n = out[0].length, now = currentFrame;
      for (const x of this.list) {
        const L = x.ch[0], R = x.ch[1] ?? L, from = Math.max(0, x.at - now), to = Math.min(n, x.at + L.length - now), late = x.late ??= now > x.at ? now : -1e9; // a piece that arrives late starts softly
        for (let i = from; i < to; i++) { const k = now + i - x.at, g = x.gain * x.fade * Math.min(1, (now + i - late) / 200); out[0][i] += L[k] * g; out[1][i] += R[k] * g; x.fade *= x.step; }
      }
      for (let i = this.list.length - 1; i >= 0; i--) { const x = this.list[i]; if (x.at + x.ch[0].length <= now + n || x.fade <= 1e-4) this.list.splice(i, 1); }
      return true;
    }
  };
}
if (typeof module !== 'undefined') module.exports = { SegueBand, SegueStage };
