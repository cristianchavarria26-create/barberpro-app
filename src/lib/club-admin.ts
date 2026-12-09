import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, clubMembers, images, settings } from "@/db/schema";
import { visitsFor } from "@/lib/club";
import { computeCard, resolveClubConfig } from "@/lib/club-config";
import { toMobile } from "@/lib/booking";
import { getSettings } from "@/lib/data";
import { ownerWhatsAppReady, sendOwnerWhatsApp } from "@/lib/notify";
import { pushReady, sendOwnerPush } from "@/lib/push";
import { cleanGallery, cleanUrl, resolveAiAdvisor, resolveSiteConfig } from "@/lib/site-config";
import type { Result } from "@/lib/admin";

const OK: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });
const toId = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : null);
const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Merges keys into settings.club_config in one statement, leaving every other key as it is. */
async function mergeSiteConfig(patch: Record<string, unknown>) {
  // Barber accounts are only ever written by lib/barber-auth.
  if ("barberAccounts" in patch) throw new Error("barberAccounts cannot be merged from here");
  await db.update(settings).set({ clubConfig: sql`${settings.clubConfig} || ${JSON.stringify(patch)}::jsonb` }).where(eq(settings.id, 1));
}

/** Every member with their card and recent visits, newest members first. */
export async function listMembers() {
  const config = resolveClubConfig((await getSettings()).clubConfig);
  const rows = await db.select().from(clubMembers).orderBy(desc(clubMembers.createdAt)).limit(1000);
  const visits = await visitsFor(rows);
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

async function memberCard(id: number) {
  const [member] = await db.select().from(clubMembers).where(eq(clubMembers.id, id));
  if (!member) return null;
  const config = resolveClubConfig((await getSettings()).clubConfig);
  const past = ((await visitsFor([member])).get(id) ?? []).filter((visit) => !visit.upcoming);
  return { member, card: computeCard(past.length + member.bonusVisits, member.rewardsRedeemed, member.tier2RewardsRedeemed, config) };
}

export async function adjustBonus(idInput: unknown, deltaInput: unknown): Promise<Result> {
  const id = toId(idInput);
  const delta = Number(deltaInput);
  if (!id) return fail("Ese socio ya no existe.");
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 50) return fail("Indica cuántas visitas sumar o restar (hasta 50).");
  const updated = await db
    .update(clubMembers)
    .set({ bonusVisits: sql`greatest(-1000, least(1000, ${clubMembers.bonusVisits} + ${delta}))` })
    .where(eq(clubMembers.id, id))
    .returning({ id: clubMembers.id });
  return updated.length ? OK : fail("Ese socio ya no existe.");
}

export async function redeemReward(idInput: unknown, tierInput: unknown, undo: boolean): Promise<Result> {
  const id = toId(idInput);
  const tier = tierInput === 2 ? 2 : tierInput === 1 ? 1 : 0;
  if (!id || !tier) return fail("Ese premio no existe.");
  const current = await memberCard(id);
  if (!current) return fail("Ese socio ya no existe.");
  const column = tier === 1 ? clubMembers.rewardsRedeemed : clubMembers.tier2RewardsRedeemed;
  const used = tier === 1 ? current.member.rewardsRedeemed : current.member.tier2RewardsRedeemed;
  if (undo) {
    if (used < 1) return fail("No hay canjes que deshacer.");
  } else if ((tier === 1 ? current.card.tier1Available : current.card.tier2Available) < 1) {
    return fail("Este socio todavía no tiene ese premio disponible.");
  }
  const change = undo ? -1 : 1;
  await db.update(clubMembers).set(tier === 1 ? { rewardsRedeemed: sql`${column} + ${change}` } : { tier2RewardsRedeemed: sql`${column} + ${change}` }).where(eq(clubMembers.id, id));
  return OK;
}

export async function saveMemberNotes(idInput: unknown, notes: unknown): Promise<Result> {
  const id = toId(idInput);
  const updated = id ? await db.update(clubMembers).set({ barberNotes: str(notes, 1000) }).where(eq(clubMembers.id, id)).returning({ id: clubMembers.id }) : [];
  return updated.length ? OK : fail("Ese socio ya no existe.");
}

export async function saveClubConfig(input: unknown): Promise<Result> {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const m1 = Number(source.milestone1Visits);
  const m2 = Number(source.milestone2Visits);
  if (!Number.isInteger(m2) || m2 < 2 || m2 > 30) return fail("El premio mayor debe pedir entre 2 y 30 visitas.");
  if (!Number.isInteger(m1) || m1 < 1 || m1 >= m2) return fail("El primer premio debe pedir menos visitas que el premio mayor.");
  // Merged, so the gallery, social links and alerts kept in the same column stay as they are.
  await mergeSiteConfig(resolveClubConfig(source));
  return OK;
}

