// Runs Mixbandit on this computer and writes every like and dislike to a file, so the votes of a real evening can be counted.
//   node tools/live.mjs ../segue-clips/live-votes.json     then open http://localhost:8000 (PORT=8000)
// Only the page served here does this. The app itself never sends anything, and this server answers only this computer.
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const ROOT = path.join(import.meta.dirname, '..'), out = path.resolve(process.argv[2] ?? '../segue-clips/live-votes.json'), PORT = +(process.env.PORT ?? 8000), HOME = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];
const kind = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', png: 'image/png' };
// Sends the whole list each time, so a vote that is changed or taken back is right in the file too.
const HOOK = `<script>{ const send = () => { const name = (id) => { const t = tracks.find((t) => t.id === id); return t ? [t.artist, t.title].filter(Boolean).join(' - ') : id; };
  fetch('/votes', { method: 'POST', body: JSON.stringify(votes.map((v) => ({ ...v, from: name(v.from), to: name(v.to) }))) }).catch(() => say('Votes are not being saved to the file.', true)); };
  for (const k of ['put', 'del']) { const was = Store[k]; Store[k] = function (store, ...a) { const r = was.call(this, store, ...a); if (store === 'votes') setTimeout(send); return r; }; } }</script>`;
http.createServer((q, r) => {
  const no = (code) => { r.writeHead(code); r.end(); }; let p; try { p = decodeURIComponent(q.url.split('?')[0]); } catch { return no(400); } if (p.includes('\0')) return no(400);
  if (q.method === 'POST') {
    if (p !== '/votes' || !HOME.includes(q.headers.origin)) return no(403);
    let s = ''; q.on('data', (c) => { s += c; }).on('end', () => { try { const v = JSON.parse(s); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(v, null, 1)); console.log(`${v.filter((x) => x.like).length} liked, ${v.filter((x) => !x.like && x.count === 1).length} disliked, ${v.filter((x) => x.count < 1).length} skipped`); no(204); } catch { no(400); } }); return;
  }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p); if (!f.startsWith(ROOT + path.sep) || /(^|\/)\./.test(p) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return no(404);
  r.writeHead(200, { 'content-type': kind[f.split('.').pop()] ?? 'application/octet-stream', 'cache-control': 'no-cache' }); if (q.method === 'HEAD') return r.end();
  f.endsWith('/index.html') ? r.end(fs.readFileSync(f, 'utf8').replace('</body>', () => HOOK + '</body>')) : fs.createReadStream(f).pipe(r);
}).listen(PORT, '127.0.0.1', () => console.log(`Open ${HOME[0]}. Votes go to ${out}.`));
