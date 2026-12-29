// src/FeatEditor.jsx
// One fighter's custom feats: a line to type one into, and what is already added.
import { useRef } from "react";
import { Plus, X } from "lucide-react";
import { checkClientBlocked } from "./clientBlocklist";
import { FEAT_MAX_COUNT, FEAT_MAX_LENGTH, withDraft } from "./arenaSetup";

export default function FeatEditor({ slot, fighter, onChange }) {
  const { feats, draft } = fighter;
  const name = fighter.name.trim();
  const id = `fighter-${slot}-feat`;
  const prompt = `Add a feat for ${name || (slot === 1 ? "fighter one" : "fighter two")}`;
  const full = feats.length >= FEAT_MAX_COUNT;
  const blocked = checkClientBlocked(draft);
  const left = FEAT_MAX_LENGTH - draft.length;
  const field = useRef(null);
  const add = () => {
    onChange(withDraft(fighter));
    field.current.focus(); // the Add button goes away with the text, and the next feat is typed here
  };
  return (
    <div className="feats">
      <div className="feat-entry">
        <label className="feat-plus" htmlFor={id}><Plus size={18} aria-hidden="true" /></label>
        <input
          ref={field}
          id={id}
          name={`fighter${slot}Feat`}
          value={draft}
          onChange={(e) => onChange({ draft: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          aria-label={prompt}
          title={name || undefined}
          placeholder={full ? "That's the most feats one fighter can have" : prompt}
          maxLength={FEAT_MAX_LENGTH}
          disabled={full}
          autoComplete="off"
          enterKeyHint="done"
        />
        {draft.trim()
          ? <button type="button" className="feat-add" onClick={add} disabled={blocked} aria-label="Add feat">Add</button>
          : !full && feats.length === 0 && <span className="feat-optional">Optional</span>}
      </div>
      {blocked && <p className="feat-note">Please use appropriate wording.</p>}
      {!blocked && left <= 25 && <p className="feat-note">{left} characters left</p>}
      {feats.length > 0 && (
        <ul className="feat-list">
          {feats.map((feat, i) => (
            <li key={i} className="feat-pill">
              <span>{feat}</span>
              <button
                type="button"
                onClick={() => onChange({ feats: feats.filter((_, n) => n !== i) })}
                aria-label={`Remove feat: ${feat}`}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
