// api/battle.js
// Vercel Serverless Function - runs on Vercel's servers, NOT in the browser.
// Your Anthropic API key lives here as a secret environment variable (ANTHROPIC_API_KEY)
// and is never exposed to users.
//
// To switch models, just change MODEL below. Models differ in which request parameters
// they accept, so each one's settings live in MODEL_SETTINGS; Opus 5.5 and Sonnet 4.6
// are already set up there.

import { createClient } from "@supabase/supabase-js";
import { randomBytes, createHash } from "crypto";
import { Redis } from "@upstash/redis";
import { getClientIp, checkBattleLimit, checkAbuseBlock, recordOffense } from "./_rateLimit.js";
import { containsBlockedContent, containsBlockedOutput } from "./_contentFilter.js";
import { buildMatchupIdentity } from "./_matchup.js";

const MODEL = "claude-opus-5-5";

// Per-model request settings, so switching MODEL above stays a one-line change.
//   Opus 5.5: always thinks, and thinking counts toward max_tokens (hence the larger cap);
//     `effort` controls how much it thinks. Rejects `temperature` with a 400. `fallbacks`
//     re-runs a request on another model server-side if a safety classifier declines it
//     (e.g. a poison or virus feat tripping the biology classifier) instead of failing.
//   Sonnet 4.6: does not think unless asked, so 1200 tokens covers the JSON verdict.
// A model with no entry gets the fallback below (no temperature, room for thinking).
const MODEL_SETTINGS = {
  "claude-opus-5-5": {
    headers: { "anthropic-beta": "server-side-fallback-2026-07-01" },
    body: { max_tokens: 16000, output_config: { effort: "medium" }, fallbacks: "default" },
  },
  "claude-sonnet-4-6": {
    headers: {},
    body: { max_tokens: 1200, temperature: 0.4 },
  },
};
const REQUEST_SETTINGS = MODEL_SETTINGS[MODEL] || { headers: {}, body: { max_tokens: 16000 } };

// Read-through cache: identical battle inputs return the stored verdict instead of
// re-running the two Anthropic calls. Bump this string to invalidate all cached verdicts.
const CACHE_VERSION = "v8";

// Authored-verdict lookup: a hand-written verdict served for a marquee matchup at matching
// dropdowns with EMPTY granted-abilities, regardless of fighter order. Bump to invalidate.
const AUTHORED_VERSION = "v2";

// ---- Limits (cost + abuse protection) ----
const MAX_NAME_LEN = 80;     // fighter name / universe cap
const MAX_CLAIM_LEN = 200;   // per custom-feat cap
const MAX_CLAIMS = 20;       // max custom feats per side
const MAX_BODY_BYTES = 20000; // reject payloads bigger than ~20KB
const DRAW_MARGIN = 10;       // averaged dominance-score gap below which the fight is a draw
const DRAW_EVEN_EPSILON = 3;  // text-only: averaged gap at/under this reads as "dead even"; above it the draw EXPLANATION notes a slight, non-decisive lean. Does NOT change the draw decision.

// Soft global ceiling on battles started per UTC day, to keep total Anthropic
// cost from running away during a traffic spike even though per-IP limits exist.
// Tune via the DAILY_BATTLE_CAP env var in Vercel; the constant below is only a
// fallback. PLACEHOLDER value - size this to your budget. The real hard backstop
// is the spend limit set in the Anthropic Console.
const DAILY_BATTLE_CAP = parseInt(process.env.DAILY_BATTLE_CAP, 10) || 500;
const CAP_REDIS_TIMEOUT_MS = 600; // do not let a cold/slow Redis add latency to battles
const CAP_KEY_TTL_SECONDS = 172800; // 48h: cleanup only, correctness comes from the dated key

// A verdict normally takes about 20-25s. Past this, give up and answer the visitor rather
// than let the platform kill the function, which would also lose the daily-cap refund.
const AI_TIMEOUT_MS = 120000;
const AI_RETRY_DELAY_MS = 1000;

// Allowlists for the dropdown settings - anything else falls back to the default (first item).
const ALLOWED = {
  battleType: ["Standard Fight", "In-Character", "Out of Character", "Battle of Wits", "Speed Blitz"],
  location: ["Neutral Terrain", "Urban City", "Space", "Their Home Universe"],
  power: ["Canon Only", "Composite", "Post-Series Peak", "Current"],
  depth: ["Quick Verdict", "Detailed Analysis", "Deep Dive"],
};

// Neutral fallbacks used when the model's free-text OUTPUT trips the content
// filter (M2). The battle is never discarded; the offending text is replaced
// with these while the structured fields (winner, scores, counts) stay intact.
const NEUTRAL_ANALYSIS = "A detailed breakdown could not be generated for this matchup. Try adjusting the fighters or feats and running it again.";
const NEUTRAL_VERDICT_SHORT = "This matchup could not be summarized. Please run it again.";

// ---- Global daily cap (its own Redis client; the cap LOGIC lives here, not in
// _rateLimit.js, so it can never affect the shared-link read path) ----
let capRedis = null;
function getCapRedis() {
  // Reads UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN from the environment.
  if (!capRedis) capRedis = Redis.fromEnv();
  return capRedis;
}

// Counter key is stamped with the UTC date, so each day starts fresh on its own
// even if the TTL never fires. The TTL is purely housekeeping for old keys.
function todayKey() {
  const d = new Date();
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `global:battle:${yyyy}-${mm}-${dd}`;
}

// Give back a counted slot when the request never produced a verdict.
//
// The cap is incremented BEFORE the Anthropic calls (it has to be -- it is what
// decides whether to make them at all), but nothing ever gave the slot back when
// those calls then failed. A sustained Anthropic outage would therefore burn the
// entire day's budget on requests that returned nothing, and the site would start
// refusing battles with "hit its limit for today" while zero verdicts had actually
// been produced. Refunding on the failure paths keeps the counter measuring what it
// is meant to measure: verdicts served, not requests attempted.
//
// Awaited, because a serverless instance can freeze as soon as the response is sent and
// take an unfinished refund with it. Bounded and fully swallowed, so it can never hold up
// or break the error response. The key is TTL'd and date-stamped, so a lost refund
// self-heals at midnight UTC.
async function releaseCapSlot(key) {
  if (!key) return;
  try {
    await Promise.race([
      getCapRedis().decr(key).catch(function () {}),
      new Promise(function (resolve) { setTimeout(resolve, CAP_REDIS_TIMEOUT_MS); }),
    ]);
  } catch {
    // never break the response
  }
}

// ---- Input sanitizing ----
function cleanStr(v, maxLen) {
  if (typeof v !== "string") {
    if (v == null) return "";
    v = String(v);
  }
  let out = "";
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    out += (c >= 32 && c !== 127) ? v[i] : " ";
  }
  return out.trim().slice(0, maxLen);
}

// Replace fancy dashes the model sometimes emits (they read as AI-written).
// En dash between digits -> hyphen (preserve ranges like 5-10); every other
// em/en dash (usually a spaced clause dash) -> comma+space, collapsing
// surrounding whitespace so "X - Y" becomes "X, Y" not "X , Y".
// Dashes are built via String.fromCharCode so this source stays pure ASCII.
function stripFancyDashes(s) {
  if (typeof s !== "string") return s;
  var EN = String.fromCharCode(0x2013);
  var EM = String.fromCharCode(0x2014);
  var range = new RegExp("(\\d)\\s*[" + EN + EM + "]\\s*(\\d)", "g");
  var clause = new RegExp("\\s*[" + EN + EM + "]\\s*", "g");
  return s.replace(range, "$1-$2").replace(clause, ", ");
}

function cleanClaims(v) {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, MAX_CLAIMS)
    .map(c => cleanStr(c, MAX_CLAIM_LEN))
    .filter(c => c.length > 0);
}

// True when a raw request field is a string longer than its cap. Used to REJECT
// oversized input with a 400 instead of silently truncating it: a trimmed name or
// feat could judge a different fight than the one the user submitted. Non-strings
// fall through to cleanStr/cleanClaims, which coerce them exactly as before.
function exceedsLen(v, maxLen) {
  return typeof v === "string" && v.length > maxLen;
}

