'use strict';
const C = DJCore(), $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const ctx = new AudioContext({ latencyHint: 0.12 }); // a deep buffer rides out moments when the computer is busy
const master = ctx.createGain(), limiter = ctx.createDynamicsCompressor();
Object.entries({ threshold: -3, knee: 2, ratio: 20, attack: 0.002, release: 0.15 }).forEach(([k, v]) => { limiter[k].value = v; });
master.gain.value = 0.8;
master.connect(limiter);
// A file:// page can only load worklets from a data URL.
const playerUrl = 'data:text/javascript,' + encodeURIComponent(`registerProcessor('segue', (${SeguePlayer})());registerProcessor('segue-stage', (${SegueStage})())`), ready = ctx.audioWorklet.addModule(playerUrl);
const glide = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.012);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// Mixbandit was called Segue at first. What it stores keeps that name, so nobody loses a library.
const settings = (() => { try { return JSON.parse(localStorage.segue ?? '{}') ?? {}; } catch { return {}; } })();
const remember = (k, v) => { settings[k] = v; try { localStorage.segue = JSON.stringify(settings); } catch { /* private window */ } };
const evenly = (i) => clamp(0.22 / (i.volume || i.loud || 0.22), 0.3, 2.5); // the gain that makes every track equally loud to the ear
const fmt = (s) => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let dirty = false; // library redraw already scheduled
// The audio engine reports when the computer didn't keep up, so a stutter has a name.
let lateAt = [];
function dropout() { const now = performance.now(); lateAt = lateAt.filter((t) => now - t < 20000); lateAt.push(now); if (lateAt.length >= 3) say('Your computer can’t keep up, so the sound may break up. Closing other programs helps.', true); }
let notice = { text: '', bad: false, until: 0 };
const say = (text, bad = false) => { notice = { text, bad, until: performance.now() + 5000 }; };

// ---------- outputs ----------
const phones = { cue: ctx.createGain(), mix: ctx.createGain(), sum: ctx.createGain(), dest: ctx.createMediaStreamDestination(), split: ctx.createChannelMerger(2), el: new Audio(), out: 'off' };
const mono = (from) => { const g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; from.connect(g); return g; };
phones.mix.gain.value = 0; phones.sum.gain.value = 0.8;
phones.cue.connect(phones.sum); limiter.connect(phones.mix).connect(phones.sum);
mono(phones.sum).connect(phones.split, 0, 0); mono(limiter).connect(phones.split, 0, 1);
limiter.connect(ctx.destination);
async function setPhones(out) {
  phones.el.pause(); phones.el.srcObject = null;
  for (const [a, b] of [[limiter, ctx.destination], [phones.split, ctx.destination], [phones.sum, phones.dest]]) try { a.disconnect(b); } catch { /* wasn't connected */ }
  phones.out = out;
  if (out === 'split') return void phones.split.connect(ctx.destination); // one stereo jack: cue left, master right
  limiter.connect(ctx.destination);
  if (out === 'off') return;
  phones.sum.connect(phones.dest); phones.el.srcObject = phones.dest.stream;
  try { await phones.el.setSinkId(out); await phones.el.play(); } catch { say('Can’t use that output. Pick another one.', true); await setPhones('off'); }
}
const rec = { node: ctx.createMediaStreamDestination(), on: null, chunks: [], at: 0 };
limiter.connect(rec.node);
const save = (blob, name) => { const a = make('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
const stamp = (d) => new Date(d - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
function toggleRec() {
  if (rec.on) return rec.on.stop();
  ctx.resume();
  const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  rec.on = new MediaRecorder(rec.node.stream, { mimeType: type, audioBitsPerSecond: 256000 }); rec.chunks = []; rec.at = Date.now();
  rec.on.ondataavailable = (e) => rec.chunks.push(e.data);
  rec.on.onstop = () => { rec.on = null; save(new Blob(rec.chunks, { type }), `Mixbandit ${stamp(rec.at)}.${type.includes('webm') ? 'webm' : 'm4a'}`); say('Recording saved to your downloads.'); };
  rec.on.start(1000);
}

// ---------- controls ----------
const SVG = 'http://www.w3.org/2000/svg';
const arc = (a, b) => { const p = (d) => [20 + 16 * Math.sin(d), 20 - 16 * Math.cos(d)].map((v) => v.toFixed(2)); return `M${p(a)}A16 16 0 ${Math.abs(b - a) > Math.PI ? 1 : 0} ${b > a ? 1 : 0} ${p(b)}`; };
function knob({ label, min, max, def, input }) {
  const el = make('div', { className: 'knob', tabIndex: 0, title: `${label}. Drag up or down, double-click to reset.` });
  el.setAttribute('role', 'slider'); el.setAttribute('aria-label', label); el.setAttribute('aria-valuemin', min); el.setAttribute('aria-valuemax', max);
  const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', '0 0 40 38');
  const part = (n, a) => { const e = document.createElementNS(SVG, n); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  part('path', { class: 't', d: arc(-2.4, 2.4) });
  const fill = part('path', { class: 'f' }); part('circle', { cx: 20, cy: 20, r: 11 });
  const hand = part('line', { x1: 20, y1: 17, x2: 20, y2: 10 });
  el.append(svg, label);
  let v = def;
  const ang = (x) => -2.4 + 4.8 * (x - min) / (max - min);
  const ctl = { el, get value() { return v; }, set value(x) {
    v = clamp(x, min, max); el.setAttribute('aria-valuenow', v.toFixed(2));
    fill.setAttribute('d', Math.abs(v - def) < 0.005 ? '' : arc(ang(def), ang(v)));
    hand.setAttribute('transform', `rotate(${ang(v) * 180 / Math.PI} 20 20)`);
  } };
  const move = (x) => { x = clamp(x, min, max); ctl.value = x; input(x); };
  el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); let y = e.clientY; el.onpointermove = (m) => { move(v + (y - m.clientY) / 130 * (max - min)); y = m.clientY; }; };
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
  el.ondblclick = () => move(def);
  el.addEventListener('wheel', (e) => { e.preventDefault(); move(v - Math.sign(e.deltaY) * (max - min) / 40); }, { passive: false });
  el.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); move(v + d * (max - min) / 40); } };
  ctl.value = def;
  return ctl;
}
function fader({ label, min, max, def, input }) {
  const el = make('input', { type: 'range', className: 'v', min, max, step: 0.01, value: def, title: `${label}. Double-click to reset.` });
  el.setAttribute('aria-label', label);
  el.oninput = () => input(+el.value); el.ondblclick = () => input(def);
  return { el, get value() { return +el.value; }, set value(x) { el.value = x; } };
}
const meter = () => { const i = make('i'); return { el: make('div', { className: 'meter' }, i), set: (v) => { i.style.clipPath = `inset(${100 - clamp(v, 0, 1) * 100}% 0 0 0)`; } }; };

// ---------- deck ----------
const CONTROLS = { high: ['High', -1, 1, 0], mid: ['Mid', -1, 1, 0], low: ['Low', -1, 1, 0], filter: ['Filter', -1, 1, 0], volume: ['Volume', 0, 1, 1], tempo: ['Tempo', -8, 8, 0] };
const PADS = ['#ff5d5d', '#f2c230', '#5ad17a', '#c583ff', '#ff9ac2', '#8fd3ff', '#ffe08a', '#9ff0c8'];
const MODES = {
  Cues: PADS.map((_, i) => [String(i + 1), 'Set or jump to a hot cue. Shift-click clears it.']),
  FX: [['Echo', 'Hold for echo'], ['Reverb', 'Hold for reverb'], ['Flanger', 'Hold for flanger'], ['Gate', 'Hold for a beat gate'], ['Roll 1', 'Hold to repeat one beat'], ['Roll ½', 'Hold to repeat half a beat'], ['Roll ¼', 'Hold to repeat a quarter beat'], ['Roll ⅛', 'Hold to repeat an eighth of a beat']],
  Vinyl: [['Scratch', 'Hold to scratch, on the beat'], ['Chirp', 'Hold for quick chirp scratches'], ['Spin', 'Spin the record back'], ['Brake', 'Slow the record to a stop'], ['Reverse', 'Hold to play backwards'], ['Stutter', 'Hold to repeat a tiny slice'], ['Crush', 'Hold for a crushed, lo-fi sound'], ['Wobble', 'Hold for a wobbling filter']],
  Band: [['Kick', 'Hold for a kick drum on the beat'], ['Tops', 'Hold for claps, shakers and hats'], ['Perc', 'Hold for hand percussion'], ['Roll', 'Hold for a snare roll'], ['Riser', 'Hold to build up'], ['Impact', 'One big hit'], ['Horn', 'Air horn'], ['Siren', 'Siren']],
  Players: [['Bass', 'Hold for a bass that follows the song. Turn the deck\u2019s Low down first.'], ['Guitar', 'Hold for a strumming guitar'], ['Piano', 'Hold for a piano'], ['Strings', 'Hold for strings'], ['Solo', 'Hold for a guitar solo over the chords'], ['Groove', 'Hold for bass and drums together'], ['Drums', 'Hold for hand drums that suit the song'], ['Fill', 'A drum fill into the next bar']],
  Grid: [['÷ 2', 'Halve the tempo'], ['× 2', 'Double the tempo'], ['Tap', 'Tap along to set the tempo'], ['Bar 1', 'The bar starts here'], ['− 5 ms', 'Move the grid earlier'], ['+ 5 ms', 'Move the grid later'], ['½ beat', 'Move the grid half a beat'], ['Reset', 'Back to the detected grid']],
};
const hall = (() => { // reverb tail: decaying stereo noise
  const n = Math.round(ctx.sampleRate * 2.2), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let l = 0; for (let i = 0; i < n; i++) { l += 0.45 * (Math.random() * 2 - 1 - l); d[i] = l * Math.exp(-i / n * 6.5); } }
  return b;
})();
let voices = 0;
const ICON = { play: '<svg viewBox="0 0 18 18"><path d="M4 2l12 7-12 7z"/></svg>', pause: '<svg viewBox="0 0 18 18"><path d="M3 2h4v14H3zM11 2h4v14h-4z"/></svg>' };

