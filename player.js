// The deck's audio engine. Runs inside an AudioWorklet and needs nothing from the page.
// Positions and times are in samples. A voice's position is a pure function of time, so the
// page can compute it without asking; commands that arrive late are caught up exactly.
function SeguePlayer() {
  const ms = (x) => Math.round(x * sampleRate / 1000);

  class Voice {
    constructor(ch, { id, start, pos, rate, loop, lock }, soft) {
      Object.assign(this, { ch, id, start, pos, rate, loop, lock });
      this.len = ch[0].length; this.stop = Infinity;
      this.time = start; // the moment this.pos belongs to
      this.fadeIn = soft ? ms(5) : ms(1); this.age = 0;
      this.head = Math.round(pos); this.old = 0; this.fade = 0; this.next = 0;
      this.xf = ms(10); this.win = ms(20); this.reach = ms(9);
    }
    index(i) {
      const l = this.loop;
      if (l && i >= l.to) i = Math.floor(l.from + (i - l.from) % (l.to - l.from));
      return i >= 0 && i < this.len ? i : -1;
    }
    get(c, i) { i = this.index(i); return i < 0 ? 0 : this.ch[c][i]; }
    cubic(c, p) {
      const i = Math.floor(p), f = p - i, a = this.get(c, i - 1), b = this.get(c, i), d = this.get(c, i + 1), e = this.get(c, i + 2);
      return b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)));
    }
    mono(i) { i = this.index(i); return i < 0 ? 0 : this.ch[0][i] + this.ch[1][i]; }

    // Key lock: play at the original speed and hop now and then to stay on time,
    // always to the spot where the waveform matches best.
    hop() {
      const late = this.pos - this.head, dir = this.rate > 1 ? 1 : -1, off = late * dir;
      if (off < ms(2)) return;
      const ref = this.ref ??= new Float32Array(Math.ceil(this.win / 4));
      let er = 1e-9;
      for (let k = 0; k < ref.length; k++) { const v = this.mono(this.head + k * 4); ref[k] = v; er += v * v; }
      const score = (at) => { let s = 0, e = 1e-9; for (let k = 0; k < ref.length; k++) { const v = this.mono(at + k * 4); s += v * ref[k]; e += v * v; } return s / Math.sqrt(e * er); };
      const base = Math.round(this.pos);
      let best = -2, to = base;
      for (let d = 0; d <= this.reach; d += 6) { const s = er < 1e-6 ? 1 : score(base + d * dir); if (s > best) { best = s; to = base + d * dir; } }
      if (best < 0.95 && off < this.reach) return; // wait for a cleaner match while there is time
      for (let c = to, d = -5; d <= 5; d++) { const s = score(c + d); if (s > best) { best = s; to = c + d; } }
      this.old = this.head; this.head = to; this.fade = this.xf;
    }

    // Adds this voice to the output. Returns false once it is finished.
    render(out, frame, n) {
      const locked = this.lock && Math.abs(this.rate - 1) > 1e-5, whole = this.lock;
      const fo = ms(5);
      for (let i = Math.max(0, this.start - frame); i < n; i++) {
        if (locked && !this.fade && --this.next <= 0) { this.next = 256; this.hop(); }
        const t = frame + i;
        let g = this.age < this.fadeIn ? this.age / this.fadeIn : 1;
        if (t >= this.stop) { g *= 1 - (t - this.stop) / fo; if (t >= this.stop + fo) return false; }
        this.age++;
        for (let c = 0; c < 2; c++) {
          let v;
          if (whole) {
            v = this.get(c, this.head);
            if (this.fade) { const m = this.fade / this.xf; v = v * (1 - m) + this.get(c, this.old) * m; }
          } else v = this.cubic(c, this.pos);
          out[c][i] += v * g;
        }
        if (whole) { this.head++; if (this.fade) { this.old++; this.fade--; } }
        this.pos += this.rate;
        if (!this.loop && this.pos >= this.len) return false;
      }
      this.time = Math.max(this.time, frame + n);
      return true;
    }
  }

  return class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.voices = []; this.now = null; this.rates = []; this.ch = null;
      this.port.onmessage = ({ data: m }) => {
        const v = this.now;
        if (m.load) { this.ch = m.load; }
        if (m.play) {
          const p = m.play, live = v && this.voices.includes(v);
          if (live) v.stop = Math.min(v.stop, p.start);
          this.now = new Voice(this.ch, p, live); this.voices.push(this.now); this.rates = [];
        }
        if (m.rate) this.rates.push(m.rate);
        if (m.stop !== undefined && v) v.stop = Math.max(currentFrame, m.stop);
        if (m.ask) this.asked = true; // answered after the next block, once pending commands are in
      };
    }
    process(_, [out]) {
      const n = out[0].length;
      // A busy computer can skip blocks. Move on as if they had played, or the decks would drift apart.
      // The same goes for commands that arrive late.
      for (const v of this.voices) { const gap = currentFrame - v.time; if (gap > 0) { v.pos += gap * v.rate; v.head += Math.round(gap * v.rate); v.fade = 0; v.time = currentFrame; } }
      while (this.rates.length && this.rates[0].at < currentFrame + n) {
        const { at, rate } = this.rates.shift(), v = this.now;
        if (v) { v.pos += (rate - v.rate) * (v.time - Math.max(at, v.start)); v.rate = rate; }
      }
      this.voices = this.voices.filter((v) => { const alive = v.render(out, currentFrame, n); if (!alive && v === this.now) this.port.postMessage({ ended: v.id }); return alive; });
      if (this.asked) { this.asked = false; const v = this.now; this.port.postMessage({ frame: v?.time ?? currentFrame, pos: v?.pos, head: v?.head }); }
      return true;
    }
  };
}
if (typeof module !== 'undefined') module.exports = SeguePlayer;
