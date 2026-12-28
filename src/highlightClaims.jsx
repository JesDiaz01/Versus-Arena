// src/highlightClaims.jsx
// Wraps the places where a verdict talks about one of the visitor's own feats in a highlight
// span. Pure text-splitting into React nodes -- it never injects raw HTML, so AI output
// cannot smuggle markup in.
//
// What counts is the feat's WORDING, not its separate words: given "can destroy a star
// system", the text "destroys the star system" is about the feat and "the Star Forger" is
// not. So two or more of its words have to turn up together. A word lights up alone only when
// it could hardly mean anything else (see loneWords).

const words = (text) => new Set(text.trim().split(/\s+/));

// Grammar. These only join a feat's words together, so they never count as one of them.
const GLUE = words(`
  a an the and or but for with that this these those they them their he she it him his her hers
  its we our ours you your yours i my me is am are was were be been being do does did has have had
  can could will would should may might must to of in on at by as if so than then when while
  where which who whom what how why from into onto over off out up through until during without
  after before against not no nor only also just even still very too all any some each every
  both such here there able himself herself itself themselves
`);

// Words that turn up in any verdict. They can be part of a phrase ("hypersonic speed"), but
// say nothing without a more telling word beside them.
const COMMON = words(`
  more most much like make makes made give gives given one two get got way let set use used uses
  hit hits big now yet per via once keep keeps kept take takes took taken
  fight fights fighting fought beat beats beaten win wins won lose loses lost tank tanks tanked
  survive survives survived speed power powers attack attacks movement move moves granted grant
  grants fast faster strong stronger strength level levels durability energy force damage
  ability abilities fighter battle
`);

// Forms that adding an ending does not reach.
const IRREGULAR = [["fly", "flies", "flying", "flight", "flew"]];

const ENDINGS = ["", "s", "es", "ed", "ing", "er", "ion"];

// A word and its common forms, since the judge rewords: "lifts" also finds "lift", "lifted"
// and "lifting".
function wordForms(word) {
  const irregular = IRREGULAR.find((list) => list.includes(word));
  if (irregular) return new Set(irregular);
  if (word.length < 4) return new Set([word]);
  const stem = word.replace(/([^s])s$/, "$1");
  return new Set(ENDINGS.map((ending) => stem + ending));
}

// The words of a text: as written, in lowercase without a possessive 's, where they stand, and
// whether each one follows the last with nothing but spaces or a hyphen between them.
function readWords(text) {
  let last = 0;
  return [...text.matchAll(/[\p{L}\p{N}+]+(?:['\u2019]\p{L}+|[.,]\p{N}+)*/gu)].map((m) => {
    const follows = /^[\s-]+$/.test(text.slice(last, m.index));
    last = m.index + m[0].length;
    return { written: m[0], word: m[0].toLowerCase().replace(/['\u2019]s$/, ""), start: m.index, end: last, follows };
  });
}

// The words of a feat that may light up alone: all there is to it ("can fly"), an abbreviation
// ("FTL"), or a name the visitor capitalised ("... with a single Kamehameha").
function loneWords(runs) {
  const all = runs.flat();
  if (all.length === 1) return all;
  // Capitals say nothing in a feat written entirely in them.
  if (!all.some((w) => /^\p{Ll}/u.test(w.written))) return [];
  const capital = (w) => Boolean(w) && /^\p{Lu}/u.test(w.written);
  return runs.flatMap((run) => run.filter((w, i) => {
    if (/^\p{Lu}[\p{Lu}+]+$/u.test(w.written)) return true;
    return capital(w) && w.word.length > 3 && w !== all[0] && !capital(run[i - 1]) && !capital(run[i + 1]);
  }));
}

// One pattern per starting point in `parts`, each part being a list of words. A pattern is the
// words to find in order; `canEnd` marks where it may stop, which is after any whole part once
// there are two of them and one word that says something.
function sequences(parts) {
  return parts.slice(0, -1).map((_, start) => {
    let telling = false;
    return parts.slice(start).flatMap((part, n) => {
      telling = telling || part.some((w) => w.telling);
      return part.map((w, i) => ({ forms: w.forms, canEnd: n > 0 && telling && i === part.length - 1 }));
    });
  });
}

function patternsFor(feat, names) {
  // The feat's words, split into runs wherever punctuation, grammar or a fighter's name comes
  // between.
  const split = [[]];
  for (const { written, word, follows } of readWords(feat)) {
    if (!follows) split.push([]);
    if (GLUE.has(word) || names.has(word) || /^[a-z]$|['\u2019]/.test(word)) split.push([]);
    else split[split.length - 1].push({ written, word, forms: wordForms(word), telling: /\p{L}/u.test(word) && !COMMON.has(word) });
  }
  const runs = split.filter((run) => run.length > 0);
  return [
    // Whole runs only: "destroy" and half of "star system" would find "destroy the Star Forger".
    ...sequences(runs),
    ...runs.flatMap((run) => sequences(run.map((w) => [w]))),
    ...loneWords(runs).filter((w) => w.telling).map((w) => [{ forms: w.forms, canEnd: true }]),
  ];
}

// Where a pattern that starts at text word `at` ends, or -1. Up to two short words may come
// between its own, within a sentence: "destroys planets" also finds "destroying a planet".
function matchEnd(pattern, text, at) {
  if (!pattern[0].forms.has(text[at].word)) return -1;
  let end = pattern[0].canEnd ? at : -1;
  for (const { forms, canEnd } of pattern.slice(1)) {
    let next = at + 1;
    while (text[next] && text[next].follows && !forms.has(text[next].word)) {
      if (next > at + 2 || text[next].word.length > 7) return end;
      next++;
    }
    if (!text[next] || !text[next].follows) return end;
    at = next;
    if (canEnd) end = at;
  }
  return end;
}

// Returns either the original string (no claims / no matches) or an array of
// React nodes with matched terms wrapped in <span className="claim-highlight">.
export function highlightClaims(text, claims, fighterNames) {
  if (typeof text !== "string" || !text) return text;
  // The fighters' own names are left out, or they would light up everywhere.
  const names = new Set(readWords((fighterNames || []).join(" ")).map((w) => w.word));
  const patterns = (claims || []).filter((c) => typeof c === "string").flatMap((c) => patternsFor(c, names));
  if (patterns.length === 0) return text;

  const found = readWords(text);
  const out = [];
  let last = 0;
  for (let at = 0; at < found.length; at++) {
    const end = patterns.reduce((longest, pattern) => Math.max(longest, matchEnd(pattern, found, at)), -1);
    if (end === -1) continue;
    const { start } = found[at];
    if (start > last) out.push(text.slice(last, start));
    last = found[end].end;
    out.push(<span key={start} className="claim-highlight">{text.slice(start, last)}</span>);
    at = end;
  }
  if (out.length === 0) return text;
  if (last < text.length) out.push(text.slice(last));
  return out;
}