class Deck {
  constructor(name) {
    this.name = name; this.track = null; this.buffer = null; this.node = null; this.voice = 0; this.playing = false; this.lock = settings.lock ?? true; this.mode = 'Cues'; this.taps = []; this.jams = new Map(); this.touched = new Set(); this.shift = 0; this.aim = 0; this.easeAt = 0;
    this.pos = 0; this.cue = 0; this.entered = 0; this.rate = 1; this.anchors = []; this.loop = null; this.ease = false; this.token = 0; this.loading = false; this.easeAt = 0;
    const eq = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
    this.trim = ctx.createGain();
    this.n = { low: eq('lowshelf', 220), mid: eq('peaking', 1000, 0.6), high: eq('highshelf', 4000), hp: eq('highpass', 10), lp: eq('lowpass', 20000), wob: eq('lowpass', 20000), dry: ctx.createGain(), gate: ctx.createGain(), vol: ctx.createGain(), xf: ctx.createGain(), an: ctx.createAnalyser() };
    this.n.an.fftSize = 1024;
    [this.trim, this.n.low, this.n.mid, this.n.high, this.n.hp, this.n.lp, this.n.wob, this.n.dry, this.n.gate, this.n.vol, this.n.xf, master].reduce((a, b) => (a.connect(b), b));
    this.n.vol.connect(this.n.an);
    // The echo bypasses the crossfader so its tail survives after the track leaves.
    this.send = ctx.createGain(); this.send.gain.value = 0; this.delay = ctx.createDelay(2);
    const fb = ctx.createGain(), thin = eq('highpass', 300); fb.gain.value = 0.62;
    this.n.vol.connect(this.send).connect(this.delay).connect(thin).connect(master); thin.connect(fb).connect(this.delay);
    const steps = ctx.createWaveShaper(); steps.curve = Float32Array.from({ length: 4096 }, (_, i) => Math.round((i / 2047.5 - 1) * 7) / 7);
    this.crush = ctx.createGain(); this.crush.gain.value = 0; this.n.wob.connect(steps).connect(this.crush).connect(this.n.gate);
    this.wave = ctx.createOscillator(); this.sway = ctx.createGain(); this.sway.gain.value = 0; this.wave.connect(this.sway).connect(this.n.wob.frequency); this.wave.start();
    this.wash = ctx.createGain(); this.wash.gain.value = 0;
    const room = ctx.createConvolver(); room.buffer = hall; this.n.vol.connect(this.wash).connect(room).connect(master);
    this.jet = ctx.createGain(); this.jet.gain.value = 0;
    const comb = ctx.createDelay(0.05), back = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
    comb.delayTime.value = 0.004; back.gain.value = 0.55; lfo.frequency.value = 0.25; depth.gain.value = 0.003;
    lfo.connect(depth).connect(comb.delayTime); lfo.start();
    this.n.lp.connect(this.jet).connect(comb).connect(this.n.gate); comb.connect(back).connect(comb);
    this.pfl = ctx.createGain(); this.pfl.gain.value = 0; this.n.gate.connect(this.pfl).connect(phones.cue);
    ready.then(() => {
      this.node = new AudioWorkletNode(ctx, 'segue', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.connect(this.trim);
      this.node.port.onmessage = ({ data }) => { if (data.cut) { this.pieces.push(data.cut); if (data.last) { const all = this.pieces, n = all.reduce((s, p) => s + p[0].length, 0); this.pieces = []; this.onCut?.([0, 1].map((c) => { const x = new Float32Array(n); let o = 0; for (const p of all) { x.set(p[c], o); o += p[c].length; } return x; })); } return; } if (data.late) return dropout(); if (data.ended && data.ended === this.voice) this.ended(); };
    }, () => say('This browser can’t run the audio engine. Try a current version of Chrome.', true));
    this.build();
  }

  build() {
    const c = this.name.toLowerCase(), keys = this.name === 'A' ? 'QWE' : 'IOP';
    const el = this.el = make('section', { className: `deck ${c}` });
    el.setAttribute('aria-label', `Deck ${this.name}`);
    el.innerHTML = `<div class="body">
      <div class="head"><div class="id">${this.name}</div><img class="art" alt="" hidden><div class="meta"><div class="title"></div><div class="artist"></div></div>
        <div class="num"><strong class="left"></strong><span class="time"></span></div><div class="num"><strong class="bpm"></strong><span class="key"></span></div></div>
      <canvas class="overview" aria-label="Track overview. Click to jump."></canvas>
      <div class="row"><button class="cue" title="While paused: set the cue point. While playing: return to it. (${keys[0]})">Cue</button><button class="play" aria-label="Play" title="Play or pause (${keys[1]})"></button><div class="pads"></div></div>
      <div class="row"><div class="group">${Object.keys(MODES).map((m) => `<button class="mode" data-m="${m}" title="Pads: ${m}">${m}</button>`).join('')}</div>
        <button class="lock" title="Keep the original pitch when the tempo changes" aria-label="Key lock">Key</button>
        <button class="sync" title="Match tempo and beats to the other deck (${keys[2]})">Sync</button></div>
      <div class="row"><div class="group">${[4, 8, 16].map((b) => `<button class="loop" data-b="${b}" title="Loop ${b} beats" aria-pressed="false">${b === 4 ? 'Loop 4' : b}</button>`).join('')}</div>
        <div class="group"><button data-j="-16" title="Jump back 16 beats">−16</button><button data-j="16" title="Jump forward 16 beats">+16</button></div>
        <div class="group"><button data-n="-0.01" title="Nudge back" aria-label="Nudge back">‹</button><button data-n="0.01" title="Nudge forward" aria-label="Nudge forward">›</button></div></div></div>
      <div class="tempo"><span></span></div>`;
    const q = (s) => el.querySelector(s), all = (s) => [...el.querySelectorAll(s)];
    this.ui = { title: q('.title'), artist: q('.artist'), left: q('.left'), time: q('.time'), bpm: q('.bpm'), key: q('.key'), over: q('.overview'), play: q('.play'), pct: q('.tempo span'), loops: all('.loop'), art: q('.art'), lock: q('.lock'), modes: all('.mode'), c: {}, meter: meter() };
    for (const [k, [label, min, max, def]] of Object.entries(CONTROLS)) {
      const input = (v) => { grabbed(this, k); this.set(k, v); };
      this.ui.c[k] = (k === 'volume' || k === 'tempo' ? fader : knob)({ label, min, max, def, input });
      if (k === 'tempo') q('.tempo').prepend(this.ui.c[k].el);
      else if (k !== 'volume') document.querySelector(`.eq.${c}`).append(this.ui.c[k].el);
    }
    const pair = [this.ui.c.volume.el, this.ui.meter.el];
    document.querySelector('.faders').append(...(c === 'a' ? pair : pair.reverse()));
    this.ui.pfl = make('button', { className: `pfl ${c}`, title: `Hear deck ${this.name} in the headphones`, innerHTML: '<svg viewBox="0 0 20 18"><path d="M2 12V9a8 8 0 0 1 16 0v3"/><path d="M2 11h3v5H3.500a1.500 1.500 0 0 1-1.500-1.500zM18 11h-3v5h1.500a1.500 1.500 0 0 0 1.500-1.500z"/></svg>' });
    this.ui.pfl.setAttribute('aria-label', `Headphone cue, deck ${this.name}`); this.ui.pfl.setAttribute('aria-pressed', false);
    this.ui.pfl.onclick = () => { const on = !this.pfl.gain.value; this.pfl.gain.value = +on; this.ui.pfl.setAttribute('aria-pressed', on); if (on && phones.out === 'off') $('audio').showModal(); };
    document.querySelector('.cues').append(this.ui.pfl);
    this.ui.pads = PADS.map((p, i) => {
      const b = make('button'); b.style.setProperty('--p', p);
      b.onpointerdown = (e) => { if (e.button) return; b.setPointerCapture(e.pointerId); this.padDown(i, e.shiftKey); };
      b.onpointerup = b.onpointercancel = () => this.padUp(i);
      b.onclick = (e) => { if (!e.detail) { this.padDown(i, e.shiftKey); this.padUp(i); } }; // keyboard and assistive tech
      q('.pads').append(b); return b;
    });
    this.ui.modes.forEach((b) => { b.onclick = () => { this.padsOff(); this.mode = b.dataset.m; this.label(); }; });
    this.ui.lock.onclick = () => { if (!this.hands()) return; this.lock = !this.lock; remember('lock', this.lock); if (this.playing) this.seek(this.at()); this.label(); };
    this.ui.play.onclick = () => this.toggle(); q('.cue').onclick = () => this.cueKey(); q('.sync').onclick = () => this.syncKey();
    this.ui.loops.forEach((b) => { b.onclick = () => this.setLoop(this.loop?.beats === +b.dataset.b ? 0 : +b.dataset.b); });
    all('[data-j]').forEach((b) => { b.onclick = () => this.hands() && this.seek(this.at() + b.dataset.j * (this.bpm ? 60 / this.track.info.bpm : 0.5)); });
    all('[data-n]').forEach((b) => { b.onclick = () => this.hands() && this.seek(this.at() + +b.dataset.n); });
    this.flags();
    el.ondragover = (e) => { if (dragged) { e.preventDefault(); el.classList.add('over'); } };
    el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (e) => { el.classList.remove('over'); if (dragged) { e.preventDefault(); e.stopPropagation(); loadTo(this, dragged); dragged = null; } };
    this.el.addEventListener('click', () => ctx.resume(), true);
    $('mixer').parentNode.append(el);
    this.label();
  }

  hands() { if (mix) say('Wait for the transition to finish.', true); return !mix; }
  toggle() { if (!this.buffer) return; ctx.resume(); if (this.playing) { manual(); this.pause(); } else this.play(); }
  // Mix in and Mix out: two flags on the overview. Dragging one sets it, a double-click gives it back to the DJ.
  flag(k) { const t = this.track, i = t?.info; if (!i) return null; return t.marks?.[k] ?? (k === 'in' ? C.entry(i, enter()).drop : this.playing && auto && plan?.a === i && Number.isFinite(plan.leave) ? plan.leave : i.outro); }
  mark(k, sec) {
    const t = this.track, i = t.info; if (sec !== null) sec = clamp(C.steady(i) ? C.downbeatAfter(i, sec - 120 / i.bpm) : sec, 0, i.duration - 1);
    t.marks = { ...t.marks, [k]: sec }; if (t.marks.in == null && t.marks.out == null) t.marks = undefined; i.marks = t.marks; persist(t); if (k === 'in' && !this.playing) this.cue = this.pos = this.entered = C.entry(i, enter()).drop;
  }
  flags() {
    const el = this.ui.over; let held = null, moved = false; el.style.touchAction = 'none';
    const sec = (e) => clamp(e.offsetX / el.clientWidth, 0, 1) * this.track.info.duration, near = (e) => (this.track?.info && e.offsetY < 18 ? ['in', 'out'].map((k) => [k, Math.abs(this.flag(k) / this.track.info.duration * el.clientWidth - e.offsetX)]).filter(([, d]) => d < 10).sort((a, b) => a[1] - b[1])[0]?.[0] : null) ?? null;
    el.onpointerdown = (e) => { held = near(e); moved = false; if (held) el.setPointerCapture(e.pointerId); };
    el.onpointermove = (e) => { const k = held ?? near(e); el.style.cursor = k ? 'ew-resize' : ''; el.title = k ? (k === 'in' ? 'Mix in: the song takes over here. Drag to move, double-click to let the DJ decide.' : 'Mix out: the transition starts here. Drag to move, double-click to let the DJ decide.') : ''; if (held) { moved = true; this.holding = { k: held, at: sec(e) }; } };
    el.onpointerup = el.onpointercancel = (e) => { if (held && moved && e.type === 'pointerup') this.mark(held, sec(e)); this.holding = null; const was = held; held = null; this.skip = was !== null; };
    el.onclick = (e) => { if (this.skip) return; if (this.buffer && this.hands()) this.seek(e.offsetX / el.clientWidth * this.buffer.duration); };
    el.ondblclick = (e) => { const k = near(e); if (k && this.track.marks?.[k] != null) this.mark(k, null); };
  }
  cueKey() { if (!this.buffer) return; if (this.playing) { manual(); this.pause(); this.seek(this.cue); } else this.cue = this.pos; }
  syncKey() { if (this.buffer) { manual(); this.sync(other(this)); } }
  // Jumps keep the current place within the beat, so they never break the groove.
  jump(p) {
    if (this.playing && this.bpm) { const t = this.track.info; p += this.at() - C.beatNear(t, this.at()).time; }
    this.seek(p);
  }
  padDown(i, clear) {
    if (!this.buffer) return;
    const t = this.track, info = t.info, at = this.at();
    if (this.mode === 'Cues') {
      if (clear) t.cues[i] = null;
      else if (t.cues[i] == null) t.cues[i] = this.playing && this.bpm ? Math.max(0, C.beatNear(info, at).time) : at;
      else { if (this.hands()) this.jump(t.cues[i]); return; }
      persist(t); this.label();
    } else if (this.mode === 'FX') this.fx(i, true);
    else if (this.mode === 'Vinyl') this.touch(i, true);
    else if (this.mode === 'Band') this.jam(i, true); else if (this.mode === 'Players') this.sitIn(i, true);
    else {
      if (!this.hands()) return;
      info.found ??= { bpm: info.bpm, anchor: info.anchor, down: info.down, confidence: info.confidence, shaky: info.shaky };
      if (i < 2 && this.bpm) { const k = i ? 2 : 0.5; if (info.bpm * k < 40 || info.bpm * k > 300) return say('The tempo has to stay between 40 and 300 BPM.', true); C.scaleGrid(info, k); }
      if (i === 2) {
        const now = performance.now(); if (now - this.taps.at(-1) > 2000) this.taps = [];
        this.taps.push(now);
        const n = this.taps.length - 1; if (n < 4) return say(`Keep tapping, ${4 - n} more.`);
        const bpm = 60000 * n / (now - this.taps[0]) / this.rate; if (bpm < 40 || bpm > 300) return say('The tempo has to stay between 40 and 300 BPM.', true);
        C.setTempo(info, bpm, at);
      }
      if (i === 3) C.setDown(info, at);
      if (i > 3 && i < 7 && this.bpm) C.shiftGrid(info, [-0.005, 0.005, 30 / info.bpm][i - 4]);
      if (i === 7) { Object.assign(info, info.found); info.manual = false; C.layout(info, true); }
      persist(t, true); this.label();
    }
  }
  padUp(i) { if (this.mode === 'FX') this.fx(i, false); else if (this.mode === 'Vinyl') this.touch(i, false); else if (this.mode === 'Band' || this.mode === 'Players') this.jam(i, false); }
  padsOff() { for (const i of [...this.touched]) this.touch(i, false); for (const i of [...(this.held ?? [])]) this.fx(i, false); for (const i of [...this.jams.keys()]) this.jam(i, false); }
  // A copy of the audio between two positions, for the voice.
  slice(from, to) { const sr = ctx.sampleRate; return new Promise((ok) => { this.pieces = []; this.onCut = ok; this.node.port.postMessage({ cut: [Math.round(from * sr), Math.round(to * sr)] }); }); }
  // A hand on the record. The track keeps its place underneath.
  hand(type, at, len, slice = 0.1) { const sr = ctx.sampleRate; this.node.port.postMessage({ hand: { type, at: Math.round(at * sr), len: Math.round(len * sr), slice: Math.round(slice * sr) } }); }
  touch(i, on) {
    if (on === this.touched.has(i)) return;
    on ? this.touched.add(i) : this.touched.delete(i); this.ui.pads[i].classList.toggle('held', on);
    const now = ctx.currentTime, beat = this.bpm ? 60 / this.bpm : 0.5;
    if (i === 6) { glide(this.n.dry.gain, on ? 0 : 1); glide(this.crush.gain, on ? 0.8 : 0); return; }
    if (i === 7) { const f = this.n.wob.frequency; f.cancelScheduledValues(now); glide(f, on ? 1300 : 20000); this.wave.frequency.value = 2 / beat; glide(this.sway.gain, on ? 1100 : 0); return; }
    if (on && this.playing && !this.slip) this.hand(['scratch', 'chirp', 'spin', 'brake', 'reverse', 'stutter'][i], now + 0.01, i === 2 ? 2 * beat : i === 3 ? 2 * beat : 30, i === 0 ? beat / 2 : beat / 4);
    if (!on && i !== 2 && i !== 3) this.node?.port.postMessage({ letgo: true });
  }
  // The band under your fingers, locked to this deck's beat.
  jam(i, on) {
    if (!on) { const p = this.jams.get(i); this.jams.delete(i); this.ui.pads[i].classList.remove('held'); if (p && !p.whole) band.stop(p); return; }
    if (this.jams.has(i)) return;
    const now = ctx.currentTime, bpm = this.bpm || 120, P = 60 / bpm, t = this.track.info, voice = this.voice;
    const near = this.playing && this.bpm ? C.beatNear(t, this.at()) : { time: this.at(), inBar: 0 }, first = now + (near.time - this.at()) / this.rate;
    const skip = first < now - 0.01 ? 1 : 0, bar = near.inBar, times = Array.from({ length: 200 }, (_, k) => first + (k - bar) * P), from = bar + skip;
    const name = ['kick', 'tops', 'perc', 'roll'][i], line = (n, to = 190) => Brain.pattern(n, times, from, to, 0.9);
    const notes = i === 1 ? [...line('tops'), ...line('claps')].sort((x, y) => x.t - y.t) : name ? line(name, i === 3 ? from + 16 : 190) : i === 4 ? [{ t: now, len: times[from + 16] - now, sound: 'riser', gain: 0.8 }] : [{ t: now, sound: ['impact', 'horn', 'siren'][i - 5], gain: 1 }];
    this.ui.pads[i].classList.add('held'); const part = band.play(notes, { check: () => this.voice === voice }); part.whole = i > 4; this.jams.set(i, part);
  }
  // The players under your fingers, on the chords of whatever is playing.
  sitIn(i, on) {
    const t = this.track?.info; if (!on || this.jams.has(i) || !this.playing || !this.bpm) return;
    if (i < 6 && !((t.ear?.key || t.ear?.clear) && this.lock)) return say(this.lock ? 'The chords of this track aren’t clear enough to play along.' : 'Turn on Key lock, so the band stays in tune.', true);
    const now = ctx.currentTime, P = 60 / t.bpm, at = this.at(now), near = C.beatNear(t, at), bars = near.time - near.inBar * P, n = i === 7 ? 4 : 128, voice = this.voice, times = Array.from({ length: n + 1 }, (_, k) => now + (bars + k * P - at) / this.rate);
    const moment = { at: bars, beats: n, kind: ['comp', 'comp', 'comp', 'comp', 'answer', 'groove', 'drums', 'fill'][i], player: ['bass', 'guitar', 'piano', 'strings', 'guitar'][i] };
    const part = band.play(Brain.touchNotes(moment, times, t, this.shift, Math.floor(now)).filter((x) => x.t > now - 0.02), { check: () => this.voice === voice, gain: 0.9 });
    part.whole = i === 7; this.ui.pads[i].classList.add('held'); this.jams.set(i, part);
  }
  fx(i, on) {
    this.held ??= new Set();
    if (on === this.held.has(i)) return;
    on ? this.held.add(i) : this.held.delete(i);
    this.ui.pads[i].classList.toggle('held', on);
    const now = ctx.currentTime, gate = this.n.gate.gain;
    if (i === 0) { this.delay.delayTime.value = this.bpm ? 45 / this.bpm : 0.375; glide(this.send.gain, on ? 0.7 : 0); }
    if (i === 1) glide(this.wash.gain, on ? 0.9 : 0);
    if (i === 2) glide(this.jet.gain, on ? 0.8 : 0);
    if (i === 3) {
      gate.cancelScheduledValues(now); gate.setTargetAtTime(1, now, 0.003);
      if (on) { // chop every quarter beat, on the grid
        const step = 15 / (this.bpm || 120), phase = this.bpm ? (this.at() - C.beatNear(this.track.info, this.at()).time) / this.rate : 0;
        for (let k = 1, t = now - phase; k < 256; k++) { const x = t + k * step; if (x > now) gate.setTargetAtTime(k % 2 ? 0.05 : 1, x, 0.003); }
      }
    }
    if (i > 3) this.roll(on ? 2 ** (4 - i) : 0);
  }
  // Loop roll: repeats a slice, then carries on as if nothing happened.
  roll(beats) {
    if (!this.playing) return;
    if (beats && !this.slip) {
      if (mix || !this.bpm) return;
      const t = this.track.info, p = this.at(), len = beats * 60 / t.bpm, b = C.beatNear(t, p).time, from = Math.max(0, b + Math.floor((p - b) / len) * len);
      if (from + len > this.buffer.duration) return;
      this.slip = { t: ctx.currentTime, p }; this.loop = { beats: 0, from, to: from + len };
      this.play(ctx.currentTime + 0.02, p + 0.02 * this.rate);
    } else if (!beats && this.slip) {
      const { t, p } = this.slip, at = ctx.currentTime + 0.02; this.slip = null; this.loop = null;
      this.play(at, Math.min(p + (at - t) * this.rate, this.buffer.duration - 0.1));
    }
  }

  label() {
    const t = this.track, u = this.ui;
    u.title.textContent = t ? t.title : 'No track loaded';
    u.artist.textContent = t ? t.artist : 'Drag a track here';
    this.el.querySelectorAll('button').forEach((b) => { b.disabled = !this.buffer; });
    u.play.innerHTML = this.playing ? ICON.pause : ICON.play; u.play.setAttribute('aria-pressed', this.playing); u.play.setAttribute('aria-label', this.playing ? 'Pause' : 'Play');
    u.loops.forEach((b) => b.setAttribute('aria-pressed', this.loop?.beats === +b.dataset.b));
    u.pads.forEach((b, i) => {
      const [name, title] = MODES[this.mode][i], c = this.mode === 'Cues' ? t?.cues[i] : null;
      b.textContent = c != null ? fmt(c) : name; b.title = title; b.classList.toggle('set', c != null); b.setAttribute('aria-label', this.mode === 'Cues' ? `Hot cue ${i + 1}` : name);
    });
    u.modes.forEach((b) => { b.disabled = false; b.setAttribute('aria-pressed', b.dataset.m === this.mode); });
    u.lock.disabled = false; u.lock.setAttribute('aria-pressed', this.lock);
    if (this.artOf !== t?.art) { URL.revokeObjectURL(u.art.src); this.artOf = t?.art; u.art.hidden = !t?.art; if (t?.art) u.art.src = URL.createObjectURL(t.art); }
    renderList();
  }

  set(k, v) {
    this.ui.c[k].value = v;
    const n = this.n;
    if (k === 'low' || k === 'mid' || k === 'high') glide(n[k].gain, v < 0 ? v * 36 : v * 6);
    if (k === 'filter') { glide(n.hp.frequency, v > 0.02 ? 20 * 200 ** v : 10); glide(n.lp.frequency, v < -0.02 ? 20000 * 100 ** v : 20000); }
    if (k === 'volume') glide(n.vol.gain, v * v);
    if (k === 'tempo') { this.ease = false; this.easeAt = 0; this.setRate(1 + v / 100); }
  }
  flat() { for (const k of ['low', 'mid', 'high', 'filter']) this.set(k, 0); glide(this.send.gain, 0); }

  async load(track) {
    const token = ++this.token;
    this.padsOff(); this.stop(); const before = this.track; this.track = track; this.buffer = null; if (before && before !== track) { release(before); setTimeout(listenClosely, 2000); } this.loop = null; this.ease = false; this.pos = 0; this.loading = true;
    this.label();
    let buffer;
    try { await ready; await hydrate(track); buffer = await decode(track); } finally { if (token === this.token) this.loading = false; }
    if (token !== this.token) return false;
    const ch = [0, 1].map((c) => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).slice());
    this.node.port.postMessage({ load: ch }, ch.map((c) => c.buffer));
    this.shift = 0; this.aim = 0;
    this.buffer = { duration: buffer.duration }; this.cue = this.pos = this.entered = C.entry(track.info, enter()).drop;
    this.trim.gain.value = evenly(track.info); // even out loudness between tracks
    for (const k in CONTROLS) this.set(k, CONTROLS[k][3]);
    this.label();
    return true;
  }

