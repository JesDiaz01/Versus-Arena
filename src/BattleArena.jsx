// src/BattleArena.jsx
// The arena: set up a fight on the split stage, have it judged, read the verdict. Everything
// the visitor enters lives in App (see arenaSetup.js), and so does the verdict, so both
// survive moving between pages. Only the request in flight lives here; leaving drops it.
import { useEffect, useRef, useState } from "react";
import { checkClientBlocked } from "./clientBlocklist";
import { useAuth } from "./AuthContext";
import { useCharacterImage } from "./useCharacterImage";
import { DEFAULT_ADJUST, EMPTY_FIGHTER, EMPTY_SETUP, SETTINGS, withDraft } from "./arenaSetup";
import { seamPosition, sideScores, winnerSide } from "./verdict";
import FightStage, { StageName } from "./FightStage";
import ImageTools from "./ImageTools";
import FeatEditor from "./FeatEditor";
import ArenaSelect from "./ArenaSelect";
import VerdictPanel from "./VerdictPanel";
import DisagreeForm from "./DisagreeForm";
import ShareButton from "./ShareButton";
import FeaturedFights from "./FeaturedFights";
import "./arena.css";

// Mirrors MAX_NAME_LEN in api/battle.js, which rejects anything longer.
const NAME_LIMIT = 80;
const BLOCKED_WORDING = "Please use appropriate wording.";
// Most verdicts arrive well inside this; past it, say so rather than look stuck.
const SLOW_AFTER_MS = 40000;

// One fighter's half of the stage while the fight is being set up.
function FighterEntry({ slot, fighter, picture, failedImage, nameMissing, onChange }) {
  const which = slot === 1 ? "one" : "two";
  const { name, universe, image, adjust } = fighter;
  // A new name brings a new automatic picture, which starts unmoved. The visitor's own
  // picture stays, so its position does too.
  const rename = (patch) => onChange(image ? patch : { ...patch, adjust: DEFAULT_ADJUST });
  const pictureFailed = Boolean(picture.imageUrl) && picture.imageUrl === failedImage;
  let note = null;
  if (nameMissing) note = `Name fighter ${which} to start the battle.`;
  else if (checkClientBlocked(name) || checkClientBlocked(universe)) note = BLOCKED_WORDING;
  else if (pictureFailed && image) note = "That picture wouldn't load. Try a different link.";
  else if (name.trim() && !universe.trim()) note = "Add the series so the judge picks the right one.";

  return (
    <>
      <ImageTools
        slot={slot}
        hasPicture={Boolean(picture.imageUrl) && !pictureFailed}
        isOwn={Boolean(image)}
        adjust={adjust}
        onAdjust={(next) => onChange({ adjust: next })}
        onPick={(url) => onChange({ image: url, adjust: DEFAULT_ADJUST })}
        onClear={() => onChange({ image: null, adjust: DEFAULT_ADJUST })}
      />
      <input
        className="stage-name-input"
        id={`fighter-${slot}-name`}
        name={`fighter${slot}Name`}
        aria-label={`Fighter ${which} name`}
        placeholder={slot === 1 ? "Name a fighter" : "Name a rival"}
        aria-invalid={nameMissing || undefined}
        aria-describedby={`fighter-${slot}-note`}
        value={name}
        onChange={(e) => rename({ name: e.target.value })}
        maxLength={NAME_LIMIT}
        autoComplete="off"
        spellCheck={false}
      />
      <input
        className="stage-universe-input"
        id={`fighter-${slot}-universe`}
        name={`fighter${slot}Universe`}
        aria-label={`Fighter ${which} universe or series`}
        placeholder="Universe or series"
        value={universe}
        onChange={(e) => rename({ universe: e.target.value })}
        maxLength={NAME_LIMIT}
        autoComplete="off"
        spellCheck={false}
      />
      <p className={"stage-note" + (nameMissing ? " missing" : "")} id={`fighter-${slot}-note`} aria-live="polite">{note || (picture.loading ? "Finding a picture" : "")}</p>
    </>
  );
}

