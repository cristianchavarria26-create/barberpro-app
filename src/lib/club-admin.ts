import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, clubMembers, images, shops } from "@/db/schema";
import { visitsFor } from "@/lib/club";
import { computeCard, resolveClubConfig } from "@/lib/club-config";
import { toMobile } from "@/lib/booking";
import { getSettings } from "@/lib/data";
import { ownerWhatsAppReady, sendOwnerWhatsApp } from "@/lib/notify";
import { pushReady, sendOwnerPush } from "@/lib/push";
import { cleanGallery, cleanUrl, resolveAiAdvisor, resolveSiteConfig } from "@/lib/site-config";
import { ownPhoto, type Result } from "@/lib/admin";

const OK: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });
const toId = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : null);
const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Merges keys into settings.club_config in one statement, leaving every other key as it is. */
export async function mergeSiteConfig(shopId: number, patch: Record<string, unknown>) {
  await db.update(shops).set({ clubConfig: sql`${shops.clubConfig} || ${JSON.stringify(patch)}::jsonb` }).where(eq(shops.id, shopId));
}

async function settingsOf(shopId: number) {
  const settings = await getSettings(shopId);
  if (!settings) throw new Error("Shop not found");
  return settings;
}

/** Every member with their card and recent visits, newest members first. */
export async function listMembers(shopId: number) {
  const config = resolveClubConfig((await settingsOf(shopId)).clubConfig);
  const rows = await db.select().from(clubMembers).where(eq(clubMembers.shopId, shopId)).orderBy(desc(clubMembers.createdAt)).limit(1000);
  const visits = await visitsFor(shopId, rows);
  return rows.map((member) => {
    const list = visits.get(member.id) ?? [];
    const past = list.filter((visit) => !visit.upcoming);
    return {
      id: member.id,
      name: member.name,
      email: member.email,
      phone: member.phone,
      preferredStyle: member.preferredStyle,
      barberNotes: member.barberNotes,
      bonusVisits: member.bonusVisits,
      since: member.createdAt.toISOString().slice(0, 10),
      counted: past.length,
      card: computeCard(past.length + member.bonusVisits, member.rewardsRedeemed, member.tier2RewardsRedeemed, config),
      rewardsRedeemed: member.rewardsRedeemed,
      tier2RewardsRedeemed: member.tier2RewardsRedeemed,
      visits: list.slice(0, 30),
    };
  });
}

async function memberCard(shopId: number, id: number) {
  const [member] = await db.select().from(clubMembers).where(and(eq(clubMembers.id, id), eq(clubMembers.shopId, shopId)));
  if (!member) return null;
  const config = resolveClubConfig((await settingsOf(shopId)).clubConfig);
  const past = ((await visitsFor(shopId, [member])).get(id) ?? []).filter((visit) => !visit.upcoming);
  return { member, card: computeCard(past.length + member.bonusVisits, member.rewardsRedeemed, member.tier2RewardsRedeemed, config) };
}

export async function adjustBonus(shopId: number, idInput: unknown, deltaInput: unknown): Promise<Result> {
  const id = toId(idInput);
  const delta = Number(deltaInput);
  if (!id) return fail("Ese socio ya no existe.");
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 50) return fail("Indica cuántas visitas sumar o restar (hasta 50).");
  const updated = await db
    .update(clubMembers)
    .set({ bonusVisits: sql`greatest(-1000, least(1000, ${clubMembers.bonusVisits} + ${delta}))` })
    .where(and(eq(clubMembers.id, id), eq(clubMembers.shopId, shopId)))
    .returning({ id: clubMembers.id });
  return updated.length ? OK : fail("Ese socio ya no existe.");
}