  // Position in the track at time t, following tempo changes and loops.
  at(t = ctx.currentTime) {
    if (!this.playing) return this.pos;
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.t <= t) a = x;
    let p = a.p + Math.max(-0.1, t - a.t) * a.r; // a jump lands a few ms from now
    if (this.loop && p > this.loop.to) p = this.loop.from + (p - this.loop.from) % (this.loop.to - this.loop.from);
    return Math.min(p, this.buffer.duration);
  }

  play(when = ctx.currentTime + 0.03, pos = this.pos) {
    if (!this.buffer) return;
    const sr = ctx.sampleRate, l = this.loop; pos = Math.max(0, pos);
    this.voice = ++voices;
    this.node.port.postMessage({ play: { id: this.voice, start: Math.round(when * sr), pos: pos * sr, rate: this.rate, lock: this.lock, shift: this.lock ? 2 ** (this.shift / 12) : 1, loop: l && { from: l.from * sr, to: l.to * sr } } });
    this.anchors = [{ t: when, p: pos, r: this.rate }];
    this.playing = true;
    this.label();
  }
  ended() { this.voice = 0; this.padsOff(); this.slip = null; this.pos = this.cue; this.playing = false; this.loop = null; lastEnded = this; this.auto = true; this.label();
    if (auto && !mix && other(this).playing && other(this).track) setX(this === A ? 1 : 0); // don't leave the crossfader on a silent deck
  }
  stopAt(t) { this.node.port.postMessage({ stop: Math.round(t * ctx.sampleRate) }); }
  stop() { if (this.voice) this.stopAt(0); this.voice = 0; this.slip = null; this.playing = false; }
  pause() { this.pos = this.at(); this.stop(); this.label(); }
  seek(p) {
    p = clamp(p, 0, this.buffer.duration - 0.1); this.slip = null;
    if (this.loop && (p < this.loop.from || p > this.loop.to)) this.loop = null;
    this.pos = p;
    if (this.playing) this.play(ctx.currentTime + 0.02, p + 0.02 * this.rate); else this.label();
  }
  setRate(r) {
    this.rate = r; this.ui.c.tempo.value = (r - 1) * 100;
    if (!this.playing) return;
    const now = ctx.currentTime, t = Math.max(now + 0.03, this.anchors.at(-1).t + 0.001), p = this.at(t);
    this.node.port.postMessage({ rate: { at: Math.round(t * ctx.sampleRate), rate: r } });
    this.anchors = this.anchors.filter((x, i, all) => !all[i + 1] || all[i + 1].t > now);
    this.anchors.push({ t, p, r });
  }
  get bpm() { return this.track?.info && C.steady(this.track.info) ? this.track.info.bpm * this.rate : 0; }

  sync(o) {
    if (!this.bpm || !o.bpm) return say('Sync needs a track with a steady beat on both decks.', true);
    const r = C.matchRate(o.bpm, this.track.info);
    if (Math.abs(r - 1) > 0.08) return say('These tempos are too far apart to sync.', true);
    this.setRate(r); this.ease = false;
    if (!this.playing || !o.playing) return;
    const t = ctx.currentTime + 0.05, mine = this.at(t), his = o.at(t), P = 60 / this.track.info.bpm;
    const frac = (his - C.beatNear(o.track.info, his).time) * o.track.info.bpm / 60;
    let shift = C.beatNear(this.track.info, mine).time + frac * P - mine;
    shift -= Math.round(shift / P) * P;
    this.play(t, mine + shift);
  }
  setLoop(beats) {
    if (!this.hands()) return;
    const p = this.at();
    if (beats && !this.bpm) return say('Loops need a track with a steady beat.', true);
    if (beats) { const from = Math.max(0, C.beatNear(this.track.info, p).time); const to = Math.min(this.buffer.duration, from + beats * 60 / this.track.info.bpm); if (to - from < 0.02) return; this.loop = { beats, from, to }; } else this.loop = null;
    if (this.playing) this.play(ctx.currentTime + 0.02, p + 0.02 * this.rate); else this.label();
  }
}

const tracks = [], recent = [], queue = [], history = [], log = [];
const MOVES = SegueMoves(), Ear = SegueEar(), Brain = SegueBrain(C, MOVES, Ear), band = new SegueBand(ctx, master); band.open(ready);
let xf = 0, auto = false, mix = null, preparing = false, dragged = null, selected = null, view = 'all', sort = { by: null, dir: 1 };
const A = new Deck('A'), B = new Deck('B'), decks = [A, B];
const other = (d) => (d === A ? B : A);
const masterKnob = knob({ label: 'Master', min: 0, max: 1, def: 0.8, input: (v) => glide(master.gain, v * v * 1.25) });
$('top').append(masterKnob.el);
function setX(v) {
  xf = v; $('xf').value = v;
  const g = (x) => Math.sin(Math.min(1, 2 * x) * Math.PI / 2);
  glide(A.n.xf.gain, g(1 - v)); glide(B.n.xf.gain, g(v));
}
const main = () => { const p = decks.filter((d) => d.playing && d.track); return p.length === 2 ? (xf < 0.5 ? A : B) : p[0] ?? null; };

