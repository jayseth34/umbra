// The Supabase function needs its own copy of the rules engine.
import { copyFileSync } from 'node:fs';
const at = (p) => new URL(`../${p}`, import.meta.url);
copyFileSync(at('docs/js/engine.js'), at('supabase/functions/_shared/engine.js'));
console.log('Engine copied to supabase/functions/_shared');
