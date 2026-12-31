'use strict';
const C = DJCore(), $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const ctx = new AudioContext({ latencyHint: 'playback' });
const master = ctx.createGain(), limiter = ctx.createDynamicsCompressor();
Object.entries({ threshold: -3, knee: 2, ratio: 20, attack: 0.002, release: 0.15 }).forEach(([k, v]) => { limiter[k].value = v; });
master.gain.value = 0.8;
master.connect(limiter).connect(ctx.destination);
const glide = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.012);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const fmt = (s) => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let dirty = false; // library redraw already scheduled
let notice = { text: '', bad: false, until: 0 };
const say = (text, bad = false) => { notice = { text, bad, until: performance.now() + 5000 }; };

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
const PADS = ['#ff5d5d', '#f2c230', '#5ad17a', '#c583ff'];
const ICON = { play: '<svg viewBox="0 0 18 18"><path d="M4 2l12 7-12 7z"/></svg>', pause: '<svg viewBox="0 0 18 18"><path d="M3 2h4v14H3zM11 2h4v14h-4z"/></svg>' };

class Deck {
  constructor(name) {
    this.name = name; this.track = null; this.buffer = null; this.src = null; this.playing = false;
    this.pos = 0; this.cue = 0; this.entered = 0; this.rate = 1; this.anchors = []; this.loop = null; this.ease = false; this.token = 0; this.loading = false;
    const eq = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
    this.trim = ctx.createGain();
    this.n = { low: eq('lowshelf', 220), mid: eq('peaking', 1000, 0.6), high: eq('highshelf', 4000), hp: eq('highpass', 10), lp: eq('lowpass', 20000), vol: ctx.createGain(), xf: ctx.createGain(), an: ctx.createAnalyser() };
    this.n.an.fftSize = 1024;
    [this.trim, this.n.low, this.n.mid, this.n.high, this.n.hp, this.n.lp, this.n.vol, this.n.xf, master].reduce((a, b) => (a.connect(b), b));
    this.n.vol.connect(this.n.an);
    // The echo bypasses the crossfader so its tail survives after the track leaves.
    this.send = ctx.createGain(); this.send.gain.value = 0; this.delay = ctx.createDelay(2);
    const fb = ctx.createGain(), thin = eq('highpass', 300); fb.gain.value = 0.62;
    this.n.vol.connect(this.send).connect(this.delay).connect(thin).connect(master); thin.connect(fb).connect(this.delay);
    this.build();
  }

