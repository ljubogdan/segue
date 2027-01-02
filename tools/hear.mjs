// Lets both listening models hear every test song once and keeps what they heard in <songs>/heard/, for tools/plans.mjs.
//   node tools/hear.mjs ../segue-songs [part of]     e.g. 0 4, 1 4, 2 4 and 3 4 side by side. Needs ffmpeg, net/ and onnxruntime-web.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process';
const need = createRequire(import.meta.url), C = need('../core.js'), root = path.join(import.meta.dirname, '..'), dir = process.argv[2] ?? '../segue-songs', part = +(process.argv[3] ?? 0), of = +(process.argv[4] ?? 1), out = path.join(dir, 'heard'); fs.mkdirSync(out, { recursive: true });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mp3|ogg|opus|flac|wav)$/i.test(e.name) && (fs.statSync(path.join(d, e.name), { throwIfNoEntry: false })?.size ?? 0) > 4e5 ? [path.join(d, e.name)] : []));
const pcm = (f, rate, ch) => { const b = execFileSync('ffmpeg', ['-v', 'quiet', '-i', f, '-f', 'f32le', '-ac', String(ch), '-ar', String(rate), '-'], { maxBuffer: 1 << 30 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); };
const ort = need('onnxruntime-web'); ort.env.wasm.numThreads = 1; const open = (n) => ort.InferenceSession.create(fs.readFileSync(path.join(root, 'net', n + '.onnx')), { executionProviders: ['wasm'] });
const beat = need('../beatnet.js')(ort, await open('beat_this_small')), voice = need('../voicenet.js')(ort, await open('vocals.fp16'), await open('accompaniment.fp16')); let n = 0;
for (const [i, f] of walk(dir).sort().entries()) {
  const to = path.join(out, path.basename(f) + '.json'); if (i % of !== part || fs.existsSync(to)) continue;
  let y; try { y = pcm(f, beat.SR, 1); } catch { continue; } const dur = y.length / beat.SR; if (dur < 60 || dur > 600) continue;
  const heard = []; for (const s of C.windows(dur)) { const o = Math.floor(s * beat.SR), r = await beat.track(y.subarray(o, o + C.LISTEN * beat.SR)); heard.push({ beats: r.beats.map((b) => b + o / beat.SR), downs: r.downs.map((b) => b + o / beat.SR) }); }
  const x = pcm(f, 44100, 2), m = x.length >> 1, l = new Float32Array(m), r = new Float32Array(m); for (let k = 0; k < m; k++) { l[k] = x[2 * k]; r[k] = x[2 * k + 1]; }
  const { share, hop } = await voice.sung(l, r); fs.writeFileSync(to, JSON.stringify({ heard, hop, share: Array.from(share, (v) => +v.toFixed(3)) })); n++;
}
console.log(`${n} songs heard`);
