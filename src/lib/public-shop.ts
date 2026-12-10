import { isSuspended, shopBySlug, type ShopRow } from "@/lib/shop";

// Public API routes (availability, reservations, club, reviews, receipts) name their shop by its slug:
// ?shop=<slug> on GET, "shop" in the JSON body or form on POST. A shop that does not exist answers 404;
// a suspended shop answers 403 and takes nothing.

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const NOT_FOUND = "No encontramos esta barbería.";
export const UNAVAILABLE = "Esta barbería no está disponible por ahora.";

export async function publicShop(slug: unknown): Promise<{ ok: true; shop: ShopRow } | { ok: false; response: Response }> {
  const shop = await shopBySlug(slug);
  if (!shop) return { ok: false, response: json({ ok: false, error: NOT_FOUND }, 404) };
  if (isSuspended(shop)) return { ok: false, response: json({ ok: false, error: UNAVAILABLE, suspended: true }, 403) };
  return { ok: true, shop };
}

export const slugFromUrl = (request: Request) => new URL(request.url).searchParams.get("shop") ?? "";