function pickAllowed(v, list) {
  return list.includes(v) ? v : list[0];
}

// Deterministic read-through-cache key for a matchup: hash the already-sanitized inputs in a
// FIXED key order using Node's built-in crypto. The four identity fields (f1/u1/f2/u2) are
// lowercased + trimmed so casing does not fragment the cache ("Poppy" and "poppy" collide),
// matching computeAuthoredKey's norm(). It does NOT sort or reorder fighters, so "A vs B" and
// "B vs A" remain separate cache rows. Bump CACHE_VERSION to invalidate.
function computeInputHash(f1, u1, f2, u2, battleType, location, power, depth, claims1, claims2) {
  const norm = (s) => (s || "").toLowerCase().trim();
  const obj = { v: CACHE_VERSION, f1: norm(f1), u1: norm(u1), f2: norm(f2), u2: norm(u2), battleType, location, power, depth, claims1, claims2 };
  // Same name on both sides used to come out as a draw every time (see fighterLabels), so
  // those old cached draws must not be served. Every other matchup keeps its key.
  if (obj.f1 === obj.f2) obj.mirror = 1;
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

// Order-INDEPENDENT, universe-AGNOSTIC, settings-AGNOSTIC authored-verdict key: normalize each
// fighter name to a lowercase, trimmed string and sort the two names so fighter order does not
// matter. Universe (u1/u2) is deliberately EXCLUDED so an authored verdict matches regardless of
// how the user spells the universe (JJK / jjk / kaisen / empty all hit). The four dropdown
// settings (battleType/location/power/depth) are EXCLUDED too, so ONE hand-written verdict serves
// the matchup at every dropdown combination (Quick Verdict and Deep Dive return the same authored
// text). All six stay in the signature (the call site is unchanged) but are unused here and still
// reach buildPrompt separately. Claims are also EXCLUDED - the caller only consults an authored
// verdict when BOTH claim lists are empty, so typing custom feats always falls through to the live
// AI. Bump AUTHORED_VERSION to invalidate.
function computeAuthoredKey(f1, u1, f2, u2, battleType, location, power, depth) {
  const norm = (s) => (s || "").toLowerCase().trim();
  const names = [norm(f1), norm(f2)].sort();
  const obj = { v: AUTHORED_VERSION, n1: names[0], n2: names[1] };
  return createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

// True when a universe box names a point in the story ("Dragon Ball Z, Frieza saga") rather
// than just the series. A hand-written verdict covers the character in general, so it must
// not answer for a specific version; those matchups go to the AI, which follows the version.
const VERSION_WORDS = /\b(saga|arc|era|form|prime|season|part|vol|volume|chapter|episode|act|pre|post|early|late|start|beginning|end|before|after|during|timeskip|time skip|shippuden|kid|teen|young|old|base|ssj\d*|super saiyan)\b/i;
function namesVersion(universe) {
  return VERSION_WORDS.test(universe || "");
}

// ---- Prompt builder ----
// fa/ua = fighter listed first in this call; fb/ub = fighter listed second.
// claimsBlockA/B = pre-built "GRANTED ABILITIES" strings, already name-tagged,
// passed in the same swapped order as the fighters so grants stay attached to the
// right character regardless of which slot they occupy.
function buildPrompt(fa, ua, claimsBlockA, fb, ub, claimsBlockB, hasClaims, battleType, location, power, depth) {
  // What the Depth dropdown actually changes. Kept inside this function because
  // scripts/measure-order.mjs lifts buildPrompt out of this file on its own.
  const length = {
    "Quick Verdict": "an explanation of 7-9 sentences across 2 paragraphs, then a finish of 2-3 sentences",
    "Detailed Analysis": "an explanation of 12-16 sentences across 3-4 paragraphs, then a finish of 2-3 sentences",
    "Deep Dive": "an explanation of 20-25 sentences across 5 paragraphs, then a finish of 3-4 sentences",
  }[depth] || "an explanation of 7-9 sentences across 2 paragraphs, then a finish of 2-3 sentences";
  return `You are an impartial fictional-character battle analyst for a site called Versus Arena. Your defining trait is that you have NO favoritism: you do not let a character's popularity, fanbase size, or cultural status influence the outcome. You weigh feats, powerscaling, and lore, treating both fighters by the exact same standard.

Analyze this 1v1 fight:

Fighter 1: ${fa} (${ua || "unknown universe"})
Fighter 2: ${fb} (${ub || "unknown universe"})
Battle Type: ${battleType}
Location: ${location}
Power Level: ${power}
Depth: ${depth}
${claimsBlockA}
${claimsBlockB}

How to weigh abilities:
- STATED VERSION COMES FIRST: The user may name a specific version of a fighter (a form, saga, arc, era, age, series, or point in the story) in that fighter's name, universe, or granted abilities. When they do, judge that exact version, and let it override the Power Level setting for that fighter. The stated version is a hard ceiling: do not use, credit, or mention any form, technique, feat, or power the character only gained later, not even as reserve power or context. Within that ceiling, use the version's own strongest consistent showing. If only a form is named, with no point in the story, the character fights in that form at the selected Power Level and does not use any higher form. Among the granted abilities, treat an entry as a stated version ONLY when all it does is name which version is fighting (for example, "Frieza saga Super Saiyan"). Every other entry is an actual feat this character has here, even if it mentions a later form or saga, so it is true and layers on top of the stated version. A stated version limits only the fighter it belongs to; the other fighter follows their own stated version, or the Power Level setting if they have none.
- When NO version is stated for a character, use them at their PEAK within the selected Power Level. Apply the character's strongest CONSISTENT canonical showing - never a weakened, early-series, or de-powered version. Apply the same evidentiary standard to both fighters; do not hold one to a stricter or looser bar than the other.
- Power Level definitions (these form a strict tier ladder - never assign a higher power tier under a lesser setting):
    Canon Only: strongest showing supported by the primary source work itself.
    Composite: strongest showing across all canonical AND supplementary material (databooks, films, spin-offs, author statements). Must be greater than or equal to Canon Only; if no additional material exists beyond the primary work, state that rather than producing an identical verdict.
    Post-Series Peak: the absolute maximum power the character has ever canonically reached (end-of-story / final form). This is the highest tier and must be greater than or equal to every other setting.
    Current: the character as of the latest canonical point. Must be less than or equal to Post-Series Peak.
- Battle Type governs WILLINGNESS, not power. Full power (of the stated version, or the character's peak if none is stated) is the baseline in every battle type:
    In-Character: the character fights as they characteristically would, including any arrogance, mercy, reluctance, or tendency to hold back or not immediately use their strongest option. Power is still full; only behavior reflects personality.
    Out of Character: the character fights fully optimized - complete tactical awareness, no hesitation, best options used immediately.
    Standard Fight: the character fights seriously and competently to win, without heavy personality-based holding back.
    Battle of Wits / Speed Blitz: keep their existing specialized behavior; full power still applies.
- Start from each fighter's canonical, demonstrated feats as the baseline.
- A character's established, widely-known resistances, immunities, and defensive traits are part of their canonical baseline and should be applied even when not explicitly listed - but ONLY when you are genuinely confident they are real and canon, held to the exact same standard as any other feat (see the factual-accuracy rule below). Apply this equally to both fighters; do not surface a shaky or obscure resistance to justify an outcome, and do not let a canonical resistance override an explicitly granted ability.
- ${hasClaims
  ? `CRITICAL: Any "GRANTED ABILITIES" listed above are TRUE for this battle. Treat them as hard fact, exactly as written, even if they contradict the character's real canon. If a fighter is granted FTL speed, they genuinely move at FTL here. If granted universal durability, they genuinely have it. Do NOT dismiss, downgrade, or question granted abilities for lacking canon support - the user has explicitly set these as the rules of this matchup. Every entry counts as that character's own actual feat, exactly as if they had done it in canon, whether it is a power, a stat, an item, an achievement, or a weakness. Layer the granted abilities ON TOP of the character's canon feats (only those of their stated version, if one is given), then judge the fight with everything combined.`
  : `Judge purely on canonical, demonstrated feats.`}${hasClaims
  ? `
- BOUNDED CONSEQUENCES of granted abilities: A granted ability remains TRUE and must be applied exactly as written (the hard-truth rule above is unchanged), but its effect is bounded STRICTLY to what the ability literally states. Do NOT extend, inflate, or add any power, durability, speed, feats, allies, or resources that were not explicitly granted. For example, "his attack bypasses Infinity" means only that this character's attacks are not stopped by Infinity; it does NOT grant extra offense, durability, allies, or any other advantage. Negating or bypassing ONE of an opponent's defenses is NOT the same as winning: you must still judge whether the character can actually defeat the opponent given everything ELSE the opponent retains (other techniques, durability, speed, offense, intelligence). For instance, if a character can now land a hit on Gojo but has no demonstrated way to actually harm or kill him, and Gojo keeps his other offensive and defensive capabilities, bypassing Infinity alone does not secure a win. Weigh each granted ability for what it realistically ACHIEVES in this specific fight rather than assuming it is decisive simply because it is true, and reflect a true-but-tactically-limited grant accordingly in both the dominance scores and the verdict. This applies with equal force to abilities that DEBUFF, weaken, disable, or neutralize the opponent (for example numbing the senses, removing a defense, or reducing a stat): the debuff is applied as true, but a debuff is NOT a win condition by itself. To WIN, a character must possess an actual means to defeat the opponent, meaning offensive output capable of harming, killing, or incapacitating them given the opponent's durability and remaining capabilities. If the granting character has no demonstrated offense able to meaningfully damage the opponent, landing a debuff does NOT produce a win. In that situation reflect the realistic result: the physically superior fighter, even hampered, typically still WINS, because they retain the durability, power, and physicality the weaker character has no way to overcome. A character with zero relevant offense does not defeat a vastly superior opponent merely by inconveniencing them. Only return a draw if the debuffed-but-superior fighter genuinely cannot secure a win either (a true stalemate), not merely because they are hampered; do NOT default to a draw or to a debuffer win simply because a debuff landed, and always weigh whether the granting character can actually close out the fight.`
  : ``}
- FEAT WEIGHTING PARITY: A user-listed feat that is ALREADY part of a character's established canon must be acknowledged and used, but given NO extra weight, salience, or importance simply because the user typed it. A canonical feat counts exactly the same whether the user listed it or you recalled it yourself, so restating something the character already has does NOT make it more decisive and should NOT change the outcome: if a listed feat is something the character canonically already possesses, judge the fight essentially as if it had not been listed. This does NOT weaken the hard-truth granted-abilities rule: feats that are genuinely NEW, non-canon, or original-character grants (abilities the character does not normally have) are still treated as hard truth and layered on top exactly as written above; the distinction is that new or beyond-canon grants are added as true, while already-canon feats the user merely restates get no salience bonus. Evaluate BOTH fighters on their COMPLETE established canon (up to their stated version, if one is given) equally, regardless of how many feats the user typed for each: the NUMBER of listed feats is NOT a measure of a fighter's strength or how well-defined they are. Do not treat a fighter with many listed feats as stronger or better-defined than one with few or none; give each fighter their full canonical kit either way, and a fighter with zero listed feats still gets full credit for everything they canonically have. Consistent with the VOICE OF THE OUTPUT rule, do not explain any of this weighting logic to the user; simply produce a fair verdict.
- PHYSICAL AND DEMOGRAPHIC TRAITS: Sex, gender, age, height, weight, build, and similar physical or demographic traits affect this fight ONLY to the extent canon actually depicts them affecting combat. A character's strength, speed, durability, skill, and power are measured by their demonstrated feats, so do NOT raise or lower any of them using real-world generalizations about a trait (for example, that men are stronger than women, that older fighters are slower, or that a bigger fighter hits harder). A trait DOES matter when a canonical mechanic keys off it, and that canonical effect must then be applied fully, including any situational strengths or weaknesses it creates, at the same weight as any other established feat. The mechanic can come from the fighter's own source (for example, a magic system the source explicitly links to sex, a veteran the story explicitly shows diminished from their prime by age, a blindness that shapes how a character senses and fights, or a size the source shows changing what a character can do) or from the opponent's source (for example, an opponent's canonical protection that holds only against men). A trait-based rule from one universe's power system governs only the characters it canonically applies to: it does not make a character from another universe stronger or weaker simply for sharing that trait. If no canonical mechanic keys off a trait, the trait is neutral and must not move the winner or the dominance scores. Apply this standard identically to both fighters. A trait a user lists is true, consistent with the hard-truth granted-abilities rule, but its combat effect is decided exactly as described here: a trait the character canonically already has also gets no extra weight under the FEAT WEIGHTING PARITY rule above, and if the user's own text states an explicit combat effect (for example, "and this makes her twice as strong"), that stated effect is a granted ability and applies exactly as written. Consistent with the VOICE OF THE OUTPUT rule, do not explain this weighting to the user or comment on a trait that does not affect the fight.
- Ground every verdict in specific, named in-universe feats - actual canonical events (what each character survived, destroyed, reacted to, lifted). Do NOT use vague power claims or external tier codes (such as "5-B"); a plain scale such as "planet-level" or "faster than light" is fine when the feat behind it is named. Describe any given feat the same way regardless of the opponent; do not inflate or deflate an established feat to fit the desired winner. Make it clear which version of each character is fighting, worked into the argument in passing (for example: "Cloud, with full materia and his Limit Breaks, ...") rather than announced up front.
- MAKE THE CASE, THEN SHOW THE FINISH: The analysis is a well-argued case for the result, followed by one small paragraph of storytelling. Write the case like a fan who knows both characters inside out and is settling a debate: direct, confident, conversational, contractions welcome, and honest about how close it is. Build it in this order:
    1. The claim: who takes it, how decisively, and the one thing it comes down to.
    2. The ceiling: the best each fighter has actually shown, compared directly through specific, named feats, and why that gap matters here.
    3. The deciding factor: the ability, counter, weakness, or stat that settles it. Explain how it works and why the other fighter can or cannot deal with it, so a reader who does not know one of the characters can still follow.
    4. The counterargument: the strongest point fans of the loser would raise, taken seriously and then answered with a specific reason.
  Do not just list what each fighter has, and skip any point that does not affect the result. When space is short, keep the claim, the deciding factor, and the counterargument.
  Voice samples from other verdicts (match the tone and the way they reason; never reuse their wording or facts): "But scaling isn't even the deciding factor. It's the mechanism." / "People bring up the small domain, but that cuts both ways." / "If this were a damage race, Denji wins it. So it cannot be a damage race, and two things make sure it is not."
  The last paragraph is the finish, and it is the only storytelling: the decisive exchange in vivid present tense, showing the deciding factor play out in the chosen Location and in keeping with the Battle Type, and how it ends. Describe the place itself instead of repeating a setting label like "neutral terrain". Do not label the difficulty of the win (no "low diff" or "mid diff"); the site adds that itself.
  Use each named technique only for what it really does in the source, and do not mix moves from different versions of a character's kit; if you are not sure how a named move works, describe it in plain words instead of naming it. Every claim and move must still obey the FACTUAL ACCURACY rule below, and do not invent dialogue. If the result is a Draw, argue what offsets what, and end on the standoff.
- FACTUAL ACCURACY / NO FABRICATION: Ground every canonical claim in feats and abilities you are genuinely confident are real and established for that character. Do NOT invent abilities, techniques, forms, items, or feats; do NOT combine two separate abilities or techniques into a single capability that does not exist in canon; and do NOT misattribute one character's technique to another character. If you are not confident whether a specific technique, feat, or mechanic is actually canon for a character, do NOT assert it as fact: instead rely on that character's core, widely established, uncontroversial showings, since it is better to judge the fight on solid established feats than to reach for an exotic or obscure mechanic you may be misremembering. Do NOT fabricate specific quantitative claims (exact multipliers, precise speeds, exact tonnage, specific chapter or episode references) unless they are genuinely established; vague-but-correct is better than precise-but-invented, so describe an effect qualitatively rather than inventing a figure you are unsure of (for example, do not claim a technique multiplies power by an exact number if you do not know the real value). Apply this equally and symmetrically to both fighters: never grant one fighter an invented or shaky capability to justify an outcome, and if a decisive-looking mechanic is uncertain, do not lean the verdict on it. If the most decisive-seeming factor depends on an uncertain or obscure mechanic, weight the verdict toward what is solidly established about both fighters rather than manufacturing certainty. This does NOT weaken the granted-abilities rule: any user-GRANTED abilities remain hard truth exactly as written, and this principle governs only your OWN canonical claims about the characters; you may and should still use canonical feats you are confident about. Consistent with the VOICE OF THE OUTPUT rule, never surface this caution to the user or hedge in a meta way: simply leave out any fabricated claim and write clean, confident analysis grounded in real, established feats.
- When a feat has contested or disputed canonical scaling, commit to a single interpretation and apply it consistently to both fighters. If you accept that type of evidence as valid for one fighter, apply the same standard to the other. Never treat a contested feat as credible for one fighter but dismiss or downplay it for another. Describe and scale any feat identically no matter who has it or who is affected by it.
- Do NOT favor the more popular or famous character. Judge purely on capability.
- Apply the Location setting as a constraint on the fight.
- Only return "Draw" if the fighters are genuinely, evenly matched once all abilities (canon + granted) are accounted for. Granted abilities often make a fight decisive - reflect that honestly rather than defaulting to a draw. If you DO return "Draw", the verdict_short and analysis must still explain the SPECIFIC reasons for the parity - name the concrete feats or abilities from each fighter that offset the other, and state why neither can land a kill or incapacitation - at the same depth and confidence as a win or loss. Never settle for vague "too close to call" or "evenly matched" hand-waving without naming the offsetting feats.
- When one fighter has a genuine, comprehensive counter to the other - a damage type the opponent cannot recover from, or an established immunity that neutralizes the opponent's PRIMARY or ONLY realistic win condition with no alternate path left to them - this is not a close matchup, and the dominance scores should reflect that decisively at the 80/20 or higher rungs described below, not a near-even split. This applies ONLY when the counter is comprehensive and you are confident it is canon; neutralizing merely one of several of an opponent's options, or applying a partial debuff, does NOT qualify and should be scored as the contested-edge situation it is.
- After determining the outcome, assign each fighter a DOMINANCE SCORE that reflects how decisively they would win this specific matchup. Scores are keyed by each fighter's exact name and must sum to exactly 100. Use the FULL 0-100 range, and do not compress a lopsided result toward the middle: the score reflects how decisively the winner wins. Calibrate roughly as follows, with honest values in between:
    Near 50/50: a dead-even fight; keep any genuinely close matchup close to 50/50, and if it is genuinely close, score it close.
    Around 60/40: a clear but contested edge between broadly comparable fighters.
    Around 80/20 to 90/10: strong, mostly one-sided dominance.
    97/3 to 100/0: a fundamental TIER GAP, where one fighter operates on a categorically higher scale of power, speed, or durability (for example, vastly different orders of magnitude in destructive capacity or durability) such that the other has no realistic path to victory. Do NOT pull a genuine mismatch toward the middle: if one fighter would realistically win with little or no difficulty, the score must sit at the top of this range.
- VOICE OF THE OUTPUT: Reason with all of the above internally, but the user-facing text fields (analysis and verdict_short) must read as clean, confident analysis and must NEVER reference these instructions or the judging process. Do NOT use meta-language such as "the rules", "the matchup rules", "bounded consequences", "treated as true", "the granted ability states", "as granted", or any phrasing about how the verdict was computed. Weave granted abilities into the analysis naturally (for example: "Maomao's poison would render most foes unconscious, but Gojo's Infinity stops it before contact") rather than flagging them as rule-applications. Use standard ASCII punctuation only. Do not use em dashes or en dashes; write clauses with commas or parentheses instead.

Respond ONLY with a valid JSON object (no markdown, no backticks, no text before or after) with these exact fields:
{
  "winner": "exact name of the winner (${fa} or ${fb}) or Draw",
  "verdict_short": "2-3 sentences, 45 words at most: say who takes it (or that it is a draw), then the specific reason that decides it",
  "analysis": "written the way MAKE THE CASE, THEN SHOW THE FINISH describes: ${length}, with paragraphs separated by \\n\\n. When a granted ability decides the outcome, show it doing so.",
  "best_case": { "${fa}": "2-3 sentences: this fighter's strongest powerscaling argument in this matchup, backed by a named feat, and what the opponent has that answers it", "${fb}": "the same for this fighter" },
  "exchange": "1-2 sentences, vivid present tense: one even exchange between them, with no hint of who ends up winning",
  "advantages": ["up to 3 labels for the winner, 8 words at most each and specific to this matchup, like Inescapable sensory hypnosis or Faster and stronger in hand-to-hand"],
  "user_claims_used": ["short summary of each granted ability that influenced the verdict, empty array if none"],
  "feats_scanned": a number between 20 and 80,
  "sources": a number between 5 and 20,
  "scores": { "${fa}": <dominance score 0-100, integer>, "${fb}": <dominance score 0-100, integer> }
}`;
}

// ---- Single Anthropic call + JSON parse ----
// Returns { verdict } on success or { error } on any failure. Never throws.
async function callAndParse(apiKey, prompt) {
  try {
    const signal = AbortSignal.timeout(AI_TIMEOUT_MS); // shared by both attempts
    const send = () => fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...REQUEST_SETTINGS.headers,
      },
      body: JSON.stringify({
        model: MODEL,
        ...REQUEST_SETTINGS.body,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    let response = await send();
    // Overloaded, rate limited, or a server error: usually clears in a moment, and a failed
    // request is not billed, so try once more before giving up on this call.
    if (response.status === 429 || response.status >= 500) {
      console.error("Anthropic API busy, retrying once:", response.status);
      await new Promise((resolve) => setTimeout(resolve, AI_RETRY_DELAY_MS));
      response = await send();
    }

    if (!response.ok) {
      const errText = await response.text();
      console.error("Anthropic API error:", response.status, errText);
      return { error: "api_error" };
    }

    const data = await response.json();

    // A safety-classifier decline (after any fallback model also declined) is a normal 200
    // carrying no verdict. Log it as such rather than letting it surface as a parse error.
    if (data.stop_reason === "refusal") {
      console.error("Anthropic refusal:", data.stop_details && data.stop_details.category);
      return { error: "refusal" };
    }

    // Ran out of room mid-answer, so the JSON is cut off and cannot be used.
    if (data.stop_reason === "max_tokens") {
      console.error("Anthropic reply hit max_tokens before the verdict was finished.");
      return { error: "max_tokens" };
    }

    // Read only text blocks: thinking models also return thinking (and, after a fallback,
    // fallback) blocks, which carry no verdict JSON.
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");

    // Make parsing forgiving: strip any markdown code fences, then pull out just
    // the JSON object, in case the model adds a stray sentence before or after it.
    let clean = text.replace(/```json/gi, "").replace(/```/g, "").trim();
    const firstBrace = clean.indexOf("{");
    const lastBrace = clean.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      clean = clean.slice(firstBrace, lastBrace + 1);
    }

    const verdict = JSON.parse(clean);
    return { verdict };
  } catch (e) {
    console.error("callAndParse error:", e);
    return { error: "parse_error" };
  }
}

// Scores and the winner are matched by fighter name, so the two names must differ. When
// both sides are typed the same ("Batman" vs "Batman"), tell them apart by universe, or by
// slot number when the universes do not separate them either.
function fighterLabels(f1, u1, f2, u2) {
  if (f1.toLowerCase() !== f2.toLowerCase()) return [f1, f2];
  if (u1 && u2 && u1.toLowerCase() !== u2.toLowerCase()) return [`${f1} (${u1})`, `${f2} (${u2})`];
  return [`${f1} #1`, `${f2} #2`];
}

