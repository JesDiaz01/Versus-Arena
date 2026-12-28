import { useId, useState, useRef, useEffect, useEffectEvent } from "react";
import NavBar from "./NavBar";
import {
  amount, amountProblem, classifyTier, compareEnergy, compareMass, compareReaction, compareSpeed,
  ENERGY, ENERGY_TIERS, featText, fmtJoules, fmtLength, fmtMass, fmtNumber, fmtTime, LENGTH, MASS,
  powerOfTen, SPEED, TIME,
} from "./labMath";

/* ============================================================
   SHARED PARTS
   ============================================================ */
// A number box with its label and, when `units` is given, a unit menu beside it.
function NumberField({ label, value, onChange, units, unit, onUnit, placeholder = "0" }) {
  const id = useId();
  const problem = amountProblem(value);
  return (
    <div className="calc-row">
      <label className="calc-label" htmlFor={id}>{label}</label>
      <div className="calc-input-group">
        <input
          id={id}
          className="calc-input"
          type="number"
          min="0"
          step="any"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? id + "-note" : undefined}
        />
        {units && (
          <select className="calc-unit" aria-label={`${label} unit`} value={unit} onChange={(e) => onUnit(e.target.value)}>
            {units.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        )}
      </div>
      {problem && <p className="field-note" id={id + "-note"} role="alert">{problem}</p>}
    </div>
  );
}

// Copies a result for the arena's feat box. When the browser refuses, the text is shown so
// it can be copied by hand.
function CopyFeat({ text }) {
  const [state, setState] = useState("idle"); // idle | copied | manual

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("manual");
    }
  }

  return (
    <>
      <button type="button" className="calc-copy-btn" onClick={copy}>{state === "copied" ? "Copied" : "Copy as feat"}</button>
      {state === "manual" && (
        <textarea className="calc-input calc-copy-text" readOnly rows={3} value={text} aria-label="Feat to copy" onFocus={(e) => e.target.select()} />
      )}
    </>
  );
}

/* ============================================================
   1. KINETIC ENERGY
   ============================================================ */