// ---------- library ----------
const HEAVY = ['low', 'full', 'high', 'onset'], VERSION = 9;
const LONGEST = 45 * 60; // seconds; a decoded hour takes over a gigabyte
const usable = (t) => t.info && !t.bad && t.info.duration <= LONGEST && (t.demo !== undefined || t.file || t.granted);
async function fileOf(t) { return t.file ?? t.handle.getFile(); }
const Alac = SegueAlac();
async function lossless(buf, to) { // Apple Lossless, which Chrome can't read itself
  const { rate, channels } = await work({ alac: buf }, [buf]), n = channels[0].length, b = new AudioBuffer({ length: n, numberOfChannels: channels.length, sampleRate: rate });
  channels.forEach((x, i) => b.copyToChannel(x, i));
  if (rate === to) return b;
  const o = new OfflineAudioContext(channels.length, Math.ceil(n * to / rate), to), s = o.createBufferSource();
  s.buffer = b; s.connect(o.destination); s.start();
  return o.startRendering();
}
async function decode(track, rate, buf) {
  const c = rate ? new OfflineAudioContext(1, 1, rate) : ctx;
  if (track.demo === undefined) {
    if (!buf) { const f = await fileOf(track); buf = await f.arrayBuffer(); }
    return Alac.open(buf) ? lossless(buf, c.sampleRate) : c.decodeAudioData(buf);
  }
  const sr = rate ?? ctx.sampleRate, [l, r] = await work({ demo: track.demo, sr }), b = c.createBuffer(2, l.length, sr);
  b.copyToChannel(l, 0); b.copyToChannel(r, 1);
  return b;
}
// Waveforms are big, so they stay in storage unless a deck needs them.
function persist(t, waves) {
  if (t.demo !== undefined || !tracks.includes(t)) return Promise.resolve(false);
  const info = { ...t.info }; for (const k of HEAVY) delete info[k];
  const row = { id: t.id, title: t.title, artist: t.artist, album: t.album, genre: t.genre, art: t.art, cues: t.cues, root: t.root, marks: t.marks, info, version: VERSION };
  const put = Store.put('tracks', { ...row, handle: t.handle }).then((ok) => ok || Store.put('tracks', row));
  if (!waves) return put;
  return Promise.all([put, Store.put('waves', Object.fromEntries(HEAVY.map((k) => [k, t.info[k]])), t.id)]).then((r) => { t.stored = r.every(Boolean); return t.stored; });
}
async function hydrate(t) { if (!t.info.full) { const w = await Store.get('waves', t.id); if (!w) { t.info = null; renderList(); scan(); throw new Error('Analysis is missing'); } Object.assign(t.info, w); } }
function release(t) { if (t.stored && !decks.some((d) => d.track === t)) for (const k of HEAVY) delete t.info?.[k]; }
// Analysis uses most of the processor cores, each with its own worker.
const LANES = clamp((navigator.hardwareConcurrency || 4) - 2, 1, 6);
const workerUrl = URL.createObjectURL(new Blob([`const C=(${DJCore.toString()})(),L=(${SegueAlac.toString()})(),V=(${SegueVoice.toString()})(),E=(${SegueEar.toString()})();
const hear=(x,heard)=>{let t=C.analyze(C.mono(x));if(heard)t=C.settle(t,heard);t.ear=E.listen(x,t,C.RATE);return C.turnings(t);};
onmessage=({data:{id,x,heard,demo,sr,alac,sing}})=>{try{const r=sing?V.hook(...sing):alac?L.decode(alac):x?hear(x,heard):C.demo(demo,sr);postMessage({id,r},alac?r.channels.map(c=>c.buffer):[])}catch(e){postMessage({id,e:e.message})}}`], { type: 'text/javascript' }));
// Analysis blocks a worker for a while, so the clock gets its own.
const clock = new Worker(URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),50)"], { type: 'text/javascript' })));
clock.onmessage = () => tick();
const jobs = new Map(); let jobId = 0;
const workers = Array.from({ length: LANES }, () => {
  const w = { it: new Worker(workerUrl), busy: 0 };
  w.it.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); w.busy--; data.e ? j.no(new Error(data.e)) : j.ok(data.r); };
  return w;
});
const work = (m, give = []) => new Promise((ok, no) => {
  const w = workers.reduce((a, b) => (b.busy < a.busy ? b : a));
  w.busy++; jobs.set(++jobId, { ok, no }); w.it.postMessage({ id: jobId, ...m }, give);
});

let scanning = false;
const waiting = () => tracks.filter((x) => !x.info && !x.bad && (x.demo !== undefined || x.file || x.granted));
function rank() {
  const r = tracks.filter((z) => z.info).sort((p, q) => p.info.energy - q.info.energy);
  r.forEach((z, i) => { z.level = r.length > 1 ? 1 + Math.round(9 * i / (r.length - 1)) : 5; });
}
async function scan() {
  if (scanning) return;
  scanning = true;
  const began = performance.now(); let done = 0;
  const lane = async (n) => {
    for (;;) {
      if (n > 1 && decks.some((d) => d.playing)) { if (!waiting().length) return; await new Promise((r) => setTimeout(r, 400)); continue; } // leave room for the music
      const todo = waiting(), t = todo.find((x) => !x.scanning);
      if (!t) return;
      const left = (performance.now() - began) / 60000 / Math.max(1, done) * todo.length;
      $('progress').textContent = `Analyzing, ${todo.length} left${done > 7 && left > 0.7 ? `, about ${Math.ceil(left)} min` : ''}`;
      t.scanning = true;
      try {
        let buf;
        if (t.demo === undefined) { const f = await fileOf(t); if (f.size > 600e6) throw new Error('too big'); buf = await f.arrayBuffer(); Object.assign(t, readTags(buf)); }
        const b = await decode(t, C.RATE, buf), x = Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice());
        const info = await work({ x }, x.map((c) => c.buffer));
        if (t.grid) { info.bpm = t.grid.bpm; info.confidence = Math.max(info.confidence, 3); C.setDown(info, t.grid.at); t.grid = undefined; }
        t.info = info; info.marks = t.marks; rank();
        if (tracks.includes(t)) { await persist(t, true); release(t); }
      } catch (e) { t.bad = e.message === 'protected' ? 'Protected' : true; }
      t.scanning = false; done++; renderList();
    }
  };
  await Promise.all(workers.map((_, n) => lane(n)));
  $('progress').textContent = '';
  scanning = false;
  if (waiting().length) scan(); else listenClosely(); // or files arrived at the last moment
}

// ---------- listening closely ----------
// Two small neural networks go over the library once more: one hears the beat and the bar, the other where somebody sings.
// Songs are playable before that, and everything works without them. They need a web server and the files in net/.
const MODELS = { beat: 'beat_this_small', voice: 'vocals.fp16' }, have = {}, LONG = 15 * 60;
const small = navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) || navigator.deviceMemory <= 4;
const wants = (kind) => have[kind] && (settings[`hear-${kind}`] ?? (kind === 'beat' && !small));
const unheard = (kind) => tracks.filter((t) => usable(t) && t.demo === undefined && t.info.duration <= LONG && !decks.some((d) => d.track === t) && (kind === 'beat' ? !t.info.heard && !t.info.manual : !t.info.voice && !t.info.deaf && t.info.ear));
function openEar(kind) {
  const w = new Worker('listen.js', { name: kind }), asked = new Map(); let n = 0, gone = null;
  const close = (e) => { gone = e; w.terminate(); for (const j of asked.values()) j.no(e); asked.clear(); };
  w.onmessage = ({ data }) => { const j = asked.get(data.id); asked.delete(data.id); data.e ? j?.no(new Error('model')) : j?.ok(data.r); }; w.onerror = () => close(new Error('model'));
  return { kind, close: () => close(new Error('closed')), ask: (...x) => new Promise((ok, no) => { if (gone) return no(gone); asked.set(++n, { ok, no }); w.postMessage({ id: n, x }, x.map((c) => c.buffer)); }) };
}
let ear = null, listening = false;
async function listenClosely() {
  if (listening || scanning) return;
  listening = true;
  for (const kind of ['beat', 'voice']) { // never both at once
    while (wants(kind)) {
      if (scanning) { await new Promise((r) => setTimeout(r, 400)); continue; }
      const todo = unheard(kind), t = queue.find((x) => todo.includes(x)) ?? todo[0]; // what plays next comes first
      if (!t) break;
      $('progress').textContent = `${kind === 'beat' ? 'Listening closely' : 'Listening for singing'}, ${todo.length} left`;
      const info = t.info; ear ??= openEar(kind);
      try { await (kind === 'beat' ? hearBeat : hearVoice)(t, ear); } catch (e) {
        if (e.message === 'model') have[kind] = false; if (['model', 'closed'].includes(e.message)) ear = null; else if (t.info === info) info[kind === 'beat' ? 'heard' : 'deaf'] = 'no'; // not this one, until the next visit
      }
    }
    ear?.close(); ear = null;
  }
  listening = false; if (!scanning) $('progress').textContent = '';
}
const calm = (t, info) => t.info === info && tracks.includes(t) && !decks.some((d) => d.track === t); // nobody touched it meanwhile
async function hearBeat(t, ear) {
  const info = t.info, SR = 22050; let b = await decode(t, SR);
  const cut = (from) => { const o = Math.floor(from * SR), x = C.mono(Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice(o, o + C.LISTEN * SR))); return { x, at: o / SR }; };
  const [first, second] = C.windows(b.duration).map(cut); b = null;
  const hear = async ({ x, at }) => { const r = await ear.ask(x); return { beats: r.beats.map((v) => v + at), downs: r.downs.map((v) => v + at) }; }, heard = [await hear(first)];
  const y = await decode(t, C.RATE), again = () => { const x = Array.from({ length: y.numberOfChannels }, (_, c) => y.getChannelData(c).slice()); return work({ x, heard }, x.map((c) => c.buffer)); };
  let fresh = await again(); if (!C.clear(fresh) && second) { heard.push(await hear(second)); fresh = await again(); }
  if (!calm(t, info) || info.manual) return;
  fresh.heard = 'yes'; fresh.marks = t.marks; t.info = fresh; rank(); await persist(t, true); release(t); renderList();
}
async function hearVoice(t, ear) {
  const info = t.info, SR = 44100, N = 4096, H = 1024, piece = 1024; // frames in one go, 24 seconds
  const b = await decode(t, SR), L = b.getChannelData(0), R = b.getChannelData(Math.min(1, b.numberOfChannels - 1)), share = []; let hop = H / SR;
  for (let o = 0; o + N <= L.length; o += piece * H) { const end = o + (piece - 1) * H + N, r = await ear.ask(L.slice(o, end), R.slice(o, end)); hop = r.hop; share.push(...r.share); if (!calm(t, info)) return; }
  info.voice = Ear.voice(info.ear, share, hop); C.cues(info); await persist(t, false); renderList();
}
for (const kind in MODELS) { const box = $(`hear${kind}`); box.onchange = () => { remember(`hear-${kind}`, box.checked); if (!box.checked && ear?.kind === kind) ear.close(); listenClosely(); }; }
if (/^https?:$/.test(location.protocol)) Promise.all(Object.entries(MODELS).map(async ([kind, file]) => { have[kind] = await fetch(`net/${file}.onnx`, { method: 'HEAD' }).then((r) => r.ok, () => false); const box = $(`hear${kind}`); box.parentElement.hidden = !have[kind]; box.checked = !!wants(kind); })).then(listenClosely);
const nameOf = (file) => { const name = file.replace(/\.\w+$/, ''), m = /^(?:\d+[.\s-]+)?(.+?) - (.+)$/.exec(name); return { title: m ? m[2] : name, artist: m ? m[1] : '' }; };
const addTrack = (t) => tracks.push({ cues: PADS.map(() => null), album: '', ...t });
const isAudio = (f) => f.type?.startsWith('audio/') || /\.(mp3|flac|m4a|aac|ogg|opus|wav)$/i.test(f.name);
function addFiles(items) { // files, or { file, handle, root }
  const ok = [...items].map((x) => (x.file ? x : { file: x })).filter((x) => isAudio(x.file));
  for (const x of ok) {
    const id = `${x.file.name}|${x.file.size}`, known = tracks.find((t) => t.id === id);
    if (known) { Object.assign(known, x); known.bad = false; if (known.info && x.handle) persist(known); } else addTrack({ id, ...nameOf(x.file.name), ...x });
  }
  if (!ok.length) say('No audio files found. Mixbandit plays MP3, FLAC, M4A, OGG, Opus and WAV.', true);
  renderList(); scan();
}
async function* walk(dir) { for await (const h of dir.values()) if (h.kind === 'directory') yield* walk(h); else if (isAudio({ name: h.name })) yield h; }
async function addDir(dir) {
  let root; const items = [];
  for (const r of roots) if (await r.handle.isSameEntry(dir).catch(() => false)) root = r;
  if (!root) { root = { id: `${dir.name}|${Date.now()}`, handle: dir }; roots.push(root); await Store.put('roots', root); }
  for await (const handle of walk(dir)) { try { items.push({ file: await handle.getFile(), handle, root: root.id }); } catch { /* unreadable */ } if (items.length % 25 === 0) $('progress').textContent = `Found ${items.length} files`; }
  $('progress').textContent = ''; addFiles(items);
}
async function pick(kind) {
  if (!window.showDirectoryPicker) return $(kind).click();
  try {
    if (kind === 'folder') return await addDir(await showDirectoryPicker({ id: 'music', startIn: 'music' }));
    const hs = await showOpenFilePicker({ id: 'music', startIn: 'music', multiple: true, types: [{ description: 'Audio', accept: { 'audio/*': ['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wav'] } }] });
    addFiles(await Promise.all(hs.map(async (handle) => ({ file: await handle.getFile(), handle }))));
  } catch (e) { if (e.name !== 'AbortError') $(kind).click(); }
}
const roots = [];
// Chrome forgets file access when the page closes; one click brings it back.
async function access(ask) {
  const ok = new Set(), get = async (h) => { try { return (ask ? await h.requestPermission({ mode: 'read' }) : await h.queryPermission({ mode: 'read' })) === 'granted'; } catch { return false; } };
  for (const r of roots) if (await get(r.handle)) ok.add(r.id);
  for (const t of tracks) if (t.handle && !t.file) t.granted = t.root ? ok.has(t.root) : await get(t.handle);
  renderList(); scan();
}
async function reconnect() { if (tracks.some((t) => t.handle && !t.file && !t.granted)) await access(true); else pick('folder'); }
async function restore() {
  if (!await Store.ready) return;
  roots.push(...(await Store.all('roots')).filter((r) => r.handle && !roots.some((x) => x.id === r.id)));
  const sound = (i) => i && Array.isArray(i.parts) && ['bpm', 'anchor', 'down', 'phrase', 'confidence', 'duration', 'fps', 'start', 'end', 'in', 'out', 'best', 'drop', 'outro', 'energy', 'loud'].every((k) => Number.isFinite(i[k]));
  for (const { version, ...t } of await Store.all('tracks')) {
    if (tracks.some((x) => x.id === t.id)) continue;
    const ok = version === VERSION && sound(t.info), name = nameOf(String(t.id).split('|')[0]);
    const flags = Object.fromEntries(['in', 'out'].filter((k) => Number.isFinite(t.marks?.[k])).map((k) => [k, t.marks[k]])); t.marks = Object.keys(flags).length ? flags : undefined; if (t.info) t.info.marks = t.marks;
    addTrack({ ...t, title: t.title || name.title, artist: t.artist || '', cues: PADS.map((_, i) => (Number.isFinite(t.cues?.[i]) ? t.cues[i] : null)), art: t.art instanceof Blob ? t.art : undefined, info: ok ? t.info : null, stored: ok, grid: !ok && t.info?.manual && t.info.bpm > 0 ? { bpm: t.info.bpm, at: t.info.anchor + t.info.down * 60 / t.info.bpm } : undefined }); // a beat grid fixed by hand outlives a new analysis
  }
  // What played last time goes to the back of the line.
  if (!recent.length) for (const id of Array.isArray(settings.lately) ? settings.lately : []) { const t = tracks.find((x) => x.id === id); if (t) recent.push(t); }
  rank(); renderList(); await access(false);
}
// Looks through the imported folders again: new files come in, missing ones go, the rest keep their analysis.
let refreshing = false;
async function refresh() {
  if (refreshing) return;
  if (!roots.length) return pick('folder');
  refreshing = true; $('refresh').disabled = true;
  try {
    await access(true); let fresh = 0, gone = 0, closed = 0;
    for (const r of [...roots]) {
      const found = new Set(), items = [];
      try {
        if (await r.handle.queryPermission({ mode: 'read' }) !== 'granted') { closed++; continue; }
        for await (const handle of walk(r.handle)) {
          let file; try { file = await handle.getFile(); } catch { continue; }
          const id = `${file.name}|${file.size}`, known = tracks.find((t) => t.id === id); found.add(id);
          if (!known) { items.push({ file, handle, root: r.id }); fresh++; } else if (!known.file) Object.assign(known, { file, handle });
          if (found.size % 25 === 0) $('progress').textContent = `Checked ${found.size} files`;
        }
      } catch { closed++; continue; } // the folder itself is gone or unplugged: leave its tracks alone
      for (const t of tracks.filter((x) => x.root === r.id && !found.has(x.id) && !decks.some((d) => d.track === x))) { drop(t); gone++; }
      if (items.length) addFiles(items);
    }
    $('progress').textContent = '';
    say(closed ? 'Some folders can’t be opened. Check that they still exist and allow access.' : fresh || gone ? `${fresh} new, ${gone} removed.` : 'Nothing new in your folders.', !!closed);
  } finally { refreshing = false; $('refresh').disabled = false; renderList(); scan(); }
}
function drop(t) { for (const l of [tracks, queue, recent]) while (l.includes(t)) l.splice(l.indexOf(t), 1); if (selected === t) selected = null; if (t.id) { Store.del('tracks', t.id); Store.del('waves', t.id); } }
// Empties the whole collection. Tracks on the decks keep playing, and the files on disk are never touched.
async function clearAll() {
  tracks.length = queue.length = recent.length = roots.length = 0; selected = null; $('adddemo').hidden = false; $('find').value = '';
  renderList();
  for (const s of ['tracks', 'waves', 'roots']) await Store.run(s, 'readwrite', (x) => x.clear()).catch(() => {});
  say('Collection cleared. Your files are still where they were.');
}
function remove(t) {
  if (!t) return;
  if (decks.some((d) => d.track === t)) return say('Take the track off the deck first.', true);
  drop(t); renderList();
}