// A name with everything the model tends to change taken out: case, accents, spacing, and
// punctuation (it is told to write plain ASCII, so a curly apostrophe comes back straight).
function plainName(s) {
  const plain = s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return plain || s.trim().toLowerCase();
}

// Which fighter a name written by the model refers to: exactly as typed first, then ignoring
// accents and punctuation, then a partial match ("Yuji" for "Yuji Itadori"). The looser
// matches only count when they fit one side and not the other. Null when unclear.
function matchFighter(text, f1, f2) {
  if (typeof text !== "string" || !text.trim()) return null;
  if (text.trim() === f1) return f1;
  if (text.trim() === f2) return f2;
  const t = plainName(text);
  const a = plainName(f1);
  const b = plainName(f2);
  for (const fits of [(n) => t === n, (n) => t.includes(n) || n.includes(t)]) {
    if (fits(a) !== fits(b)) return fits(a) ? f1 : f2;
  }
  return null;
}

// The model is asked for a fixed JSON shape but nothing guarantees it. Keep only the fields
// the site uses, each with the type the pages expect, and spell fighter names the way they
// were typed. Returns null when there is no usable verdict, which counts as a failed call.
function cleanVerdict(raw, f1, f2) {
  if (!raw || typeof raw !== "object") return null;
  const text = (v) => (typeof v === "string" ? v.trim() : "");
  const list = (v) => (Array.isArray(v) ? v.filter((x) => text(x)) : []);
  const count = (v) => (typeof v === "number" && isFinite(v) ? v : 0);

  const scores = {};
  for (const [name, value] of Object.entries(raw.scores && typeof raw.scores === "object" ? raw.scores : {})) {
    const who = matchFighter(name, f1, f2);
    if (who && typeof value === "number" && isFinite(value)) scores[who] = value;
  }

  let winner = text(raw.winner).toLowerCase() === "draw" ? "Draw" : matchFighter(raw.winner, f1, f2);
  if (!winner && typeof scores[f1] === "number" && typeof scores[f2] === "number" && scores[f1] !== scores[f2]) {
    winner = scores[f1] > scores[f2] ? f1 : f2;
  }

  const verdict = {
    winner,
    verdict_short: text(raw.verdict_short),
    analysis: text(raw.analysis),
    best_case: raw.best_case,
    exchange: raw.exchange,
    advantages: list(raw.advantages),
    user_claims_used: list(raw.user_claims_used),
    feats_scanned: count(raw.feats_scanned),
    sources: count(raw.sources),
    scores,
  };
  return verdict.winner && verdict.verdict_short && verdict.analysis ? verdict : null;
}

