// api/character-image.js
// Vercel Serverless Function - resolves a character's avatar image URL from Fandom
// and Wikipedia SERVER-SIDE. Doing this off the browser removes the whole class of
// CORS/redirect failures: servers ignore CORS, follow redirects automatically (so a
// renamed wiki slug like invincible -> amazon-invincible self-heals), and a wiki 404
// is just a 404 instead of being mislabeled as a CORS error. The resolution logic is
// moved nearly verbatim from BattleArena.jsx; only the transport changed.

import { getClientIp, checkReadLimit, checkAbuseBlock, recordOffense } from "./_rateLimit.js";
import { containsBlockedContent } from "./_contentFilter.js";

const FANDOM_MAP = {
  "persona": "megamitensei", "persona 3": "megamitensei", "persona 4": "megamitensei",
  "persona 5": "megamitensei", "shin megami tensei": "megamitensei", "smt": "megamitensei",
  "dragon ball": "dragonball", "dragon ball z": "dragonball", "dragon ball super": "dragonball", "dbz": "dragonball",
  "naruto": "naruto", "boruto": "naruto",
  "one piece": "onepiece", "bleach": "bleach",
  "jujutsu kaisen": "jujutsu-kaisen", "jjk": "jujutsu-kaisen",
  "my hero academia": "myheroacademia", "mha": "myheroacademia",
  "hunter x hunter": "hunterxhunter", "hxh": "hunterxhunter",
  "fullmetal alchemist": "fma", "fma": "fma",
  "attack on titan": "attackontitan", "aot": "attackontitan",
  "one punch man": "onepunchman", "opm": "onepunchman",
  "demon slayer": "kimetsu-no-yaiba", "kimetsu no yaiba": "kimetsu-no-yaiba",
  "tokyo ghoul": "tokyoghoul", "death note": "deathnote",
  "chainsaw man": "chainsaw-man", "spy x family": "spy-x-family",
  "fairy tail": "fairytail", "black clover": "blackclover",
  "hellsing": "hellsing", "berserk": "berserk", "vinland saga": "vinlandsaga",
  "marvel": "marvel", "mcu": "marvelcinematicuniverse", "marvel comics": "marvel",
  "dc": "dc", "dc comics": "dc", "dceu": "dcextendeduniverse",
  "the boys": "the-boys", "invincible": "amazon-invincible",
  "star wars": "starwars", "harry potter": "harrypotter",
  "lord of the rings": "lotr", "lotr": "lotr",
  "game of thrones": "gameofthrones", "got": "gameofthrones",
  "halo": "halo", "mass effect": "masseffect",
  "elden ring": "eldenring", "dark souls": "darksouls",
  "final fantasy": "finalfantasy", "kingdom hearts": "kingdomhearts",
  "pokemon": "pokemon", "pok\u00e9mon": "pokemon",
  "zelda": "zelda", "legend of zelda": "zelda",
  "mario": "mario", "super mario": "mario",
  "sonic": "sonic", "metal gear": "metalgear",
  "resident evil": "residentevil", "street fighter": "streetfighter",
  "tekken": "tekken", "mortal kombat": "mortalkombat",
  "smash bros": "supersmashbros", "super smash bros": "supersmashbros",
  "league of legends": "leagueoflegends", "lol": "leagueoflegends",
  "overwatch": "overwatch", "genshin impact": "genshin-impact",
  "honkai": "honkai-impact-3", "honkai star rail": "honkai-star-rail",
  "warcraft": "wowwiki", "world of warcraft": "wowwiki", "wow": "wowwiki",
  "minecraft": "minecraft", "fortnite": "fortnite",
  "rick and morty": "rickandmorty", "south park": "southpark",
  "the simpsons": "simpsons", "family guy": "familyguy",
  "spongebob": "spongebob",
  "avatar": "avatar", "avatar the last airbender": "avatar", "atla": "avatar", "korra": "avatar",
  "ben 10": "ben10", "adventure time": "adventuretime",
  "regular show": "regularshow", "steven universe": "steven-universe",
  "jojo's bizarre adventure": "jojo", "jojo": "jojo",
  "god of war": "godofwar", "devil may cry": "devilmaycry", "kirby": "kirby",
  "inuyasha": "inuyasha", "yu yu hakusho": "yuyuhakusho", "code geass": "codegeass",
  "evangelion": "evangelion", "sailor moon": "sailormoon", "solo leveling": "solo-leveling",
  "seven deadly sins": "nanatsu-no-taizai", "nanatsu no taizai": "nanatsu-no-taizai",
  "that time i got reincarnated as a slime": "tensura", "tensura": "tensura",
  "mob psycho 100": "mob-psycho-100", "mob psycho": "mob-psycho-100",
  "frieren": "frieren", "dandadan": "dandadan", "undertale": "undertale", "nier": "nier",
  "the witcher": "witcher", "witcher": "witcher", "castlevania": "castlevania",
  "assassin's creed": "assassinscreed", "mega man": "megaman",
  "transformers": "transformers", "kung fu panda": "kungfupanda",
  // The same series, the way Wikipedia writes them.
  "one-punch man": "onepunchman", "hunter × hunter": "hunterxhunter",
  "spy × family": "spy-x-family", "honkai: star rail": "honkai-star-rail",
};

