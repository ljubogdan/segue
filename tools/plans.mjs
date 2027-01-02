// Scores the planner: mixes on paper, one plan at random against the judge, without and with the hard limits, on the same songs.
//   node tools/plans.mjs ../segue-songs [club|clean|wild]     Needs ffmpeg. The first run analyzes every song and keeps the result.
// Songs that tools/hear.mjs has listened to get their real beat and singing; with --heard only those take part.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
const need = createRequire(import.meta.url), C = need('../core.js'), Ear = need('../ear.js'), Brain = need('../brain.js')(C), dir = process.argv[2] ?? '../segue-songs', style = process.argv.slice(3).find((x) => x[0] !== '-') ?? 'club', only = process.argv.includes('--heard');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mp3|ogg|opus|flac|wav)$/i.test(e.name) && (fs.statSync(path.join(d, e.name), { throwIfNoEntry: false })?.size ?? 0) > 4e5 ? [path.join(d, e.name)] : []));
const said = (f) => path.join(dir, 'heard', path.basename(f) + '.json'), code = createHash('md5').update(fs.readFileSync(new URL('../core.js', import.meta.url)) + fs.readFileSync(new URL('../ear.js', import.meta.url), 'utf8')).digest('hex').slice(0, 8), keep = path.join(dir, '.analysis'), stored = (f) => path.join(keep, `${path.basename(f)}-${code}-${fs.existsSync(said(f)) ? 1 : 0}.json`);
function study(f) {
  if (fs.existsSync(stored(f))) return; let b; try { b = execFileSync('ffmpeg', ['-v', 'quiet', '-i', f, '-f', 'f32le', '-ac', '2', '-ar', String(C.RATE), '-'], { maxBuffer: 1 << 30 }); } catch { return; }
  const x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~7))), n = x.length >> 1; if (n < 60 * C.RATE || n > 600 * C.RATE) return; const l = new Float32Array(n), r = new Float32Array(n); for (let i = 0; i < n; i++) { l[i] = x[2 * i]; r[i] = x[2 * i + 1]; }
  let t = C.analyze(C.mono([l, r])); const h = fs.existsSync(said(f)) ? JSON.parse(fs.readFileSync(said(f))) : null; if (h) t = C.settle(t, h.heard); t.ear = Ear.listen([l, r], t, C.RATE); C.turnings(t); if (h && t.ear) { t.voice = Ear.voice(t.ear, h.share, h.hop); C.cues(t); }
  for (const k of ['low', 'full', 'high', 'onset']) t[k] = Array.from(t[k]); fs.writeFileSync(stored(f), JSON.stringify(t));
}
if (!isMainThread) { for (const f of workerData) study(f); parentPort.close(); } else {
fs.mkdirSync(keep, { recursive: true }); const all = walk(dir).filter((f) => !only || fs.existsSync(said(f))); await Promise.all([0, 1, 2].map((k) => new Promise((ok) => new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), workerData: all.filter((_, i) => i % 3 === k) }).on('exit', ok))));
const lib = all.filter((f) => fs.existsSync(stored(f))).map((f) => ({ title: path.basename(f), info: JSON.parse(fs.readFileSync(stored(f))) })); [...lib].sort((a, b) => a.info.energy - b.info.energy).forEach((z, i) => { z.level = 1 + Math.round(9 * i / (lib.length - 1)); });
const near = C.earshot(lib), N = 400;
const FAULTS = ['cuts the singer', 'starts mid-line', 'two singers', 'effect over singing', 'blends under singing', 'comes in too quietly', 'loudness jump', 'barely played', 'key', 'sound', 'tempo'];
function play(judge, seed, strict = true) {
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, S = { 'new song arrives on its big moment': 0, 'songs that clash in sound': 0, 'leaves just before the peak': 0, 'loudness jumps 6 dB or more': 0, 'not beat-matched': 0, 'tempo moved more than 4%': 0, 'leaves on a cue': 0, 'arrives on a cue': 0, 'breaks a hard limit': 0, ...Object.fromEntries(FAULTS.map((f) => ['  ' + f, 0])), 'cost': 0 }, kinds = []; let cur = null, recent = [], entered = 0, ms = 0; const seen = new Set();
  for (let n = 0; n < N; n++) {
    if (!cur || n % 25 === 0) { cur = lib[Math.floor(rnd() * lib.length)]; entered = cur.info.best; recent = [cur]; }
    const energy = [4, 5, 6, 7, 8, 9, 8, 6][n % 8], a = cur.info, t0 = performance.now(); let next, chance;
    if (judge) { const d = Brain.choose(C.pickNext(lib, cur, 1, recent, energy, true, 'list', (t) => 1.8 * Math.max(0, near(a, t.info) - 0.5)).map((t) => ({ t, b: C.entry(t.info, 'best'), level: t.level, apart: near(a, t.info) })), { a, entered, aRate: 1, levelA: cur.level, energy, style, recent: kinds, lock: true }, { random: rnd, strict }); next = d.song; chance = d.chance; } else { next = C.pickNext(lib, cur, 1, recent, energy, true, rnd); chance = [rnd(), rnd(), rnd()]; }
    ms += performance.now() - t0; const b = C.entry(next.info, 'best'), m = Brain.nextMove({ a, b, entered, levelA: cur.level, levelB: next.level, energy, style, recent: kinds, chance, lock: true }), aPos = m.leave - 2, p = Brain.planMove(m, { a, aPos, aRate: 1, b, now: 0, lock: true }), far = near(a, next.info), bad = Brain.faults({ a, b, aPos, now: 0, entered, m, p, apart: far }), j = Brain.judge({ a, b, aPos, now: 0, m, p, apart: far, off: Math.abs(next.level - energy) });
    const v = [j.parts.entry < 0.01, far > 0.667, j.parts.exit > 0, j.parts.step > 1.05, !p.synced, C.steady(a) && C.steady(b) && Math.abs(C.matchRate(a.bpm, b) - 1) > 0.04, Math.max(C.cueAt(a, aPos + p.when), C.cueAt(a, aPos + p.bStart)) > 0.6, C.cueAt(b, b.drop) > 0.6, bad.some((f) => !['key', 'loose', 'sound', 'tempo'].includes(f)), ...FAULTS.map((f) => bad.includes(f)), j.cost]; Object.keys(S).forEach((k, i) => { S[k] += +v[i] / N; });
    seen.add(p.kind); kinds.push(p.kind); if (kinds.length > 14) kinds.shift(); recent.push(next); if (recent.length > C.restFor(lib.length)) recent.shift(); entered = p.bPos; cur = next;
  }
  return { ...S, kinds: seen.size, ms: ms / N };
}
const mean = (...how) => { const r = [5, 6, 7].map((s) => play(how[0], s, how[1])); return Object.fromEntries(Object.keys(r[0]).map((k) => [k, r.reduce((s, x) => s + x[k], 0) / 3])); }, runs = [mean(false), mean(true, false), mean(true, true)];
console.log(`${lib.length} songs, ${lib.filter((t) => t.info.voice).length} with singing heard, ${3 * N} mixes, ${style}`.padEnd(60), 'random', ' judge', '+limits'); for (const k in runs[0]) console.log(k.padEnd(60), ...runs.map((r) => (['cost', 'kinds', 'ms'].includes(k) ? r[k].toFixed(k === 'cost' ? 2 : 0) : (100 * r[k]).toFixed(k[0] === ' ' ? 1 : 0) + '%').padStart(6)));
}
