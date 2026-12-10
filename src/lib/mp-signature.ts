import { createHmac, timingSafeEqual } from "node:crypto";

// Mercado Pago webhook signature (header x-signature: "ts=<unix>,v1=<hex>"). Mercado Pago signs the
// manifest "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" with HMAC-SHA256 and the application's
// secret key ("Tus integraciones" › Webhooks). data.id comes from the notification URL's query string and
// is lower-cased when alphanumeric. Parts that are missing are left out of the manifest.

export function signatureManifest(dataId: string | null, requestId: string | null, ts: string) {
  let manifest = "";
  if (dataId) manifest += `id:${/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;
  return manifest;
}

export function parseSignature(header: string | null) {
  const parts: Record<string, string> = {};
  for (const piece of (header ?? "").split(",")) {
    const [key, ...rest] = piece.split("=");
    if (key && rest.length) parts[key.trim()] = rest.join("=").trim();
  }
  return parts.ts && parts.v1 ? { ts: parts.ts, v1: parts.v1 } : null;
}

/** True when the notification was signed with `secret`. */
export function validSignature(input: { header: string | null; requestId: string | null; dataId: string | null; secret: string }) {
  const parsed = parseSignature(input.header);
  if (!parsed || !/^[0-9a-f]{64}$/i.test(parsed.v1)) return false;
  const expected = createHmac("sha256", input.secret).update(signatureManifest(input.dataId, input.requestId, parsed.ts)).digest("hex");
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(parsed.v1.toLowerCase(), "hex"));
}

/** Signs a manifest the way Mercado Pago does (used by the tests to fake a notification). */
export function sign(secret: string, dataId: string | null, requestId: string | null, ts: string) {
  return `ts=${ts},v1=${createHmac("sha256", secret).update(signatureManifest(dataId, requestId, ts)).digest("hex")}`;
}
