import { clientIp } from "@/lib/barber-http";
import { ipAllowed } from "@/lib/club";
import { shopBySlug } from "@/lib/shop";
import { handleDepositNotification } from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Mercado Pago notifications for DEPOSITS paid into a shop's own account: /api/mp/abono-webhook?shop=<slug>
// (set as notification_url on each checkout). The notification only says WHAT changed; the payment is
// read again from Mercado Pago with THAT shop's token (lib/shop-mp), and only counts when it belongs to
// that account and to one of that shop's reservations, so a forged call cannot mark anything as paid.
// The platform subscription has its own webhook (/api/mp/webhook) and token; they never mix.
export async function POST(request: Request) {
  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as { type?: string; topic?: string; data?: { id?: string | number } } | null;
  const dataId = url.searchParams.get("data.id") ?? url.searchParams.get("id") ?? (body?.data?.id !== undefined ? String(body.data.id) : null);
  const topic = url.searchParams.get("type") ?? url.searchParams.get("topic") ?? body?.type ?? body?.topic ?? "";
  if (!ipAllowed(`mp-abono-webhook:${clientIp(request)}`, 600)) return json({ ok: false }, 429);
  if (!dataId || !/^[\w-]{1,64}$/.test(dataId)) return json({ ok: true, ignored: true });
  const shop = await shopBySlug(url.searchParams.get("shop")).catch(() => null);
  if (!shop) return json({ ok: true, ignored: true });
  try {
    const result = await handleDepositNotification(shop.id, topic, dataId);
    return json({ ok: true, handled: result.handled });
  } catch (error) {
    // 500 makes Mercado Pago retry later.
    console.error("Deposit webhook error:", error instanceof Error ? error.message : error);
    return json({ ok: false }, 500);
  }
}

/** Mercado Pago sometimes checks the URL with GET. */
export function GET() {
  return json({ ok: true });
}