function KineticEnergyCalc() {
  const [mass, setMass] = useState("");
  const [massUnit, setMassUnit] = useState("kg");
  const [speed, setSpeed] = useState("");
  const [speedUnit, setSpeedUnit] = useState("m/s");

  const kg = amount(mass, MASS[massUnit]);
  const ms = amount(speed, SPEED[speedUnit]);
  const joules = kg && ms ? 0.5 * kg * ms * ms : null;

  return (
    <div className="calc-card">
      <h3 className="calc-title">Kinetic Energy</h3>
      <p className="calc-desc">How hard a character hits, from their mass and speed. Doubling the speed quadruples the energy.</p>
      <NumberField label="Mass" value={mass} onChange={setMass} units={["kg", "g", "lb", "tons"]} unit={massUnit} onUnit={setMassUnit} />
      <NumberField label="Speed" value={speed} onChange={setSpeed} units={Object.keys(SPEED)} unit={speedUnit} onUnit={setSpeedUnit} />
      {joules && (
        <div className="calc-result">
          <div className="calc-result-main">{fmtJoules(joules)}</div>
          <div className="calc-result-sub">
            {[classifyTier(joules), compareEnergy(joules)].filter(Boolean).join(", ")}
            {ms >= SPEED["× light speed"] && <><br />{compareSpeed(ms)}</>}
          </div>
          <div className="calc-disclaimer">
            Raw kinetic energy only. Real destructive capacity also depends on durability,
            delivery, and area of effect; energy alone isn't a confirmed feat.
          </div>
          <CopyFeat text={featText.kinetic(joules)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   2. SPEED CONVERTER
   ============================================================ */
function SpeedConverter() {
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("mph");
  const ms = amount(value, SPEED[unit]);

  return (
    <div className="calc-card">
      <h3 className="calc-title">Speed Converter</h3>
      <p className="calc-desc">Translate any speed into every scale, from mph to fractions of light speed.</p>
      <NumberField label="Speed" value={value} onChange={setValue} units={Object.keys(SPEED)} unit={unit} onUnit={setUnit} />
      {ms && (
        <div className="calc-conversions">
          {[
            ["m/s", ms],
            ["km/h", ms / SPEED["km/h"]],
            ["mph", ms / SPEED.mph],
            ["Mach", ms / SPEED.Mach],
            ["% light speed", (ms / SPEED["× light speed"]) * 100],
          ].map(([label, converted]) => (
            <div key={label} className="conversion-row">
              <span className="conversion-label">{label}</span>
              <span className="conversion-value">{fmtNumber(converted)}</span>
            </div>
          ))}
          <CopyFeat text={featText.speed(ms)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   3. FEAT -> SPEED
   ============================================================ */
function FeatToSpeed() {
  const [dist, setDist] = useState("");
  const [distUnit, setDistUnit] = useState("m");
  const [time, setTime] = useState("");
  const [timeUnit, setTimeUnit] = useState("sec");

  const metres = amount(dist, LENGTH[distUnit]);
  const seconds = amount(time, TIME[timeUnit]);
  const ms = metres && seconds ? metres / seconds : null;

  return (
    <div className="calc-card">
      <h3 className="calc-title">Feat to Speed</h3>
      <p className="calc-desc">"Crossed X distance in Y time." The most common way to calc a character's real speed from a feat.</p>
      <NumberField label="Distance" value={dist} onChange={setDist} units={Object.keys(LENGTH)} unit={distUnit} onUnit={setDistUnit} />
      <NumberField label="Time" value={time} onChange={setTime} units={Object.keys(TIME)} unit={timeUnit} onUnit={setTimeUnit} />
      {ms && (
        <div className="calc-result">
          <div className="calc-result-main">{fmtNumber(ms)} m/s</div>
          <div className="calc-result-sub">{fmtNumber(ms / SPEED.mph)} mph · Mach {fmtNumber(ms / SPEED.Mach)}<br />{compareSpeed(ms)}</div>
          <CopyFeat text={featText.crossed(metres, seconds)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   4. LIFTING STRENGTH
   ============================================================ */
function LiftingStrength() {
  const [weight, setWeight] = useState("");
  const [unit, setUnit] = useState("kg");
  const kg = amount(weight, MASS[unit]);

  return (
    <div className="calc-card">
      <h3 className="calc-title">Lifting Strength</h3>
      <p className="calc-desc">"Lifted X tons." Convert a raw lifting feat into force and a real-world comparison.</p>
      <NumberField label="Weight Lifted" value={weight} onChange={setWeight} units={["kg", "lb", "tons", "kilotons"]} unit={unit} onUnit={setUnit} />
      {kg && (
        <div className="calc-result">
          <div className="calc-result-main">{fmtMass(kg)}</div>
          <div className="calc-result-sub">{fmtNumber(kg * 9.81)} N · like lifting {compareMass(kg)}</div>
          <CopyFeat text={featText.lift(kg)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   5. REACTION TIME
   ============================================================ */
function ReactionTime() {
  const [dist, setDist] = useState("");
  const [distUnit, setDistUnit] = useState("m");
  const [speed, setSpeed] = useState("");
  const [speedUnit, setSpeedUnit] = useState("m/s");

  const metres = amount(dist, LENGTH[distUnit]);
  const ms = amount(speed, SPEED[speedUnit]);
  const seconds = metres && ms ? metres / ms : null;

  return (
    <div className="calc-card">
      <h3 className="calc-title">Reaction Time</h3>
      <p className="calc-desc">"Dodged a bullet from X away." Calculate implied reaction speed from a dodge or block feat.</p>
      <NumberField label="Distance to Projectile" value={dist} onChange={setDist} units={["m", "km", "ft"]} unit={distUnit} onUnit={setDistUnit} />
      <NumberField label="Projectile Speed" value={speed} onChange={setSpeed} units={["m/s", "km/h", "mph", "Mach"]} unit={speedUnit} onUnit={setSpeedUnit} />
      {seconds && (
        <div className="calc-result">
          <div className="calc-result-main">{fmtTime(seconds)}</div>
          <div className="calc-result-sub">{compareReaction(seconds)}</div>
          <CopyFeat text={featText.reaction(metres, ms)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   6. DURABILITY (TANKING)
   ============================================================ */
function Durability() {
  const [energy, setEnergy] = useState("");
  const [unit, setUnit] = useState("J");
  const joules = amount(energy, ENERGY[unit]);

  return (
    <div className="calc-card">
      <h3 className="calc-title">Durability</h3>
      <p className="calc-desc">"Tanked an X-level attack and kept going." Turn an attack a character survived into a durability tier.</p>
      <NumberField label="Energy Survived" value={energy} onChange={setEnergy} units={Object.keys(ENERGY)} unit={unit} onUnit={setUnit} />
      {joules && (
        <div className="calc-result">
          <div className="calc-result-main">{classifyTier(joules)}</div>
          <div className="calc-result-sub">Withstood ≈ {fmtJoules(joules)}</div>
          <div className="calc-disclaimer">
            Durability scaling assumes the character took the full hit and survived. It doesn't
            account for dodging, blocking, intangibility, or regeneration; those are separate from raw toughness.
          </div>
          <CopyFeat text={featText.durability(joules)} />
        </div>
      )}
    </div>
  );
}

/* ============================================================
   7. IMAGE FEAT SCALER  (the big interactive one)
   ============================================================ */
const DESTRUCTION = [
  { label: "Fragmentation", jcc: 8, jm3: 8e6, hint: "cracked / broken apart" },
  { label: "Violent Fragmentation", jcc: 69, jm3: 6.9e7, hint: "shattered with force" },
  { label: "Pulverization", jcc: 214, jm3: 2.14e8, hint: "reduced to dust / powder" },
  { label: "Vaporization (rock)", jcc: 25700, jm3: 2.57e10, hint: "turned to vapor" },
];

// Every shape needs a diameter; `extra` is the second size it needs. volume(r, extra) in m³.
const SHAPES = [
  { key: "cone", label: "Cone (dust cloud / plume)", extra: "Height", volume: (r, h) => (Math.PI * r ** 2 * h) / 3 },
  { key: "cylinder", label: "Cylinder (column / pillar)", extra: "Height", volume: (r, h) => Math.PI * r ** 2 * h },
  { key: "hemisphere", label: "Hemisphere (dome blast)", volume: (r) => (2 * Math.PI * r ** 3) / 3 },
  { key: "sphere", label: "Sphere (fireball)", volume: (r) => (4 * Math.PI * r ** 3) / 3 },
  { key: "crater", label: "Crater (half-ellipsoid)", extra: "Depth", volume: (r, d) => (2 * Math.PI * r ** 2 * d) / 3 },
];

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CANVAS_WIDTH = 900;
const NO_SIZES = { Diameter: "", Height: "", Depth: "" };
const REFERENCE_COLOR = "#00e5ff";
const MEASURE_COLOR = "#39d353";

const lineLength = (line) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1);

// Drawn to a size on the SCREEN: a tall picture is shown much smaller than the canvas holding
// it, which would shrink the line and its label past reading.
function drawLine(ctx, line, color, label) {
  const { x1, y1, x2, y2 } = line;
  const px = ctx.canvas.width / (ctx.canvas.clientWidth || ctx.canvas.width);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3 * px;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.fillStyle = color;
  [[x1, y1], [x2, y2]].forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, 5 * px, 0, Math.PI * 2);
    ctx.fill();
  });
  if (label) {
    ctx.font = `bold ${15 * px}px 'Inter Variable', sans-serif`;
    const width = ctx.measureText(label).width + 12 * px;
    // Beside the middle of the line, but never off the edge of the picture.
    const x = Math.max(0, Math.min((x1 + x2) / 2 + 8 * px, ctx.canvas.width - width));
    const y = Math.max(0, (y1 + y2) / 2 - 22 * px);
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.fillRect(x, y, width, 22 * px);
    ctx.fillStyle = color;
    ctx.fillText(label, x + 6 * px, y + 16 * px);
  }
}

function ImageFeatScaler() {
  const [image, setImage] = useState(null); // a loaded <img>, or null
  const [imageError, setImageError] = useState("");
  const [mode, setMode] = useState("reference"); // 'reference' | 'measure'

  const [referenceLine, setReferenceLine] = useState(null);
  const [referenceLength, setReferenceLength] = useState("");
  const [refUnit, setRefUnit] = useState("m");
  // Each measurement: { line, override }, where override is a real length in meters typed by
  // hand. It always wins over the length read from the picture.
  const [measures, setMeasures] = useState([]);
  const [drag, setDrag] = useState(null); // the line being drawn right now

  const [shapeKey, setShapeKey] = useState("cone");
  const [sizes, setSizes] = useState(NO_SIZES);
  const [destrIdx, setDestrIdx] = useState(2); // default pulverization

  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const materialId = useId();
  const shapeId = useId();

  // Size the canvas to a newly loaded picture.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !image) return;
    const scale = Math.min(1, MAX_CANVAS_WIDTH / image.naturalWidth);
    c.width = Math.max(1, Math.round(image.naturalWidth * scale));
    c.height = Math.max(1, Math.round(image.naturalHeight * scale));
  }, [image]);

  // Redraw everything whenever anything visual changes
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !image) return;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    if (referenceLine) drawLine(ctx, referenceLine, REFERENCE_COLOR, referenceLength ? `REF: ${referenceLength}${refUnit}` : "REF");
    measures.forEach((m, i) => drawLine(ctx, m.line, MEASURE_COLOR, `M${i + 1}`));
    if (drag) drawLine(ctx, drag, mode === "reference" ? REFERENCE_COLOR : MEASURE_COLOR);
  }, [image, referenceLine, referenceLength, refUnit, measures, drag, mode]);

  // Where the pointer is on the picture, kept inside it when a drag runs past the edge.
  function pointAt(e) {
    const c = canvasRef.current;
    const rect = c.getBoundingClientRect();
    const within = (v, max) => Math.max(0, Math.min(v, max));
    return {
      x: within(((e.clientX - rect.left) * c.width) / rect.width, c.width),
      y: within(((e.clientY - rect.top) * c.height) / rect.height, c.height),
    };
  }

  function handlePointerDown(e) {
    // One line at a time: ignore a second finger and the right mouse button.
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    const { x, y } = pointAt(e);
    setDrag({ x1: x, y1: y, x2: x, y2: y });
    try { canvasRef.current.setPointerCapture(e.pointerId); } catch { /* the drag still works inside the canvas */ }
  }
  function handlePointerMove(e) {
    if (!drag || !e.isPrimary) return;
    e.preventDefault();
    const { x, y } = pointAt(e);
    setDrag({ ...drag, x2: x, y2: y });
  }
  function handlePointerUp(e) {
    if (!drag || !e.isPrimary) return;
    e.preventDefault();
    const { x, y } = pointAt(e);
    const line = { ...drag, x2: x, y2: y };
    setDrag(null);
    if (lineLength(line) < 4) return; // a stray click, not a line
    if (mode === "reference") setReferenceLine(line);
    else setMeasures((prev) => [...prev, { line, override: "" }]);
  }

  // Back to a blank tool, showing `next` (a loaded picture, or null for the upload box).
  function startWith(next) {
    setImage(next);
    setImageError("");
    setReferenceLine(null);
    setReferenceLength("");
    setMeasures([]);
    setDrag(null);
    setMode("reference");
    setSizes(NO_SIZES);
  }

  function handleFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file again after a problem still counts
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) { setImageError("That image is too large. Use one under 8 MB."); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); startWith(img); };
    img.onerror = () => { URL.revokeObjectURL(url); setImageError("That image couldn't be opened. Try a different PNG, JPG or WebP."); };
    img.src = url;
  }

  // Undo the most recent thing: a measurement first (if any), otherwise the reference line.
  function undoLast() {
    if (measures.length > 0) setMeasures(measures.slice(0, -1));
    else setReferenceLine(null);
  }

  // Ctrl+Z / Cmd+Z does the same, except while typing, where it belongs to the text box.
  const onKeyDown = useEffectEvent((e) => {
    if (!image || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
    if (e.target.closest?.("input, textarea")) return;
    e.preventDefault();
    undoLast();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function setOverride(index, override) {
    setMeasures((prev) => prev.map((m, i) => (i === index ? { ...m, override } : m)));
  }

  // ---- derived scaling ----
  const refMetres = amount(referenceLength, LENGTH[refUnit]);
  const metresPerPixel = refMetres && referenceLine ? refMetres / lineLength(referenceLine) : null;

  // ---- energy ----
  const shape = SHAPES.find((s) => s.key === shapeKey);
  const needs = ["Diameter", shape.extra].filter(Boolean);
  const across = amount(sizes.Diameter);
  const extra = shape.extra ? amount(sizes[shape.extra]) : null;
  const volume = across && (extra || !shape.extra) ? shape.volume(across / 2, extra) : null;
  const destruction = DESTRUCTION[destrIdx];
  const energy = volume ? volume * destruction.jm3 : null;

  function describeFeat() {
    const second = shape.extra ? `, ${fmtLength(extra)} ${shape.extra === "Height" ? "tall" : "deep"}` : "";
    return featText.image(`${shape.key === "crater" ? "Crater" : "Blast"} ${fmtLength(across)} across${second}`, energy);
  }

  return (
    <div className="calc-card calc-card-wide scaler-card">
      <h3 className="calc-title">Image Feat Scaler</h3>
      <p className="calc-desc">
        Upload a feat image, draw a line over something of known size to set the scale, then measure
        the explosion, crater, or blast. The tool turns that into a real size, then an energy and a destruction tier.
        Your image stays in your browser; it is never uploaded to a server.
      </p>

      <ol className="scaler-steps">
        <li><strong>Upload</strong> a screenshot or panel of the feat.</li>
        <li><strong>Set reference:</strong> draw a line over something of known size (a person ≈ 1.8 m, a door ≈ 2 m) and type its real length.</li>
        <li><strong>Measure:</strong> draw lines on the feat itself (height, diameter, depth).</li>
        <li><strong>Scale it:</strong> pick a shape + material to get the energy.</li>
      </ol>

      <div className="scaler-warning">
        <strong>Same-distance rule:</strong> your reference object and the feat must sit at roughly
        the same distance from the camera. Scaling a nearby object against a faraway one (like a
        person standing in front of a distant mountain) gives wildly wrong results because of
        perspective. For accurate feats, use a reference that's right next to (or inside) what you're measuring.
      </div>

      {!image && (
        <>
          <button type="button" className="scaler-dropzone" onClick={() => fileInputRef.current?.click()}>
            <span className="dropzone-text">Click to upload a feat image</span>
            <span className="dropzone-sub">PNG, JPG or WebP, up to 8 MB. It stays on your device.</span>
          </button>
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                 aria-label="Upload a feat image" onChange={handleFile} hidden />
          {imageError && <p className="field-note" role="alert">{imageError}</p>}
        </>
      )}

      {image && (
        <>
          <div className="scaler-toolbar">
            <div className="scaler-mode-group">
              {[["reference", "1. Set reference"], ["measure", "2. Measure"]].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`scaler-mode-btn ${mode === key ? "active" : ""}`}
                  aria-pressed={mode === key}
                  onClick={() => setMode(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="scaler-actions">
              <button type="button" className="scaler-btn" onClick={undoLast} disabled={!referenceLine && measures.length === 0} title="Undo last line (Ctrl+Z)">↶ Undo last</button>
              <button type="button" className="scaler-btn" onClick={() => startWith(null)}>New image</button>
            </div>
          </div>

          <div className="scaler-hint-bar">
            {mode === "reference"
              ? "Draw a line over something of known real-world size, then enter that size below."
              : "Draw lines on the feat you want to measure. Each line becomes a measurement."}
          </div>

          <div className="scaler-canvas-wrap">
            <canvas
              ref={canvasRef}
              className="scaler-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => setDrag(null)}
            />
          </div>

          <div className="scaler-ref-row">
            <NumberField
              label="Reference real length"
              value={referenceLength}
              onChange={setReferenceLength}
              units={Object.keys(LENGTH)}
              unit={refUnit}
              onUnit={setRefUnit}
              placeholder="e.g. 1.8"
            />
            <div className="scaler-scale-status">
              {!referenceLine && "No reference line yet. Choose \"1. Set reference\" and draw one."}
              {referenceLine && (metresPerPixel
                ? `Scale set: 1 pixel ≈ ${fmtLength(metresPerPixel)}`
                : "Reference line drawn. Now enter its real length above.")}
            </div>
          </div>

          {measures.length > 0 && (
            <div className="measure-chips">
              {measures.map(({ line, override }, i) => {
                const typed = amount(override);
                const metres = typed ?? (metresPerPixel && lineLength(line) * metresPerPixel);
                return (
                  <div key={i} className="measure-chip">
                    <div className="chip-top">
                      <span className="chip-name">M{i + 1}</span>
                      <span className="chip-value">
                        {metres ? fmtLength(metres) : "set reference or type a value"}
                        {typed && <span className="chip-manual-tag">manual</span>}
                      </span>
                      {metres && (
                        <span className="chip-assign">
                          {needs.map((size) => (
                            <button key={size} type="button" onClick={() => setSizes({ ...sizes, [size]: String(Number(metres.toPrecision(6))) })}>→ {size}</button>
                          ))}
                        </span>
                      )}
                      <button
                        type="button"
                        className="chip-delete"
                        onClick={() => setMeasures(measures.filter((_, n) => n !== i))}
                        aria-label={`Delete measurement ${i + 1}`}
                        title="Delete this measurement"
                      >×</button>
                    </div>
                    <div className="chip-override">
                      <span className="chip-override-label">Override (m):</span>
                      <input
                        className="chip-override-input"
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`Real length of measurement ${i + 1} in meters`}
                        value={override}
                        onChange={(e) => setOverride(i, e.target.value)}
                        placeholder={metresPerPixel ? "use measured" : "type real meters"}
                      />
                      {override && (
                        <button type="button" className="chip-override-clear" onClick={() => setOverride(i, "")} aria-label={`Use the measured length for measurement ${i + 1}`} title="Clear override, use measured value">↺</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* energy section */}
          <div className="scaler-energy">
            <div className="scaler-energy-title">Scale to Energy</div>
            <p className="scaler-energy-note">
              Fill these in by measuring on the image above (use the <strong>→ Diameter</strong> style
              buttons on each measurement), or just type the values directly if you already know the real
              size from a databook, wiki, or stated figure.
            </p>

            <div className="calc-row">
              <label className="calc-label" htmlFor={shapeId}>Feat shape</label>
              <select id={shapeId} className="calc-unit calc-unit-full" value={shapeKey} onChange={(e) => setShapeKey(e.target.value)}>
                {SHAPES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>

            <div className="scaler-dim-grid">
              {needs.map((size) => (
                <NumberField key={size} label={`${size} (m)`} value={sizes[size]} onChange={(value) => setSizes({ ...sizes, [size]: value })} />
              ))}
            </div>

            <div className="calc-row">
              <label className="calc-label" htmlFor={materialId}>Material / destruction type</label>
              <select id={materialId} className="calc-unit calc-unit-full" value={destrIdx} onChange={(e) => setDestrIdx(Number(e.target.value))}>
                {DESTRUCTION.map((d, i) => (
                  <option key={d.label} value={i}>{d.label} ({d.jcc} J/cc): {d.hint}</option>
                ))}
              </select>
            </div>

            {energy && (
              <div className="calc-result">
                <div className="calc-result-main">{fmtJoules(energy)}</div>
                <div className="calc-result-sub">
                  Volume ≈ {fmtNumber(volume)} m³ · <strong>{classifyTier(energy)}</strong>
                </div>
                <div className="calc-disclaimer">
                  Scaling estimate only. Assumes idealized geometry and uniform material, and measures
                  demonstrated energy, not durability, delivery, or hax. Reference accuracy decides everything.
                </div>
                <CopyFeat text={describeFeat()} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================
   ENERGY TIER REFERENCE CHART
   ============================================================ */
function EnergyTierChart() {
  return (
    <div className="calc-card calc-card-wide">
      <h3 className="calc-title">Energy Tier Reference</h3>
      <p className="calc-desc">
        Look up which destruction tier an energy number from the tools above lands in.
        We compare the <em>physical result</em> of a feat, not the type of energy (ki, cursed energy, chakra all count the same here).
      </p>
      <div className="tier-table">
        <div className="tier-header">
          <span>Tier</span>
          <span>Energy Range</span>
          <span>Example Feat</span>
        </div>
        {ENERGY_TIERS.map((t, i) => (
          <div key={t.tier} className="tier-row">
            <span className="tier-name">{t.tier}</span>
            <span className="tier-range">
              {powerOfTen(t.min)} {ENERGY_TIERS[i + 1] ? `to ${powerOfTen(ENERGY_TIERS[i + 1].min)} J` : "J and up"}
            </span>
            <span className="tier-example">{t.example}</span>
          </div>
        ))}
      </div>
      <div className="calc-disclaimer">
        These tiers measure demonstrated energy output, not whether a character can survive,
        deliver, or bypass durability. Hax (reality warping, soul attacks, etc.) sit outside raw energy entirely.
      </div>
    </div>
  );
}

/* ============================================================
   PAGE
   ============================================================ */
export default function Tools({ onNavigate }) {
  return (
    <div className="tools-page">
      <NavBar onNavigate={onNavigate} active="tools" />

      <div className="tools-container">
        <h1 className="about-title">The Lab</h1>
        <p className="tools-intro">
          Calculators for striking power, speed, strength and reaction time, plus a tool that
          measures a feat straight from an image. Any result can be copied into a battle as a
          custom feat.
        </p>

        <div className="calc-grid">
          <KineticEnergyCalc />
          <SpeedConverter />
          <FeatToSpeed />
          <LiftingStrength />
          <ReactionTime />
          <Durability />
        </div>

        <p className="tools-note">
          A character like the Flash may be physically average, but kinetic energy scales with the
          square of velocity, so at Mach 20 even a 70kg body carries the energy of a bomb. Raw
          energy is still only part of the picture: the character also has to survive their own
          output and land it on the target.
        </p>

        <ImageFeatScaler />

        <EnergyTierChart />
      </div>
    </div>
  );
}