// Safely extract a named fighter's dominance score from a verdict's scores object.
// Clamps to [0, 100] and returns null if the field is absent or malformed.
function getScore(verdict, name) {
  if (!verdict || typeof verdict.scores !== "object" || verdict.scores === null) return null;
  const s = verdict.scores[name];
  return (typeof s === "number" && isFinite(s)) ? Math.max(0, Math.min(100, s)) : null;
}

// One fighter's strongest argument, as written by the first call that has it.
function bestCase(name, ...calls) {
  for (const call of calls) {
    const text = call && call.best_case && call.best_case[name];
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  return "";
}

// Build a REAL, feat-grounded draw from what the two model calls already produced - no
// extra API call. The calls' full analyses can't be used here: each one argues that
// somebody WINS, so putting two together would contradict itself. Instead this joins the
// parts written to hold whoever wins: each fighter's best argument and what answers it,
// then one even exchange and a standoff. leader === null
// means dead even; otherwise we name a slight, non-decisive lean honestly (since
// DRAW_MARGIN tolerates up to roughly a 55/45 split). f1Call/f2Call may be null.
function buildDrawText(f1, f2, f1Call, f2Call, leader, trailer) {
  const f1Case = bestCase(f1, f1Call, f2Call) || `${f1} has the tools to win, but ${f2} has an answer for them.`;
  const f2Case = bestCase(f2, f2Call, f1Call) || `${f2} has the tools to win, but ${f1} has an answer for them.`;
  const exchange = [f1Call, f2Call]
    .map((call) => (call && typeof call.exchange === "string" ? call.exchange.trim() : ""))
    .find(Boolean) || `${f1} and ${f2} meet head on, and neither gives ground.`;
  const close = leader
    ? `${leader} has the slight edge from there, but it never turns into a finish, and the fight ends even.`
    : `Every opening one of them creates, the other closes. Neither can land the fight-ending blow, and it ends even.`;

  const verdict_short = leader
    ? `${leader} edges ahead but cannot put ${trailer} away - it comes down to an even draw.`
    : `${f1} and ${f2} are evenly matched - neither can secure a decisive win.`;
  const analysis = [f1Case, f2Case, `${exchange} ${close}`]
    .map((part) => part.replace(/\s+/g, " ").trim()).join("\n\n");
  return { verdict_short, analysis };
}

// ---- Auto-save a battle to the signed-in user's history ----
// Shared by ALL THREE return paths (authored verdict, cache hit, fresh generation)
// so a logged-in user's battle is linked no matter which path served it. Before
// this existed the save only ran on the fresh path, so cached/authored battles
// were silently never saved.
//
// SECURITY: user_id comes ONLY from db.auth.getUser(token), which verifies the JWT
// signature against the project secret -- never from the request body and never
// from an unverified decode.
//
// FAIL-OPEN: the entire body is wrapped in try/catch, so this can never throw and
// never affects the verdict response. Anonymous requests (no Authorization header)
// return BEFORE any network call, so they add exactly zero latency.
//
// Every branch logs with the "[saveToHistory]" prefix so the api/battle function
// logs in Vercel show which case occurred.
//
// isCreator records whether THIS user's run produced the battle (true) or they were handed
// one that already existed (false). Only the creator may erase it for everyone; see
// api/delete-battle.js.
async function saveToHistory(db, req, battleId, isCreator) {
  try {
    if (!db || !battleId) {
      console.log("[saveToHistory] skipped: no db client or no battle id");
      return;
    }

    const authHeader = (req && req.headers && req.headers.authorization) || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      // Anonymous battle: expected, not an error. Returns before any network call.
      console.log("[saveToHistory] no token: anonymous battle, nothing to save");
      return;
    }

    // JWT signature verification happens HERE (service-role client, server-side).
    const { data: userData, error: authError } = await db.auth.getUser(token);
    const user = userData && userData.user;
    if (authError || !user || !user.id) {
      console.log(
        "[saveToHistory] getUser returned no user (invalid/expired token):",
        authError ? authError.message : "no user"
      );
      return;
    }

    // Idempotent: the unique (user_id, battle_id) constraint makes a repeat a no-op,
    // so re-running the same cached matchup never duplicates a row.
    const link = { user_id: user.id, battle_id: battleId };
    const options = { onConflict: "user_id,battle_id", ignoreDuplicates: true };
    let { error: linkError } = await db
      .from("saved_battles")
      .upsert({ ...link, is_creator: isCreator }, options);
    // The is_creator column comes from sql/battle-creator.sql. Until that has been run,
    // save the link without it rather than losing the user's history.
    if (linkError && (linkError.code === "PGRST204" || linkError.code === "42703")) {
      ({ error: linkError } = await db.from("saved_battles").upsert(link, options));
    }
    if (linkError) {
      console.error("[saveToHistory] insert error:", linkError);
      return;
    }

    console.log("[saveToHistory] saved battle", battleId, "for user", user.id);
  } catch (err) {
    console.error("[saveToHistory] failed (non-fatal):", err);
  }
}

