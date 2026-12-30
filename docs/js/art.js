// All drawings are inline SVG so there is nothing to license or download.
const MASKS = [
  ['#e2502f', 'M8 14Q32 2 56 14Q58 44 32 60Q6 44 8 14Z', '<path d="M16 27l12 4-10 4zM48 27l-12 4 10 4z"/>'],
  ['#e9b44c', 'M6 22L14 4 26 14H38L50 4 58 22Q56 50 32 60Q8 50 6 22Z', '<circle cx="21" cy="30" r="4.5"/><circle cx="43" cy="30" r="4.5"/>'],
  ['#7fc8a9', 'M32 4Q58 6 56 30Q54 56 32 60Q10 56 8 30Q6 6 32 4Z', '<path d="M14 30q7-8 14 0q-7 5-14 0zM36 30q7-8 14 0q-7 5-14 0zM26 46h12v3H26z"/>'],
  ['#c9d6df', 'M12 6H52L58 28 44 58H20L6 28Z', '<path d="M15 26h13v5H15zM36 26h13v5H36z"/>'],
  ['#d98cb3', 'M4 18Q18 4 32 16Q46 4 60 18Q60 46 32 60Q4 46 4 18Z', '<path d="M14 25l14 8H16zM50 25l-14 8h12z"/>'],
  ['#8fa8f0', 'M32 2L58 24 48 56 32 62 16 56 6 24Z', '<path d="M22 24l6 8-6 8-6-8zM42 24l6 8-6 8-6-8z"/>'],
  ['#f08a4b', 'M10 10L22 16H42L54 10 56 34 32 62 8 34Z', '<path d="M14 27q8 0 13 8-10 2-13-8zM50 27q-8 0-13 8 10 2 13-8z"/>'],
  ['#efe5cf', 'M10 12Q32 0 54 12L52 40 40 48V60H24V48L12 40Z', '<circle cx="22" cy="28" r="6.5"/><circle cx="42" cy="28" r="6.5"/><path d="M32 36l3 6h-6z"/>'],
];
export const MASK_COSTS = [0, 0, 0, 100, 200, 300, 450, 600];
export const maskSvg = (i) => {
  const [c, d, eyes] = MASKS[i % MASKS.length];
  return `<svg class="mask" viewBox="0 0 64 64" aria-hidden="true"><path d="${d}" fill="${c}"/><g fill="#10211e">${eyes}</g></svg>`;
};
const THINGS = {
  Crown: 'M10 46L6 18l14 12L32 10l12 20 14-12-4 28zM10 50h44v6H10z',
  Bell: 'M32 6a4 4 0 0 1 4 5q12 4 12 20 0 10 6 15H10q6-5 6-15 0-16 12-20a4 4 0 0 1 4-5zM25 50h14a7 7 0 0 1-14 0z',
  Clock: 'M32 8a24 24 0 1 0 .1 0zM32 14a18 18 0 1 1-.1 0zM30 18h4v13l9 6-2.500 3.500L30 33z',
  Lantern: 'M26 6h12v4h-4v4h8l4 8v24l-4 8H22l-4-8V22l4-8h8v-4h-4zM24 24v20h16V24zM32 28q6 7 0 13-6-6 0-13z',
  Dagger: 'M32 4l6 10v24H26V14zM16 38h32v6H16zM29 44h6v12a3 3 0 0 1-6 0z',
  Mirror: 'M32 4q18 0 18 20 0 16-14 19v17h-8V43Q14 40 14 24 14 4 32 4zM32 10q-12 0-12 14t12 14 12-14-12-14zM26 18l8-4-10 16z',
  Egg: 'M32 5q19 13 19 33 0 21-19 21T13 38Q13 18 32 5zM19 34l7 5 6-6 6 6 7-5v6l-7 5-6-6-6 6-7-5z',
  Compass: 'M32 6a26 26 0 1 0 .1 0zM32 12a20 20 0 1 1-.1 0zM44 20l-8 16-16 8 8-16z',
  Goblet: 'M14 8h36q0 24-14 28v14h10v6H18v-6h10V36Q14 32 14 8zM20 14q2 12 9 16-4-8-3-16z',
  Horn: 'M6 14q14 2 22 12 8 11 22 6l8-4q-4 26-26 24Q12 50 6 14zM12 22q3 12 9 18-4-10-9-18z',
};
export const thingSvg = (noun) =>
  `<svg class="thing" viewBox="0 0 64 64" aria-hidden="true"><path fill-rule="evenodd" d="${THINGS[noun] ?? THINGS.Egg}"/></svg>`;
