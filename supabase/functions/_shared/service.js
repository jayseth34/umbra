// Server-side game logic. `rpc(name, args)` runs one of the g_* database
// functions, which lets the tests run this file against a real Postgres.
import { act, createMatch, runBots, viewFor, waitingFor, RULES, RuleError } from './engine.js';
import { nameAllowed } from './names.js';

export const DAILY = { attempts: 3, maxExtra: 2, players: 5 };
const BOTS = ['Orrin Vale', 'Sister Quill', 'The Tallow Man', 'Nix', 'Madame Oxide'];
const SECONDS = { bid: 30, claim: 60, respond: 25, vault: 20 };
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const stop = (m) => { throw new RuleError(m); };

export function cleanName(raw) {
  const n = String(raw ?? '').normalize('NFKC').replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim();
  const cut = [...n].slice(0, 16).join('').trim();
  if ([...cut].length < 2) stop('Choose a name with 2 to 16 letters or numbers.');
  return nameAllowed(cut) ? cut : stop('That name isn\'t allowed. Choose a different one.');
}

export function makeService({ rpc, now = () => Date.now(), uuid = () => crypto.randomUUID() }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const nullSeats = (seats) => seats.flatMap((u, i) => (u ? [] : [i]));

  // Computer players move until a person has to decide something.
  function settle(state, seats) {
    let st = state;
    for (;;) {
      const nextState = runBots(st, nullSeats(seats));
      if (nextState === st) return st;
      st = nextState;
    }
  }
  const deadlineFor = (mode, st) =>
    mode === 'daily' || st.phase === 'done' ? null : new Date(now() + SECONDS[st.phase] * 1000).toISOString();

  const matchFeed = (m, seat) => ({
    type: 'match', matchId: m.id, mode: m.mode, attempt: m.attempt ?? null, room: m.room_code ?? null,
    version: m.version, deadline: m.deadline, serverNow: new Date(now()).toISOString(), view: viewFor(m.state, seat),
  });
  const feedsFor = (m) => m.seats.flatMap((u, i) => (u ? [{ user_id: u, payload: matchFeed(m, i) }] : []));

  const lobbyFor = (room, user) => ({
    type: 'lobby', code: room.code, isHost: room.host === user, busy: room.busy,
    players: room.players.map((p) => ({ name: p.name, mask: p.mask, host: p.id === room.host, you: p.id === user })),
  });
  // People still reading a match screen don't get pushed out of it: the client decides.
  const tellRoom = (room) => rpc('g_feed', { p_feeds: room.players.map((p) => ({ user_id: p.id, payload: lobbyFor(room, p.id) })) });

  async function leave(user) {
    const left = await rpc('g_leave', { p_user: user });
    if (left && !left.busy) await tellRoom(left);
  }

  async function begin(m, user) {
    m.version = 1;
    m.state = settle(m.state, m.seats);
    m.deadline = deadlineFor(m.mode, m.state);
    const ok = await rpc('g_match_create', { p_match: m, p_feeds: feedsFor(m) });
    if (!ok) stop('That match has already started.');
    return matchFeed(m, m.seats.indexOf(user));
  }

  // Load, change, save. Tries again if another player saved in between.
  async function change(user, id, fn) {
    for (let i = 0; i < 6; i++) {
      const m = await rpc('g_match_load', { p_id: id });
      const seat = m ? m.seats.indexOf(user) : -1;
      if (seat < 0) stop('You are not in that match.');
      const st = m.done ? null : fn(m, seat);
      if (!st) return matchFeed(m, seat);
      const turn = m.state.turn;
      m.state = settle(st, m.seats);
      if (m.state.turn !== turn) m.deadline = deadlineFor(m.mode, m.state);
      const version = m.version++;
      const done = m.state.phase === 'done';
      const saved = await rpc('g_match_save', {
        p_id: id, p_version: version, p_state: m.state, p_deadline: m.deadline, p_done: done,
        p_feeds: feedsFor(m), p_score: done ? m.state.players[0].score : null,
      });
      if (saved) return matchFeed(m, seat);
    }
    stop('The match is busy. Try again.');
  }

  const dailyInfo = (s) => ({ day: today(), used: s.used, left: Math.max(0, DAILY.attempts + s.extra - s.used),
    canEarn: s.extra < DAILY.maxExtra, active: !!s.active, best: s.best });
  const dailyStatus = (user) => rpc('g_daily_status', { p_user: user, p_day: today() });

  const actions = {
    async profile(user, b) {
      const mask = Number.isInteger(b.mask) && b.mask >= 0 && b.mask < 8 ? b.mask : 0;
      return rpc('g_profile', { p_user: user, p_name: cleanName(b.name), p_mask: mask });
    },
    async create_room(user) {
      await leave(user);
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      const code = [...bytes].map((x) => LETTERS[x % LETTERS.length]).join('');
      const room = await rpc('g_room_create', { p_user: user, p_code: code });
      await tellRoom(room);
      return lobbyFor(room, user);
    },
    async join_room(user, b) {
      const code = String(b.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const there = await rpc('g_room', { p_code: code });
      if (there?.players.some((p) => p.id === user)) return lobbyFor(there, user);
      if (!there) stop('No room has that code.');
      if (there.players.length >= RULES.maxPlayers) stop('That room is full.');
      await leave(user);
      const room = await rpc('g_room_join', { p_user: user, p_code: code, p_max: RULES.maxPlayers });
      if (room.error) stop(room.error);
      if (!room.busy) await tellRoom(room);
      return lobbyFor(room, user);
    },
    async lobby(user, b) {
      const room = await rpc('g_room', { p_code: String(b.code ?? '') });
      if (!room?.players.some((p) => p.id === user)) stop('You are not in that room.');
      return lobbyFor(room, user);
    },
    async leave_room(user) { await leave(user); return { ok: true }; },
    async start(user, b) {
      const room = await rpc('g_room', { p_code: String(b.code ?? '') });
      if (!room || room.host !== user) stop('Only the host can start the match.');
      const people = room.players;
      const bots = b.fill === false && people.length >= RULES.minPlayers ? 0 : Math.max(0, 5 - people.length);
      const id = uuid();
      const seats = [...people.map((p) => p.id), ...Array(bots).fill(null)];
      const players = [...people.map((p) => ({ name: p.name, mask: p.mask })),
        ...BOTS.slice(0, bots).map((name, i) => ({ name, mask: 3 + i, bot: true }))];
      return begin({ id, mode: 'room', room_code: room.code, seats, state: createMatch(`${uuid()}${uuid()}`, players) }, user);
    },
    async act(user, b) {
      return change(user, b.matchId, (m, seat) => {
        if (b.turn !== m.state.turn) stop('That round has already ended.');
        return act(m.state, seat, b.move);
      });
    },
    // Anyone in the match can call time. The computer then moves for whoever is late.
    async tick(user, b) {
      return change(user, b.matchId, (m) => {
        if (!m.deadline || now() < Date.parse(m.deadline)) return null;
        return runBots(m.state, waitingFor(m.state));
      });
    },
    async match(user, b) { return change(user, b.matchId, () => null); },
    async daily(user) { return dailyInfo(await dailyStatus(user)); },
    async daily_start(user) {
      const s = await dailyStatus(user);
      if (s.active) return change(user, s.active, () => null);
      if (s.used >= DAILY.attempts + s.extra) stop('No attempts left today.');
      const me = await rpc('g_profile_get', { p_user: user });
      const attempt = s.used + 1;
      const players = [{ name: me.name, mask: me.mask }, ...BOTS.slice(0, DAILY.players - 1).map((name, i) => ({ name, mask: 3 + i, bot: true }))];
      return begin({ id: uuid(), mode: 'daily', owner: user, day: today(), attempt,
        seats: [user, ...Array(DAILY.players - 1).fill(null)],
        // Same seed for everyone's nth attempt, a new one each attempt so replays don't reveal answers.
        state: createMatch(`${s.secret}:${today()}:${attempt}`, players) }, user);
    },
    // Web rewarded ads can't be verified by a server, so this is capped per day instead.
    async daily_extra(user) {
      if (!(await rpc('g_daily_extra', { p_user: user, p_day: today(), p_max: DAILY.maxExtra }))) stop('No more extra attempts today.');
      return dailyInfo(await dailyStatus(user));
    },
    // Only ever deletes the signed-in player: no id is read from the request.
    async delete_me(user) {
      await leave(user);
      await rpc('g_delete_player', { p_user: user });
      return { deleted: true };
    },
    async leaderboard(user, b) {
      return rpc('g_leaderboard', { p_user: user, p_kind: b.kind === 'season' ? 'season' : 'day', p_day: today() });
    },
  };

  return async function handle(user, body) {
    const name = body?.action;
    if (!Object.hasOwn(actions, name)) stop('Unknown action.');
    if (!['profile', 'delete_me'].includes(name) && !(await rpc('g_profile_get', { p_user: user }))) stop('Choose a name first.');
    return actions[name](user, body);
  };
}
