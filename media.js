const ID3 = 'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno Industrial,Electronic,Pop Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta Rap,Top 40,Christian Rap,Pop Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock'.split(',');
// Reads artist, title, genre and cover art out of audio files, and keeps the library between sessions.
function readTags(buf) {
  const b = new Uint8Array(buf), v = new DataView(buf), out = {};
  const str = (a, n) => String.fromCharCode(...b.subarray(a, a + n));
  const text = (enc, a, z) => new TextDecoder(['windows-1252', 'utf-16', 'utf-16be', 'utf-8'][enc] ?? 'utf-8').decode(b.subarray(a, z)).split('\0')[0].trim();
  const pic = (a, z, type) => { if (z > a && z - a < 8e6) out.art ??= new Blob([b.slice(a, z)], { type: /^image\/(jpeg|png|webp|gif)$/.test(type) ? type : 'image/jpeg' }); };
  const comments = (p) => { // Vorbis comments: FLAC and Ogg
    p += 4 + v.getUint32(p, true);
    let n = v.getUint32(p, true); p += 4;
    while (n-- > 0) {
      const len = v.getUint32(p, true), s = new TextDecoder().decode(b.subarray(p + 4, p + 4 + Math.min(len, 2000))), eq = s.indexOf('='); p += 4 + len;
      const k = s.slice(0, eq).toLowerCase(); if (['title', 'artist', 'album', 'genre'].includes(k)) out[k] ??= s.slice(eq + 1).trim();
    }
  };
  try {
    if (str(0, 3) === 'ID3') {
      const ver = b[3], safe = (p) => b[p] << 21 | b[p + 1] << 14 | b[p + 2] << 7 | b[p + 3], end = Math.min(b.length, 10 + safe(6)), old = ver === 2;
      let p = 10; if (b[5] & 0x40) p += ver === 4 ? safe(10) : 4 + v.getUint32(10);
      const names = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TCON: 'genre', TCO: 'genre' };
      while (p + 10 < end && b[p]) {
        const id = str(p, old ? 3 : 4), size = old ? b[p + 3] << 16 | b[p + 4] << 8 | b[p + 5] : ver === 4 ? safe(p + 4) : v.getUint32(p + 4), a = p + (old ? 6 : 10), z = a + size;
        if (size <= 0 || z > end) break;
        if (names[id]) out[names[id]] ??= text(b[a], a + 1, z);
        if (id === 'APIC' || id === 'PIC') {
          let q = a + 1, type = 'image/jpeg';
          if (old) { type = str(q, 3) === 'PNG' ? 'image/png' : type; q += 3; } else { const e = b.indexOf(0, q); type = str(q, e - q); q = e + 1; }
          q++; // picture kind, then a description that ends in one zero, or two in UTF-16
          if (b[a] === 1 || b[a] === 2) { while (q < z && (b[q] || b[q + 1])) q += 2; q += 2; } else q = b.indexOf(0, q) + 1;
          pic(q, z, type);
        }
        p = z;
      }
    } else if (str(0, 4) === 'fLaC') {
      for (let p = 4, last = false; !last && p + 4 < b.length;) {
        last = b[p] > 127; const type = b[p] & 127, len = b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]; p += 4;
        if (type === 4) comments(p);
        if (type === 6) { const m = v.getUint32(p + 4), d = v.getUint32(p + 8 + m), q = p + 8 + m + 4 + d + 16; pic(q + 4, q + 4 + v.getUint32(q), str(p + 8, m)); }
        p += len;
      }
    } else if (str(4, 4) === 'ftyp') {
      const names = { '\xa9nam': 'title', '\xa9ART': 'artist', '\xa9alb': 'album', '\xa9gen': 'genre' };
      const walk = (p, end) => { while (p + 8 <= end) {
        const size = v.getUint32(p), id = str(p + 4, 4), z = size ? p + size : end; if (size === 1) { p += Number(v.getBigUint64(p + 8)); continue; } if (z > end || z < p + 8) return;
        if (['moov', 'udta', 'ilst'].includes(id)) walk(p + 8, z); else if (id === 'meta') walk(p + 12, z);
        else if (names[id]) out[names[id]] ??= text(3, p + 24, z); else if (id === 'covr') pic(p + 24, z, v.getUint32(p + 16) === 14 ? 'image/png' : 'image/jpeg');
        p = z;
      } };
      walk(0, b.length);
    } else if (str(0, 4) === 'OggS') {
      for (let i = 0; i < Math.min(b.length, 65536) - 8; i++) {
        if (str(i, 8) === 'OpusTags') { comments(i + 8); break; }
        if (b[i] === 3 && str(i + 1, 6) === 'vorbis') { comments(i + 7); break; }
      }
    }
  } catch { /* damaged tags: keep what was read */ }
  // Old tags give the genre as a number, like (17) for rock.
  const no = /^\(?(\d{1,3})\)?$/.exec(out.genre ?? ''); if (no) out.genre = ID3[no[1]] ?? ''; else if (out.genre) out.genre = out.genre.replace(/^(\(\d+\))+/, '');
  for (const k of ['title', 'artist', 'album', 'genre']) if (!out[k]) delete out[k];
  return out;
}

// Everything is best effort: without storage the library simply lasts one session.
const Store = {
  db: null,
  open() {
    return new Promise((done) => {
      const r = indexedDB.open('segue', 2);
      r.onupgradeneeded = () => { for (const [name, keyPath] of [['tracks', 'id'], ['waves'], ['roots', 'id'], ['votes', 'at']]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, keyPath && { keyPath }); };
      r.onsuccess = () => { this.db = r.result; this.db.onversionchange = () => { this.db.close(); this.db = null; }; done(true); }; r.onblocked = () => done(false); r.onerror = () => done(false);
    }).catch(() => false);
  },
  run(store, mode, fn) {
    return new Promise((ok, no) => {
      if (!this.db) return no(new Error('no storage'));
      const t = this.db.transaction(store, mode), r = fn(t.objectStore(store));
      t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error);
    });
  },
  all(store) { return this.run(store, 'readonly', (s) => s.getAll()).catch(() => []); },
  get(store, key) { return this.run(store, 'readonly', (s) => s.get(key)).catch(() => undefined); },
  put(store, value, key) { return this.run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))).then(() => true, () => false); },
  del(store, key) { return this.run(store, 'readwrite', (s) => s.delete(key)).catch(() => {}); },
};
if (typeof indexedDB !== 'undefined') Store.ready = Store.open();
if (typeof module !== 'undefined') module.exports = readTags;
