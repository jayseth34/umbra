import { createMatch, act, runBots, viewFor, extraClue, placeOf, AURAS, KINDS, RULES } from './engine.js';
import { maskSvg, thingSvg, MASK_COSTS } from './art.js';
import { rewardedAd } from './ads.js';
import * as online from './online.js';

const app = document.getElementById('app');
const $ = (s) => app.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => Number(n).toLocaleString('en');
const today = () => new Date().toISOString().slice(0, 10);

const KIND = {
  relic: { name: 'a relic', short: 'Relic', what: 'worth coins at the end' },
  cursed: { name: 'cursed', short: 'Cursed', what: 'costs its owner coins at the end' },
  multiplier: { name: 'a multiplier', short: 'Multiplier', what: `vault haul × ${RULES.multiplier}` },
  key: { name: 'a key', short: 'Key', what: 'saves you from one trap' },
};
const AURA = { bright: 'Bright aura', veiled: 'Veiled aura', dark: 'Dark aura' };
const BOTS = ['Orrin Vale', 'Sister Quill', 'The Tallow Man', 'Nix'];

// ---------- saved on this device ----------
const save = Object.assign({ name: '', mask: 0, owned: [0, 1, 2], shards: 0, daily: {}, bonusDay: '' }, read());
function read() { try { return JSON.parse(localStorage.getItem('umbra')) ?? {}; } catch { return {}; } }
function store() { try { localStorage.setItem('umbra', JSON.stringify(save)); } catch { /* private mode: play on without saving */ } }

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4000);
}

// ---------- screens ----------
let screen = 'home', game = null, lobby = null, call = null;
function show(name, html, handlers = {}) {
  const moved = screen !== name || name === 'match';
  screen = name;
  app.innerHTML = html;
  for (const el of app.querySelectorAll('[data-do]')) el.onclick = () => handlers[el.dataset.do]?.(el);
  if (moved) { const h = $('h2'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } scrollTo(0, 0); }
}
const back = '<button class="btn link" data-do="home">Back</button>';
const guard = (fn) => async (el) => {
  if (el) el.disabled = true;
  try { await fn(el); } catch (e) { toast(e.message); }
  if (el?.isConnected) el.disabled = false;
};
async function server() {
  call ??= await online.connect(onFeed);
  await call('profile', { name: save.name, mask: save.mask });
  return call;
}

function home() {
  stopMatch();
  const left = localDaily();
  show('home', `
    <header class="hero"><h1>Umbra</h1>${maskSvg(save.mask)}<p>Bid in secret. Lie about what you won. Get out of the vault before it shuts.</p></header>
    <div class="stack"><label for="name" class="small dim">Your name in the city</label>
      <input id="name" type="text" maxlength="16" autocomplete="off" placeholder="2 to 16 letters" value="${esc(save.name)}"></div>
    <div class="modes">
      <button class="mode" data-do="practice"><b>Play now</b><span>You against four computer players</span><i>→</i></button>
      <button class="mode" data-do="daily"><b>Daily tournament</b><span>${online.enabled ? 'Same match for everyone, worldwide board' : `${left.left} attempts left today. Scores stay on this device.`}</span><i>→</i></button>
      <button class="mode" data-do="friends" ${online.enabled ? '' : 'disabled'}><b>Play with friends</b><span>${online.enabled ? 'Private room for 2 to 6 people' : 'Opens when online play is switched on'}</span><i>→</i></button>
      <button class="mode" data-do="board" ${online.enabled ? '' : 'disabled'}><b>Leaderboard</b><span>${online.enabled ? 'Today and this season' : 'Opens when online play is switched on'}</span><i>→</i></button>
      <button class="mode" data-do="masks"><b>Masks</b><span>${num(save.shards)} shards to spend</span><i>→</i></button>
      <button class="mode" data-do="rules"><b>How to play</b><span>One minute read</span><i>→</i></button>
    </div>
    <p class="small dim">Coins and shards are fictional. They can't be bought, sold or cashed out. <a href="privacy.html">Privacy policy</a></p>
    ${online.enabled ? '<button class="btn link" data-do="erase">Delete my online data</button>' : ''}`, {
    erase: guard(eraseMe),
    practice: named(() => startLocal('practice')), daily: named(guard(dailyScreen)), friends: named(guard(friends)),
    board: named(guard(() => board('day'))), masks, rules,
  });
  $('#name').oninput = (e) => { save.name = e.target.value.trim(); store(); };
}
async function eraseMe() {
  if (!online.hasAccount()) return toast('This browser has no online data to delete.');
  if (!confirm('Delete your online data for good?\n\nThis removes your online account, name, scores and daily attempts. It cannot be undone.\n\nYour name, masks and shards on this device stay.')) return;
  await (await online.connect(onFeed))('delete_me');
  await online.forget();
  call = null; lobby = null;
  toast('Your online data has been deleted.');
}
const named = (fn) => (el) => {
  if ([...save.name].length < 2) { toast('Choose a name first.'); $('#name').focus(); return; }
  fn(el);
};

