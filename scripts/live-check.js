// Plays a real two-person room match on the live backend.
// Creates two anonymous test players. Usage: node scripts/live-check.js
import config from '../docs/js/config.js';
import { botAction } from '../docs/js/engine.js';
const base = config.supabaseUrl, apikey = config.supabasePublishableKey;
const json = { apikey, 'Content-Type': 'application/json' };
async function player(name) {
  const r = await fetch(`${base}/auth/v1/signup`, { method: 'POST', headers: json, body: '{}' });
  const s = await r.json();
  if (!s.access_token) throw new Error('Sign-in failed: ' + JSON.stringify(s));
  const auth = { ...json, Authorization: `Bearer ${s.access_token}` };
  const call = async (action, body = {}) => {
    const x = await fetch(`${base}/functions/v1/game`, { method: 'POST', headers: auth, body: JSON.stringify({ action, ...body }) });
    const d = await x.json();
    if (!x.ok) throw new Error(`${action}: ${x.status} ${d.error ?? JSON.stringify(d)}`);
    return d;
  };
  const get = async (path) => { const x = await fetch(`${base}/rest/v1/${path}`, { headers: auth }); return { status: x.status, body: await x.json() }; };
  await call('profile', { name, mask: 0 });
  return { call, get };
}
const move = (f) => ({ matchId: f.matchId, turn: f.view.turn, move: botAction(f.view, 0.5, Math.random) });
const t0 = Date.now();
const [a, b] = await Promise.all([player('Test One'), player('Test Two')]);
console.log('signed in');
const { code } = await a.call('create_room');
await b.call('join_room', { code });
let f = await a.call('start', { code }), moves = 0;
for (let i = 0; i < 60 && f.view.phase !== 'done'; i++) {
  const [x, y] = await Promise.all([a, b].map((p) => p.call('match', { matchId: f.matchId })));
  await Promise.all([[a, x], [b, y]].filter(([, v]) => v.view.waiting.includes(v.view.you)).map(([p, v]) => { moves++; return p.call('act', move(v)); }));
  f = await a.call('match', { matchId: f.matchId });
}
console.log('room match:', f.view.phase, 'moves', moves);
const feed = await a.get('player_feed?select=user_id');
console.log('own feed rows visible:', feed.body.length);
for (const t of ['matches', 'app_config', 'scores', 'profiles']) console.log(`${t} blocked:`, (await a.get(`${t}?select=*`)).status >= 400);
const rpc = await fetch(`${base}/rest/v1/rpc/g_daily_status`, { method: 'POST', headers: json, body: JSON.stringify({ p_user: crypto.randomUUID(), p_day: '2026-12-30' }) });
console.log('server functions blocked:', rpc.status >= 400);
const bad = await fetch(`${base}/functions/v1/game`, { method: 'POST', headers: json, body: '{"action":"daily"}' });
console.log('no login refused:', bad.status);
await Promise.all([a, b].map((p) => p.call('leave_room')));
console.log('seconds:', ((Date.now() - t0) / 1000).toFixed(0));
