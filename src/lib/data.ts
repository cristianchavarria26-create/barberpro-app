import { cache } from "react";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db";
import { barbers, blocks, reviews, services, shops } from "@/db/schema";
import { resolveBarberSchedule, type BarberItem, type BlockItem, type ServiceItem, type SiteSettings } from "@/lib/booking";
import { resolveClubConfig } from "@/lib/club-config";
import { refOf, type ShopRef } from "@/lib/shop";
import { resolveSiteConfig } from "@/lib/site-config";
import { resolveTexts } from "@/lib/texts";
import { resolveTheme } from "@/lib/theme";
import { ensureSchema } from "@/lib/schema-sync";

// Everything here is read for ONE shop, whose id the caller got from the URL slug (public pages) or
// from the session (owner panel, barber portal). No function reads across shops.

/** The shop's settings, or null when the shop does not exist. */
export async function getSettings(shopId: number): Promise<(SiteSettings & { shop: ShopRef }) | null> {
  await ensureSchema();
  const [row] = await db.select().from(shops).where(eq(shops.id, shopId));
  if (!row) return null;
  return {
    shop: refOf(row),
    address: row.address,
    commune: row.commune,
    city: row.city,
    phone: row.phone,
    email: row.email,
    schedule: row.schedule,
    depositAmount: row.depositAmount,
    paymentInstructions: row.paymentInstructions,
    heroImage: row.heroImage,
    aboutImage: row.aboutImage,
    visitImage: row.visitImage,
    texts: row.texts,
    theme: row.theme,
    clubConfig: withoutSecrets(row.clubConfig),
  };
}

/** club_config without anything that must never reach a browser by accident. */
export function withoutSecrets(clubConfig: unknown): Record<string, unknown> {
  if (!clubConfig || typeof clubConfig !== "object" || Array.isArray(clubConfig)) return {};
  // Old single-shop keys (accounts, notes) are never copied into a shop; they are dropped just in case.
  const { barberAccounts: _a, bookingNotes: _b, barberDevices: _c, ...rest } = clubConfig as Record<string, unknown>;
  void _a;
  void _b;
  void _c;
  return rest;
}

/** The deposit a barber asks for: their own amount when they set one (0 = none), otherwise the shop's. */
export const depositFor = (barber: { depositAmount?: number | null }, shopDeposit: number) => (barber.depositAmount === null || barber.depositAmount === undefined ? shopDeposit : barber.depositAmount);

export type SiteData = NonNullable<Awaited<ReturnType<typeof getSiteData>>>;

/** Public content of one shop: only the services and barbers marked as visible. */
export async function getSiteData(shopId: number) {
  const siteSettings = await getSettings(shopId);
  if (!siteSettings) return null;
  const [serviceRows, barberRows, reviewRows] = await Promise.all([
    db
      .select({ id: services.id, name: services.name, description: services.description, duration: services.duration, price: services.price })
      .from(services)
      .where(and(eq(services.shopId, shopId), eq(services.active, true)))
      .orderBy(asc(services.id)),
    db
      .select({ id: barbers.id, name: barbers.name, role: barbers.role, photo: barbers.photo, schedule: barbers.schedule, depositAmount: barbers.depositAmount })
      .from(barbers)
      .where(and(eq(barbers.shopId, shopId), eq(barbers.active, true)))
      .orderBy(asc(barbers.id)),
    db
      .select({ id: reviews.id, name: reviews.name, rating: reviews.rating, comment: reviews.comment })
      .from(reviews)
      .where(and(eq(reviews.shopId, shopId), eq(reviews.status, "shown")))
      .orderBy(desc(reviews.createdAt))
      .limit(9),
  ]);
  const extra = resolveSiteConfig(siteSettings.clubConfig);
  return {
    shop: siteSettings.shop,
    settings: siteSettings,
    club: resolveClubConfig(siteSettings.clubConfig),
    gallery: extra.gallery,
    social: extra.social,
    aiAdvisor: extra.aiAdvisor,
    servicePhotos: extra.servicePhotos,
    texts: resolveTexts(siteSettings.texts),
    theme: resolveTheme(siteSettings.theme),
    reviews: reviewRows,
    services: serviceRows as ServiceItem[],
    barbers: barberRows.map(({ depositAmount, ...row }) => ({ ...row, schedule: resolveBarberSchedule(row.schedule), deposit: depositFor({ depositAmount }, siteSettings.depositAmount) })) as BarberItem[],
  };
}

/** The hours blocked by hand in this shop that touch any day between `from` and `to`. */
export async function getBlocks(shopId: number, from: string, to: string): Promise<BlockItem[]> {
  return db
    .select({ barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime })
    .from(blocks)
    .where(and(eq(blocks.shopId, shopId), lte(blocks.startDate, to), gte(blocks.endDate, from)));
}

/** The settings a visitor's browser may see: no deposit accounts, no club or alert configuration. */
export function publicSettings(settings: SiteSettings): SiteSettings {
  return {
    address: settings.address,
    commune: settings.commune,
    city: settings.city,
    phone: settings.phone,
    email: settings.email,
    schedule: settings.schedule,
    depositAmount: settings.depositAmount,
    paymentInstructions: "",
    heroImage: settings.heroImage,
    aboutImage: settings.aboutImage,
    visitImage: settings.visitImage,
    texts: settings.texts,
    theme: settings.theme,
  };
}

/** getSiteData shared by everything rendered for one page visit (layout, metadata and page). */
export const loadSiteData = cache(getSiteData);

/** The barbers as the visitor's browser may see them: without their weekly hours. */
export function publicBarbers(list: BarberItem[]): BarberItem[] {
  return list.map(({ id, name, role, photo, deposit }) => ({ id, name, role, photo, deposit }));
}

export const brandOf = (texts: { brandName: string; brandTagline: string }) => `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim();