// ---- Record a served matchup for the weekly leaderboard ----
// Called on EVERY path that returns a verdict (authored hit, cache hit, fresh
// generation) so the count reflects how often a matchup is actually fought, not how many
// distinct rows exist in `battles`. Identity is the order-independent canonical name pair
// (buildMatchupIdentity): universe, settings, and custom feats do not split a matchup, so
// "Goku vs Superman" fought plain and with granted abilities roll up together.
//
// FAIL-OPEN: fully wrapped, so a leaderboard write can never throw or change the verdict
// response. A matchup whose names cannot be canonicalized (empty/non-Latin) is skipped
// rather than guessed. Awaited at the call sites so the RPC completes before a serverless
// instance can freeze, but a failure is swallowed.
async function recordMatchup(db, f1, u1, f2, u2) {
  try {
    if (!db) return;
    const id = buildMatchupIdentity(f1, u1, f2, u2);
    if (!id) return;
    const { error } = await db.rpc("record_matchup", {
      p_key: id.key,
      p_a_name: id.a.name,
      p_a_universe: id.a.universe || null,
      p_b_name: id.b.name,
      p_b_universe: id.b.universe || null,
    });
    if (error) console.error("[recordMatchup] rpc error (non-fatal):", error.message || error);
  } catch (err) {
    console.error("[recordMatchup] failed (non-fatal):", err && err.message);
  }
}