function rules() {
  show('rules', `${back}<h2>How to play</h2><p>Everyone starts with ${num(RULES.startCoins)} coins. A match has three stages and the highest score wins.</p>
    <h3>1. Shadow Market</h3><ul class="rules"><li>Five objects are sold, one at a time. Bids are secret, and the winner pays their own bid.</li>
      <li>The aura shows the odds. You also get one private clue about one object.</li>
      ${KINDS.map((k) => `<li><b>${KIND[k].short}:</b> ${KIND[k].what}.</li>`).join('')}</ul>
    <h3>2. Bluff Club</h3><ul class="rules"><li>Owners say what each object is, true or not, and may name a price.</li>
      <li>Call a lie correctly and the liar pays you ${RULES.caughtLie}. Get it wrong and you pay them ${RULES.wrongAccuse}.</li>
      <li>A caught lie cancels the sale. A lie nobody challenges earns ${RULES.cleanLie}, shown at the end.</li></ul>
    <h3>3. Infinite Vault</h3><ul class="rules"><li>Each door hides treasure or a trap. Treasure is split between everyone still inside.</li>
      <li>Leave before a door opens to keep your haul. A trap takes all of it, unless you hold a key.</li></ul>
    <button class="btn" data-do="home">Got it</button>`, { home });
}

function masks() {
  const bonus = save.bonusDay !== today();
  show('masks', `${back}<div class="row between"><h2>Masks</h2><b>${num(save.shards)} shards</b></div>
    <p class="dim">You earn shards by finishing matches. Masks change your look, not your odds.</p>
    <div class="masks">${MASK_COSTS.map((c, i) => `<button data-do="mask" data-i="${i}" aria-pressed="${save.mask === i}" aria-label="Mask ${i + 1}">${maskSvg(i)}<span class="small">${save.mask === i ? 'Wearing' : save.owned.includes(i) ? 'Wear' : num(c)}</span></button>`).join('')}</div>
    <button class="btn quiet" data-do="bonus" ${bonus ? '' : 'disabled'}>${bonus ? 'Watch an ad for 50 shards' : 'Daily bonus collected'}</button>`, {
    home,
    mask: (el) => {
      const i = Number(el.dataset.i);
      if (!save.owned.includes(i)) {
        if (save.shards < MASK_COSTS[i]) return toast(`You need ${num(MASK_COSTS[i] - save.shards)} more shards.`);
        save.shards -= MASK_COSTS[i]; save.owned.push(i);
      }
      save.mask = i; store(); masks();
    },
    bonus: async () => { if (await rewardedAd('50 shards')) { save.shards += 50; save.bonusDay = today(); store(); } if (screen === 'masks') masks(); },
  });
}

