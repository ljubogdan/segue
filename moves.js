// The DJ's book of transitions. Each recipe says what the hands do and when it suits the music.
// The faders never carry a transition: the new track is up to full level early, both play together through the
// middle, and the change is made with bass, voices, filters, rhythm and drops.
//   fade  both tracks run together in time; `mid` puts the new track's drop in the middle instead of at the end
//   cut   a short exit at any tempo, then the new track lands on its drop
// do(u, s) gets the progress from 0 to 1 and a smooth step, and returns:
//   x crossfader, swap who has the bass (0 old, 1 new), from / to knobs, and send, wash, jet, crush, wob for the old track.
// energy is the range (1 to 10) it suits, w its weight, soft means it also fits the Smooth style, wild only the Wild one,
// key means the keys must agree.
function SegueMoves() {
  const meet = (u, s, late = 0.85) => { const t = Math.max(0.6, late - 0.18); return 0.5 * s(u / 0.2) + 0.5 * s((u - t) / (1 - t)); }; // both at full level, then an unhurried way out
  const long = (u, s) => 0.5 * s(u / 0.22) + 0.5 * s((u - 0.62) / 0.38);
  const at = (u, s, t, width = 0.13) => s((u - t + width / 2) / width); // a change around moment t
  return {
    // ---- gentle
    handoff: { type: 'fade', label: 'part by part', soft: 1, key: 1, energy: [1, 8], w: 1.25, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.45, 0.12), to: { high: -0.8 * (1 - s(u / 0.3)), mid: -0.6 * (1 - at(u, s, 0.65, 0.25)) }, from: { high: -0.6 * s((u - 0.2) / 0.3), mid: -0.7 * at(u, s, 0.68, 0.25), filter: 0.4 * s((u - 0.75) / 0.25) }, send: 0.5 * s((u - 0.88) / 0.1) }) },
    longride: { type: 'fade', label: 'long ride', soft: 1, key: 1, energy: [1, 6], beats: 64, w: 1.1, do: (u, s) => ({ x: long(u, s), swap: at(u, s, 0.5, 0.08), to: { high: -0.4 * (1 - s(u / 0.4)) }, from: { high: -0.4 * s((u - 0.5) / 0.3), filter: 0.35 * s((u - 0.7) / 0.3) } }) },
    rise: { type: 'fade', label: 'opening filter', soft: 1, key: 1, energy: [3, 9], w: 1.1, do: (u, s) => ({ x: meet(u, s, 0.8), swap: at(u, s, 0.5), to: { filter: 0.62 * (1 - s(u / 0.5)), mid: -0.4 * (1 - s((u - 0.35) / 0.2)) }, from: { mid: -0.6 * s((u - 0.45) / 0.2), high: -0.5 * s((u - 0.5) / 0.4) } }) },
    submerge: { type: 'fade', label: 'underwater fade', soft: 1, energy: [1, 7], w: 1.1, do: (u, s) => ({ x: meet(u, s, 0.85), swap: at(u, s, 0.5), to: { filter: 0.45 * (1 - s(u / 0.45)), mid: -0.4 * (1 - s((u - 0.25) / 0.25)) }, from: { filter: -0.62 * s((u - 0.1) / 0.75) } }) },
    bass: { type: 'fade', label: 'bassline first', soft: 1, key: 1, energy: [3, 9], w: 1.1, do: (u, s) => ({ x: 0.5 * s(u / 0.12) + 0.5 * s((u - 0.65) / 0.35), swap: s(u / 0.14), to: { mid: -0.85 * (1 - s((u - 0.45) / 0.2)), high: -0.8 * (1 - s((u - 0.3) / 0.25)) }, from: { mid: -0.7 * s((u - 0.45) / 0.2), high: -0.5 * s((u - 0.35) / 0.3) } }) },
    voicefirst: { type: 'fade', label: 'voice first', soft: 1, key: 1, energy: [2, 8], w: 1, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.7, 0.13), to: { mid: -0.3 * (1 - s(u / 0.2)), high: -0.6 * (1 - s((u - 0.4) / 0.3)) }, from: { mid: -0.85 * s(u / 0.25), high: -0.5 * s((u - 0.6) / 0.3) } }) },
    swell: { type: 'fade', label: 'reverb swell', soft: 1, energy: [1, 7], w: 1, do: (u, s) => ({ x: meet(u, s, 0.8), swap: at(u, s, 0.5), wash: 0.9 * s((u - 0.15) / 0.5) * (1 - s((u - 0.92) / 0.08)), to: { mid: -0.35 * (1 - s((u - 0.35) / 0.2)) }, from: { mid: -0.4 * s((u - 0.4) / 0.3), filter: 0.35 * s((u - 0.4) / 0.5) } }) },
    tunnel: { type: 'fade', label: 'tunnel', soft: 1, energy: [2, 8], w: 1, mid: 1, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5), from: { filter: -0.5 * s(u / 0.45) }, to: { filter: -0.5 * (1 - at(u, s, 0.5, 0.08)), mid: -0.3 * (1 - at(u, s, 0.5, 0.08)) } }) },
    trade: { type: 'fade', label: 'trading voices', soft: 1, key: 1, energy: [3, 9], w: 1, do: (u, s) => { const v = u < 0.25 ? 0 : u < 0.5 ? s((u - 0.25) / 0.08) : u < 0.75 ? 1 - s((u - 0.5) / 0.08) : s((u - 0.75) / 0.08); return { x: meet(u, s, 0.9), swap: at(u, s, 0.5), to: { mid: -0.8 * (1 - v) }, from: { mid: -0.8 * v } }; } },
    quick: { type: 'fade', label: 'quick mix', soft: 1, energy: [5, 10], beats: 16, w: 0.9, do: (u, s) => ({ x: meet(u, s, 0.78), swap: at(u, s, 0.5, 0.1), to: { mid: -0.4 * (1 - s(u / 0.5)) }, from: { mid: -0.5 * s((u - 0.4) / 0.3), filter: 0.4 * s((u - 0.6) / 0.4) } }) },
    // ---- tension and release
    dropswap: { type: 'fade', label: 'swap on the drop', key: 1, energy: [5, 10], w: 1.2, mid: 1, do: (u, s) => ({ x: meet(u, s, 0.9), swap: at(u, s, 0.5, 0.08), to: { mid: -0.5 * (1 - at(u, s, 0.5, 0.08)), high: -0.3 * (1 - s(u / 0.3)) }, from: { mid: -0.55 * at(u, s, 0.5, 0.08), filter: 0.55 * s((u - 0.6) / 0.35) }, send: u > 0.47 && u < 0.5 ? 0.7 : 0.6 * s((u - 0.88) / 0.05) }) },
    sizzle: { type: 'fade', label: 'filter to the drop', energy: [5, 10], w: 1.1, mid: 1, do: (u, s) => { const on = at(u, s, 0.5, 0.08); return { x: meet(u, s), swap: on, to: { mid: -0.7 * (1 - on), filter: 0.4 * (1 - on) }, from: { mid: -0.4 * s(u / 0.4) - 0.4 * on, filter: 0.45 * s(u / 0.5) + 0.3 * on } }; } },
    bassout: { type: 'fade', label: 'no bass, then drop', key: 1, energy: [5, 10], w: 1.1, mid: 1, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5, 0.08), from: { low: -at(u, s, 0.25, 0.1), mid: -0.6 * at(u, s, 0.5, 0.08), filter: 0.4 * s((u - 0.6) / 0.35) }, to: { mid: -0.35 * (1 - at(u, s, 0.5, 0.08)) } }) },
    lift: { type: 'fade', label: 'both up, then drop', energy: [6, 10], w: 1.1, mid: 1, do: (u, s) => { const on = at(u, s, 0.5, 0.08); return { x: meet(u, s, 0.8), swap: on, from: { filter: 0.62 * s((u - 0.1) / 0.38) }, to: { filter: 0.55 * s(u / 0.1) * (1 - on) } }; } },
    breakdown: { type: 'fade', label: 'breakdown, then drop', soft: 1, energy: [3, 9], w: 1, mid: 1, do: (u, s) => { const on = at(u, s, 0.5, 0.08); return { x: meet(u, s, 0.75), swap: on, wash: 0.7 * s((u - 0.1) / 0.3) * (1 - s((u - 0.8) / 0.1)), from: { low: -s((u - 0.05) / 0.08), filter: 0.4 * s(u / 0.4) + 0.2 * on }, to: { mid: -0.3 * (1 - on), high: -0.3 * (1 - on) } }; } },
    // ---- rhythm games
    pump: { type: 'fade', label: 'pumping fade', energy: [5, 10], w: 1, gate: 'pump', do: (u, s) => ({ x: meet(u, s, 0.8), swap: at(u, s, 0.5), to: { mid: -0.5 * (1 - s((u - 0.3) / 0.25)) }, from: { mid: -0.5 * s((u - 0.45) / 0.2), filter: 0.35 * s((u - 0.55) / 0.45) } }) },
    flange: { type: 'fade', label: 'flanger sweep', energy: [4, 10], w: 1, do: (u, s) => ({ x: meet(u, s, 0.8), swap: at(u, s, 0.5), jet: 0.7 * s((u - 0.1) / 0.3) * (1 - s((u - 0.85) / 0.15)), to: { mid: -0.5 * (1 - s((u - 0.35) / 0.25)) }, from: { mid: -0.5 * s((u - 0.5) / 0.2), filter: 0.6 * s((u - 0.4) / 0.6) } }) },
    gateout: { type: 'fade', label: 'gated exit', energy: [6, 10], w: 0.9, gate: 'out', do: (u, s) => ({ x: meet(u, s, 0.9), swap: at(u, s, 0.5), to: { mid: -0.4 * (1 - s((u - 0.35) / 0.2)) }, from: { filter: 0.45 * s((u - 0.5) / 0.4) } }) },
    gatein: { type: 'fade', label: 'gated entrance', energy: [6, 10], w: 0.9, gate: 'in', do: (u, s) => ({ x: meet(u, s, 0.75), swap: at(u, s, 0.5), to: { filter: 0.3 * (1 - s(u / 0.5)) }, from: { mid: -0.5 * s((u - 0.45) / 0.2), filter: 0.4 * s((u - 0.6) / 0.3) } }) },
    throws: { type: 'fade', label: 'echo throws', soft: 1, energy: [2, 9], w: 1, do: (u, s) => ({ x: meet(u, s, 0.8), swap: at(u, s, 0.5), send: (u * 8) % 1 > 0.75 ? 0.75 : 0, to: { mid: -0.4 * (1 - s((u - 0.35) / 0.2)) }, from: { mid: -0.45 * s((u - 0.45) / 0.25), filter: 0.4 * s((u - 0.55) / 0.4) } }) },
    wobble: { type: 'fade', label: 'wobble out', energy: [6, 10], w: 0.8, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5), wob: s((u - 0.3) / 0.25), to: { mid: -0.4 * (1 - s((u - 0.35) / 0.2)) }, from: { mid: -0.3 * s((u - 0.6) / 0.3) } }) },
    crush: { type: 'fade', label: 'crushed out', energy: [7, 10], w: 0.7, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5), crush: s((u - 0.35) / 0.3), to: { mid: -0.4 * (1 - s((u - 0.35) / 0.2)) }, from: { mid: -0.4 * s((u - 0.5) / 0.3), filter: 0.5 * s((u - 0.5) / 0.45) } }) },
    drumfill: { type: 'fade', label: 'drums on top', energy: [5, 10], w: 1, drums: 1, do: (u, s) => ({ x: meet(u, s, 0.75), swap: at(u, s, 0.5), to: { mid: -0.4 * (1 - s((u - 0.4) / 0.2)) }, from: { low: -s((u - 0.12) / 0.1), mid: -0.5 * s((u - 0.35) / 0.25), filter: 0.45 * s((u - 0.4) / 0.4) } }) },
    chop: { type: 'fade', label: 'beat chop', wild: 1, energy: [7, 10], w: 1.1, gate: 'chop', do: (u, s) => ({ x: 0.5 * s(u / 0.02) + 0.5 * s((u - 0.96) / 0.04) }) },
    hook: { type: 'fade', label: 'its words over the new beat', key: 1, energy: [3, 10], w: 1.7, beats: 32, words: 1, do: (u, s) => ({ x: 0.5 * s(u / 0.06) + 0.5 * s((u - 0.35) / 0.2), swap: s((u - 0.1) / 0.03), to: { mid: -0.55 * (1 - s((u - 0.75) / 0.04)) }, from: { mid: -0.9 * s(u / 0.04), high: -0.6 * s(u / 0.08), filter: 0.4 * s((u - 0.2) / 0.3) } }) },
    // ---- the band steps forward: `star` is who plays, `band` how much of the floor they carry
    stringsup: { type: 'fade', label: 'strings carry it', soft: 1, key: 1, energy: [1, 7], w: 1.2, star: 'strings', do: (u, s) => ({ x: long(u, s), swap: at(u, s, 0.5), from: { high: -0.4 * s((u - 0.35) / 0.3), filter: 0.35 * s((u - 0.7) / 0.3) }, to: { high: -0.3 * (1 - s(u / 0.45)) } }) },
    strum: { type: 'fade', label: 'guitar groove', soft: 1, key: 1, energy: [2, 8], w: 1.2, star: 'guitar', do: (u, s) => ({ x: meet(u, s, 0.9), swap: at(u, s, 0.5), from: { mid: -0.3 * s((u - 0.45) / 0.25), filter: 0.35 * s((u - 0.7) / 0.3) }, to: { mid: -0.3 * (1 - s((u - 0.3) / 0.2)) } }) },
    pianobreak: { type: 'fade', label: 'piano break', key: 1, energy: [4, 10], w: 1.25, mid: 1, star: 'piano', do: (u, s) => { const on = at(u, s, 0.5, 0.08); return { x: meet(u, s), swap: on, from: { low: -s((u - 0.25) / 0.06), mid: -0.3 * s((u - 0.25) / 0.1), filter: 0.4 * s((u - 0.6) / 0.35) }, to: { mid: -0.3 * (1 - on) } }; } },
    bassbreak: { type: 'fade', label: 'live bass and drums', key: 1, energy: [4, 10], w: 1.55, mid: 1, star: 'bass', band: 1, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5, 0.1), from: { low: -s((u - 0.25) / 0.06), mid: -0.25 * s((u - 0.25) / 0.15), filter: 0.4 * s((u - 0.6) / 0.3) }, to: { mid: -0.35 * (1 - at(u, s, 0.5, 0.1)) } }) },
    deepbass: { type: 'fade', label: 'deep bass takeover', soft: 1, key: 1, energy: [1, 8], w: 1.35, mid: 1, star: 'bass', bass: 'deep', do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5, 0.12), from: { low: -s((u - 0.12) / 0.24), filter: 0.35 * s((u - 0.65) / 0.3) }, to: { mid: -0.3 * (1 - at(u, s, 0.5, 0.15)) } }) },
    reese: { type: 'fade', label: 'dark bass roll', key: 1, energy: [5, 10], w: 1.3, mid: 1, star: 'bass', bass: 'reese', do: (u, s) => ({ x: meet(u, s, 0.84), swap: at(u, s, 0.5, 0.08), from: { low: -s((u - 0.14) / 0.22), high: -0.25 * s((u - 0.25) / 0.2), filter: 0.45 * s((u - 0.6) / 0.35) }, to: { mid: -0.35 * (1 - at(u, s, 0.5, 0.08)) } }) },
    acid: { type: 'fade', label: 'acid line', key: 1, energy: [6, 10], w: 1.25, mid: 1, star: 'bass', bass: 'acid', do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5, 0.08), from: { low: -s((u - 0.25) / 0.05), mid: -0.25 * s((u - 0.3) / 0.15), filter: 0.4 * s((u - 0.6) / 0.35) }, to: { high: -0.3 * (1 - at(u, s, 0.5, 0.1)), mid: -0.3 * (1 - at(u, s, 0.5, 0.08)) } }) },
    wobblebass: { type: 'fade', label: 'wobble bass break', key: 1, energy: [6, 10], w: 1.25, mid: 1, star: 'bass', bass: 'wobble', do: (u, s) => ({ x: meet(u, s, 0.9), swap: at(u, s, 0.5, 0.06), from: { low: -s((u - 0.17) / 0.16), mid: -0.3 * s((u - 0.25) / 0.1), filter: 0.4 * s((u - 0.6) / 0.3) }, to: { mid: -0.35 * (1 - at(u, s, 0.5, 0.06)) } }) },
    drumbreak: { type: 'fade', label: 'drum break', energy: [4, 10], w: 1.3, mid: 1, star: 'drums', band: 1, do: (u, s) => ({ x: meet(u, s), swap: at(u, s, 0.5, 0.06), from: { low: -s((u - 0.25) / 0.05), mid: -0.3 * s((u - 0.25) / 0.1), filter: 0.4 * s((u - 0.6) / 0.3) }, to: { mid: -0.3 * (1 - at(u, s, 0.5, 0.06)) } }) },
    // ---- cuts
    bassrun: { type: 'cut', label: 'bass run-up', key: 1, energy: [4, 10], w: 1.25, beats: 8, star: 'bass', do: (u, s) => ({ from: { low: -s(u / 0.08), filter: 0.25 * s((u - 0.5) / 0.5) } }) },
    tomfill: { type: 'cut', label: 'drum fill', energy: [3, 10], w: 1, star: 'drums', do: (u, s) => ({ from: { low: -0.5 * s((u - 0.4) / 0.2) } }) },
    spin: { type: 'cut', label: 'backspin', energy: [5, 10], w: 0.9, hand: 'spin' },
    brake: { type: 'cut', label: 'record brake', energy: [2, 8], w: 0.9, hand: 'brake' },
    scratch: { type: 'cut', label: 'scratch cut', energy: [5, 10], w: 0.8, hand: 'scratch', slice: 0.5 },
    chirp: { type: 'cut', label: 'chirp cut', energy: [6, 10], w: 0.7, hand: 'chirp', slice: 0.25 },
    reverse: { type: 'cut', label: 'reverse into the drop', energy: [4, 10], w: 0.8, hand: 'reverse' },
    stutter: { type: 'cut', label: 'stutter cut', wild: 1, energy: [6, 10], w: 1.1, hand: 'stutter', slice: 0.25 },
    slam: { type: 'cut', label: 'slam', energy: [6, 10], w: 0.8, do: (u, s) => ({ wash: 0.9 * s((u - 0.5) / 0.4) }) },
    clean: { type: 'cut', label: 'clean cut', soft: 1, energy: [4, 10], w: 0.7, plain: 1, do: () => ({}) },
    gap: { type: 'cut', label: 'one beat of echo', energy: [6, 10], w: 0.8, gate: 'gap', plain: 1, do: (u, s) => ({ send: 0.95 * s((u - 0.45) / 0.15) }) },
    roll: { type: 'cut', label: 'snare roll', energy: [6, 10], w: 0.9, beats: 8, drums: 1, do: (u, s) => ({ from: { low: -s((u - 0.45) / 0.1), filter: 0.4 * s((u - 0.3) / 0.7) } }) },
    sweepcut: { type: 'cut', label: 'filter up, then drop', energy: [5, 10], w: 1, beats: 8, do: (u, s) => ({ from: { filter: 0.8 * s(u / 0.97) } }) },
    drown: { type: 'cut', label: 'sink, then drop', soft: 1, energy: [2, 8], w: 0.9, beats: 8, do: (u, s) => ({ wash: 0.5 * s((u - 0.4) / 0.5), from: { filter: -0.72 * s(u / 0.95) } }) },
    dub: { type: 'cut', label: 'dub echo', soft: 1, energy: [1, 8], w: 0.9, beats: 8, do: (u, s) => ({ send: 0.9 * s((u - 0.3) / 0.3), from: { low: -0.7 * s((u - 0.3) / 0.3), filter: 0.3 * s((u - 0.3) / 0.6) } }) },
    crushcut: { type: 'cut', label: 'crush, then drop', wild: 1, energy: [7, 10], w: 0.9, do: (u, s) => ({ crush: s((u - 0.2) / 0.3), from: { filter: 0.4 * s(u) } }) },
    horn: { type: 'cut', label: 'air horn', wild: 1, energy: [8, 10], w: 0.9, sound: 'horn', do: (u, s) => ({ wash: 0.5 * s((u - 0.6) / 0.3) }) },
    siren: { type: 'cut', label: 'siren', wild: 1, energy: [8, 10], w: 0.8, beats: 8, sound: 'siren', do: (u, s) => ({ from: { filter: 0.5 * s(u) } }) },
  };
}
if (typeof module !== 'undefined') module.exports = SegueMoves();
