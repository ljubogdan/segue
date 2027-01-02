// Beat analysis, mix planning and demo tracks. No browser APIs, so it also runs in a worker and in tests.
function DJCore() {
  const RATE = 11025, HOP = 64, FPS = RATE / HOP, SMOOTH = 3, FLOOR = 2.5;

  function mono(channels) {
    if (channels.length < 2) return channels[0];
    const x = new Float32Array(channels[0].length);
    for (const c of channels) for (let i = 0; i < x.length; i++) x[i] += c[i] / channels.length;
    return x;
  }

  function analyze(x, sr = RATE) {
    const n = Math.floor(x.length / HOP), fps = sr / HOP;
    const low = new Float32Array(n), full = new Float32Array(n), high = new Float32Array(n), onset = new Float32Array(n);
    const k = 1 - Math.exp(-2 * Math.PI * 150 / sr);
    let a = 0, b = 0, c2 = 0;
    const kh = 1 - Math.exp(-2 * Math.PI * 2000 / sr);
    for (let i = 0; i < n; i++) {
      let l = 0, f = 0, h = 0;
      for (let j = i * HOP, e = j + HOP; j < e; j++) {
        a += k * (x[j] - a); b += k * (a - b);
        c2 += kh * (x[j] - c2);
        l += b * b; f += x[j] * x[j]; h += (x[j] - c2) ** 2;
      }
      low[i] = Math.sqrt(l / HOP); full[i] = Math.sqrt(f / HOP); high[i] = Math.sqrt(h / HOP);
    }
    const sorted = Float32Array.from(full).sort();
    const loud = sorted[Math.floor(n * 0.8)] || 0;
    const out = { duration: x.length / sr, fps, low, full, high, onset, loud, in: 0, out: x.length / sr, best: 0, bpm: 0, anchor: 0, down: 0, confidence: 0, phrase: 0, key: null, energy: 0, drop: 0, outro: 0, start: 0, end: x.length / sr };
    if (loud < 1e-4 || n < fps * 8) return out;

    // Onsets: sudden rises in level, weighted towards the bass.
    // A long low note wobbles inside such short windows and would look like a string of hits, so the bass is
    // averaged over a few of them, and everything else is measured without it.
    const bass = new Float32Array(n), rest = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = Math.max(0, i - SMOOTH + 1); j <= i; j++) s += low[j] * low[j]; bass[i] = Math.sqrt(s / SMOOTH); rest[i] = Math.sqrt(Math.max(0, full[i] * full[i] - low[i] * low[i])); }
    for (let i = 2; i < n; i++) {
      const d = (v) => Math.max(0, Math.log1p(20 * v[i] / loud) - Math.log1p(20 * v[i - 2] / loud));
      onset[i] = d(bass) + 0.4 * d(rest);
    }
    // Pads and held notes ripple all the time. Only what stands out from its surroundings counts as a hit.
    const sumTo = new Float64Array(n + 1), half = Math.round(fps * 0.5); for (let i = 0; i < n; i++) sumTo[i + 1] = sumTo[i] + onset[i];
    for (let i = 0; i < n; i++) { const from = Math.max(0, i - half), to = Math.min(n, i + half); onset[i] = Math.max(0, onset[i] - FLOOR * (sumTo[to] - sumTo[from]) / (to - from)); }
    let mean = 0; for (const v of onset) mean += v / n;
    const c = Float32Array.from(onset, (v) => v - mean);

    const maxLag = Math.ceil(fps * 60 / 70 * 4) + 2, ac = new Float32Array(maxLag);
    for (let lag = 20; lag < Math.min(maxLag, n); lag++) { let s = 0; for (let i = lag; i < n; i++) s += c[i] * c[i - lag]; ac[lag] = s / (n - lag); }
    const at = (l) => { const i = Math.floor(l); return ac[i] + (l - i) * ((ac[i + 1] ?? 0) - ac[i]); };
    let best = -Infinity, coarse = 120;
    for (let q = 70; q <= 180; q += 0.25) {
      const l = fps * 60 / q, w = Math.exp(-0.5 * (Math.log2(q / 122) / 0.55) ** 2);
      const v = [at(l), at(2 * l), at(4 * l)], s = (v[0] + v[1] + v[2] + 3 * Math.min(...v)) * w; // must hold on every beat, not only on every fourth
      if (s > best) { best = s; coarse = q; }
    }
    out.bpm = refine(out, coarse, 1.5);

    // The beat sits where kicks and snares land. Basslines and hats don't get a say.
    const rise = (v) => { const r = new Float32Array(n); for (let i = 2; i < n; i++) r[i] = Math.max(0, v[i] - v[i - 2]); return r; };
    const top = (v) => Float32Array.from(v).sort()[Math.floor(n * 0.985)] || 1e-9;
    const lo = rise(bass), hi = rise(high), kick = top(lo), snare = Math.max(top(hi), kick * 0.5);
    const hits = lo.map((v, i) => Math.min(1, v / kick) + 1.3 * Math.min(1, hi[i] / snare));
    const rough = fold({ ...out, onset: hits }, 0, out.duration).phase, g = fold(out, 0, out.duration, rough, 0.1);
    out.anchor = g.phase; out.confidence = g.contrast; out.drifts = drifts(out);

    const isLoud = (i) => full[i] > loud * 0.25;
    let s = 0, t = n - 1; while (s < n && !isLoud(s)) s++; while (t > s && !isLoud(t)) t--;
    out.start = s / fps; out.end = (t + 1) / fps;
    out.drop = out.start; out.outro = out.end;
    out.energy = mean * fps * (0.5 + 0.5 * out.bpm / 125);
    out.key = findKey(x, sr);
    out.turns = steady(out) ? turns(x, sr, out) : null; out.tone = tone(x, sr); out.volume = volume(x, sr);
    pack(out);
    layout(out);
    return out;
  }

  // Compact copies for drawing and storage. 255 is four times the loud level.
  function pack(t) {
    for (const k of ['low', 'full', 'high']) t[k] = Uint8Array.from(t[k], (v) => Math.min(255, Math.round(v / t.loud * 63.75)));
    let max = 1e-9; for (const v of t.onset) if (v > max) max = v;
    t.onset = Uint16Array.from(t.onset, (v) => Math.round(v / max * 65535));
  }

  // Bars, phrases, drop and outro on the current beat grid. Pass keepDown to trust the downbeat already set.
  function layout(t, keepDown = false) {
    t.parts = []; t.phrase = 0; t.drop = t.in = t.best = t.start; t.outro = t.out = t.end;
    if (!steady(t)) return t;
    const P = 60 / t.bpm, n = t.full.length, beats = Math.floor((t.duration - t.anchor) / P);
    const e = (v, i) => { let s = 0; const from = Math.round((t.anchor + i * P) * t.fps), to = Math.min(n, from + Math.round(P * t.fps)); for (let j = Math.max(0, from); j < to; j++) s += v[j]; return s / (P * t.fps) / 63.75; };
    const L = [], F = [], H = [], score = [0, 0, 0, 0];
    for (let i = 0; i < beats; i++) { L.push(e(t.low, i)); F.push(e(t.full, i)); H.push(e(t.high, i)); }
    if (!keepDown) {
      // Downbeat: arrangement changes usually land on the first beat of a bar.
      for (let i = 4; i + 4 <= beats; i++) for (const v of [L, F]) {
        let d = 0; for (let j = 0; j < 4; j++) d += v[i + j] - v[i - 4 + j];
        score[i % 4] += d * d;
      }
      // Energy alone is fooled by drums that hit all four beats alike. Chord changes know better, so they count double,
      // as far as there are any: without chords all four numbers are about the same and mean nothing.
      const even = (v) => { const m = v.reduce((a, q) => a + q, 0) / 4, d = Math.sqrt(v.reduce((a, q) => a + (q - m) ** 2, 0) / 4) || 1; return v.map((q) => (q - m) / d); };
      const e1 = even(score), h1 = t.turns ? even(t.turns) : [0, 0, 0, 0], usual = t.turns ? t.turns.reduce((a, q) => a + q, 0) / 4 || 1 : 1, trust = t.turns ? 2 * Math.min(1, (Math.max(...t.turns) / usual - 1) / 0.3) : 0, vote = e1.map((q, i) => q + trust * h1[i]);
      t.down = vote.indexOf(Math.max(...vote));
    }
    groove(t, beats);
    structure(t, L, F, H, beats);
    if (t.ear) turnings(t);
    return t;
  }

  // ---------- turning points ----------
  // Songs aren't all built in even blocks from the first beat. A cue is a bar where something really happens. Signs: a new
  // section, a chord loop that starts over or a chord that moves after a long rest, drums or bass coming in; and, once the voice
  // has been heard, a sung line that ends and singing that starts or stops. Needs the levels and the chords.
  function turnings(t) {
    t.signs = []; t.cues = []; t.steps = undefined; if (!steady(t) || !t.ear || !t.full) return t;
    const P = 60 / t.bpm, beats = Math.floor((t.duration - t.anchor) / P), lv = (v) => Array.from({ length: beats }, (_, i) => { let s = 0; const a = Math.max(0, Math.round((t.anchor + i * P) * t.fps)), b = Math.min(v.length, Math.round((t.anchor + (i + 1) * P) * t.fps)); for (let j = a; j < b; j++) s += v[j]; return s / Math.max(1, b - a) / 63.75; });
    const L = lv(t.low), F = lv(t.full), H = lv(t.high), M = F.map((f, i) => Math.sqrt(Math.max(0, f * f - L[i] * L[i]))), e = t.ear, chord = Array.from({ length: beats }, (_, i) => { const k = Math.round((t.anchor + i * P - e.from) / e.step); return e.sure[k] > 35 ? e.chord[k] : -1; }), bars = []; for (let i = t.down; i + 4 <= beats; i += 4) bars.push(i);
    const on = bars.map(() => 0), avg = (v, a, b) => { a = Math.max(0, a); b = Math.min(beats, b); let s = 0; for (let i = a; i < b; i++) s += v[i]; return b > a ? s / (b - a) : 0; };
    // A new section: the four bars before and after differ more than around any other bar nearby.
    const diff = bars.map((i) => (i < 8 || i + 8 > beats ? 0 : Math.hypot(...[L, M, H].map((v) => avg(v, i, i + 16) - avg(v, i - 16, i))))), m = avg(diff, 0, diff.length) || 0, sd = Math.sqrt(diff.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, diff.length));
    diff.forEach((x, b) => { if (x > m + 0.5 * sd && x >= Math.max(...diff.slice(Math.max(0, b - 4), b + 5))) on[b]++; });
    // The chord loop of two or four bars that repeats most. It begins on the bar of the loop where the song changes most,
    // and counts wherever the chords around it really repeat.
    const same = (b, n) => { let s = 0, c = 0; for (let k = 0; k < 4 * n; k++) { const x = chord[bars[b] + k], y = chord[bars[b] + k + 4 * n]; if (x >= 0 && y >= 0) { c++; s += x === y; } } return c > 2 * n ? s / c : 0; }, rich = (b, n) => new Set(chord.slice(bars[b], bars[b] + 4 * n).filter((c) => c >= 0)).size > 1;
    const turn = bars.map((i, b) => (i && chord[i] >= 0 && chord[i - 1] >= 0 && chord[i] !== chord[i - 1] ? 1 : 0) + diff[b] / (m + sd || 1)), loops = [4, 2].map((n) => { const good = bars.map((_, b) => b + 2 * n <= bars.length && same(b, n) > 0.7 && rich(b, n)), sum = Array(n).fill(0); turn.forEach((x, b) => { if (good[b] || good[b - n]) sum[b % n] += x; }); const from = sum.indexOf(Math.max(...sum)); return { size: good.filter(Boolean).length * (n === 4 ? 1 : 0.9), at: new Set(bars.map((_, b) => b).filter((b) => b % n === from && (good[b] || good[b - n]))) }; }).sort((x, y) => y.size - x.size)[0];
    bars.forEach((i, b) => { let moved = i > 0 && chord[i] >= 0 && chord[i] !== chord[i - 1] && chord[i - 1] >= 0; if (moved) for (let k = i - 2; k >= 0 && (i - k) * P < 6; k--) if (chord[k] !== chord[i - 1]) { moved = false; break; } if (loops.at.has(b) || (moved && i * P > 6)) on[b]++; });
    // Drums or bass come in after a real rest, and stay.
    const rest = Math.ceil(1.2 / P), stay = Math.ceil(1 / P); for (const [k, v] of [L, H].entries()) { const usual = [...v].sort((a, b) => a - b)[Math.floor(beats * 0.6)] || 1; bars.forEach((i, b) => { if (i < rest || (k && on[b] & 64)) return; if (Math.max(...v.slice(i - rest, i)) < 0.25 * usual && Math.min(...v.slice(i, i + stay)) > 0.4 * usual) on[b] = (on[b] | 64) + 1; }); }
    // Where the eight-bar blocks begin, if there are any: on the bar where the most happens, heard over the whole song.
    const block = Array(8).fill(0); on.forEach((x, b) => { block[b % 8] += (x & 63) + 0.5 * turn[b]; }); const half = [0, 1, 2, 3].map((k) => block[k] + block[k + 4]), four = half.indexOf(Math.max(...half)), eight = block[four] >= block[four + 4] ? four : four + 4; t.phrase = eight;
    on.forEach((x, b) => { if ((x & 63) - loops.at.has(b) > 0 && b % 4 === four) on[b]++; }); // a loop that merely starts over doesn't prove itself
    t.signs = bars.map((i, b) => ({ at: t.anchor + i * P, n: on[b] & 63 })); t.peak = t.best;
    return cues(t);
  }
  // Adds what the voice tells, and lets the strong points of the song fall on real cues instead of an even grid.
  function cues(t) {
    if (!t.signs?.length) { t.cues = []; return t; }
    const e = t.ear, v = t.voice, P = 60 / t.bpm, sing = (at, k) => { const i = Math.round((at - e.from) / e.step) + k; return v[i] > 50; };
    t.cues = t.signs.map(({ at, n }) => {
      if (v) { const now = sing(at, 0), before = [1, 2, 3, 4].some((k) => sing(at, -k)), quiet = (a, b) => { for (let k = a; k < b; k++) if (sing(at, k)) return false; return true; }; if (before && !now && quiet(0, 2)) n++; if ((before && quiet(0, 8)) || (!sing(at, -1) && quiet(-8, -1) && (now || sing(at, 1)))) n++; }
      return { at: Math.round(at * 1000) / 1000, n };
    }).filter((c) => c.n > 0);
    const snap = (at, reach) => t.cues.filter((c) => Math.abs(c.at - at) < reach * P + 0.1 && c.n > 1).sort((x, y) => y.n - x.n || Math.abs(x.at - at) - Math.abs(y.at - at))[0]?.at ?? at, out = (t.out ?? t.end) - ((t.out ?? t.end) - t.in > 150 ? Math.max(64 * P, 75) : 64 * P);
    // The 16-beat steps the DJ leaves by move onto the nearest real cue too, if there is one within two bars.
    t.steps ??= t.parts; const list = t.steps.map((p) => ({ ...p, at: snap(p.at, 8) })); t.parts = list.filter((p, i) => !i || p.at > list[i - 1].at + 4 * P);
    const best = snap(t.peak, 16); t.best = best <= out || best <= t.peak ? Math.max(t.in, best) : t.peak;
    return t;
  }
  // How good a place this is to change songs, from 0 to 1.
  const cueAt = (t, pos) => { let n = 0; for (const c of t.cues ?? []) if (Math.abs(c.at - pos) < 0.6 * 60 / t.bpm) n = Math.max(n, c.n); return Math.min(n, 3) / 3; };

  // Where the beat really starts and stops. Talking, film scenes and ambient intros have no steady beat,
  // so their onsets don't pile up on the beat.
  function groove(t, beats) {
    const P = 60 / t.bpm, at = (i) => t.anchor + i * P, win = [];
    for (let i = 0; i + 16 <= beats; i += 4) win.push(fold(t, at(i), at(i + 16), t.drifts ? undefined : t.anchor, 0.1).contrast);
    if (win.length < 6) return;
    const body = [...win].sort((a, b) => a - b)[win.length >> 1], limit = Math.max(2.4, body * 0.4);
    if (body < 3) return; // no steady drums anywhere, so nothing to go by
    const on = win.map((c) => c > limit), run = (k, d) => on[k] && on[k + d] && on[k + 2 * d];
    const first = on.findIndex((_, k) => run(k, 1)), last = on.findLastIndex((_, k) => run(k, -1));
    if (first < 0 || last <= first) return;
    // Inside those windows, find the first and last beats that are actually hit.
    const hit = (i) => { let m = 0; for (let j = Math.max(0, Math.round((at(i) - 0.12 * P) * t.fps)); j <= (at(i) + 0.12 * P) * t.fps && j < t.onset.length; j++) m = Math.max(m, t.onset[j]); return m; };
    const typical = (a) => { const v = Array.from({ length: 16 }, (_, k) => hit(a + k)).sort((x, y) => x - y); return v[8] * 0.5; };
    const past = (i) => (((i - t.down) % 4) + 4) % 4; // beats since the last downbeat
    let a = first * 4, b = last * 4 + 16; const la = typical(a + 16), lb = typical(last * 4 - 8);
    while (a < first * 4 + 16 && [0, 1, 2, 3].filter((k) => hit(a + k) > la).length < 3 + (hit(a) > la ? 0 : 9)) a++;
    while (b > last * 4 && [1, 2, 3, 4].filter((k) => hit(b - k) > lb).length < 3 + (hit(b - 1) > lb ? 0 : 9)) b--;
    t.in = at(a) - t.start < 2 * P ? t.start : at(a + (4 - past(a)) % 4); t.out = Math.min(t.end, at(b + 1 - past(b + 1)));
    if (t.out - t.in < 32 * P) { t.in = t.start; t.out = t.end; }
  }

  // Takes the beats and bar starts a neural tracker heard (seconds) and turns them into Mixbandit's own exact grid.
  // The network decides which tempo, which beat and which bar; the onsets decide the milliseconds.
  function adopt(t, { beats, downs }) {
    if (!beats || beats.length < 24) return t;
    const gaps = beats.slice(1).map((b, i) => b - beats[i]), mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1], even = gaps.filter((g) => Math.abs(g / mid - 1) < 0.12);
    if (even.length < 0.7 * gaps.length) return t; // it isn't sure itself
    let P = even.reduce((s, g) => s + g, 0) / even.length, k = 1; while (60 / P > 180) { P *= 2; k *= 2; } while (60 / P < 70) { P /= 2; k /= 2; } // k: network beats in one of ours
    const same = Math.abs(t.bpm * P / 60 - 1) < 0.02;
    if (!same) t.bpm = refine(t, 60 / P, 60 / P * 0.02);
    P = 60 / t.bpm;
    // Where the beat falls: every second or fourth network beat may be ours, so try each and keep the one with the most bar starts on it.
    const near = (x, a) => { const d = (((x - a) % P) + P) % P; return Math.min(d, P - d); };
    const phase = (list) => { let re = 0, im = 0; for (const b of list) { re += Math.cos(2 * Math.PI * b / P); im += Math.sin(2 * Math.PI * b / P); } return ((Math.atan2(im, re) / (2 * Math.PI) * P) + P) % P; };
    const hint = phase(downs.length > 7 ? downs : beats.filter((_, i) => i % Math.max(1, k) === 0)), g = fold(t, 0, t.duration, hint, 0.12);
    t.anchor = near(g.phase, hint) < 0.05 ? g.phase : hint; t.drifts = drifts(t);
    const fits = beats.filter((b) => near(b, t.anchor) < 0.06 || (k > 1 && near(b, t.anchor + P / 2) < 0.06)).length / beats.length;
    // Beats in a bar, and which one is first.
    const per = downs.slice(1).map((d, i) => Math.round((d - downs[i]) / P)), count = {}; for (const n of per) if (n > 0 && n < 13) count[n] = (count[n] ?? 0) + 1;
    const usual = +(Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 4), share = (count[usual] ?? 0) / Math.max(1, per.length), vote = [0, 0, 0, 0]; t.meter = (usual === 3 || usual === 6) && share > 0.7 ? 3 : share < 0.5 ? 0 : 4; // 0: it can't tell
    for (const d of downs) vote[((Math.round((d - t.anchor) / P) % 4) + 4) % 4]++;
    if (t.meter === 3) { const w = [0, 0, 0]; for (const d of downs) w[((Math.round((d - t.anchor) / P) % 3) + 3) % 3]++; t.three = w.indexOf(Math.max(...w)); } // bar one in a waltz
    if (t.turns && !same) t.turns = null;
    const e = t.turns ?? [0, 0, 0, 0], top = Math.max(1e-9, ...e); if (k > 1) for (let i = 0; i < 4; i++) vote[i] += 0.3 * downs.length * e[i] / top; // half tempo: two beats tie, harmony breaks it
    t.down = vote.indexOf(Math.max(...vote)); t.confidence = Math.max(t.confidence, fits > 0.8 ? 3 : 0); t.sure = fits; t.net = true;
    return layout(t, true);
  }

  // Which stretches the beat model hears: the middle, and if that isn't clear, around three quarters. 29.5 seconds is two
  // helpings for the model; 30 would already be three.
  const LISTEN = 29.5, windows = (dur) => { const end = Math.max(0, dur - LISTEN), mid = end / 2, late = Math.min(end, dur * 0.75 - LISTEN / 2); return late - mid > 5 ? [mid, late] : [mid]; };
  // Settles the grid from one or two stretches the beat model heard. One clear answer is enough. Otherwise the second stretch
  // decides, and when the two don't tell the same story the grid is marked `shaky`, so nothing is beat-matched on it.
  const clear = (t) => !!t.net && t.sure >= 0.85 && t.meter > 0;
  function settle(t, [first, second]) {
    const one = adopt({ ...t }, first); if (clear(one) || !second) return one;
    const two = adopt({ ...t }, second), best = clear(two) || !one.net ? two : one;
    best.shaky = one.net && two.net ? !sameGrid(one, two) : !clear(best); return best;
  }
  // Same beat, same bar? Half or double tempo is still the same beat.
  function sameGrid(a, b) {
    const r = [1, 2, 0.5].find((k) => Math.abs(b.bpm / a.bpm / k - 1) < 0.02); if (!r || (a.meter && b.meter && a.meter !== b.meter)) return false;
    const P = 60 / Math.max(a.bpm, b.bpm), one = (t, s) => { const bar = 240 / t.bpm, d = t.anchor + t.down * 60 / t.bpm; return d + Math.round((s - d) / bar) * bar; }, apart = (x, step) => Math.abs(x - Math.round(x / step) * step), mid = a.duration / 2, gap = one(a, mid) - one(b, mid);
    return apart(gap, P) < 0.07 && (a.meter === 3 || apart(gap, 240 / Math.max(a.bpm, b.bpm)) < 0.1);
  }

  // Beat grid corrections made by hand. They switch off the local drift correction.
  function scaleGrid(t, k) { const at = t.anchor + t.down * 60 / t.bpm; t.bpm *= k; return setDown(t, at); }
  function shiftGrid(t, sec) { return setDown(t, t.anchor + t.down * 60 / t.bpm + sec); }
  function setDown(t, pos) {
    const P = 60 / t.bpm, i = Math.floor(pos / P);
    t.anchor = pos - i * P; t.down = i % 4; t.manual = true; t.shaky = false;
    return layout(t, true);
  }
  function setTempo(t, bpm, pos) { t.bpm = refine(t, bpm, bpm * 0.015); t.confidence = Math.max(t.confidence, 3); return setDown(t, pos); }
  function refine(t, bpm, span) {
    let best = -1, out = bpm, mean = 0; const n = t.onset.length; for (const v of t.onset) mean += v / n;
    const power = (hz) => { const st = 2 * Math.PI * hz / t.fps, cs = Math.cos(st), sn = Math.sin(st); let re = 0, im = 0, u = 1, v = 0; for (let i = 0; i < n; i++) { const o = t.onset[i] - mean; re += o * u; im += o * v; const w = u * cs - v * sn; v = u * sn + v * cs; u = w; } return re * re + im * im; };
    // Low harmonics find the peak, high ones pin it down.
    const search = (from, to, by, harmonics) => { best = -1; for (let q = from; q <= to; q += by) { let s = 0; for (const h of harmonics) s += power(q / 60 * h); if (s > best) { best = s; out = q; } } };
    search(bpm - span, bpm + span, 0.05, [1, 2, 4]);
    search(out - 0.5, out + 0.5, 0.01, [1, 2, 3, 4, 6, 8]);
    return out;
  }

  // 32-beat phrases, the drop, and the point where the outro begins.
  function structure(t, L, F, H, beats) {
    const M = F.map((f, i) => Math.sqrt(Math.max(0, f * f - L[i] * L[i])));
    const P = 60 / t.bpm, avg = (v, a, b) => { a = Math.max(0, a); b = Math.min(beats, b); let s = 0; for (let i = a; i < b; i++) s += v[i]; return b > a ? s / (b - a) : 0; };
    const score = new Array(8).fill(0);
    for (let i = t.down + 4, bar = 1; i + 8 <= beats; i += 4, bar++) for (const v of [L, F]) score[bar % 8] += (avg(v, i, i + 8) - avg(v, i - 8, i)) ** 2;
    t.phrase = score.indexOf(Math.max(...score));
    const level = (i) => avg(L, i, i + 16) + avg(F, i, i + 16);
    // The outro starts where the energy drops for good. A breakdown comes back up, so it doesn't count.
    const stays = (i) => { for (let j = i; j + 16 <= beats && t.anchor + j * P < t.out - 12 * P; j += 16) if (level(j) > 0.85 * level(i - 16)) return false; return true; };
    const length = t.out - t.in, phrases = [], room = length > 150 ? Math.max(64 * P, 75) : 64 * P; // enough left to play after the best part
    let up = 0.12, fall = 0.12;
    for (let i = t.down + t.phrase * 4; i < beats; i += 32) {
      const at = t.anchor + i * P, d = level(i) - level(i - 16);
      if (at < t.in - P) continue;
      if (i >= 16 && at < t.in + length * 0.4 && d > up) { up = d; t.drop = at; }
      if (at > t.in + length * 0.6 && at < t.out - 16 * P && -d > fall && stays(i)) { fall = -d; t.outro = at; }
      if (at <= t.in + length * 0.6 && at <= t.out - room) phrases.push({ at, v: [avg(L, i, i + 32), avg(M, i, i + 32), avg(H, i, i + 32)] });
    }
    // The best part: the first phrase that is about as strong as the track gets, with enough left to play.
    // Bass, mids and highs each count against their own peak, or the kick drum would drown out the rest.
    const top = [0, 1, 2].map((k) => Math.max(1e-9, ...phrases.map((p) => p.v[k]))), power = (p) => p.v.reduce((s, v, k) => s + v / top[k], 0), peak = Math.max(...phrases.map(power));
    t.best = Math.max(t.in, phrases.find((p) => power(p) > peak * 0.95)?.at ?? t.in);
    if (t.drop < t.in) t.drop = t.in;
    // The whole track in 16-beat steps: how full it sounds and how much bass there is, from 0 to 1.
    const raw = [];
    for (let i = t.down + t.phrase * 4 - 32; i + 8 <= beats; i += 16) { const at = t.anchor + i * P; if (at > t.in - P && at < t.out - 4 * P) raw.push({ at, v: [avg(L, i, i + 16), avg(M, i, i + 16), avg(H, i, i + 16)] }); }
    const most = [0, 1, 2].map((k) => Math.max(1e-9, ...raw.map((p) => p.v[k]))), sum = (p) => p.v.reduce((s, v, k) => s + v / most[k], 0), full = Math.max(1e-9, ...raw.map(sum));
    t.parts = raw.map((p) => ({ at: p.at, power: sum(p) / full, bass: p.v[0] / most[0] }));
    t.outro = Math.min(t.outro, t.out);
  }

  // How a song sounds, in 32 numbers: the usual shape of its spectrum and how much that shape moves (16 MFCCs, mean and spread).
  function tone(x, sr) {
    const N = 1024, M = 32, K = 16, re = new Float64Array(N), im = new Float64Array(N), mel = (f) => 2595 * Math.log10(1 + f / 700), hz = (m) => 700 * (10 ** (m / 2595) - 1);
    const pts = Array.from({ length: M + 2 }, (_, i) => hz(mel(40) + (mel(sr * 0.48) - mel(40)) * i / (M + 1)) * N / sr), sum = new Float64Array(K), sq = new Float64Array(K); let n = 0;
    const loud = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length) || 1;
    for (let o = 0; o + N <= x.length; o += 4 * N) {
      for (let i = 0; i < N; i++) { re[i] = x[o + i] / loud * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } fft(re, im);
      const e = Float64Array.from({ length: M }, (_, m) => { let v = 1e-4; for (let k = Math.ceil(pts[m]); k < pts[m + 2]; k++) v += (re[k] * re[k] + im[k] * im[k]) * (k < pts[m + 1] ? (k - pts[m]) / (pts[m + 1] - pts[m]) : (pts[m + 2] - k) / (pts[m + 2] - pts[m + 1])); return Math.log(v); });
      for (let k = 0; k < K; k++) { let c = 0; for (let m = 0; m < M; m++) c += e[m] * Math.cos(Math.PI * (k + 1) * (m + 0.5) / M); sum[k] += c; sq[k] += c * c; } n++;
    }
    return n ? [...Array.from(sum, (v) => v / n), ...Array.from(sq, (v, k) => Math.sqrt(Math.max(0, v / n - (sum[k] / n) ** 2)))].map((v) => +v.toFixed(3)) : null;
  }
  // How loud a song is to the ear, as broadcasters measure it (ITU-R BS.1770): highs count more, deep bass hardly, and quiet
  // passages not at all. `loud`, the plain strength of the signal, overrates songs with a lot of bass.
  function volume(x, sr) {
    const two = (f, Q, make) => { const K = Math.tan(Math.PI * f / sr), a0 = 1 + K / Q + K * K; return [...make(K, Q).map((b) => b / a0), 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]; }, V = 1.58489, W = 1.258721;
    const list = [two(1681.974, 0.7071752, (K, Q) => [V + W * K / Q + K * K, 2 * (K * K - V), V - W * K / Q + K * K]), two(38.13547, 0.5003270, () => [1, -2, 1])]; list[1][0] = list[1][2] = 1; list[1][1] = -2;
    const [[a0, a1, a2, a3, a4], [, , , b3, b4]] = list, B = Math.round(0.4 * sr), H = B >> 2, sum = new Float64Array(Math.floor(x.length / H)); let p = 0, q = 0, r = 0, s = 0, u = 0, v = 0;
    for (let i = 0; i < sum.length * H; i++) { const y = a0 * x[i] + a1 * p + a2 * q - a3 * r - a4 * s, z = y - 2 * r + s - b3 * u - b4 * v; q = p; p = x[i]; s = r; r = y; v = u; u = z; sum[(i / H) | 0] += z * z; }
    const e = []; for (let k = 0; k + 4 <= sum.length; k++) { const m = (sum[k] + sum[k + 1] + sum[k + 2] + sum[k + 3]) / (4 * H); if (m > 1e-7) e.push(m); } if (!e.length) return 0;
    const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length, gate = mean(e) / 10; return Math.sqrt(mean(e.filter((m) => m > gate)));
  }

  // Do two songs come from different worlds, going by the genre in their tags? 1 if they do, 0 if they share one or nobody knows.
  const VAGUE = /^(other|unknown|misc|music|soundtrack|game|musical|various|top|general|instrumental|vocal|the|and|new|old|world|best|free)$/, KIN = [['club', 'house techno trance dance edm electronic electronica electro eurodance rave dubstep garage breakbeat bass dnb jungle disco'], ['rap', 'hip hop hiphop trap drill rnb urban'], ['folk', 'narodna narodno novokomponovana starogradska balkan ethnic etno kolo trubači turbofolk'], ['rock', 'metal punk grunge'], ['soul', 'funk soul blues jazz swing']];
  const worlds = (genre) => { const w = (genre ?? '').toLowerCase().replace(/r\s*&\s*b/g, 'rnb').split(/[^\p{L}]+/u).filter((x) => x.length > 1 && !VAGUE.test(x)); for (const [name, list] of KIN) if (list.split(' ').some((x) => w.includes(x))) w.push(name); return w; };
  function strangers(a, b) { const x = worlds(a), y = worlds(b); return x.length && y.length && !x.some((g) => y.includes(g)) ? 1 : 0; }

  // How different two songs of this library sound: 0 twins, 0.5 an average pair, 1 opposites. Build it again when the library changes.
  function earshot(tracks) {
    const list = tracks.filter((t) => t.info?.tone), D = list[0]?.info.tone.length ?? 0, mid = new Float64Array(D), dev = new Float64Array(D);
    for (let k = 0; k < D; k++) { for (const t of list) mid[k] += t.info.tone[k] / list.length; for (const t of list) dev[k] += (t.info.tone[k] - mid[k]) ** 2 / list.length; dev[k] = Math.sqrt(dev[k]) || 1; }
    const gap = (a, b) => { let s = 0; for (let k = 0; k < D; k++) s += ((a.tone[k] - b.tone[k]) / dev[k]) ** 2; return Math.sqrt(s / D); }, seen = [];
    for (let i = 0; i < 600 && list.length > 2; i++) { const a = list[(i * 7919) % list.length], b = list[(i * 104729 + 13) % list.length]; if (a !== b) seen.push(gap(a.info, b.info)); } seen.sort((x, y) => x - y);
    return (a, b) => { if (!a?.tone || !b?.tone || seen.length < 20) return 0.5; const d = gap(a, b); let lo = 0, hi = seen.length; while (lo < hi) { const m = (lo + hi) >> 1; if (seen[m] < d) lo = m + 1; else hi = m; } return lo / seen.length; };
  }

  // How much the harmony changes on each of the four beats, as one number per beat position.
  function turns(x, sr, t) {
    const P = 60 / t.bpm, N = 8192, L = Math.min(N, Math.round(P * sr * 0.8)), re = new Float64Array(N), im = new Float64Array(N), sum = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
    const from = Math.ceil(45 * N / sr), to = Math.floor(1800 * N / sr), slot = Int8Array.from({ length: to }, (_, k) => { const f = Math.max(1, k) * sr / N; return (((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12) + (f < 180 ? 0 : 12); });
    let was = null;
    for (let b = 0; ; b++) {
      const o = Math.round((t.anchor + (b + 0.12) * P) * sr); if (o + L > x.length) break;
      re.fill(0); im.fill(0); for (let i = 0; i < L; i++) re[i] = x[o + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / L));
      fft(re, im);
      const c = new Float64Array(24); for (let k = from; k < to; k++) c[slot[k]] += Math.hypot(re[k], im[k]);
      for (const h of [0, 12]) { let e = 1e-9; for (let k = h; k < h + 12; k++) e += c[k] * c[k]; e = Math.sqrt(e); for (let k = h; k < h + 12; k++) c[k] /= e; }
      if (was) { let s = 0; for (let k = 0; k < 24; k++) s += c[k] * was[k]; sum[b % 4] += 1 - s / 2; cnt[b % 4]++; }
      was = c;
    }
    return cnt[3] ? sum.map((s, i) => s / cnt[i]) : null;
  }

  // Musical key from the pitch-class profile (Krumhansl), shown as a Camelot code.
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function findKey(x, sr) {
    const N = 4096, chroma = new Float64Array(12), re = new Float64Array(N), im = new Float64Array(N);
    const step = Math.max(N, Math.floor(x.length / 400));
    for (let o = 0; o + N <= x.length; o += step) {
      for (let i = 0; i < N; i++) { re[i] = x[o + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im);
      const mag = (i) => Math.hypot(re[i], im[i]);
      for (let i = Math.ceil(100 * N / sr); i < 2000 * N / sr; i++) {
        const m = mag(i), l = mag(i - 1), r = mag(i + 1); if (m <= l || m < r) continue;
        const f = (i + 0.5 * (l - r) / (l - 2 * m + r || 1)) * sr / N;
        chroma[((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12] += Math.sqrt(m);
      }
    }
    const corr = (prof, k) => { const mp = prof.reduce((a, b) => a + b) / 12, mc = chroma.reduce((a, b) => a + b) / 12; let s = 0, u = 0, v = 0; for (let i = 0; i < 12; i++) { const a = prof[i] - mp, b = chroma[(i + k) % 12] - mc; s += a * b; u += a * a; v += b * b; } return s / Math.sqrt(u * v || 1); };
    let best = -1, key = null;
    for (let k = 0; k < 12; k++) for (const minor of [false, true]) { const c = corr(minor ? MIN : MAJ, k); if (c > best) { best = c; key = { root: k, minor }; } }
    return best > 0.4 ? key : null;
  }
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const w = -2 * Math.PI / len, h = len >> 1;
      for (let k = 0; k < h; k++) { const c = Math.cos(w * k), s = Math.sin(w * k);
        for (let i = k; i < n; i += len) { const j = i + h, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } }
    }
  }
  const camelot = (k, shift = 0) => { const major = ((k.root + (k.minor ? 3 : 0) + shift) % 12 + 12) % 12; return { n: (major * 7 + 7) % 12 + 1, l: k.minor ? 'A' : 'B' }; };
  const keyName = (k) => { if (!k) return ''; const c = camelot(k); return c.n + c.l; };
  // 0 = same key, 1 = compatible neighbour, more = clash. Includes the pitch shift caused by the tempo change.
  function keyClash(a, ra, b, rb) {
    if (!a || !b) return 1.5;
    const x = camelot(a, Math.round(12 * Math.log2(ra))), y = camelot(b, Math.round(12 * Math.log2(rb)));
    const d = Math.abs(x.n - y.n), step = Math.min(d, 12 - d);
    return step + (x.l !== y.l ? 1 : 0);
  }

  // Fold the onsets onto a single beat and find where the hit is.
  // With a hint, only look that close to it (as a fraction of a beat).
  function fold(t, from, to, hint, reach) {
    const P = 60 / t.bpm, B = 64, bins = new Float32Array(B), cnt = new Float32Array(B);
    for (let i = Math.max(0, Math.floor(from * t.fps)); i < Math.min(t.onset.length, to * t.fps); i++) {
      const b = Math.floor((((i + 0.5) / t.fps / P) % 1) * B); bins[b] += t.onset[i]; cnt[b]++;
    }
    const v = bins.map((x, i) => x / (cnt[i] || 1));
    const sm = v.map((_, i) => (v[(i + B - 1) % B] + 2 * v[i] + v[(i + 1) % B]) / 4);
    const near = (i) => { if (hint === undefined) return true; const d = Math.abs((i + 0.5) / B - hint / P); return Math.min(d, 1 - d) <= reach; };
    let m = -1, sum = 0; for (let i = 0; i < B; i++) { sum += sm[i]; if (near(i) && (m < 0 || sm[i] > sm[m])) m = i; }
    const l = sm[(m + B - 1) % B], r = sm[(m + 1) % B], den = l - 2 * sm[m] + r;
    const off = den ? 0.5 * (l - r) / den : 0;
    return { phase: (((m + 0.5 + off) / B + 1) % 1) * P, contrast: sum ? sm[m] / (sum / B) : 0 };
  }

  const steady = (t) => t.bpm > 0 && t.confidence > 2;
  // May two tracks be beat-matched? Not on a grid nobody is sure of, and a waltz only with a waltz.
  const mates = (a, b) => steady(a) && steady(b) && !a.shaky && !b.shaky && (a.meter === 3) === (b.meter === 3);

  // Does the beat wander off the grid? Most tracks are made to a click and don't, and there the grid
  // is more exact than anything measured in a breakdown.
  function drifts(t) {
    const P = 60 / t.bpm, off = [];
    for (let s = 0; s + 16 < t.duration; s += 8) { const f = fold(t, s, s + 16, t.anchor, 0.2); if (f.contrast > 3) { const d = Math.abs(f.phase - t.anchor); off.push(Math.min(d, P - d)); } }
    return off.sort((a, b) => a - b)[Math.floor(off.length * 0.75)] > 0.015;
  }

  // Nearest beat, corrected locally for tracks that drift a little.
  function beatNear(t, pos) {
    const P = 60 / t.bpm, f = t.manual || !t.drifts ? null : fold(t, pos - 8, pos + 8, t.anchor, 0.2), ph = f?.contrast > 2 ? f.phase : t.anchor;
    const time = ph + Math.round((pos - ph) / P) * P;
    const i = Math.round((time - t.anchor) / P) - t.down;
    return { time, inBar: ((i % 4) + 4) % 4 };
  }
  function downbeatAfter(t, pos, len = 4) {
    const P = 60 / t.bpm, b = beatNear(t, pos), i = Math.round((b.time - t.anchor) / P) - t.down - (len > 4 ? t.phrase * 4 : 0);
    let time = b.time + ((len - ((i % len) + len) % len) % len) * P;
    while (time < pos - 0.02) time += len * P;
    while (time - len * P >= pos - 0.02) time -= len * P;
    return time;
  }

  // How far a track's speed may be bent to match another: 8%, or next to nothing when songs keep their own tempo.
  const reach = (b) => (b.own ? 0.004 : 0.08);
  // Playback rate that puts track b on this tempo, allowing half and double time.
  function matchRate(bpm, b) {
    const r = bpm / b.bpm;
    return [r, r * 2, r / 2].sort((x, y) => Math.abs(Math.log(x)) - Math.abs(Math.log(y)))[0];
  }

  // When to leave a track: at the outro, before the end, or after the chosen play time.
  function mixOut(t, beats, maxPlay = Infinity, entered = t.start) {
    const len = steady(t) ? beats * 60 / t.bpm : 6;
    const out = t.out ?? t.end;
    return Math.max(Math.min(entered + 10, out - len), Math.min(t.outro, out - len, entered + maxPlay));
  }

  // The track as seen from where it should come in: 'start', 'beat' or 'best'.
  function entry(t, mode) {
    if (t.marks?.in != null) return { ...t, start: t.in ?? t.start, drop: t.marks.in, fixed: true, marked: true }; // the listener's own flag beats everything
    if (mode === 'start') return { ...t, drop: t.start, fixed: true }; // exactly there, as asked
    const start = t.in ?? t.start;
    return { ...t, start, drop: mode === 'best' ? t.best ?? start : start };
  }

  // Transition styles:
  //  blend  - long mix with a bass swap, when the keys work together
  //  filter - shorter, the old track leaves through a filter, when the keys clash
  //  echo   - the old track echoes out and the new one lands on its drop, when tempos can't match
  function planMix({ a, aPos, aRate, b, now, from = aPos, beats = 32, phrase = false, style, lock = false }) {
    const min = Math.max(from, aPos + 0.25 * aRate), over = a.out > min ? a.out + 0.1 : a.duration, left = (p) => (over - p) / aRate;
    const beat = steady(a) ? 60 / (a.bpm * aRate) : 0.5;
    const rate = mates(a, b) ? matchRate(a.bpm * aRate, b) : 0;
    const synced = rate > 0 && Math.abs(rate - 1) <= reach(b);
    const kind = !synced ? 'echo' : style ?? (keyClash(a.key, lock ? 1 : aRate, b.key, lock ? 1 : rate) <= 1.5 ? 'blend' : 'filter');
    const count = kind === 'blend' ? beats : kind === 'filter' ? Math.min(16, beats) : 4;
    let p = min;
    if (steady(a)) {
      if (phrase) p = downbeatAfter(a, min, 32);
      if (!phrase || left(p) < count * beat) p = downbeatAfter(a, min);
      if (left(p) < 1) p = min;
    }
    const dur = Math.max(0.3, Math.min(count * beat, left(p) - 0.05)), when = now + (p - aPos) / aRate;
    const cut = (pos) => ({ kind: 'echo', when, dur: Math.min(dur, 4 * beat), bStart: when + Math.min(dur, 4 * beat), bPos: pos < b.duration * 0.8 ? Math.max(0, pos) : 0, bRate: synced ? rate : 1, synced });
    if (kind === 'echo') return cut(b.drop);
    // Start the new track so that its drop lands exactly when the old one is gone.
    const first = Math.max(0, downbeatAfter(b, b.start)), lead = count * 60 / b.bpm;
    const bPos = b.drop - lead >= first - 0.02 ? Math.max(0, downbeatAfter(b, b.drop - lead)) : first;
    if (bPos + dur * rate > b.duration - 2) return cut(b.start); // too short to blend: it would run out mid-mix
    return { kind, when, dur, bStart: when, bPos, bRate: rate, synced };
  }

  // What a bar sounds like from `pos` on: 16 steps of bass hits and 16 of snares and hats, averaged over `bars`.
  function groovePrint(t, pos, bars = 8) {
    const step = 15 / t.bpm, out = [new Float32Array(16), new Float32Array(16)];
    [t.low, t.high].forEach((v, band) => {
      for (let k = 0; k < bars * 16; k++) {
        const c = (pos + k * step) * t.fps, from = Math.max(3, Math.round(c - step * t.fps * 0.4)), to = Math.min(v.length, Math.round(c + step * t.fps * 0.4)); let m = 0;
        for (let i = from; i < to; i++) m = Math.max(m, v[i] - v[i - 3]);
        out[band][k % 16] += m / bars;
      }
      const mean = out[band].reduce((s, x) => s + x, 0) / 16; let e = 1e-9; out[band].forEach((x, i) => { out[band][i] = x - mean; e += (x - mean) ** 2; }); const n = Math.sqrt(e); out[band].forEach((x, i) => { out[band][i] = x / n; });
    });
    return out;
  }
  // Two tracks can share a tempo and still gallop, when the real accents fall between each other's beats.
  // Returns how many 16ths to move b so the grooves lock, and how well they fit before and after.
  function lockGrooves(a, aPos, b, bPos) {
    const x = groovePrint(a, aPos), y = groovePrint(b, bPos), fit = (s) => { let v = 0; for (let i = 0; i < 16; i++) v += 0.6 * x[0][i] * y[0][(i + s) % 16] + 0.4 * x[1][i] * y[1][(i + s) % 16]; return v; };
    // Staying put is best when in doubt; whole beats come before half beats.
    const options = [[0, 0], [8, 0.08], [4, 0.12], [12, 0.12], [2, 0.12], [14, 0.12], [6, 0.16], [10, 0.16]].map(([s, cost]) => ({ steps: s > 8 ? s - 16 : s, fit: fit(s), score: fit(s) - cost })).sort((p, q) => q.score - p.score);
    return { steps: options[0].steps, before: fit(0), after: options[0].fit };
  }

  // How loud a stretch is, against the track's own loud level.
  function loudAt(t, pos, sec = 8) {
    let s = 0, n = 0; for (let i = Math.max(0, Math.round(pos * t.fps)); i < Math.min(t.full.length, (pos + sec) * t.fps); i++) { s += t.full[i] ** 2; n++; }
    return n ? Math.sqrt(s / n) / 63.75 : 0;
  }
  // The same on a scale that is fair between tracks once their volume is evened out.
  const levelAt = (t, pos, sec) => loudAt(t, pos, sec) * (t.volume ? 0.907 * t.loud / t.volume : 1);
  // Moving a track by a semitone or so can make two keys fit. Returns the smallest move that helps.
  function tune(a, b) {
    if (!a || !b) return { shift: 0, clash: 1.5 };
    return [0, 1, -1].map((n) => ({ shift: n, clash: keyClash(a, 1, { ...b, root: (b.root + n + 12) % 12 }, 1) })).sort((x, y) => Math.max(1, x.clash) + Math.abs(x.shift) * 0.45 - Math.max(1, y.clash) - Math.abs(y.shift) * 0.45)[0];
  }

  // The same song often sits in a library twice, as another file or with "(Official Video)" in its name.
  const songOf = (t) => (t.title ? `${t.artist ?? ''}|${t.title}`.toLowerCase().replace(/[([][^)\]]*[)\]]/g, '').replace(/[^\p{L}\p{N}|]+/gu, ' ').trim() : t);
  // How many tracks have to pass before one may return: most of the library, and at least 30 when there are enough.
  const restFor = (n) => Math.max(1, Math.floor(n * 0.6), Math.min(30, n - 5));

  // Next track by tempo, key and wanted energy, skipping recent ones.
  function pickNext(tracks, current, rate, recent, want = 5, lock = false, random = null, clash = null) {
    const pool = tracks.filter((t) => t.info && t !== current);
    const lately = new Set(recent.map(songOf)), fresh = pool.filter((t) => !recent.includes(t) && !lately.has(songOf(t)) && !(current && songOf(t) === songOf(current)));
    const list = fresh.length ? fresh : [...pool].sort((x, y) => recent.lastIndexOf(x) - recent.lastIndexOf(y)).slice(0, 1);
    const cost = (t) => {
      const e = Math.abs((t.level ?? 5) - want) * 0.25;
      if (!current?.info) return e;
      const ok = mates(t.info, current.info), r = ok ? matchRate(current.info.bpm * rate, t.info) : 1;
      const off = ok ? Math.abs(r - 1) : 0.15;
      return e + off * 20 + (off > 0.08 ? 1.5 : 0) + Math.min(3, lock ? tune(current.info.key, t.info.key).clash + Math.abs(tune(current.info.key, t.info.key).shift) * 0.4 : keyClash(current.info.key, rate, t.info.key, r)) * 0.35;
    };
    const ranked = list.map((t) => ({ t, c: cost(t) })).sort((x, y) => x.c - y.c);
    if (random === 'list' && clash) for (const x of ranked) x.c += clash(x.t); // how badly it goes with this one, as the ear and the tags say
    if (random === 'list') return ranked.sort((x, y) => x.c - y.c).slice(0, 14).map((x) => x.t);
    if (!random || ranked.length < 2) return ranked[0]?.t ?? null;
    // Several tracks usually fit about as well. Choosing among them keeps two nights from sounding the same.
    const good = ranked.filter((x) => x.c < ranked[0].c + (current ? 0.8 : 1)).slice(0, 12), weight = (x) => Math.exp((ranked[0].c - x.c) / 0.4);
    let r = random() * good.reduce((s, x) => s + weight(x), 0);
    return good.find((x) => (r -= weight(x)) <= 0)?.t ?? good[0].t;
  }

  const DEMOS = [
    { name: 'Cold Bassline', bpm: 120, root: 45, chords: [0, -4, 3, -2], lead: 0 },
    { name: 'Night Tram', bpm: 124, root: 43, chords: [0, 3, -4, -2], lead: 1 },
    { name: 'Skylight', bpm: 126, root: 41, chords: [0, 5, 3, -2], lead: 2 },
    { name: 'First Light', bpm: 129, root: 48, chords: [0, -2, -4, 3], lead: 3 },
  ];
  function demo(i, sr = 44100, bars = 48) {
    const d = DEMOS[i], P = 60 / d.bpm, n = Math.ceil(bars * 4 * P * sr), L = new Float32Array(n), R = new Float32Array(n);
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);
    const riff = [[0, 7, 12, 7, 15, 12, 7, 3], [12, 0, 7, 0, 15, 0, 12, 10], [0, 3, 7, 12, 15, 19, 15, 12], [7, 7, 12, 0, 10, 0, 12, 15]][d.lead];
    let seed = 7 + i, hp = 0;
    const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741824 - 1;
    for (let s = 0; s < n; s++) {
      const t = s / sr, beat = t / P, bar = Math.floor(beat / 4), bt = (beat % 1) * P, six = Math.floor(beat * 4), st = (beat * 4 % 1) * P / 4;
      const brk = bar >= 24 && bar < 28, edge = bar < 8 || bar >= bars - 8;
      const ch = d.root + d.chords[Math.floor(bar / 2) % 4];
      const duck = brk ? 1 : Math.min(1, bt / 0.22);
      let m = 0, side = 0;
      if (!brk) m += 0.85 * Math.sin(2 * Math.PI * (48 * bt + 5.5 * (1 - Math.exp(-bt * 32)))) * Math.exp(-bt * 9);
      const w = noise(), h = w - hp; hp = w;
      if (bar >= 4) m += 0.09 * h * Math.exp(-(((beat + 0.5) % 1) * P) * 28);
      if (!brk && Math.floor(beat) % 2) m += 0.16 * w * Math.exp(-bt * 20);
      if (!edge) {
        const f = hz(ch - 12), ph = f * t % 1;
        if (!brk && six % 4) m += 0.3 * (Math.sin(2 * Math.PI * ph) + 0.4 * Math.sin(4 * Math.PI * ph)) * Math.exp(-st * 6);
        for (const [q, iv] of [0, 3, 7, 10].entries()) { const v = Math.sin(2 * Math.PI * hz(ch + 12 + iv) * t); m += 0.045 * v * duck; side += (q % 2 ? 0.04 : -0.04) * v * duck; }
      }
      if (bar >= 16 && bar < bars - 8) { const f = hz(ch + 24 + riff[six % 8]); m += 0.1 * Math.sin(2 * Math.PI * f * t + 1.5 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-st * 14); }
      L[s] = Math.tanh(m + side) * 0.8; R[s] = Math.tanh(m - side) * 0.8;
    }
    return [L, R];
  }

  return { RATE, HOP, FPS, DEMOS, mono, LISTEN, windows, analyze, adopt, clear, settle, layout, entry, loudAt, levelAt, groovePrint, restFor, lockGrooves, tune, scaleGrid, shiftGrid, setDown, setTempo, beatNear, downbeatAfter, matchRate, mixOut, planMix, pickNext, earshot, strangers, turnings, cues, cueAt, steady, mates, reach, keyName, keyClash, demo };
}
if (typeof module !== 'undefined') module.exports = DJCore();
