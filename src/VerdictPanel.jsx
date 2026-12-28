// src/VerdictPanel.jsx
// The written verdict under the stage: who won, the argument, and what decided it. Used by
// the arena and by the shared-battle page. `actions` are the buttons that follow the text;
// `children` go under them.
import { highlightClaims } from "./highlightClaims";
import { verdictDiffLabel } from "./diffTier";
import DiscordLink from "./DiscordLink";

function SideList({ title, items }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3>{title}</h3>
      <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </section>
  );
}

// names: the two fighters. feats: every feat the visitor added, highlighted in the text.
// settings: the fight's settings, when known.
export default function VerdictPanel({ result, names, feats = [], settings = [], headingRef, actions, children }) {
  const isDraw = result.winner === "Draw";
  const headline = isDraw ? "It's a draw" : `${result.winner || "Nobody"} wins`;
  const longestWord = Math.max(...headline.split(/\s+/).map((word) => word.length));
  const diffLabel = verdictDiffLabel(result);
  const paragraphs = (result.analysis || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const list = (value) => (Array.isArray(value) ? value : []);

  return (
    <article className="verdict">
      <header className="verdict-head">
        <h2 ref={headingRef} tabIndex={-1} style={{ "--longest-word": longestWord }}>{headline}</h2>
        {diffLabel && <span className="verdict-diff">{diffLabel}</span>}
        {result.authored && (
          <span className="verdict-approved">
            <strong>Powerscaler approved</strong> Written and fact-checked by a human
          </span>
        )}
      </header>

      <div className="verdict-body">
        <div className="verdict-text">
          {result.verdict_short && <p className="verdict-lead">{result.verdict_short}</p>}
          {paragraphs.map((p, i) => <p key={i}>{highlightClaims(p, feats, names)}</p>)}
          <div className="verdict-actions">{actions}</div>
          {children}
        </div>

        <aside className="verdict-side">
          <SideList title="What decided it" items={list(result.advantages)} />
          <SideList title="Feats that counted" items={list(result.user_claims_used)} />
          <SideList title="Fight settings" items={settings.some(Boolean) ? [settings.filter(Boolean).join(", ")] : []} />
          <DiscordLink />
        </aside>
      </div>
    </article>
  );
}
