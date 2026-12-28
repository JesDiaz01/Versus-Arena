// src/FeatEditor.jsx
// One fighter's custom feats: what is already added, and a box to add another.
import { Plus, X } from "lucide-react";
import { checkClientBlocked } from "./clientBlocklist";
import { FEAT_MAX_COUNT, FEAT_MAX_LENGTH, withDraft } from "./arenaSetup";

export default function FeatEditor({ slot, fighter, onChange }) {
  const { feats, draft } = fighter;
  const name = fighter.name.trim();
  const id = `fighter-${slot}-feat`;
  const full = feats.length >= FEAT_MAX_COUNT;
  const blocked = checkClientBlocked(draft);
  const left = FEAT_MAX_LENGTH - draft.length;
  const add = () => onChange(withDraft(fighter));
  return (
    <div className="feats">
      <label className="field-label" htmlFor={id}>
        <b title={name || undefined}>Feats for {name || (slot === 1 ? "fighter one" : "fighter two")}</b> <span>optional</span>
      </label>
      <div className="feat-entry">
        <input
          id={id}
          name={`fighter${slot}Feat`}
          value={draft}
          onChange={(e) => onChange({ draft: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={full ? "That's the most feats one fighter can have" : "Something the judge should count"}
          maxLength={FEAT_MAX_LENGTH}
          disabled={full}
          autoComplete="off"
        />
        <button type="button" onClick={add} disabled={!draft.trim() || blocked} aria-label="Add feat">
          <Plus size={18} aria-hidden="true" />
        </button>
      </div>
      {blocked && <p className="field-note">Please use appropriate wording.</p>}
      {!blocked && left <= 25 && <p className="field-note">{left} characters left</p>}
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
