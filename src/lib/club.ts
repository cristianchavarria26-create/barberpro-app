import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, clubLoginCodes, clubMembers, clubSessions, services } from "@/db/schema";
import { isEmail, isPastTime } from "@/lib/booking";
import { computeCard, type ClubCard, type ClubConfig } from "@/lib/club-config";
import { ensureSchema } from "@/lib/schema-sync";

export const CLUB_COOKIE = "club_session";
export const SESSION_DAYS = 60;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const TOKEN = /^[a-f0-9]{64}$/;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const codeDigest = (email: string, code: string) => digest(`club-code:${email}:${code}`);
export const normalizeEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 160) : "");
export const oneLine = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export type Member = typeof clubMembers.$inferSelect;
export type Visit = { id: number; date: string; time: string; service: string; barber: string; serviceId: number; barberId: number; price: number; upcoming: boolean };

// Per-address and per-connection caps on code requests, on top of the database checks below, so the
// shop's mail account cannot be used to flood an inbox.
const recentByIp = new Map<string, number[]>();
export function ipAllowed(ip: string, max = 20) {
  const cutoff = Date.now() - 60 * 60 * 1000;
  const list = (recentByIp.get(ip) ?? []).filter((time) => time > cutoff);
  if (list.length >= max) return false;
  list.push(Date.now());
  if (recentByIp.size > 5000) recentByIp.clear();
  recentByIp.set(ip, list);
  return true;
}

export async function findMemberByEmail(email: string) {
  await ensureSchema();
  const [member] = await db.select().from(clubMembers).where(eq(clubMembers.email, email));
  return member ?? null;
}

type CodeResult = { ok: true; code: string } | { ok: false; error: string; status: number };

/** Creates a fresh 6-digit code for this address, unless it asked for too many lately. */
export async function createLoginCode(email: string): Promise<CodeResult> {
  await ensureSchema();
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [stats] = await db
    .select({ count: sql<number>`count(*)::int`, last: sql<string | null>`max(${clubLoginCodes.createdAt})` })
    .from(clubLoginCodes)
    .where(and(eq(clubLoginCodes.email, email), gte(clubLoginCodes.createdAt, hourAgo)));
  if (stats?.last && Date.now() - new Date(stats.last).getTime() < 45_000) {
    return { ok: false, status: 429, error: "Ya te enviamos un código hace un momento. Revisa tu correo (también la carpeta de spam) o espera un minuto para pedir otro." };
  }
  if ((stats?.count ?? 0) >= 5) return { ok: false, status: 429, error: "Pediste muchos códigos en poco tiempo. Espera una hora e inténtalo de nuevo." };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  // Old codes stop working as soon as a new one is sent; codes older than a day are cleared out.
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(and(eq(clubLoginCodes.email, email), gt(clubLoginCodes.expiresAt, new Date())));
  await db.delete(clubLoginCodes).where(lt(clubLoginCodes.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));
  await db.insert(clubLoginCodes).values({ email, codeHash: codeDigest(email, code), expiresAt: new Date(Date.now() + CODE_MS) });
  return { ok: true, code };
}

/** Voids a code that could not be emailed, so it does not count as a valid one. */
export async function voidCodes(email: string) {
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(and(eq(clubLoginCodes.email, email), gt(clubLoginCodes.expiresAt, new Date())));
}

/** Checks a code. Each code allows five tries and dies after ten minutes or once used. */
export async function checkLoginCode(email: string, code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  await ensureSchema();
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "El código tiene 6 números. Revísalo e inténtalo de nuevo." };
  const [row] = await db
    .select()
    .from(clubLoginCodes)
    .where(and(eq(clubLoginCodes.email, email), gt(clubLoginCodes.expiresAt, new Date())))
    .orderBy(desc(clubLoginCodes.createdAt))
    .limit(1);
  if (!row) return { ok: false, error: "El código venció o ya se usó. Pide uno nuevo." };
  if (row.attempts >= MAX_ATTEMPTS) {
    await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(eq(clubLoginCodes.id, row.id));
    return { ok: false, error: "Demasiados intentos con este código. Pide uno nuevo." };
  }
  const expected = Buffer.from(row.codeHash, "hex");
  const actual = Buffer.from(codeDigest(email, code), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    const attempts = row.attempts + 1;
    await db.update(clubLoginCodes).set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { expiresAt: new Date() } : {}) }).where(eq(clubLoginCodes.id, row.id));
    const left = MAX_ATTEMPTS - attempts;
    return { ok: false, error: left > 0 ? `Código incorrecto. Te quedan ${left} ${left === 1 ? "intento" : "intentos"}.` : "Código incorrecto. Pide uno nuevo." };
  }
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(eq(clubLoginCodes.id, row.id));
  return { ok: true };
}

