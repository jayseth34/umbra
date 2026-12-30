// Decides whether a player name is allowed. Runs on the server only.
// This list contains offensive words because it has to recognise them.

// Blocked anywhere inside a word.
const ANYWHERE = ['fuck', 'nigger', 'nigga', 'faggot', 'bitch', 'asshole', 'hitler', 'motherfuck', 'bullshit',
  'madarchod', 'behenchod', 'bhenchod', 'benchod', 'bhosdi', 'bhosadi', 'chutiya', 'chutiye',
  'मादरचोद', 'बहनचोद', 'भेनचोद', 'भोसडी', 'चूतिया', 'गांडू'];
// Blocked only as a whole word, because real names and words contain them
// (Kshitij, Nazia, Scunthorpe, grape, therapist).
const WHOLE = ['shit', 'shitty', 'cunt', 'dick', 'dickhead', 'cock', 'pussy', 'penis', 'vagina', 'whore', 'slut', 'porn',
  'rape', 'rapist', 'nazi', 'kkk', 'fag', 'retard', 'kike', 'spic', 'chink', 'coon', 'paki', 'tranny', 'pedo', 'pedophile', 'gandu', 'bhangi'];
// Names that could pass for staff.
const RESERVED = ['admin', 'administrator', 'moderator', 'official', 'support', 'umbra'];

const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'к': 'k', 'і': 'i' };
const plain = (s) => [...s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')].map((c) => LOOKALIKE[c] ?? c).join('');

// "fuck" also matches "fuuuck", but a double letter in the list must be at least double.
const stretch = (w) => plain(w).replace(/(.)\1*/gu, (run, c) => `${c}{${[...run].length},}`);
const anywhere = new RegExp(ANYWHERE.map(stretch).join('|'), 'u');
const whole = new RegExp(`^(?:${[...WHOLE, ...RESERVED].map(stretch).join('|')})s?$`, 'u');

export function nameAllowed(name) {
  const words = plain(name).split(/[ _-]+/).filter(Boolean);
  // Join letters that were spaced out to dodge the filter: "f u c k".
  const spaced = words.join(' ').replace(/(?<=(?:^| )\S) (?=\S(?: |$))/gu, '').split(' ');
  return ![...words, ...spaced].some((w) => anywhere.test(w) || whole.test(w));
}
