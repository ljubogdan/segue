// The deck's audio engine. Runs inside an AudioWorklet and needs nothing from the page.
// Positions and times are in samples. A voice's position is a pure function of time, so the
// page can compute it without asking; commands that arrive late are caught up exactly.
function SeguePlayer() {
  const ms = (x) => Math.round(x * sampleRate / 1000);

  class Voice {
    constructor(ch, { id, start, pos, rate, loop, lock, shift = 1 }, soft) {
      Object.assign(this, { ch, id, start, pos, rate, loop, lock, shift });
      this.len = ch[0].length; this.stop = Infinity;
      this.time = start; // the moment this.pos belongs to
      this.fadeIn = soft ? ms(5) : ms(1); this.age = 0;
      this.head = Math.round(pos); this.old = 0; this.fade = 0; this.next = 0;
      // A moved key needs far more splices, so it gets longer stretches in between and softer joints.
      const moved = shift !== 1; this.xf = ms(moved ? 16 : 10); this.win = ms(20); this.reach = ms(moved ? 20 : 9);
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
      const late = this.pos - this.head, dir = this.rate > this.shift ? 1 : -1, here = Math.round(this.head), off = late * dir;
      if (off < ms(2)) return;
      const ref = this.ref ??= new Float32Array(Math.ceil(this.win / 4));
      let er = 1e-9;
      for (let k = 0; k < ref.length; k++) { const v = this.mono(here + k * 4); ref[k] = v; er += v * v; }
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
      const locked = this.lock && Math.abs(this.rate - this.shift) > 1e-5, whole = this.lock, tuned = this.shift !== 1; // tuned: the pitch is moved too
      const fo = ms(5);
      for (let i = Math.max(0, this.time - frame); i < n; i++) { // never the same moment twice, even if asked
        if (locked && !this.fade && --this.next <= 0) { this.next = 256; this.hop(); }
        const t = frame + i;
        let g = this.age < this.fadeIn ? this.age / this.fadeIn : 1;
        if (t >= this.stop) { g *= 1 - (t - this.stop) / fo; if (t >= this.stop + fo) return false; }
        if (this.away) { const [a, b] = this.away, f = ms(3); if (t >= b + f) this.away = null; else if (t >= a) g *= t < a + f ? 1 - (t - a) / f : t < b ? 0 : (t - b) / f; }
        this.age++;
        for (let c = 0; c < 2; c++) {
          let v;
          if (whole) {
            v = tuned ? this.cubic(c, this.head) : this.get(c, this.head);
            if (this.fade) { const m = this.fade / this.xf; v = v * (1 - m) + (tuned ? this.cubic(c, this.old) : this.get(c, this.old)) * m; }
          } else v = this.cubic(c, this.pos);
          out[c][i] += v * g;
        }
        if (whole) { this.head += this.shift; if (this.fade) { this.old += this.shift; this.fade--; } }
        this.pos += this.rate;
        if (!this.loop && this.pos >= this.len) return false;
      }
      this.time = Math.max(this.time, frame + n);
      return true;
    }
  }

  // Hands on the record. The real voice keeps running silently underneath, so when the hand lets go
  // the track is exactly where it would have been.
  class Hand {
    constructor(ch, { type, at, len, slice }, pos, rate) {
      this.read = new Voice(ch, { id: 0, start: at, pos, rate: 1, loop: null, lock: false }); this.len = ch[0].length;
      Object.assign(this, { type, at, end: at + len, span: len, slice, from: pos, pos, rate, time: at });
    }
    // Speed of the record under the hand, and how loud it is. u runs from 0 to 1.
    speed(u) {
      if (this.type === 'brake') return this.rate * (1 - u) ** 1.4;
      if (this.type === 'spin') return u < 0.08 ? this.rate * (1 - u * 75) : -5 * (1 - (u - 0.08) / 0.92) ** 1.2;
      if (this.type === 'reverse') return -this.rate;
      const x = (this.time - this.at) / this.slice; // scratches: forward and back, once per slice
      if (this.type === 'scratch') return 2.6 * Math.cos(2 * Math.PI * x);
      if (this.type === 'chirp') return x % 1 < 0.5 ? 2.2 * Math.sin(2 * Math.PI * (x % 1)) + 0.4 : -1.7;
      return this.rate; // stutter
    }
    loud(u) {
      const x = ((this.time - this.at) / this.slice) % 1;
      if (this.type === 'brake' || this.type === 'spin') return Math.min(1, (1 - u) * 5);
      if (this.type === 'chirp') return x < 0.5 ? Math.min(1, (0.5 - x) * 12) : Math.min(1, (x - 0.5) * 6) * 0.7;
      return 1;
    }
    render(out, frame, n) {
      const f = ms(3);
      for (let i = Math.max(0, this.time - frame); i < n; i++) {
        this.time = frame + i; if (this.time >= this.end) return false;
        const u = (this.time - this.at) / this.span, done = this.time - this.at, edge = this.type === 'stutter' ? done % this.slice : done;
        const p = this.type === 'stutter' ? this.from + edge * this.rate : this.pos, near = this.type === 'stutter' ? Math.min(edge, this.slice - edge) : Math.min(done, this.end - this.time);
        const g = this.loud(u) * Math.min(1, near / f);
        if (p >= 1 && p < this.len - 3) for (let c = 0; c < 2; c++) out[c][i] += g * this.read.cubic(c, p);
        this.pos += this.speed(u);
      }
      this.time = Math.max(this.time, frame + n);
      return true;
    }
  }

  return class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.voices = []; this.hand = null; this.cut = null; this.now = null; this.rates = []; this.ch = null; this.last = -1; this.repeats = this.skips = 0;
      this.port.onmessage = ({ data: m }) => {
        const v = this.now;
        if (m.load) { this.ch = m.load; }
        if (m.play) {
          const p = m.play, live = v && this.voices.includes(v);
          if (live) v.stop = Math.min(v.stop, p.start);
          this.hand = null;
          this.now = new Voice(this.ch, p, live); this.voices.push(this.now); this.rates = [];
        }
        if (m.rate) this.rates.push(m.rate);
        if (m.hand && v && this.voices.includes(v)) {
          const h = { ...m.hand, at: Math.max(m.hand.at, currentFrame) }; h.len -= h.at - m.hand.at;
          if (h.len > 0) { let pos = v.pos + (h.at - v.time) * v.rate; if (v.loop && pos >= v.loop.to) pos = v.loop.from + (pos - v.loop.from) % (v.loop.to - v.loop.from); this.hand = new Hand(this.ch, h, pos, v.rate); v.away = [h.at, h.at + h.len]; }
        }
        if (m.letgo && this.hand) { const t = Math.max(currentFrame, this.hand.at) + ms(4); this.hand.end = Math.min(this.hand.end, t); if (v?.away) v.away[1] = Math.min(v.away[1], t); }
        if (m.stop !== undefined && v) v.stop = Math.max(currentFrame, m.stop);
        if (m.cut && this.ch) this.cut = { ch: this.ch, at: Math.max(0, m.cut[0]), end: Math.min(m.cut[1], this.ch[0].length) };
        if (m.ask) this.asked = true; // answered after the next block, once pending commands are in
      };
    }
    process(_, [out]) {
      const n = out[0].length;
      if (this.last >= 0 && currentFrame !== this.last + n) { currentFrame > this.last ? this.skips++ : this.repeats++; if (this.voices.length && currentFrame - (this.told ?? -1e9) > sampleRate) { this.told = currentFrame; this.port.postMessage({ late: true }); } }
      this.last = currentFrame;
      // A busy computer can skip blocks. Move on as if they had played, or the decks would drift apart.
      // The same goes for commands that arrive late.
      for (const v of this.voices) { const gap = currentFrame - v.time; if (gap > 0) { v.pos += gap * v.rate; v.head += Math.round(gap * v.rate); v.fade = 0; v.time = currentFrame; } }
      while (this.rates.length && this.rates[0].at < currentFrame + n) {
        const { at, rate } = this.rates.shift(), v = this.now;
        if (v) { v.pos += (rate - v.rate) * (v.time - Math.max(at, v.start)); v.rate = rate; }
      }
      // Nothing new is created here: 375 blocks a second would leave garbage, and clearing it can cost a block its deadline.
      for (let i = 0; i < this.voices.length; i++) { const v = this.voices[i]; if (v.render(out, currentFrame, n)) continue; if (v === this.now) this.port.postMessage({ ended: v.id }); this.voices.splice(i--, 1); }
      if (this.hand && this.now) this.hand.end = Math.min(this.hand.end, this.now.stop + ms(3)); // it stops when the track does
      if (this.hand && !this.hand.render(out, currentFrame, n)) this.hand = null;
      // Copies go out in small pieces: a long one would take more time than a block lasts and be heard as a gap.
      if (this.cut) { const { ch, at, end } = this.cut, to = Math.min(end, at + 8192), piece = ch.map((c) => c.slice(at, to)); this.cut.at = to; const last = to >= end; if (last) this.cut = null; this.port.postMessage({ cut: piece, last }, piece.map((c) => c.buffer)); }
      if (this.asked) { this.asked = false; const v = this.now; this.port.postMessage({ frame: v?.time ?? currentFrame, pos: v?.pos, head: v?.head, repeats: this.repeats, skips: this.skips }); }
      return true;
    }
  };
}
if (typeof module !== 'undefined') module.exports = SeguePlayer;
