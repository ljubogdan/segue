// The DJ's judgement: when to leave a track, which trick to use, and what the band plays over it.
// Pure decisions, no sound. Times are seconds; positions are seconds into a track.
function SegueBrain(C, M, Ear) {
  const FADES = Object.keys(M).filter((k) => M[k].type === 'fade'), CUTS = Object.keys(M).filter((k) => M[k].type === 'cut'), OLD = ['blend', 'filter', 'echo', 'double', 'wash', 'loop', 'bridge'];
  const beatOf = (t, rate = 1) => 60 / (t.bpm * rate);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const partBefore = (t, at) => t.parts.filter((p) => p.at < at - 0.1).at(-1);
  const partAt = (t, at) => t.parts.find((p) => Math.abs(p.at - at) < 0.1);
  const lift = (t, at) => { const p = partAt(t, at), q = partBefore(t, at); return p && q ? p.power - q.power : 0; };

  const ease3 = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  // ---------- the mixer, on paper ----------
  // What the hands do in the classics. Everything else is in the book.
  const CLASSIC = {
    blend: (u, s) => ({ x: 0.5 * s(u / 0.22) + 0.5 * s((u - 0.64) / 0.36), swap: s((u - 0.44) / 0.12), from: { high: -0.4 * s((u - 0.5) / 0.3), filter: 0.5 * s((u - 0.6) / 0.4) } }), // the faders only open the door and close it
    filter: (u, s) => ({ x: 0.5 * s(u / 0.22) + 0.5 * s((u - 0.64) / 0.36), swap: s((u - 0.44) / 0.12), from: { mid: -0.7 * s(u / 0.5), filter: 0.85 * s(u) } }),
    double: (u, s) => { const swap = s((u - 0.48) / 0.04); return { x: u < 0.5 ? 0.5 * s(u / 0.2) : 0.5 + 0.5 * s((u - 0.68) / 0.32), swap, from: { mid: -0.35 * swap, filter: 0.6 * s((u - 0.75) / 0.25) }, to: { mid: -0.4 * (1 - swap) } }; },
  };
  // The bass changes hands at even power: what one side gives up, the other takes over. Knob position for a share of the bass.
  const bass = (part) => Math.max(-1, Math.log10(Math.max(1e-3, Math.sin(clamp(part, 0, 1) * Math.PI / 2))) * 20 / 36);
  // Every knob at moment u of a mix. `plan.keep` says how far a recipe may go on each beat before the floor empties,
  // `plan.yield` where one singer has to make room for the other, `plan.go` how much of the old song's exit is already allowed.
  function hands(plan, u) {
    const cut = M[plan.kind]?.type === 'cut', h = (M[plan.kind]?.do ?? CLASSIC[plan.kind])?.(u, ease3) ?? {}, swap = h.swap ?? 0, chop = plan.kind === 'chop';
    const read = (list, none) => { if (!list?.length) return none; const k = clamp(u, 0, 1) * (list.length - 1), i = Math.floor(k); return list[i] + (k - i) * ((list[i + 1] ?? list[i]) - list[i]); };
    const keep = read(plan.keep, 1), give = read(plan.yield, 0), go = read(plan.go, 1), side = (own, bass, k) => ({ low: chop ? 0 : Math.min(bass, own?.low ?? 0), mid: k * (own?.mid ?? 0), high: k * (own?.high ?? 0), filter: k * (own?.filter ?? 0) });
    const from = side(h.from, cut ? 0 : bass(1 - swap), keep * go), to = side(h.to, bass(swap), keep); let x = h.x ?? 0.5 * ease3(u);
    if (!cut && keep < 1) x += (0.5 - x) * (1 - keep) * ease3(u / 0.12) * ease3((1 - u) / 0.12);
    if (x > 0.5) x = 0.5 + (x - 0.5) * go;
    if (plan.lent) from.low = Math.min(from.low, bass(1 - ease3((u - plan.lent[0]) / plan.lent[1])));
    if (give) { const quiet = swap < 0.5 ? to : from; quiet.mid = Math.min(quiet.mid, -0.34 * give); }
    return { ...h, x, from, to };
  }
  // How loud a deck comes out with its knobs like that, from the stored bass, treble and full levels. 1 is the track's loud level.
  function sounds(t, pos, sec, k, fader = 1) {
    const i = Math.max(0, Math.round(pos * t.fps)), e = Math.min(t.full.length, Math.round((pos + sec) * t.fps)); if (e <= i || pos < 0) return 0;
    let l = 0, m = 0, h = 0; for (let j = i; j < e; j++) { const a = t.low[j] ** 2, c = t.high[j] ** 2; l += a; h += c; m += Math.max(0, t.full[j] ** 2 - a - c); }
    const eq = (v = 0) => 10 ** ((v < 0 ? v * 36 : v * 6) / 10), f = k?.filter ?? 0, hp = f > 0.02 ? 20 * 200 ** f : 1, lp = f < -0.02 ? 20000 * 100 ** f : 1e6, g = (x) => 1 / (1 + (hp / x) ** 4) / (1 + (x / lp) ** 4);
    return fader * Math.sqrt((l * eq(k?.low) * g(90) + m * eq(k?.mid) * g(700) + h * eq(k?.high) * g(4500)) / (e - i)) / 63.75;
  }
  // Listens to the whole mix in advance, beat by beat. Where a recipe would leave a hole, it is played with a lighter
  // hand; where both tracks sing, one steps back; where both are quiet anyway, the band has to carry (`thin`).
  function rehearse(plan, { a, aPos, aRate, b, now }) {
    const fade = CLASSIC[plan.kind] || M[plan.kind]?.type === 'fade';
    if (!fade || !plan.synced || !a.full?.length || !b.full?.length || !a.low?.length || !b.low?.length) return plan;
    const n = plan.solo, T = plan.times, beat = T[1] - T[0], A = (k) => aPos + (T[k] - now) * aRate, B = (k) => plan.bPos + (T[k] - plan.bStart) * plan.bRate;
    const old = C.loudAt(a, A(0) - 14 * beat * aRate, 14 * beat * aRate), after = C.loudAt(b, B(n), 16 * beat * plan.bRate), goal = 0.68 * Math.min(old, Math.max(0.5, after));
    const both = (k, keep) => { const u = (k + 0.5) / n, h = hands({ kind: plan.kind, keep: [keep, keep] }, u); return { h, v: Math.hypot(sounds(a, A(k), beat * aRate, h.from, Math.min(1, 2 * (1 - h.x))), sounds(b, B(k), beat * plan.bRate, h.to, Math.min(1, 2 * h.x))) }; };
    const need = [], thin = [], give = [];
    for (let k = 0; k < n; k++) {
      let keep = 1, x = both(k, 1); while (x.v < goal && keep > 0) x = both(k, (keep = Math.max(0, keep - 0.2)));
      need.push(keep); thin.push(x.v < 0.8 * goal ? 1 : 0);
      const la = Ear?.leadAt(a.ear, A(k), beat) ?? 0, lb = Ear?.leadAt(b.ear, B(k), beat) ?? 0;
      give.push(plan.kind !== 'chop' && la > 0.5 && lb > 0.5 && x.h.from.mid > -0.35 && x.h.to.mid > -0.35 && x.h.x > 0.08 && x.h.x < 0.92 ? 1 : 0);
    }
    // Hands move a little before they have to, and never jerk.
    const early = need.map((_, k) => Math.min(...need.slice(Math.max(0, k - 1), k + 2))), smooth = (v) => v.map((_, k) => { const w = v.slice(Math.max(0, k - 1), k + 2); return w.reduce((s, x) => s + x, 0) / w.length; });
    const wide = give.map((_, k) => Math.max(...give.slice(Math.max(0, k - 1), k + 2))), ready = { ...plan, keep: smooth(early), yield: smooth(smooth(smooth(wide))), thin };
    return plan.kind === 'chop' ? ready : { ...ready, go: letGo(ready, a, A, beat, aRate) };
  }
  // The ear hears in decibels, so an even turn of a knob sounds like a cliff. This follows how much of the old song is
  // really left and lets it sink a step at a time: still there through the change, gone only at the very end.
  function letGo(plan, a, A, beat, aRate) {
    const n = plan.solo, words = plan.kind === 'hook', step = words ? 3.5 : Math.min(4.5, Math.max(1.4, 48 / n)), floor = words ? -18 : -9, last = Math.max(step, 84 / n), go = []; let was = 0;
    const left = (k, g) => { const h = hands({ ...plan, go: [g, g] }, (k + 0.5) / n), flat = sounds(a, A(k), beat * aRate, null); return flat < 0.03 ? was : 20 * Math.log10(Math.max(1e-3, sounds(a, A(k), beat * aRate, h.from, Math.sin(Math.min(1, 2 * (1 - h.x)) * Math.PI / 2)) / flat)); };
    for (let k = 0; k < n; k++) {
      const end = (k + 0.5) / n > 0.7, least = Math.max(end ? -60 : floor, was - (end ? last : step)); let g = 1, v = left(k, 1);
      if (v < least) { let lo = 0; for (let i = 0; i < 9; i++) { const mid = (lo + g) / 2; if (left(k, mid) < least) g = mid; else lo = mid; } g = lo; v = left(k, g); }
      go.push(g); was = Math.max(v, least);
    }
    return go;
  }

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
      const score = (fall > 0 ? 2.2 : 3.4) * fall + (peak ? 0.4 : 0) + (before.power < 0.6 ? -0.5 : 0) + (i % 2 === 0 ? 0.2 : 0) - (a.ear ? 0.5 * Ear.leadAt(a.ear, p.at, 8 * beatOf(a)) : 0) - 1.5 * ((sec - ideal) / ideal) ** 2;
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
  function nextMove({ a, b, entered, aRate = 1, lock = true, levelA = 5, levelB = 5, energy = 5, style = 'club', recent = [], maxPlay = null, beats = null, chance = [0.5, 0.5, 0.5], now = false, wish = null, band: level = 'auto', lately = [], lows = [] }) {
    const out = leave(a, { entered, aRate, level: levelA, energy, wiggle: chance[0] * 2 - 1, maxPlay, beats: beats ?? 32 });
    const both = C.steady(a) && C.steady(b), rate = both ? C.matchRate(a.bpm * aRate, b) : 1, synced = both && Math.abs(rate - 1) <= 0.08;
    const fit = lock && both ? C.tune(a.key, b.key) : { shift: 0, clash: C.keyClash(a.key, aRate, b.key, rate) }, clash = fit.clash, real = both && lift(b, b.drop) > 0.12;
    const drop = synced && !now ? doubleDrop(a, b, { entered, aRate, rate, clash }) : null, wild = style === 'wild' ? 1 : 0, tidy = style === 'clean';
    // The classics first, then everything in the book that suits this pair, this energy and this style.
    const rough = style === 'wild', heat = clamp((levelA + levelB + energy) / 3, 1, 10);
    const clear = [lock && both && knows(a, out.at, 16), lock && both && knows(b, Math.max(0, b.drop - 16 * beatOf(b)), 24)], tune = clear[0] || clear[1], spot = lock && both ? C.downbeatAfter(a, out.at - 0.1) : 0, walks = lock && both && !!lineOf(a, spot + 8 * beatOf(a) + 0.001, 8);
    const options = !both ? { wash: 1.5, echo: 1.3 } : synced
      ? { blend: clash <= 1.5 ? 1.9 : 0.2, filter: clash > 1.5 ? 1.9 : 1.2, echo: 1 + wild / 2, ...(!tidy && drop !== null && { double: 3 }) }
      : { echo: 1.1, wash: tidy ? 1.4 : 1, ...(!tidy && level !== 'off' && Math.abs(Math.log2(rate)) < 0.8 && { bridge: 2.2 }) };
    if (both && rough && level !== 'off') options.loop = 1.2;
    if (both) for (const k in M) {
      const r = M[k]; if ((tidy && !r.soft) || (r.wild && !rough) || (r.type === 'fade' && !synced) || (r.words && (tidy || !lock)) || (r.key && clash > 1.5) || (r.star && (level === 'off' || (PLAYERS[r.star] && !(r.type === 'cut' ? clear[0] : clear[0] && clear[1])) || (r.star === 'bass' && !walks)))) continue;
      const off = Math.max(0, r.energy[0] - heat, heat - r.energy[1]);
      options[k] = r.w + (off ? -0.35 * off : 0.25) + (r.type === 'cut' ? (synced ? -0.2 : 0.3) : 0) + (rough && (r.type === 'cut' || !r.soft) ? 0.35 : 0);
    }
    // Two singers need a mix that keeps them apart, and a cut needs a reason: an ending here and a strong start there.
    const P = both ? beatOf(a) : 0.5, sing = both && a.ear && b.ear ? Math.min(Ear.leadAt(a.ear, out.at, 24 * P), Ear.leadAt(b.ear, Math.max(0, b.drop - 24 * beatOf(b)), 24 * beatOf(b))) : 0;
    const strong = !b.full?.length || C.loudAt(b, landing(b), 6) > 0.65, reason = strong && (out.exact || now || maxPlay !== null);
    for (const k in options) {
      if (sing > 0.5) options[k] += ['trade', 'voicefirst', 'handoff', 'bass', 'hook', 'filter'].includes(k) ? 0.4 : ['longride', 'blend', 'lift', 'flange', 'gatein', 'double', 'pump'].includes(k) ? -0.5 : 0;
      if (M[k]?.type === 'cut') options[k] -= (reason ? 0 : 1) + (M[k].plain && !real ? 1 : 0) + (synced && !rough ? 0.25 : 0);
    }
    // Whatever was used lately has to wait: the classics a little, the rest a long time.
    for (const k in options) options[k] -= (M[k] && !M[k].words ? [3, 2.5, 2.1, 1.8, 1.5, 1.3, 1.1, 0.95, 0.8, 0.7, 0.6, 0.5] : [2, 1.4, 1, 0.7, 0.45, 0.25]).reduce((s, v, i) => s + (recent.at(-1 - i) === k ? v : 0), 0);
    Object.keys(options).forEach((k, i) => { options[k] += 0.7 * ((chance[1] * 7.13 + chance[2] * 3.71 + i * 0.618) % 1); });
    let kind = Object.entries(options).sort((x, y) => y[1] - x[1])[0][0];
    if (wish && (['echo', 'wash'].includes(wish) || options[wish] !== undefined || (both && (synced ? wish !== 'bridge' : ['loop', 'bridge', ...CUTS].includes(wish)) && wish !== 'double' && (OLD.includes(wish) || M[wish])))) kind = wish;
    const count = beats ?? (energy >= 8 ? 32 : (tidy ? levelA < 7 && levelB < 7 : levelA < 4 && levelB < 4) ? 64 : 32);
    // If the old track goes nearly silent where we would leave, go 16 beats sooner, while it still carries.
    const step = 16 * beatOf(a); if (out.exact && a.full && C.steady(a) && kind !== 'double' && out.at - step > entered + 30 && C.loudAt(a, out.at, step * 0.75) < 0.55 && C.loudAt(a, out.at - step, step * 0.75) > 0.6) out.at -= step;
    // Who plays along. A little goes a long way, so a clean blend often stays clean.
    const band = [];
    if (!tidy) {
      if ((['blend', 'filter'].includes(kind) || M[kind]?.type === 'fade') && (style === 'wild' || chance[2] < 0.6)) band.push('tops', ...(chance[2] < 0.3 ? ['perc'] : []));
      if (kind === 'blend' && clash === 0 && b.key && chance[1] > 0.6) band.push('drone');
      if ((real || !['blend', 'handoff', 'longride'].includes(kind)) && !M[kind]?.plain) band.push('riser', 'impact');
    }
    // The player who sits in on this one: suited to the energy, and not the one who just played.
    const star = M[kind]?.star, cast = Object.keys(PLAYERS).filter((k) => !PLAYERS[k].own && heat >= PLAYERS[k].energy[0] && heat <= PLAYERS[k].energy[1] && !lately.slice(-2).includes(k)), often = { club: 0.35, wild: 0.45, clean: 0.3 }[style] ?? 0.35;
    let player = PLAYERS[star] ? star : null;
    if (!player && tune && !M[kind]?.plain && (level === 'more' || (chance[1] * 5.31 + chance[0]) % 1 < often)) player = tidy ? 'strings' : cast[Math.floor(((chance[2] * 3.17 + chance[0] * 1.7) % 1) * cast.length)] ?? null;
    if (level === 'off') { band.length = 0; player = null; } else if (level === 'more' && !tidy) for (const x of ['tops', 'perc']) if (!band.includes(x) && !M[kind]?.plain) band.push(x);
    // Echoes and loops need something worth repeating, so they grab the last bar before the energy falls.
    if (kind === 'wash' && a.full?.length) for (let q = out.at; q > Math.max(entered + 30, out.at - 14); q -= 0.5) if (Math.min(C.loudAt(a, q, 1.5), C.loudAt(a, q + 1.5, 1.5), C.loudAt(a, q + 3, 1.5)) > 0.55) { out.at = q; break; }
    const early = out.exact && ['echo', 'loop', 'wash', ...CUTS].includes(kind) && C.steady(a) ? (M[kind]?.beats ?? 4) * beatOf(a) : 0;
    return { kind, chance: chance[0], exact: !!out.exact, leave: kind === 'double' ? drop - 16 * beatOf(a) : out.at - early, why: kind === 'double' ? 'both drops land together' : out.why, drop, count, band, player, real, bass: M[kind]?.bass ?? pickBass(heat, lows, (chance[0] * 5.7 + chance[2] * 2.3) % 1), bassy: walks && level !== 'off' && !tidy && !M[kind]?.star && (level === 'more' || (chance[0] * 9.13 + chance[1] * 3.3) % 1 < (rough ? 0.45 : 0.3)), luck: Math.floor(chance[2] * 1e6), quietBand: level === 'off', clash, shift: fit.shift, synced };
  }

  // Listens ahead: the quietest moment while one track hands over to the other.
  function quietest(a, aPos, aRate, b, bPos, bRate, dur) {
    let low = Infinity;
    for (let u = 0; u <= 1.001; u += 0.0625) { const t = u * dur, out = 1 - clamp((u - 0.5) / 0.4, 0, 1), into = clamp(u / 0.45, 0, 1); low = Math.min(low, Math.max(out * C.loudAt(a, aPos + t * aRate, 1.2), into * C.loudAt(b, bPos + t * bRate, 1.2))); }
    return low;
  }
  // How much of the mix has two people singing at once, from 0 to 1.
  function duet(a, aPos, aRate, b, bPos, bRate, dur) {
    if (!a.ear || !b.ear) return 0; let n = 0;
    for (let u = 0.12; u < 0.9; u += 0.04) if (Ear.leadAt(a.ear, aPos + u * dur * aRate, 1) > 0.5 && Ear.leadAt(b.ear, bPos + u * dur * bRate, 1) > 0.5) n++;
    return n / 20;
  }
  // Two quiet passages on top of each other leave a hole in the dance floor, and two singers fight. Then the new track
  // comes in further along or earlier, always by whole phrases.
  function fill(plan, a, aPos, aRate, b, now) {
    if (b.fixed || !a.full || !b.full || !plan.synced || plan.loop || plan.hand || ['echo', 'double'].includes(plan.kind)) return plan;
    const from = aPos + (plan.when - now) * aRate, rate = (pos) => Math.min(0.75, quietest(a, from, aRate, b, pos, plan.bRate, plan.dur)) - 0.45 * duet(a, from, aRate, b, pos, plan.bRate, plan.dur);
    const first = rate(plan.bPos), aimed = Math.abs(plan.bPos + plan.dur * plan.bRate - b.drop) < 0.3 || M[plan.kind]?.mid ? 0.1 : 0; let best = { pos: plan.bPos, v: first + 0.05 + aimed };
    for (const k of [16, 32, 48, 64, -16, -32]) { const pos = plan.bPos + k * beatOf(b), end = pos + plan.dur * plan.bRate; if (pos < (b.in ?? 0) - 0.05 || end + 30 > b.out || C.loudAt(b, end, 16 * beatOf(b)) < 0.6) continue; const v = rate(pos) - 0.03 * Math.abs(k) / 16; if (v > best.v) best = { pos, v }; }
    return { ...plan, bPos: best.pos };
  }
  // Before the basses change hands, the old one can step out for two bars while the band's own bass plays.
  function lend(plan, m) {
    const n = plan.solo, turn = Math.round(n / 2), low = (u) => hands({ kind: plan.kind }, u); if (!m.bassy || !plan.synced || n < 24 || !(CLASSIC[plan.kind] || M[plan.kind]?.type === 'fade') || ['chop', 'double'].includes(plan.kind)) return plan;
    return low(0.3).from.low > -0.35 && low(0.4).to.low < -0.35 && low(0.62).to.low > -0.2 ? { ...plan, lent: [(turn - 8 - (SOFT[m.bass] ?? 0) / 2) / n, Math.max(1.5, SOFT[m.bass] ?? 0) / n] } : plan;
  }
  // Turns a decision into exact times.
  // The new track drops in the middle of the mix, while the old one is still there to be swapped out.
  function dropEarly(plan, { b }) {
    if (!M[plan.kind]?.mid || !plan.synced) return plan;
    const half = plan.times[Math.round(plan.solo / 2)] - plan.when, bPos = b.drop - half * plan.bRate;
    return bPos >= (b.in ?? b.start) - 0.05 && Math.abs(plan.bPos + plan.dur * plan.bRate - b.drop) < 0.2 ? { ...plan, bPos: Math.max(0, bPos) } : plan;
  }
  function planMove(m, o) { const p = tuneIn(rehearse(lend(lock(fill(dropEarly(timing(m, o), o), o.a, o.aPos, o.aRate, o.b, o.now), o), m), o), m, o); return p.fit < 0.2 && ['blend', 'filter', 'double', ...FADES].includes(p.kind) ? tuneIn(timing({ ...m, kind: 'wash' }, o), m, o) : p; } // rhythms that fight are kept apart
  // Put the new track where its accents really meet the old one's.
  function lock(plan, { a, aPos, aRate, b, now }) {
    if (!plan.synced || !a.low || !b.low || !a.high || !b.high) return plan;
    const bar = 4 * beatOf(a), from = aPos + (plan.bStart - now) * aRate, g = C.lockGrooves(a, Math.max(0, from - 8 * bar), b, plan.bPos + 32 * beatOf(b) < b.duration - 1 ? plan.bPos : Math.max(0, plan.bPos - 32 * beatOf(b)));
    let bPos = plan.bPos + g.steps * beatOf(b) / 4; if (bPos < 0) bPos += 4 * beatOf(b);
    return { ...plan, bPos, moved: g.steps, fit: g.after, unmoved: g.before };
  }
  // A cut only makes sense when it lands on something. The drop if it is strong, otherwise the strongest bar near it.
  function landing(b) {
    const at = clamp(b.drop, 0, b.duration * 0.8); if (b.fixed || !b.full?.length) return at;
    const step = C.steady(b) ? 16 * beatOf(b) : 4, loud = (p) => C.loudAt(b, p, 4); if (loud(at) > 0.7) return at;
    return [0, 1, -1, 2, -2, 3, 4].map((k) => at + k * step).filter((p) => p >= (b.in ?? 0) - 0.05 && p < b.duration * 0.8).map((p, i) => ({ p, v: Math.min(0.8, loud(p)) - 0.03 * i })).sort((x, y) => y.v - x.v)[0]?.p ?? at;
  }
  // Nobody gets cut off in the middle of a line, when a bar or two later there is a breath.
  function breath(a, pos) {
    if (!a.ear) return pos; const P = beatOf(a), sung = (p) => Ear.leadAt(a.ear, p - P, 2 * P);
    return [0, 4, -4, 8, -8].map((k) => ({ p: pos + k * P, v: sung(pos + k * P) + 0.05 * Math.abs(k) / 4 })).filter((x) => x.p < a.out - P || x.p <= pos).sort((x, y) => x.v - y.v)[0]?.p ?? pos;
  }
  function timing(m, { a, aPos, aRate, b, now, lock }) {
    const simple = (style) => C.planMix({ a, aPos, aRate, b, now, from: Math.max(aPos, m.leave), beats: m.count, phrase: !m.now && !m.exact, lock, style });
    if (['blend', 'filter', 'echo'].includes(m.kind)) return withBeats(simple(m.kind), a, aRate);
    // Wash: the old track dissolves into a big room while the new one comes up. Needs no beat at all.
    if (m.kind === 'wash') {
      let p = Math.max(aPos + 0.25 * aRate, m.leave); if (a.full?.length && !m.now) for (let q = p; q > Math.max(aPos + 0.25 * aRate, p - 14); q -= 0.5) if (Math.min(C.loudAt(a, q, 1.5), C.loudAt(a, q + 1.5, 1.5), C.loudAt(a, q + 3, 1.5)) > 0.55) { p = q; break; } // while it still carries
      const dur = Math.min(7, (a.duration - p) / aRate - 0.05), when = now + (p - aPos) / aRate;
      if (dur < 3) return withBeats(simple('echo'), a, aRate);
      return withBeats({ kind: 'wash', when, dur, bStart: when + dur * 0.5, bPos: landing(b), bRate: 1, synced: false }, a, aRate);
    }
    const beat = beatOf(a, aRate), P = beatOf(a), shorts = CUTS.includes(m.kind) || m.kind === 'loop', long = (M[m.kind]?.beats ?? 4) * P, aim = shorts && !m.now ? breath(a, m.leave + long) - long : m.leave, p = C.downbeatAfter(a, Math.max(aPos + 0.25 * aRate, aim)), when = now + (p - aPos) / aRate;
    const rate = C.matchRate(a.bpm * aRate, b), synced = Math.abs(rate - 1) <= 0.08, land = landing(b);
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

  // ---------- the band ----------
  // Who can sit in: how they accompany, the lowest note of their hand, and the energy they suit. The bass (`own`) only
  // plays where the song's bass is out, because two basslines never go together.
  const PLAYERS = {
    bass: { comp: 'bass', energy: [3, 10], own: 1 }, strings: { comp: 'hold', lo: 57, energy: [1, 7] },
    guitar: { comp: 'strum', lo: 52, solo: 1, energy: [2, 8] }, piano: { comp: 'push', lo: 57, solo: 1, energy: [3, 10] },
  };
  const inKey = (key, c) => !key || (key.minor ? [[0, 1], [5, 1], [7, 1], [7, 0], [3, 0], [8, 0], [10, 0], [5, 0]] : [[0, 0], [5, 0], [7, 0], [2, 1], [4, 1], [9, 1], [10, 0]]).some(([d, m]) => (key.root + d) % 12 === c.root && !!m === c.minor);
  // Only play along with a song whose chords are really clear. A wrong chord is worse than none.
  function knows(t, pos, beats) {
    if (!(t.ear?.key || t.ear?.clear) || !C.steady(t)) return false; let ok = 0;
    const base = t.ear.key; for (let k = 0; k < beats; k++) { const c = Ear.chordAt(t.ear, pos + k * beatOf(t)); ok += c.sure > 0.5 && inKey(base, c); }
    return ok >= beats * 0.7;
  }
  // The chord on every beat of a mix. The band follows whoever leads, and leaves out notes that rub against the other song.
  function harmony(plan, { a, aPos, aRate, b, now, shiftA = 0, shiftB = 0 }) {
    const T = plan.times, turn = plan.kind === 'bridge' ? 12 : plan.synced && (CLASSIC[plan.kind] || M[plan.kind]?.type === 'fade') ? Math.round(plan.solo / 2) : plan.solo, base = (t) => t.ear?.key, move = (key, n) => key && { ...key, root: (key.root + n + 12) % 12 };
    return T.map((t, k) => {
      const at = t + 0.02, x = a.ear && k < Math.max(turn, plan.solo) ? Ear.chordAt(a.ear, aPos + (at - now) * aRate, shiftA) : null, bAt = plan.bPos + (at - plan.bStart) * plan.bRate, y = b.ear && at >= plan.bStart ? Ear.chordAt(b.ear, bAt, shiftB) : null;
      const good = (c, t, n) => (c && (base(t) || t.ear.clear) && c.sure > 0.45 && inKey(move(base(t), n), c) ? c : null), one = good(x, a, shiftA), two = good(y, b, shiftB);
      if (plan.kind === 'bridge' && k >= turn && k < plan.solo) return base(b) ? { root: (base(b).root + shiftB + (k < plan.solo - 4 ? 0 : 7) + 12) % 12, minor: k < plan.solo - 4 && base(b).minor, tuning: b.ear?.tuning ?? 0, avoid: [], key: { ...base(b), root: (base(b).root + shiftB + 12) % 12 } } : null; // home of the new song, then the chord that leads into it
      const first = k < turn, c = first ? one : two, rest = first ? (plan.synced && y ? y : null) : k < plan.solo && plan.synced ? x : null, t0 = first ? a : b, n = first ? shiftA : shiftB;
      if (!c) return null;
      return { ...c, avoid: rest && rest.sure > 0.45 ? [0, rest.minor ? 3 : 4, 7].map((d) => (rest.root + d) % 12) : [], key: move(base(t0), n) ?? { root: c.root, minor: c.minor } };
    });
  }
  function tuneIn(plan, m, o) {
    if (m.quietBand) return { ...plan, groove: 'backbeat' };
    const from = o.a.low?.length && C.steady(o.a) ? C.groovePrint(o.a, C.downbeatAfter(o.a, Math.max(0, o.aPos - 16 * beatOf(o.a))), 4) : null;
    const n = plan.solo, pos = (k) => o.aPos + (plan.times[k] - o.now) * o.aRate + 0.001, early = Math.round(n / 16) * 4, late = n >= 24 && lineOf(o.a, pos(early), Math.round(n / 2) - early, o.shiftA ?? 0); // the part before the change is the one that counts
    const line = n < 24 ? lineOf(o.a, pos(0), n, o.shiftA ?? 0) : late ? [...Array.from({ length: early }, () => []), ...late] : null;
    return { ...plan, line, ...(plan.lent && !line && { lent: null }), groove: from ? grooveFor(from, m.luck) : 'backbeat', harmony: harmony(plan, { ...o, shiftB: m.shift ?? 0 }), ...(o.a.ear && plan.synced && { sung: plan.times.map((t) => Math.max(Ear.leadAt(o.a.ear, o.aPos + (t - o.now) * o.aRate, beatOf(o.a)) * +(t < plan.when + plan.dur * 0.8), o.b.ear && t >= plan.bStart ? Ear.leadAt(o.b.ear, plan.bPos + (t - plan.bStart) * plan.bRate, beatOf(o.b)) * +(t > plan.when + plan.dur * 0.2) : 0)) }) };
  }
  // Solid drums only: claps and open hats that lean on the song's own beat. The kick comes in where the song's bass is out.
  const DRUMS = {
    backbeat: [[4, 'clap', 0.9], [12, 'clap', 0.9]],
    offbeat: [[2, 'hat', 0.8], [4, 'clap', 0.85], [6, 'hat', 0.8], [10, 'hat', 0.8], [12, 'clap', 0.85], [14, 'hat', 0.8]],
    push: [[4, 'clap', 0.9], [11, 'clap', 0.6], [12, 'clap', 0.9], [14, 'hat', 0.8]],
  };
  function grooveFor(print, luck = 0) {
    const fit = (name) => { let v = 0, n = 1e-9; const g = new Array(16).fill(0); for (const [s, , x] of DRUMS[name]) g[s] = x; const m = g.reduce((s, x) => s + x, 0) / 16; for (let i = 0; i < 16; i++) { v += (g[i] - m) * (0.4 * print[0][i] + 0.6 * print[1][i]); n += (g[i] - m) ** 2; } return v / Math.sqrt(n); };
    return Object.keys(DRUMS).map((name, i) => ({ name, v: fit(name) + 0.25 * (((luck + i * 617) * 0.618) % 1) })).sort((x, y) => y.v - x.v)[0].name;
  }
  // The band's part, note by note: { t, sound, gain } and, for held sounds, a length.
  function pattern(name, times, from, to, gain) {
    const out = [], step = (k, s) => times[k] + (times[k + 1] - times[k]) * s / 4, set = DRUMS[name];
    for (let k = from; k < to && k + 1 < times.length; k++) {
      const g = typeof gain === 'function' ? gain((k - from) / (to - from)) : gain, hit = (s, sound, v) => out.push({ t: step(k, s), sound, gain: v * g });
      if (name === 'tops') { hit(0, 'shaker', 0.5); hit(2, 'hat', 0.7); }
      if (name === 'claps' && k % 2) hit(0, 'clap', 0.8);
      if (name === 'kick') hit(0, 'kick', 1);
      if (set) for (const [at, sound, v] of set) if (Math.floor(at / 4) === ((k % 4) + 4) % 4) hit(at % 4, sound, v);
      if (name === 'roll') { const late = (k - from) / (to - from) >= 0.5; for (let s = 0; s < 4; s += late ? 1 : 2) hit(s, 'snare', 0.35 + 0.65 * (k - from + s / 4) / (to - from)); }
    }
    return out;
  }
  // A drummer's fill that runs into beat `to`.
  const FILLS = [[[0, 'snare', 0.6], [2, 'snare', 0.7], [4, 'tom3', 0.8], [5, 'tom3', 0.6], [6, 'tom2', 0.85], [7, 'tom1', 0.95]], [[0, 'tom3', 0.8], [1, 'tom3', 0.55], [2, 'tom2', 0.8], [3, 'tom2', 0.6], [4, 'tom1', 0.9], [5, 'snare', 0.6], [6, 'snare', 0.8], [7, 'snare', 0.95]]];
  function drumFill(times, to, luck, gain = 0.8) { return to < 2 ? [] : FILLS[luck % FILLS.length].map(([s, sound, v]) => { const k = to - 2 + (s >> 2); return { t: times[k] + (times[k + 1] - times[k]) * (s % 4) / 4, sound, gain: v * gain }; }); }

  // A fill announces something. Without a real drop behind it, or on top of a singer, it is just noise.
  const dice = (seed) => { let x = (seed * 2654435761) >>> 0 || 1; return () => ((x = (Math.imul(x, 48271) + 11) >>> 0) / 4294967296); };
  // The notes of a chord inside one hand position, without those that rub.
  const voicing = (h, lo) => [0, h.minor ? 3 : 4, 7].map((d) => (h.root + d) % 12).filter((p) => !h.avoid?.some((q) => (p - q + 12) % 12 === 1 || (q - p + 12) % 12 === 1)).map((p) => lo + (((p - lo) % 12) + 12) % 12).sort((x, y) => x - y);
  // Accompaniment over the chords, in the manner of the player.
  function compose(player, H, T, from, to, gain, luck = 0) {
    const who = PLAYERS[player], out = [], level = (k) => (typeof gain === 'function' ? gain((k - from) / (to - from), k) : gain);
    if (!who?.comp) return out;
    if (who.comp === 'bass') return bassline(roots(H, from, to), T, from, to, 0.9, 'round', H.find(Boolean)?.tuning);
    const beat = (k) => T[k + 1] - T[k], add = (k, s, len, v, cut = 0) => { const h = H[k]; if (!h || k + 1 >= T.length) return; const notes = voicing(h, who.lo); if (notes.length > 1) notes.forEach((n, i) => out.push({ t: T[k] + beat(k) * s / 4 + (cut ? i * cut : 0), len: len * beat(k), sound: player, note: n + (h.tuning ?? 0), gain: v * level(k) / Math.sqrt(notes.length) })); };
    const PUSH = [[[0, 0.6, 1], [3, 0.6, 0.85], [6, 0.7, 0.9], [10, 0.6, 0.85], [13, 0.5, 0.8]], [[0, 0.5, 0.95], [3, 0.4, 0.8], [6, 0.4, 0.85], [9, 0.4, 0.8], [12, 0.8, 0.95]]][luck % 2];
    for (let k = from; k < to && k + 1 < T.length; k++) {
      const bar = k % 4;
      if (who.comp === 'strum') { add(k, 0, 0.45, bar % 2 ? 0.95 : 0.6, 0.012); add(k, 2, 0.3, 0.75, 0.008); if (bar % 2) add(k, 3, 0.25, 0.55, 0.006); }
      if (who.comp === 'push') for (const [s, len, v] of PUSH) if (Math.floor(s / 4) === bar) add(k, s % 4, len, v);
      if (who.comp === 'hold' && (k === from || bar === 0 || !H[k - 1] || !H[k] || H[k - 1].root !== H[k].root || H[k - 1].minor !== H[k].minor)) { let e = k + 1; while (e < to && e % 4 && H[e] && H[k] && H[e].root === H[k].root && H[e].minor === H[k].minor) e++; add(k, 0, e - k + 0.15, 0.9); }
    }
    return out;
  }
  // A melody over the chords: a short idea, answered and brought home, the way a soloist fills a gap.
  const IDEAS = [[0, 2, 3, 4, 6, 8, 10, 12], [0, 3, 4, 6, 8, 11, 12, 14], [0, 1, 2, 4, 6, 8, 9, 10, 12], [2, 3, 4, 6, 7, 8, 12], [0, 4, 6, 7, 8, 10, 12, 14]];
  function riff(player, H, T, from, to, gain, luck = 0) {
    const out = [], rnd = dice(luck + 7), idea = IDEAS[Math.floor(rnd() * IDEAS.length)], answer = IDEAS[Math.floor(rnd() * IDEAS.length)], lo = (PLAYERS[player]?.lo ?? 58) + 9, moves = Array.from({ length: 16 }, () => (rnd() < 0.5 ? -1 : 1) * (rnd() < 0.8 ? 1 : 2));
    let at = lo + 7 + Math.floor(rnd() * 5), slot = 0;
    for (let bar = from; bar < to; bar += 4) {
      const last = bar + 4 >= to, steps = (((bar - from) / 4) % 2 ? answer : idea).filter((s) => !last || s <= 12);
      steps.forEach((s, i) => {
        const k = bar + (s >> 2), h = H[k]; if (k >= to || !h || k + 1 >= T.length) return;
        const scale = (h.key.minor ? [0, 2, 3, 5, 7, 8, h.root === (h.key.root + 7) % 12 && !h.minor ? 11 : 10] : [0, 2, 4, 5, 7, 9, 11]).map((d) => (h.key.root + d) % 12), tones = voicing(h, 60).map((n) => n % 12), strong = s % 4 === 0 || i === steps.length - 1;
        if (!tones.length) return;
        const pool = strong ? tones : scale.filter((p) => !h.avoid?.some((q) => (p - q + 12) % 12 === 1 || (q - p + 12) % 12 === 1)), want = at + moves[slot++ % 16] * (strong ? 1 : 2);
        let best = null; for (let n = lo; n <= lo + 17; n++) if (pool.includes(n % 12) && (best === null || Math.abs(n - want) + (n === at ? 1.2 : 0) < Math.abs(best - want) + (best === at ? 1.2 : 0))) best = n;
        if (best === null) return; at = best;
        const beat = T[k + 1] - T[k], next = steps[i + 1] ?? 16, len = Math.min(last && i === steps.length - 1 ? 1.6 : 1, (next - s) / 4) * beat * (next - s > 1 ? 0.85 : 0.95), t = T[k] + beat * (s % 4) / 4;
        if (strong && player === 'guitar' && rnd() < 0.45) { const up = scale.map((p) => at + (((p - at) % 12) + 12) % 12).filter((n) => n > at).sort((x, y) => x - y)[0]; out.push({ t, len: 0.045, sound: player, note: up + (h.tuning ?? 0), gain: gain * 0.7 }, { t: t + 0.045, len: len - 0.045, sound: player, note: at + (h.tuning ?? 0), gain }); }
        else out.push({ t, len, sound: player, note: at + (h.tuning ?? 0), gain: gain * (strong ? 1 : 0.8) });
      });
    }
    return out;
  }
  // The bass doesn't make up a line of its own. It plays the one the song already has, with another sound: the pitches come
  // from the ear, the rhythm from the bass level. Returns the notes of every beat, or null when the line isn't clear or
  // too plain to be worth it.
  const deep = (root) => 28 + (((root - 28) % 12) + 12) % 12; // between 41 and 78 Hz
  function lineOf(t, at, beats, shift = 0) {
    if (!t.ear?.low || !t.low?.length || Ear.lowSure(t.ear, at, beats) < 0.72) return null;
    const P = beatOf(t), d = P / 4, n = beats * 4, frame = (x) => Math.round(x * t.fps), i0 = frame(at), i1 = frame(at + beats * P); if (i0 < 8 || i1 > t.low.length) return null;
    const all = Array.from(t.low.slice(i0, i1)).sort((x, y) => x - y), loud = all[Math.floor(all.length * 0.9)]; if (loud < 12) return null;
    const step = (q) => { let up = 0, sum = 0, c = 0; for (let i = Math.max(4, frame(at + (q - 0.35) * d)); i < frame(at + (q + 0.45) * d) && i < t.low.length; i++) up = Math.max(up, t.low[i] - t.low[i - 4]); for (let i = frame(at + (q + 0.1) * d); i < frame(at + (q + 0.9) * d) && i < t.low.length; i++) { sum += t.low[i]; c++; } return { hit: up > 0.3 * loud, on: c > 0 && sum / c > 0.25 * loud }; };
    const out = Array.from({ length: beats }, () => []), used = new Set(); let now = null, last = 33;
    for (let q = 0; q < n; q++) {
      const { hit, on } = step(q), p = Ear.lowAt(t.ear, at + (q + 0.2) * d, shift), fresh = p !== null && now && q % 2 === 0 && p !== now.p;
      if (now && !on && !hit) { now = null; continue; }
      if (p !== null && on && ((hit && (!now || p !== now.p || now.len >= 0.5)) || fresh || !now)) { // no machine-gunning one note
         const a = deep(p), note = a + 12 <= 43 && Math.abs(a + 12 - last) < Math.abs(a - last) ? a + 12 : a; last = note; used.add(p); now = { p, s: q % 4, len: 0.25, note, v: hit ? 1 : 0.85 }; out[q >> 2].push(now); }
      else if (now) now.len += 0.25;
    }
    // A stray note that sounds only once is more likely misheard than meant, unless it is the root of the chord.
    const count = {}, flat = out.flatMap((x, k) => x.map((v) => ({ v, k }))); for (const { v } of flat) count[v.p] = (count[v.p] ?? 0) + 1;
    flat.forEach(({ v, k }, i) => { if (count[v.p] > 1 || (Ear.chordAt(t.ear, at + (k + 0.1) * P, shift).root === v.p)) return; out[k].splice(out[k].indexOf(v), 1); used.delete(v.p); if (i) flat[i - 1].v.len += v.len; });
    const left = out.flat().length, top = Object.values(count).sort((x, y) => y - x), plain = beats > 8 && (top[0] + (top[1] ?? 0)) > 0.85 * left; // two notes going round and round
    return !plain && used.size >= (beats > 8 ? 3 : 2) && out.filter((x) => x.length).length >= beats * 0.6 ? out : null;
  }
  // Where there is no song to follow, just the root of every chord, held.
  function roots(H, from, to) { const out = []; let now = null; for (let k = from; k < to; k++) { const h = H[k]; if (!h) { now = null; continue; } if (now && now.root === h.root && k % 4) { now.len += 1; continue; } now = { root: h.root, s: 0, len: 1, note: deep(h.root), v: 0.9 }; out[k] = [now]; } return out; }
  // Plays a line that is given beat by beat.
  function bassline(line, T, from, to, gain, kind, tuning = 0) {
    const out = [], soft = softly(kind, to - from);
    for (let k = from; k < to && k + 1 < T.length; k++) for (const x of line?.[k] ?? []) {
      const u = k - from + x.s / 4, beat = T[k + 1] - T[k], open = soft ? Math.min(0.2 + 0.8 * ease3((u + 0.5) / soft), 0.45 + 0.55 * ease3((to - k - x.s / 4) / 2)) : 1;
      out.push({ t: T[k] + beat * x.s / 4, len: Math.min(x.len * 0.95, to - k - x.s / 4) * beat, sound: 'bass', kind, wob: 2 / beat, open, note: x.note + tuning, gain: x.v * open * gain });
    }
    return out;
  }
  // The basses and the energy each one suits.
  const BASSES = { round: [1, 9], deep: [1, 8], pluck: [3, 10], reese: [5, 10], acid: [6, 10], wobble: [7, 10] };
  const pickBass = (heat, lately, x) => { const fit = Object.keys(BASSES).filter((k) => heat >= BASSES[k][0] && heat <= BASSES[k][1] && !lately.slice(-2).includes(k)); return fit[Math.floor(x * fit.length) % fit.length] ?? 'round'; };
  // Some of them creep in: beats until they are fully there. The rest start with a punch.
  const SOFT = { deep: 6, reese: 6, wobble: 4, round: 3 };
  const softly = (kind, beats) => Math.min(SOFT[kind] ?? 0, beats * 0.6);
  // One low boom where the new song lands, in its own key.
  function boom(H, T, k, gain = 0.9) { const h = H[k] ?? H[k + 1]; return h && T[k + 1] ? [{ t: T[k], len: Math.min(1.1, 2 * (T[k + 1] - T[k])), sound: 'sub', note: deep(h.root) + (h.tuning ?? 0), gain }] : []; }

  function score(plan, m, key) {
    if (m.quietBand) return [];
    if (plan.kind === 'wash') return m.band.includes('riser') ? [{ t: plan.when, len: plan.bStart - plan.when, sound: 'riser', gain: 0.7 }, { t: plan.bStart, sound: 'impact', gain: 0.9 }] : [];
    const T = plan.times, n = plan.solo, has = (x) => m.band.includes(x), out = [], end = T[n], rise = (beats) => { const k = Math.max(0, n - beats); if (n - k >= 2) out.push({ t: T[k], len: end - T[k], sound: 'riser', gain: 0.8 }); };
    const inOut = (u) => Math.min(1, u * 4, (1 - u) * 4 + 0.15), r = M[plan.kind], H = plan.harmony ?? [], low = H.find(Boolean)?.tuning ?? 0, drums = plan.groove ?? 'backbeat', luck = m.luck ?? 0, busy = (k) => plan.sung?.[k] ?? 0, fillTo = (k, gain) => (star === 'drums' || (m.real && Math.max(busy(k - 2), busy(k - 1)) < 0.5) ? drumFill(T, k, luck, gain) : []), who = H.some(Boolean) ? m.player : null, star = r?.star;
    const calm = (from, to) => { let s = 0; for (let k = from; k < to; k++) s += busy(k) > 0.5; return s <= (to - from) * 0.25; }; // room for a solo
    if (plan.kind === 'blend' || plan.kind === 'filter' || FADES.includes(plan.kind)) {
      if (has('tops')) out.push(...pattern('tops', T, 0, n + 8, inOut));
      if (has('perc') || star === 'drums') out.push(...pattern(drums, T, 0, n + 8, (u) => (star === 'drums' ? 0.9 : 0.75) * inOut(u)));
      if (has('drone') && key) out.push({ t: T[0], len: T[n] - T[0], sound: 'drone', gain: 0.5, hz: 55 * 2 ** ((((key.root - 9) % 12) + 12) % 12 / 12) });
      const turn = r?.mid || (star && star !== 'strings') ? Math.round(n / 2) : n;
      // While a recipe has the old bass out, the band's own bass holds the floor until the new one lands.
      const gap = Array.from({ length: n }, (_, k) => k).filter((k) => { const h = hands(plan, (k + 0.5) / n); return k >= 4 && h.from.low < (SOFT[m.bass] ? -0.05 : -0.35) && h.to.low < -0.35; });
      if (gap.length > 3) for (let i = 0, e; i < gap.length; i = e) { e = i + 1; while (gap[e] === gap[e - 1] + 1) e++; out.push(...bassline(plan.line ?? (star === 'bass' ? roots(H, gap[i], gap[e - 1] + 1) : null), T, gap[i], gap[e - 1] + 1, 0.95, m.bass, low), ...pattern('kick', T, gap[i], gap[e - 1] + 1, star === 'drums' ? 0.6 : 0.3)); }
      if (star === 'bass') out.push(...pattern(drums, T, Math.round(n / 8), n, (u) => 0.75 * inOut(u)), ...pattern('claps', T, Math.round(n / 4), Math.round(n * 0.75), 0.6));
      if (who && !PLAYERS[who].own) {
        // Accompany quietly under the singing, louder where there is room, and take the solo before the change.
        out.push(...compose(who, H, T, Math.min(4, n >> 3), n + 8, (u, k) => inOut(u) * (star ? 1 : 0.82) * (busy(k) > 0.5 ? 0.7 : 1), luck));
        const solo = turn - 8; if (PLAYERS[who].solo && solo >= 0 && (star || calm(solo, turn))) out.push(...riff(who, H, T, solo, turn, star ? 0.95 : 0.75, luck));
        if (star && who !== 'strings' && turn < n) out.push(...riff(who, H, T, turn + 8, Math.min(n, turn + 16), calm(turn + 8, Math.min(n, turn + 16)) ? 0.8 : 0, luck + 1).filter((x) => x.gain));
      }
      // Where both songs fall silent together, the band keeps the floor.
      if (plan.thin?.some(Boolean)) for (let k = 0; k < n; k++) if (plan.thin[k]) { out.push(...pattern(drums, T, k, k + 1, 1), ...pattern('kick', T, k, k + 1, 0.75)); if (H[k]) out.push(...bassline(roots(H, k, k + 1), T, k, k + 1, 0.7, 'pluck', low), ...(who ? [] : compose('guitar', H, T, k, k + 1, 0.8, luck))); }
      // The build-up leads to the new track's drop: at the end, or in the middle for the fades that swap there.
      if (r?.drums) out.push(...pattern('kick', T, Math.round(n / 8), Math.round(n / 2), 0.8), ...pattern('claps', T, 0, Math.round(n * 0.75), 0.8), ...pattern(drums, T, 0, n, inOut));
      if (star === 'drums') out.push(...drumFill(T, Math.round(n / 2), luck, 1));
      if (has('riser') && !r?.mid) { rise(8); if (luck % 2) out.push(...fillTo(n)); out.push({ t: end, sound: 'impact', gain: 0.8 }, ...boom(H, T, n, 0.7)); }
      else if (has('riser')) { const k = plan.kind === 'hook' ? n : Math.round(n / 2), from = Math.max(0, k - 8); if (k - from >= 2) out.push({ t: T[from], len: T[k] - T[from], sound: 'riser', gain: 0.9 }, ...(luck % 2 || star === 'drums' ? fillTo(k) : m.real ? pattern('roll', T, k - 2, k, 0.5) : []), ...pattern('claps', T, k, Math.min(n, k + 8), 0.6)); out.push({ t: T[k], sound: 'impact', gain: 0.9 }, ...boom(H, T, k)); }
    } else if (plan.kind === 'loop') { out.push(...pattern('kick', T, 0, n - 2, 0.9), ...pattern('claps', T, 0, n - 2, 0.8), ...pattern('tops', T, 0, n, 0.9), ...pattern('roll', T, Math.max(0, n - 8), n, 0.8)); rise(16); /* never a naked loop */ out.push({ t: end, sound: 'impact', gain: 1 }); }
    else if (plan.kind === 'double') { out.push({ t: T[0], len: T[16] - T[0], sound: 'riser', gain: 0.9 }, { t: T[16], sound: 'impact', gain: 1 }); }
    else if (plan.kind === 'bridge') {
      out.push(...pattern(drums, T, 0, 40, (u) => Math.min(1, u * 8, (1 - u) * 2.5)), ...pattern('tops', T, 4, 40, (u) => Math.min(1, u * 6, (1 - u) * 2.5)), ...pattern('kick', T, 6, 24, 1), ...pattern('claps', T, 8, 24, 0.9), ...pattern('roll', T, 20, 24, 0.7));
      // The band moves from the old key to the new one, so the next song arrives at home.
      const lead = who && !PLAYERS[who].own ? who : 'piano'; if (H.some(Boolean)) out.push(...bassline(roots(H, 8, 24), T, 8, 24, 0.95, m.bass, low), ...compose(lead, H, T, 8, 24, 0.9, luck), ...riff(PLAYERS[lead].solo ? lead : 'piano', H, T, 16, 24, 0.9, luck));
      rise(8); out.push({ t: end, sound: 'impact', gain: 1 }, ...boom(H, T, n));
    } else if (r?.plain) return [];
    else {
      if (star === 'drums') out.push(...pattern(drums, T, 0, n, 0.9), ...pattern('kick', T, 0, n, 0.5), ...drumFill(T, n, luck, 1));
      else if (star && who) { out.push(...(PLAYERS[who].own ? [...bassline(plan.line ?? roots(H, 1, n), T, 1, n, 1, m.bass, low), ...pattern('kick', T, 1, n, 0.7), ...pattern(drums, T, 0, n, 0.8)] : [...compose(who, H, T, 0, Math.max(0, n - 4), 0.9, luck), ...riff(who, H, T, Math.max(0, n - 4), n, 1, luck)]), ...fillTo(n, 0.7)); }
      if (has('riser')) { if (r?.drums) out.push(...pattern('roll', T, 0, n, 1)); if (r?.sound) out.push({ t: T[Math.max(0, n - 4)], sound: r.sound, gain: 0.9 }); rise(r?.beats ?? 4); out.push({ t: end, sound: 'impact', gain: 0.8 }, ...boom(H, T, n, 0.85)); }
      if (who && !PLAYERS[who].own && T.length > n + 8 && plan.synced) out.push(...compose(who, H, T, n, n + 8, (u) => 0.7 * (1 - u), luck)); // and they see the new song in
    }
    return out.filter((e) => Number.isFinite(e.t) && e.gain > 0.01 && (e.len === undefined || e.len > 0)).map((e) => (e.gain > 1 ? { ...e, gain: 1 } : e)).sort((x, y) => x.t - y.t);
  }

  // The words of the old song, over the groove of the new one: twice in full, then shorter and further away.
  function chant(plan, buffer) {
    const T = plan.times, beat = T[1] - T[0], n = plan.solo;
    return [[0, 8, 1], [8, 8, 0.95], [16, 4, 0.85], [20, 4, 0.65], [24, 4, 0.45]].filter(([k, len]) => k + len <= n).map(([k, len, gain]) => ({ t: T[k], sound: 'voice', buffer, gain, cut: len * beat }));
  }

  // While a track plays on its own the band sits in now and then: a riser and a fill into its drops, claps and hats where it
  // sounds thin, a player who comps where nobody sings, and short answers in the gaps between the lines.
  function touches(a, entered, until, style, chance = 0.5, { level = 'auto', lately = [], tuned = true } = {}) {
    if (style === 'clean' || level === 'off' || !C.steady(a)) return [];
    const P = beatOf(a), out = [], rnd = dice(Math.floor(chance * 1e6) + 3), more = level === 'more' || style === 'wild', inside = (a.parts ?? []).filter((p) => p.at > entered + 12 * P && p.at < until - 12 * P);
    const free = (at, beats, room = 4) => !out.some((x) => x.at < at + (beats + room) * P && x.at + (x.beats + room) * P > at);
    let fills = 0; const quiet = (at) => !a.ear || Ear.leadAt(a.ear, at - 2 * P, 2 * P) < 0.5;
    for (const p of inside) if (lift(a, p.at) > 0.25 && p.power > 0.8) out.push({ at: p.at - 8 * P, beats: 8, kind: 'lift', fill: !fills && quiet(p.at) && !!(fills = 1) });
    if (style === 'wild') for (const x of [...out]) out.push({ at: x.at + 6 * P, beats: 2, kind: 'stutter' });
    const cast = Object.keys(PLAYERS).filter((k) => !PLAYERS[k].own && !lately.slice(-1).includes(k)), pick = (list) => list[Math.floor(rnd() * list.length)];
    const plays = a.ear && tuned; let sat = 0;
    // The oldest trick on the bass knob: the song's own bass steps out for a while and the band's takes its place.
    let lent = 0; if (a.ear && tuned && rnd() < (more ? 0.9 : 0.5)) for (const p of inside) {
      if (lent >= (more ? 2 : 1) || p.bass < 0.45 || p.power < 0.55 || !knows(a, p.at, 16) || !free(p.at, 16, 8) || !lineOf(a, p.at, 16) || rnd() > 0.7) continue;
      out.push({ at: p.at, beats: 16, kind: 'bass', low: true, bass: pickBass(10 * p.power - 1, out.filter((x) => x.bass).map((x) => x.bass), rnd()) }); lent++;
    }
    for (const p of inside) {
      const sung = a.ear ? Ear.leadAt(a.ear, p.at, 16 * P) : 1;
      if (!fills && lift(a, p.at) > 0.2 && p.power > 0.75 && quiet(p.at) && rnd() < 0.6 && free(p.at - 2 * P, 2, 0)) fills = out.push({ at: p.at - 2 * P, beats: 2, kind: 'fill' });
      if (!free(p.at, 16)) continue;
      if (plays && sat < (more ? 3 : 1) && sung < (level === 'more' ? 0.85 : 0.62) && p.power < (more ? 1.01 : 0.97) && knows(a, p.at, 16) && rnd() < (more ? 0.7 : 0.35)) { const player = pick(cast.filter((k) => PLAYERS[k].comp)); if (player) { out.push({ at: p.at, beats: 16, kind: 'sit in', player }); sat++; } continue; }
      if (p.bass > 0.6 && p.power > 0.45 && p.power < 0.97 && rnd() < (more ? 0.85 : 0.6)) out.push({ at: p.at, beats: 16, kind: 'drums' });
    }
    // Answers: the last bar of a phrase, when the singer has just stopped.
    if (plays) for (const p of inside) for (const bar of [4, 12]) {
      const at = p.at + bar * P; if (at > until - 12 * P || !free(at, 4)) continue;
      if (Ear.leadAt(a.ear, at + 0.2 * P, 3.6 * P) < 0.38 && Ear.leadAt(a.ear, at - 4 * P, 3.5 * P) > 0.5 && knows(a, at, 4) && rnd() < (more ? 0.6 : 0.3)) out.push({ at, beats: 4, kind: 'answer', player: pick(cast.filter((k) => PLAYERS[k].solo)) });
    }
    return out.sort((x, y) => x.at - y.at);
  }
  // Turns one of those moments into notes. `times` holds the beats, one more than there are.
  function touchNotes(x, times, a, shift = 0, luck = 0) {
    const n = x.beats, T = [...times, 2 * times[n] - times[n - 1]], end = T[n], P = beatOf(a), swell = (u) => Math.min(1, u * n / 3 + 0.4, (1 - u) * n / 3 + 0.1);
    if (x.kind === 'lift') return [{ t: T[0], len: end - T[0], sound: 'riser', gain: 0.5 }, ...(x.fill ? drumFill(T, n, luck, 0.6) : []), { t: end, sound: 'impact', gain: 0.5 }].sort((p, q) => p.t - q.t);
    if (x.kind === 'fill') return drumFill(T, n, luck, 0.65);
    const drums = a.low?.length ? grooveFor(C.groovePrint(a, x.at, 4), luck) : 'backbeat';
    if (x.kind === 'drums') return [...pattern(drums, T, 0, n, (u) => 0.75 * swell(u)), ...pattern('tops', T, 0, n, (u) => 0.5 * swell(u))].sort((p, q) => p.t - q.t);
    if (!(a.ear?.key || a.ear?.clear)) return [];
    const base = a.ear.key && { ...a.ear.key, root: (a.ear.key.root + shift + 12) % 12 };
    const H = T.map((_, k) => { const c = Ear.chordAt(a.ear, x.at + (k + 0.05) * P, shift); return c.sure > 0.45 && inKey(base, c) ? { ...c, avoid: [], key: base ?? { root: c.root, minor: c.minor } } : null; });
    const line = ['bass', 'groove'].includes(x.kind) || x.player === 'bass' ? lineOf(a, x.at, n, shift) : null;
    if (x.kind === 'comp' && line) return bassline(line, T, 0, n, 0.9, 'round', a.ear.tuning);
    if (x.kind === 'groove') return [...bassline(line ?? roots(H, 0, n), T, 0, n, 0.65, 'round', a.ear.tuning), ...pattern(drums, T, 0, n, 0.6)].sort((p, q) => p.t - q.t);
    if (x.kind === 'bass') return bassline(line ?? roots(H, 0, n), T, 0, n, 0.95, x.bass, a.ear.tuning);
    if (x.kind === 'comp') return compose(x.player, H, T, 0, n, 0.9, luck);
    if (x.kind === 'answer') return riff(x.player, H, T, 0, n, 0.8, luck);
    const quiet = (k) => Ear.leadAt(a.ear, x.at + k * P, 4 * P) < 0.4, solo = PLAYERS[x.player]?.solo && n >= 8 && quiet(n - 8) && quiet(n - 4);
    return [...compose(x.player, H, T, 0, n, (u, k) => 0.8 * swell(u) * (quiet(k) ? 1 : 0.75), luck), ...(solo ? riff(x.player, H, T, n - 8, n, 0.75, luck) : []), ...pattern(drums, T, 0, n, (u) => 0.4 * swell(u))].sort((p, q) => p.t - q.t);
  }
  return { PLAYERS, BASSES, bass, softly, lineOf, hands, sounds, duet, harmony, compose, riff, touchNotes, chant, leave, nextMove, planMove, score, pattern, touches };
}
if (typeof module !== 'undefined') module.exports = (C) => SegueBrain(C, require('./moves.js'), require('./ear.js'));
