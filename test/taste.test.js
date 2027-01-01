const test = require('node:test'), assert = require('node:assert/strict'), T = require('../taste.js');
// Somebody who only minds clashing sound, or nobody in particular.
function crowd(n, mind, seed = 3) { const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647; return Array.from({ length: n }, (_, at) => { const parts = Object.fromEntries(T.KEYS.map((k) => [k, rnd() < 0.5 ? 0 : rnd()])); return { at, parts, like: +(rnd() < mind(parts)) }; }); }
const picky = (p) => 1 / (1 + Math.exp(-(2 - 8 * p.sound)));

test('a few votes change little', () => { const { w } = T.fit(crowd(4, picky)); for (const k of T.KEYS) assert.ok(Math.abs(w[k] - 1) < 0.5, k + ' ' + w[k]); });
test('clear taste is found, and nothing bad is ever rewarded', () => { const { w } = T.fit(crowd(400, picky)); assert.ok(w.sound > 3 * w.tempo, JSON.stringify(w)); for (const k of T.KEYS) assert.ok(w[k] >= 0); });
test('learned weights are used only when they guess better', () => {
  assert.equal(T.learn([]), null); assert.equal(T.learn(crowd(49, picky)), null, 'too few votes'); assert.ok(T.learn(crowd(200, picky)).sound > 1.5);
  const votes = crowd(120, picky); for (const v of votes.slice(-30)) v.like = 1 - v.like; assert.equal(T.learn(votes), null, 'yesterday’s taste fails today');
});
test('a skip weighs half, and broken votes are ignored', () => {
  const one = { parts: { sound: 1 }, like: 0 }, b = (count) => T.fit([{ ...one, count }]).b; assert.ok(b(1) < b(0.5) && b(0.5) < 0);
  assert.equal(T.learn(crowd(60, picky).map((v) => ({ at: v.at, like: v.like }))), null);
});
