// src/FightStage.jsx
// The split stage: fighter one on paper, fighter two on ink, a slanted gold seam between
// them. It is the arena's input screen, its loading screen, and its result. When a verdict
// lands the seam slides toward the loser, so the shape of the stage says how one-sided the
// fight was. Presentation only; whatever each fighter's half should hold is passed in.
import { useState } from "react";
import { DEFAULT_ADJUST } from "./arenaSetup";

// Shown until a fighter has a picture: preset art reduced to an outline by the stylesheet.
const OUTLINES = { one: "/presets/gojo.webp", two: "/presets/sukuna.webp" };

function StagePhoto({ side, url, adjust, onFail }) {
  // Remembers WHICH url failed, so a new one gets its own chance to load.
  const [failedUrl, setFailedUrl] = useState(null);
  // Width over height, known once a picture has loaded. Tall ones are framed by it, so a
  // picture stays hidden until then instead of jumping into place.
  const [loaded, setLoaded] = useState({ url: null, aspect: null });
  const a = adjust || DEFAULT_ADJUST;
  const usable = url && url !== failedUrl;
  const aspect = loaded.url === url ? loaded.aspect : null;
  // A tall picture is a whole figure, with the head at the very top: the same setting starts
  // higher up there, and still reaches all the way down.
  const figure = aspect !== null && aspect < 0.72;
  const y = figure ? 100 * (a.y / 100) ** 2.2 : a.y;

  function handleError() {
    setFailedUrl(url);
    if (onFail) onFail(url);
  }

  return (
    <div className={"stage-photo" + (usable ? "" : " empty")}>
      {usable ? (
        <img
          key={url}
          className={figure ? "figure" : undefined}
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          onError={handleError}
          onLoad={(e) => setLoaded({ url, aspect: e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1 })}
          style={{
            ...(aspect ? { "--aspect": aspect } : { opacity: 0, animation: "none" }),
            "--x": a.x / 100,
            objectPosition: `${a.x}% ${y}%`,
            transform: `scale(${a.zoom})`,
            transformOrigin: `${a.x}% ${y}%`,
          }}
        />
      ) : (
        <img key="outline" src={OUTLINES[side]} alt="" />
      )}
    </div>
  );
}

// one / two: { image, adjust, onImageFail, content }. split: seam position in percent.
// winner: 1, 2 or null.
export default function FightStage({ one, two, split = 50, winner = null, busy = false }) {
  const outcome = (side) => (winner ? (winner === side ? " winner" : " loser") : "");
  return (
    <div className={"stage" + (busy ? " busy" : "")} style={{ "--split": `${split}%` }}>
      <div className={"stage-half one" + outcome(1)}>
        <StagePhoto side="one" url={one.image} adjust={one.adjust} onFail={one.onImageFail} />
        <div className="stage-content">{one.content}</div>
      </div>
      <div className={"stage-half two" + outcome(2)}>
        <StagePhoto side="two" url={two.image} adjust={two.adjust} onFail={two.onImageFail} />
        <div className="stage-content">{two.content}</div>
      </div>
      <div className="stage-seam" aria-hidden="true" />
      <div className="stage-vs" aria-hidden="true"><span>VS</span></div>
    </div>
  );
}

// A fighter's half once the fight is being judged or is settled: score, name, universe.
export function StageName({ name, universe, score }) {
  return (
    <>
      {typeof score === "number" && (
        <div className="stage-score">{score}<span>/100</span></div>
      )}
      <div className={"stage-name" + (name.length > 18 ? " long" : "")}>{name}</div>
      {universe && <div className="stage-from">{universe}</div>}
    </>
  );
}