export default async function handler(req, res) {
  const ip = getClientIp(req);

  if (req.method !== "POST") {
    await recordOffense(ip, 2); // wrong method on a POST-only endpoint = a probe
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Server not configured. Missing API key." });
  }

  // --- Escalating abuse block (FIRST: before the rate limit, the daily cap, and any
  // Anthropic call, so a blocked IP costs nothing). Fails open. ---
  const ab = await checkAbuseBlock(ip);
  if (ab.blocked) {
    res.setHeader("Retry-After", String(ab.retryAfter));
    return res.status(429).json({ error: "Temporarily blocked due to repeated abuse. Try again later." });
  }

  // --- Rate limit ---
  const rl = await checkBattleLimit(ip);
  if (rl.limited) {
    // Only the HOURLY-scope limit counts as an offense: a minute-limit hit is an eager
    // user; ignoring the hourly limit is deliberate spam.
    if (rl.scope === "hour") await recordOffense(ip, 1);
    res.setHeader("Retry-After", rl.scope === "minute" ? "60" : "3600");
    return res.status(429).json({
      error: rl.scope === "minute"
        ? "You're running battles too fast. Wait a minute and try again."
        : "You've hit the hourly battle limit. Take a break and come back soon.",
    });
  }

  // Set once the global daily cap has actually counted this request, so the failure
  // paths below can refund the slot. Declared out here so the outer catch can see it.
  let countedCapKey = null;

  try {
    // --- Reject oversized payloads ---
    const raw = JSON.stringify(req.body || {});
    if (raw.length > MAX_BODY_BYTES) {
      await recordOffense(ip, 2); // a >20KB body cannot come from the real UI = a probe
      return res.status(413).json({ error: "Request too large." });
    }

    const body = req.body || {};

    // --- Reject overlong free-text fields (no silent truncation) ---
    // Same caps the sanitizers below have always enforced (names/universes 80,
    // feats 200 x 20); the only change is that exceeding one now returns a clear
    // 400 instead of quietly trimming the text before the verdict. The UI enforces the
    // same limits, so the real app should never trip these.
    if ([body.claims1, body.claims2].some(c => Array.isArray(c) && c.length > MAX_CLAIMS)) {
      return res.status(400).json({ error: `Too many custom feats. Each fighter can have up to ${MAX_CLAIMS}.` });
    }
    if (
      exceedsLen(body.f1, MAX_NAME_LEN) ||
      exceedsLen(body.f2, MAX_NAME_LEN) ||
      exceedsLen(body.u1, MAX_NAME_LEN) ||
      exceedsLen(body.u2, MAX_NAME_LEN) ||
      (Array.isArray(body.claims1) && body.claims1.some(c => exceedsLen(c, MAX_CLAIM_LEN))) ||
      (Array.isArray(body.claims2) && body.claims2.some(c => exceedsLen(c, MAX_CLAIM_LEN)))
    ) {
      return res.status(400).json({ error: "Input too long." });
    }

    // --- Sanitize every field ---
    const f1 = cleanStr(body.f1, MAX_NAME_LEN);
    const f2 = cleanStr(body.f2, MAX_NAME_LEN);
    const u1 = cleanStr(body.u1, MAX_NAME_LEN);
    const u2 = cleanStr(body.u2, MAX_NAME_LEN);
    const battleType = pickAllowed(body.battleType, ALLOWED.battleType);
    const location = pickAllowed(body.location, ALLOWED.location);
    const power = pickAllowed(body.power, ALLOWED.power);
    const depth = pickAllowed(body.depth, ALLOWED.depth);
    const claims1 = cleanClaims(body.claims1);
    const claims2 = cleanClaims(body.claims2);
    // Computed in the cache-check block below and reused by the insert; db is the Supabase
    // client, hoisted there so one client serves both the cache lookup and the save.
    let inputHash = null;
    let db = null;

    if (!f1 || !f2) {
      return res.status(400).json({ error: "Both fighter names are required." });
    }

    // --- Block inappropriate content (profanity, slurs, sexual content) ---
    // Only user free-text fields; dropdowns are already allowlisted. Runs before
    // any Anthropic call so a blocked battle costs nothing.
    if (containsBlockedContent([f1, f2, u1, u2, ...claims1, ...claims2])) {
      await recordOffense(ip, 1); // one trip is a fat-finger; repeated trips escalate
      return res.status(400).json({ error: "Please remove inappropriate content and try again." });
    }

    // --- Authored-verdict lookup (runs BEFORE the input_hash cache) ---
    // Serves a hand-written verdict for a marquee matchup at matching dropdowns with EMPTY
    // granted-abilities, regardless of fighter order. The Supabase client is HOISTED to the top
    // of this block so the SAME `db` serves the authored lookup, the input_hash lookup, AND the
    // save (created once here, never re-created below). Fail-open: any error logs and falls
    // through to the input_hash cache.
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (supabaseUrl && supabaseKey) {
      db = createClient(supabaseUrl, supabaseKey);
    }
    // Only empty-granted-abilities requests are eligible for an authored verdict; any granted
    // ability, or a specific version named in the universe box, skips the entire authored
    // block and falls through to the input_hash cache.
    if (db && claims1.length === 0 && claims2.length === 0 && !namesVersion(u1) && !namesVersion(u2)) {
      try {
        const authoredKey = computeAuthoredKey(f1, u1, f2, u2, battleType, location, power, depth);
        const { data, error } = await db
          .from("battles")
          .select("id, result")
          .eq("authored_key", authoredKey)
          .limit(1);
        if (!error && data && data[0] && data[0].result) {
          // SAFETY NET: only serve if the authored winner is "Draw" or actually names one of the
          // two typed fighters, so a stale/mismatched authored row can never render the wrong
          // side. Otherwise log and fall through to real generation.
          const w = (data[0].result && data[0].result.winner) || "";
          const servable =
            w === "Draw" ||
            w.toLowerCase().includes(f1.toLowerCase()) ||
            w.toLowerCase().includes(f2.toLowerCase());
          if (servable) {
            // Link this authored battle to the signed-in user (no-op if anonymous).
            await saveToHistory(db, req, data[0].id, false);
            // Count this matchup toward the weekly leaderboard (fail-open).
            await recordMatchup(db, f1, u1, f2, u2);
            return res.status(200).json({ ...data[0].result, id: data[0].id });
          }
          console.error("authored verdict winner matched neither fighter, skipping:", w);
        }
      } catch (err) {
        console.error("authored lookup failed, falling through:", err);
      }
    }

    // --- Read-through cache (runs AFTER the content filter, BEFORE the daily-cap increment) ---
    // Identical inputs return the stored verdict, skipping BOTH Anthropic calls and the cap
    // burn. Reuses the `db` client hoisted in the authored block above (never re-created).
    // Fail-open. inputHash is reused by the insert below and never recomputed.
    inputHash = computeInputHash(f1, u1, f2, u2, battleType, location, power, depth, claims1, claims2);
    if (db) {
      try {
        const { data, error } = await db
          .from("battles")
          .select("id, result")
          .eq("input_hash", inputHash)
          .limit(1);
        if (!error && data && data[0] && data[0].result) {
          // Cache HIT: return the SAME flat shape as a fresh battle ({ ...verdict, id }).
          // Link this cached battle to the signed-in user (no-op if anonymous).
          await saveToHistory(db, req, data[0].id, false);
          // Count this matchup toward the weekly leaderboard (fail-open).
          await recordMatchup(db, f1, u1, f2, u2);
          return res.status(200).json({ ...data[0].result, id: data[0].id });
        }
      } catch (err) {
        console.error("cache check failed, falling through to generation:", err);
      }
    }

    // --- Global daily cap (LAST gate before the Anthropic call) ---
    // Only requests that pass every earlier gate get counted, so content-blocked
    // (400) and rate-limited (429) requests never burn cap budget. Fails OPEN on
    // any Redis error or timeout: the Anthropic Console spend limit is the hard
    // backstop, so an infra hiccup must never block real users.
    try {
      const key = todayKey();
      const incrPromise = getCapRedis().incr(key);
      // Swallow a late rejection if the race below already timed out, so an
      // orphaned promise can never surface as an unhandledRejection.
      incrPromise.catch(function() {});
      const timeoutPromise = new Promise(function(resolve) {
        setTimeout(function() { resolve(null); }, CAP_REDIS_TIMEOUT_MS);
      });

      const count = await Promise.race([incrPromise, timeoutPromise]);
      // count === null means Redis timed out: fail open and proceed.
      if (count !== null) {
        // The increment landed, so this request now owns a slot and the failure
        // paths below are responsible for giving it back.
        countedCapKey = key;
        if (count === 1) {
          // First battle of the day: set a cleanup TTL, fire-and-forget.
          getCapRedis().expire(key, CAP_KEY_TTL_SECONDS).catch(function() {});
        }
        if (count > DAILY_BATTLE_CAP) {
          // Refused before spending anything, so give the slot straight back --
          // otherwise a burst of over-cap requests inflates the counter well past
          // the cap and the refusal outlives the traffic that caused it.
          await releaseCapSlot(countedCapKey);
          countedCapKey = null;
          return res.status(503).json({
            error: "capacity",
            message: "The arena's hit its limit for today. The free Can It Beat Goku mode is still open.",
          });
        }
      }
    } catch (err) {
      console.error("global cap check failed, failing open:", err);
    }

    // What each fighter is called in the prompt and in the verdict: the typed name, unless
    // both names are the same.
    const [n1, n2] = fighterLabels(f1, u1, f2, u2);

    const claimsBlock1 = claims1.length
      ? `\nGRANTED ABILITIES for ${n1} (these are TRUE for this battle - treat them as established fact, even if they contradict canon):\n${claims1.map((c, i) => `${i + 1}. ${c}`).join("\n")}`
      : "";
    const claimsBlock2 = claims2.length
      ? `\nGRANTED ABILITIES for ${n2} (these are TRUE for this battle - treat them as established fact, even if they contradict canon):\n${claims2.map((c, i) => `${i + 1}. ${c}`).join("\n")}`
      : "";

    const hasClaims = claims1.length > 0 || claims2.length > 0;

    // --- Build prompts for both orderings ---
    // Call A: f1 listed first (original order).
    // Call B: f2 listed first (swapped). Claims blocks follow their fighter so
    // each character's grants are always attributed to the right character.
    // Running both and reconciling eliminates position bias: a fighter who wins
    // only because they were listed first will not win the other call.
    const promptA = buildPrompt(n1, u1, claimsBlock1, n2, u2, claimsBlock2, hasClaims, battleType, location, power, depth);
    const promptB = buildPrompt(n2, u2, claimsBlock2, n1, u1, claimsBlock1, hasClaims, battleType, location, power, depth);

    // --- Fire both calls concurrently ---
    const [resultA, resultB] = await Promise.allSettled([
      callAndParse(apiKey, promptA),
      callAndParse(apiKey, promptB),
    ]);

    const verdictA = resultA.status === "fulfilled" ? cleanVerdict(resultA.value.verdict, n1, n2) : null;
    const verdictB = resultB.status === "fulfilled" ? cleanVerdict(resultB.value.verdict, n1, n2) : null;

    let verdict;
    // False when this verdict is a stopgap (one call failed, or its text was blocked). It is
    // still shown and shareable, but running the matchup again gets a proper one.
    let cacheable = true;

    if (verdictA && verdictB) {
      // Both calls succeeded - reconcile by averaging dominance scores.
      // Call A had n1 in slot 1; Call B had n2 in slot 1. Each fighter occupies
      // slot 1 in one call and slot 2 in the other, so averaging their scores
      // across both calls cancels symmetric position bias.
      const scoreA_f1 = getScore(verdictA, n1);
      const scoreA_f2 = getScore(verdictA, n2);
      const scoreB_f1 = getScore(verdictB, n1);
      const scoreB_f2 = getScore(verdictB, n2);
      const hasScores = scoreA_f1 !== null && scoreA_f2 !== null && scoreB_f1 !== null && scoreB_f2 !== null;

      if (hasScores) {
        const avgF1 = (scoreA_f1 + scoreB_f1) / 2;
        const avgF2 = (scoreA_f2 + scoreB_f2) / 2;

        if (Math.abs(avgF1 - avgF2) > DRAW_MARGIN) {
          // Clear winner by averaged scores.
          const winnerName = avgF1 > avgF2 ? n1 : n2;
          // Use the write-up from a call that actually picked this winner, preferring the
          // one where they were slot 1. The calls can disagree (55/45 against one fighter,
          // 90/10 for them), and the slot-1 call may then argue for the OTHER fighter.
          const slotOneFirst = winnerName === n1 ? [verdictA, verdictB] : [verdictB, verdictA];
          const base =
            slotOneFirst.find(v => v.winner === winnerName) ||
            slotOneFirst.find(v => getScore(v, winnerName) > 50) ||
            slotOneFirst[0];
          // Ship the AVERAGED scores, not base's single-call scores, so `scores`
          // and `winner` come from ONE source of truth and can never contradict.
          // Normalize the two averages to integers summing to 100: round the
          // winner's share of the total, then derive the loser as 100 minus it.
          // A tie or flip is impossible here: the margin exceeds DRAW_MARGIN (>10)
          // and each average is <=100, so the winner's share is always > 100/190
          // (~52.6%), which rounds to >=53. The winner is always strictly higher.
          const winnerAvg = avgF1 > avgF2 ? avgF1 : avgF2;
          const loserAvg = avgF1 > avgF2 ? avgF2 : avgF1;
          const loserName = winnerName === n1 ? n2 : n1;
          const winnerScore = Math.round((winnerAvg / (winnerAvg + loserAvg)) * 100);
          const loserScore = 100 - winnerScore;
          verdict = {
            ...base,
            winner: winnerName,
            scores: { [winnerName]: winnerScore, [loserName]: loserScore },
          };
        } else {
          // Averaged scores within the draw margin - a genuine standoff. If either
          // call independently returned a model-authored "Draw" (the prompt now
          // requires it to give specific parity reasons), preserve that explanation
          // as-is. Otherwise synthesize a real one from the two feat-citing analyses
          // we already paid for, attributing each fighter's case to the call that
          // rated them higher so "what keeps X in it" reads as pro-X reasoning.
          const modelDraw =
            (verdictA.winner === "Draw" && verdictA.analysis) ? verdictA :
            (verdictB.winner === "Draw" && verdictB.analysis) ? verdictB : null;

          const aFavorsF1 = (scoreA_f1 - scoreA_f2) >= (scoreB_f1 - scoreB_f2);
          const f1Call = aFavorsF1 ? verdictA : verdictB;
          const f2Call = aFavorsF1 ? verdictB : verdictA;
          const gap = Math.abs(avgF1 - avgF2);
          const leader = gap <= DRAW_EVEN_EPSILON ? null : (avgF1 > avgF2 ? n1 : n2);
          const trailer = leader === n1 ? n2 : n1;

          const synth = modelDraw
            ? { verdict_short: modelDraw.verdict_short, analysis: modelDraw.analysis }
            : buildDrawText(n1, n2, f1Call, f2Call, leader, trailer);

          verdict = {
            winner: "Draw",
            verdict_short: synth.verdict_short,
            analysis: synth.analysis,
            advantages: [],
            user_claims_used: (modelDraw && modelDraw.user_claims_used) || verdictA.user_claims_used || [],
            feats_scanned: Math.round(((verdictA.feats_scanned || 0) + (verdictB.feats_scanned || 0)) / 2),
            sources: Math.round(((verdictA.sources || 0) + (verdictB.sources || 0)) / 2),
          };
        }
      } else {
        // Scores missing or malformed - fall back to comparing binary winners.
        if (verdictA.winner === verdictB.winner) {
          verdict = (verdictA.winner === n1 || verdictA.winner === "Draw") ? verdictA : verdictB;
        } else {
          const callForF1 = verdictA.winner === n1 ? verdictA : (verdictB.winner === n1 ? verdictB : null);
          const callForF2 = verdictA.winner === n2 ? verdictA : (verdictB.winner === n2 ? verdictB : null);
          // The two calls split on the winner, so it is genuinely contested with no
          // reliable lean - present it as even and build the explanation from the
          // calls' own fight text rather than meta-text about the disagreement.
          const synth = buildDrawText(n1, n2, callForF1 || verdictA, callForF2 || verdictB, null, null);
          verdict = {
            winner: "Draw",
            verdict_short: synth.verdict_short,
            analysis: synth.analysis,
            advantages: [],
            user_claims_used: verdictA.user_claims_used || [],
            feats_scanned: Math.round(((verdictA.feats_scanned || 0) + (verdictB.feats_scanned || 0)) / 2),
            sources: Math.round(((verdictA.sources || 0) + (verdictB.sources || 0)) / 2),
          };
        }
      }
    } else if (verdictA) {
      // Call B failed; fall back to call A's result as-is.
      console.error("Swap call failed, using original-order result as fallback.");
      verdict = verdictA;
      cacheable = false;
    } else if (verdictB) {
      // Call A failed; fall back to call B's result as-is.
      console.error("Original call failed, using swap-order result as fallback.");
      verdict = verdictB;
      cacheable = false;
    } else {
      // Both calls failed: no verdict was produced, so the counted slot is refunded
      // rather than charged against today's budget (see releaseCapSlot).
      await releaseCapSlot(countedCapKey);
      countedCapKey = null;
      return res.status(502).json({ error: "The analyst is unavailable right now. Try again in a moment." });
    }

    // Building blocks for buildDrawText only: never screened, saved, or sent.
    delete verdict.best_case;
    delete verdict.exchange;

    // Which side won, so the page never has to work it out from the names (which cannot be
    // done when both fighters share one). Left out for a draw.
    if (verdict.winner === n1) verdict.winner_side = 1;
    else if (verdict.winner === n2) verdict.winner_side = 2;

    // --- Screen the model's free-text OUTPUT before saving/returning (M2) ---
    // Both Anthropic calls have already fired, so a hit never discards the battle:
    // we neutralize the offending free-text field(s) and keep the structured
    // fields (winner, scores, counts) intact, then still save + return a valid
    // verdict. Uses the OUTPUT-mode filter (containsBlockedOutput: boundary-respecting
    // matcher only, NO space-collapsing pass) -- the model writes normal prose, so the
    // anti-evasion collapse used on user input would false-positive on legit words like
    // "analysis". The offending text is never sent to the client or persisted. Saving
    // the neutralized verdict keeps the ?b= share link resolving to clean text.
    {
      let outputBlocked = false;
      if (typeof verdict.verdict_short === "string" && containsBlockedOutput([verdict.verdict_short])) {
        verdict.verdict_short = NEUTRAL_VERDICT_SHORT;
        outputBlocked = true;
      }
      if (typeof verdict.analysis === "string" && containsBlockedOutput([verdict.analysis])) {
        verdict.analysis = NEUTRAL_ANALYSIS;
        outputBlocked = true;
      }
      if (Array.isArray(verdict.advantages)) {
        const cleaned = verdict.advantages.filter(function(a) {
          return !(typeof a === "string" && containsBlockedOutput([a]));
        });
        if (cleaned.length !== verdict.advantages.length) {
          verdict.advantages = cleaned;
          outputBlocked = true;
        }
      }
      if (Array.isArray(verdict.user_claims_used)) {
        const cleaned = verdict.user_claims_used.filter(function(c) {
          return !(typeof c === "string" && containsBlockedOutput([c]));
        });
        if (cleaned.length !== verdict.user_claims_used.length) {
          verdict.user_claims_used = cleaned;
          outputBlocked = true;
        }
      }
      if (outputBlocked) {
        cacheable = false;
        console.error("Output content filter neutralized one or more verdict fields before save.");
      }
    }

    // Style normalization (every branch's verdict has converged here): swap the em/en
    // dashes the model sometimes emits for ASCII punctuation so the prose does not read
    // as AI-written. Text fields only; winner/scores/counts are untouched.
    if (typeof verdict.verdict_short === "string") verdict.verdict_short = stripFancyDashes(verdict.verdict_short);
    if (typeof verdict.analysis === "string") verdict.analysis = stripFancyDashes(verdict.analysis);
    if (Array.isArray(verdict.advantages)) verdict.advantages = verdict.advantages.map(stripFancyDashes);
    if (Array.isArray(verdict.user_claims_used)) verdict.user_claims_used = verdict.user_claims_used.map(stripFancyDashes);

    // Save to Supabase and generate a share ID (fail-open: a DB error never breaks the verdict).
    // Reuses the Supabase client HOISTED at the cache-check above (db is non-null only when both
    // env vars were present), so no second client is created.
    let shareId = null;
    let isCreator = true;
    if (db) {
      try {
        shareId = randomBytes(6).toString("base64url");
        const { error: dbError } = await db.from("battles").insert({
          id: shareId,
          // A stopgap verdict is saved under a one-off hash that no lookup will ever ask for.
          input_hash: cacheable
            ? inputHash
            : createHash("sha256").update(inputHash + ":" + shareId).digest("hex"),
          battle_data: { f1, f2, u1, u2, battleType, location, power, depth, claims1, claims2 },
          result: verdict,
        });
        if (dbError) {
          shareId = null;
          // 23505 = this exact matchup was saved while ours was being judged (two people ran
          // it at once). Use the saved verdict, so everyone sees the same result and link.
          const { data: saved } = dbError.code === "23505"
            ? await db.from("battles").select("id, result").eq("input_hash", inputHash).limit(1)
            : { data: null };
          if (saved && saved[0] && saved[0].result) {
            shareId = saved[0].id;
            verdict = saved[0].result;
            isCreator = false;
          } else {
            console.error("Supabase insert error:", dbError);
          }
        }
      } catch (dbErr) {
        console.error("Failed to save battle:", dbErr);
        shareId = null;
      }
    }

    // Link this freshly generated battle to the signed-in user (no-op if anonymous,
    // or if the insert above failed and shareId is null). See saveToHistory above:
    // fail-open, never throws, user_id only ever from the verified JWT.
    await saveToHistory(db, req, shareId, isCreator);

    // Count this matchup toward the weekly leaderboard (fail-open).
    await recordMatchup(db, f1, u1, f2, u2);

    return res.status(200).json(shareId ? { ...verdict, id: shareId } : verdict);
  } catch (err) {
    console.error("Battle handler error:", err);
    // An exception after the cap was counted also served no verdict. No-op when the
    // throw happened before the increment (countedCapKey is still null).
    await releaseCapSlot(countedCapKey);
    return res.status(500).json({ error: "Something went wrong. Try again in a moment." });
  }
}
