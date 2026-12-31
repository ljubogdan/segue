// The DJ's judgement: when to leave a track, which trick to use, and what the band plays over it.
// Pure decisions, no sound. Times are seconds; positions are seconds into a track.
function SegueBrain(C, M) {
  const FADES = Object.keys(M).filter((k) => M[k].type === 'fade'), CUTS = Object.keys(M).filter((k) => M[k].type === 'cut'), OLD = ['blend', 'filter', 'echo', 'double', 'wash', 'loop', 'bridge'];
  const beatOf = (t, rate = 1) => 60 / (t.bpm * rate);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const partBefore = (t, at) => t.parts.filter((p) => p.at < at - 0.1).at(-1);
  const partAt = (t, at) => t.parts.find((p) => Math.abs(p.at - at) < 0.1);
  const lift = (t, at) => { const p = partAt(t, at), q = partBefore(t, at); return p && q ? p.power - q.power : 0; };

  // How long a track gets: stay while it burns, leave when the energy falls, never in the middle of a build-up.
  function leave(a, { entered = a.in, aRate = 1, level = 5, energy = 5, wiggle = 0, maxPlay = null, beats = 32 }) {
    const last = C.mixOut(a, beats, Infinity, entered);
    if (maxPlay !== null) return { at: C.mixOut(a, beats, maxPlay, entered), why: maxPlay === Infinity ? 'the track is ending' : 'its time is up' };
    const ideal = clamp(95 + 8 * (level - 5) + 6 * (energy - 5) + 18 * wiggle, 60, 180);
    let best = null;
    (a.parts ?? []).forEach((p, i) => {
      const sec = (p.at - entered) / aRate, before = a.parts[i - 1];
      if (!before || sec < 40 || p.at > last + 0.1) return;
      const fall = before.power - p.power, peak = a.parts.some((q) => q.at >= entered - 1 && q.at < p.at && q.power > 0.9);
      const score = (fall > 0 ? 2.2 : 3.4) * fall + (peak ? 0.4 : 0) + (before.power < 0.6 ? -0.5 : 0) + (i % 2 === 0 ? 0.2 : 0) - 1.5 * ((sec - ideal) / ideal) ** 2;
      if (!best || score > best.score) best = { at: p.at, score, exact: true, why: fall > 0.12 ? 'the energy drops there' : 'it has had its moment' };
    });
    return best && best.at <= last + 0.1 ? best : { at: Math.min(last, Math.max(entered + 40 * aRate, Math.min(last, entered + 170 * aRate))), why: 'the track is ending' };
  }

  // Two drops at once: only when tempo and key agree and both tracks really have one.
  function doubleDrop(a, b, { entered, aRate, rate, clash }) {
    if (clash > 1 || !C.steady(b) || b.drop - 16 * beatOf(b) < b.start - 0.05 || lift(b, b.drop) < 0.15) return null;
    return (a.parts ?? []).find((p) => { const sec = (p.at - entered) / aRate; return sec > 45 && sec < 200 && p.power > 0.85 && lift(a, p.at) > 0.25 && p.at + 20 * beatOf(a) < a.out; })?.at ?? null;
  }

  // What to do next. `chance` holds a few random numbers, so the same question always gets the same answer.
  function nextMove({ a, b, entered, aRate = 1, lock = true, levelA = 5, levelB = 5, energy = 5, style = 'club', recent = [], maxPlay = null, beats = null, chance = [0.5, 0.5, 0.5], now = false, wish = null }) {
    const out = leave(a, { entered, aRate, level: levelA, energy, wiggle: chance[0] * 2 - 1, maxPlay, beats: beats ?? 32 });
    const both = C.steady(a) && C.steady(b), rate = both ? C.matchRate(a.bpm * aRate, b) : 1, synced = both && Math.abs(rate - 1) <= 0.08;
    const fit = lock && both ? C.tune(a.key, b.key) : { shift: 0, clash: C.keyClash(a.key, aRate, b.key, rate) }, clash = fit.clash, real = both && lift(b, b.drop) > 0.12;
    const drop = synced && !now ? doubleDrop(a, b, { entered, aRate, rate, clash }) : null, wild = style === 'wild' ? 1 : 0, tidy = style === 'clean';
    // The classics first, then everything in the book that suits this pair, this energy and this style.
    const rough = style === 'wild', level = clamp((levelA + levelB + energy) / 3, 1, 10);
    const options = !both ? { wash: 1.5, echo: 1.3 } : synced
      ? { blend: clash <= 1.5 ? 1.9 : 0.2, filter: clash > 1.5 ? 1.9 : 1.2, echo: 1 + wild / 2, ...(!tidy && drop !== null && { double: 3 }) }
      : { echo: 1.1, wash: tidy ? 1.4 : 1, ...(!tidy && Math.abs(Math.log2(rate)) < 0.8 && { bridge: 2.2 }) };
    if (both && rough) options.loop = 1.2;
    if (both) for (const k in M) {
      const r = M[k]; if ((tidy && !r.soft) || (r.wild && !rough) || (r.type === 'fade' && !synced) || (r.words && (tidy || !lock)) || (r.key && clash > 1.5)) continue;
      const off = Math.max(0, r.energy[0] - level, level - r.energy[1]);
      options[k] = r.w + (off ? -0.35 * off : 0.25) + (r.type === 'cut' ? (synced ? -0.05 : 0.3) : 0) + (rough && (r.type === 'cut' || !r.soft) ? 0.35 : 0);
    }
    // Whatever was used lately has to wait: the classics a little, the rest a long time.
    for (const k in options) options[k] -= (M[k] && !M[k].words ? [3, 2.5, 2.1, 1.8, 1.5, 1.3, 1.1, 0.95, 0.8, 0.7, 0.6, 0.5] : [2, 1.4, 1, 0.7, 0.45, 0.25]).reduce((s, v, i) => s + (recent.at(-1 - i) === k ? v : 0), 0);
    Object.keys(options).forEach((k, i) => { options[k] += 0.7 * ((chance[1] * 7.13 + chance[2] * 3.71 + i * 0.618) % 1); });
    let kind = Object.entries(options).sort((x, y) => y[1] - x[1])[0][0];
    if (wish && (['echo', 'wash'].includes(wish) || options[wish] !== undefined || (both && (synced ? wish !== 'bridge' : ['loop', 'bridge', ...CUTS].includes(wish)) && wish !== 'double' && (OLD.includes(wish) || M[wish])))) kind = wish;
    const count = beats ?? (energy >= 8 ? 16 : (tidy ? levelA < 7 && levelB < 7 : levelA < 4 && levelB < 4) ? 64 : 32);
    // If the old track goes nearly silent where we would leave, go 16 beats sooner, while it still carries.
    const step = 16 * beatOf(a); if (out.exact && a.full && C.steady(a) && kind !== 'double' && out.at - step > entered + 30 && C.loudAt(a, out.at, step * 0.75) < 0.4 && C.loudAt(a, out.at - step, step * 0.75) > 0.55) out.at -= step;
    // Who plays along. A little goes a long way, so a clean blend often stays clean.
    const band = [];
    if (!tidy) {
      if ((['blend', 'filter'].includes(kind) || M[kind]?.type === 'fade') && (style === 'wild' || chance[2] < 0.6)) band.push('tops', ...(chance[2] < 0.3 ? ['perc'] : []));
      if (kind === 'blend' && clash === 0 && b.key && chance[1] > 0.6) band.push('drone');
      if ((real || !['blend', 'handoff', 'longride'].includes(kind)) && !M[kind]?.plain) band.push('riser', 'impact');
    }
    // Echoes and loops need something worth repeating, so they grab the last bar before the energy falls.
    const early = out.exact && ['echo', 'loop', 'wash', ...CUTS].includes(kind) && C.steady(a) ? (M[kind]?.beats ?? 4) * beatOf(a) : 0;
    return { kind, chance: chance[0], exact: !!out.exact, leave: kind === 'double' ? drop - 16 * beatOf(a) : out.at - early, why: kind === 'double' ? 'both drops land together' : out.why, drop, count, band, clash, shift: fit.shift, synced };
  }

  // Listens ahead: the quietest moment while one track hands over to the other.
  function quietest(a, aPos, aRate, b, bPos, bRate, dur) {
    let low = Infinity;
    for (let u = 0; u <= 1.001; u += 0.0625) { const t = u * dur, out = 1 - clamp((u - 0.5) / 0.4, 0, 1), into = clamp(u / 0.45, 0, 1); low = Math.min(low, Math.max(out * C.loudAt(a, aPos + t * aRate, 1.2), into * C.loudAt(b, bPos + t * bRate, 1.2))); }
    return low;
  }
  // Two quiet passages on top of each other leave a hole in the dance floor. Then the new track comes in further along.
  function fill(plan, a, aPos, aRate, b, now) {
    if (!a.full || !b.full || !plan.synced || plan.loop || plan.hand || ['echo', 'double'].includes(plan.kind)) return plan;
    const from = aPos + (plan.when - now) * aRate, hear = (pos) => quietest(a, from, aRate, b, pos, plan.bRate, plan.dur), first = hear(plan.bPos);
    if (first > 0.45) return plan;
    let best = { pos: plan.bPos, low: first };
    for (const k of [16, 32, 48, 64, -16, -32]) { const pos = plan.bPos + k * beatOf(b); if (pos < (b.in ?? 0) - 0.05 || pos + plan.dur * plan.bRate + 30 > b.out) continue; const low = hear(pos); if (low > best.low + 0.08) best = { pos, low }; }
    return { ...plan, bPos: best.pos };
  }
  // Turns a decision into exact times.
  // The new track drops in the middle of the mix, while the old one is still there to be swapped out.
  function dropEarly(plan, { b }) {
    if (!M[plan.kind]?.mid || !plan.synced) return plan;
    const half = plan.times[Math.round(plan.solo / 2)] - plan.when, bPos = b.drop - half * plan.bRate;
    return bPos >= (b.in ?? b.start) - 0.05 && Math.abs(plan.bPos + plan.dur * plan.bRate - b.drop) < 0.2 ? { ...plan, bPos: Math.max(0, bPos) } : plan;
  }
  function planMove(m, o) { const p = lock(fill(dropEarly(timing(m, o), o), o.a, o.aPos, o.aRate, o.b, o.now), o); return p.fit < 0.2 && ['blend', 'filter', 'double', ...FADES].includes(p.kind) ? timing({ ...m, kind: 'wash' }, o) : p; } // rhythms that fight are kept apart
  // Put the new track where its accents really meet the old one's.
  function lock(plan, { a, aPos, aRate, b, now }) {
    if (!plan.synced || !a.low || !b.low || !a.high || !b.high) return plan;
    const bar = 4 * beatOf(a), from = aPos + (plan.bStart - now) * aRate, g = C.lockGrooves(a, Math.max(0, from - 8 * bar), b, plan.bPos + 32 * beatOf(b) < b.duration - 1 ? plan.bPos : Math.max(0, plan.bPos - 32 * beatOf(b)));
    let bPos = plan.bPos + g.steps * beatOf(b) / 4; if (bPos < 0) bPos += 4 * beatOf(b);
    return { ...plan, bPos, moved: g.steps, fit: g.after, unmoved: g.before };
  }
  function timing(m, { a, aPos, aRate, b, now, lock }) {
    const simple = (style) => C.planMix({ a, aPos, aRate, b, now, from: Math.max(aPos, m.leave), beats: m.count, phrase: !m.now && !m.exact, lock, style });
    if (['blend', 'filter', 'echo'].includes(m.kind)) return withBeats(simple(m.kind), a, aRate);
    // Wash: the old track dissolves into a big room while the new one comes up. Needs no beat at all.
    if (m.kind === 'wash') {
      const p = Math.max(aPos + 0.25 * aRate, m.leave), dur = Math.min(7, (a.duration - p) / aRate - 0.05), when = now + (p - aPos) / aRate;
      if (dur < 3) return withBeats(simple('echo'), a, aRate);
      return withBeats({ kind: 'wash', when, dur, bStart: when + dur * 0.5, bPos: clamp(b.drop, 0, b.duration * 0.8), bRate: 1, synced: false }, a, aRate);
    }
    const beat = beatOf(a, aRate), P = beatOf(a), p = C.downbeatAfter(a, Math.max(aPos + 0.25 * aRate, m.leave)), when = now + (p - aPos) / aRate;
    const rate = C.matchRate(a.bpm * aRate, b), synced = Math.abs(rate - 1) <= 0.08, land = clamp(b.drop, 0, b.duration * 0.8);
    if (m.kind === 'double') {
      const bPos = b.drop - 16 * beatOf(b);
      if (!synced || Math.abs(p - m.leave) > P || bPos < 0) return withBeats(simple(), a, aRate); // missed it
      return withBeats({ kind: 'double', when, dur: 32 * beat, bStart: when, bPos, bRate: rate, synced }, a, aRate);
    }
    if (p + 4 * P > a.duration) return withBeats(simple('echo'), a, aRate);
    // Backspin: two more beats, then the record flies backwards and the new track slams in.
    if (m.kind === 'spin') return withBeats({ kind: 'spin', when, dur: 4 * beat, bStart: when + 4 * beat, bPos: land, bRate: synced ? rate : 1, synced, hand: [{ type: m.chance > 0.35 ? 'spin' : 'brake', at: when + 2 * beat, len: 2 * beat }] }, a, aRate);
    if (CUTS.includes(m.kind)) {
      const r = M[m.kind], n = p + (r.beats ?? 4) * P + 0.1 < a.duration ? r.beats ?? 4 : 4;
      return withBeats({ kind: m.kind, when, dur: n * beat, bStart: when + n * beat, bPos: land, bRate: synced ? rate : 1, synced, hand: r.hand ? [{ type: r.hand, at: when + (n - 2) * beat, len: 2 * beat, slice: beat * (r.slice ?? 1) }] : [] }, a, aRate);
    }
    // The fades share one plan; what differs is what the hands do on the mixer.
    if (FADES.includes(m.kind)) {
      const r = C.planMix({ a, aPos, aRate, b, now, from: Math.max(aPos, m.leave), beats: M[m.kind].beats ?? Math.min(32, m.count), phrase: !m.now && !m.exact, lock, style: 'blend' });
      return withBeats(r.kind === 'blend' ? { ...r, kind: m.kind } : r, a, aRate);
    }
    if (m.kind === 'loop') return withBeats({ kind: 'loop', when, dur: 16 * beat, bStart: when + 16 * beat, bPos: land, bRate: synced ? rate : 1, synced, loop: { from: p, P, steps: [[0, 4], [8, 2], [12, 1]] } }, a, aRate);
    // Drum bridge: 8 beats at the old tempo, 16 gliding to the new one, then the new track lands.
    const from = a.bpm * aRate, to = [1, 2, 0.5].map((k) => b.bpm * k).sort((x, y) => Math.abs(Math.log(x / from)) - Math.abs(Math.log(y / from)))[0], times = [when];
    for (let k = 1; k <= 48; k++) { const u = clamp((k - 1 - 8) / 15, 0, 1); times.push(times[k - 1] + 60 / (from * (to / from) ** u)); }
    return { kind: 'bridge', when, dur: times[24] - when, bStart: times[24], bPos: land, bRate: 1, synced: false, times, solo: 24, hold: times[40] - times[24] };
  }
  function withBeats(plan, a, aRate) {
    const beat = C.steady(a) ? beatOf(a, aRate) : 0.5, n = Math.round(plan.dur / beat);
    return { ...plan, times: Array.from({ length: n + 9 }, (_, k) => plan.when + k * beat), solo: n, hold: plan.synced ? 8 * beat : 0 };
  }

  // The band's part, note by note: { t, sound, gain } and, for held sounds, a length.
  const PERC = [[0, 'low', 0.9], [3, 'high', 0.7], [6, 'high', 0.85], [8, 'low', 0.7], [10, 'slap', 0.5], [11, 'high', 0.7], [14, 'low', 0.8], [15, 'slap', 0.45]];
  function pattern(name, times, from, to, gain) {
    const out = [], step = (k, s) => times[k] + (times[k + 1] - times[k]) * s / 4;
    for (let k = from; k < to && k + 1 < times.length; k++) {
      const g = typeof gain === 'function' ? gain((k - from) / (to - from)) : gain, hit = (s, sound, v) => out.push({ t: step(k, s), sound, gain: v * g });
      if (name === 'tops') { [0.55, 0.3, 0.45, 0.3].forEach((v, s) => hit(s, 'shaker', v)); hit(2, 'hat', 0.6); }
      if (name === 'claps' && k % 2) hit(0, 'clap', 0.8);
      if (name === 'kick') hit(0, 'kick', 1);
      if (name === 'perc') for (const [at, sound, v] of PERC) if (Math.floor(at / 4) === ((k % 4) + 4) % 4) hit(at % 4, sound, v);
      if (name === 'roll') { const late = (k - from) / (to - from) >= 0.5; for (let s = 0; s < 4; s += late ? 1 : 2) hit(s, 'snare', 0.35 + 0.65 * (k - from + s / 4) / (to - from)); }
    }
    return out;
  }
  function score(plan, m, key) {
    if (plan.kind === 'wash') return m.band.includes('riser') ? [{ t: plan.when, len: plan.bStart - plan.when, sound: 'riser', gain: 0.7 }, { t: plan.bStart, sound: 'impact', gain: 0.9 }] : [];
    const T = plan.times, n = plan.solo, has = (x) => m.band.includes(x), out = [], end = T[n], rise = (beats) => { const k = Math.max(0, n - beats); if (n - k >= 2) out.push({ t: T[k], len: end - T[k], sound: 'riser', gain: 0.8 }); };
    const inOut = (u) => Math.min(1, u * 4, (1 - u) * 4 + 0.15);
    if (plan.kind === 'blend' || plan.kind === 'filter' || FADES.includes(plan.kind)) {
      if (has('tops')) out.push(...pattern('tops', T, 0, n + 8, inOut));
      if (has('perc')) out.push(...pattern('perc', T, 0, n + 8, (u) => 0.8 * inOut(u)));
      if (has('drone') && key) out.push({ t: T[0], len: T[n] - T[0], sound: 'drone', gain: 0.5, hz: 55 * 2 ** ((((key.root - 9) % 12) + 12) % 12 / 12) });
      // The build-up leads to the new track's drop: at the end, or in the middle for the fades that swap there.
      if (M[plan.kind]?.drums) out.push(...pattern('kick', T, Math.round(n / 8), Math.round(n / 2), 0.8), ...pattern('claps', T, 0, Math.round(n * 0.75), 0.8), ...pattern('perc', T, 0, n, inOut));
      if (has('riser') && !M[plan.kind]?.mid) { rise(8); out.push({ t: end, sound: 'impact', gain: 0.8 }); }
      else if (has('riser')) { const k = plan.kind === 'hook' ? n : Math.round(n / 2), from = Math.max(0, k - 8); if (k - from >= 2) out.push({ t: T[from], len: T[k] - T[from], sound: 'riser', gain: 0.9 }, ...pattern('roll', T, k - 2, k, 0.6), ...pattern('claps', T, k, Math.min(n, k + 8), 0.6)); out.push({ t: T[k], sound: 'impact', gain: 0.9 }); }
    } else if (plan.kind === 'loop') { out.push(...pattern('kick', T, 0, n - 2, 0.9), ...pattern('claps', T, 0, n - 2, 0.8), ...pattern('tops', T, 0, n, 0.9), ...pattern('roll', T, Math.max(0, n - 8), n, 0.8)); rise(16); /* never a naked loop */ out.push({ t: end, sound: 'impact', gain: 1 }); }
    else if (plan.kind === 'double') { out.push({ t: T[0], len: T[16] - T[0], sound: 'riser', gain: 0.9 }, { t: T[16], sound: 'impact', gain: 1 }); }
    else if (plan.kind === 'bridge') {
      out.push(...pattern('perc', T, 0, 40, (u) => Math.min(1, u * 8, (1 - u) * 2.5)), ...pattern('tops', T, 4, 40, (u) => Math.min(1, u * 6, (1 - u) * 2.5)), ...pattern('kick', T, 6, 24, 1), ...pattern('claps', T, 8, 24, 0.9), ...pattern('roll', T, 20, 24, 0.7));
      rise(8); out.push({ t: end, sound: 'impact', gain: 1 });
    } else if (M[plan.kind]?.plain) return [];
    else if (has('riser')) { if (M[plan.kind]?.drums) out.push(...pattern('roll', T, 0, n, 1)); if (M[plan.kind]?.sound) out.push({ t: T[Math.max(0, n - 4)], sound: M[plan.kind].sound, gain: 0.9 }); rise(M[plan.kind]?.beats ?? 4); out.push({ t: end, sound: 'impact', gain: 0.8 }); }
    return out.filter((e) => Number.isFinite(e.t) && (e.len === undefined || e.len > 0)).sort((x, y) => x.t - y.t);
  }

  // The words of the old song, over the groove of the new one: twice in full, then shorter and further away.
  function chant(plan, buffer) {
    const T = plan.times, beat = T[1] - T[0], n = plan.solo;
    return [[0, 8, 1], [8, 8, 0.95], [16, 4, 0.85], [20, 4, 0.65], [24, 4, 0.45]].filter(([k, len]) => k + len <= n).map(([k, len, gain]) => ({ t: T[k], sound: 'voice', buffer, gain, cut: len * beat }));
  }

  // Small touches while a track plays on its own: a riser into its drops, light percussion where it sounds thin.
  function touches(a, entered, until, style, chance = 0.5) {
    if (style === 'clean' || !C.steady(a)) return [];
    const P = beatOf(a), out = [], inside = (a.parts ?? []).filter((p) => p.at > entered + 12 * P && p.at < until - 8 * P);
    for (const p of inside) if (lift(a, p.at) > 0.25 && p.power > 0.8) out.push({ at: p.at - 8 * P, beats: 8, kind: 'lift' });
    if (style === 'wild') for (const x of [...out]) out.push({ at: x.at + 6 * P, beats: 2, kind: 'stutter' });
    const thin = inside.filter((p) => p.bass > 0.6 && p.power > 0.5 && p.power < 0.85 && !out.some((x) => x.at < p.at + 16 * P && x.at + 8 * P > p.at));
    if (thin.length && (style === 'wild' || chance < 0.5)) out.push({ at: thin[Math.floor(chance * thin.length)].at, beats: 16, kind: 'tops' });
    return out.sort((x, y) => x.at - y.at);
  }
  return { chant, leave, nextMove, planMove, score, pattern, touches };
}
if (typeof module !== 'undefined') module.exports = (C) => SegueBrain(C, require('./moves.js'));