  build() {
    const c = this.name.toLowerCase(), keys = this.name === 'A' ? 'QWE' : 'IOP';
    const el = this.el = make('section', { className: `deck ${c}` });
    el.setAttribute('aria-label', `Deck ${this.name}`);
    el.innerHTML = `<div class="body">
      <div class="head"><div class="id">${this.name}</div><div class="meta"><div class="title"></div><div class="artist"></div></div>
        <div class="num"><strong class="left"></strong><span class="time"></span></div><div class="num"><strong class="bpm"></strong><span class="key"></span></div></div>
      <canvas class="overview" aria-label="Track overview. Click to jump."></canvas>
      <div class="row"><button class="cue" title="While paused: set the cue point. While playing: return to it. (${keys[0]})">Cue</button><button class="play" aria-label="Play" title="Play or pause (${keys[1]})"></button><div class="pads"></div></div>
      <div class="row"><div class="group">${[4, 8, 16].map((b) => `<button class="loop" data-b="${b}" title="Loop ${b} beats" aria-pressed="false">${b === 4 ? 'Loop 4' : b}</button>`).join('')}</div>
        <div class="group"><button data-j="-16" title="Jump back 16 beats">−16</button><button data-j="16" title="Jump forward 16 beats">+16</button></div>
        <div class="group"><button data-n="-0.01" title="Nudge back" aria-label="Nudge back">‹</button><button data-n="0.01" title="Nudge forward" aria-label="Nudge forward">›</button></div>
        <button class="sync" title="Match tempo and beats to the other deck (${keys[2]})">Sync</button></div></div>
      <div class="tempo"><span></span></div>`;
    const q = (s) => el.querySelector(s), all = (s) => [...el.querySelectorAll(s)];
    this.ui = { title: q('.title'), artist: q('.artist'), left: q('.left'), time: q('.time'), bpm: q('.bpm'), key: q('.key'), over: q('.overview'), play: q('.play'), pct: q('.tempo span'), loops: all('.loop'), c: {}, meter: meter() };
    for (const [k, [label, min, max, def]] of Object.entries(CONTROLS)) {
      const input = (v) => { grabbed(this, k); this.set(k, v); };
      this.ui.c[k] = (k === 'volume' || k === 'tempo' ? fader : knob)({ label, min, max, def, input });
      if (k === 'tempo') q('.tempo').prepend(this.ui.c[k].el);
      else if (k !== 'volume') document.querySelector(`.eq.${c}`).append(this.ui.c[k].el);
    }
    const pair = [this.ui.c.volume.el, this.ui.meter.el];
    document.querySelector('.faders').append(...(c === 'a' ? pair : pair.reverse()));
    this.ui.pads = PADS.map((p, i) => {
      const b = make('button', { textContent: i + 1 }); b.style.setProperty('--p', p);
      b.onclick = (e) => this.pad(i, e.shiftKey); q('.pads').append(b); return b;
    });
    this.ui.play.onclick = () => this.toggle(); q('.cue').onclick = () => this.cueKey(); q('.sync').onclick = () => this.syncKey();
    this.ui.loops.forEach((b) => { b.onclick = () => this.setLoop(this.loop?.beats === +b.dataset.b ? 0 : +b.dataset.b); });
    all('[data-j]').forEach((b) => { b.onclick = () => this.hands() && this.seek(this.at() + b.dataset.j * (this.bpm ? 60 / this.track.info.bpm : 0.5)); });
    all('[data-n]').forEach((b) => { b.onclick = () => this.hands() && this.seek(this.at() + +b.dataset.n); });
    this.ui.over.onclick = (e) => { if (this.buffer && this.hands()) this.seek(e.offsetX / this.ui.over.clientWidth * this.buffer.duration); };
    el.ondragover = (e) => { if (dragged) { e.preventDefault(); el.classList.add('over'); } };
    el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (e) => { el.classList.remove('over'); if (dragged) { e.preventDefault(); e.stopPropagation(); loadTo(this, dragged); dragged = null; } };
    this.el.addEventListener('click', () => ctx.resume(), true);
    $('mixer').parentNode.append(el);
    this.label();
  }

  hands() { if (mix) say('Wait for the transition to finish.', true); return !mix; }
  toggle() { if (!this.buffer) return; ctx.resume(); if (this.playing) { manual(); this.pause(); } else this.play(); }
  cueKey() { if (!this.buffer) return; if (this.playing) { manual(); this.pause(); this.seek(this.cue); } else this.cue = this.pos; }
  syncKey() { if (this.buffer) { manual(); this.sync(other(this)); } }
  pad(i, clear) {
    if (!this.buffer) return;
    const cues = this.track.cues;
    if (clear) cues[i] = null; else if (cues[i] == null) cues[i] = this.at(); else if (this.hands()) this.seek(cues[i]);
    this.label();
  }

  label() {
    const t = this.track, u = this.ui;
    u.title.textContent = t ? t.title : 'No track loaded';
    u.artist.textContent = t ? t.artist : 'Drag a track here';
    this.el.querySelectorAll('button').forEach((b) => { b.disabled = !this.buffer; });
    u.play.innerHTML = this.playing ? ICON.pause : ICON.play; u.play.setAttribute('aria-pressed', this.playing); u.play.setAttribute('aria-label', this.playing ? 'Pause' : 'Play');
    u.loops.forEach((b) => b.setAttribute('aria-pressed', this.loop?.beats === +b.dataset.b));
    u.pads.forEach((b, i) => { const c = t?.cues[i]; b.classList.toggle('set', c != null); b.title = c != null ? `Jump to hot cue at ${fmt(c)}. Shift-click to clear.` : 'Set a hot cue here'; b.setAttribute('aria-label', `Hot cue ${i + 1}`); });
    renderList();
  }

  set(k, v) {
    this.ui.c[k].value = v;
    const n = this.n;
    if (k === 'low' || k === 'mid' || k === 'high') glide(n[k].gain, v < 0 ? v * 36 : v * 6);
    if (k === 'filter') { glide(n.hp.frequency, v > 0.02 ? 20 * 200 ** v : 10); glide(n.lp.frequency, v < -0.02 ? 20000 * 100 ** v : 20000); }
    if (k === 'volume') glide(n.vol.gain, v * v);
    if (k === 'tempo') { this.ease = false; this.setRate(1 + v / 100); }
  }
  flat() { for (const k of ['low', 'mid', 'high', 'filter']) this.set(k, 0); glide(this.send.gain, 0); }

