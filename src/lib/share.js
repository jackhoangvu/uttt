function toBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function encodeSharePayload(raw) {
  const bytes = new TextEncoder().encode(raw);
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeSharePayload(encoded) {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const safe = padded + "=".repeat((4 - (padded.length % 4 || 4)) % 4);
  const bytes = fromBase64(safe);
  return new TextDecoder().decode(bytes);
}

export function buildShareUrl(baseHref, rawState) {
  const url = new URL(baseHref);
  url.search = "";
  url.hash = `g=${encodeSharePayload(rawState)}`;
  return url.toString();
}

export function extractSharedStateFromHash(hash) {
  const value = String(hash || "").replace(/^#/, "");
  if (!value) return null;
  const params = new URLSearchParams(value);
  const payload = params.get("g");
  if (!payload) return null;
  return decodeSharePayload(payload);
}