const FANDOM_PAGE_SUFFIX = {
  "leagueoflegends": "/LoL",
};

// ---- Outbound request budget ----
//
// Resolving one portrait can fan out badly. The image-list fallback below used to
// fetch EVERY acceptable image on a page one at a time (a busy wiki page carries
// hundreds), inside a loop over 8 search results, inside two fetchFromFandom calls,
// followed by Wikipedia's 5-query x 5-result loop. None of those fetches had a
// timeout, so a single GET could issue hundreds of sequential requests and sit there
// until Vercel's wall clock killed the function. At 60 req/min/IP that is an easy way
// to burn function-duration and starve the instance -- a self-inflicted DoS that
// needs no malice, just an unlucky character name.
//
// Three bounds now apply together:
//   1. every outbound fetch gets FETCH_TIMEOUT_MS,
//   2. the fan-out loops are capped (candidates + search titles),
//   3. a wall-clock deadline is threaded through every call, so once the budget is
//      spent the whole resolution short-circuits and returns "no image found".
// A miss is already a normal, well-handled outcome (the UI draws a silhouette), so
// giving up early is strictly better than hanging.
const FETCH_TIMEOUT_MS = 3000;       // per outbound request
const OVERALL_BUDGET_MS = 8000;      // whole-resolution wall clock, under the function limit
const MAX_IMAGE_CANDIDATES = 8;      // image-list entries probed per page (was: unbounded)
const MAX_SEARCH_TITLES = 4;         // search results followed per wiki (was: 8)

// Hosts an image URL is allowed to come from. Fandom lets anyone create a wiki, and
// the HTML-scrape fallback returns whatever <img src> it finds on the page, so without
// this a hostile wiki could hand back a URL pointing at its own server -- which this
// site would then render in an <img>, sending every viewer's browser (and IP) there.
// Constraining the RESULT closes that regardless of what the page contains.
const ALLOWED_IMAGE_HOSTS = [
  "fandom.com",
  "nocookie.net",      // static.wikia.nocookie.net -- where Fandom actually serves images
  "wikia.com",         // legacy Fandom image host, still referenced by older pages
  "wikipedia.org",
  "wikimedia.org",     // upload.wikimedia.org -- where Wikipedia serves images
];

function isAllowedImageUrl(u) {
  if (typeof u !== "string" || !u) return false;
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOSTS.some(function (base) {
    return host === base || host.endsWith("." + base);
  });
}

// A resolution context: one wall-clock deadline shared by every fetch in the request.
function newBudget() {
  return { deadline: Date.now() + OVERALL_BUDGET_MS };
}

