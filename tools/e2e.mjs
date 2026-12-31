// Drives the real app in headless Chrome and tries to break it. No dependencies, no sound.
//   node tools/e2e.mjs            run everything
//   node tools/e2e.mjs fuzz       run the checks whose name contains "fuzz"
//   node tools/e2e.mjs -fuzz      run everything else
//   SEED=7 TIME=60 node tools/e2e.mjs fuzz
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.join(import.meta.dirname, '..'), only = process.argv[2] ?? '', SEED = +(process.env.SEED ?? 1), SECONDS = +(process.env.TIME ?? 25);
const CHROME = process.env.CHROME ?? ['google-chrome', 'chromium', 'chromium-browser'].find((c) => process.env.PATH.split(':').some((p) => fs.existsSync(path.join(p, c))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs in the page before each check.
const HELPERS = `
  await ctx.resume(); limiter.disconnect(ctx.destination);
  const errs = window.errs = []; addEventListener('error', (e) => errs.push(e.message)); addEventListener('unhandledrejection', (e) => errs.push('rejected: ' + (e.reason?.stack ?? e.reason)));
  HTMLAnchorElement.prototype.click = function () { (window.saved ??= []).push(this.download); };
  window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.until = async (f, ms = 15000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out: ' + f); await sleep(20); } };
  window.check = (ok, text) => { if (!ok) throw new Error(text); };
  window.demos = async () => { $('adddemo').click(); await until(() => tracks.length >= 4 && tracks.every((t) => t.info || t.bad)); };
  window.loudness = (() => { const a = ctx.createAnalyser(); a.fftSize = 16384; limiter.connect(a); const b = new Float32Array(16384); return () => { a.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return Math.sqrt(s / b.length); }; })();
  // Where the audio engine really is, against where the page thinks it is.
  window.truth = (d) => new Promise((r) => { const voice = d.voice, old = d.node.port.onmessage; d.node.port.onmessage = (e) => { if (e.data.frame === undefined) return old(e); d.node.port.onmessage = old; const sr = ctx.sampleRate, l = d.loop; let p = e.data.pos / sr; if (l && p > l.to) p = l.from + (p - l.from) % (l.to - l.from); p = Math.min(p, d.buffer.duration); r(voice !== d.voice || e.data.frame / sr < d.anchors[0].t ? 0 : Math.abs(p - d.at(e.data.frame / sr))); }; d.node.port.postMessage({ ask: 1 }); });
  window.rss = () => new Promise((r) => { window.rssReply = r; askRss(''); });
  const fixtures = ${JSON.stringify(Object.fromEntries(['click-aac', 'click-lossless', 'stereo24'].map((n) => [n, fs.readFileSync(path.join(ROOT, 'test/fixtures', n + '.m4a')).toString('base64')])))};
  window.fixture = (n, as = n + '.m4a', change = (b) => b) => new File([change(Uint8Array.from(atob(fixtures[n]), (c) => c.charCodeAt(0)))], as, { type: 'audio/mp4' });
  window.wav = (name, { rate = 44100, ch = 1, bits = 16, sec = 1, f = (t) => 0.5 * Math.sin(2764 * t) } = {}) => { const n = Math.round(rate * sec), by = bits / 8, b = new DataView(new ArrayBuffer(44 + n * ch * by)), w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); w(0, 'RIFF'); b.setUint32(4, 36 + n * ch * by, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, bits === 32 ? 3 : 1, true); b.setUint16(22, ch, true); b.setUint32(24, rate, true); b.setUint32(28, rate * ch * by, true); b.setUint16(32, ch * by, true); b.setUint16(34, bits, true); w(36, 'data'); b.setUint32(40, n * ch * by, true);
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += by) { const v = f(i / rate, c); if (bits === 32) b.setFloat32(o, v, true); else if (bits === 24) { const q = Math.round(v * 8388607); b.setInt16(o + 1, q >> 8, true); b.setUint8(o, q & 255); } else b.setInt16(o, Math.round(v * 32767), true); } return new File([b.buffer], name, { type: 'audio/wav' }); };
  window.song = (bpm, k) => { const P = 60 / bpm; return (t) => { const b = t / P, x = (b % 1) * P, part = Math.floor(b / 16) % 4; return (part === 2 ? 0 : 0.6 * Math.sin(330 * x) * Math.exp(-x * 13)) + (part ? 0.2 * Math.sin((250 + 40 * k) * t) * Math.min(1, x * 5) : 0) + 0.05 * Math.sin((1300 + 90 * k) * t); }; };
  window.click4 = (bpm) => (t) => { const x = t % (60 / bpm); return 0.7 * Math.sin(345 * x) * Math.exp(-x * 14); };
`;

const CHECKS = {
  // Thousands of random commands. After each one the state must make sense; at the end Automix must still play.
  ...Object.fromEntries([0, 1, 2, 3].map((k) => [`fuzz ${k + 1}`, `
    addFiles([118, 121, 124, 127, 90, 0].map((b, i) => wav('Artist ' + i + ' - Track ' + i + '.wav', { rate: 22050, sec: [50, 44, 61, 38, 47, 30][i], f: b ? song(b, i) : (t) => 0.2 * Math.sin(1500 * t) * Math.sin(t) }))); await until(() => tracks.length === 6 && tracks.every((t) => t.info)); let seed = ${SEED * 1000 + k * 77 + 5}; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (a) => a[Math.floor(rnd() * a.length)], trail = [];
    const key = (k, up) => document.body.dispatchEvent(new KeyboardEvent(up ? 'keyup' : 'keydown', { key: k, bubbles: true }));
    const D = () => pick(decks), sel = (id) => { const s = $(id); s.selectedIndex = Math.floor(rnd() * s.options.length); s.dispatchEvent(new Event('change')); };
    const acts = { play: () => D().ui.play.click(), cue: () => D().el.querySelector('.cue').click(), sync: () => D().el.querySelector('.sync').click(), mode: () => pick(D().ui.modes).click(), pad: () => { const d = D(), i = Math.floor(rnd() * 8); d.padDown(i, rnd() < 0.2); if (rnd() < 0.8) d.padUp(i); }, release: () => dispatchEvent(new Event('blur')),
      loop: () => pick(D().ui.loops).click(), jump: () => pick([...D().el.querySelectorAll('[data-j],[data-n]')]).click(), lock: () => D().ui.lock.click(), knob: () => { const d = D(), k = pick(Object.keys(CONTROLS)), c = CONTROLS[k]; grabbed(d, k); d.set(k, c[1] + rnd() * (c[2] - c[1])); }, xf: () => { $('xf').value = rnd(); $('xf').oninput({ target: $('xf') }); },
      load: () => loadTo(D(), pick(tracks)), idle: () => loadIdle(pick(tracks)), queue: () => { const t = pick(tracks), i = queue.indexOf(t); i < 0 ? queue.push(t) : queue.splice(i, 1); refreshNext(); renderList(); }, auto: () => $('auto').click(), mix: () => $('mixnow').click(), opts: () => sel(pick(['beats', 'maxplay', 'energy'])),
      seek: () => { const d = D(); if (d.buffer && d.hands()) d.seek(rnd() * d.buffer.duration); }, end: () => { const d = D(); if (d.buffer && d.hands()) d.seek(d.buffer.duration - rnd() * 3); }, waves: () => $('waves').onclick({ offsetX: rnd() * 1400, offsetY: rnd() * 170 }), view: () => pick([...document.querySelectorAll('nav [data-view]')]).click(), find: () => { $('find').value = pick(['', 'a', 'zzz', 'light']); $('find').oninput(); }, sort: () => pick([...document.querySelectorAll('th')]).click(),
      row: () => pick([...$('list').querySelectorAll('tr:not(.gap)')] )?.click(), key: () => { const k = pick([...'qweiopm12347890', 'Enter']); key(k); if (rnd() < 0.8) key(k, true); }, rec: () => $('rec').click(), phones: () => setPhones(pick(['off', 'split'])), pfl: () => D().ui.pfl.click(), size: () => dispatchEvent(new Event('resize')) };
    const names = Object.keys(acts), end = Date.now() + ${SECONDS * 1000}; let n = 0;
    const sane = async () => { for (const d of decks) { const p = d.at(), dur = d.buffer?.duration ?? 0; check(Number.isFinite(p) && Number.isFinite(d.rate) && d.rate > 0.5 && d.rate < 1.5, d.name + ' position ' + p + ' rate ' + d.rate); check(!d.buffer || (p >= -0.2 && p <= dur + 0.01), d.name + ' at ' + p + ' of ' + dur); check(!d.playing || d.buffer, d.name + ' plays without a track'); const i = d.track?.info; check(!i || (i.bpm >= 0 && i.bpm < 1000 && Number.isFinite(i.anchor)), 'grid ' + i?.bpm + ' ' + i?.anchor); if (d.loop) check(d.loop.to > d.loop.from, 'loop ' + JSON.stringify(d.loop)); if (d.playing) { const e = await truth(d); check(e < 0.004, d.name + ' engine is off by ' + e); } } check(xf >= 0 && xf <= 1, 'crossfader ' + xf); check(!mix || (mix.dur > 0 && Number.isFinite(mix.when)), 'mix ' + JSON.stringify([mix?.when, mix?.dur])); check(!errs.length, errs[0]); };
    try {
      while (Date.now() < end) { if ($('audio').open) $('audio').close(); const a = pick(names); trail.push(a); n++; await acts[a](); if (rnd() < 0.4) await sleep(rnd() * 160); if (n % 4 === 0) await sane(); }
      trail.push('| recover'); dispatchEvent(new Event('blur')); if ($('audio').open) $('audio').close(); await setPhones('off'); if (auto) await startAuto(); if (mix) await until(() => !mix, 45000);
      for (const d of decks) { d.setLoop(0); for (const k in CONTROLS) if (k !== 'tempo') d.set(k, CONTROLS[k][3]); } $('maxplay').value = '0'; await sleep(200); await startAuto(); check(auto, 'Automix did not start: ' + $('status').textContent);
      await until(() => loudness() > 0.02, 9000); let quiet = 0; for (let i = 0; i < 25; i++) { await sleep(200); quiet = loudness() < 0.004 ? quiet + 1 : 0; check(quiet < 12, 'Automix went silent. xf ' + xf + ' ' + decks.map((d) => d.name + (d.playing ? ' plays ' : ' stopped ') + d.at().toFixed(1)).join(', ')); } await sane();
    } catch (e) { throw new Error(e.message + ' after ' + n + ' commands: ' + trail.slice(-9).join(' ')); }
    return n + ' commands';`])),

  'odd files': `
    const click = click4(120), F = [wav('8k.wav', { rate: 8000, sec: 20, f: click }), wav('96k.wav', { rate: 96000, sec: 15, f: click }), wav('24bit.wav', { bits: 24, ch: 2, sec: 15, f: click }), wav('float.wav', { bits: 32, sec: 15, f: click }), wav('six channels.wav', { ch: 6, sec: 12, f: click }), wav('blip.wav', { sec: 0.05 }), wav('short.wav', { sec: 3, f: click }), wav('silence.wav', { sec: 20, f: () => 0 }), wav('one sample.wav', { sec: 1 / 44100 }), wav('loud.wav', { bits: 32, sec: 12, f: (t) => 9 * Math.sin(500 * t) }), wav('nan.wav', { bits: 32, sec: 12, f: (t) => (t > 2 && t < 2.1 ? NaN : click(t)) }),
      new File([], 'empty.mp3', { type: 'audio/mpeg' }), new File([crypto.getRandomValues(new Uint8Array(60000))], 'noise.mp3', { type: 'audio/mpeg' }), new File([(await wav('x', { sec: 9 }).arrayBuffer()).slice(0, 9999)], 'cut.wav', { type: 'audio/wav' }), new File(['<html>'], 'page.flac'), wav('Žika & <b>Đoka</b> "live" 100%.wav', { sec: 12, f: click })];
    addFiles(F); await until(() => tracks.length === F.length && tracks.every((t) => t.info || t.bad), 40000); const by = (n) => tracks.find((t) => t.id.startsWith(n));
    for (const n of ['8k', '96k', '24bit', 'float', 'six']) check(Math.abs(by(n).info?.bpm - 120) < 0.6, n + ': bpm ' + by(n).info?.bpm + ' bad ' + by(n).bad);
    for (const n of ['empty', 'noise', 'page']) check(by(n).bad, n + ' should be unreadable');
    check(!document.querySelector('#list b'), 'markup in a file name was rendered');
    for (const t of tracks.filter(usable)) { await loadTo(A, t); check(A.buffer, t.id + ' did not load'); A.play(); await sleep(120); check(Number.isFinite(A.at()), t.id + ' position'); A.set('tempo', 6); A.setLoop(4); A.jump(1); await sleep(60); A.stop(); check(Number.isFinite(loudness()), t.id + ' broke the audio output'); }
    await sleep(500); check(Number.isFinite(loudness()), 'output is stuck'); await demos(); await loadTo(A, tracks.at(-1)); A.play(undefined, 20); await sleep(700); check(loudness() > 0.02, 'silent after odd files: ' + loudness()); return tracks.filter(usable).length + ' playable, ' + tracks.filter((t) => t.bad).length + ' unreadable';`,

  'import while playing': `
    addFiles([wav('now.wav', { ch: 2, sec: 60, f: song(124, 1) })]); await until(() => tracks[0]?.info); await loadTo(A, tracks[0]); A.play(undefined, 5); setX(0); await sleep(400); const files = Array.from({ length: 24 }, (_, i) => wav('Crate ' + i + '.wav', { rate: 22050, sec: 40 + i, f: song(110 + i, i % 5) })); let quiet = 0, worst = 0, slow = 0, last = performance.now(); addFiles(files); last = performance.now();
    while (!tracks.every((t) => t.info || t.bad)) { await sleep(40); const n = performance.now(); slow = Math.max(slow, n - last - 40); last = n; quiet = loudness() < 0.02 ? quiet + 1 : 0; worst = Math.max(worst, quiet); check(await truth(A) < 0.004, 'deck lost its place'); } await until(() => !scanning, 8000); check(worst < 5, 'music dropped out'); check(slow < 500, 'the screen froze for ' + slow.toFixed(0) + ' ms'); check(tracks.length === 25 && tracks.every((t) => t.info && t.stored), 'some tracks were lost'); check(new Set(tracks.slice(1).map((t) => Math.round(t.info.bpm))).size >= 23, 'analyses got mixed up'); check(!$('progress').textContent, 'progress is stuck'); const one = tracks.pop(); remove(tracks[5]); addFiles([files[5]]); await until(() => tracks.at(-1).info); return 'slowest frame ' + slow.toFixed(0) + ' ms';`,

  'skipping talk': `
    let seed = 4; const talky = (t) => 0.4 * Math.sin(2 * Math.PI * (130 + 30 * Math.sin(t * 1.7)) * t) * Math.max(0, Math.sin(t * 9.1 + 3 * Math.sin(t * 2.3) + 2 * Math.sin(t * 5.9))) ** 2, clip = (b, k, before) => { const s = song(b, k), end = before + 64 * 60 / b * 1.5; return wav('Clip ' + k + '.wav', { rate: 22050, sec: end + 9, f: (t) => (t < before || t > end ? talky(t) : s(t - before)) }); };
    const pre = [14.3, 19.8, 11.6]; addFiles([120, 122, 124].map((b, k) => clip(b, k, pre[k]))); await until(() => tracks.length === 3 && tracks.every((t) => t.info)); tracks.forEach((t, k) => check(t.info.in > pre[k] - 0.05 && t.info.in < pre[k] + 2.1, 'starts at ' + t.info.in + ' not ' + pre[k])); $('beats').value = '16'; const out = [];
    for (const mode of ['beat', 'best', 'start']) { $('enter').value = mode; await A.load(tracks[0]); await B.load(tracks[1]); B.auto = true; const first = A.pos; check(mode === 'start' ? first < 1 : first > pre[0] - 0.1, mode + ': cued at ' + first); setX(0); if (!auto) setAuto(true); A.play(undefined, leaveAt(A) - 1); await until(() => mix, 6000); const from = mix.bPos, stop = mix.from.at(mix.when) + mix.dur * mix.from.rate; check(mode === 'start' ? from < 3 : from > pre[1] - 0.1, mode + ': next track comes in at ' + from); check(stop < tracks[0].info.out + 0.6, mode + ': plays into the talking'); await until(() => ctx.currentTime > mix.bStart + 0.3, 20000); check(loudness() > 0.02, mode + ': silent'); endMix(false); decks.forEach((d) => d.stop()); out.push(mode + ' ' + from.toFixed(1)); } return out.join(', ');`,

  'm4a': `
    const lock = (b) => { const at = [...b.keys()].find((i) => String.fromCharCode(...b.subarray(i, i + 4)) === 'stsd') + 16; b.set([100, 114, 109, 115], at); return b; };
    addFiles([fixture('click-aac'), fixture('click-lossless'), fixture('stereo24'), fixture('click-aac', 'locked.m4a', lock), fixture('click-lossless', 'half.m4a', (b) => b.slice(0, b.length / 2))]); await until(() => tracks.length === 5 && tracks.every((t) => t.info || t.bad)); const [aac, alac, hi, locked, half] = tracks;
    for (const t of [aac, alac]) { check(Math.abs(t.info?.bpm - 120) < 0.3, t.id + ' bpm ' + t.info?.bpm); check(t.title === 'Song' && t.artist === 'Ana', t.id + ' tags ' + t.title + ' ' + t.artist); check(Math.abs(t.info.duration - 12) < 0.1, t.id + ' lasts ' + t.info.duration); await loadTo(A, t); check(A.buffer, t.id + ' did not load'); A.play(undefined, 0); setX(0); await sleep(700); check(loudness() > 0.01, t.id + ' is silent'); check(await truth(A) < 0.004, t.id + ' position'); A.stop(); await sleep(400); }
    check(hi.info, '24-bit file not read'); check(locked.bad === 'Protected', 'protected file: ' + locked.bad); await loadTo(A, locked); check(/copy-protected/.test(notice.text), 'no explanation for a protected file'); check(half.bad, 'half a file was accepted'); return 'AAC and lossless play, protected explained';`,

  'automix with awkward libraries': `
    const click = click4(125); const run = async (files, label) => { if (auto) setAuto(false); mix = null; decks.forEach((d) => { d.stop(); d.track = null; d.buffer = null; d.label(); }); tracks.length = queue.length = recent.length = 0; addFiles(files); await until(() => tracks.length === files.length && tracks.every((t) => t.info || t.bad)); await startAuto(); let quiet = 0, worst = 0; const t0 = Date.now(), n0 = log.length; while (Date.now() - t0 < 11000) { await sleep(150); quiet = decks.some((d) => d.playing) ? 0 : quiet + 1; worst = Math.max(worst, quiet); } check(auto && worst < 8, label + ': nothing played for ' + (worst * 0.15).toFixed(1) + ' s, Automix ' + auto); return label + ' ' + (log.length - n0); };
    const out = []; out.push(await run([wav('solo.wav', { sec: 7, f: click })], 'one track'), await run([1, 2, 3].map((i) => wav('s' + i + '.wav', { sec: 3 + i, f: click4(118 + i) })), 'very short tracks'), await run([wav('ok1.wav', { sec: 6, f: click }), new File(['x'], 'bad.mp3', { type: 'audio/mpeg' }), wav('ok2.wav', { sec: 6, f: click4(90) })], 'mismatched tempos')); return out.join(', ');`,

  'file vanishes': `
    await demos(); addFiles([wav('gone.wav', { sec: 12, f: click4(124) })]); await until(() => tracks.length === 5 && tracks[4].info); const t = tracks[4]; t.file = { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) };
    A.play(); await loadTo(A, tracks[0]); A.play(undefined, 10); setX(0); queue.push(t); await startAuto(); await until(() => B.buffer && !preparing); check(B.track !== t && auto && A.playing, 'Automix should move on to another track'); return 'moved on to ' + B.track.title;`,

  'device goes away': `
    await demos(); await loadTo(A, tracks[0]); A.play(undefined, 10); setX(0); await startAuto(); await sleep(500); await ctx.suspend(); const p = A.at(); await sleep(800); check(Math.abs(A.at() - p) < 0.05, 'position ran on while audio was stopped'); check($('status').textContent.length > 0 && /audio|sound/i.test($('status').textContent), 'no message when audio stops: ' + $('status').textContent); document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await sleep(600); check(ctx.state === 'running', 'a click should bring audio back'); await sleep(300); const e = await truth(A); check(e < 0.004, 'out of step after resume by ' + e); return 'recovered';`,

  'no storage, broken settings': `
    Store.run = () => Promise.reject(new Error('off')); addFiles([wav('a.wav', { sec: 12, f: click4(124) })]); await until(() => tracks[0]?.info); await sleep(200); check(tracks[0].info.full, 'waveform lost without storage'); await loadTo(A, tracks[0]); A.play(); await sleep(200); check(A.playing, 'does not play'); return 'plays';`,

  'long recordings stay safe': `
    await demos(); const t = tracks[0]; t.info.duration = 7200; await loadTo(A, t); check(!A.buffer, 'a two-hour file should not be decoded into memory'); await startAuto(); await until(() => main() && other(main()).buffer); check(![A.track, B.track].includes(t), 'Automix picked it'); return 'refused';`,

  'damaged library': `
    const files = [1, 2, 3].map((i) => wav('lib' + i + '.wav', { sec: 14, f: click4(120 + i) })); addFiles(files); await until(() => tracks.length === 3 && tracks.every((t) => t.stored)); const id = tracks[0].id;
    const reload = async () => { tracks.length = 0; roots.length = 0; await restore(); await sleep(100); };
    await reload(); check(tracks.length === 3 && tracks.every((t) => t.info && !t.info.full), 'library not restored'); check(!tracks.some(usable), 'files need access first'); addFiles(files); await sleep(200); check(tracks.length === 3 && tracks.every(usable), 'files not matched to the library');
    await Store.del('waves', id); const t = tracks.find((x) => x.id === id); await loadTo(A, t); await until(() => t.info?.bpm, 8000); await loadTo(A, t); check(A.buffer, 'missing waveform is not rebuilt');
    const good = await Store.get('tracks', id); await Store.put('tracks', { ...good, id: 'x|1', info: null, cues: null, title: null }); await Store.put('tracks', { id: 'y|1' }); await Store.put('tracks', { ...good, id: 'z|1', info: { bpm: 'fast' } }); await Store.put('roots', { id: 'r' }); A.stop(); A.track = null; A.buffer = null; await reload(); drawList(); check(tracks.length >= 3, 'damaged rows broke the library'); check(tracks.filter((t) => t.info).every((t) => Number.isFinite(t.info.duration)), 'a damaged row was accepted'); drawList(); check(!$('reconnect').hidden, 'no way to reconnect the music'); $('adddemo').click(); await until(() => tracks.some(usable)); await startAuto(); check(auto, 'Automix will not start'); check(!errs.length, errs[0]); return tracks.length + ' tracks';`,

  'storage full': `
    const put = Store.put; Store.put = async () => false; addFiles([1, 2].map((i) => wav('full' + i + '.wav', { sec: 12, f: click4(120 + i) }))); await until(() => tracks.length === 2 && tracks.every((t) => t.info)); for (let i = 0; i < 4; i++) { await loadTo(A, tracks[i % 2]); check(A.buffer && A.track.info.full, 'cannot load without storage'); A.play(); await sleep(60); A.stop(); } return 'still plays';`,

  'hands on during a mix': `
    addFiles([120, 122, 124].map((b, i) => wav('Hands ' + i + '.wav', { rate: 22050, sec: 60, f: song(b, i) }))); await until(() => tracks.length === 3 && tracks.every((t) => t.info)); $('beats').value = '16'; const start = async () => { if (mix) endMix(false); decks.forEach((d) => d.stop()); await A.load(tracks[0]); await B.load(tracks[1]); B.auto = true; A.setLoop(0); setX(0); if (!auto) setAuto(true); A.play(undefined, 30); await sleep(80); mixNow(); check(mix, 'no mix'); await until(() => ctx.currentTime > mix.when + mix.dur * 0.3); };
    const ends = { 'pause old': () => A.toggle(), 'pause new': () => B.toggle(), cue: () => B.cueKey(), sync: () => B.syncKey(), automix: () => startAuto(), tempo: () => { grabbed(B, 'tempo'); B.set('tempo', 3); }, load: () => loadTo(A, tracks[2]), remove: () => { selected = A.track; remove(selected); } }; const out = [];
    for (const [name, f] of Object.entries(ends)) { await start(); await f(); await sleep(250); if (mix) { check(/load|remove|automix/.test(name), name + ' should end the mix'); endMix(true); } await sleep(150); const live = decks.filter((d) => d.playing); check(live.length, name + ': nothing plays'); check(live.some((d) => d.n.xf.gain.value > 0.3), name + ': the playing deck is muted, xf ' + xf); check(live.every((d) => Math.abs(d.ui.c.low.value) < 0.01), name + ': bass left cut'); check(!errs.length, name + ': ' + errs[0]); out.push(name); } return out.join(', ');`,

  'soak: automix set': `
    addFiles([118, 121, 124, 127, 122, 119].map((b, i) => wav('Set ' + i + '.wav', { rate: 22050, sec: 50 + i * 3, f: song(b, i) }))); await until(() => tracks.length === 6 && tracks.every((t) => t.info)); $('beats').value = '16'; await startAuto(); const seen = [], end = Date.now() + ${SECONDS * 1000 + 20000}; let quiet = 0, worst = 0, off = 0, last = null;
    while (Date.now() < end) { const d = main(); if (d && !mix && d.track !== last && other(d).buffer && !preparing) { last = d.track; seen.push(last.title); d.seek(Math.max(d.at(), leaveAt(d) - 3)); await sleep(150); } await sleep(100); quiet = loudness() < 0.01 ? quiet + 1 : 0; worst = Math.max(worst, quiet); if (mix && mix.kind !== 'echo' && ctx.currentTime > mix.bStart + 0.2 && ctx.currentTime < mix.when + mix.dur - 0.2) { const f = (d) => { const p = d.at(), i = d.track.info; return (p - C.beatNear(i, p).time) * i.bpm / 60; }; let x = f(A) - f(B); x -= Math.round(x); off = Math.max(off, Math.abs(x) * 500); } check(!errs.length, errs[0]); check(auto, 'Automix switched itself off'); }
    check(worst < 8, 'silence for ' + worst / 10 + ' s'); check(off < 12, 'beats ' + off.toFixed(1) + ' ms apart'); check(seen.every((t, i) => t !== seen[i - 1]), 'same track twice in a row'); return seen.length + ' tracks, beats within ' + off.toFixed(1) + ' ms';`,

  // Decoded audio lives outside the JavaScript heap, so this one is measured from the outside, over the whole process.
  'memory over 60 loads': `
    addFiles([0, 1, 2, 3].map((i) => wav('m' + i + '.wav', { ch: 2, sec: 60, f: click4(120 + i) }))); await until(() => tracks.length === 4 && tracks.every((t) => t.info)); const load = async (n) => { for (let i = 0; i < n; i++) { await A.load(tracks[i % 4]); A.play(); if (i % 10 === 0) { A.mode = 'FX'; A.padDown(0); await sleep(20); A.padUp(0); } } await sleep(400); window.gc?.(); await sleep(600); window.gc?.(); }; await load(12); const a = await rss(); await load(60); const b = await rss(); check(b - a < 150, 'grew from ' + a + ' to ' + b + ' MB'); return a + ' to ' + b + ' MB';`,
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'segue-e2e-'));
const chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--enable-precise-memory-info', '--js-flags=--expose-gc', `--user-data-dir=${dir}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
let failed = 0;
try {
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const base = `http://127.0.0.1:${fs.readFileSync(portFile, 'utf8').split('\n')[0]}`, url = pathToFileURL(path.join(ROOT, 'index.html'));
  const ws = new WebSocket((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const wait = new Map(), thrown = {};
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d.result ?? d); if (d.method === 'Runtime.exceptionThrown') (thrown[d.sessionId] ??= []).push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); if (d.method === 'Runtime.bindingCalled') cmd('Runtime.evaluate', { expression: `rssReply(${rss()})` }, d.sessionId); };
  // Resident memory of all our Chrome processes, in MB (Linux only).
  const rss = () => { try { let kb = 0; for (const p of fs.readdirSync('/proc')) if (/^\d+$/.test(p)) { try { if (fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(dir)) kb += +/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] || 0; } catch { /* it just exited */ } } return Math.round(kb / 1024); } catch { return 0; } };
  const cmd = (method, params = {}, sessionId) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const run = async ([name, body]) => {
    // Every check gets its own profile, so stored libraries don't leak between them.
    const { browserContextId } = await cmd('Target.createBrowserContext'), { targetId } = await cmd('Target.createTarget', { url: String(url), browserContextId }), { sessionId } = await cmd('Target.attachToTarget', { targetId, flatten: true });
    await cmd('Runtime.enable', {}, sessionId); await cmd('Runtime.addBinding', { name: 'askRss' }, sessionId); await cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 1, mobile: false }, sessionId); await sleep(700);
    const t0 = Date.now(), r = await Promise.race([cmd('Runtime.evaluate', { expression: `(async () => { ${HELPERS} return await (async () => { ${body} })(); })()`, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId), sleep((SECONDS + 75) * 1000).then(() => ({ exceptionDetails: { text: 'check hung' } }))]);
    const bad = r.exceptionDetails ? (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0] : thrown[sessionId]?.[0]?.split('\n').slice(0, 3).join(' ');
    if (bad) { failed++; for (const t of (thrown[sessionId] ?? []).slice(0, 2)) console.log('       ', t.split('\n').slice(0, 4).map((l) => l.trim().replace(/file:\S*\//, '')).join(' < ')); }
    console.log(`${bad ? 'FAIL' : 'ok  '} ${name} (${((Date.now() - t0) / 1000).toFixed(0)}s): ${bad ?? r.result.value}`);
    await cmd('Target.disposeBrowserContext', { browserContextId });
  };
  const jobs = Object.entries(CHECKS).filter(([n]) => (only[0] === '-' ? !n.includes(only.slice(1)) : n.includes(only)));
  await Promise.all(Array.from({ length: Math.min(6, os.cpus().length - 1) }, async () => { while (jobs.length) await run(jobs.shift()); }));
} finally { chrome.kill(); await sleep(400); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(failed ? 1 : 0);
