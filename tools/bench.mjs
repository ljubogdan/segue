// Scores the ears: tempo, beats and beat one on real songs with a known bar grid.
//   tools/get-songs.sh ../segue-songs            once, to fetch the songs
//   node tools/bench.mjs ../segue-songs          Mixbandit alone
//   node tools/bench.mjs ../segue-songs --net    with the beat model (needs net/, see PLAN.md)
//   add --names to list every song that is wrong. Needs ffmpeg.
// Truth: [file, bpm, beats in a bar, seconds of the first beat one, does the file start on beat one].
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process';
const need = createRequire(import.meta.url), root = path.join(import.meta.dirname, '..'), C = need('../core.js'), dir = process.argv[2] ?? '../segue-songs', net = process.argv.includes('--net');
const truth = JSON.parse(fs.readFileSync(path.join(root, 'tools/bench-truth.json'))), pcm = (f, rate) => { const b = execFileSync('ffmpeg', ['-v', 'quiet', '-i', path.join(dir, f), '-f', 'f32le', '-ac', '1', '-ar', String(rate), '-'], { maxBuffer: 1 << 30 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
let hear = null;
if (net) { const ort = need('onnxruntime-web'); ort.env.wasm.numThreads = 1; const s = await ort.InferenceSession.create(fs.readFileSync(path.join(root, 'net/beat_this_small.onnx')), { executionProviders: ['wasm'] }); hear = need('../beatnet.js')(ort, s); }
let n = 0, tempo = 0, beat = 0, one = 0, four = 0, ms = 0, twice = 0; const bad = [], shaky = [];
for (const [file, bpm, bar, first] of truth) {
  if (!fs.existsSync(path.join(dir, file))) continue;
  const x = pcm(file, C.RATE), t0 = performance.now(); let t = C.analyze(x); const dur = t.duration;
  if (hear) { const y = pcm(file, hear.SR), listen = async (s) => { const from = Math.max(0, Math.floor(s * hear.SR)), r = await hear.track(y.subarray(from, from + C.LISTEN * hear.SR)), at = from / hear.SR; return { beats: r.beats.map((b) => b + at), downs: r.downs.map((b) => b + at) }; };
    const [mid, late] = C.windows(dur), heard = [await listen(mid)]; let s = C.settle(t, heard); if (!C.clear(s) && late) { twice++; heard.push(await listen(late)); s = C.settle(t, heard); } if (s.shaky) shaky.push(path.basename(file)); t = s; }
  ms += performance.now() - t0; n++; if (bar === 4) four++;
  const b = 60 / bpm, k = [1, 2, 0.5].find((z) => Math.abs(bpm / t.bpm / z - 1) < 0.02), name = path.basename(file); if (!k || !C.steady(t)) { bad.push([name, 'tempo', `true ${bpm}`, `heard ${t.bpm.toFixed(1)}${C.steady(t) ? '' : ', unsure'}`]); continue; } tempo++;
  const P = 60 / t.bpm, off = []; for (let s = 10; s < Math.min(dur - 5, 200); s += 7) { const a = k > 1 ? t.anchor + Math.round((s - t.anchor) / P) * P : first + Math.round((s - first) / b) * b, c = k > 1 ? first + Math.round((a - first) / b) * b : t.anchor + Math.round((a - t.anchor) / P) * P; off.push(Math.abs(a - c)); } off.sort((p, q) => p - q);
  if (off[off.length >> 1] > 0.07) { bad.push([name, 'beats', `off by ${(1000 * off[off.length >> 1]).toFixed(0)} ms`]); continue; } beat++;
  if (bar !== 4) { if (t.meter !== bar) bad.push([name, `is in ${bar}`, `heard as ${t.meter ?? 4}`]); continue; }
  const mine = 4 * P, real = bar * b, d = t.anchor + t.down * P, [lo, hi, a0, c0] = mine >= real ? [real, mine, d, first] : [mine, real, first, d]; let hit = 0, all = 0; for (let s = 8; s < Math.min(dur - 5, 200); s += hi, all++) { const a = a0 + Math.round((s - a0) / hi) * hi; hit += Math.abs(a - c0 - Math.round((a - c0) / lo) * lo) < 0.1; }
  if (hit / all > 0.7) one++; else bad.push([name, 'beat one', `true ${first}`, `heard ${d.toFixed(2)}`]);
}
console.log(`${n} songs: tempo ${tempo}, beats ${beat}, beat one ${one} of ${four} in four. ${(ms / n).toFixed(0)} ms a song${net ? ` with the beat model. ${twice} needed a second listen, ${shaky.length} unsure${shaky.length ? ': ' + shaky.join(', ') : ''}` : ''}.`);
if (process.argv.includes('--names')) for (const r of bad) console.log('  ' + r.join(', '));
