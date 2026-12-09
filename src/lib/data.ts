import { cache } from "react";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db";
import { barbers, blocks, reviews, services, settings } from "@/db/schema";
import { DEFAULT_PHOTOS, DEFAULT_SCHEDULE, resolveBarberSchedule, type BarberItem, type BlockItem, type ServiceItem, type SiteSettings } from "@/lib/booking";
import { resolveClubConfig } from "@/lib/club-config";
import { resolveSiteConfig } from "@/lib/site-config";
import { resolveTexts } from "@/lib/texts";
import { resolveTheme } from "@/lib/theme";
import { ensureSchema } from "@/lib/schema-sync";

let seeded = false;

/** Inserts the starting content once. The settings row marks the site as seeded, so deleted items never come back. */
export async function ensureSeed() {
  if (seeded) return;
  await ensureSchema();
  await db.transaction(async (tx) => {
    const created = await tx
      .insert(settings)
      .values({
        id: 1,
        address: "Av. Italia 1234",
        commune: "Providencia",
        city: "Santiago",
        phone: "+56 9 1234 5678",
        email: "hola@barriobarber.cl",
        schedule: DEFAULT_SCHEDULE,
        paymentInstructions: "",
        ...DEFAULT_PHOTOS,
      })
      .onConflictDoNothing()
      .returning({ id: settings.id });
    if (!created.length) return;
    await tx.insert(services).values([
      { name: "Corte clásico", description: "Un buen corte nunca pasa de moda.", duration: 45, price: 16000 },
      { name: "Corte + barba", description: "El dúo perfecto para salir renovado.", duration: 60, price: 22000 },
      { name: "Barba & perfilado", description: "Precisión y cuidado hasta el último detalle.", duration: 30, price: 10000 },
      { name: "Experiencia Barrio", description: "Corte, barba y un momento solo para ti.", duration: 90, price: 30000 },
    ]);
    await tx.insert(barbers).values([
      { name: "Matías Rojas", role: "Master barber", photo: "/images/barber-matias.jpg" },
      { name: "Nicolás Díaz", role: "Especialista en fade", photo: "/images/barber-portrait.jpg" },
      { name: "Sebastián Mora", role: "Barbero senior", photo: "/images/barber-seba.jpg" },
    ]);
  });
  seeded = true;
}

export async function getSettings(): Promise<SiteSettings> {
  await ensureSeed();
  let [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (!row) {
    seeded = false;
    await ensureSeed();
    [row] = await db.select().from(settings).where(eq(settings.id, 1));
  }
  if (!row) throw new Error("Site settings are missing");
  return { ...row, clubConfig: withoutSecrets(row.clubConfig) };
}

/**
 * club_config without the barbers' password hashes (barberAccounts). Every settings object the app builds
 * comes from getSettings(), so nothing that serialises it can leak them; only lib/barber-auth reads them.
 */
export function withoutSecrets(clubConfig: unknown): Record<string, unknown> {
  if (!clubConfig || typeof clubConfig !== "object" || Array.isArray(clubConfig)) return {};
  const { barberAccounts: _hidden, ...rest } = clubConfig as Record<string, unknown>;
  void _hidden;
  return rest;
}

/** Public site content: only the services and barbers marked as visible. */
export async function getSiteData() {
  const siteSettings = await getSettings();
  const [serviceRows, barberRows] = await Promise.all([
    db
      .select({ id: services.id, name: services.name, description: services.description, duration: services.duration, price: services.price })
      .from(services)
      .where(eq(services.active, true))
      .orderBy(asc(services.id)),
    db
      .select({ id: barbers.id, name: barbers.name, role: barbers.role, photo: barbers.photo, schedule: barbers.schedule })
      .from(barbers)
      .where(eq(barbers.active, true))
      .orderBy(asc(barbers.id)),
  ]);
  // Only the reviews the owner chose to show, newest first.
  const reviewRows = await db
    .select({ id: reviews.id, name: reviews.name, rating: reviews.rating, comment: reviews.comment })
    .from(reviews)
    .where(eq(reviews.status, "shown"))
    .orderBy(desc(reviews.createdAt))
    .limit(9);
  const extra = resolveSiteConfig(siteSettings.clubConfig);
  return {
    settings: siteSettings,
    club: resolveClubConfig(siteSettings.clubConfig),
    gallery: extra.gallery,
    social: extra.social,
    aiAdvisor: extra.aiAdvisor,
    texts: resolveTexts(siteSettings.texts),
    theme: resolveTheme(siteSettings.theme),
    reviews: reviewRows,
    services: serviceRows as ServiceItem[],
    barbers: barberRows.map((row) => ({ ...row, schedule: resolveBarberSchedule(row.schedule) })) as BarberItem[],
  };
}

/** The hours blocked by hand that touch any day between `from` and `to`. */
export async function getBlocks(from: string, to: string): Promise<BlockItem[]> {
  return db
    .select({ barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime })
    .from(blocks)
    .where(and(lte(blocks.startDate, to), gte(blocks.endDate, from)));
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

/** getSiteData shared by everything rendered for one page visit (layout, metadata and page): one database read. */
export const loadSiteData = cache(getSiteData);

/** The barbers as the visitor's browser may see them: without their weekly hours. */
export function publicBarbers(list: BarberItem[]): BarberItem[] {
  return list.map(({ id, name, role, photo }) => ({ id, name, role, photo }));
}