const COLS = [['', 48], ['Title'], ['Artist'], ['BPM', 66, (t) => t.info?.bpm], ['Key', 56, (t) => t.info && parseInt(C.keyName(t.info.key) || 99, 10)], ['Energy', 82, (t) => t.level], ['Time', 60, (t) => t.info?.duration], ['', 150]];
document.querySelector('thead tr').append(...COLS.map(([name, w, get], i) => {
  const th = make('th', { textContent: name }); if (w) th.style.width = `${w}px`;
  if (name) th.onclick = () => { sort = { by: get ?? ((t) => (i === 1 ? t.title : t.artist).toLowerCase()), dir: sort.i === i ? -sort.dir : 1, i }; renderList(); };
  return th;
}));
function renderList() { if (!dirty) { dirty = true; requestAnimationFrame(drawList); } }
function drawList() {
  dirty = false;
  const q = $('find').value.toLowerCase(), cur = main();
  let rows = { all: tracks, queue, history }[view].filter((t) => `${t.artist} ${t.title}`.toLowerCase().includes(q));
  if (sort.by && view === 'all') rows = [...rows].sort((a, b) => { const x = sort.by(a) ?? Infinity, y = sort.by(b) ?? Infinity; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  for (const b of document.querySelectorAll('nav [data-view]')) { b.setAttribute('aria-pressed', b.dataset.view === view); b.lastChild.textContent = { all: tracks, queue, history }[b.dataset.view].length || ''; }
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = q ? 'No tracks match your search.' : { all: 'Drop audio files here, or import a folder. No music at hand? Add the demo tracks and press Automix.', queue: 'Automix plays queued tracks first. Add some from the collection.', history: 'Tracks you play show up here.' }[view];
  document.querySelector('table').hidden = !rows.length;
  // Only the visible rows exist, so big libraries stay fast.
  const box = document.querySelector('.scroll'), H = 28, first = Math.max(0, Math.floor(box.scrollTop / H) - 8), last = Math.min(rows.length, first + Math.ceil(box.clientHeight / H) + 18);
  const gap = (n) => { const tr = make('tr', { className: 'gap' }); tr.style.height = `${n * H}px`; return tr; };
  $('reconnect').hidden = !tracks.some((t) => !t.bad && t.demo === undefined && !t.file && !t.granted); $('remove').disabled = !selected; $('clear').disabled = !tracks.length; $('refresh').hidden = !roots.length;
  $('tracklist').hidden = view !== 'history' || !log.length;
  $('list').replaceChildren(gap(first), ...rows.slice(first, last).map((t) => {
    const td = (...x) => make('td', {}, ...x), i = t.info, qi = queue.indexOf(t);
    const btn = (text, title, fn) => { const b = make('button', { textContent: text, title, disabled: !usable(t) }); b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
    const tr = make('tr', { className: `${t === selected ? 'sel' : ''} ${t.bad || (i && !usable(t)) ? 'bad' : ''}`, draggable: !!usable(t) });
    const lvl = make('span', { className: 'bar', title: `${t.level} of 10` }, make('i')); lvl.firstChild.style.width = `${(t.level ?? 0) * 10}%`;
    const key = td(i ? C.keyName(i.key) : '');
    if (i?.key && cur?.track !== t && cur?.track?.info?.key && C.keyClash(cur.track.info.key, 1, i.key, 1) <= 1) { key.className = 'fit'; key.title = 'Mixes well with the current track'; }
    tr.append(td(...decks.filter((d) => d.track === t).map((d) => make('span', { className: `id ${d.name.toLowerCase()}`, textContent: d.name }))), td(t.title), td(t.artist),
      td(t.bad ? (t.bad === true ? 'Can’t read' : t.bad) : !i ? '…' : C.steady(i) ? i.bpm.toFixed(1) : 'Free'), key, td(...(t.level ? [lvl] : [])), td(i ? fmt(i.duration) : ''),
      td(btn('A', 'Load to deck A', () => loadTo(A, t)), btn('B', 'Load to deck B', () => loadTo(B, t)), btn(qi < 0 ? 'Queue' : `Queued ${qi + 1}`, qi < 0 ? 'Play next in Automix' : 'Remove from queue', () => { qi < 0 ? queue.push(t) : queue.splice(qi, 1); refreshNext(); renderList(); })));
    tr.onclick = () => { selected = t; renderList(); };
    tr.ondblclick = () => loadIdle(t);
    tr.ondragstart = (e) => { dragged = t; e.dataTransfer.setData('text/plain', t.title); };
    tr.ondragend = () => { dragged = null; };
    return tr;
  }), gap(rows.length - last));
}
const loadIdle = (t) => { const m = main(); loadTo(m ? other(m) : decks.find((d) => !d.track) ?? A, t); };
async function loadTo(d, t) {
  if (t.bad) return say(t.bad === 'Protected' ? `“${t.title}” is copy-protected and only plays in the app it came from.` : `Can’t read “${t.title}”.`, true);
  if (t.info?.duration > LONGEST) return say('Tracks over 45 minutes don’t fit on a deck.', true);
  if (!usable(t)) return say(t.info ? 'Reconnect your music first.' : 'Still analyzing this track.', true);
  if (mix) return say('Wait for the transition to finish.', true);
  if (d.playing) return say(`Deck ${d.name} is playing. Load the other deck instead.`, true);
  try { d.auto = false; await d.load(t); } catch { if (t.info) t.bad = true; say(`Can’t read “${t.title}”.`, true); renderList(); }
}

// ---------- automix ----------
// 'auto' leaves the decision to the DJ.
const maxPlay = () => ($('maxplay').value === 'auto' ? null : +$('maxplay').value || Infinity);
const beats = () => +$('beats').value || null;
const enter = () => $('enter').value;
// Which moves the listener lets the DJ use. Blends, a plain filter, echo and wash are always there.
const USES = { drops: (k, r) => k === 'double' || (r.mid && !r.star), effects: (k, r) => ['submerge', 'swell', 'tunnel', 'pump', 'flange', 'gateout', 'gatein', 'throws', 'wobble', 'crush', 'sizzle', 'chop'].includes(k), cuts: (k, r) => r.type === 'cut' || k === 'loop', live: (k, r) => !!(r.star || r.drums || r.band) || k === 'bridge', words: (k, r) => !!r.words };
const banned = () => [...Object.keys(MOVES), 'double', 'loop', 'bridge'].filter((k) => Object.entries(USES).some(([u, has]) => !$(`use-${u}`).checked && has(k, MOVES[k] ?? {})));
const longest = () => +$('longest').value || null;
const coming = (i) => ({ ...C.entry(i, enter()), own: $('own').checked }); // a track as the next one in
const choices = () => ({ ban: banned(), longest: longest() });
// Journey builds up, peaks and breathes, over and over.
const wanted = () => +$('energy').value || [4, 5, 6, 7, 8, 9, 8, 6][log.length % 8];
function setAuto(on) { auto = on; $('auto').setAttribute('aria-pressed', on); }
// Taking over the decks switches Automix off.
function manual() { band.stop(); if (mix) endMix(false); if (auto) { setAuto(false); say('You have the decks. Automix is off.'); } }
function grabbed(d, k) { mix?.free.add(d.name + k); if (k === 'tempo' && mix) manual(); }

// Pairs the listener never wants to hear together, in either order.
const pairOf = (a, b) => [a.id ?? a.title, b.id ?? b.title].sort().join('\n'), apart = new Set(Array.isArray(settings.never) ? settings.never : []);
const partners = (cur) => { const all = tracks.filter(usable), ok = cur ? all.filter((t) => t === cur || !apart.has(pairOf(cur, t))) : all; return ok.some((t) => t !== cur) ? ok : all; }; // rather a bad pair than silence

// ---------- votes ----------
// A like or dislike belongs to the mix that just ended, with everything the judge knew about it. Votes stay on this computer.
const Taste = SegueTaste(); let votes = [], taste = null, lastMix = null;
const relearn = () => { taste = Taste.learn(votes); };
Store.ready.then(async () => { votes = await Store.all('votes'); relearn(); });
function showVote() {
  const v = lastMix?.vote; $('vote').hidden = !lastMix; if (!lastMix) return;
  $('like').setAttribute('aria-pressed', v?.like === 1); $('dislike').setAttribute('aria-pressed', v?.like === 0 && v.count === 1); $('reason').hidden = !(v?.like === 0 && v.count === 1); $('reason').value = v?.reason ?? '';
  $('never').setAttribute('aria-pressed', apart.has(pairOf(lastMix.from, lastMix.to)));
  $('apartnote').hidden = !apart.size; $('apartnote').firstChild.textContent = `${apart.size} ${apart.size === 1 ? 'pair is' : 'pairs are'} kept apart.`;
}
function vote(like, count = 1, reason = '') {
  if (!lastMix) return; const m = lastMix, v = m.vote;
  if (v && v.like === like && v.count === count && v.reason === reason) { votes.splice(votes.indexOf(v), 1); m.vote = null; Store.del('votes', v.at); } // the same button again takes it back
  else { if (!v) votes.push((m.vote = { at: Math.max(Date.now(), (votes.at(-1)?.at ?? 0) + 1), from: m.from.id ?? m.from.title, to: m.to.id ?? m.to.title, move: m.kind, planner: m.planner, parts: m.parts })); Object.assign(m.vote, { like, count, reason }); Store.put('votes', m.vote); }
  relearn(); showVote();
}
$('like').onclick = () => vote(1); $('dislike').onclick = () => vote(0, 1, lastMix?.vote?.like === 0 ? lastMix.vote.reason : ''); $('reason').onchange = () => vote(0, 1, $('reason').value);
$('never').onclick = () => { const k = pairOf(lastMix.from, lastMix.to); apart.has(k) ? apart.delete(k) : apart.add(k); remember('never', [...apart]); showVote(); };
$('together').onclick = () => { apart.clear(); remember('never', []); showVote(); $('apartnote').hidden = true; };
$('apartnote').hidden = !apart.size; $('apartnote').firstChild.textContent = `${apart.size} ${apart.size === 1 ? 'pair is' : 'pairs are'} kept apart.`;

function refreshNext() { const m = main(); if (auto && !mix && m && queue.length) { const o = other(m); if (o.auto && o.track !== queue[0]) prepare(o); } }
async function prepare(d) {
  if (preparing) return;
  const cur = other(d); preparing = true;
  const best = queue.length ? null : await draft(cur, cur.lock && d.lock).catch(() => null);
  const t = queue.shift() ?? best?.song ?? C.pickNext(partners(cur.track), cur.track, cur.rate, recent, wanted(), cur.lock && d.lock, Math.random) ?? (cur.track && usable(cur.track) ? cur.track : null); // a library of one repeats
  if (!t) { preparing = false; return; }
  try { if (await d.load(t)) { d.auto = true; if (best && best.song === t && cur.track?.info === best.from) plan = { key: null, a: best.from, to: t, chance: best.chance }; drafted = best && best.song === t ? t : null; } } catch { if (t.info) t.bad = true; say(`Can’t read “${t.title}”. Picking another track.`, true); }
  preparing = false; renderList();
}
// Drafts whole mixes with the best few songs and keeps the one the judge likes: song, exit, entry and move together.
let ears = null, drafted = null;
async function draft(cur, lock) {
  const a = cur.track?.info; if (!a?.full || !cur.playing) return null;
  if (!ears || ears.size !== tracks.length) { ears = C.earshot(tracks); ears.size = tracks.length; }
  const clash = (t) => 1.8 * Math.max(0, ears(a, t.info) - 0.5) + 0.6 * C.strangers(cur.track.genre, t.genre); // as the judge counts them
  const songs = C.pickNext(partners(cur.track), cur.track, cur.rate, recent, wanted(), lock, 'list', clash); if (!songs || songs.length < 2) return null;
  await Promise.all(songs.map((t) => hydrate(t).catch(() => null)));
  const list = songs.filter((t) => t.info?.full).map((t) => ({ t, b: coming(t.info), level: t.level, apart: ears(a, t.info), genre: C.strangers(cur.track.genre, t.genre) }));
  const best = Brain.choose(list, { a: tuned(cur), entered: cur.entered, aRate: cur.rate, lock, levelA: cur.track.level, energy: wanted(), style: $('style').value, band: $('band').value, maxPlay: maxPlay(), beats: beats(), recent: kinds, lately: players, ...choices() }, { taste: taste ?? undefined });
  for (const t of songs) if (t !== best?.song) release(t); // waveforms are big
  return best && { ...best, from: a };
}
function played(t) { history.unshift(t); log.push({ t, at: Date.now() }); recent.push(t); while (recent.length > C.restFor(tracks.length)) recent.shift(); remember('lately', recent.map((x) => x.id).filter(Boolean)); }
// The next move, decided as soon as both tracks are known and kept until something changes.
const tuned = (d) => { const i = d.track?.info; return d.shift && i?.key ? { ...i, key: { ...i.key, root: (i.key.root + d.shift + 12) % 12 } } : i; }; // the track in the key it is playing in
let plan = null, wish = null, lastTouch = null;
const kinds = [], players = []; // what was played lately, and who sat in
function move(d = main(), soon = false) {
  const o = d && other(d), a = d?.track?.info;
  if (!a || !d.buffer) return null;
  const b = o.buffer && !o.playing && o.track?.info?.onset ? coming(o.track.info) : null, choice = choices();
  const key = [d.voice && d.track.title, d.entered, b && o.track.title, a.bpm, b?.bpm, d.rate.toFixed(2), d.lock, o.lock, $('maxplay').value, $('beats').value, enter(), $('energy').value, $('style').value, $('band').value, kinds.length, wish, soon, choice.ban, choice.longest, $('own').checked, a.marks?.out, b?.marks?.in].join('|');
  if (plan?.key === key && plan.a === a) return plan;
  const chance = plan?.a === a && plan.to === (b && o.track) ? plan.chance : [Math.random(), Math.random(), Math.random()];
  const base = { entered: d.entered, aRate: d.rate, energy: wanted(), maxPlay: maxPlay(), beats: beats(), chance };
  const m = b ? Brain.nextMove({ ...base, a: tuned(d), b, lock: d.lock && o.lock, levelA: d.track.level, levelB: o.track.level, style: $('style').value, band: $('band').value, lately: players, recent: kinds, now: soon, wish, ...choice }) : { kind: null, leave: Brain.leave(a, { ...base, level: d.track.level, wiggle: chance[0] * 2 - 1, beats: beats() ?? 32 }).at };
  return (plan = { ...m, key, a, to: b && o.track, chance });
}
const leaveAt = (d) => move(d)?.leave ?? Infinity;

// Finds the words worth repeating before the old track leaves, on a worker, well ahead of time.
let hook = null;
async function findHook(d, w) {
  const t = d.track, i = t.info, bar = 240 / i.bpm, key = `${d.voice}|${t.title}|${w.leave.toFixed(1)}`;
  if (hook?.key === key || !d.bpm) return;
  const mine = hook = { key, track: t, clip: null }, end = C.downbeatAfter(i, w.leave - 0.1), from = C.downbeatAfter(i, Math.max(i.in, end - 11 * bar) - 0.1), sr = ctx.sampleRate;
  if (end - from < 6 * bar) return;
  const [l, r] = await d.slice(from, end + 0.1), got = await work({ sing: [l, r, sr, bar * sr, bar * sr] }, [l.buffer, r.buffer]).catch(() => null);
  if (got && got.share > 0.12) mine.clip = got.clip;
}
// Fits the words to the speed and key the old track is playing in.
async function singAlong(m, clip, rate, shift) {
  const sr = ctx.sampleRate, n = Math.ceil(clip.length / rate) + 200, o = new OfflineAudioContext(2, n, sr);
  await o.audioWorklet.addModule(playerUrl);
  const node = new AudioWorkletNode(o, 'segue', { numberOfInputs: 0, outputChannelCount: [2] }); node.connect(o.destination);
  node.port.postMessage({ load: [clip, clip] }); node.port.postMessage({ play: { id: 1, start: 0, pos: 0, rate, lock: true, shift: 2 ** (shift / 12), loop: null } });
  const b = await o.startRendering();
  if (mix === m) m.words = band.play(Brain.chant(m, b), { gain: 1 });
}
function beginMix(from, to, soon) {
  const own = to.track.info, a = tuned(from), b = coming(own), now = ctx.currentTime, aPos = from.at(now);
  const m = { ...move(from, soon) }; if (m.kind === 'hook' && !(hook?.track === from.track && hook.clip && from.lock)) m.kind = 'blend'; if (soon) { m.now = true; m.leave = aPos; }
  const p = Brain.planMove(m, { a, aPos, aRate: from.rate, b, now, lock: from.lock && to.lock, shiftA: from.shift });
  band.stop(); from.ease = false; from.aim = 0;
  to.shift = m.shift ?? 0;
  // Ride the gain, so the new track comes out as loud as the old one goes in.
  const even = evenly(own), ride = clamp(Math.sqrt((C.levelAt(a, aPos - 6) || 1) / (C.levelAt(own, p.bPos + p.dur * p.bRate) || 1)), 0.75, 1.3);
  to.trim.gain.cancelScheduledValues(now); to.trim.gain.setValueAtTime(even * ride, now); to.trim.gain.setTargetAtTime(even, p.when + p.dur + 4, 6);
  to.padsOff(); to.flat(); to.setRate(p.bRate);
  from.delay.delayTime.value = from.bpm ? 45 / from.bpm : 0.375;
  if (['blend', 'filter', 'double'].includes(p.kind) || MOVES[p.kind]?.type === 'fade') to.set('low', p.kind === 'chop' ? 0 : -1);
  to.play(p.bStart, p.bPos); to.entered = p.bPos;
  if (p.kind === 'echo' || MOVES[p.kind]?.type === 'cut') from.stopAt(p.bStart);
  for (const h of p.hand ?? []) from.hand(h.type, h.at, h.len, h.slice); // cut exactly on the drop
  const far = ears?.(a, own) ?? 0.5, parts = Brain.judge({ a, b, aPos, now, m, p, apart: far, genre: C.strangers(from.track.genre, to.track.genre), off: Math.abs((to.track.level ?? 5) - wanted()) }).parts;
  lastMix = null; showVote();
  kinds.push(p.kind); if (m.player) players.push(m.player);
  mix = { ...p, parts, planner: drafted === to.track ? 'judge' : 'simple', from, to, x0: from === A ? 0 : 1, free: new Set(), step: 0, volume: from.ui.c.volume.value };
  if (MOVES[p.kind]?.gate) cutUp(mix, MOVES[p.kind].gate);
  if (p.kind === 'hook') singAlong(mix, hook.clip, from.rate, from.shift).catch(() => {});
  mix.part = band.play(Brain.score(p, m, b.key && { ...b.key, root: (b.key.root + to.shift + 12) % 12 }));
}
// Beat-exact gates for the chop and the pump.
function cutUp({ from, to, times, solo }, kind) {
  const a = from.n.gate.gain, b = to.n.gate.gain;
  if (kind === 'pump') { for (let k = 0; k < solo; k++) { const deep = 1 - 0.85 * (k / solo); a.setTargetAtTime(deep * 0.35, times[k], 0.004); a.setTargetAtTime(1 - 0.5 * (k / solo) ** 2, times[k] + (times[k + 1] - times[k]) * 0.3, 0.07); } return; }
  if (kind === 'gap') { a.setTargetAtTime(0, times[solo - 1], 0.003); return; }
  if (kind === 'out' || kind === 'in') { // chopped into sixteenths, deeper and deeper on the way out, shallower on the way in
    const g = kind === 'out' ? a : b; for (let k = 0; k < solo; k++) { const u = k / solo, deep = kind === 'out' ? clamp((u - 0.2) / 0.4, 0, 1) : clamp(1 - u / 0.5, 0, 1); if (deep > 0) for (let q = 0; q < 4; q++) g.setTargetAtTime(q % 2 ? 1 - deep * 0.95 : 1, times[k] + (times[k + 1] - times[k]) * q / 4, 0.004); else g.setTargetAtTime(1, times[k], 0.004); }
    return;
  }
  for (let k = 0, was = null; k < solo; k++) { // first a taste, then half and half, then mostly the new one
    const part = k / solo, fresh = part < 0.375 ? k % 4 === 3 : part < 0.75 ? k % 4 > 1 : k % 4 > 0;
    if (fresh !== was) { a.setTargetAtTime(fresh ? 0 : 1, times[k], 0.003); b.setTargetAtTime(fresh ? 1 : 0, times[k], 0.003); was = fresh; }
  }
  b.setTargetAtTime(1, times[solo], 0.003);
}
const effects = (d, { send = 0, wash = 0, jet = 0, crush = 0, wob = 0 } = {}) => {
  glide(d.send.gain, send); glide(d.wash.gain, wash); glide(d.jet.gain, jet); glide(d.crush.gain, 0.8 * crush); glide(d.n.dry.gain, 1 - crush);
  glide(d.n.wob.frequency, 20000 * 0.065 ** wob); d.wave.frequency.value = d.bpm ? d.bpm / 30 : 4; glide(d.sway.gain, 1100 * wob);
};
const openGate = (d) => { d.n.gate.gain.cancelScheduledValues(ctx.currentTime); glide(d.n.gate.gain, 1); effects(d); };
function driveMix() {
  const m = mix, now = evenTime(), p = (now - m.when) / m.dur;
  if (m.loop) for (let next; (next = m.loop.steps[m.step]) && m.times[next[0]] - now < 0.09; m.step++) { // the loop gets shorter and shorter
    m.from.loop = { beats: 0, from: m.loop.from, to: m.loop.from + next[1] * m.loop.P }; m.from.play(m.times[next[0]], m.loop.from); m.from.stopAt(m.when + m.dur);
  }
  if (p < 0) return;
  if (p >= 1) return endMix(true);
  const s = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const put = (d, k, v) => { if (!m.free.has(d.name + k)) d.set(k, v); };
  const slide = (v) => { if (!m.free.has('xf')) setX(m.x0 ? 1 - v : v); };
  if (m.kind === 'echo') { glide(m.from.send.gain, 0.8 * s(p * 1.5)); put(m.from, 'low', -0.6 * s(p)); put(m.from, 'filter', 0.32 * s(p)); slide(0.5 * s(p)); return; }
  if (m.kind === 'wash') {
    // Full level until the new track lands on its drop; then only the room is left of the old one.
    glide(m.from.wash.gain, 1.1 * s(p / 0.4)); put(m.from, 'low', -0.7 * s((p - 0.15) / 0.4)); put(m.from, 'filter', 0.35 * s(p / 0.6)); put(m.from, 'volume', m.volume * (1 - s((p - 0.4) / 0.42))); slide(0.5 * s(p / 0.3) + 0.5 * s((p - 0.8) / 0.2)); return;
  }
  if (m.synced && (m.from.track.info.drifts || m.to.track.info.drifts) && m.from.playing && m.to.playing && now > m.bStart && now > (m.check ?? 0)) follow(m, now);
  if (MOVES[m.kind] || ['blend', 'filter', 'double'].includes(m.kind)) {
    const h = Brain.hands(m, p); slide(h.x);
    for (const k of ['low', 'mid', 'high', 'filter']) { put(m.from, k, h.from[k]); if (MOVES[m.kind]?.type !== 'cut') put(m.to, k, h.to[k]); }
    return effects(m.from, h);
  }
  if (m.kind === 'loop') { put(m.from, 'filter', 0.62 * s((p - 0.35) / 0.65)); put(m.from, 'low', -s((p - 0.6) / 0.2)); glide(m.from.send.gain, 0.6 * s((p - 0.85) / 0.15)); slide(0.5 * s(p)); return; }
  if (m.kind === 'bridge') { // hand the floor to the drums
    const q = clamp((now - m.when) / (m.times[12] - m.when), 0, 1);
    put(m.from, 'low', -0.7 * s((q - 0.3) / 0.4)); put(m.from, 'filter', 0.5 * s(q)); put(m.from, 'volume', m.volume * (1 - s((q - 0.3) / 0.7))); glide(m.from.send.gain, q > 0.6 && q < 1 ? 0.6 : 0);
    if (q >= 1 && m.from.playing) m.from.pause();
    slide(0.5 * s(p)); return;
  }
}
// Live drummers wander. Keep the new track on their beat with tiny speed changes, like a hand on the platter.
function follow(m, now) {
  const f = (d) => { const i = d.track.info, p = d.at(now); return (p - C.beatNear(i, p).time) * i.bpm / 60; };
  let off = f(m.from) - f(m.to); off -= Math.round(off); m.check = now + 0.6;
  if (Math.abs(off) < 0.25) m.to.setRate(clamp(m.bRate + clamp(off * 0.06, -0.012, 0.012), m.bRate * 0.98, m.bRate * 1.02));
}
function endMix(finished) {
  const { from, to, x0, bStart, kind, volume, hold, part, words, parts, planner } = mix; mix = null; openGate(from); openGate(to);
  if (!finished) {
    band.stop(part); if (words) band.stop(words);
    if ((['echo', 'loop', 'bridge'].includes(kind) || MOVES[kind]?.type === 'cut') && from.playing) { from.loop = null; from.seek(from.at()); } // drop whatever was scheduled
    from.flat(); to.flat(); from.set('volume', volume); to.set('volume', 1); glide(from.wash.gain, 0);
    if (ctx.currentTime < bStart) { if (from.playing) { to.stop(); to.label(); } else { to.play(); setX(x0 ? 0 : 1); } }
    return;
  }
  to.set('low', 0); to.set('mid', 0); to.set('high', 0); to.set('filter', 0); to.set('volume', 1); glide(from.wash.gain, 0); setX(x0 ? 0 : 1);
  from.stop(); from.loop = null; from.auto = true; glide(from.send.gain, 0); played(to.track); from.label();
  to.easeAt = ctx.currentTime + hold; // keep the tempo while the band is still playing
  lastMix = { from: from.track, to: to.track, kind, parts, planner, at: performance.now(), vote: null }; showVote();
  if (auto) prepare(from);
}
// Two tempos meet in the middle: before the mix the old track slowly moves half way, so neither is stretched much.
function meet(d, o) {
  if (ticks % 4 || !plan?.synced || !d.bpm || !o.bpm || d.easeAt || leaveAt(d) - d.at() > 26 || leaveAt(d) - d.at() < 2.5) return;
  if (!d.aim) { const r = C.matchRate(d.track.info.bpm, o.track.info); d.aim = Math.abs(r - 1) < 0.08 ? 1 / Math.sqrt(r) : d.rate; }
  d.ease = false; const e = d.aim - d.rate; if (Math.abs(e) > 0.0004) d.setRate(d.rate + Math.sign(e) * Math.min(Math.abs(e), 0.0008));
}
// Between mixes: a riser into the next drop, or some percussion where the track sounds thin.
function touchUp(d) {
  if (lastTouch?.voice !== d.voice) lastTouch = { voice: d.voice, list: Brain.touches(d.track.info, d.at(), leaveAt(d), $('style').value, plan?.chance[2] ?? 0.5, { level: $('band').value, lately: players, tuned: d.lock }) };
  const t = lastTouch.list[0], pos = d.at(), P = d.bpm ? 60 / d.track.info.bpm : 0;
  if (!t || !P || pos < t.at - 0.4) return;
  lastTouch.list.shift(); if (pos > t.at + 0.05) return;
  const now = ctx.currentTime, voice = d.voice, times = Array.from({ length: t.beats + 1 }, (_, k) => now + (t.at + k * P - pos) / d.rate), end = times[t.beats];
  if (t.kind === 'stutter') return d.hand('stutter', times[0], end - times[0], P / d.rate / 4);
  if (t.player) players.push(t.player);
  band.play(Brain.touchNotes(t, times, d.track.info, d.shift, Math.floor(t.at * 7)), { check: () => d.voice === voice, gain: 0.7 });
}

let ticks = 0, lastEnded = null;
function tick() {
  ticks++;
  for (const d of decks) if (d.ease && d.playing && ticks % 4 === 0) { // drift back to the original tempo
    const e = 1 - d.rate; d.setRate(Math.abs(e) < 0.0005 ? 1 : d.rate + Math.sign(e) * 0.0005); d.ease = d.rate !== 1;
  }
  band.tick();
  for (const d of decks) if (d.easeAt && ctx.currentTime > d.easeAt) { d.easeAt = 0; if (d.playing && !mix) d.ease = true; }
  if (mix) driveMix();
  if (!auto || mix || preparing) return;
  const d = main();
  if (!d) { // a track ran out before the next one was in
    if (decks.some((x) => x.loading)) return;
    const next = decks.find((x) => x.buffer && x.auto && x !== lastEnded) ?? decks.find((x) => x.buffer && x !== lastEnded);
    if (!next) return void prepare(lastEnded ? other(lastEnded) : A);
    next.flat(); setX(next === A ? 0 : 1); next.play(); played(next.track);
    return;
  }
  if (!d.track?.info || !d.buffer) return;
  const o = other(d);
  if (o.loading) return; // someone is loading it by hand
  if (!o.buffer || (o.track === d.track && !o.auto)) return void prepare(o);
  if (!d.loop && !d.slip) { touchUp(d); meet(d, o); const w = move(d); if (w?.kind === 'hook') findHook(d, w); }
  if (!d.loop && !d.slip && !o.playing && d.at() >= leaveAt(d) - 2 * d.rate) beginMix(d, o);
}
async function startAuto() {
  await ctx.resume();
  if (auto) return setAuto(false);
  if (!tracks.some(usable)) return say(tracks.some((t) => t.info) ? 'Reconnect your music first.' : tracks.length ? 'Still analyzing the first track. Try again in a moment.' : 'Import some music first, or add the demo tracks.', true);
  setAuto(true);
  let d = main();
  if (!d) {
    d = decks.find((x) => x.buffer) ?? A;
    if (!d.buffer) await prepare(d);
    if (!d.buffer) return setAuto(false);
    setX(d === A ? 0 : 1); d.play(); played(d.track);
  }
  else if (!mix) setX(d === A ? 0 : 1);
  navigator.wakeLock?.request('screen').catch(() => {});
}
function mixNow() { const d = main(); if (d && !mix && other(d).buffer && !other(d).playing) { if (lastMix && !lastMix.vote && performance.now() - lastMix.at < 20000) vote(0, 0.5, 'skipped'); // sent away at once: half a dislike
    if (d.loop) d.setLoop(0); beginMix(d, other(d), true); } }

$('auto').onclick = startAuto; $('mixnow').onclick = mixNow;
$('xf').oninput = (e) => { mix?.free.add('xf'); setX(+e.target.value); };
$('energy').onchange = () => { const m = main(); if (auto && !mix && m && other(m).auto && !queue.length) prepare(other(m)); };
$('addfiles').onclick = () => pick('files'); $('addfolder').onclick = () => pick('folder');
$('reconnect').onclick = reconnect; $('remove').onclick = () => remove(selected); $('rec').onclick = toggleRec;
$('tracklist').onclick = () => {
  const zero = rec.at && log.some((x) => x.at >= rec.at) ? rec.at : log[0].at;
  save(new Blob([log.filter((x) => x.at >= zero || x === log[0]).map((x) => `${fmt(Math.max(0, x.at - zero) / 1000)}  ${x.t.artist ? x.t.artist + ' - ' : ''}${x.t.title}`).join('\n') + '\n'], { type: 'text/plain' }), `Mixbandit ${stamp(zero)} tracklist.txt`);
};
// Three ways to listen. Each sets a few things at once; changing one of them by hand leaves the modes.
const MODE = { listen: { maxplay: '0', style: 'clean', band: 'off', enter: 'start' }, party: { maxplay: 'auto', style: 'club', band: 'auto', enter: 'best' }, show: { maxplay: 'auto', style: 'wild', band: 'more', enter: 'best' } };
const showMode = () => { for (const b of $('modes').children) b.setAttribute('aria-pressed', Object.entries(MODE[b.dataset.mode]).every(([k, v]) => $(k).value === v)); };
for (const b of $('modes').children) b.onclick = () => { for (const [k, v] of Object.entries(MODE[b.dataset.mode])) { $(k).value = v; $(k).dispatchEvent(new Event('change')); } };
for (const id of [...Object.keys(USES).map((u) => `use-${u}`), 'own']) { if (settings[id] !== undefined) $(id).checked = settings[id]; $(id).addEventListener('change', () => remember(id, $(id).checked)); }
$('notthis').onclick = () => { const m = main(), o = m && other(m); if (!auto || mix || preparing || !o?.track || o.playing) return; recent.push(o.track); if (queue[0] === o.track) queue.shift(); prepare(o); };
for (const id of ['beats', 'maxplay', 'enter', 'energy', 'style', 'band', 'longest']) { if (settings[id]) $(id).value = settings[id]; $(id).addEventListener('change', () => { remember(id, $(id).value); showMode(); }); }
showMode();
document.querySelector('.scroll').addEventListener('scroll', renderList, { passive: true }); addEventListener('resize', renderList);
// Headphone settings
$('refresh').onclick = refresh;
$('clear').onclick = () => { $('clearnote').textContent = `This removes ${tracks.length === 1 ? 'the one track' : `all ${tracks.length} tracks`} from Mixbandit, with hot cues, grid fixes and analysis. Your music files stay where they are.`; $('clearbox').showModal(); };
$('clearbox').onclose = () => { if ($('clearbox').returnValue === 'clear') clearAll(); $('clearbox').returnValue = ''; };
$('djbtn').onclick = () => $('dj').showModal();
$('audiobtn').onclick = () => $('audio').showModal();
async function listOutputs() {
  const list = (await navigator.mediaDevices?.enumerateDevices() ?? []).filter((d) => d.kind === 'audiooutput' && d.deviceId && d.label);
  $('output').replaceChildren(make('option', { value: 'off', textContent: 'Off' }), make('option', { value: 'split', textContent: 'Split cable: cue left, master right' }), ...list.map((d) => make('option', { value: d.deviceId, textContent: d.label })));
  $('output').value = phones.out; $('findout').hidden = list.length > 0; $('findnote').hidden = list.length > 0;
}
$('findout').onclick = async () => { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch { say('Without that permission Chrome won’t list your outputs. The split cable option still works.', true); } listOutputs(); };
$('output').onchange = async () => { await setPhones($('output').value); $('output').value = phones.out; };
$('cuelevel').oninput = (e) => glide(phones.sum.gain, +e.target.value); $('cuemix').oninput = (e) => { glide(phones.mix.gain, +e.target.value); glide(phones.cue.gain, 1 - e.target.value); };
listOutputs();
for (const id of ['files', 'folder']) $(id).onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('adddemo').onclick = () => { C.DEMOS.forEach((d, i) => addTrack({ title: d.name, artist: 'Mixbandit demo', demo: i })); $('adddemo').hidden = true; renderList(); scan(); };
$('find').oninput = renderList;
document.querySelectorAll('nav [data-view]').forEach((b) => { b.onclick = () => { view = b.dataset.view; renderList(); }; });
addEventListener('dragover', (e) => { if (!dragged) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); if (dragged) return;
  const files = [...e.dataTransfer.files], items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
  if (!items[0]?.getAsFileSystemHandle) return addFiles(files);
  Promise.all(items.map((i) => i.getAsFileSystemHandle())).then(async (hs) => {
    const loose = []; for (const h of hs) if (h.kind === 'directory') await addDir(h); else loose.push({ file: await h.getFile(), handle: h });
    if (loose.length) addFiles(loose);
  }).catch(() => addFiles(files));
});
addEventListener('beforeunload', (e) => { if (main() || rec.on) e.preventDefault(); });
const padKey = (e) => { const i = '12347890'.indexOf(e.key); return i < 0 ? null : [i < 4 ? A : B, i % 4]; };
addEventListener('keyup', (e) => { const p = padKey(e); if (p) p[0].padUp(p[1]); });
addEventListener('blur', () => decks.forEach((d) => d.padsOff()));
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || $('audio').open || $('dj').open || $('clearbox').open || e.target.matches?.('input[type=search],select')) return;
  const pad = padKey(e); if (pad) return pad[0].padDown(pad[1], false);
  const f = { q: () => A.cueKey(), w: () => A.toggle(), e: () => A.syncKey(), i: () => B.cueKey(), o: () => B.toggle(), p: () => B.syncKey(), m: mixNow, Delete: () => selected && remove(selected), Enter: () => selected && !e.target.matches?.('button') && loadIdle(selected) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (f) f();
});