function budgetSpent(ctx) {
  return !ctx || Date.now() >= ctx.deadline;
}

// Single bounded fetch: honors the per-request timeout AND the overall deadline,
// whichever is sooner. Returns parsed JSON, or null on timeout/error/spent budget --
// every caller already treats null as "nothing found", so no error paths change.
async function fetchJson(url, ctx, headers) {
  if (budgetSpent(ctx)) return null;
  const remaining = ctx.deadline - Date.now();
  const timeout = Math.min(FETCH_TIMEOUT_MS, remaining);
  if (timeout <= 0) return null;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null; // abort, network error, or malformed JSON
  }
}

function cleanImageUrl(url) {
  let s = url.trim();
  if (s.includes("imgurl=")) {
    try {
      const parsed = new URL(s);
      const inner = parsed.searchParams.get("imgurl");
      if (inner) s = decodeURIComponent(inner);
    } catch (_) {
      const idx = s.indexOf("imgurl=");
      if (idx !== -1) {
        const after = s.slice(idx + 7);
        const end = after.indexOf("&");
        s = decodeURIComponent(end === -1 ? after : after.slice(0, end));
      }
    }
  }
  s = s.split("/revision/")[0];
  return s;
}

// Normalize a name or filename for loose matching: lowercase, then drop anything
// that is not a letter or digit (spaces, underscores, punctuation, extension dot).
function normalizeForMatch(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Wikis that show a character at every age tend to put the youngest first ("Kid Madara.png",
// "Naruto Part I.png"), which is not who anyone means by the name.
const CHILDHOOD = /(^|[\s_])(kid|child|young|part[\s_](1|i))(?=[\s_.]|$)/i;

// The infobox picture captioned with the very name asked for. "Darth Vader" leads to the
// page "Anakin Skywalker", where Vader is the second of three.
function captionedPicture(infoboxes, name) {
  let boxes;
  try { boxes = JSON.parse(infoboxes); } catch { return null; }
  const wanted = normalizeForMatch(name);
  const pictures = [];
  (function collect(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "image" && Array.isArray(node.data)) pictures.push(...node.data);
    else Object.values(node).forEach(collect);
  })(boxes);
  const hit = pictures.find((p) => p && p.url && wanted && normalizeForMatch(p.caption) === wanted);
  return hit ? cleanImageUrl(hit.url) : null;
}

async function fandomFileUrl(wikiName, fileName, ctx) {
  const data = await fetchJson(
    `https://${wikiName}.fandom.com/api.php?action=query&titles=File:${encodeURIComponent(fileName)}&prop=imageinfo&iiprop=url&format=json&origin=*`,
    ctx
  );
  const page = Object.values(data?.query?.pages || {})[0];
  return page?.imageinfo?.[0]?.url || null;
}

async function queryPortrait(wikiName, pageTitle, ctx) {
  const url = `https://${wikiName}.fandom.com/api.php?action=query&titles=${encodeURIComponent(pageTitle)}&redirects=1&prop=pageimages|pageprops&piprop=original|thumbnail|name&pithumbsize=400&ppprop=disambiguation|infoboxes&format=json&origin=*`;
  const data = await fetchJson(url, ctx);
  const page = Object.values(data?.query?.pages || {})[0];
  if (!page) return null;
  const props = page.pageprops || {};
  return {
    title: page.title,
    url: page.original?.source || page.thumbnail?.source || null,
    childhood: CHILDHOOD.test(page.pageimage || ""),
    isIndex: "disambiguation" in props,
    infoboxes: props.infoboxes,
  };
}

// On the comics wikis a bare name is an index of everyone who has used it, and PageImages
// picks any of them ("Thor" gives Eric Masterson). The page itself says who is meant: a main
// page, whose portrait is best, or at least a main picture. That main page can be one more
// index: "Thor" leads to "Thor Odinson", and that to "Thor Odinson (Earth-616)".
async function fetchIndexPagePicture(wikiName, pageTitle, ctx, hops = 2) {
  // The stored source. Asking for it through action=parse makes the wiki rebuild the page,
  // which takes longer than FETCH_TIMEOUT_MS on a big one ("Batman").
  const data = await fetchJson(
    `https://${wikiName}.fandom.com/api.php?action=query&titles=${encodeURIComponent(pageTitle)}&redirects=1&prop=revisions&rvprop=content&rvslots=main&rvsection=0&format=json&origin=*`,
    ctx
  );
  const source = Object.values(data?.query?.pages || {})[0]?.revisions?.[0]?.slots?.main?.["*"] || "";
  const main = source.match(/\|\s*(?:mainpage|main)\s*=\s*([^\n|[\]{}]+)/i)
    || source.match(/\|\s*main_article1\s*=\s*\[\[([^\n|[\]{}]+)/i);
  if (main && main[1].trim()) {
    const portrait = await queryPortrait(wikiName, main[1].trim(), ctx);
    if (portrait?.url && !portrait.isIndex) return portrait.url;
    if (portrait?.isIndex && hops > 1) {
      const url = await fetchIndexPagePicture(wikiName, portrait.title, ctx, hops - 1);
      if (url) return url;
    }
  }
  const file = source.match(/\|\s*(?:main_article1|main_image|image)\s*=[^\n]*?([^\n;|[\]=:]+\.(?:jpe?g|png|webp))/i);
  return file ? fandomFileUrl(wikiName, file[1].trim(), ctx) : null;
}

// Option 1: the page's representative portrait: the infobox image, i.e. the actual subject,
// not just the first image on the page. Returns { url, childhood } or null.
async function fetchFandomPortrait(wikiName, pageTitle, name, ctx) {
  const portrait = await queryPortrait(wikiName, pageTitle, ctx);
  if (!portrait) return null;
  const captioned = captionedPicture(portrait.infoboxes, name);
  if (captioned) return { url: captioned };
  if (portrait.isIndex) {
    const main = await fetchIndexPagePicture(wikiName, portrait.title, ctx);
    if (main) return { url: main };
  }
  return portrait.url ? portrait : null;
}

async function fetchFandomPageImage(wikiName, pageTitle, nameForMatch, ctx) {
  // Option 1: prefer the page's representative portrait (infobox image) first.
  const portrait = await fetchFandomPortrait(wikiName, pageTitle, nameForMatch, ctx);
  if (portrait && !portrait.childhood) return portrait.url;
  const lastResort = portrait ? portrait.url : null;

  // Fallback: scan the page's full image list (PageImages absent, empty or a childhood picture).
  try {
    // Always the whole page, which the wiki has stored: a single section of it is rebuilt for
    // every request, and that takes longer than FETCH_TIMEOUT_MS ("Madara").
    const url = `https://${wikiName}.fandom.com/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&redirects=1&prop=${lastResort ? "images" : "images|text"}&format=json&origin=*`;
    const data = await fetchJson(url, ctx);
    if (!data) return lastResort;
    const images = data?.parse?.images || [];

    // Drop logos/icons/svg/placeholder art, and childhood pictures.
    const acceptable = images.filter(function(imgName) {
      const lower = imgName.toLowerCase();
      return !(lower.includes("logo") || lower.includes("icon") ||
               lower.includes("symbol") || lower.includes("button") ||
               lower.endsWith(".svg") || lower.includes("placeholder") || CHILDHOOD.test(imgName));
    });

    // Option 2: float filenames that match the subject's name to the front, one that is
    // nothing but the name first ("Itachi.png"); keep the rest in original order so we
    // still return SOME image when nothing matches.
    let ordered = acceptable;
    const target = normalizeForMatch(nameForMatch);
    if (target) {
      const matches = acceptable.filter(function(n) { return normalizeForMatch(n).includes(target); });
      if (matches.length > 0) {
        const rest = acceptable.filter(function(n) { return matches.indexOf(n) === -1; });
        const isJustTheName = function(n) { return normalizeForMatch(n.replace(/\.\w+$/, "")) === target; };
        matches.sort(function(a, b) { return isJustTheName(b) - isJustTheName(a); });
        ordered = matches.concat(rest);
      }
    }

    // Probe only the best few candidates. The ordering above already floats
    // name-matching filenames to the front, so the cap costs almost nothing in hit
    // rate while turning an unbounded per-page fan-out into at most a handful of
    // requests. The budget check exits the loop the moment the deadline passes.
    for (const imgName of ordered.slice(0, MAX_IMAGE_CANDIDATES)) {
      if (budgetSpent(ctx)) return lastResort;
      const u = await fandomFileUrl(wikiName, imgName, ctx);
      if (u) return u;
    }
    if (lastResort) return lastResort;

    // HTML fallback: prefer an <img> whose filename matches the subject's name,
    // otherwise the first image in the parsed markup.
    const html = data?.parse?.text?.["*"];
    if (html) {
      const urls = [];
      const re = /<img[^>]+src="(https?:\/\/[^"]+\.(?:png|jpg|jpeg|webp|gif))"/ig;
      let m;
      while ((m = re.exec(html)) !== null) urls.push(m[1]);
      if (urls.length > 0) {
        let pick = urls[0];
        if (target) {
          const hit = urls.find(function(u) {
            const file = u.split("/").pop() || "";
            return normalizeForMatch(file).includes(target);
          });
          if (hit) pick = hit;
        }
        return cleanImageUrl(pick);
      }
    }
    return null;
  } catch (e) { return lastResort; }
}

async function searchFandomPages(wikiName, query, limit, ctx) {
  const url = `https://${wikiName}.fandom.com/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=${limit}&format=json&origin=*`;
  const data = await fetchJson(url, ctx);
  return data?.[1] || [];
}

async function fetchFromFandom(wikiName, query, nameForMatch, ctx) {
  const matchName = nameForMatch || query;
  const suffix = FANDOM_PAGE_SUFFIX[wikiName];
  if (suffix) {
    const img = await fetchFandomPageImage(wikiName, query + suffix, matchName, ctx);
    if (img) return img;
  }
  const direct = await fetchFandomPageImage(wikiName, query, matchName, ctx);
  if (direct) return direct;
  const titles = await searchFandomPages(wikiName, query, MAX_SEARCH_TITLES, ctx);
  for (const title of titles.slice(0, MAX_SEARCH_TITLES)) {
    if (budgetSpent(ctx)) return null;
    if (/^list of /i.test(title)) continue;
    const img = await fetchFandomPageImage(wikiName, title, matchName, ctx);
    if (img) return img;
  }
  return null;
}

// ---- Wikipedia ----
//
// It answers a server that says who it is about 200 times a minute, and any other only ten:
// https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits. Every lookup here is still a
// single request that brings back descriptions and pictures together.
const WIKIPEDIA_HEADERS = { "User-Agent": "VersusArena/1.0 (https://www.versusarena.app)" };

async function queryWikipedia(params, ctx) {
  const query = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", redirects: "1",
    prop: "description|extracts|pageimages",
    exintro: "1", explaintext: "1", exsentences: "3", exlimit: "8",
    piprop: "thumbnail", pithumbsize: "800", pilicense: "any", pilimit: "8",
    ...params,
  });
  const data = await fetchJson(`https://en.wikipedia.org/w/api.php?${query}`, ctx, WIKIPEDIA_HEADERS);
  return (data?.query?.pages || [])
    .filter((page) => !page.missing)
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((page) => ({
      title: page.title,
      url: page.thumbnail?.source || null,
      description: page.description || "",
      summary: page.extract || "",
    }));
}

