// Umbra rules engine. Pure functions, no browser or server APIs, so the same
// file runs in the page (vs computer) and in the Supabase function (online).
//
// state   = full truth. Never send it to a player.
// viewFor = what one player is allowed to know.

export const RULES = {
  startCoins: 1000,
  lots: 5,
  rooms: 8,
  minPlayers: 2,
  maxPlayers: 6,
  caughtLie: 80,     // liar pays this to each accuser
  wrongAccuse: 100,  // accuser pays this to an honest owner
  cleanLie: 100,     // bonus for a lie nobody challenged
  multiplier: 1.5,
  minPrice: 50,
  maxPrice: 800,
};

export const KINDS = ['relic', 'cursed', 'multiplier', 'key'];

// Public odds, in percent. A lot's aura is visible to everyone.
export const AURAS = {
  bright: { relic: 65, cursed: 15, multiplier: 10, key: 10 },
  veiled: { relic: 35, cursed: 30, multiplier: 15, key: 20 },
  dark: { relic: 15, cursed: 50, multiplier: 20, key: 15 },
};

const ROOM_TREASURE = [250, 350, 450, 600, 750, 900, 1100, 1400];
const ROOM_DANGER = [8, 14, 20, 26, 32, 38, 44, 50];

const ADJ = ['Glass', 'Hollow', 'Ember', 'Salt', 'Whispering', 'Drowned', 'Moth', 'Ninth', 'Velvet', 'Crooked', 'Sleeping', 'Ashen'];
export const NOUNS = ['Crown', 'Bell', 'Clock', 'Lantern', 'Dagger', 'Mirror', 'Egg', 'Compass', 'Goblet', 'Horn'];

