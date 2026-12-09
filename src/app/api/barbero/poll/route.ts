import { barberFromToken, tokenFromRequest } from "@/lib/barber-auth";
import { preflight, reply } from "@/lib/barber-http";
import { newBookingsFor } from "@/lib/barber-portal";

export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  return preflight(request);
}

/**
 * New reservations for the signed-in barber, for notifications.
 *   GET /api/barbero/poll?after=<last reservation id seen>   (preferred: exact, nothing repeats)
 *   GET /api/barbero/poll?since=<ISO time or epoch ms>
 * Authorization: Bearer <token> (app) or the portal cookie (web). Answers { bookings, latestId, now }.
 */
export async function GET(request: Request) {
  try {
    const barber = await barberFromToken(tokenFromRequest(request));
    if (!barber) return reply(request, { ok: false, error: "Tu sesión terminó. Ingresa de nuevo.", expired: true }, 401);
    const params = new URL(request.url).searchParams;
    const afterParam = params.get("after");
    const after = afterParam && /^\d{1,10}$/.test(afterParam) ? Number(afterParam) : null;
    return reply(request, { ok: true, ...(await newBookingsFor(barber.id, params.get("since"), after)) });
  } catch (error) {
    console.error("Barber poll error:", error);
    return reply(request, { ok: false, error: "No pudimos revisar las reservas." }, 503);
  }
}
