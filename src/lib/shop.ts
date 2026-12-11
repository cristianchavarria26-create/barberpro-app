import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { shops } from "@/db/schema";
import { billingTick } from "@/lib/billing";
import { ensureSchema } from "@/lib/schema-sync";
import { LEGAL_SLUGS } from "@/lib/legal";

// Barbershops on the platform. A shop is found by its slug (/<slug>) for public pages and public API
// calls, and by the signed-in owner's or barber's session for everything that changes data.

export type PlanStatus = "active" | "trial" | "suspended";
export const PLAN_STATUSES: PlanStatus[] = ["active", "trial", "suspended"];
export type ShopRow = typeof shops.$inferSelect;
export type ShopRef = { id: number; slug: string; name: string; planStatus: PlanStatus };

// Paths that belong to the platform and can never be a shop's address.
export const RESERVED_SLUGS = new Set([
  "admin", "api", "app", "barbero", "barberos", "super", "superadmin", "crear", "ingresar", "login", "registro", "signup", "icons", "images", "fonts",
  "favicon.ico", "robots.txt", "sitemap.xml", "manifest.webmanifest", "_next", "static", "public", "www", "barberpro", "soporte", "ayuda", "terminos", "privacidad", "admin-sw.js",
  ...LEGAL_SLUGS,
]);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** "Barbería Don Pepe" → "barberia-don-pepe". */
export function slugify(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

export function validSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SLUG.test(slug) && !RESERVED_SLUGS.has(slug);
}

export const planStatus = (value: unknown): PlanStatus => (value === "active" || value === "suspended" ? value : "trial");
export const isSuspended = (shop: { planStatus: string }) => shop.planStatus === "suspended";
export const refOf = (shop: ShopRow): ShopRef => ({ id: shop.id, slug: shop.slug, name: shop.name, planStatus: planStatus(shop.planStatus) });

export async function shopBySlug(slug: unknown): Promise<ShopRow | null> {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  await ensureSchema();
  await billingTick();
  const [row] = await db.select().from(shops).where(eq(shops.slug, slug)).limit(1);
  return row ?? null;
}

export async function shopById(id: number): Promise<ShopRow | null> {
  await ensureSchema();
  await billingTick();
  const [row] = await db.select().from(shops).where(eq(shops.id, id)).limit(1);
  return row ?? null;
}

/** shopBySlug shared by everything rendered for one page visit. */
export const loadShopBySlug = cache(shopBySlug);