function Judging({ names, onCancel }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="judging" role="status">
      <p className="judging-title">Weighing {names[0]} against {names[1]}</p>
      <p>{slow ? "Still working on it. A close fight can take a minute or two." : "This usually takes 20 to 30 seconds."}</p>
      <button type="button" className="btn quiet battle-cancel" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

// fight: the verdict on screen, or null: { result, fighters, settings, preset }, frozen as it
// was fought.
export default function BattleArena({ setup, onSetup, fight, onFight }) {
  // May be null. Only attaches the access token so a signed-in battle saves to history.
  const { session } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // True after Simulate was pressed with a name missing: each empty side then says so.
  const [namesAsked, setNamesAsked] = useState(false);
  // The battle request in flight, so cancelling drops THAT request and nothing else. (The
  // server still finishes judging it; this is a UI escape, not a refund.)
  const requestRef = useRef(null);
  const topRef = useRef(null);
  const headingRef = useRef(null);
  const errorRef = useRef(null);
  const shownFight = useRef(fight);
  // The last picture that failed to load on each side.
  const [failedImages, setFailedImages] = useState([null, null]);

  const [one, two] = setup.fighters;
  const pictures = [
    useCharacterImage(one.name, one.universe, one.image),
    useCharacterImage(two.name, two.universe, two.image),
  ];

  // A verdict opens at its headline: bring the stage into view if it has been scrolled
  // away, and move keyboard and screen-reader focus to the result. Leaving one goes back to
  // the stage too, because its buttons sit at the end of the text, far below the setup. One
  // that was already here when the visitor came back to the page moves nothing.
  useEffect(() => {
    if (fight === shownFight.current) return;
    shownFight.current = fight;
    showStage();
    if (fight) headingRef.current?.focus({ preventScroll: true });
  }, [fight]);

  // Otherwise a battle left behind would put its verdict over whatever the visitor does next.
  useEffect(() => () => requestRef.current?.abort(), []);

  // Judging starts by scrolling up to the stage, so on a phone a failure would otherwise be
  // reported somewhere below the screen.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  function showStage() {
    const top = topRef.current?.getBoundingClientRect().top ?? 0;
    if (top >= 0 && top < window.innerHeight * 0.3) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    topRef.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  }

  function updateFighter(slot, patch) {
    onSetup((s) => ({ ...s, fighters: s.fighters.map((f, i) => (i === slot - 1 ? { ...f, ...patch } : f)) }));
  }

  async function simulate() {
    // Trimmed once and used for both the request and the screen, so what is shown is exactly
    // what was judged. A feat still sitting in the box counts too.
    const fighters = setup.fighters.map((f) => withDraft({ ...f, name: f.name.trim() }));
    const { settings } = setup;
    const missing = fighters.findIndex((f) => !f.name);
    setNamesAsked(missing !== -1);
    if (missing !== -1) {
      setError("");
      document.getElementById(`fighter-${missing + 1}-name`)?.focus();
      return;
    }
    // Caught here so an obvious slur never makes the round trip. The filter in api/battle.js
    // is the authority.
    if (fighters.some((f) => [f.name, f.universe, f.draft].some(checkClientBlocked))) {
      setError("Please use appropriate wording and try again.");
      return;
    }
    onSetup((s) => ({ ...s, fighters }));
    setError("");
    setLoading(true);
    showStage();
    const request = new AbortController();
    requestRef.current = request;

    try {
      const headers = { "Content-Type": "application/json" };
      if (session && session.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      const [a, b] = fighters;
      const res = await fetch("/api/battle", {
        method: "POST",
        headers,
        signal: request.signal,
        body: JSON.stringify({
          f1: a.name, f2: b.name, u1: a.universe, u2: b.universe,
          ...settings, claims1: a.feats, claims2: b.feats,
        }),
      });
      const data = await res.json().catch(() => null);
      if (request.signal.aborted) return;
      if (res.ok && data) onFight({ result: data, fighters, settings });
      // Some errors are a short code plus a sentence written for the visitor.
      else setError((data && (data.message || data.error)) || "Something went wrong. Try again in a moment.");
    } catch {
      if (request.signal.aborted) return;
      setError("Couldn't reach the judge. Check your connection and try again.");
    }
    setLoading(false);
  }

  function cancelBattle() {
    requestRef.current?.abort();
    setLoading(false);
  }

  function openPreset(preset) {
    setError("");
    setNamesAsked(false);
    onFight({ result: preset.verdict, fighters: preset.fighters, preset: true });
  }

  // Back to the setup screen. A normal fight is still filled in; a preset's fighters replace
  // whatever was there only when asked for.
  function editFight() {
    if (fight.preset) {
      const fighters = fight.fighters.map(({ name, universe }) => ({ ...EMPTY_FIGHTER, name, universe }));
      onSetup((s) => ({ ...s, fighters }));
    }
    onFight(null);
  }

  function newBattle() {
    onSetup(EMPTY_SETUP);
    onFight(null);
  }

  const fighters = fight ? fight.fighters : setup.fighters;
  const names = fighters.map((f) => f.name.trim());
  const winner = fight ? winnerSide(fight.result, names[0], names[1]) : null;
  const scores = fight ? sideScores(fight.result, winner) : null;

  // What fighter `slot`'s half of the stage shows.
  function half(slot) {
    const fighter = fighters[slot - 1];
    const picture = pictures[slot - 1];
    return {
      image: fight && fight.preset ? fighter.image : picture.imageUrl,
      adjust: fighter.adjust,
      onImageFail: (url) => setFailedImages((f) => f.map((old, i) => (i === slot - 1 ? url : old))),
      content: fight || loading ? (
        <StageName name={names[slot - 1]} universe={fighter.universe.trim()} />
      ) : (
        <FighterEntry
          slot={slot}
          fighter={fighter}
          picture={picture}
          failedImage={failedImages[slot - 1]}
          nameMissing={namesAsked && !fighter.name.trim()}
          onChange={(patch) => updateFighter(slot, patch)}
        />
      ),
    };
  }

  return (
    <div className="arena">
      <div className="arena-top" ref={topRef}>
        <FightStage one={half(1)} two={half(2)} split={seamPosition(scores)} winner={winner} busy={loading} />
      </div>

      {loading && <Judging names={names} onCancel={cancelBattle} />}

      {!loading && !fight && (
        <div className="arena-setup">
          <div className="arena-panel">
            <div className="arena-feats">
              {[1, 2].map((slot) => (
                <FeatEditor key={slot} slot={slot} fighter={setup.fighters[slot - 1]} onChange={(patch) => updateFighter(slot, patch)} />
              ))}
            </div>
            <div className="arena-controls">
              {SETTINGS.map(({ key, label, options }) => (
                <ArenaSelect
                  key={key}
                  label={label}
                  options={options}
                  value={setup.settings[key]}
                  onChange={(value) => onSetup((s) => ({ ...s, settings: { ...s.settings, [key]: value } }))}
                />
              ))}
              <button type="button" className="fight-btn" onClick={simulate}>Simulate battle</button>
            </div>
          </div>
          {error && <p className="error-msg" role="alert" ref={errorRef}>{error}</p>}
        </div>
      )}

      {fight && (
        <VerdictPanel
          result={fight.result}
          names={names}
          feats={fight.fighters.flatMap((f) => f.feats || [])}
          settings={fight.settings ? SETTINGS.map(({ key }) => fight.settings[key]) : []}
          headingRef={headingRef}
          actions={(
            <>
              {fight.result.id && <ShareButton battleId={fight.result.id} />}
              <button type="button" className={fight.preset ? "btn" : "link-btn"} onClick={editFight}>
                {fight.preset ? "Set up this fight" : "Edit and rerun"}
              </button>
              {fight.preset ? (
                <button type="button" className="link-btn" onClick={() => onFight(null)}>
                  Close
                </button>
              ) : (
                <button type="button" className="link-btn" onClick={newBattle}>
                  New battle
                </button>
              )}
            </>
          )}
        >
          <DisagreeForm key={fight.result.id || fight.result.verdict_short} result={fight.result} names={names} />
        </VerdictPanel>
      )}

      <FeaturedFights onOpen={openPreset} disabled={loading} />
    </div>
  );
}
