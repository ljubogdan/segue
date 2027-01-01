const test = require('node:test');
const assert = require('node:assert/strict');
const readTags = require('../media.js');

const bytes = (...p) => Uint8Array.from(p.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : typeof x === 'number' ? [x] : [...x])));
const u32 = (n) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255], l32 = (n) => u32(n).reverse(), syn = (n) => [n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127];
const utf16 = (s) => [255, 254, ...[...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];
const JPG = [255, 216, 255, 1, 2, 3];
const art = async (t) => [...new Uint8Array(await t.art.arrayBuffer())];

for (const ver of [3, 4]) test(`ID3v2.${ver}`, async () => {
  const size = ver === 4 ? syn : u32, f = (id, d) => bytes(id, size(d.length), 0, 0, d);
  const body = bytes(f('TIT2', bytes(1, utf16('Čudo'))), f('TPE1', bytes(3, new TextEncoder().encode('Šaban'))), f('APIC', bytes(1, 'image/jpeg', 0, 3, utf16('x'), 0, 0, JPG)), f('TALB', bytes(0, 'LP')), new Uint8Array(30));
  const t = readTags(bytes('ID3', ver, 0, 0, syn(body.length), body).buffer);
  assert.deepEqual([t.title, t.artist, t.album], ['Čudo', 'Šaban', 'LP']);
  assert.deepEqual(await art(t), JPG);
});
const vorbis = bytes(l32(3), 'abc', l32(2), l32(10), 'TITLE=Song', l32(10), 'artist=Ana');
test('FLAC', async () => {
  const p = bytes(u32(3), u32(9), 'image/png', u32(0), new Uint8Array(16), u32(JPG.length), JPG), b3 = (n) => u32(n).slice(1);
  const t = readTags(bytes('fLaC', 4, b3(vorbis.length), vorbis, 134, b3(p.length), p, 0, 0, 0, 0, 0).buffer);
  assert.deepEqual([t.title, t.artist, t.art.type], ['Song', 'Ana', 'image/png']);
  assert.deepEqual(await art(t), JPG);
});
test('Ogg Opus', () => assert.equal(readTags(bytes('OggS', new Uint8Array(24), 'OpusTags', vorbis).buffer).artist, 'Ana'));
test('M4A', async () => {
  const box = (id, ...d) => { const b = bytes(...d); return bytes(u32(b.length + 8), id, b); }, data = (type, d) => box('data', u32(type), u32(0), d);
  const t = readTags(bytes(box('ftyp', 'M4A '), box('mdat', new Uint8Array(9)), box('moov', box('udta', box('meta', u32(0), box('ilst', box('\xa9nam', data(1, 'Noć'.normalize() && new TextEncoder().encode('Noć'))), box('\xa9ART', data(1, 'Ana')), box('covr', data(13, JPG))))))).buffer);
  assert.deepEqual([t.title, t.artist], ['Noć', 'Ana']);
  assert.deepEqual(await art(t), JPG);
});
test('genre, as words or as an old number', () => {
  const tag = (g) => { const d = bytes(3, new TextEncoder().encode(g)), body = bytes('TCON', syn(d.length), 0, 0, d, new Uint8Array(20)); return readTags(bytes('ID3', 4, 0, 0, syn(body.length), body).buffer).genre; };
  assert.deepEqual(['Deep House', '(17)', '35', '(4)Disco', '(255)'].map(tag), ['Deep House', 'Rock', 'House', 'Disco', undefined]);
  assert.equal(readTags(bytes('fLaC', 132, 0, 0, 30, l32(3), 'abc', l32(1), l32(10), 'GENRE=Folk', 0).buffer).genre, 'Folk');
});
test('damaged and untagged files are fine', () => {
  assert.deepEqual(readTags(new ArrayBuffer(0)), {});
  assert.deepEqual(readTags(bytes('ID3', 3, 0, 0, syn(5000), 'TIT2', u32(99999)).buffer), {});
  assert.deepEqual(readTags(bytes('fLaC', 4, 0, 1, 0, 255, 255, 255, 255).buffer), {});
});
