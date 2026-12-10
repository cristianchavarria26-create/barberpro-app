import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, owners, shops } from "@/db/schema";
import { getOwner } from "@/lib/auth";
import * as billing from "@/lib/billing";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The platform owner's view: every barbershop with its owner and plan status. Only a super-admin
// (bp_owners.is_super_admin) gets in. Billing (trial, paid period, Mercado Pago) comes from lib/billing;
// from here Cristian can still set a status by hand, extend a trial or mark a transfer as paid.
async function listShops() {
  await billing.billingTick();
  const rows = await db
    .select({
      id: shops.id,
      slug: shops.slug,
      name: shops.name,
      planStatus: shops.planStatus,
      createdAt: shops.createdAt,
      ownerEmail: owners.email,
      ownerName: owners.name,
      barbers: sql<number>`(select count(*)::int from ${barbers} where ${barbers.shopId} = ${shops.id})`,
      appointments: sql<number>`(select count(*)::int from ${appointments} where ${appointments.shopId} = ${shops.id})`,
      lastBooking: sql<string | null>`(select max(${appointments.createdAt})::text from ${appointments} where ${appointments.shopId} = ${shops.id})`,
    })
    .from(shops)
    .leftJoin(owners, eq(owners.id, shops.ownerId))
    .orderBy(asc(shops.id));
  const plans = await billing.superBilling();
  return { shops: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), billing: plans.byShop[row.id] ?? null })), totals: { mrr: plans.mrr, received30d: plans.received30d } };
}

const reply = async (result: { ok: true } | { ok: false; error: string; status?: number }) =>
  result.ok ? json({ ok: true, ...(await listShops()) }) : json(result, result.status ?? 400);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return json({ ok: false, error: "Solicitud no válida." }, 400);
  try {
    const owner = await getOwner(body.token);
    if (!owner) return json({ ok: false, error: "Tu sesión expiró. Ingresa de nuevo en /admin.", expired: true }, 401);
    if (!owner.isSuperAdmin) return json({ ok: false, error: "Esta sección es solo para la administración de BarberPro." }, 403);
    if (body.action === "list") return json({ ok: true, email: owner.email, ...(await listShops()) });
    const id = Number(body.shopId);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: "Revisa la barbería." }, 400);
    // Manual status (active / trial / suspended) stays until "auto" gives the shop back to automatic billing.
    if (body.action === "setPlan") return reply(await billing.superSetStatus(id, String(body.status)));
    if (body.action === "extendTrial") return reply(await billing.superExtendTrial(id, body.days));
    if (body.action === "markPaid") return reply(await billing.superMarkPaid(id, body.plan, body.amount, body.note));
    return json({ ok: false, error: "Solicitud no válida." }, 400);
  } catch (error) {
    console.error("Super admin error:", error);
    return json({ ok: false, error: "El servidor tuvo un problema. Inténtalo de nuevo." }, 503);
  }
}
