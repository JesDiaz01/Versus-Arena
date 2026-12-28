// src/WhatsNew.jsx
// Dismissible "What's new" note at the foot of the home page. It announces one update at a
// time: to announce the next one, edit UPDATE and give it a NEW id, so visitors who
// dismissed the previous note see the new one. Dismissal is remembered per id in
// localStorage as a per-browser convenience only; if storage is blocked (private mode,
// cleared site data) the note simply shows again.
import { useState } from "react";
import { X } from "lucide-react";

const UPDATE = {
  id: "2026-10-stronger-verdicts",
  date: "October 2026",
  title: "Stronger Verdicts",
  body:
    "We've upgraded the AI that judges every battle, for better and stronger verdicts. " +
    "It now takes more care weighing each matchup, so new battles take a few seconds " +
    "longer to generate a result.",
};

const STORAGE_KEY = "va-whats-new-dismissed";

function readDismissed() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === UPDATE.id;
  } catch {
    return false;
  }
}

export default function WhatsNew() {
  const [dismissed, setDismissed] = useState(readDismissed);
  if (dismissed) return null;

  function dismiss() {
    setDismissed(true);
    try { window.localStorage.setItem(STORAGE_KEY, UPDATE.id); } catch { /* shows again next visit */ }
  }

  return (
    <aside className="whats-new" aria-label="What's new">
      <div>
        <h2>{UPDATE.title}</h2>
        <span>{UPDATE.date}</span>
      </div>
      <p>{UPDATE.body}</p>
      <button type="button" onClick={dismiss} aria-label="Dismiss what's new"><X size={18} aria-hidden="true" /></button>
    </aside>
  );
}
