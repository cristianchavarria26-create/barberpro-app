// Response helpers for the barber portal API. The Android app (Capacitor) runs its shell at
// https://localhost (or capacitor://localhost), so those origins may call the API with a Bearer token.
// Cookies are never accepted cross-origin: credentials stay off, and the token must come in the header.

const APP_ORIGINS = new Set(["https://localhost", "http://localhost", "capacitor://localhost"]);

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  if (!APP_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function reply(request: Request, body: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...corsHeaders(request), ...extra } });
}

export function preflight(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

/** Requests that ride on the cookie must come from this same site; Bearer requests carry their own proof. */
export function cookieRequestAllowed(request: Request) {
  if (/^Bearer\s+/i.test(request.headers.get("authorization") ?? "")) return true;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
  } catch {
    return false;
  }
}

export function clientIp(request: Request) {
  return (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
}