// ---------- daily ----------
function localDaily() {
  if (save.daily.day !== today()) save.daily = { day: today(), used: 0, extra: 0, best: null };
  const d = save.daily;
  return { ...d, left: 3 + d.extra - d.used, canEarn: d.extra < 2 };
}
async function dailyScreen() {
  const d = online.enabled ? await (await server())('daily') : localDaily();
  const can = d.left > 0 || d.active;
  show('daily', `${back}<h2>Daily tournament</h2>
    <p>${online.enabled ? 'Everyone in the city gets the same objects, clues and vault today. Your best score counts.' : 'A new set of matches each day. Online play is off, so scores stay on this device.'}</p>
    <div class="row between"><p>Attempts left<br><b class="bid">${d.left}</b></p><p>Your best today<br><b class="bid">${d.best === null ? 'None' : num(d.best)}</b></p></div>
    <button class="btn" data-do="go" ${can ? '' : 'disabled'}>${d.active ? 'Continue your attempt' : can ? 'Start an attempt' : 'No attempts left'}</button>
    ${d.canEarn ? '<button class="btn quiet" data-do="extra">Watch an ad for one more attempt</button>' : ''}
    <p class="small dim">Resets at midnight UTC.</p>`, {
    home,
    go: guard(async () => { if (online.enabled) onFeed(await call('daily_start'), true); else startLocal('daily'); }),
    extra: guard(async () => {
      if (!(await rewardedAd('one more attempt'))) return;
      if (online.enabled) await call('daily_extra'); else { localDaily(); save.daily.extra++; store(); }
      if (screen === 'daily') await dailyScreen();
    }),
  });
}

// ---------- friends ----------
async function friends() {
  await server();
  const code = new URLSearchParams(location.search).get('room') ?? '';
  show('friends', `${back}<h2>Play with friends</h2><button class="btn" data-do="create">Open a private room</button>
    <div class="stack"><label for="code">Or join with a code</label><div class="row"><input id="code" type="text" maxlength="6" autocapitalize="characters" autocomplete="off" style="flex:1;width:auto" value="${esc(code)}"><button class="btn quiet" data-do="join">Join</button></div></div>`, {
    home, create: guard(async () => showLobby(await call('create_room'))),
    join: guard(async () => showLobby(await call('join_room', { code: $('#code').value }))),
  });
}
function showLobby(l) {
  lobby = l; stopMatch();
  const link = `${location.origin}${location.pathname}?room=${l.code}`;
  show('lobby', `<div><p class="dim">Room code</p><h2 class="code">${esc(l.code)}</h2></div>
    <button class="btn quiet" data-do="copy">Copy invite link</button>
    <ul class="people">${l.players.map((p) => `<li>${maskSvg(p.mask)}<b>${esc(p.name)}</b><span class="dim">${[p.host && 'host', p.you && 'you'].filter(Boolean).join(', ')}</span></li>`).join('')}</ul>
    <p class="dim">${l.busy ? 'A match is running. You join the next one.' : 'Computer players fill the table up to five.'}</p>
    ${l.isHost ? `<button class="btn" data-do="start" ${l.busy ? 'disabled' : ''}>Start the match</button>` : '<p>Waiting for the host to start.</p>'}
    <button class="btn link" data-do="leave">Leave room</button>`, {
    copy: guard(async () => { try { await navigator.clipboard.writeText(link); toast('Link copied.'); } catch { toast(link); } }),
    start: guard(async () => onFeed(await call('start', { code: l.code }), true)),
    leave: guard(async () => { await call('leave_room'); lobby = null; history.replaceState(null, '', location.pathname); home(); }),
  });
}

async function board(kind) {
  const b = await (await server())('leaderboard', { kind });
  show('board', `${back}<h2>Leaderboard</h2><div class="row fill"><button class="btn ${kind === 'day' ? '' : 'quiet'}" data-do="day" aria-pressed="${kind === 'day'}">Today</button><button class="btn ${kind === 'season' ? '' : 'quiet'}" data-do="season" aria-pressed="${kind === 'season'}">This season</button></div>
    <p class="dim">${kind === 'day' ? 'Best daily tournament score.' : 'Your best score from each day this month, added up.'}</p>
    ${b.top.length ? `<table><tr><th>Place</th><th>Name</th><th>Score</th></tr>${b.top.map((r) => `<tr class="${r.you ? 'you' : ''}"><td>${r.place}</td><td>${esc(r.name)}</td><td>${num(r.score)}</td></tr>`).join('')}</table>` : '<p>No scores yet. Play the daily tournament to be first.</p>'}
    ${b.you && !b.top.some((r) => r.you) ? `<p>You are in place ${num(b.you.place)} with ${num(b.you.score)}.</p>` : ''}`, {
    home, day: guard(() => board('day')), season: guard(() => board('season')),
  });
}

