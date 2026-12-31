// Plays thousands of transitions on paper and reports what the floor would notice: holes, jumps and two singers at once.
//   node tools/audit.cjs library.json [mixes] [style]      (the library is a list of { title, level, info })
const path = require('node:path'), from = (f) => require(path.join(__dirname, '..', f));
const C = from('core.js'), M = from('moves.js'), Brain = from('brain.js')(C), Ear = require('../ear.js');
const lib = JSON.parse(require('node:fs').readFileSync(process.argv[2])).filter((t) => t.info && !t.bad && t.info.duration > 60 && t.info.duration < 1200), N = +(process.argv[3] ?? 400), style = process.argv[4] ?? 'club';
let seed = +(process.env.SEED ?? 5); const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), s = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// Loudness of a deck through its knobs, from the stored bass, treble and full levels.
function level(t, pos, sec, h) {
  const i = Math.max(0, Math.round(pos * t.fps)), e = Math.min(t.full.length, Math.round((pos + sec) * t.fps)); if (e <= i || pos < 0) return 0;
  let l = 0, m = 0, u = 0; for (let j = i; j < e; j++) { const a = t.low[j] ** 2, c = t.high[j] ** 2; l += a; u += c; m += Math.max(0, t.full[j] ** 2 - a - c); }
  const eq = (v) => 10 ** ((v < 0 ? v * 36 : v * 6) / 10), f = h.filter ?? 0, hp = f > 0.02 ? 20 * 200 ** f : 1, lp = f < -0.02 ? 20000 * 100 ** f : 1e6, g = (x) => 1 / (1 + (hp / x) ** 4) / (1 + (x / lp) ** 4);
  return Math.sqrt((l * eq(h.low ?? 0) * g(90) + m * eq(h.mid ?? 0) * g(700) + u * eq(h.high ?? 0) * g(4500)) / (e - i)) / 63.75;
}
function hands(p, u) { // what every knob does at this moment: [old, new]
  const k = p.kind, r = M[k];
  if (k === 'echo') return [{ low: -0.6 * s(u), filter: 0.32 * s(u), x: 1, tail: 0.5 * s(u * 1.5) }, { x: 1 }];
  if (k === 'wash') return [{ low: -0.7 * s((u - 0.15) / 0.4), filter: 0.35 * s(u / 0.6), x: (1 - s((u - 0.4) / 0.42)) ** 2, tail: 0.6 * s(u / 0.4) }, { x: 1 }];
  if (k === 'loop') return [{ filter: 0.62 * s((u - 0.35) / 0.65), low: -s((u - 0.6) / 0.2), x: 1, band: 0.6 }, { x: 1 }];
  if (k === 'bridge') { const q = clamp(u * 2, 0, 1); return [{ low: -0.7 * s((q - 0.3) / 0.4), filter: 0.5 * s(q), x: (1 - s((q - 0.3) / 0.7)) ** 2, band: 0.7 * s(q * 2) }, { x: 1 }]; }
  const h = Brain.hands(p, u), more = { tail: Math.max(h.wash ?? 0, h.send ?? 0) * 0.5, band: p.thin?.[Math.min(p.solo - 1, Math.floor(u * p.solo))] ? 0.6 : (p.kind === 'hook' ? 0.6 * (1 - s((u - 0.7) / 0.1)) : 0) };
  return r?.type === 'cut' ? [{ ...h.from, x: 1, ...more }, { x: 1 }] : [{ ...h.from, x: Math.min(1, 2 * (1 - h.x)), ...more }, { ...h.to, x: Math.min(1, 2 * h.x) }];
}
const stats = {}, all = { n: 0, hole: 0, jump: 0, duet: 0, weak: 0, cutoff: 0 }, bad = [];
const heard = {}, players = []; let played = 0; let cur = null, recent = [], kinds = [], entered = 0;
for (let n = 0; n < N; n++) {
  if (!cur || n % 25 === 0) { cur = lib[Math.floor(rnd() * lib.length)]; entered = cur.info.best; recent = [cur]; }
  const energy = [4, 5, 6, 7, 8, 9, 8, 6][n % 8], next = C.pickNext(lib, cur, 1, recent, energy, true, rnd), a = cur.info, b = C.entry(next.info, 'best');
  const m = Brain.nextMove({ lately: players.slice(-3),  a, b, entered, levelA: cur.level, levelB: next.level, energy, style, recent: kinds, chance: [rnd(), rnd(), rnd()], wish: process.env.WISH ?? null });
  const aPos = m.leave - 2, p = Brain.planMove(m, { a, aPos, aRate: 1, b, now: 0, lock: true }), beat = C.steady(a) ? 60 / a.bpm : 0.5, end = p.when + p.dur;
  const ride = clamp(Math.sqrt((C.loudAt(a, aPos - 6) || 1) / (C.loudAt(next.info, p.bPos + p.dur * p.bRate) || 1)), 0.75, 1.3);
  const hear = (t) => { const u = (t - p.when) / p.dur, [f, g] = hands(p, clamp(u, 0, 1)), solo = u >= 1, cut = !(M[p.kind]?.type === 'fade' || ['blend', 'filter', 'double', 'wash'].includes(p.kind)); let A = solo ? 0 : level(a, aPos + t, beat, u < 0 ? {} : f) * (u < 0 ? 1 : f.x), B = t >= p.bStart - 0.01 ? level(b, p.bPos + (t - p.bStart) * p.bRate, beat * p.bRate, solo ? {} : g) * (solo ? 1 : g.x) * ride : 0; return { A, B, extra: u >= 0 && !solo ? Math.max(f.band ?? 0, (f.tail ?? 0) * 0.6) : 0, cut }; };
  const mean = (from, to) => { let v = 0, c = 0; for (let t = from; t < to; t += beat) { const h = hear(t); v += Math.max(h.A ** 2 + h.B ** 2, h.extra ** 2); c++; } return Math.sqrt(v / c); };
  const before = mean(p.when - Math.min(2, 16 * beat), p.when), old = C.loudAt(a, aPos - 14 * beat, 14 * beat), after = mean(end, end + 16 * beat), ref = Math.min(old, Math.max(after, 0.5));
  let low = 0, worst = 0, duet = 0; for (let t = p.when; t < end + 4 * beat; t += beat) { const h = hear(t), v = Math.sqrt(Math.max(h.A ** 2 + h.B ** 2, h.extra ** 2)); low = v < 0.4 * ref ? low + 1 : 0; worst = Math.max(worst, low); if (a.ear && b.ear && h.A > 0.3 && h.B > 0.3) duet += Ear.leadAt(a.ear, aPos + t, beat) > 0.55 && Ear.leadAt(b.ear, p.bPos + (t - p.bStart) * p.bRate, beat) > 0.55 && Math.min(hands(p, clamp((t - p.when) / p.dur, 0, 1))[0].mid ?? 0, hands(p, clamp((t - p.when) / p.dur, 0, 1))[1].mid ?? 0) > -0.3; }
  const cutoff = hear(p.bStart).cut && a.ear && Ear.leadAt(a.ear, aPos + p.bStart - 2 * beat, 2 * beat) > 0.6 && Ear.leadAt(a.ear, aPos + p.bStart, 2 * beat) > 0.6; // stopped in the middle of a line
  const f = { hole: worst >= 2, jump: after > 2 * old || old > 2 * after, duet: duet > 6, weak: after < 0.5, cutoff: !!cutoff }, k = (stats[p.kind] ??= { n: 0, hole: 0, jump: 0, duet: 0, weak: 0, cutoff: 0 });
  k.n++; all.n++; for (const x in f) if (f[x]) { k[x]++; all[x]++; } if (f.hole) bad.push(`${p.kind} ${worst} beats`);
  if (m.player) players.push(m.player); const notes = Brain.score(p, m, b.key); for (const e of notes) if (e.sound in heard || Brain.PLAYERS[e.sound]) { heard[e.sound] = (heard[e.sound] ?? 0) + 1; } played += notes.some((e) => Brain.PLAYERS[e.sound]);
  kinds.push(p.kind); if (kinds.length > 14) kinds.shift(); recent.push(next); if (recent.length > C.restFor(lib.length)) recent.shift(); entered = p.bPos; cur = next;
}
if (!process.env.SHORT) for (const [k, v] of Object.entries(stats).sort((x, y) => y[1].n - x[1].n)) console.log(k.padEnd(11), Object.entries(v).map(([x, c]) => `${x} ${String(c).padStart(3)}`).join('  '));
console.log(`${style}: ${all.n} mixes, ${Object.keys(stats).length} kinds.`, Object.entries(all).slice(1).map(([k, v]) => `${k} ${(100 * v / all.n).toFixed(1)}%`).join(', '));
console.log('transitions with a melodic player', (100 * played / N).toFixed(0) + '%', heard);
