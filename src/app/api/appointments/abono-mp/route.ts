import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { appointments } from "@/db/schema";
import { clientIp } from "@/lib/barber-http";
import { ipAllowed } from "@/lib/club";
import { brandOf, getSiteData } from "@/lib/data";
import { publicShop } from "@/lib/public-shop";
import { siteUrl } from "@/lib/seo";
import { checkDeposit, ShopMpError, startDepositCheckout } from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The customer pays their reservation's deposit with Mercado Pago, into the shop's own account.
 *   POST { shop, id, token, action: "start" } → { url }   (Mercado Pago Checkout Pro)
 *   POST { shop, id, token, action: "check" } → { state: "paid" | "pending" | "rejected" | "none" }
 * `token` is the one only the browser that made the reservation received (the same that uploads receipts).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { shop?: unknown; id?: unknown; token?: unknown; action?: unknown } | null;
  const id = Number(body?.id);
  const token = body?.token;
  if (!body || !Number.isInteger(id) || id < 1 || typeof token !== "string" || !/^[a-f0-9]{48}$/.test(token) || (body.action !== "start" && body.action !== "check")) {
    return json({ ok: false, error: "No pudimos identificar tu reserva." }, 400);
  }
  if (!ipAllowed(`abono-mp:${clientIp(request)}`, 60)) return json({ ok: false, error: "Demasiados intentos. Espera un rato e inténtalo de nuevo." }, 429);
  try {
    const found = await publicShop(body.shop);
    if (!found.ok) return found.response;
    const shop = found.shop;
    const [appointment] = await db.select().from(appointments).where(and(eq(appointments.id, id), eq(appointments.shopId, shop.id)));
    // Same answer for an unknown reservation and a wrong token, so reservation numbers cannot be probed.
    const expected = Buffer.from(appointment?.receiptTokenHash ?? "", "hex");
    const actual = createHash("sha256").update(token).digest();
    if (!appointment || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return json({ ok: false, error: "No pudimos verificar tu reserva. Paga desde el mismo dispositivo en que reservaste." }, 403);
    }
    if (body.action === "check") return json({ ok: true, state: await checkDeposit(shop.id, appointment) });
    const site = await getSiteData(shop.id);
    const url = await startDepositCheckout(shop, appointment, { brand: site ? brandOf(site.texts) : shop.name, baseUrl: await siteUrl() });
    return json({ ok: true, url });
  } catch (error) {
    if (error instanceof ShopMpError && error.status < 500 && error.status !== 0 && !error.message.startsWith("Mercado Pago ")) return json({ ok: false, error: error.message, final: error.status === 409 }, error.status);
    console.error("Deposit MP error:", error instanceof Error ? error.message : error);
    return json({ ok: false, error: "No pudimos conectar con Mercado Pago. Inténtalo de nuevo o paga por transferencia." }, 502);
  }
}