// Titles are case-sensitive past the first letter, so "all might" is asked for as "All Might" too.
async function wikipediaPage(title, ctx) {
  const capitalised = title.replace(/(^|[\s-])\p{Ll}/gu, (start) => start.toUpperCase());
  const pages = await queryWikipedia({ titles: [...new Set([title, capitalised])].join("|") }, ctx);
  return pages.find((page) => !isIndexPage(page)) || pages[0] || null;
}

const searchWikipedia = (search, limit, ctx) =>
  queryWikipedia({ generator: "search", gsrsearch: search, gsrlimit: String(limit) }, ctx);

const isIndexPage = (details) => /topics referred to by the same term/i.test(details.description);

// Longest first, so "dragon ball super" is not read as "dragon ball".
const SERIES_NAMES = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${Object.keys(FANDOM_MAP).sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}\\p{N}])`, "giu"
);

// The wiki of the first series a Wikipedia page mentions: "Fictional character from Dragon
// Ball" is all it takes. Series are written with a capital, unlike "got" or "persona".
function wikiFromDetails(details) {
  const text = [details.description, details.title, details.summary].join(" . ");
  const series = (text.match(SERIES_NAMES) || []).find((name) => name[0] !== name[0].toLowerCase());
  return series ? FANDOM_MAP[series.toLowerCase()] : null;
}

function looksLikeRealPerson(details) {
  if (!details) return false;
  const desc = (details.description || "").toLowerCase();
  const summary = (details.summary || "").toLowerCase();

  if (desc.includes("fictional") || desc.includes("character")) return false;
  if (desc.includes("anime") || desc.includes("manga") || desc.includes("video game")) return false;

  const realDescSignals = [
    "politician", "president", "prime minister", "minister", "senator", "governor",
    "singer", "musician", "rapper", "actor", "actress", "athlete", "boxer", "wrestler",
    "businessman", "businesswoman", "entrepreneur", "ceo", "scientist", "academic",
    "journalist", "author", "writer", "director", "producer", "footballer",
    "basketball player", "baseball player", "tennis player", "racing driver",
    "youtuber", "streamer", "comedian", "philosopher", "physicist", "chemist",
  ];
  for (const sig of realDescSignals) {
    if (desc.includes(sig)) return true;
  }

  if (/\b\d{4}\b/.test(desc) || /born\s+\d{4}/.test(summary)) return true;

  const realSummarySignals = [
    "is a politician", "was a politician", "is a singer", "was a singer",
    "is a former", "was a former", "served as", "is the prime minister",
    "is the president of", "won the nobel", "is a japanese", "is an american",
  ];
  for (const sig of realSummarySignals) {
    if (summary.includes(sig)) return true;
  }

  return false;
}

// Check if a Wikipedia title is essentially the same as user's query (ignoring case/punctuation)
function isExactMatch(userQuery, wikiTitle) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return norm(userQuery) === norm(wikiTitle);
}

// True when a Wikipedia result is clearly a WORK (a series/film/franchise) rather
// than the character itself - avoids handing back a comic cover or a season poster.
function looksLikeWork(details, subjectName) {
  if (!details) return false;
  const desc = (details.description || "").toLowerCase();
  const workSignals = [
    "comic book series", "comics series", "comic series", "comic book limited series",
    "manga series", "anime series", "anime television series",
    "television series", "tv series", "animated series", "animated television series",
    "web series", "miniseries", "television season", "season of",
    "film series", "media franchise", "video game series",
    "novel series", "book series",
  ];
  for (const sig of workSignals) {
    if (desc.includes(sig)) return true;
  }
  const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const t = norm(details.title);
  const n = norm(subjectName);
  if (n && t.indexOf(n) === -1) return true;
  return false;
}

// A character of a named series that has no picture on a wiki.
async function fetchFromWikipedia(query, subjectName, ctx) {
  const direct = await wikipediaPage(query, ctx);
  // A hit is only trusted when it is NOT a series/franchise work whose title fails to name
  // the subject, so a "{series} season N" poster can never stand in for the character.
  if (direct?.url && (isExactMatch(query, direct.title) || !looksLikeWork(direct, subjectName))) return direct.url;
  const [first] = await searchWikipedia(`${query} character`, 1, ctx);
  return first?.url && !looksLikeWork(first, subjectName) ? first.url : null;
}

const CHARACTER = /character|fictional|superhero|villain|protagonist|antagonist/i;
const isCharacterPage = (details) => CHARACTER.test(`${details.description} ${details.summary}`);

// No series given (or nothing found under it): Wikipedia says which one the name belongs to,
// and that series' wiki has the better picture. At most two Wikipedia requests.
async function fetchByNameOnly(name, ctx) {
  const ownWiki = FANDOM_MAP[name.toLowerCase()];   // "Naruto", "Sonic"
  if (ownWiki) {
    const url = await fetchFromFandom(ownWiki, name, name, ctx);
    if (url) return url;
  }

  const direct = await wikipediaPage(name, ctx);
  const exact = direct && isExactMatch(name, direct.title) && !isIndexPage(direct);
  // An EXACT title match is trusted even for a real person (Mike Tyson).
  if (exact && direct.url && looksLikeRealPerson(direct)) return direct.url;

  let known = direct && !isIndexPage(direct) && !looksLikeRealPerson(direct) && wikiFromDetails(direct) ? direct : null;
  let others = [];
  const isCharacter = exact && CHARACTER.test(direct.description);
  if (!known && !isCharacter) {
    // The name belongs to something else first ("Wolverine", "Scorpion") or to many things.
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
    // Written with a capital, unlike the "sans" in "sans-serif".
    const isNamed = (d) => /\p{Lu}/u.test(`${d.title} . ${d.summary}`.match(word)?.[0] || "");
    others = (await searchWikipedia(`intitle:"${name.replace(/"/g, "")}" fictional character`, 8, ctx))
      .filter((d) => isNamed(d) && !isIndexPage(d) && !looksLikeRealPerson(d));
    // Whoever has exactly this name comes first: "Sans (Undertale)", not "Bette Sans Souci".
    const wholeName = others.filter((d) => isCharacterPage(d) && isExactMatch(name, d.title.replace(/\s*\(.*\)$/, "").replace(/^the /i, "")));
    if (wholeName.length > 0) others = wholeName;
    known = others.find(wikiFromDetails) || null;
  }
  if (known) {
    const wiki = wikiFromDetails(known);
    // Then by the full name: "Tanjiro Kamado" for "Tanjiro".
    const fullName = known.title.replace(/\s*\(.*\)$/, "");
    const url = await fetchFromFandom(wiki, name, name, ctx)
      || (fullName !== name && await fetchFandomPageImage(wiki, fullName, name, ctx));
    if (url) return url;
  }

  if (exact && direct.url) return direct.url;
  // Otherwise only a page about a character: better no picture than a game's box art.
  const page = [direct, ...others].find((d) => d?.url && !isIndexPage(d) && !looksLikeRealPerson(d) && !looksLikeWork(d, name)
    && isCharacterPage(d));
  return page ? page.url : null;
}

