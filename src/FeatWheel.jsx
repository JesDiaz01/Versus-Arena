import { useState, useRef, useEffect } from "react";
import "./FeatWheel.css";

const WHEEL_COLORS = ["#FFFFFF", "#F7F2E6", "#FFFFFF", "#EFE7D4"];
const CX = 160;
const CY = 160;
const SEG_R = 140;
const RIM_R = 145;
const HUB_R = 30;
const TEXT_R = 108;
const LABEL_INNER_STOP = HUB_R + 6;  // labels may not cross this radius
const LABEL_MAX_LEN = TEXT_R - LABEL_INNER_STOP;
const CHAR_W = 0.57;                 // average glyph width in em. Guess too wide and a label that fits is stretched

// For visitors who ask their device for less motion, the wheel shows its result after a
// short beat instead of turning for four seconds.
function wantsStill() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function toCartesian(angleDeg, r) {
  const rad = (angleDeg - 90) * Math.PI / 180;
  return { x: CX + r * Math.cos(rad), y: CY + r * Math.sin(rad) };
}

function buildSegPath(i, n) {
  const seg = 360 / n;
  const s = toCartesian(i * seg, SEG_R);
  const e = toCartesian((i + 1) * seg, SEG_R);
  const large = seg > 180 ? 1 : 0;
  return "M " + CX + " " + CY +
    " L " + s.x + " " + s.y +
    " A " + SEG_R + " " + SEG_R + " 0 " + large + " 1 " + e.x + " " + e.y +
    " Z";
}

export default function FeatWheel({ title, items, onSpinStart, onResult, size, autoSpin, onAdvanceRequest, hubLabel }) {
  size = size || 320;
  const n = items.length;
  const segAngle = 360 / n;
  const fontSize = n > 50 ? 4.2 : n > 30 ? 6 : 9;

  const [currentRotation, setCurrentRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [hasSpun, setHasSpun] = useState(false);
  const [landedItem, setLandedItem] = useState(null);
  const rotationRef = useRef(0);
  const wheelRef = useRef(null);
  const hubRef = useRef(null);
  const didAutoSpin = useRef(false);
  // False once this wheel has left the page, so a spin still in the air when the player
  // walks away can't report its result into the next run.
  const mountedRef = useRef(false);

  // When mounted as the next feat (advanced into), spin immediately so a single
  // hub click both advances and spins. The ref guard keeps StrictMode's dev
  // double-invoke from spinning twice. The hub that was pressed went away with the last
  // wheel, so this one takes the focus and a keyboard player can press on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(function() {
    mountedRef.current = true;
    if (autoSpin && !didAutoSpin.current) {
      didAutoSpin.current = true;
      hubRef.current.focus({ preventScroll: true });
      handleSpin();
    }
    return function() { mountedRef.current = false; };
  }, []);

  // The hub is the only control: spin the current wheel if it has not spun yet,
  // otherwise ask the parent to advance (which mounts and auto-spins the next).
  function handleHubClick() {
    if (spinning) return;
    if (!hasSpun) handleSpin();
    else if (onAdvanceRequest) onAdvanceRequest();
  }

  function handleHubKey(e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); // Space would scroll the page
    if (!e.repeat) handleHubClick();
  }

  function handleSpin() {
    if (spinning || hasSpun) return;
    setHasSpun(true);

    const winnerIndex = Math.floor(Math.random() * n);
    const rawTarget = -((winnerIndex + 0.5) * segAngle);
    const desiredMod = ((rawTarget % 360) + 360) % 360;
    const minRot = rotationRef.current + 6 * 360;
    const cycles = Math.ceil((minRot - desiredMod) / 360);
    const newRotation = desiredMod + cycles * 360;

    rotationRef.current = newRotation;
    setCurrentRotation(newRotation);
    setSpinning(true);
    setLandedItem(null);
    onSpinStart();

    var done = false;
    function finish() {
      if (done || !mountedRef.current) return;
      done = true;
      var winner = items[winnerIndex];
      setSpinning(false);
      setLandedItem(winner);
      onResult(winner);
    }

    if (wheelRef.current) {
      wheelRef.current.addEventListener("transitionend", finish, { once: true });
    }
    setTimeout(finish, wantsStill() ? 600 : 4400);
  }

  return (
    <div className="fw-wrapper">
      {title && <div className="fw-title">{title}</div>}
      <svg
        viewBox="0 0 320 320"
        className="fw-svg"
        style={{
          width: "100%",
          height: "auto",
          maxWidth: size + "px",
          display: "block",
          margin: "0 auto"
        }}
      >
        {/* Rotating wheel group */}
        <g
          ref={wheelRef}
          style={{
            transform: "rotate(" + currentRotation + "deg)",
            transformBox: "fill-box",
            transformOrigin: "center",
            transition: spinning && !wantsStill()
              ? "transform 4.2s cubic-bezier(0.12,0.84,0.22,1)"
              : "none"
          }}
        >
          {items.map(function(item, i) {
            return (
              <path
                key={i}
                d={buildSegPath(i, n)}
                fill={WHEEL_COLORS[i % 4]}
                stroke="#D9CDAD"
                strokeWidth="0.6"
              />
            );
          })}

          {items.map(function(item, i) {
            var svgAngle = (i + 0.5) * segAngle - 90;
            var clampLabel = item.length * fontSize * CHAR_W > LABEL_MAX_LEN;
            return (
              <g
                key={i}
                transform={"translate(" + CX + "," + CY + ") rotate(" + svgAngle + ")"}
              >
                <text
                  x={TEXT_R}
                  y={0}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={fontSize}
                  fill="var(--ink)"
                  fontWeight="600"
                  fontFamily="Inter Variable, sans-serif"
                  textLength={clampLabel ? LABEL_MAX_LEN : undefined}
                  lengthAdjust={clampLabel ? "spacingAndGlyphs" : undefined}
                >
                  {item}
                </text>
              </g>
            );
          })}

          {/* Outer gold rim */}
          <circle cx={CX} cy={CY} r={RIM_R} fill="none" stroke="#B8860B" strokeWidth="10" />
          {/* Rim inner highlight */}
          <circle cx={CX} cy={CY} r={SEG_R} fill="none" stroke="#D4A017" strokeWidth="2" />
        </g>

        {/* Fixed pointer — ink triangle at top center pointing down into wheel */}
        <polygon points="152,4 168,4 160,22" fill="var(--ink)" />

        {/* Fixed center hub: the wheel's button */}
        <g
          ref={hubRef}
          className="fw-hub"
          role="button"
          tabIndex={0}
          aria-label={hubLabel || "Spin"}
          aria-disabled={spinning}
          onClick={handleHubClick}
          onKeyDown={handleHubKey}
          style={{ cursor: spinning ? "default" : "pointer" }}
        >
          <circle className="fw-hub-ring" cx={CX} cy={CY} r={HUB_R + 3} />
          <circle cx={CX} cy={CY} r={HUB_R} fill="var(--ink)" opacity={spinning ? 0.65 : 1} />
          <text
            x={CX}
            y={CY}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="white"
            fontFamily="Cinzel Variable, serif"
            fontSize="12"
            fontWeight="700"
            style={{ pointerEvents: "none", userSelect: "none" }}
          >
            {hubLabel || "Spin"}
          </text>
        </g>
      </svg>

      <div className="fw-result" aria-live="polite">
        {landedItem ? (
          <>
            <span className="fw-result-label">Landed: </span>
            <strong className="fw-result-value">{landedItem}</strong>
          </>
        ) : (
          <span className="fw-result-placeholder">&nbsp;</span>
        )}
      </div>
    </div>
  );
}
