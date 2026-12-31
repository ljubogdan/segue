// The band: drums, percussion, risers, impacts and a drone, all made in code and played on the beat.
class SegueBand {
  constructor(ctx, out) {
    this.ctx = ctx; this.out = out; this.parts = []; this.sounds = {};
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
    let l = 0; add('impact', 2.2, (t, n) => { l += 0.3 * (n() - l); return 0.6 * thump(t, 38, 60, 18) * Math.exp(-t * 3) + 0.45 * l * Math.exp(-t * 2.6); });
    // The classic air horn: three stacked saws with a pitch that sags at the end of each blast.
    let ph = [0, 0, 0]; const saw = (x) => 2 * (x % 1) - 1;
    add('horn', 1.5, (t) => { const blast = t < 0.12 ? t : t < 0.18 ? -1 : t < 0.3 ? t - 0.18 : t < 0.36 ? -1 : t - 0.36; if (blast < 0) return 0; const f = 1 - 0.05 * Math.exp(-blast * 40) - (t > 1.1 ? (t - 1.1) * 0.3 : 0); let v = 0; [466, 587, 698].forEach((hz, k) => { ph[k] += hz * f / sr; v += saw(ph[k]); }); return Math.tanh(v * 0.9) * 0.3 * Math.min(1, blast * 150) * (t > 1.1 ? Math.exp(-(t - 1.1) * 8) : 1); });
    let sp = 0; add('siren', 2.4, (t) => { sp += (650 + 450 * Math.sin(TAU * 1.25 * t - 1.57)) / sr; return 0.22 * Math.sign(Math.sin(TAU * sp)) * 0.5 + 0.2 * Math.sin(TAU * sp); });
    add('noise', 2, (t, n) => 0.5 * n());
  }

  // Notes carry absolute times. `check` can end the part early, for example when its deck jumps.
  play(notes, { check = null, gain = 0.8 } = {}) {
    const bus = this.ctx.createGain(); bus.gain.value = gain; bus.connect(this.out);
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
  note(p, n, now) {
    const { t, sound, gain, len, hz } = n;
    const c = this.ctx, end = t + (len ?? 0), g = c.createGain(), at = Math.max(t, now); g.connect(p.bus);
    if (len && end <= now) return;
    const keep = (n) => { p.live.add(n); n.onended = () => { p.live.delete(n); g.disconnect(); }; };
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