const UPLOADED = /^\/api\/images\/(\d+)$/;

export async function saveGallery(input: unknown): Promise<Result> {
  const next = cleanGallery(input);
  const previous = resolveSiteConfig((await getSettings()).clubConfig).gallery;
  await mergeSiteConfig({ gallery: next });
  // Photos taken out of the gallery are deleted, unless they are still used somewhere else on the site.
  const kept = new Set(next.flatMap((item) => [item.url, item.before ?? ""]));
  const current = await getSettings();
  const inUse = new Set([current.heroImage, current.aboutImage, current.visitImage]);
  for (const url of previous.flatMap((item) => [item.url, item.before ?? ""])) {
    const match = UPLOADED.exec(url);
    if (match && !kept.has(url) && !inUse.has(url)) {
      await db.delete(images).where(and(eq(images.id, Number(match[1])), eq(images.private, false)));
    }
  }
  return OK;
}

export async function saveSocial(input: unknown): Promise<Result> {
  const source = (input ?? {}) as Record<string, unknown>;
  const social = { instagram: cleanUrl(source.instagram), tiktok: cleanUrl(source.tiktok), facebook: cleanUrl(source.facebook) };
  for (const key of ["instagram", "tiktok", "facebook"] as const) {
    if (str(source[key], 300) && !social[key]) return fail(`El enlace de ${key === "tiktok" ? "TikTok" : key === "facebook" ? "Facebook" : "Instagram"} no es válido. Pega la dirección completa de tu perfil.`);
  }
  await mergeSiteConfig({ social });
  return OK;
}

export async function saveOwnerAlerts(input: unknown): Promise<Result> {
  const source = (input ?? {}) as Record<string, unknown>;
  const callmebotPhone = str(source.callmebotPhone, 30);
  const callmebotKey = str(source.callmebotKey, 80);
  if (callmebotPhone && !toMobile(callmebotPhone)) return fail("Escribe tu número de WhatsApp con código de país, por ejemplo +56 9 1234 5678.");
  if (callmebotKey && !/^[\w-]{4,80}$/.test(callmebotKey)) return fail("La apikey de CallMeBot solo tiene números y letras. Cópiala tal como llegó.");
  await mergeSiteConfig({ ownerAlerts: { callmebotPhone, callmebotKey } });
  return OK;
}

export async function testOwnerAlerts(): Promise<Result> {
  const current = await getSettings();
  const extra = resolveSiteConfig(current.clubConfig);
  const config = { phone: extra.ownerAlerts.callmebotPhone, apikey: extra.ownerAlerts.callmebotKey };
  if (!ownerWhatsAppReady(config)) return fail("Primero guarda tu número y la apikey de CallMeBot.");
  const outcome = await sendOwnerWhatsApp(config, "Prueba: así te llegarán los avisos de cada reserva nueva.");
  return outcome === "sent" ? OK : fail("CallMeBot no aceptó el mensaje. Revisa que el número y la apikey sean los mismos que te envió CallMeBot.");
}

export async function testPush(): Promise<Result> {
  if (!pushReady()) return fail("Las notificaciones push no están activadas en el servidor (faltan las claves VAPID).");
  const current = await getSettings();
  const devices = resolveSiteConfig(current.clubConfig).push;
  if (!devices.length) return fail("Todavía no hay dispositivos activados. Pulsa \"Activar notificaciones\" en este dispositivo.");
  const result = await sendOwnerPush(devices, { title: "Notificación de prueba", body: "Así te avisaremos de cada reserva nueva.", url: "/admin", tag: "prueba" }, current.email);
  return result.sent > 0 ? OK : fail("No pudimos enviar la notificación. Vuelve a activarlas en este dispositivo.");
}

export async function latestAppointmentId() {
  const [latest] = await db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments);
  return latest.id;
}

/** Reservations created after the last one the panel has seen: what the live alerts are made of. A summary only, without customer data. */
export async function newBookings(sinceInput: unknown) {
  const since = Number.isInteger(sinceInput) && (sinceInput as number) >= 0 ? (sinceInput as number) : 0;
  const latest = { id: await latestAppointmentId() };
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
    .where(gt(appointments.id, since))
    .orderBy(desc(appointments.id))
    .limit(20);
  return { latestId: latest.id, items };
}

/** Turns the AI cut advisor on or off and sets the address of the analysis service. */
export async function saveAiAdvisor(input: unknown): Promise<Result> {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const endpoint = str(source.endpoint, 300);
  if (endpoint) {
    try {
      if (new URL(endpoint).protocol !== "https:") return fail("La dirección del servicio debe empezar con https://");
    } catch {
      return fail("La dirección del servicio no es válida.");
    }
  }
  await mergeSiteConfig({ aiAdvisor: resolveAiAdvisor({ enabled: source.enabled !== false, endpoint }) });
  return OK;
}
