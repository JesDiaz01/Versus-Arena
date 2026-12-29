// src/FeaturedFights.jsx
// The human-written matchups, laid out as one fight bill: a row per fight, each split like
// the stage above, with a single seam running down through all of them. Opening one costs no
// battle request.
import { PRESETS } from "./presets";

function Side({ side, fighter, name }) {
  const { x, y, zoom } = fighter.adjust;
  const framing = { objectPosition: `${x}% ${y}%`, transform: `scale(${zoom})`, transformOrigin: `${x}% ${y}%` };
  return (
    <span className={`bill-side ${side}`}>
      <span className="bill-photo"><img src={fighter.image} alt="" loading="lazy" style={framing} /></span>
      <span className="bill-name">{name}</span>
    </span>
  );
}

export default function FeaturedFights({ onOpen, disabled }) {
  return (
    <section className="featured">
      <h2>Hand-written verdicts</h2>
      <p>A human powerscaler wrote and fact-checked these. Open one to read it.</p>
      <ul>
        {PRESETS.map((preset) => {
          const [one, two] = preset.label.split(" vs ");
          return (
            <li key={preset.id}>
              <button type="button" className="featured-card" aria-label={preset.label} onClick={() => onOpen(preset)} disabled={disabled}>
                <Side side="one" fighter={preset.fighters[0]} name={one} />
                <Side side="two" fighter={preset.fighters[1]} name={two} />
                <span className="bill-seam" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
