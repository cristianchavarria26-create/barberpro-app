import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, owners, shops } from "@/db/schema";
import { getOwner } from "@/lib/auth";
import { PLAN_STATUSES, type PlanStatus } from "@/lib/shop";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The platform owner's view: every barbershop with its owner and plan status. Only a super-admin
// (bp_owners.is_super_admin) gets in. Billing happens outside the app; here the status is only set.
async function listShops() {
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
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return json({ ok: false, error: "Solicitud no válida." }, 400);
  try {
    const owner = await getOwner(body.token);
    if (!owner) return json({ ok: false, error: "Tu sesión expiró. Ingresa de nuevo en /admin.", expired: true }, 401);
    if (!owner.isSuperAdmin) return json({ ok: false, error: "Esta sección es solo para la administración de BarberPro." }, 403);
    if (body.action === "list") return json({ ok: true, email: owner.email, shops: await listShops() });
    if (body.action === "setPlan") {
      const id = Number(body.shopId);
      const status = body.status as PlanStatus;
      if (!Number.isInteger(id) || id < 1 || !PLAN_STATUSES.includes(status)) return json({ ok: false, error: "Revisa la barbería y el estado." }, 400);
      const updated = await db.update(shops).set({ planStatus: status }).where(eq(shops.id, id)).returning({ id: shops.id });
      if (!updated.length) return json({ ok: false, error: "Esa barbería ya no existe." }, 404);
      return json({ ok: true, shops: await listShops() });
    }
    return json({ ok: false, error: "Solicitud no válida." }, 400);
  } catch (error) {
    console.error("Super admin error:", error);
    return json({ ok: false, error: "El servidor tuvo un problema. Inténtalo de nuevo." }, 503);
  }
}