// ---------- match sessions ----------
// game = { mode, view, seen, send(move), ... }. Local and online matches both feed setView().
let ticker = null, skip = null;
function stopMatch() { clearInterval(ticker); clearTimeout(skip); ticker = null; game = null; }

function settle(st) { for (;;) { const n = runBots(st); if (n === st) return st; st = n; } }
function startLocal(mode) {
  stopMatch();
  let seed = crypto.randomUUID();
  if (mode === 'daily') { const d = localDaily(); if (d.left < 1) return dailyScreen(); save.daily.used++; seed = `device-${d.day}-${save.daily.used}`; store(); }
  const players = [{ name: save.name, mask: save.mask }, ...BOTS.map((name, i) => ({ name, mask: 3 + i, bot: true }))];
  let st = settle(createMatch(seed, players));
  const g = game = { mode, seen: 0, view: null, clueUsed: false,
    send: async (move) => { st = settle(act(st, 0, move)); setView(g, viewFor(st, 0)); },
    clue: () => { st = extraClue(st, 0); g.clueUsed = true; g.view = viewFor(st, 0); if (game === g) draw(); } };
  setView(g, viewFor(st, 0));
}

function onFeed(f, asked = false) {
  if (f.type === 'lobby') { lobby = f; if (screen === 'lobby') showLobby(f); return; }
  if (game?.id === f.matchId) {
    if (f.version <= game.version) return;
  } else {
    const waiting = screen === 'lobby' || (game?.mode === 'room' && game.view.phase === 'done');
    if (!asked && !(waiting && f.mode === 'room')) return;
    stopMatch();
    const g = game = { id: f.matchId, mode: f.mode, room: f.room, seen: f.view.phase === 'done' ? f.view.log.length : 0, version: 0,
      send: async (move) => onFeed(await call('act', { matchId: g.id, turn: g.view.turn, move })) };
    let polls = 0;
    ticker = setInterval(async () => {
      if (game !== g || g.view.phase === 'done') return;
      drawTimer(g);
      const late = g.deadline && Date.now() > g.deadline + 1000 && g.ticked !== g.version;
      const poll = !online.isLive() && ++polls % 8 === 0;
      if (!late && !poll) return;
      if (late) g.ticked = g.version;
      try { onFeed(await call(late ? 'tick' : 'match', { matchId: g.id })); } catch { g.ticked = null; }
    }, 500);
  }
  game.version = f.version;
  game.deadline = f.deadline ? Date.parse(f.deadline) + Date.now() - Date.parse(f.serverNow) : null;
  setView(game, f.view);
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !game?.id || game.view.phase === 'done') return;
  try { onFeed(await call('match', { matchId: game.id })); } catch { /* the next poll tries again */ }
});

function setView(g, view) {
  const old = g.view;
  g.view = view;
  if (view.phase === 'done' && !g.paid && old) {
    g.paid = true;
    g.earned = Math.round(view.players[view.you].score / 25);
    save.shards += g.earned;
    if (g.mode === 'daily' && !g.id) save.daily.best = Math.max(save.daily.best ?? 0, view.players[view.you].score);
    store();
  }
  // Same turn, someone else moved: only refresh if this player is just waiting.
  if (old && old.turn === view.turn && g.showing !== 'wait') return;
  if (g.showing !== 'event') draw();
}

function draw() {
  const g = game, v = g.view;
  clearTimeout(skip);
  if (g.seen < v.log.length) return drawEvent(g, v.log[g.seen]);
  const mine = v.waiting.includes(v.you);
  g.showing = v.phase === 'done' ? 'done' : mine ? 'move' : 'wait';
  if (v.phase === 'done') return drawDone(g);
  ({ bid: drawBid, claim: drawClaim, respond: drawRespond, vault: drawVault })[v.phase](g, mine);
}