async function fetchCharacterImage(name, universe, ctx) {
  if (!name || name.trim().length < 2) return null;
  const cleanName = name.trim();
  const cleanUniverse = (universe || "").trim().toLowerCase();

  if (cleanUniverse) {
    const wiki = FANDOM_MAP[cleanUniverse];
    if (wiki) {
      const url1 = await fetchFromFandom(wiki, cleanName, cleanName, ctx);
      if (url1) return url1;
      const url2 = await fetchFromFandom(wiki, `${cleanName} ${universe}`, cleanName, ctx);
      if (url2) return url2;
    } else {
      // An unmapped universe becomes a GUESSED subdomain: https://<guess>.fandom.com.
      // The strip below keeps it to a bare label, so it cannot escape fandom.com into
      // another host or a path -- but Fandom lets anyone create a wiki, so the page
      // this reaches may well be attacker-authored. That is why the RESULT is host-
      // checked by isAllowedImageUrl before it is ever returned to a browser.
      const guess = cleanUniverse.replace(/[^a-z0-9]/g, "");
      if (guess.length >= 3) {
        const url = await fetchFromFandom(guess, cleanName, cleanName, ctx);
        if (url) return url;
      }
    }
    // Universe Wikipedia attempt; work-rejection means a non-matching series/season
    // hit returns null here and we fall through to the name-only floor below.
    const wikiPedia = await fetchFromWikipedia(`${cleanName} ${universe}`, cleanName, ctx);
    if (wikiPedia) return wikiPedia;
  }

  // Name-only floor: the guaranteed fallback. A universe lookup only returns above
  // when it found something confident, so it can only improve on this, never worsen.
  return await fetchByNameOnly(cleanName, ctx);
}

