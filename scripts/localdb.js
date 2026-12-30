// An in-process Postgres dressed up like Supabase, for tests and local online play.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

export async function openLocalDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create publication supabase_realtime;`);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const rpc = async (name, args) => {
    const k = Object.keys(args);
    const v = k.map((x) => (args[x] !== null && typeof args[x] === 'object' ? JSON.stringify(args[x]) : args[x]));
    const sql = `select to_jsonb(${name}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')})) as r`;
    return (await db.query(sql, v)).rows[0].r;
  };
  return { db, rpc };
}