export async function redeemReward(shopId: number, idInput: unknown, tierInput: unknown, undo: boolean): Promise<Result> {
  const id = toId(idInput);
  const tier = tierInput === 2 ? 2 : tierInput === 1 ? 1 : 0;
  if (!id || !tier) return fail("Ese premio no existe.");
  const current = await memberCard(shopId, id);
  if (!current) return fail("Ese socio ya no existe.");
  const column = tier === 1 ? clubMembers.rewardsRedeemed : clubMembers.tier2RewardsRedeemed;
  const used = tier === 1 ? current.member.rewardsRedeemed : current.member.tier2RewardsRedeemed;
  if (undo) {
    if (used < 1) return fail("No hay canjes que deshacer.");
  } else if ((tier === 1 ? current.card.tier1Available : current.card.tier2Available) < 1) {
    return fail("Este socio todavía no tiene ese premio disponible.");
  }
  const change = undo ? -1 : 1;
  await db.update(clubMembers).set(tier === 1 ? { rewardsRedeemed: sql`${column} + ${change}` } : { tier2RewardsRedeemed: sql`${column} + ${change}` }).where(and(eq(clubMembers.id, id), eq(clubMembers.shopId, shopId)));
  return OK;
}

export async function saveMemberNotes(shopId: number, idInput: unknown, notes: unknown): Promise<Result> {
  const id = toId(idInput);
  const updated = id ? await db.update(clubMembers).set({ barberNotes: str(notes, 1000) }).where(and(eq(clubMembers.id, id), eq(clubMembers.shopId, shopId))).returning({ id: clubMembers.id }) : [];
  return updated.length ? OK : fail("Ese socio ya no existe.");
}

export async function saveClubConfig(shopId: number, input: unknown): Promise<Result> {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const m1 = Number(source.milestone1Visits);
  const m2 = Number(source.milestone2Visits);
  if (!Number.isInteger(m2) || m2 < 2 || m2 > 30) return fail("El premio mayor debe pedir entre 2 y 30 visitas.");
  if (!Number.isInteger(m1) || m1 < 1 || m1 >= m2) return fail("El primer premio debe pedir menos visitas que el premio mayor.");
  // Merged, so the gallery, social links and alerts kept in the same column stay as they are.
  await mergeSiteConfig(shopId, resolveClubConfig(source));
  return OK;
}

const UPLOADED = /^\/api\/images\/(\d+)$/;

export async function saveGallery(shopId: number, input: unknown): Promise<Result> {
  const next = cleanGallery(input);
  const previous = resolveSiteConfig((await settingsOf(shopId)).clubConfig).gallery;
  // Only photos uploaded by this same shop (or the bundled ones) can be placed in its gallery.
  for (const url of next.flatMap((item) => [item.url, item.before ?? ""]).filter(Boolean)) {
    if (!(await ownPhoto(shopId, url))) return fail("Una de las fotos no es válida. Vuelve a subirla.");
  }
  await mergeSiteConfig(shopId, { gallery: next });
  // Photos taken out of the gallery are deleted, unless they are still used somewhere else on the site.
  const kept = new Set(next.flatMap((item) => [item.url, item.before ?? ""]));
  const current = await settingsOf(shopId);
  const inUse = new Set([current.heroImage, current.aboutImage, current.visitImage]);
  for (const url of previous.flatMap((item) => [item.url, item.before ?? ""])) {
    const match = UPLOADED.exec(url);
    if (match && !kept.has(url) && !inUse.has(url)) {
      await db.delete(images).where(and(eq(images.id, Number(match[1])), eq(images.shopId, shopId), eq(images.private, false)));
    }
  }
  return OK;
}

export async function saveSocial(shopId: number, input: unknown): Promise<Result> {
  const source = (input ?? {}) as Record<string, unknown>;
  const social = { instagram: cleanUrl(source.instagram), tiktok: cleanUrl(source.tiktok), facebook: cleanUrl(source.facebook) };
  for (const key of ["instagram", "tiktok", "facebook"] as const) {
    if (str(source[key], 300) && !social[key]) return fail(`El enlace de ${key === "tiktok" ? "TikTok" : key === "facebook" ? "Facebook" : "Instagram"} no es válido. Pega la dirección completa de tu perfil.`);
  }
  await mergeSiteConfig(shopId, { social });
  return OK;
}