export default async function handler(req, res) {
  const ip = getClientIp(req);

  if (req.method !== "GET") {
    await recordOffense(ip, 2); // wrong method on a GET-only endpoint = a probe
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Escalating abuse block (before the rate limit and any wiki fetch). Fails open.
  const ab = await checkAbuseBlock(ip);
  if (ab.blocked) {
    res.setHeader("Retry-After", String(ab.retryAfter));
    return res.status(429).json({ error: "Temporarily blocked due to repeated abuse. Try again later." });
  }

  // Rate limit (shared read-path limiter, Redis-backed; fails open).
  const rl = await checkReadLimit(ip);
  if (rl.limited) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ error: "Too many requests. Please slow down and try again shortly." });
  }

  // Validate/sanitize inputs (assume direct curl access).
  const rawName = typeof req.query.name === "string" ? req.query.name.trim() : "";
  const rawUniverse = typeof req.query.universe === "string" ? req.query.universe.trim() : "";
  if (!rawName || rawName.length < 2 || rawName.length > 80) {
    return res.status(400).json({ error: "Invalid name." });
  }
  if (rawUniverse.length > 80) {
    return res.status(400).json({ error: "Invalid universe." });
  }

  // Defense in depth: never fire a real wiki search for a slur/blocked name or
  // universe. Reuses the same in-memory filter (and CUSTOM_ALLOWED whitelist) as
  // api/battle.js, so this is a microsecond check with no network cost and cannot
  // false-positive a legitimate character. A hit silhouettes (url: null), exactly
  // like a not-found; clean input proceeds unchanged.
  if (containsBlockedContent([rawName, rawUniverse])) {
    res.setHeader("Cache-Control", "public, s-maxage=30");
    return res.status(200).json({ url: null });
  }

  try {
    const resolved = await fetchCharacterImage(rawName, rawUniverse, newBudget());

    // Host-check the RESULT before handing it to a browser. Everything above walks
    // third-party wikis, and the HTML-scrape fallback in particular returns whatever
    // <img src> a page happens to carry -- on a wiki anyone can create. Without this,
    // a crafted wiki could point every viewer's browser (and IP) at its own server.
    // A rejected URL degrades to the same silhouette as a miss.
    const url = isAllowedImageUrl(resolved) ? resolved : null;
    if (resolved && !url) {
      console.warn("character-image: rejected off-allowlist image host");
    }

    // Edge-cache results: long for a confident hit, short for a miss so a transient
    // wiki failure does not get cached for a week. Keyed by the full query string.
    if (url) {
      res.setHeader("Cache-Control", "public, s-maxage=604800, stale-while-revalidate=86400");
    } else {
      res.setHeader("Cache-Control", "public, s-maxage=30");
    }
    return res.status(200).json({ url: url || null });
  } catch (err) {
    console.error("character-image error:", err && err.message);
    return res.status(200).json({ url: null });
  }
}
