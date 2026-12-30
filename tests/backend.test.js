// Runs the real migration and server logic against an in-process Postgres.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDb } from '../scripts/localdb.js';
import { makeService, cleanName } from '../supabase/functions/_shared/service.js';
import { botAction } from '../supabase/functions/_shared/engine.js';

const { db, rpc } = await openLocalDb();
let clock = Date.parse('2026-12-30T12:00:00Z');
const handle = makeService({ rpc, now: () => clock });
let n = 0;
async function user(name) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users values ($1)', [id]);
  if (name) await handle(id, { action: 'profile', name, mask: 1 });
  return id;
}
const move = (f) => botAction(f.view, 0.5, Math.random);
const mine = (f) => f.view.waiting.includes(f.view.you);
const feed = async (u) => (await db.query('select payload from player_feed where user_id=$1', [u])).rows[0].payload;

test('names are cleaned', () => {
  assert.equal(cleanName('  Ada <b>  Vale '), 'Ada b Vale');
  assert.equal(cleanName('जय'), 'जय');
  assert.throws(() => cleanName('!'));
});

test('offensive names are refused, real names are not', () => {
  for (const bad of ['fuck', 'FuCk You', 'fuuuuck', 'f u c k', 'f_u_c_k', 'x f u c k', 'Fück', 'sh1t', 'xX nigger', 'n1gg3r', 'Adolf Hitler', 'Admin', 'Umbra', 'Ch00tiya chutiya', 'चूतिया', 'fuсk', 'sluts']) assert.throws(() => cleanName(bad), /allowed/, bad);
  for (const ok of ['Kshitij', 'Shitij', 'Nazia', 'Nazim', 'Scunthorpe', 'Grape Ape', 'Therapist', 'Nigel', 'Nigeria', 'Niger', 'Dickens', 'Mass Hit', 'Hancock', 'Cassandra', 'जय', 'Assam', 'A B C', 'Player 455', 'Peacock', 'Umbrage']) assert.equal(cleanName(ok), ok);
});

test('a profile is needed first and unknown actions are refused', async () => {
  const u = await user();
  await assert.rejects(handle(u, { action: 'daily' }), /name first/);
  await assert.rejects(handle(await user('Zed'), { action: 'constructor' }), /Unknown/);
});

test('two people play a whole room match', async () => {
  const a = await user('Ann'), b = await user('Ben'), c = await user('Cat');
  const lobby = await handle(a, { action: 'create_room' });
  await handle(b, { action: 'join_room', code: lobby.code.toLowerCase() });
  assert.equal((await feed(a)).players.length, 2);
  await assert.rejects(handle(b, { action: 'start', code: lobby.code }), /host/);
  let f = await handle(a, { action: 'start', code: lobby.code });
  const id = f.matchId;
  await assert.rejects(handle(a, { action: 'start', code: lobby.code }), /already started/);
  await assert.rejects(handle(c, { action: 'act', matchId: id, turn: 0, move: { bid: 1 } }), /not in that match/);
  for (let i = 0; i < 200 && f.view.phase !== 'done'; i++) {
    const [fa, fb] = [await feed(a), await feed(b)];
    // Both at once, to exercise the save conflict path.
    await Promise.all([[a, fa], [b, fb]].filter(([, x]) => mine(x))
      .map(([u, x]) => handle(u, { action: 'act', matchId: id, turn: x.view.turn, move: move(x) })));
    f = await feed(a);
  }
  assert.equal(f.view.phase, 'done');
  assert.equal((await handle(a, { action: 'lobby', code: lobby.code })).busy, false);
  assert.equal((await handle(a, { action: 'start', code: lobby.code })).view.phase, 'bid');
});

test('late players are covered after the deadline, not before', async () => {
  const a = await user('Dee'), b = await user('Eli');
  const { code } = await handle(a, { action: 'create_room' });
  await handle(b, { action: 'join_room', code });
  const f = await handle(a, { action: 'start', code });
  await handle(a, { action: 'act', matchId: f.matchId, turn: 0, move: { bid: 0 } });
  assert.equal((await handle(a, { action: 'tick', matchId: f.matchId })).view.turn, 0);
  clock += 31000;
  assert.equal((await handle(a, { action: 'tick', matchId: f.matchId })).view.turn, 1);
  await assert.rejects(handle(b, { action: 'act', matchId: f.matchId, turn: 0, move: { bid: 0 } }), /already ended/);
});

test('leaving hands the seat to the computer and passes on the host', async () => {
  const a = await user('Fay'), b = await user('Gus');
  const { code } = await handle(a, { action: 'create_room' });
  await handle(b, { action: 'join_room', code });
  const f = await handle(a, { action: 'start', code });
  await handle(a, { action: 'leave_room' });
  const g = await handle(b, { action: 'act', matchId: f.matchId, turn: 0, move: { bid: 0 } });
  assert.equal(g.view.turn, 1);
  assert.equal((await handle(b, { action: 'lobby', code })).isHost, true);
});

test('daily: attempts are limited, shared seeds, scores ranked', async () => {
  const a = await user('Hal'), b = await user('Ivy');
  const run = async (u) => {
    let f = await handle(u, { action: 'daily_start' });
    const first = f;
    assert.equal((await handle(u, { action: 'daily_start' })).matchId, f.matchId, 'reopening resumes');
    while (f.view.phase !== 'done') f = await handle(u, { action: 'act', matchId: f.matchId, turn: f.view.turn, move: move(f) });
    return first.view.lots[0].name + first.view.rooms.map((r) => r.trap) + first.view.lots.map((l) => l.name);
  };
  const a1 = await run(a), a2 = await run(a);
  assert.equal(a1, await run(b)); assert.notEqual(a1, a2);
  await run(a);
  await assert.rejects(handle(a, { action: 'daily_start' }), /No attempts/);
  await handle(a, { action: 'daily_extra' });
  await run(a);
  await handle(a, { action: 'daily_extra' });
  await assert.rejects(handle(a, { action: 'daily_extra' }), /No more/);
  for (const kind of ['day', 'season']) {
    const board = await handle(a, { action: 'leaderboard', kind });
    assert.equal(board.top.length, 2);
    assert.ok(board.top[0].score >= board.top[1].score);
    assert.ok(board.you.place >= 1);
  }
});

test('players can read only their own feed and call no server function', async () => {
  const u = (await db.query('select user_id from player_feed limit 1')).rows[0].user_id;
  await db.exec(`set app.uid = '${u}'; set role authenticated;`);
  try {
    assert.equal((await db.query('select * from player_feed')).rows.length, 1);
    for (const t of ['matches', 'app_config', 'scores', 'rooms', 'profiles']) await assert.rejects(db.query(`select * from ${t}`), /permission denied/);
    await assert.rejects(db.query(`select g_daily_status('${u}', '2026-12-30')`), /permission denied/);
    await assert.rejects(db.query(`update player_feed set payload = '{}'`), /permission denied/);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from player_feed'), /permission denied/);
  } finally { await db.exec('reset role'); }
});
