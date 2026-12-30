// Local web server. `--online` also runs the real backend logic on this computer.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../docs/', import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const online = process.argv.includes('--online');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const streams = new Map();
let handle, db;

if (online) {
  const { openLocalDb } = await import('./localdb.js');
  const { makeService } = await import('../supabase/functions/_shared/service.js');
  const local = await openLocalDb();
  db = local.db;
  const rpc = async (name, args) => {
    const r = await local.rpc(name, args);
    for (const f of args.p_feeds ?? []) if (r !== false) streams.get(f.user_id)?.write(`data: ${JSON.stringify(f.payload)}\n\n`);
    return r;
  };
  handle = makeService({ rpc });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }); res.end(body); };
  try {
    if (online && url.pathname === '/dev/feed') {
      const id = url.searchParams.get('user');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write(': hi\n\n');
      streams.set(id, res);
      req.on('close', () => { if (streams.get(id) === res) streams.delete(id); });
      return;
    }
    if (online && url.pathname === '/dev/game' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const id = req.headers['x-user'];
      await db.query('insert into auth.users values ($1) on conflict do nothing', [id]);
      try { return send(200, 'application/json', JSON.stringify(await handle(id, JSON.parse(body)))); }
      catch (e) { if (e.constructor.name !== 'RuleError') console.error(e); return send(400, 'application/json', JSON.stringify({ error: e.message })); }
    }
    if (online && url.pathname === '/js/config.js') return send(200, 'text/javascript', 'export default { dev: true };');
    const file = normalize(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) return send(403, 'text/plain', 'No');
    send(200, types[extname(file)] ?? 'application/octet-stream', await readFile(file));
  } catch { send(404, 'text/plain', 'Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Umbra${online ? ' (online mode)' : ''}: http://localhost:${port}`));
