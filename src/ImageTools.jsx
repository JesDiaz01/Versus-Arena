// src/ImageTools.jsx
// The "Picture" button on a fighter's half of the stage: use your own image, and move or
// zoom whichever one is showing. An image chosen here is only ever displayed, never sent.
import { useId, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ImageUp, RotateCcw, Upload, X } from "lucide-react";
import { DEFAULT_ADJUST } from "./arenaSetup";
import {
  cleanImageUrl, dataUrlBytes, downscaleImage, UPLOAD_PRE_DECODE_MAX, UPLOAD_STORED_MAX,
} from "./imageUpload";

const SLIDERS = [
  { key: "y", label: "Up and down", min: 0, max: 100, step: 1 },
  { key: "x", label: "Side to side", min: 0, max: 100, step: 1 },
  { key: "zoom", label: "Zoom", min: 1, max: 3, step: 0.05 },
];

// Opens on the panel, not the link box, so a phone does not raise its keyboard over it.
function focusPanel(e) {
  e.preventDefault();
  e.currentTarget.focus();
}

export default function ImageTools({ slot, hasPicture, isOwn, adjust, onAdjust, onPick, onClear }) {
  const id = useId();
  const fileRef = useRef(null);
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState("");
  const moved = adjust.x !== DEFAULT_ADJUST.x || adjust.y !== DEFAULT_ADJUST.y || adjust.zoom !== DEFAULT_ADJUST.zoom;

  function pick(url) {
    setMsg("");
    setLink("");
    onPick(url);
  }

  function submitLink(e) {
    e.preventDefault();
    if (!link.trim()) return;
    const cleaned = cleanImageUrl(link);
    // Only an https image link is accepted. The value goes straight into an <img src>, so a
    // javascript:, data: or file: string is never what was meant, and the browser would
    // silently block plain http on this https site.
    let ok;
    try {
      ok = new URL(cleaned).protocol === "https:";
    } catch {
      ok = false;
    }
    if (!ok) {
      setMsg("That isn't an image link. Paste a full https:// address, or upload a file.");
      return;
    }
    pick(cleaned);
  }

  async function handleFile(e) {
    const file = e.target.files?.[0];
    // Cleared so picking the SAME file again still fires onChange after a rejection.
    e.target.value = "";
    if (!file) return;
    if (!file.type || !file.type.startsWith("image/")) {
      setMsg("That file isn't an image. Use a PNG, JPG or WebP.");
      return;
    }
    // Checked BEFORE decoding, so a phone never loads a giant image into memory.
    if (file.size > UPLOAD_PRE_DECODE_MAX) {
      setMsg("That file is too large to open. Use one under 25 MB.");
      return;
    }
    try {
      const dataUrl = await downscaleImage(file);
      if (!dataUrl || dataUrlBytes(dataUrl) > UPLOAD_STORED_MAX) {
        setMsg("That image is still too large after shrinking. Try a simpler one.");
        return;
      }
      pick(dataUrl);
    } catch {
      setMsg("That image couldn't be opened. Try a different one.");
    }
  }

  return (
    <Popover.Root onOpenChange={() => setMsg("")}>
      <Popover.Trigger className="stage-tool" aria-label={`Picture for fighter ${slot === 1 ? "one" : "two"}`}>
        <ImageUp size={16} aria-hidden="true" /> Picture
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover image-tools" align={slot === 1 ? "start" : "end"} sideOffset={8} collisionPadding={12} onOpenAutoFocus={focusPanel}>
          <form onSubmit={submitLink}>
            <label className="field-label" htmlFor={`${id}-link`}>Use your own picture</label>
            <div className="image-link">
              <input
                id={`${id}-link`}
                name={`fighter${slot}ImageLink`}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Paste an image link"
                autoComplete="off"
              />
              <button type="submit" className="btn small" disabled={!link.trim()}>Use</button>
            </div>
          </form>
          <button type="button" className="btn quiet small wide" onClick={() => fileRef.current?.click()}>
            <Upload size={15} aria-hidden="true" /> Upload a file
          </button>
          <input
            ref={fileRef}
            id={`${id}-file`}
            name={`fighter${slot}ImageFile`}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            aria-label="Upload a picture"
            onChange={handleFile}
            hidden
          />
          {msg && <p className="field-note" role="alert">{msg}</p>}

          {hasPicture && (
            <div className="image-sliders">
              {SLIDERS.map((s) => (
                <div key={s.key} className="image-slider">
                  <label htmlFor={`${id}-${s.key}`}>{s.label}</label>
                  <input
                    id={`${id}-${s.key}`}
                    name={`fighter${slot}Image${s.key}`}
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={adjust[s.key]}
                    onChange={(e) => onAdjust({ ...adjust, [s.key]: Number(e.target.value) })}
                  />
                </div>
              ))}
            </div>
          )}

          {(isOwn || (hasPicture && moved)) && (
            <div className="image-resets">
              {hasPicture && moved && (
                <button type="button" className="link-btn" onClick={() => onAdjust(DEFAULT_ADJUST)}>
                  <RotateCcw size={14} aria-hidden="true" /> Reset position
                </button>
              )}
              {isOwn && (
                <button type="button" className="link-btn" onClick={onClear}>
                  <X size={14} aria-hidden="true" /> Remove my picture
                </button>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
