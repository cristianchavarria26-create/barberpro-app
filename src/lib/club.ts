import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, clubMembers, clubSessions, services } from "@/db/schema";
import { isEmail, isPastTime } from "@/lib/booking";
import { checkCode, createCode, voidCodes as voidScopedCodes } from "@/lib/codes";
import { computeCard, type ClubCard, type ClubConfig } from "@/lib/club-config";
import { ensureSchema } from "@/lib/schema-sync";

// The customers' club of ONE shop. Members, codes and sessions all carry the shop's id: the same email
// can be a member of two shops, each with its own card, and a session of one shop is never valid in
// another (each shop also has its own cookie name).

export const clubCookie = (shopId: number) => `club_session_${shopId}`;
export const SESSION_DAYS = 60;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const TOKEN = /^[a-f0-9]{64}$/;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const normalizeEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 160) : "");
export const oneLine = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export type Member = typeof clubMembers.$inferSelect;
export type Visit = { id: number; date: string; time: string; service: string; barber: string; serviceId: number; barberId: number; price: number; upcoming: boolean };

// Per-connection caps on code requests, on top of the database checks, so the platform's mail account
// cannot be used to flood an inbox.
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

export async function findMemberByEmail(shopId: number, email: string) {
  await ensureSchema();
  const [member] = await db.select().from(clubMembers).where(and(eq(clubMembers.shopId, shopId), eq(clubMembers.email, email)));
  return member ?? null;
}

const scope = (shopId: number, email: string) => ({ purpose: "club", shopId, email });
export const createLoginCode = (shopId: number, email: string) => createCode(scope(shopId, email));
export const voidCodes = (shopId: number, email: string) => voidScopedCodes(scope(shopId, email));
export const checkLoginCode = (shopId: number, email: string, code: string) => checkCode(scope(shopId, email), code);

/** Finds the member, or creates them on their first login. */
export async function upsertMember(shopId: number, email: string, name: string, phone: string) {
  await db.insert(clubMembers).values({ shopId, email, name: name || email.split("@")[0].slice(0, 100), phone }).onConflictDoNothing({ target: [clubMembers.shopId, clubMembers.email] });
  const member = await findMemberByEmail(shopId, email);
  if (!member) throw new Error("Club member could not be read back");
  return member;
}

export async function createMemberSession(shopId: number, memberId: number) {
  const token = randomBytes(32).toString("hex");
  await db.delete(clubSessions).where(lt(clubSessions.expiresAt, new Date()));
  await db.insert(clubSessions).values({ tokenHash: digest(token), shopId, memberId, expiresAt: new Date(Date.now() + SESSION_MS) });
  return token;
}

export async function memberFromToken(shopId: number, token: string | undefined) {
  if (!token || !TOKEN.test(token)) return null;
  await ensureSchema();
  const [row] = await db
    .select({ member: clubMembers })
    .from(clubSessions)
    .innerJoin(clubMembers, eq(clubSessions.memberId, clubMembers.id))
    .where(and(eq(clubSessions.tokenHash, digest(token)), eq(clubSessions.shopId, shopId), eq(clubMembers.shopId, shopId), gt(clubSessions.expiresAt, new Date())));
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
export async function visitsFor(shopId: number, members: Pick<Member, "id" | "email">[]) {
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
    .where(and(eq(appointments.shopId, shopId), notInArray(appointments.status, ["cancelled", "no_show"]), or(inArray(appointments.clubMemberId, ids), inArray(sql`lower(${appointments.customerEmail})`, emails))))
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
  const visits = (await visitsFor(member.shopId, [member])).get(member.id) ?? [];
  const past = visits.filter((visit) => !visit.upcoming);
  const upcoming = visits.filter((visit) => visit.upcoming).reverse();
  const card = computeCard(past.length + member.bonusVisits, member.rewardsRedeemed, member.tier2RewardsRedeemed, config);
  let usual: MemberView["usual"] = null;
  const last = past[0] ?? upcoming[0];
  if (last) {
    const [[service], [barber]] = await Promise.all([
      db.select({ id: services.id, name: services.name }).from(services).where(and(eq(services.id, last.serviceId), eq(services.shopId, member.shopId), eq(services.active, true))),
      db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(and(eq(barbers.id, last.barberId), eq(barbers.shopId, member.shopId), eq(barbers.active, true))),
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
