# Umbra

A browser game of secret bids, lies and one dangerous vault. Fictional coins only: they can't be bought, sold or cashed out.

## Run it on this computer

| Command | What it does |
|---|---|
| `npm start` | The game against computer players, at http://localhost:4173 |
| `npm run dev:online` | The same, plus online play using a temporary local database. Open two tabs to be two players. |
| `npm test` | Rules and backend tests |
| `npm run sim` | Balance numbers from thousands of computer-only matches |

Run `npm install` once before `dev:online` or `test`.

## Where things are

- `docs/`: the website. This folder is all that GitHub Pages or Cloudflare Pages needs.
- `docs/js/engine.js`: every game rule and number. Change balance here.
- `docs/privacy.html`: the privacy policy. Update it before adding real ads.
- `docs/js/ads.js`: the one place ads are shown. It is a placeholder now.
- `supabase/`: database and server code.

## The backend (Supabase, free plan)

Live in the `umbra` project (ref `dfcevrrosbstdaubtiyi`, Mumbai). The game connects to it through `docs/js/config.js`.

After changing something, run the matching command from this folder:

| Changed | Command |
|---|---|
| Rules or server code | `npm run deploy` |
| A new file in `supabase/migrations` | `npx supabase@3.8.0 db push --remote` |
| `supabase/config.toml` | `npx supabase@3.8.0 config push --remote` |

`npm run live-check` plays a real match on the live backend. It leaves two anonymous test players behind.

The database password is in `.env`, which Git ignores. `config.toml` turns off the gateway's login check for `game` because the function checks every player's login itself.

## Put the website online (GitHub Pages)

1. Push this folder to a GitHub repository. On GitHub's free plan it must be public.
2. In the repository: Settings > Pages > Deploy from a branch > your branch > `/docs`.

## Known limits

- Free Supabase projects pause after a week without activity.
- Players sign in anonymously. Clearing browser data loses the account, and one person can make several.
- Rewarded web ads can't be verified by a server, so extra attempts are capped at two per day.
- The name filter (`supabase/functions/_shared/names.js`) blocks common offensive words in English and Hindi. Determined people can still get around it.
- Practice shards and masks are saved in the browser, so a player can edit them. They don't affect matches.