const who = (v, i) => (i === v.you ? 'You' : esc(v.players[i].name));
const list = (v, seats) => { const n = seats.map((i) => who(v, i)); return n.length < 2 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`; };
function frame(g, title, body, handlers) {
  const v = g.view;
  const holding = v.lots.filter((l) => l.owner === v.you);
  show('match', `<div class="row between"><h2>${title}</h2><span class="timer" id="timer"></span></div>
    <div class="table">${v.players.map((p, i) => `<div class="seat ${i === v.you ? 'you' : ''} ${v.phase === 'vault' && p.vault !== 'in' ? 'gone' : ''}">${maskSvg(p.mask)}<b>${i === v.you ? 'You' : esc(p.name)}</b>${num(p.coins)}</div>`).join('')}</div>
    ${body}
    ${holding.length ? `<section class="hold"><h3>Your objects</h3><ul>${holding.map((l) => `<li><span>${l.name}</span><span class="dim">${KIND[l.kind].short}${l.value ? ` ${l.value > 0 ? '+' : ''}${l.value}` : ''}${l.spent ? ', used' : ''}</span></li>`).join('')}</ul></section>` : ''}
    <button class="btn link" data-do="quit">Leave match</button>`, {
    ...handlers,
    quit: guard(async () => {
      if (!confirm(g.mode === 'daily' && g.id ? 'Leave for now? You can continue this attempt until midnight UTC.' : 'Leave this match? You will lose your place in it.')) return;
      if (g.mode === 'room') { await call('leave_room'); lobby = null; }
      home();
    }),
  });
  drawTimer(g);
}
function drawTimer(g) {
  const t = $('#timer');
  if (t && g.deadline) t.textContent = `${Math.max(0, Math.ceil((g.deadline - Date.now()) / 1000))}s`;
}
async function send(g, move) {
  if (g.busy) return;
  g.busy = true;
  app.querySelectorAll('.act button, .act input').forEach((b) => { b.disabled = true; });
  g.showing = 'wait';
  try { await g.send(move); if (game === g && g.showing === 'wait') draw(); }
  catch (e) { toast(e.message); if (game === g) draw(); }
  g.busy = false;
}
const waiting = (v) => `<p role="status">Waiting for ${list(v, v.waiting)}.</p>`;

function ticket(l, extra = '') {
  const o = AURAS[l.aura];
  return `<article class="ticket ${l.aura}">${thingSvg(l.noun)}<div><h2>${l.name}</h2><p class="dim">${AURA[l.aura]}</p></div>
    ${l.clue ? `<p class="clue wide"><b>Your clue:</b> this is ${KIND[l.kind].name}${l.value ? `, ${l.value > 0 ? 'worth' : 'costing'} ${Math.abs(l.value)}` : ''}. Only you know.</p>` : ''}
    <div class="odds wide">${KINDS.map((k) => `<div><b>${o[k]}%</b>${KIND[k].short}</div>`).join('')}</div>${extra}</article>`;
}

function drawBid(g, mine) {
  const v = g.view, l = v.lots[v.step], coins = v.players[v.you].coins;
  const canClue = g.mode === 'practice' && !g.clueUsed && v.lots.some((x, i) => i >= v.step && !x.clue);
  const ahead = v.lots.filter((x, i) => i > v.step && x.clue);
  frame(g, `Shadow Market, ${v.step + 1} of ${v.lots.length}`, `${ticket(l)}
    ${ahead.map((x) => `<p class="clue"><b>Coming later:</b> the ${x.name} is ${KIND[x.kind].name}${x.value ? ` (${x.value > 0 ? '+' : ''}${x.value})` : ''}. Only you know.</p>`).join('')}
    ${mine ? `<div class="stack act"><div class="row between"><button class="btn quiet step" data-do="down" aria-label="Bid 10 less">−10</button><output class="bid" id="out" for="bid">0</output><button class="btn quiet step" data-do="up" aria-label="Bid 10 more">+10</button></div>
      <input id="bid" type="range" min="0" max="${coins}" step="10" value="0" aria-label="Your secret bid">
      <button class="btn" data-do="bid" id="go">Pass on this one</button>
      ${canClue ? '<button class="btn link" data-do="clue">Watch an ad for one more clue</button>' : ''}</div>` : waiting(v)}`, {
    down: () => nudge(-10), up: () => nudge(10), bid: () => send(g, { bid: Number($('#bid').value) }),
    clue: async () => { if (await rewardedAd('one more private clue')) { if (game === g && g.view.phase === 'bid') g.clue(); } },
  });
  const r = $('#bid');
  if (!r) return;
  const paint = () => { $('#out').textContent = num(r.value); $('#go').textContent = r.value === '0' ? 'Pass on this one' : `Bid ${num(r.value)} in secret`; };
  const nudge = (d) => { r.value = Number(r.value) + d; paint(); };
  r.oninput = paint;
}

function drawClaim(g, mine) {
  const v = g.view, own = v.lots.filter((l) => l.owner === v.you);
  frame(g, 'Bluff Club: your story', mine ? `<p>Tell the table what you won. It doesn't have to be true.</p>
    <form class="stack act">${own.map((l) => `<fieldset class="ticket ${l.aura}" style="border:0;margin:0;min-width:0">${thingSvg(l.noun)}<div><h2>${l.name}</h2><p>Truth: <b>${KIND[l.kind].short}</b>${l.value ? `, ${l.value > 0 ? '+' : ''}${l.value}` : ''}</p><p class="dim">${AURA[l.aura]}. You paid ${num(l.paid)}.</p></div>
      <div class="wide stack"><p>You say it is…</p><div class="chips">${KINDS.map((k) => `<label><input type="radio" name="k${l.id}" value="${k}" ${k === l.kind ? 'checked' : ''}><span>${KIND[k].short}</span></label>`).join('')}</div>
      <label>Price: <b id="p${l.id}">not for sale</b><input type="range" min="${RULES.minPrice - 10}" max="${RULES.maxPrice}" step="10" value="0" data-price="${l.id}"></label></div></fieldset>`).join('')}
      <button type="button" class="btn" data-do="tell">Tell the table</button></form>` : waiting(v), {
    tell: () => send(g, { claims: Object.fromEntries(own.map((l) => [l.id, { kind: $(`[name=k${l.id}]:checked`).value, price: priceOf($(`[data-price="${l.id}"]`)) }])) }),
  });
  const priceOf = (r) => (Number(r.value) < RULES.minPrice ? 0 : Number(r.value));
  app.querySelectorAll('[data-price]').forEach((r) => { r.oninput = () => { $(`#p${r.dataset.price}`).textContent = priceOf(r) ? num(priceOf(r)) : 'not for sale'; }; });
}

