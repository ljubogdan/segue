// Apple Lossless decoder for M4A files. Browsers other than Safari can't read these.
// Follows Apple's open source reference decoder. Mono and stereo, 16 to 24 bits.
function SegueAlac() {
  // Finds the audio track inside the MP4 container. Returns null when there is no Apple Lossless in it.
  function open(buf) {
    const v = new DataView(buf), b = new Uint8Array(buf), id = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const boxes = (p, end) => { const out = []; while (p + 8 <= end) { let size = v.getUint32(p), head = 8; if (size === 1 && p + 16 <= end) { size = Number(v.getBigUint64(p + 8)); head = 16; } if (!size) size = end - p; if (size < head || p + size > end) break; out.push({ id: id(p + 4), at: p + head, end: p + size }); p += size; } return out; };
    const into = (list, name) => list.filter((x) => x.id === name).flatMap((x) => boxes(x.at, x.end));
    if (buf.byteLength < 12 || id(4) !== 'ftyp') return null;
    for (const trak of into(boxes(0, buf.byteLength), 'moov').filter((x) => x.id === 'trak')) {
      const stbl = into(into(into(boxes(trak.at, trak.end), 'mdia'), 'minf'), 'stbl'), box = (n) => stbl.find((x) => x.id === n), stsd = box('stsd');
      if (!stsd) continue;
      const kind = id(stsd.at + 12);
      if (kind === 'drms' || kind === 'enca') throw new Error('protected');
      if (kind !== 'alac') continue;
      let c = stsd.at + 44; while (c < stsd.end - 32 && !(id(c) === 'alac' && v.getUint32(c - 4) === 36)) c++;
      c += 8;
      const cfg = { frame: v.getUint32(c), bits: b[c + 5], pb: b[c + 6], mb: b[c + 7], kb: b[c + 8], channels: b[c + 9], rate: v.getUint32(c + 20) };
      const z = box('stsz').at, fixed = v.getUint32(z + 4), count = v.getUint32(z + 8), s = box('stsc').at, co = box('stco') ?? box('co64'), wide = co.id === 'co64', chunks = v.getUint32(co.at + 4), runs = v.getUint32(s + 4);
      const packets = [];
      for (let k = 0, r = 0; k < chunks && packets.length < count; k++) {
        while (r + 1 < runs && v.getUint32(s + 8 + (r + 1) * 12) <= k + 1) r++;
        let p = wide ? Number(v.getBigUint64(co.at + 8 + k * 8)) : v.getUint32(co.at + 8 + k * 4);
        for (let q = v.getUint32(s + 12 + r * 12); q > 0 && packets.length < count; q--) { const size = fixed || v.getUint32(z + 12 + packets.length * 4); packets.push([p, size]); p += size; }
      }
      return { ...cfg, packets, bytes: b };
    }
    return null;
  }

  function decode(buf) {
    const f = open(buf);
    if (!f) return null;
    if (f.channels < 1 || f.channels > 2 || f.bits < 16 || f.bits > 24 || !f.frame || f.frame > 65536) throw new Error('unsupported');
    const { bytes: b, frame: N } = f, out = Array.from({ length: f.channels }, () => new Float32Array(f.packets.length * N)), scale = 2 ** (1 - f.bits);
    const res = [new Int32Array(N), new Int32Array(N)], pcm = [new Int32Array(N), new Int32Array(N)], low = [new Int32Array(N), new Int32Array(N)];
    let bit = 0, total = 0;
    const read = (n) => { let r = 0; while (n > 0) { const free = 8 - (bit & 7), take = Math.min(free, n); r = r * 2 ** take + ((b[bit >> 3] >> (free - take)) & ((1 << take) - 1)); bit += take; n -= take; } return r; };
    const signed = (n) => { const x = read(n); return x >= 2 ** (n - 1) ? x - 2 ** n : x; };
    // One adaptive Golomb code: a run of ones, then k bits.
    const golomb = (k, m, raw) => {
      let ones = 0; while (ones < 9 && read(1)) ones++;
      if (ones === 9) return read(raw);
      const x = read(k); if (x > 1) return ones * m + x - 1;
      bit--; return ones * m;
    };
    const residual = (to, n, bits, pb) => {
      const limit = (1 << f.kb) - 1; let mean = f.mb, extra = 0;
      for (let c = 0; c < n;) {
        const k = Math.min(31 - Math.clz32((mean >>> 9) + 3), f.kb), code = golomb(k, (1 << k) - 1, bits), x = code + extra;
        to[c++] = x & 1 ? -((x + 1) / 2) : x / 2;
        mean = code > 65535 ? 65535 : pb * x + mean - ((pb * mean) >>> 9);
        extra = 0;
        if (mean < 128 && c < n) {
          const kz = Math.clz32(mean) - 24 + ((mean + 16) >> 6), run = golomb(kz, ((1 << kz) - 1) & limit, 16);
          if (c + run > n) throw new Error('damaged');
          to.fill(0, c, c + run); c += run; extra = run < 65535 ? 1 : 0; mean = 0;
        }
      }
    };
    const predict = (from, to, n, co, order, bits, shift) => {
      const sh = 32 - bits, half = shift ? 1 << (shift - 1) : 0; to[0] = from[0];
      if (!order) { for (let j = 1; j < n; j++) to[j] = from[j]; return; }
      const simple = order === 31 ? n : Math.min(n, order + 1);
      for (let j = 1; j < simple; j++) to[j] = ((from[j] + to[j - 1]) << sh) >> sh;
      for (let j = simple; j < n; j++) {
        const top = to[j - order - 1]; let sum = 0, d = from[j];
        for (let k = 0; k < order; k++) sum = (sum + Math.imul(co[k], to[j - 1 - k] - top)) | 0;
        to[j] = ((d + top + ((sum + half) >> shift)) << sh) >> sh;
        const way = Math.sign(d);
        for (let k = order - 1; way && k >= 0; k--) { const gap = top - to[j - 1 - k], s = Math.sign(gap); co[k] -= way * s; d -= (order - k) * ((way * Math.abs(gap)) >> shift); if (d * way <= 0) break; }
      }
    };
    for (const [at, size] of f.packets) {
      bit = at * 8; const end = Math.min(b.length, at + size) * 8; let made = 0;
      for (let ch = 0; bit + 3 <= end;) {
        const tag = read(3);
        if (tag === 7) break;
        if (tag === 4) { read(4); const align = read(1); let n = read(8); if (n === 255) n += read(8); if (align) bit = (bit + 7) & ~7; bit += n * 8; continue; }
        if (tag === 6) { let n = read(4); if (n === 15) n += read(8) - 1; bit += n * 8; continue; }
        const two = tag === 1 ? 2 : 1; if (tag > 1 && tag !== 3) throw new Error('damaged');
        if (ch + two > f.channels) break;
        read(16); const partial = read(1), extra = read(2) * 8, plain = read(1), n = partial ? read(32) : N; if (n > N) throw new Error('damaged');
        if (plain) for (let i = 0; i < n; i++) for (let c = 0; c < two; c++) pcm[c][i] = signed(f.bits);
        else {
          const mixBits = read(8), mix = signed(8), bits = f.bits - extra + two - 1, heads = [];
          for (let c = 0; c < two; c++) { const mode = read(4), shift = read(4), pb = read(3), order = read(5), co = new Int16Array(order); for (let i = 0; i < order; i++) co[i] = signed(16); heads.push({ mode, shift, pb, order, co }); }
          if (extra) for (let i = 0; i < n; i++) for (let c = 0; c < two; c++) low[c][i] = read(extra);
          for (let c = 0; c < two; c++) { const h = heads[c]; residual(res[c], n, bits, (f.pb * h.pb) >> 2); if (h.mode) predict(res[c], res[c], n, null, 31, bits, 0); predict(res[c], pcm[c], n, h.co, h.order, bits, h.shift); }
          if (two === 2 && mix) for (let i = 0; i < n; i++) { const u = pcm[0][i], d = pcm[1][i], l = u + d - ((mix * d) >> mixBits); pcm[0][i] = l; pcm[1][i] = l - d; }
          if (extra) for (let c = 0; c < two; c++) for (let i = 0; i < n; i++) pcm[c][i] = (pcm[c][i] << extra) | low[c][i];
        }
        for (let c = 0; c < two; c++) { const o = out[ch + c], x = pcm[c]; for (let i = 0; i < n; i++) o[total + i] = x[i] * scale; }
        ch += two; made = n;
      }
      total += made;
    }
    if (!total) throw new Error('damaged');
    return { rate: f.rate, channels: out.map((c) => c.subarray(0, total).slice()) };
  }
  return { open, decode };
}
if (typeof module !== 'undefined') module.exports = SegueAlac();
