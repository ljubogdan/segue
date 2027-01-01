// Learns from likes and dislikes how much each part of the judge's cost should count. Pure numbers, no sound.
// A vote is { like: 1 or 0, count: 1, or 0.5 for a skip, parts: the judge's parts for that mix }.
function SegueTaste() {
  const KEYS = ['tempo', 'move', 'sound', 'entry', 'exit', 'voices', 'step', 'key', 'weak', 'groove', 'energy', 'genre'], PULL = 2, LAST = 30, LEAST = 20;
  const sig = (z) => 1 / (1 + Math.exp(-z)), even = () => Object.fromEntries(KEYS.map((k) => [k, 1]));
  const chance = ({ b, w }, parts) => sig(b - KEYS.reduce((s, k) => s + w[k] * (parts[k] ?? 0), 0));
  // Logistic regression: the chance of a like is sigmoid(b - sum(w * part)). Every weight is pulled towards 1, so a few votes
  // change little, and none goes below 0: nothing bad is ever rewarded. `fixed` keeps the weights at 1 and finds only b.
  function fit(votes, fixed = false) {
    const t = { b: 0, w: even() }; if (!votes.length) return t;
    const steep = votes.reduce((s, v) => s + (v.count ?? 1) * (1 + KEYS.reduce((q, k) => q + (v.parts[k] ?? 0) ** 2, 0)), 0) / 4 + 2 * PULL, rate = 1 / steep;
    for (let i = 0; i < 4000; i++) {
      let gb = 0, most = 0; const g = Object.fromEntries(KEYS.map((k) => [k, 2 * PULL * (t.w[k] - 1)]));
      for (const v of votes) { const e = (v.count ?? 1) * (chance(t, v.parts) - v.like); gb += e; for (const k of KEYS) g[k] -= e * (v.parts[k] ?? 0); }
      t.b = Math.max(-6, Math.min(6, t.b - rate * gb)); most = Math.abs(rate * gb);
      if (!fixed) for (const k of KEYS) { const was = t.w[k]; t.w[k] = Math.max(0, was - rate * g[k]); most = Math.max(most, Math.abs(t.w[k] - was)); }
      if (most < 1e-6) break;
    }
    return t;
  }
  const miss = (t, votes) => votes.reduce((s, v) => { const p = Math.min(1 - 1e-6, Math.max(1e-6, chance(t, v.parts))); return s - (v.count ?? 1) * Math.log(v.like ? p : 1 - p); }, 0) / votes.reduce((s, v) => s + (v.count ?? 1), 0);
  // The learned weights, but only once they have guessed the last 30 votes, unseen, better than equal weights did. Otherwise null.
  function learn(votes) {
    const list = votes.filter((v) => v.parts && (v.like === 0 || v.like === 1)).sort((a, b) => a.at - b.at); if (list.length < LAST + LEAST) return null;
    const before = list.slice(0, -LAST), test = list.slice(-LAST); return miss(fit(before), test) < miss(fit(before, true), test) ? fit(list).w : null;
  }
  return { KEYS, fit, chance, miss, learn };
}
if (typeof module !== 'undefined') module.exports = SegueTaste();