function drawRespond(g, mine) {
  const v = g.view, l = v.lots[v.step], coins = v.players[v.you].coins;
  const know = l.kind !== null && l.owner !== v.you;
  frame(g, 'Bluff Club: true or not?', `<div class="row" style="flex-wrap:nowrap">${maskSvg(v.players[l.owner].mask)}<p class="says">${who(v, l.owner)} ${l.owner === v.you ? 'say' : 'says'} the ${l.name} is ${KIND[l.claim].name}.</p></div>
    ${ticket(l, `<p class="wide">Bought for ${num(l.paid)}. ${l.price ? `On sale for <b>${num(l.price)}</b>.` : 'Not for sale.'}</p>`)}
    ${know ? `<p class="clue"><b>You know the truth:</b> it is ${KIND[l.kind].name}. That claim is ${l.kind === l.claim ? 'true' : 'a lie'}.</p>` : ''}
    ${mine ? `<div class="stack act"><div class="row fill"><button class="btn" data-do="accuse">Call it a lie</button>${l.price ? `<button class="btn quiet" data-do="buy" ${coins < l.price ? 'disabled' : ''}>Buy for ${num(l.price)}</button>` : ''}<button class="btn quiet" data-do="pass">Say nothing</button></div>
      <p class="small dim">Right: you gain ${RULES.caughtLie}. Wrong: you pay ${RULES.wrongAccuse}.</p></div>` : waiting(v)}`, {
    accuse: () => send(g, { choice: 'accuse' }), buy: () => send(g, { choice: 'buy' }), pass: () => send(g, { choice: 'pass' }),
  });
}

