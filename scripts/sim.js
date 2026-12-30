// Plays many computer-only matches and prints balance numbers.
import { createMatch, runBots } from '../docs/js/engine.js';
const N = Number(process.argv[2] ?? 4000);
const q = { nerveLow: [0, 0], nerveHigh: [0, 0] };
let turns = 0, scores = [], caught = 0, wrong = 0, claims = 0, lies = 0, sold = 0, ends = { out: 0, lost: 0 }, depth = 0;
const parts = { coins: 0, objects: 0, vault: 0, bonus: 0 }; const seatWins = [0, 0, 0, 0, 0];
for (let n = 0; n < N; n++) {
  let st = createMatch('sim' + n, Array.from({ length: 5 }, (_, i) => ({ name: 'B' + i, bot: true })));
  while (st.phase !== 'done') st = runBots(st);
  turns += st.turn; depth += st.step;
  const best = Math.max(...st.players.map((p) => p.score));
  st.players.forEach((p, i) => {
    scores.push(p.score); ends[p.vault]++;
    const g = p.nerve < 0.5 ? q.nerveLow : q.nerveHigh; g[1]++;
    if (p.score === best) { g[0]++; seatWins[i]++; }
    for (const k in parts) parts[k] += p.sheet[k];
  });
  for (const e of st.log.filter((x) => x.t === 'claim')) {
    claims++; if (st.lots[e.lot].kind !== e.claim) lies++;
    if (e.caught) caught++; else if (e.accusers.length) wrong++;
    if (e.buyer !== null) sold++;
  }
}
scores.sort((a, b) => a - b);
const pct = (a, b) => (100 * a / b).toFixed(1) + '%';
console.log({ turns: (turns / N).toFixed(1), rooms: (depth / N).toFixed(1), median: scores[scores.length >> 1], p10: scores[scores.length * .1 | 0], p90: scores[scores.length * .9 | 0],
  lies: pct(lies, claims), liesCaught: pct(caught, lies), honestAccused: pct(wrong, claims - lies), sold: pct(sold, claims), vaultLost: pct(ends.lost, N * 5),
  cautiousWins: pct(...q.nerveLow), boldWins: pct(...q.nerveHigh), seatWins: seatWins.map((x) => pct(x, N)).join(' '),
  avg: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / N / 5)])) });
