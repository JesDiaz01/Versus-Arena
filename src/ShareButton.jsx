// src/ShareButton.jsx
// Copies a battle's public link. When the browser refuses clipboard access, the link is
// shown instead so it can be copied by hand.
import { useState } from "react";

export default function ShareButton({ battleId }) {
  const [state, setState] = useState("idle"); // idle | copied | manual
  const url = `${window.location.origin}/?b=${encodeURIComponent(battleId)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("manual");
    }
  }

  return (
    <>
      <button type="button" className="btn share-btn" onClick={copy}>
        {state === "copied" ? "Link copied" : "Copy share link"}
      </button>
      {state === "manual" && (
        <input className="share-link" readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />
      )}
    </>
  );
}
