// src/DisagreeForm.jsx
// "Disagree with the outcome?" feedback under a verdict. Purely additive: a failure shows a
// quiet message and allows another try, and never touches the verdict on screen.
import { useState } from "react";

const NOTE_MAX = 500;

// Up to five things to disagree with, taken from this verdict: the outcome itself, then
// each deciding factor, then the added feats.
function choicesFor(result) {
  const choices = [result.winner === "Draw" ? "This shouldn't have been a draw" : `${result.winner} shouldn't have won`];
  for (const a of result.advantages || []) {
    if (typeof a === "string" && a.trim()) choices.push("Disagree: " + a);
  }
  const firstFive = [...new Set(choices)].slice(0, 5);
  if (firstFive.length < 5 && (result.user_claims_used || []).length > 0) {
    firstFive.push("Disagree with a granted ability call");
  }
  return firstFive;
}

export default function DisagreeForm({ result, names }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(null);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("idle"); // idle | sending | done | error

  async function submit(e) {
    e.preventDefault();
    if (!choice || status === "sending") return;
    setStatus("sending");
    // The names exactly as the verdict scored them. A draw carries no scores.
    const scored = Object.keys(result.scores || {});
    try {
      const res = await fetch("/api/disagreement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          battle_id: result.id || null,
          char_a: scored[0] || names[0],
          char_b: scored[1] || names[1],
          winner: result.winner,
          disagreed_with: choice,
          note: note.trim(),
        }),
      });
      setStatus(res.ok ? "done" : "error");
    } catch {
      setStatus("error");
    }
  }

  if (status === "done") return <p className="disagree" role="status">Thanks, noted.</p>;
  if (!open) {
    return (
      <div className="disagree">
        <button type="button" className="link-btn" onClick={() => setOpen(true)}>Disagree with the outcome?</button>
      </div>
    );
  }
  return (
    <form className="disagree open" onSubmit={submit}>
      <fieldset>
        <legend className="field-label">What do you disagree with?</legend>
        {choicesFor(result).map((c) => (
          <label key={c} className="disagree-choice">
            <input type="radio" name="disagreeChoice" checked={choice === c} onChange={() => setChoice(c)} /> {c}
          </label>
        ))}
      </fieldset>
      <label className="field-label" htmlFor="disagree-note">Tell us why <span>optional</span></label>
      <textarea id="disagree-note" name="disagreeNote" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
      {status === "error" && <p className="field-note" role="alert">That didn't send. Please try again.</p>}
      <div className="disagree-actions">
        <button type="submit" className="btn small" disabled={!choice || status === "sending"}>
          {status === "sending" ? "Sending" : "Send"}
        </button>
        <button type="button" className="btn quiet small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
