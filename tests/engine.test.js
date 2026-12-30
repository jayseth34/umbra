import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, act, runBots, viewFor, waitingFor, extraClue, placeOf, RULES } from '../docs/js/engine.js';

const bots = (n) => Array.from({ length: n }, (_, i) => ({ name: 'B' + i, bot: true }));
const people = (n) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i }));
const everyone = (st, a) => waitingFor(st).reduce((s, i) => act(s, i, typeof a === 'function' ? a(i) : a), st);

test('same seed gives the same match, different seed does not', () => {
  const play = (seed) => { let s = createMatch(seed, bots(5)); while (s.phase !== 'done') s = runBots(s); return s; };
  assert.deepEqual(play('a'), play('a'));
  assert.notDeepEqual(play('a').lots, play('b').lots);
});

test('1500 matches of every size finish with sane numbers', () => {
  for (let n = 0; n < 1500; n++) {
    let s = createMatch('m' + n, bots(2 + (n % 5)));
    while (s.phase !== 'done') {
      s = runBots(s);
      for (const p of s.players) assert.ok(Number.isInteger(p.coins) && p.coins >= 0);
    }
    for (const p of s.players) assert.ok(Number.isInteger(p.score) && p.score >= 0);
  }
});

test('claims move coins between players without creating any', () => {
  for (let n = 0; n < 300; n++) {
    let s = createMatch('c' + n, bots(5));
    const sum = (x) => x.players.reduce((t, p) => t + p.coins, 0);
    while (s.phase !== 'done') {
      const before = s; s = runBots(s);
      if (before.phase === 'respond') assert.equal(sum(s), sum(before));
    }
  }
});

test('bad moves are refused', () => {
  const s = createMatch('x', people(3));
  for (const bid of [-1, 1.5, NaN, 1001, '50', undefined]) assert.throws(() => act(s, 0, { bid }));
  assert.throws(() => act(act(s, 0, { bid: 5 }), 0, { bid: 6 }), /not your move/);
  assert.throws(() => act(s, 9, { bid: 5 }));
  let c = s;
  while (c.phase === 'bid') c = everyone(c, (i) => ({ bid: i === 0 ? 10 : 0 }));
  assert.equal(c.phase, 'claim');
  assert.throws(() => act(c, 0, { claims: {} }));
  assert.throws(() => act(c, 0, { claims: Object.fromEntries(c.lots.map((l) => [l.id, { kind: 'relic', price: 5 }])) }), /price/);
});

function toClaims(match, kind) { // seat 0 owns everything and claims `kind(l)`
  let s = match;
  while (s.phase === 'bid') s = everyone(s, (i) => ({ bid: i === 0 ? 10 : 0 }));
  return act(s, 0, { claims: Object.fromEntries(s.lots.map((l) => [l.id, { kind: kind(l), price: 100 }])) });
}
test('a caught lie pays accusers and cancels the sale', () => {
  let s = toClaims(createMatch('lie', people(3)), (l) => (l.kind === 'relic' ? 'cursed' : 'relic'));
  const before = s.players.map((p) => p.coins);
  s = act(s, 1, { choice: 'accuse' });
  s = act(s, 2, { choice: 'buy' });
  assert.equal(s.lots[0].owner, 0);
  assert.deepEqual(s.players.map((p, i) => p.coins - before[i]), [-RULES.caughtLie, RULES.caughtLie, 0]);
});
test('a wrong accusation pays the owner and the sale goes through', () => {
  let s = toClaims(createMatch('true', people(3)), (l) => l.kind);
  const before = s.players.map((p) => p.coins);
  s = act(s, 1, { choice: 'accuse' });
  s = act(s, 2, { choice: 'buy' });
  assert.equal(s.lots[0].owner, 2);
  assert.deepEqual(s.players.map((p, i) => p.coins - before[i]), [RULES.wrongAccuse + 100, -RULES.wrongAccuse, -100]);
});

test('views never leak secrets', () => {
  for (let n = 0; n < 200; n++) {
    let s = createMatch('v' + n, bots(5));
    while (s.phase !== 'done') {
      for (let seat = 0; seat < 5; seat++) {
        const v = viewFor(s, seat), raw = JSON.stringify(v);
        for (const word of ['rng', 'nerve', 'secretBonus', 'pending', 'banked', 'clueRoom', 'seen']) assert.ok(!raw.includes(`"${word}"`), word);
        v.lots.forEach((l, i) => {
          const t = s.lots[i];
          const allowed = t.seen.includes(seat) || s.players[seat].clueLots.includes(i);
          if (!allowed && !l.hidden) { assert.equal(l.value, null); if (!t.revealed) assert.equal(l.kind, null); }
          if (l.hidden) assert.deepEqual(Object.keys(l), ['id', 'hidden']);
        });
        v.rooms.forEach((r, i) => { if (r.trap !== null) assert.ok(r.clue || (s.phase === 'vault' && i < s.step)); });
      }
      s = runBots(s);
    }
  }
});

test('keys save, traps empty the pot, multipliers multiply', () => {
  const s = createMatch('vault', people(2));
  s.phase = 'vault'; s.step = 0; s.rooms[0].trap = false; s.rooms[1].trap = true;
  s.lots.forEach((l) => { l.owner = null; });
  Object.assign(s.lots[0], { owner: 0, kind: 'key', value: 0 });
  Object.assign(s.lots[1], { owner: 0, kind: 'multiplier', value: 0 });
  let t = everyone(everyone(s, { choice: 'deeper' }), { choice: 'deeper' });
  assert.equal(t.players[0].pot, 125); assert.equal(t.players[1].vault, 'lost'); assert.equal(t.players[1].pot, 0);
  t = act(t, 0, { choice: 'leave' });
  assert.equal(t.phase, 'done'); assert.equal(t.players[0].sheet.vault, 187);
});

test('extra clue adds one unseen lot; ties share a place', () => {
  const s = createMatch('e', people(2));
  assert.equal(new Set(extraClue(s, 0).players[0].clueLots).size, 2);
  assert.deepEqual([0, 1, 2].map((i) => placeOf([{ score: 9 }, { score: 9 }, { score: 3 }], i)), [1, 1, 3]);
});
