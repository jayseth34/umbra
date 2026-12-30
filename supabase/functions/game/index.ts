import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { makeService } from '../_shared/service.js';
import { RuleError } from '../_shared/engine.js';

// New-style secret key first, older service key as a fallback. Supabase provides both.
const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const secret = keys.default ?? Object.values(keys)[0] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const db = createClient(Deno.env.get('SUPABASE_URL')!, secret as string, { auth: { persistSession: false, autoRefreshToken: false } });

const handle = makeService({
  rpc: async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data;
  },
});

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '');
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return reply(401, { error: 'Please sign in again.' });
  try {
    return reply(200, await handle(data.user.id, await req.json()));
  } catch (e) {
    if (e instanceof RuleError) return reply(400, { error: e.message });
    console.error(e);
    return reply(500, { error: 'Something went wrong. Try again.' });
  }
});
