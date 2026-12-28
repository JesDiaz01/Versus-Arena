// src/imageUpload.js
// Preparing a picture the visitor supplies for a fighter: tidying a pasted link, and
// shrinking an uploaded file in the browser. Nothing here is ever sent to the server.

// Unwraps a Google Images link and drops the wiki "/revision/" suffix, both of which
// people paste without noticing.
export function cleanImageUrl(url) {
  let s = url.trim();
  if (s.includes("imgurl=")) {
    try {
      const parsed = new URL(s);
      const inner = parsed.searchParams.get("imgurl");
      if (inner) s = decodeURIComponent(inner);
    } catch {
      const idx = s.indexOf("imgurl=");
      if (idx !== -1) {
        const after = s.slice(idx + 7);
        const end = after.indexOf("&");
        s = decodeURIComponent(end === -1 ? after : after.slice(0, end));
      }
    }
  }
  s = s.split("/revision/")[0];
  return s;
}

// --- User-upload image limits (cosmetic avatars only; never sent to the API) ---
// The override is purely a displayed avatar, so we downscale every upload hard and
// keep it small. Edge cap, a pre-decode guard (so a weak phone never decodes a giant
// file), and a backstop on the downscaled result.
const UPLOAD_MAX_EDGE = 512;                      // downscale: cap the longest edge, px
export const UPLOAD_PRE_DECODE_MAX = 25 * 1024 * 1024;   // reject BEFORE decoding (avoid OOM)
export const UPLOAD_STORED_MAX = 1024 * 1024;            // hard backstop on the downscaled result

// Decoded byte size of a data: URL, derived from its base64 payload length.
export function dataUrlBytes(dataUrl) {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  let padding = 0;
  if (b64.endsWith("==")) padding = 2;
  else if (b64.endsWith("=")) padding = 1;
  return Math.floor(b64.length * 3 / 4) - padding;
}

// Downscale a user-uploaded image File to a small avatar via an offscreen canvas.
// Caps the longest edge to UPLOAD_MAX_EDGE, preserves transparency (PNG out if the
// source has any alpha, smaller JPEG q0.85 otherwise), and resolves to a data: URL
// string - the exact format the rest of the app already stores for an override, so
// nothing downstream changes. Browser-native only; rejects on any decode/encode
// failure. Uses an object URL (not a base64 read) so a large file is never fully
// buffered as a string just to be decoded.
export function downscaleImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) { URL.revokeObjectURL(url); reject(new Error("empty image")); return; }
        const scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(srcW, srcH));
        const w = Math.max(1, Math.round(srcW * scale));
        const h = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);

        // Detect transparency on the downscaled canvas: if any pixel is not fully
        // opaque, keep alpha with PNG; otherwise use the smaller JPEG encoding.
        let hasAlpha = false;
        try {
          const px = ctx.getImageData(0, 0, w, h).data;
          for (let i = 3; i < px.length; i += 4) {
            if (px[i] < 255) { hasAlpha = true; break; }
          }
        } catch {
          hasAlpha = true; // sampling failed - default to lossless PNG, never crash
        }

        const out = hasAlpha
          ? canvas.toDataURL("image/png")
          : canvas.toDataURL("image/jpeg", 0.85);
        resolve(out);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode failed")); };
    img.src = url;
  });
}