export async function saveOwnerAlerts(shopId: number, input: unknown): Promise<Result> {
  const source = (input ?? {}) as Record<string, unknown>;
  const callmebotPhone = str(source.callmebotPhone, 30);
  const callmebotKey = str(source.callmebotKey, 80);
  if (callmebotPhone && !toMobile(callmebotPhone)) return fail("Escribe tu número de WhatsApp con código de país, por ejemplo +56 9 1234 5678.");
  if (callmebotKey && !/^[\w-]{4,80}$/.test(callmebotKey)) return fail("La apikey de CallMeBot solo tiene números y letras. Cópiala tal como llegó.");
  await mergeSiteConfig(shopId, { ownerAlerts: { callmebotPhone, callmebotKey } });
  return OK;
}

export async function testOwnerAlerts(shopId: number): Promise<Result> {
  const current = await settingsOf(shopId);
  const extra = resolveSiteConfig(current.clubConfig);
  const config = { phone: extra.ownerAlerts.callmebotPhone, apikey: extra.ownerAlerts.callmebotKey };
  if (!ownerWhatsAppReady(config)) return fail("Primero guarda tu número y la apikey de CallMeBot.");
  const outcome = await sendOwnerWhatsApp(config, "Prueba: así te llegarán los avisos de cada reserva nueva.");
  return outcome === "sent" ? OK : fail("CallMeBot no aceptó el mensaje. Revisa que el número y la apikey sean los mismos que te envió CallMeBot.");
}

export async function testPush(shopId: number): Promise<Result> {
  if (!pushReady()) return fail("Las notificaciones push no están activadas en el servidor (faltan las claves VAPID).");
  const current = await settingsOf(shopId);
  const devices = resolveSiteConfig(current.clubConfig).push;
  if (!devices.length) return fail("Todavía no hay dispositivos activados. Pulsa \"Activar notificaciones\" en este dispositivo.");
  const result = await sendOwnerPush(shopId, devices, { title: "Notificación de prueba", body: "Así te avisaremos de cada reserva nueva.", url: "/admin", tag: "prueba" }, current.email);
  return result.sent > 0 ? OK : fail("No pudimos enviar la notificación. Vuelve a activarlas en este dispositivo.");
}

export async function latestAppointmentId(shopId: number) {
  const [latest] = await db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments).where(eq(appointments.shopId, shopId));
  return latest.id;
}

/** Reservations created after the last one the panel has seen: what the live alerts are made of. A summary only, without customer data. */
export async function newBookings(shopId: number, sinceInput: unknown) {
  const since = Number.isInteger(sinceInput) && (sinceInput as number) >= 0 ? (sinceInput as number) : 0;
  const latest = { id: await latestAppointmentId(shopId) };
  if (latest.id <= since) return { latestId: latest.id, items: [] };
  const items = await db
    .select({
      id: appointments.id,
      serviceName: appointments.serviceName,
      barberName: appointments.barberName,
      date: appointments.appointmentDate,
      time: appointments.appointmentTime,
    })
    .from(appointments)
    .where(and(eq(appointments.shopId, shopId), gt(appointments.id, since)))
    .orderBy(desc(appointments.id))
    .limit(20);
  return { latestId: latest.id, items };
}

/** Turns the AI cut advisor on or off and sets the address of the analysis service. */
export async function saveAiAdvisor(shopId: number, input: unknown): Promise<Result> {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const endpoint = str(source.endpoint, 300);
  if (endpoint) {
    try {
      if (new URL(endpoint).protocol !== "https:") return fail("La dirección del servicio debe empezar con https://");
    } catch {
      return fail("La dirección del servicio no es válida.");
    }
  }
  await mergeSiteConfig(shopId, { aiAdvisor: resolveAiAdvisor({ enabled: source.enabled !== false, endpoint }) });
  return OK;
}
