// Talks to the server. The page works without this when config.js is empty.
import config from './config.js';

export const enabled = !!(config.dev || (config.supabaseUrl && config.supabasePublishableKey));
let link = null, live = false, signOut = null;
// Where supabase-js keeps the sign-in key by default.
const sessionKey = config.supabaseUrl && `sb-${new URL(config.supabaseUrl).hostname.split('.')[0]}-auth-token`;

// connect(onFeed): signs in without a password, then calls onFeed on every push.
export function connect(onFeed) {
  link ??= (config.dev ? connectDev(onFeed) : connectSupabase(onFeed)).catch((e) => { link = null; throw e; });
  return link;
}
export const isLive = () => live;
export const hasAccount = () => !!(config.dev ? sessionStorage.devUser : localStorage.getItem(sessionKey));
// Forgets the sign-in on this device, after the account has been deleted.
export async function forget() {
  await signOut?.();
  link = null; live = false; signOut = null;
}

async function connectSupabase(onFeed) {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm');
  const sb = createClient(config.supabaseUrl, config.supabasePublishableKey);
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const r = await sb.auth.signInAnonymously();
    if (r.error) throw new Error('Could not sign in. Check that anonymous sign-ins are on in Supabase.');
    session = r.data.session;
  }
  sb.channel('feed').on('postgres_changes',
    { event: '*', schema: 'public', table: 'player_feed', filter: `user_id=eq.${session.user.id}` },
    (m) => onFeed(m.new.payload)).subscribe((s) => { live = s === 'SUBSCRIBED'; });
  signOut = async () => {
    await sb.removeAllChannels();
    await sb.auth.signOut({ scope: 'local' });
    localStorage.removeItem(sessionKey);
  };
  return async (action, body = {}) => {
    const { data, error } = await sb.functions.invoke('game', { body: { action, ...body } });
    if (!error) return data;
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error ?? 'Could not reach the server. Check your connection.');
  };
}

// Used only by `npm run dev:online`, which stands in for Supabase on this computer.
async function connectDev(onFeed) {
  // sessionStorage: each tab is a different player.
  const id = sessionStorage.devUser ??= crypto.randomUUID();
  const es = new EventSource(`/dev/feed?user=${id}`);
  es.onmessage = (e) => onFeed(JSON.parse(e.data));
  es.onopen = () => { live = true; };
  es.onerror = () => { live = false; };
  signOut = async () => { es.close(); delete sessionStorage.devUser; };
  return async (action, body = {}) => {
    const r = await fetch('/dev/game', { method: 'POST', headers: { 'x-user': id }, body: JSON.stringify({ action, ...body }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    return data;
  };
}