function drawVault(g, mine) {
  const v = g.view, me = v.players[v.you], own = v.lots.filter((l) => l.owner === v.you);
  const keys = own.filter((l) => l.kind === 'key' && !l.spent).length;
  const mult = own.filter((l) => l.kind === 'multiplier').reduce((m) => m * RULES.multiplier, 1);
  const inside = v.players.filter((p) => p.vault === 'in').length, room = v.rooms[v.step];
  frame(g, `Infinite Vault, door ${v.step + 1}`, `<div class="doors">${v.rooms.map((r, i) => `<div class="door ${i === v.step ? 'now' : i < v.step ? 'past' : ''}"><b>${num(r.treasure)}</b>${r.trap === null ? `${r.danger}% trap` : `<span class="tag ${r.trap ? 'trap' : 'safe'}">${r.trap ? 'Trap' : 'Safe'}</span>${r.clue && i >= v.step ? 'your clue' : ''}`}</div>`).join('')}</div>
    <div class="pot"><span>Your haul${mult > 1 ? ` <b>× ${mult}</b> when you leave` : ''}</span><strong>${num(me.pot)}</strong></div>
    <p class="dim">${inside === 1 ? '1 person is' : `${inside} people are`} inside. ${keys ? `Your ${keys > 1 ? `${keys} keys` : 'key'} will save you from ${keys > 1 ? `${keys} traps` : 'one trap'}.` : 'You have no key.'}</p>
    ${mine ? `<div class="row fill act"><button class="btn" data-do="deeper">Open door ${v.step + 1} (${room.treasure} shared)</button><button class="btn quiet" data-do="leave">Leave with ${num(Math.floor(me.pot * mult))}</button></div>` : waiting(v)}`, {
    deeper: () => send(g, { choice: 'deeper' }), leave: () => send(g, { choice: 'leave' }),
  });
}

function describe(v, e) {
  const l = e.lot === undefined ? null : v.lots[e.lot], me = v.you;
  if (e.t === 'unsold') return { art: thingSvg(l.noun), h: `Nobody wanted the ${l.name}`, p: 'It goes back into the dark.' };
  if (e.t === 'won') return { art: thingSvg(l.noun), h: `${who(v, e.who)} won the ${l.name}`, tone: e.who === me ? 'good' : '',
    p: `Paid ${num(e.paid)}.${e.tie ? ' The bids were tied, so chance decided.' : ''}${e.who === me ? ` It is ${KIND[l.kind].name}${l.value ? ` (${l.value > 0 ? '+' : ''}${l.value})` : ''}: ${KIND[l.kind].what}.` : ''}` };
  if (e.t === 'claim') {
    const mineBad = (e.caught && e.who === me) || (!e.caught && e.accusers.includes(me));
    const mineGood = (e.caught && e.accusers.includes(me)) || (!e.caught && e.accusers.length && e.who === me);
    const sale = e.buyer !== null ? ` ${who(v, e.buyer)} bought it for ${num(e.price)}.${e.buyer === me ? ` It is really ${KIND[l.kind].name}${l.value ? ` (${l.value > 0 ? '+' : ''}${l.value})` : ''}.` : ''}` : '';
    const base = { art: maskSvg(v.players[e.who].mask), tone: mineBad ? 'bad' : mineGood ? 'good' : '' };
    if (e.caught) return { ...base, h: `${who(v, e.who)} lied about the ${l.name}`, p: `Called out by ${list(v, e.accusers).replace(/\bYou\b/, 'you')}. It is ${KIND[e.truth].name}, not ${KIND[e.claim].name}. The liar pays ${e.moved} to each accuser.` };
    if (e.accusers.length) return { ...base, h: `${who(v, e.who)} told the truth`, p: `The ${l.name} is ${KIND[e.claim].name}. ${list(v, e.accusers)} ${e.accusers.length > 1 || e.accusers[0] === me ? 'pay' : 'pays'} up to ${e.moved}${e.accusers.length > 1 ? ' each' : ''}.${sale}` };
    return { ...base, h: `Nobody challenged the ${l.name}`, p: `${who(v, e.who)} said it is ${KIND[e.claim].name}.${sale}` };
  }
  if (e.t === 'left') return { art: maskSvg(v.players[e.who[0]].mask), h: `${list(v, e.who)} left the vault`, p: 'Their haul is safe.', tone: e.who.includes(me) ? 'good' : '' };
  if (e.t === 'treasure') return { art: thingSvg('Goblet'), h: `Door ${e.room + 1}: treasure`, p: `${num(e.share)} each for ${list(v, e.who).replace(/^You\b/, 'you')}.`, tone: e.who.includes(me) ? 'good' : '' };
  return { art: thingSvg('Dagger'), h: `Door ${e.room + 1}: a trap`, tone: e.lost.includes(me) ? 'bad' : e.saved.includes(me) ? 'good' : '',
    p: [e.lost.length && `${list(v, e.lost)} lost everything in the vault.`, e.saved.length && `${list(v, e.saved)} used a key and got away.`].filter(Boolean).join(' ') };
}
function drawEvent(g, e) {
  g.showing = 'event';
  const d = describe(g.view, e);
  const go = () => { clearTimeout(skip); if (game !== g) return; g.seen++; draw(); };
  show('match', `<section class="event ${d.tone ?? ''}">${d.art}<h2>${d.h}</h2><p>${d.p}</p></section><button class="btn" data-do="next">Next</button>`, { next: go });
  $('.btn').focus({ preventScroll: true });
  if (g.deadline || g.mode === 'room') skip = setTimeout(go, 3500); // people are waiting online
}