/** Finds the member, or creates them on their first login. */
export async function upsertMember(email: string, name: string, phone: string) {
  await db.insert(clubMembers).values({ email, name: name || email.split("@")[0].slice(0, 100), phone }).onConflictDoNothing({ target: clubMembers.email });
  const member = await findMemberByEmail(email);
  if (!member) throw new Error("Club member could not be read back");
  return member;
}

export async function createMemberSession(memberId: number) {
  const token = randomBytes(32).toString("hex");
  await db.delete(clubSessions).where(lt(clubSessions.expiresAt, new Date()));
  await db.insert(clubSessions).values({ tokenHash: digest(token), memberId, expiresAt: new Date(Date.now() + SESSION_MS) });
  return token;
}

export async function memberFromToken(token: string | undefined) {
  if (!token || !TOKEN.test(token)) return null;
  await ensureSchema();
  const [row] = await db
    .select({ member: clubMembers })
    .from(clubSessions)
    .innerJoin(clubMembers, eq(clubSessions.memberId, clubMembers.id))
    .where(and(eq(clubSessions.tokenHash, digest(token)), gt(clubSessions.expiresAt, new Date())));
  return row?.member ?? null;
}

export async function endMemberSession(token: string | undefined) {
  if (token && TOKEN.test(token)) await db.delete(clubSessions).where(eq(clubSessions.tokenHash, digest(token)));
}

export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

/** The member's reservations: the ones made while signed in plus any made with the same email. */
export async function visitsFor(members: Pick<Member, "id" | "email">[]) {
  if (!members.length) return new Map<number, Visit[]>();
  const ids = members.map((member) => member.id);
  const emails = members.map((member) => member.email.toLowerCase());
  const rows = await db
    .select({
      id: appointments.id,
      date: appointments.appointmentDate,
      time: appointments.appointmentTime,
      service: appointments.serviceName,
      barber: appointments.barberName,
      serviceId: appointments.serviceId,
      barberId: appointments.barberId,
      price: appointments.price,
      memberId: appointments.clubMemberId,
      email: sql<string | null>`lower(${appointments.customerEmail})`,
    })
    .from(appointments)
    .where(and(notInArray(appointments.status, ["cancelled", "no_show"]), or(inArray(appointments.clubMemberId, ids), inArray(sql`lower(${appointments.customerEmail})`, emails))))
    .orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime))
    .limit(5000);
  const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member.id]));
  const result = new Map<number, Visit[]>(ids.map((id) => [id, []]));
  for (const row of rows) {
    const owner = row.memberId && result.has(row.memberId) ? row.memberId : row.email ? byEmail.get(row.email) : undefined;
    if (!owner) continue;
    result.get(owner)?.push({ id: row.id, date: row.date, time: row.time, service: row.service, barber: row.barber, serviceId: row.serviceId, barberId: row.barberId, price: row.price, upcoming: !isPastTime(row.date, row.time) });
  }
  return result;
}

export type MemberView = {
  member: { name: string; email: string; phone: string; preferredStyle: string; since: string };
  card: ClubCard;
  upcoming: Visit[];
  past: Visit[];
  /** The service and barber of the last visit, when both are still offered: "book my usual". */
  usual: { serviceId: number; barberId: number | "any"; service: string; barber: string } | null;
};

export async function memberView(member: Member, config: ClubConfig): Promise<MemberView> {
  const visits = (await visitsFor([member])).get(member.id) ?? [];
  const past = visits.filter((visit) => !visit.upcoming);
  const upcoming = visits.filter((visit) => visit.upcoming).reverse();
  const card = computeCard(past.length + member.bonusVisits, member.rewardsRedeemed, member.tier2RewardsRedeemed, config);
  let usual: MemberView["usual"] = null;
  const last = past[0] ?? upcoming[0];
  if (last) {
    const [[service], [barber]] = await Promise.all([
      db.select({ id: services.id, name: services.name }).from(services).where(and(eq(services.id, last.serviceId), eq(services.active, true))),
      db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(and(eq(barbers.id, last.barberId), eq(barbers.active, true))),
    ]);
    if (service) usual = { serviceId: service.id, barberId: barber ? barber.id : "any", service: service.name, barber: barber?.name ?? "" };
  }
  return {
    member: { name: member.name, email: member.email, phone: member.phone, preferredStyle: member.preferredStyle, since: member.createdAt.toISOString().slice(0, 10) },
    card,
    upcoming: upcoming.slice(0, 10),
    past: past.slice(0, 50),
    usual,
  };
}

export function validEmail(email: string) {
  return isEmail(email);
}