  async load(track) {
    const token = ++this.token;
    this.stop(); this.track = track; this.buffer = null; this.loop = null; this.ease = false; this.pos = 0; this.loading = true;
    this.label();
    let buffer;
    try { buffer = await decode(track); } finally { if (token === this.token) this.loading = false; }
    if (token !== this.token) return false;
    this.buffer = buffer; this.cue = this.pos = this.entered = track.info.start;
    this.trim.gain.value = clamp(0.2 / (track.info.loud || 0.2), 0.3, 2.5); // even out loudness between tracks
    for (const k in CONTROLS) this.set(k, CONTROLS[k][3]);
    this.label();
    return true;
  }

  // Position in the track at time t, following tempo changes and loops.
  at(t = ctx.currentTime) {
    if (!this.playing) return this.pos;
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.t <= t) a = x;
    let p = a.p + Math.max(0, t - a.t) * a.r;
    if (this.loop && p > this.loop.to) p = this.loop.from + (p - this.loop.from) % (this.loop.to - this.loop.from);
    return Math.min(p, this.buffer.duration);
  }

  play(when = ctx.currentTime + 0.03, pos = this.pos) {
    if (!this.buffer) return;
    this.stop();
    const s = this.src = ctx.createBufferSource();
    s.buffer = this.buffer; s.playbackRate.value = this.rate; s.connect(this.trim);
    if (this.loop) Object.assign(s, { loop: true, loopStart: this.loop.from, loopEnd: this.loop.to });
    s.start(when, Math.max(0, pos));
    s.onended = () => { if (this.src === s) { this.pos = this.track.info.start; this.playing = false; this.src = null; this.loop = null; this.label(); } };
    this.anchors = [{ t: when, p: Math.max(0, pos), r: this.rate }];
    this.playing = true;
    this.label();
  }
  stop() { if (this.src) { this.src.onended = null; try { this.src.stop(); } catch { /* not started yet */ } this.src.disconnect(); this.src = null; } this.playing = false; }
  pause() { this.pos = this.at(); this.stop(); this.label(); }
  seek(p) {
    p = clamp(p, 0, this.buffer.duration - 0.1);
    if (this.loop && (p < this.loop.from || p > this.loop.to)) this.loop = null;
    this.pos = p;
    if (this.playing) this.play(ctx.currentTime + 0.02, p + 0.02 * this.rate); else this.label();
  }
  setRate(r) {
    this.rate = r; this.ui.c.tempo.value = (r - 1) * 100;
    if (!this.playing) return;
    const now = ctx.currentTime, t = Math.max(now + 0.03, this.anchors.at(-1).t + 0.001), p = this.at(t);
    this.src.playbackRate.setValueAtTime(r, t);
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
    if (beats) { const from = Math.max(0, C.beatNear(this.track.info, p).time); this.loop = { beats, from, to: Math.min(this.buffer.duration, from + beats * 60 / this.track.info.bpm) }; } else this.loop = null;
    if (this.playing) this.play(ctx.currentTime + 0.02, p + 0.02 * this.rate); else this.label();
  }
}

const tracks = [], recent = [], queue = [], history = [];
let xf = 0, auto = false, mix = null, preparing = false, mixes = 0, dragged = null, selected = null, view = 'all', sort = { by: null, dir: 1 };
const A = new Deck('A'), B = new Deck('B'), decks = [A, B];
const other = (d) => (d === A ? B : A);
const masterKnob = knob({ label: 'Master', min: 0, max: 1, def: 0.8, input: (v) => glide(master.gain, v * v * 1.25) });
$('top').append(masterKnob.el);
function setX(v) {
  xf = v; $('xf').value = v;
  const g = (x) => Math.sin(Math.min(1, 2 * x) * Math.PI / 2);
  glide(A.n.xf.gain, g(1 - v)); glide(B.n.xf.gain, g(v));
}
const main = () => { const p = decks.filter((d) => d.playing); return p.length === 2 ? (xf < 0.5 ? A : B) : p[0] ?? null; };