function drawDone(g) {
  const v = g.view, order = v.players.map((_, i) => i).sort((a, b) => v.players[b].score - v.players[a].score);
  const place = placeOf(v.players, v.you), tied = v.players.filter((p) => p.score === v.players[v.you].score).length > 1;
  const again = { practice: 'Play again', daily: 'Back to the tournament', room: 'Back to the room' }[g.mode];
  show('match', `<h2>${place === 1 ? (tied ? 'You tied for first' : 'You won the night') : `You finished ${['', '', '2nd', '3rd'][place] ?? `${place}th`} of ${v.players.length}`}</h2>
    <p>${g.earned ? `You earned ${g.earned} shards.` : ''}</p>
    <div class="scroll"><table><tr><th></th><th>Name</th><th>Coins</th><th>Objects</th><th>Vault</th><th>Bluffs</th><th>Score</th></tr>
      ${order.map((i) => { const p = v.players[i], s = p.sheet; return `<tr class="${i === v.you ? 'you' : ''}"><td>${placeOf(v.players, i)}</td><td>${who(v, i)}</td><td>${num(s.coins)}</td><td>${num(s.objects)}</td><td>${num(s.vault)}</td><td>${num(s.bonus)}</td><td><b>${num(p.score)}</b></td></tr>`; }).join('')}</table></div>
    <section class="hold"><h3>What everything really was</h3><ul>${v.lots.map((l) => `<li><span>${l.name}${l.owner !== null ? ` <span class="dim">(${who(v, l.owner)})</span>` : ''}</span><span>${KIND[l.kind].short}${l.value ? ` ${l.value > 0 ? '+' : ''}${l.value}` : ''}${l.claim && l.claim !== l.kind ? `, called ${KIND[l.claim].short.toLowerCase()}` : ''}</span></li>`).join('')}</ul></section>
    <button class="btn" data-do="again">${again}</button><button class="btn quiet" data-do="home">Home</button>`, {
    home: guard(async () => { if (g.mode === 'room') { await call('leave_room'); lobby = null; } home(); }),
    again: guard(async () => {
      if (g.mode === 'practice') startLocal('practice');
      else if (g.mode === 'daily') { stopMatch(); await dailyScreen(); }
      else showLobby(await call('lobby', { code: g.room }));
    }),
  });
}

home();
if (new URLSearchParams(location.search).has('room') && online.enabled && save.name.length >= 2) guard(friends)();
