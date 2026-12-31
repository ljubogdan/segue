// The band: drums, percussion, risers, and players who follow the chords, all made in code and played on the beat.
class SegueBand {
  constructor(ctx, out) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.connect(out); this.strings = {};
    // A small room, so the players stand in the same place as the music.
    const room = ctx.createConvolver(), wet = ctx.createGain(), ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * 0.9), ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let l = 0; for (let i = 0; i < d.length; i++) { l += 0.5 * (Math.random() * 2 - 1 - l); d[i] = l * Math.exp(-6 * i / d.length); } }
    room.buffer = ir; this.hall = ctx.createGain(); wet.gain.value = 0.5; this.hall.connect(room).connect(wet).connect(this.out);
    const wave = (f, n = 24) => { const a = new Float32Array(n + 1); for (let i = 1; i <= n; i++) a[i] = f(i); return ctx.createPeriodicWave(new Float32Array(n + 1), a); };
    this.waves = { bow: wave((n) => (1 + 0.4 * Math.cos(n * 1.7)) / n), low: wave((n) => 1 / n ** 1.7, 8) };
    this.parts = []; this.sounds = {};
    const sr = ctx.sampleRate, add = (name, sec, f) => { const b = ctx.createBuffer(1, Math.round(sec * sr), sr), d = b.getChannelData(0); let z = 0; const noise = () => Math.random() * 2 - 1, bright = () => { const n = noise(), v = n - z; z = n; return v; }; for (let i = 0; i < d.length; i++) d[i] = f(i / sr, noise, bright) * Math.min(1, (d.length - i) / (0.004 * sr)); this.sounds[name] = b; };
    const TAU = 2 * Math.PI, thump = (t, f, drop, fast) => Math.sin(TAU * (f * t + drop / fast * (1 - Math.exp(-t * fast))));
    add('kick', 0.32, (t, n) => 0.85 * thump(t, 48, 150, 38) * Math.exp(-t * 10) + (t < 0.002 ? 0.2 * n() : 0));
    add('clap', 0.22, (t, n, b) => 0.4 * b() * (t < 0.03 ? ((t * 100) % 1 < 0.5 ? 1 : 0.4) : 1) * Math.exp(-Math.max(0, t - 0.02) * 20));
    add('snare', 0.16, (t, n, b) => (0.3 * b() + 0.25 * Math.sin(TAU * 190 * t)) * Math.exp(-t * 24));
    add('shaker', 0.06, (t, n, b) => 0.16 * b() * Math.sin(Math.PI * Math.min(1, t / 0.06)) ** 0.7);
    add('hat', 0.14, (t, n, b) => 0.2 * b() * Math.exp(-t * 28));
    [[230, 'tom1'], [165, 'tom2'], [115, 'tom3']].forEach(([hz, name]) => add(name, 0.36, (t, n) => 0.7 * thump(t, hz, hz * 0.3, 30) * Math.exp(-t * 10) + (t < 0.003 ? 0.2 * n() : 0)));
    let l = 0; add('impact', 2.2, (t, n) => { l += 0.3 * (n() - l); return 0.6 * thump(t, 38, 60, 18) * Math.exp(-t * 3) + 0.45 * l * Math.exp(-t * 2.6); });
    // The classic air horn: three stacked saws with a pitch that sags at the end of each blast.
    let ph = [0, 0, 0]; const saw = (x) => 2 * (x % 1) - 1;
    add('horn', 1.5, (t) => { const blast = t < 0.12 ? t : t < 0.18 ? -1 : t < 0.3 ? t - 0.18 : t < 0.36 ? -1 : t - 0.36; if (blast < 0) return 0; const f = 1 - 0.05 * Math.exp(-blast * 40) - (t > 1.1 ? (t - 1.1) * 0.3 : 0); let v = 0; [466, 587, 698].forEach((hz, k) => { ph[k] += hz * f / sr; v += saw(ph[k]); }); return Math.tanh(v * 0.9) * 0.3 * Math.min(1, blast * 150) * (t > 1.1 ? Math.exp(-(t - 1.1) * 8) : 1); });
    let sp = 0; add('siren', 2.4, (t) => { sp += (650 + 450 * Math.sin(TAU * 1.25 * t - 1.57)) / sr; return 0.22 * Math.sign(Math.sin(TAU * sp)) * 0.5 + 0.2 * Math.sin(TAU * sp); });
    add('noise', 2, (t, n) => 0.5 * n());
  }

  // Notes carry absolute times. `check` can end the part early, for example when its deck jumps.
  play(notes, { check = null, gain = 0.8 } = {}) {
    const bus = this.ctx.createGain(); bus.gain.value = gain; bus.connect(this.out); const send = this.ctx.createGain(); send.gain.value = 0.22; bus.connect(send).connect(this.hall);
    const part = { notes: [...notes], next: 0, bus, check, live: new Set() };
    this.parts.push(part); this.tick();
    return part;
  }
  stop(part) {
    if (!part) return [...this.parts].forEach((p) => this.stop(p));
    if (!this.parts.includes(part)) return;
    this.parts.splice(this.parts.indexOf(part), 1);
    const now = this.ctx.currentTime; part.bus.gain.setTargetAtTime(0, now, 0.03);
    for (const n of part.live) try { n.stop(now + 0.2); } catch { /* already over */ }
    setTimeout(() => part.bus.disconnect(), 400);
  }
  tick() {
    const now = this.ctx.currentTime;
    for (const p of [...this.parts]) {
      if (p.check && !p.check()) { this.stop(p); continue; }
      while (p.next < p.notes.length && p.notes[p.next].t < now + 0.25) { const n = p.notes[p.next++]; if (n.t > now - 0.02 || n.len) this.note(p, n, now); }
      if (p.next >= p.notes.length && !p.live.size) { this.parts.splice(this.parts.indexOf(p), 1); p.bus.disconnect(); }
    }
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
  sing(n, at, g, keep) {
    const c = this.ctx, { gain, len } = n, end = Math.max(at + 0.03, n.t + len), hz = 440 * 2 ** ((n.note - 69) / 12), loud = { strings: 0.15, guitar: 0.62, piano: 0.6 }[n.sound] * gain;
    if (n.sound === 'bass') return this.low(n, at, g, keep, end, hz);
    if (n.sound === 'sub') { const o = c.createOscillator(); o.frequency.setValueAtTime(hz * 2.2, at); o.frequency.exponentialRampToValueAtTime(hz, at + 0.13); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.6 * gain, at + 0.006); g.gain.setTargetAtTime(0, at + 0.12, len / 3.5); o.connect(g); o.start(at); o.stop(end + 0.5); return keep(o); }
    if (n.sound === 'guitar' || n.sound === 'piano') { const { buffer, base } = this.pluck(n.sound, n.note), s = c.createBufferSource(); s.buffer = buffer; s.playbackRate.value = 2 ** ((n.note - base) / 12); g.gain.setValueAtTime(loud, at); g.gain.setTargetAtTime(0, end, 0.05); s.connect(g); s.start(at); s.stop(end + 0.3); return keep(s); }
    const [wave, spread, rise, fall, from, to] = { strings: ['bow', [-9, 0, 8], 0.22, 0.16, 1500, 2600] }[n.sound], f = c.createBiquadFilter();
    f.type = 'lowpass'; f.Q.value = 0.6; f.frequency.setValueAtTime(from, at); f.frequency.linearRampToValueAtTime(to, at + Math.min(0.12, (end - at) * 0.6)); f.connect(g);
    g.gain.setValueAtTime(0, at); g.gain.setTargetAtTime(loud, at, rise / 3); g.gain.setTargetAtTime(0, Math.max(at + 0.02, end - fall), fall / 2);
    let wob = null; if (len > 0.35 && n.sound === 'strings') { wob = c.createOscillator(); wob.frequency.value = 5.4; const depth = c.createGain(); depth.gain.setValueAtTime(0, at); depth.gain.linearRampToValueAtTime(12, at + 0.35); wob.connect(depth); wob.depth = depth; wob.start(at); wob.stop(end + 0.2); }
    for (const cents of spread) { const o = c.createOscillator(); o.setPeriodicWave(this.waves[wave]); o.frequency.value = hz; o.detune.value = cents; wob?.depth.connect(o.detune); o.connect(f); o.start(at); o.stop(end + 0.2); keep(o); }
  }
  // Six basses. All of them stand on a clean sine, so they stay deep; what lies on top makes the character.
  low(n, at, g, keep, end, hz) {
    const fit = n.layer ? { round: 0.43, deep: 1, pluck: 1.25, reese: 1.15, acid: 0.95, wobble: 0.95 }[n.kind ?? 'round'] : 1; // on top of a song they all sit about 10 dB below it
    const c = this.ctx, open = 0.35 + 0.65 * (n.open ?? 1), kind = n.kind ?? 'round', top = c.createGain(), f = c.createBiquadFilter(), len = end - at, stop = end + 0.25, v = n.gain, osc = (wave, freq, cents, to) => { const o = c.createOscillator(); if (typeof wave === 'string') o.type = wave; else o.setPeriodicWave(wave); o.frequency.value = freq; o.detune.value = cents; o.connect(to); o.start(at); o.stop(stop); keep(o); return o; };
    const body = c.createGain(); body.gain.value = { round: 0.42, deep: 0.95, pluck: 0.6, reese: 0.6, acid: 0.62, wobble: 0.62 }[kind]; f.type = 'lowpass'; let to = g; if (n.layer) { to = c.createBiquadFilter(); to.type = 'highpass'; to.frequency.value = 125; to.connect(g); body.gain.value *= 0.3 * fit; } body.connect(to); f.connect(top).connect(to);
    const sine = osc('sine', hz, 0, body); top.gain.value = { round: 0.55, deep: 0.16, pluck: 0.42, reese: 0.2, acid: 0.2, wobble: 0.26 }[kind] * open * (n.layer ? 0.8 * fit : 1);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.62 * v, at + Math.min(len * 0.3, { deep: 0.03, reese: 0.07, wobble: 0.04, round: 0.015 }[kind] ?? 0.006)); if (kind === 'pluck') g.gain.setTargetAtTime(0.18 * v, at + 0.03, 0.14); if (kind === 'deep') g.gain.setTargetAtTime(0.2 * v, at + 0.1, Math.max(0.2, len * 0.6)); g.gain.setTargetAtTime(0, Math.max(at + 0.03, end - 0.03), 0.02);
    const sweep = (from, high, to, up, down) => { f.frequency.setValueAtTime(from * open, at); f.frequency.linearRampToValueAtTime(high * open, at + up); f.frequency.setTargetAtTime(to * open, at + up, down); }; // it opens up as it comes in
    if (kind === 'round') { sweep(700, 900, 380, 0.01, 0.08); osc(this.waves.low, hz, 0, f); }
    if (kind === 'deep') { sine.frequency.setValueAtTime(hz * 1.8, at); sine.frequency.exponentialRampToValueAtTime(hz, at + 0.06); sweep(500, 500, 220, 0.01, 0.1); osc(this.waves.low, hz * 2, 0, f); }
    if (kind === 'pluck') { f.Q.value = 2.5; sweep(1500, 1700, 220, 0.004, 0.06); osc('sawtooth', hz * 2, 0, f); }
    if (kind === 'reese') { f.Q.value = 1; sweep(420, 760, 480, len * 0.5, len * 0.3 + 0.01); for (const x of [-15, 0, 14]) osc('sawtooth', hz * 2, x, f); }
    if (kind === 'acid') { f.Q.value = 11; sweep(260, 700 + 900 * v, 260, 0.02, 0.09); osc('sawtooth', hz * 2, 0, f); }
    if (kind === 'wobble') { f.Q.value = 4; f.frequency.setValueAtTime(620 * open, at); const lfo = c.createOscillator(), by = c.createGain(); by.gain.value = 460 * open; lfo.frequency.value = n.wob ?? 4; lfo.connect(by).connect(f.frequency); lfo.start(at); lfo.stop(stop); for (const x of [-8, 8]) osc('sawtooth', hz * 2, x, f); }
  }
  note(p, n, now) {
    const { t, sound, gain, len, hz } = n;
    const c = this.ctx, end = t + (len ?? 0), g = c.createGain(), at = Math.max(t, now); g.connect(p.bus);
    if (len && end <= now) return;
    const keep = (n) => { p.live.add(n); n.onended = () => { p.live.delete(n); g.disconnect(); }; };
    if (n.note !== undefined) return this.sing(n, at, g, keep);
    if (sound === 'riser') {
      const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.sounds.noise; s.loop = true; f.type = 'bandpass'; f.Q.value = 1.4;
      f.frequency.setValueAtTime(300, at); f.frequency.exponentialRampToValueAtTime(7000, end); g.gain.setValueAtTime(0.001, at); g.gain.exponentialRampToValueAtTime(gain * 0.5, end); g.gain.setTargetAtTime(0, end, 0.01);
      s.connect(f).connect(g); s.start(at); s.stop(end + 0.08); keep(s);
    } else if (sound === 'drone') {
      const f = c.createBiquadFilter(), fade = Math.min(4, len / 3); f.type = 'lowpass'; f.frequency.setValueAtTime(220, at); f.frequency.linearRampToValueAtTime(900, end);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain * 0.12, at + fade); g.gain.setValueAtTime(gain * 0.12, Math.max(at + fade, end - fade)); g.gain.linearRampToValueAtTime(0, end); f.connect(g);
      // Root and fifth only: they fit major and minor alike.
      [[2, -6], [2, 6], [3, 4], [4, -4]].forEach(([m, cents]) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz * m; o.detune.value = cents; o.connect(f); o.start(at); o.stop(end + 0.05); keep(o); });
    } else { const s = c.createBufferSource(); s.buffer = n.buffer ?? this.sounds[sound]; g.gain.value = gain; s.connect(g); s.start(at); if (n.cut) { g.gain.setValueAtTime(gain, at + n.cut - 0.02); g.gain.linearRampToValueAtTime(0, at + n.cut); s.stop(at + n.cut + 0.02); } keep(s); }
  }
}
if (typeof module !== 'undefined') module.exports = SegueBand;
