import { syncAll } from "@/lib/billing";
import { pruneDevices } from "@/lib/fcm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Daily check (vercel.json → crons; Vercel runs crons only on the production deployment). Re-reads every
// Mercado Pago subscription and applies trial expiry / suspension to every shop. Vercel calls it with
// "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set, the route does nothing.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 });
  }
  try {
    await pruneDevices().catch((error) => console.error("Device prune error:", error instanceof Error ? error.message : error));
    return Response.json({ ok: true, ...(await syncAll()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Billing cron error:", error instanceof Error ? error.message : error);
    return Response.json({ ok: false }, { status: 500 });
  }
}
