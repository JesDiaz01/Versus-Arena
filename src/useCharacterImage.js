// src/useCharacterImage.js
// Finds a picture for a fighter through /api/character-image (server-side, where wiki 404s
// and redirects cannot surface as browser CORS failures). An image the visitor supplied
// themselves short-circuits the lookup.
import { useState, useEffect } from "react";
import { checkClientBlocked } from "./clientBlocklist";

const DEBOUNCE_MS = 700;
// Hard cap per attempt, so a cold serverless start can't leave the search running forever.
const ATTEMPT_TIMEOUT_MS = 7000;
const RETRY_DELAY_MS = 1500;

// One attempt. Returns the url, or null on any failure, never a throw.
async function findImage(name, universe) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const params = new URLSearchParams({ name });
    if (universe) params.set("universe", universe);
    const res = await fetch(`/api/character-image?${params.toString()}`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return (data && data.url) || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function useCharacterImage(name, universe, override) {
  const trimmed = (name || "").trim();
  // Never fire a lookup for an obvious slur. The server filter is the real backstop.
  const wanted = !override && trimmed.length >= 2 && !checkClientBlocked(name) && !checkClientBlocked(universe);
  const key = wanted ? JSON.stringify([trimmed, universe || ""]) : null;
  // The answer is stored with the question it belongs to, so changing a name drops the old
  // fighter's picture at once instead of leaving it up until the new lookup finishes.
  const [found, setFound] = useState({ key: null, url: null });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const [wantedName, wantedUniverse] = JSON.parse(key);
    const timer = setTimeout(async () => {
      let url = await findImage(wantedName, wantedUniverse);
      // Retry ONCE: a cold function often times out the first time and answers the second.
      if (!url && !cancelled) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        if (!cancelled) url = await findImage(wantedName, wantedUniverse);
      }
      if (!cancelled) setFound({ key, url });
    }, DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key]);

  if (override) return { imageUrl: override, loading: false };
  const answered = found.key === key;
  return { imageUrl: key && answered ? found.url : null, loading: Boolean(key) && !answered };
}