// ---------- drawing ----------
// The audio clock moves in steps as deep as its buffer. For the eye and for the hands on the mixer this one runs evenly.
let clockLead = null;
function evenTime() {
  const p = performance.now() / 1000, c = ctx.currentTime; if (ctx.state !== 'running') { clockLead = null; return c; }
  const lead = c - p; clockLead = clockLead === null || Math.abs(lead - clockLead) > 0.4 ? lead : clockLead + (lead - clockLead) * 0.03;
  return p + clockLead;
}
const write = (el, text) => { if (el.textContent !== text) el.textContent = text; }; // untouched text costs nothing
// The scrolling waveform comes from ready-made strips, each drawn once.
const STRIP = 1024;
function strips(d, t, w, half, from, to, X, px, mid) {
  const per = w / SPAN, key = `${w}|${half}`; if (d.stripsOf !== t || d.stripsKey !== key) { d.stripsOf = t; d.stripsKey = key; d.strips = new Map(); }
  const g = $('waves').getContext('2d'), sec = STRIP / per, first = Math.max(0, Math.floor(from / sec)), last = Math.min(Math.ceil(t.duration / sec) - 1, Math.floor(to / sec));
  for (let k = first; k <= last; k++) {
    let c = d.strips.get(k);
    if (!c) { c = make('canvas', { width: STRIP, height: half * 2 }); const q = c.getContext('2d'); for (let x = 0; x < STRIP; x++) { const i = Math.floor((k * sec + x / per) * t.fps); if (i < t.full.length) column(q, d, t, i, i + 1, x, half, half); } d.strips.set(k, c); if (d.strips.size > 12) d.strips.delete(d.strips.keys().next().value); }
    g.drawImage(c, X(k * sec), mid - half, sec * px + 0.5, half * 2);
  }
}
const COLOR = { A: ['#a34a0c', '#ff8b2c', '#ffe6cf'], B: ['#12588c', '#38a8f0', '#dcf1ff'] }, SPAN = 8; // seconds on screen
const fit = (cv) => { const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); } const g = cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return [g, w, h]; };
// One column of waveform: bass, mids and highs layered.
function column(g, d, t, k, k2, x, mid, half) {
  let l = 0, f = 0, h = 0;
  for (let i = Math.max(0, k); i <= k2 && i < t.full.length; i++) { l = Math.max(l, t.low[i]); f = Math.max(f, t.full[i]); h = Math.max(h, t.high[i]); }
  const m = Math.sqrt(Math.max(0, f * f - l * l)), s = half / 127;
  [l, m, h].forEach((v, i) => { v = Math.min(half, v * s); g.fillStyle = COLOR[d.name][i]; g.fillRect(x, mid - v, 1, 2 * v); });
}
function overview(d, now) {
  const [g, w, h] = fit(d.ui.over), t = d.track?.info;
  g.clearRect(0, 0, w, h);
  if (!t?.full) return;
  if (d.cacheOf !== t || d.cacheW !== w) {
    d.cacheOf = t; d.cacheW = w; d.cache = make('canvas', { width: w, height: h });
    const c = d.cache.getContext('2d'), per = t.full.length / w;
    for (let x = 0; x < w; x++) column(c, d, t, Math.floor(x * per), Math.floor((x + 1) * per), x, h / 2, h / 2 - 2);
  }
  g.drawImage(d.cache, 0, 0, w, h);
  const X = (s) => s / t.duration * w, pos = X(now);
  g.fillStyle = '#0b0c0dc8'; g.fillRect(0, 0, X(t.in), h); g.fillRect(X(t.out), 0, w, h); // no beat here, so Automix skips it
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(X(t.best) - 4, h); g.lineTo(X(t.best) + 4, h); g.lineTo(X(t.best), h - 6); g.fill(); // best part
  g.fillStyle = '#0b0c0da0'; g.fillRect(0, 0, pos, h);
  for (const k of ['in', 'out']) { // bright when the listener set it, pale when it's the DJ's own idea
    const at = d.holding?.k === k ? d.holding.at : d.flag(k), x = X(at), side = k === 'in' ? 1 : -1, set = d.holding?.k === k || d.track.marks?.[k] != null; g.globalAlpha = set ? 1 : 0.45; g.fillStyle = k === 'in' ? '#5ad17a' : '#ffd84a'; g.fillRect(x - 1, 0, 2, set ? h : 14); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 12 * side, 4.5); g.lineTo(x, 9); g.fill(); g.globalAlpha = 1;
  }
  if (d.loop) { g.fillStyle = '#ffffff50'; g.fillRect(X(d.loop.from), 0, X(d.loop.to - d.loop.from), h); }
  d.track.cues.forEach((c, i) => { if (c != null) { g.fillStyle = PADS[i]; g.fillRect(X(c) - 1, 0, 3, 8); } });
  if (auto && !mix && d.playing && plan?.a === t && Number.isFinite(plan.leave)) { g.fillStyle = '#5ad17a'; g.fillRect(X(plan.leave) - 1, 0, 2, h); } // where Automix plans to leave
  g.fillStyle = '#fff'; g.fillRect(pos - 1, 0, 2, h);
}
let frame = 0;
function paint() {
  requestAnimationFrame(paint); frame++;
  const [g, w, h] = fit($('waves')), H = h / 2, heard = evenTime() - Math.min(0.3, ctx.outputLatency || 0) / 2;
  g.clearRect(0, 0, w, h);
  decks.forEach((d, i) => {
    const t = d.track?.info, u = d.ui, y = i * H, mid = y + H / 2, pos = d.at(heard);
    u.meter.set(level(d));
    write(u.bpm, d.bpm ? d.bpm.toFixed(2) : t ? 'Free' : ''); write(u.key, t ? C.keyName(t.key && { ...t.key, root: (t.key.root + d.shift + 12) % 12 }) + (d.shift ? ` (${d.shift > 0 ? '+' : '−'}${Math.abs(d.shift)})` : '') : '');
    write(u.left, d.buffer ? `-${fmt((d.buffer.duration - pos) / d.rate)}` : ''); write(u.time, d.buffer ? fmt(pos) : d.loading ? 'Loading' : '');
    write(u.pct, `${d.rate >= 1 ? '+' : '−'}${Math.abs((d.rate - 1) * 100).toFixed(1)}%`);
    if (frame % 6 === i || d.holding || d.cacheOf !== t) overview(d, pos); // its needle creeps, so ten times a second will do
    if (!t?.full) return;
    const px = w / SPAN / d.rate, X = (s) => w / 2 + (s - pos) * px;
    if (d.loop) { g.fillStyle = '#ffffff26'; g.fillRect(X(d.loop.from), y, (d.loop.to - d.loop.from) * px, H); }
    strips(d, t, w, Math.floor(H / 2 - 4), pos - w / 2 / px, pos + w / 2 / px, X, px, mid);
    if (C.steady(t)) {
      const P = 60 / t.bpm;
      for (let k = Math.ceil((pos - w / 2 / px - t.anchor) / P); ; k++) {
        const x = X(t.anchor + k * P); if (x > w) break;
        const one = (((k - t.down) % 4) + 4) % 4 === 0;
        g.fillStyle = one ? '#fff' : '#ffffff70'; g.fillRect(x, y, 1, one ? 11 : 6); g.fillRect(x, y + H - (one ? 11 : 6), 1, one ? 11 : 6);
      }
    }
    d.track.cues.forEach((c, j) => { if (c != null) { g.fillStyle = PADS[j]; g.fillRect(X(c), y, 2, H); } });
  });
  g.fillStyle = '#383c41'; g.fillRect(0, H - 0.5, w, 1);
  g.fillStyle = '#ff4136'; g.fillRect(w / 2 - 1, 0, 2, h);
  const m = main(); $('notthis').hidden = !(auto && m && !mix && other(m).buffer && !other(m).playing); $('mixnow').disabled = !m || !!mix || !other(m).buffer || other(m).playing;
  status(m);
  write($('rec'), rec.on ? `Stop ${fmt((Date.now() - rec.at) / 1000)}` : 'Record'); $('rec').setAttribute('aria-pressed', !!rec.on);
}
// The system can stop our audio, for example when the sound card is unplugged.
const stalled = () => ctx.state !== 'running' && decks.some((d) => d.playing);
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { if (stalled()) ctx.resume(); }, true);
const LABEL = { blend: 'long blend', filter: 'filter sweep', echo: 'echo out', loop: 'loop and drop', bridge: 'drum bridge', double: 'double drop', wash: 'reverb wash', ...Object.fromEntries(Object.entries(MOVES).map(([k, r]) => [k, r.label])) };
function status(m) {
  const st = $('status'), show = performance.now() < notice.until;
  let text = '';
  if (stalled()) text = 'Audio stopped. Click anywhere to bring it back.';
  else if (show) text = notice.text;
  else if (mix) text = `Into ${mix.to.track.title}: ${LABEL[mix.kind]}`;
  else if (auto && m && other(m).buffer) { const w = move(m); if (w) text = `Next: ${other(m).track.title}, in ${fmt((w.leave - m.at()) / m.rate)}, ${LABEL[w.kind] ?? 'mix'}. ${w.why ? w.why[0].toUpperCase() + w.why.slice(1) + '.' : ''}`; }
  st.classList.toggle('bad', stalled() || (show && notice.bad));
  if (st.textContent !== text) { st.textContent = text; st.title = text; }
}
const vu = new Float32Array(1024);
function level(d) { if (!d.playing) return 0; d.n.an.getFloatTimeDomainData(vu); let s = 0; for (const v of vu) s = Math.max(s, Math.abs(v)); return s; }
$('waves').onclick = (e) => {
  const cv = $('waves'), d = e.offsetY < cv.clientHeight / 2 ? A : B;
  if (d.buffer && d.hands()) d.seek(d.at() + (e.offsetX - cv.clientWidth / 2) / cv.clientWidth * SPAN * d.rate);
};
setX(0); renderList(); paint();
restore();
if (/^https?:$/.test(location.protocol)) navigator.serviceWorker?.register('sw.js').catch(() => {}); // works without internet from the second visit on