// ---------- library ----------
async function decode(track, rate) {
  const c = rate ? new OfflineAudioContext(1, 1, rate) : ctx;
  if (track.file) return c.decodeAudioData(await track.file.arrayBuffer());
  const sr = rate ?? ctx.sampleRate, [l, r] = await work({ demo: track.demo, sr }), b = c.createBuffer(2, l.length, sr);
  b.copyToChannel(l, 0); b.copyToChannel(r, 1);
  return b;
}
const worker = new Worker(URL.createObjectURL(new Blob([`const C=(${DJCore.toString()})();
onmessage=({data:{id,x,demo,sr}})=>{try{postMessage({id,r:x?C.analyze(x):C.demo(demo,sr)})}catch(e){postMessage({id,e:e.message})}}`], { type: 'text/javascript' })));
// Analysis blocks a worker for a while, so the clock gets its own.
const clock = new Worker(URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),50)"], { type: 'text/javascript' })));
clock.onmessage = () => tick();
const jobs = new Map(); let jobId = 0;
const work = (m) => new Promise((ok, no) => { jobs.set(++jobId, { ok, no }); worker.postMessage({ id: jobId, ...m }); });
worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); data.e ? j.no(new Error(data.e)) : j.ok(data.r); };

let scanning = false;
async function scan() {
  if (scanning) return;
  scanning = true;
  let t;
  while ((t = tracks.find((x) => !x.info && !x.bad))) {
    $('progress').textContent = `Analyzing, ${tracks.filter((x) => !x.info && !x.bad).length} left`;
    try {
      const b = await decode(t, C.RATE), x = new Float32Array(b.length);
      for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / b.numberOfChannels; }
      t.info = await work({ x });
      const rank = tracks.filter((z) => z.info).sort((p, q) => p.info.energy - q.info.energy);
      rank.forEach((z, i) => { z.level = rank.length > 1 ? 1 + Math.round(9 * i / (rank.length - 1)) : 5; });
    } catch { t.bad = true; }
    renderList();
  }
  $('progress').textContent = '';
  scanning = false;
}
const addTrack = (name, rest) => { const m = /^(?:\d+[.\s-]+)?(.+?) - (.+)$/.exec(name); tracks.push({ title: m ? m[2] : name, artist: m ? m[1] : '', cues: [null, null, null, null], ...rest }); };
function addFiles(files) {
  const ok = [...files].filter((f) => f.type.startsWith('audio/') || /\.(mp3|flac|m4a|aac|ogg|opus|wav)$/i.test(f.name));
  for (const f of ok) if (!tracks.some((t) => t.file?.name === f.name && t.file.size === f.size)) addTrack(f.name.replace(/\.\w+$/, ''), { file: f });
  if (!ok.length) say('No audio files found. Segue plays MP3, FLAC, M4A, OGG, Opus and WAV.', true);
  renderList(); scan();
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
  $('list').replaceChildren(...rows.map((t) => {
    const td = (...x) => make('td', {}, ...x), i = t.info, qi = queue.indexOf(t);
    const btn = (text, title, fn) => { const b = make('button', { textContent: text, title, disabled: !i }); b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
    const tr = make('tr', { className: `${t === selected ? 'sel' : ''} ${t.bad ? 'bad' : ''}`, draggable: !!i });
    const lvl = make('span', { className: 'bar', title: `${t.level} of 10` }, make('i')); lvl.firstChild.style.width = `${(t.level ?? 0) * 10}%`;
    const key = td(i ? C.keyName(i.key) : '');
    if (i?.key && cur?.track !== t && cur?.track?.info?.key && C.keyClash(cur.track.info.key, 1, i.key, 1) <= 1) { key.className = 'fit'; key.title = 'Mixes well with the current track'; }
    tr.append(td(...decks.filter((d) => d.track === t).map((d) => make('span', { className: `id ${d.name.toLowerCase()}`, textContent: d.name }))), td(t.title), td(t.artist),
      td(t.bad ? 'Can’t read' : !i ? '…' : C.steady(i) ? i.bpm.toFixed(1) : 'Free'), key, td(...(t.level ? [lvl] : [])), td(i ? fmt(i.duration) : ''),
      td(btn('A', 'Load to deck A', () => loadTo(A, t)), btn('B', 'Load to deck B', () => loadTo(B, t)), btn(qi < 0 ? 'Queue' : `Queued ${qi + 1}`, qi < 0 ? 'Play next in Automix' : 'Remove from queue', () => { qi < 0 ? queue.push(t) : queue.splice(qi, 1); refreshNext(); renderList(); })));
    tr.onclick = () => { selected = t; renderList(); };
    tr.ondblclick = () => loadIdle(t);
    tr.ondragstart = (e) => { dragged = t; e.dataTransfer.setData('text/plain', t.title); };
    tr.ondragend = () => { dragged = null; };
    return tr;
  }));
}
const loadIdle = (t) => { const m = main(); loadTo(m ? other(m) : decks.find((d) => !d.track) ?? A, t); };
async function loadTo(d, t) {
  if (!t.info) return;
  if (mix) return say('Wait for the transition to finish.', true);
  if (d.playing) return say(`Deck ${d.name} is playing. Load the other deck instead.`, true);
  try { d.auto = false; await d.load(t); } catch { say(`Can’t read “${t.title}”.`, true); }
}

// ---------- automix ----------
const maxPlay = () => +$('maxplay').value || Infinity;
const beats = () => +$('beats').value;
function setAuto(on) { auto = on; $('auto').setAttribute('aria-pressed', on); }
// Taking over the decks switches Automix off.
function manual() { if (mix) endMix(false); if (auto) { setAuto(false); say('You have the decks. Automix is off.'); } }
function grabbed(d, k) { mix?.free.add(d.name + k); if (k === 'tempo' && mix) manual(); }

function refreshNext() { const m = main(); if (auto && !mix && m && queue.length) { const o = other(m); if (o.auto && o.track !== queue[0]) prepare(o); } }
async function prepare(d) {
  if (preparing) return;
  const cur = other(d), t = queue.shift() ?? C.pickNext(tracks, cur.track, cur.rate, recent, +$('energy').value);
  if (!t) return;
  preparing = true;
  try { if (await d.load(t)) d.auto = true; } catch { t.info = null; t.bad = true; say(`Can’t read “${t.title}”. Picking another track.`, true); }
  preparing = false; renderList();
}
function played(t) { history.unshift(t); recent.push(t); if (recent.length > Math.max(1, Math.floor(tracks.length * 0.6))) recent.shift(); }
const leaveAt = (d) => C.mixOut(d.track.info, beats(), maxPlay(), d.entered);

function beginMix(from, to, soon) {
  const a = from.track.info, now = ctx.currentTime, pos = from.at(now);
  const opts = { a, aPos: pos, aRate: from.rate, b: to.track.info, now, beats: beats(), phrase: !soon, from: soon ? pos : Math.max(pos, leaveAt(from)) };
  let plan = C.planMix(opts);
  // Every fifth blend becomes an echo into the drop, to keep the set from getting predictable.
  if (plan.kind === 'blend' && ++mixes % 5 === 0 && to.track.info.drop > to.track.info.start + 5) plan = C.planMix({ ...opts, style: 'echo' });
  from.ease = false;
  to.flat(); to.setRate(plan.bRate);
  if (plan.kind === 'echo') from.delay.delayTime.value = from.bpm ? 45 / from.bpm : 0.375; else to.set('low', -1);
  to.play(plan.bStart, plan.bPos); to.entered = plan.bPos;
  if (plan.kind === 'echo') from.src.stop(plan.bStart); // cut exactly on the drop
  mix = { ...plan, from, to, x0: from === A ? 0 : 1, free: new Set() };
}
function driveMix() {
  const m = mix, p = (ctx.currentTime - m.when) / m.dur;
  if (p < 0) return;
  if (p >= 1) return endMix(true);
  const s = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const put = (d, k, v) => { if (!m.free.has(d.name + k)) d.set(k, v); };
  const slide = (v) => { if (!m.free.has('xf')) setX(m.x0 ? 1 - v : v); };
  if (m.kind === 'echo') { glide(m.from.send.gain, 0.8 * s(p * 1.5)); put(m.from, 'low', -s(p)); put(m.from, 'filter', 0.5 * s(p)); slide(0.5 * s(p)); return; }
  const swap = s((p - 0.48) / 0.04); // never two basslines at once
  put(m.from, 'low', -swap); put(m.to, 'low', swap - 1);
  if (m.kind === 'blend') {
    slide(0.5 * s(p / 0.45) + 0.5 * s((p - 0.6) / 0.4));
    put(m.from, 'high', -0.4 * s((p - 0.5) / 0.3)); put(m.from, 'filter', 0.5 * s((p - 0.6) / 0.4));
  } else { slide(s(p)); put(m.from, 'mid', -0.7 * s(p / 0.5)); put(m.from, 'filter', 0.85 * s(p)); }
}
function endMix(finished) {
  const { from, to, x0, bStart, kind } = mix; mix = null;
  if (!finished) {
    if (kind === 'echo' && from.playing) from.seek(from.at()); // drop the scheduled cut
    from.flat(); to.flat();
    if (ctx.currentTime < bStart) { to.stop(); to.label(); }
    return;
  }
  to.set('low', 0); setX(x0 ? 0 : 1);
  from.stop(); from.loop = null; from.auto = true; glide(from.send.gain, 0); played(to.track); from.label();
  to.ease = true;
  if (auto) prepare(from);
}

let ticks = 0;
function tick() {
  ticks++;
  for (const d of decks) if (d.ease && d.playing && ticks % 4 === 0) { // drift back to the original tempo
    const e = 1 - d.rate; d.setRate(Math.abs(e) < 0.0005 ? 1 : d.rate + Math.sign(e) * 0.0005); d.ease = d.rate !== 1;
  }
  if (mix) driveMix();
  if (!auto || mix || preparing) return;
  const d = main();
  if (!d) return;
  const o = other(d);
  if (o.loading) return; // someone is loading it by hand
  if (!o.buffer || o.track === d.track) return void prepare(o);
  if (!d.loop && !o.playing && d.at() >= leaveAt(d) - 2 * d.rate) beginMix(d, o);
}
async function startAuto() {
  await ctx.resume();
  if (auto) return setAuto(false);
  if (!tracks.some((t) => t.info)) return say(tracks.length ? 'Still analyzing the first track. Try again in a moment.' : 'Import some music first, or add the demo tracks.', true);
  setAuto(true);
  let d = main();
  if (!d) {
    d = decks.find((x) => x.buffer) ?? A;
    if (!d.buffer) await prepare(d);
    if (!d.buffer) return setAuto(false);
    setX(d === A ? 0 : 1); d.play(); played(d.track);
  }
  navigator.wakeLock?.request('screen').catch(() => {});
}
function mixNow() { const d = main(); if (d && !mix && other(d).buffer && !other(d).playing) { if (d.loop) d.setLoop(0); beginMix(d, other(d), true); } }

$('auto').onclick = startAuto; $('mixnow').onclick = mixNow;
$('xf').oninput = (e) => { mix?.free.add('xf'); setX(+e.target.value); };
$('energy').onchange = () => { const m = main(); if (auto && !mix && m && other(m).auto && !queue.length) prepare(other(m)); };
$('addfiles').onclick = () => $('files').click(); $('addfolder').onclick = () => $('folder').click();
for (const id of ['files', 'folder']) $(id).onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('adddemo').onclick = () => { C.DEMOS.forEach((d, i) => addTrack(d.name, { artist: 'Segue demo', demo: i })); $('adddemo').hidden = true; renderList(); scan(); };
$('find').oninput = renderList;
document.querySelectorAll('nav [data-view]').forEach((b) => { b.onclick = () => { view = b.dataset.view; renderList(); }; });
addEventListener('dragover', (e) => { if (!dragged) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); if (!dragged) addFiles(e.dataTransfer.files); });
addEventListener('beforeunload', (e) => { if (main()) e.preventDefault(); });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.matches('input[type=search],select')) return;
  const f = { q: () => A.cueKey(), w: () => A.toggle(), e: () => A.syncKey(), i: () => B.cueKey(), o: () => B.toggle(), p: () => B.syncKey(), m: mixNow, Enter: () => selected && !e.target.matches('button') && loadIdle(selected) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (f) f();
});

