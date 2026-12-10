import { barberFromToken, tokenFromRequest } from "@/lib/barber-auth";
import { cookieRequestAllowed, corsHeaders, preflight, reply } from "@/lib/barber-http";
import { receiptFor } from "@/lib/barber-portal";

export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  return preflight(request);
}

/** The payment screenshot of one of the barber's own reservations. */
export async function POST(request: Request) {
  try {
    if (!cookieRequestAllowed(request)) return reply(request, { error: "Solicitud no válida." }, 403);
    const barber = await barberFromToken(tokenFromRequest(request));
    if (!barber) return reply(request, { error: "Tu sesión terminó. Ingresa de nuevo." }, 401);
    const body = await request.json().catch(() => null);
    const receipt = await receiptFor(barber, Number(body?.id));
    if (!receipt) return reply(request, { error: "Esta reserva no tiene comprobante." }, 404);
    return new Response(new Uint8Array(receipt.data), { headers: { "Content-Type": receipt.mimeType, "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff", ...corsHeaders(request) } });
  } catch (error) {
    console.error("Barber receipt error:", error);
    return reply(request, { error: "No pudimos abrir el comprobante." }, 503);
  }
}
