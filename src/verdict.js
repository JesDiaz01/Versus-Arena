// src/verdict.js
// Small helpers for reading a verdict, shared by the arena and the shared-battle page.

// Which fighter a winner's NAME refers to: 1, 2, or null for a draw or when it can't be
// matched to either side. An exact match on either side is tried first, then a partial one
// in either direction ("Yuji" for "Yuji Itadori"). A partial match that fits BOTH sides is
// ambiguous and returns null rather than guessing.
function sideFromName(winner, name1, name2) {
  const w = (winner || "").trim().toLowerCase();
  if (!w || w === "draw") return null;
  const n1 = (name1 || "").trim().toLowerCase();
  const n2 = (name2 || "").trim().toLowerCase();
  if (n1 && w === n1) return 1;
  if (n2 && w === n2) return 2;
  const partial1 = !!n1 && (w.includes(n1) || n1.includes(w));
  const partial2 = !!n2 && (w.includes(n2) || n2.includes(w));
  if (partial1 && !partial2) return 1;
  if (partial2 && !partial1) return 2;
  return null;
}

// The server names the winning side itself; older saved verdicts and presets do not.
export function winnerSide(result, name1, name2) {
  if (!result) return null;
  return result.winner_side || sideFromName(result.winner, name1, name2);
}

// Each side's dominance out of 100 as { 1: n, 2: n }, or null when the verdict has no
// winner or no usable scores. Read from the winner's score, like the diff label, so the two
// sides always add up to 100.
export function sideScores(result, winSide) {
  if (!winSide || !result.scores || typeof result.scores !== "object") return null;
  const values = Object.values(result.scores).filter((v) => typeof v === "number" && isFinite(v));
  if (values.length === 0) return null;
  const high = Math.max(...values);
  if (high < 50 || high > 100) return null;
  return winSide === 1 ? { 1: high, 2: 100 - high } : { 1: 100 - high, 2: high };
}

// Where the seam between the two fighters sits, in percent from fighter one's edge. The
// winner takes ground in proportion to the score, but never so much that the loser's name
// no longer fits: a 100/0 win stops at 70.
export function seamPosition(scores) {
  return scores ? 50 + (scores[1] - 50) * 0.4 : 50;
}