// ---------- random numbers (seeded with 128 bits, so it can't be brute forced) ----------
function hashSeed(str) {
  let a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067);
    b = c ^ Math.imul(b ^ k, 2869860233);
    c = d ^ Math.imul(c ^ k, 951274213);
    d = a ^ Math.imul(d ^ k, 2716044179);
  }
  const s = [a | 0, b | 0, c | 0, d | 0];
  for (let i = 0; i < 20; i++) next(s);
  return s;
}
function next(s) { // sfc32
  let [a, b, c, d] = s;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  s[0] = a; s[1] = b; s[2] = c; s[3] = d;
  return (t >>> 0) / 4294967296;
}
const int = (s, lo, hi) => lo + Math.floor(next(s) * (hi - lo + 1));
const pick = (s, arr) => arr[Math.floor(next(s) * arr.length)];
function shuffle(s, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next(s) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function weighted(s, odds) {
  let r = next(s) * 100;
  for (const k of KINDS) { r -= odds[k]; if (r < 0) return k; }
  return 'relic';
}

export class RuleError extends Error {}
const fail = (m) => { throw new RuleError(m); };

// ---------- setup ----------
// players: [{ name, mask, bot }]
export function createMatch(seed, players) {
  if (players.length < RULES.minPlayers || players.length > RULES.maxPlayers) fail('A match needs 2 to 6 players.');
  const rng = hashSeed(String(seed));
  const nouns = shuffle(rng, NOUNS), adjs = shuffle(rng, ADJ);
  const lots = Array.from({ length: RULES.lots }, (_, i) => {
    const aura = pick(rng, Object.keys(AURAS));
    const kind = weighted(rng, AURAS[aura]);
    const value = kind === 'relic' ? int(rng, 12, 55) * 10 : kind === 'cursed' ? -int(rng, 10, 35) * 10 : 0;
    return { id: i, name: `${adjs[i]} ${nouns[i]}`, noun: nouns[i], aura, kind, value,
      owner: null, seen: [], paid: 0, claim: null, price: 0, revealed: false, spent: false };
  });
  const rooms = ROOM_TREASURE.map((treasure, i) => ({
    treasure, danger: ROOM_DANGER[i], trap: next(rng) * 100 < ROOM_DANGER[i],
  }));
  // Clues are spread around so different players know different things.
  const lotOrder = shuffle(rng, lots.map((l) => l.id));
  const roomOrder = shuffle(rng, [1, 2, 3, 4, 5, 6]);
  return {
    phase: 'bid', step: 0, turn: 0, rng,
    players: players.map((p, i) => ({
      name: p.name, mask: p.mask ?? i, bot: !!p.bot, coins: RULES.startCoins,
      clueLots: [lotOrder[i % lotOrder.length]], clueRoom: roomOrder[i % roomOrder.length],
      nerve: next(rng), pot: 0, banked: 0, vault: 'in', score: null,
    })),
    lots, rooms, pending: {}, log: [],
  };
}

// ---------- who still has to act ----------
export function waitingFor(st) {
  const seats = st.players.map((_, i) => i);
  let need = [];
  if (st.phase === 'bid') need = seats;
  if (st.phase === 'claim') need = seats.filter((i) => st.lots.some((l) => l.owner === i));
  if (st.phase === 'respond') need = seats.filter((i) => i !== st.lots[st.step].owner);
  if (st.phase === 'vault') need = seats.filter((i) => st.players[i].vault === 'in');
  return need.filter((i) => !(i in st.pending));
}

// ---------- actions ----------
// bid:     { bid: number }
// claim:   { claims: { [lotId]: { kind, price } } }   price 0 = not for sale
// respond: { choice: 'pass' | 'accuse' | 'buy' }
// vault:   { choice: 'deeper' | 'leave' }
export function act(state, seat, action) {
  const st = structuredClone(state);
  if (!waitingFor(st).includes(seat)) fail('It is not your move.');
  st.pending[seat] = check(st, seat, action ?? {});
  if (waitingFor(st).length === 0) resolve(st);
  return st;
}

function check(st, seat, a) {
  const me = st.players[seat];
  if (st.phase === 'bid') {
    if (!Number.isInteger(a.bid) || a.bid < 0) fail('A bid must be a whole number.');
    if (a.bid > me.coins) fail('You do not have that many coins.');
    return { bid: a.bid };
  }
  if (st.phase === 'claim') {
    const claims = {};
    for (const l of st.lots.filter((x) => x.owner === seat)) {
      const c = a.claims?.[l.id];
      if (!c || !KINDS.includes(c.kind)) fail(`Make a claim about the ${l.name}.`);
      const ok = c.price === 0 || (Number.isInteger(c.price) && c.price >= RULES.minPrice && c.price <= RULES.maxPrice);
      if (!ok) fail(`A price must be 0 or from ${RULES.minPrice} to ${RULES.maxPrice}.`);
      claims[l.id] = { kind: c.kind, price: c.price };
    }
    return { claims };
  }
  if (st.phase === 'respond') {
    const l = st.lots[st.step];
    if (!['pass', 'accuse', 'buy'].includes(a.choice)) fail('Choose pass, accuse or buy.');
    if (a.choice === 'buy' && !l.price) fail('That object is not for sale.');
    if (a.choice === 'buy' && me.coins < l.price) fail('You cannot afford that.');
    return { choice: a.choice };
  }
  if (!['deeper', 'leave'].includes(a.choice)) fail('Choose deeper or leave.');
  return { choice: a.choice };
}

function resolve(st) {
  const p = st.pending;
  st.pending = {};
  st.turn++;
  if (st.phase === 'bid') resolveBid(st, p);
  else if (st.phase === 'claim') {
    for (const { claims } of Object.values(p)) {
      for (const [id, c] of Object.entries(claims)) { st.lots[id].claim = c.kind; st.lots[id].price = c.price; }
    }
    st.phase = 'respond';
    st.step = -1;
    nextOwnedLot(st);
  } else if (st.phase === 'respond') resolveRespond(st, p);
  else resolveVault(st, p);
}

function resolveBid(st, p) {
  const lot = st.lots[st.step];
  const top = Math.max(...Object.values(p).map((x) => x.bid));
  if (top > 0) {
    const best = Object.keys(p).filter((i) => p[i].bid === top).map(Number);
    const w = best.length > 1 ? pick(st.rng, best) : best[0];
    st.players[w].coins -= top;
    lot.owner = w;
    lot.seen.push(w);
    lot.paid = top;
    st.log.push({ t: 'won', lot: lot.id, who: w, paid: top, tie: best.length > 1 });
  } else st.log.push({ t: 'unsold', lot: lot.id });
  st.step++;
  if (st.step === st.lots.length) {
    st.step = 0;
    st.phase = st.lots.some((l) => l.owner !== null) ? 'claim' : 'vault';
  }
}

function nextOwnedLot(st) {
  do st.step++; while (st.step < st.lots.length && st.lots[st.step].owner === null);
  if (st.step >= st.lots.length) { st.phase = 'vault'; st.step = 0; }
}

function resolveRespond(st, p) {
  const lot = st.lots[st.step];
  const owner = lot.owner;
  const seats = Object.keys(p).map(Number);
  const accusers = seats.filter((i) => p[i].choice === 'accuse');
  const buyers = seats.filter((i) => p[i].choice === 'buy');
  const lie = lot.claim !== lot.kind;
  const ev = { t: 'claim', lot: lot.id, who: owner, claim: lot.claim, price: lot.price, accusers, caught: false, moved: 0, buyer: null };
  if (accusers.length) {
    lot.revealed = true;
    if (lie) {
      ev.caught = true;
      ev.truth = lot.kind;
      const each = Math.min(RULES.caughtLie, Math.floor(st.players[owner].coins / accusers.length));
      for (const a of accusers) st.players[a].coins += each;
      st.players[owner].coins -= each * accusers.length;
      ev.moved = each;
    } else {
      for (const a of accusers) {
        const pay = Math.min(RULES.wrongAccuse, st.players[a].coins);
        st.players[a].coins -= pay;
        st.players[owner].coins += pay;
      }
      ev.moved = RULES.wrongAccuse;
    }
  }
  // A caught lie cancels the sale.
  if (buyers.length && !ev.caught) {
    const b = buyers.length > 1 ? pick(st.rng, buyers) : buyers[0];
    st.players[b].coins -= lot.price;
    st.players[owner].coins += lot.price;
    lot.owner = b;
    lot.seen.push(b);
    ev.buyer = b;
  }
  // An unchallenged lie pays, but announcing the bonus would expose the lie,
  // so it is held back and shown only on the final sheet.
  if (lie && !accusers.length) st.players[owner].secretBonus = (st.players[owner].secretBonus ?? 0) + RULES.cleanLie;
  st.log.push(ev);
  nextOwnedLot(st);
}

const heldKeys = (st, i) => st.lots.filter((l) => l.owner === i && l.kind === 'key' && !l.spent);
const heldMult = (st, i) => st.lots.filter((l) => l.owner === i && l.kind === 'multiplier').reduce((m) => m * RULES.multiplier, 1);

function resolveVault(st, p) {
  const leavers = Object.keys(p).filter((i) => p[i].choice === 'leave').map(Number);
  for (const i of leavers) bank(st, i);
  const inside = st.players.map((_, i) => i).filter((i) => st.players[i].vault === 'in');
  if (leavers.length) st.log.push({ t: 'left', who: leavers });
  if (inside.length) {
    const room = st.rooms[st.step];
    if (room.trap) {
      const saved = [], lost = [];
      for (const i of inside) {
        const key = heldKeys(st, i)[0];
        if (key) { key.spent = true; key.revealed = true; saved.push(i); }
        else { st.players[i].pot = 0; st.players[i].vault = 'lost'; lost.push(i); }
      }
      st.log.push({ t: 'trap', room: st.step, saved, lost });
    } else {
      const share = Math.floor(room.treasure / inside.length);
      for (const i of inside) st.players[i].pot += share;
      st.log.push({ t: 'treasure', room: st.step, share, who: inside });
    }
    st.step++;
  }
  const still = st.players.some((x) => x.vault === 'in');
  if (still && st.step >= st.rooms.length) {
    st.players.forEach((x, i) => { if (x.vault === 'in') bank(st, i); });
  }
  if (!st.players.some((x) => x.vault === 'in')) finish(st);
}

function bank(st, i) {
  const pl = st.players[i];
  pl.banked = Math.floor(pl.pot * heldMult(st, i));
  pl.vault = 'out';
}

function finish(st) {
  st.phase = 'done';
  st.players.forEach((pl, i) => {
    const objects = st.lots.filter((l) => l.owner === i).reduce((s, l) => s + l.value, 0);
    const bonus = pl.secretBonus ?? 0;
    pl.sheet = { coins: pl.coins, objects, vault: pl.banked, bonus };
    pl.score = Math.max(0, pl.coins + objects + pl.banked + bonus);
  });
}

// Shared places on a tie: 1, 1, 3.
export const placeOf = (players, seat) => 1 + players.filter((p) => p.score > players[seat].score).length;

// ---------- what a player may see ----------
export function viewFor(st, seat) {
  const done = st.phase === 'done';
  const me = st.players[seat];
  return {
    you: seat, phase: st.phase, step: st.step, turn: st.turn, log: st.log,
    waiting: waitingFor(st),
    players: st.players.map((p) => ({
      name: p.name, mask: p.mask, bot: p.bot, coins: p.coins, pot: p.pot, vault: p.vault,
      ...(done ? { score: p.score, sheet: p.sheet } : {}),
    })),
    lots: st.lots.map((l, i) => {
      // During the market, later lots stay hidden except to a player whose clue names them.
      const shown = done || st.phase !== 'bid' || i <= st.step || me.clueLots.includes(i);
      if (!shown) return { id: l.id, hidden: true };
      const truth = done || l.seen.includes(seat) || me.clueLots.includes(i);
      return {
        id: l.id, name: l.name, noun: l.noun, aura: l.aura, owner: l.owner, paid: l.paid,
        claim: l.claim, price: l.price, spent: l.spent, revealed: l.revealed,
        clue: me.clueLots.includes(i),
        kind: truth || l.revealed ? l.kind : null,
        value: truth ? l.value : null,
      };
    }),
    rooms: st.rooms.map((r, i) => {
      const opened = done || (st.phase === 'vault' && i < st.step);
      return { treasure: r.treasure, danger: r.danger, clue: i === me.clueRoom,
        trap: opened || i === me.clueRoom ? r.trap : null };
    }),
  };
}

// Practice-mode reward: one more private clue about a lot that is still to come.
export function extraClue(state, seat) {
  const st = structuredClone(state);
  const me = st.players[seat];
  if (st.phase !== 'bid') fail('Extra clues are only for the market.');
  const left = st.lots.filter((l) => l.id >= st.step && !me.clueLots.includes(l.id));
  if (!left.length) fail('There is nothing left to learn.');
  me.clueLots.push(pick(st.rng, left).id);
  return st;
}

// ---------- computer players: they only ever get a view, never the state ----------
const KIND_WORTH = { relic: 335, cursed: -225, multiplier: 130, key: 150 };
const worth = (l) => l.kind === null ? null : l.kind === 'relic' || l.kind === 'cursed' ? l.value ?? KIND_WORTH[l.kind] : KIND_WORTH[l.kind];
const auraWorth = (aura) => KINDS.reduce((s, k) => s + (AURAS[aura][k] / 100) * KIND_WORTH[k], 0);

export function lieChance(aura, claim) {
  const o = AURAS[aura];
  const honest = o[claim] * (claim === 'cursed' ? 0.35 : 0.9);
  const liars = KINDS.filter((k) => k !== claim)
    .reduce((s, k) => s + o[k] * (k === 'cursed' ? (claim === 'relic' ? 0.4 : 0.12) : claim === 'cursed' ? 0.08 : 0.03), 0);
  return liars / (liars + honest);
}

export function botAction(v, nerve, rand) {
  const me = v.players[v.you];
  const round10 = (n) => Math.round(n / 10) * 10;
  if (v.phase === 'bid') {
    const l = v.lots[v.step];
    const ev = worth(l) ?? auraWorth(l.aura);
    const bid = round10(ev * (0.4 + 0.35 * nerve + 0.25 * rand()));
    return { bid: Math.max(0, Math.min(bid, Math.floor(me.coins * 0.6))) };
  }
  if (v.phase === 'claim') {
    const claims = {};
    for (const l of v.lots.filter((x) => x.owner === v.you)) {
      let kind = l.kind, price = 0;
      if (l.kind === 'cursed') {
        // Tell the most believable story for this aura, and only if it is believable enough.
        const story = KINDS.filter((k) => k !== 'cursed').sort((a, b) => lieChance(l.aura, a) - lieChance(l.aura, b))[0];
        if (rand() < 0.35 + 0.6 * nerve - lieChance(l.aura, story) * 0.5) kind = story;
        price = kind === 'cursed' ? 0 : round10(110 + 130 * rand());
      } else if (rand() < 0.12 + 0.12 * nerve) kind = 'cursed';
      else price = Math.min(RULES.maxPrice, round10(worth(l) * (0.75 + 0.35 * rand())));
      claims[l.id] = { kind, price };
    }
    return { claims };
  }
  if (v.phase === 'respond') {
    const l = v.lots[v.step];
    const lie = l.kind !== null ? (l.kind === l.claim ? 0 : 1) : lieChance(l.aura, l.claim);
    const accuse = lie * RULES.caughtLie - (1 - lie) * RULES.wrongAccuse;
    const real = l.kind !== null ? worth(l) : (1 - lie) * KIND_WORTH[l.claim] + lie * -110;
    const buy = l.price && me.coins >= l.price ? real - l.price : -999;
    const mood = (rand() - 0.5) * 50;
    if (buy > 10 + mood && buy >= accuse) return { choice: 'buy' };
    if (accuse > 40 - 35 * nerve + mood) return { choice: 'accuse' };
    return { choice: 'pass' };
  }
  const room = v.rooms[v.step];
  const inside = v.players.filter((p) => p.vault === 'in').length;
  const keys = v.lots.filter((l) => l.owner === v.you && l.kind === 'key' && !l.spent).length;
  const danger = keys ? 0 : room.trap === null ? room.danger / 100 : room.trap ? 1 : 0;
  const gain = room.treasure / Math.max(1, inside * 0.75);
  const go = (1 - danger) * (me.pot + gain);
  return { choice: go > me.pot * (1.3 - 0.25 * nerve + 0.1 * rand()) ? 'deeper' : 'leave' };
}

// Plays every computer seat that still has to act. `alsoSeats` lets the server
// cover for people who ran out of time.
export function runBots(state, alsoSeats = []) {
  let st = state;
  for (let guard = 0; guard < 200; guard++) {
    const seat = waitingFor(st).find((i) => st.players[i].bot || alsoSeats.includes(i));
    if (seat === undefined) return st;
    st = structuredClone(st);
    const a = botAction(viewFor(st, seat), st.players[seat].nerve, () => next(st.rng));
    const turn = st.turn;
    st = act(st, seat, a);
    if (st.turn !== turn) return st; // one resolved turn at a time
  }
  throw new Error('Computer players got stuck');
}