// ---------- drawing ----------
const COLOR = { A: ['#a34a0c', '#ff8b2c', '#ffe6cf'], B: ['#12588c', '#38a8f0', '#dcf1ff'] }, SPAN = 8; // seconds on screen
const fit = (cv) => { const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); } const g = cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); return [g, w, h]; };
// One column of waveform: bass, mids and highs layered.
function column(g, d, t, k, k2, x, mid, half) {
  let l = 0, f = 0, h = 0;
  for (let i = Math.max(0, k); i <= k2 && i < t.full.length; i++) { l = Math.max(l, t.low[i]); f = Math.max(f, t.full[i]); h = Math.max(h, t.high[i]); }
  const m = Math.sqrt(Math.max(0, f * f - l * l)), s = half / (t.loud * 2 || 1);
  [l, m, h].forEach((v, i) => { v = Math.min(half, v * s); g.fillStyle = COLOR[d.name][i]; g.fillRect(x, mid - v, 1, 2 * v); });
}
function overview(d) {
  const [g, w, h] = fit(d.ui.over), t = d.track?.info;
  g.clearRect(0, 0, w, h);
  if (!t) return;
  if (d.cacheOf !== t || d.cacheW !== w) {
    d.cacheOf = t; d.cacheW = w; d.cache = make('canvas', { width: w, height: h });
    const c = d.cache.getContext('2d'), per = t.full.length / w;
    for (let x = 0; x < w; x++) column(c, d, t, Math.floor(x * per), Math.floor((x + 1) * per), x, h / 2, h / 2 - 2);
  }
  g.drawImage(d.cache, 0, 0, w, h);
  const X = (s) => s / t.duration * w, pos = X(d.at());
  g.fillStyle = '#0b0c0da0'; g.fillRect(0, 0, pos, h);
  if (d.loop) { g.fillStyle = '#ffffff50'; g.fillRect(X(d.loop.from), 0, X(d.loop.to - d.loop.from), h); }
  d.track.cues.forEach((c, i) => { if (c != null) { g.fillStyle = PADS[i]; g.fillRect(X(c) - 1, 0, 3, 8); } });
  g.fillStyle = '#fff'; g.fillRect(pos - 1, 0, 2, h);
}
function paint() {
  requestAnimationFrame(paint);
  const [g, w, h] = fit($('waves')), H = h / 2;
  g.clearRect(0, 0, w, h);
  decks.forEach((d, i) => {
    const t = d.track?.info, u = d.ui, y = i * H, mid = y + H / 2, pos = d.at();
    u.meter.set(level(d));
    u.bpm.textContent = d.bpm ? d.bpm.toFixed(2) : t ? 'Free' : ''; u.key.textContent = t ? C.keyName(t.key) : '';
    u.left.textContent = d.buffer ? `-${fmt((d.buffer.duration - pos) / d.rate)}` : ''; u.time.textContent = d.buffer ? fmt(pos) : d.loading ? 'Loading' : '';
    u.pct.textContent = `${d.rate >= 1 ? '+' : '−'}${Math.abs((d.rate - 1) * 100).toFixed(1)}%`;
    overview(d);
    if (!t) return;
    const px = w / SPAN / d.rate, X = (s) => w / 2 + (s - pos) * px;
    if (d.loop) { g.fillStyle = '#ffffff26'; g.fillRect(X(d.loop.from), y, (d.loop.to - d.loop.from) * px, H); }
    for (let x = 0; x < w; x++) { const k = Math.floor((pos + (x - w / 2) / px) * t.fps); if (k >= 0 && k < t.full.length) column(g, d, t, k, k + 1, x, mid, H / 2 - 4); }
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
  const m = main(); $('mixnow').disabled = !m || !!mix || !other(m).buffer || other(m).playing;
  status(m);
}
const STYLE = { blend: 'Blending', filter: 'Filtering', echo: 'Echoing' };
function status(m) {
  const st = $('status'), show = performance.now() < notice.until;
  let text = '';
  if (show) text = notice.text;
  else if (mix) text = `${STYLE[mix.kind]} into ${mix.to.track.title}`;
  else if (auto && m && other(m).buffer) text = `Next: ${other(m).track.title}, in ${fmt((leaveAt(m) - m.at()) / m.rate)}`;
  st.classList.toggle('bad', show && notice.bad);
  if (st.textContent !== text) { st.textContent = text; st.title = text; }
}
const vu = new Float32Array(1024);
function level(d) { if (!d.playing) return 0; d.n.an.getFloatTimeDomainData(vu); let s = 0; for (const v of vu) s = Math.max(s, Math.abs(v)); return s; }
$('waves').onclick = (e) => {
  const cv = $('waves'), d = e.offsetY < cv.clientHeight / 2 ? A : B;
  if (d.buffer && d.hands()) d.seek(d.at() + (e.offsetX - cv.clientWidth / 2) / cv.clientWidth * SPAN * d.rate);
};
setX(0); renderList(); paint();
