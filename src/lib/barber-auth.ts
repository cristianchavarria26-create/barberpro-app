import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { barbers, clubLoginCodes } from "@/db/schema";
import { ensureSchema } from "@/lib/schema-sync";

// Barbers sign in to their portal (/barbero) with the email the owner saved for them in the panel and a
// 6-digit code sent to it. No new tables are needed:
//
// - Codes live in club_login_codes, under a key that can never be a club member's email: "(barbero) "
//   followed by a hash of the address. Member emails are validated as plain addresses (no spaces or
//   brackets), so the two kinds of codes cannot collide, and the code hash uses its own prefix too.
// - Sessions are stateless signed tokens (HMAC-SHA256). The key is derived on the server from
//   BARBER_SESSION_SECRET or, when that is not set, from DATABASE_URL, so it never reaches a browser and
//   needs no new configuration. A token names the barber and a hash of their email: if the owner changes
//   that email, hides the barber or removes them, every session of theirs stops working at once.
//   On the web the token travels in an httpOnly cookie; the Android app sends it as a Bearer header.

export const BARBER_COOKIE = "barber_session";
export const BARBER_SESSION_DAYS = 60;
const SESSION_MS = BARBER_SESSION_DAYS * 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const codeKey = (email: string) => `(barbero) ${sha(`barber-email:${email}`).slice(0, 40)}`;
const codeDigest = (email: string, code: string) => sha(`barber-code:${email}:${code}`);
const emailTag = (email: string) => sha(`barber-tag:${email.trim().toLowerCase()}`).slice(0, 16);

function signingKey() {
  const secret = process.env.BARBER_SESSION_SECRET?.trim() || process.env.DATABASE_URL || "";
  if (!secret) throw new Error("No secret available to sign barber sessions");
  return createHash("sha256").update(`barberpro:barber-session:v1:${secret}`).digest();
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const hmac = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest();

type Payload = { b: number; e: string; iat: number; exp: number };

export function signBarberToken(barber: { id: number; email: string }) {
  const now = Date.now();
  const payload = b64(JSON.stringify({ b: barber.id, e: emailTag(barber.email), iat: now, exp: now + SESSION_MS } satisfies Payload));
  return `${payload}.${b64(hmac(payload))}`;
}

function readToken(token: string | null | undefined): Payload | null {
  if (!token || token.length > 400) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = hmac(payload);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Payload;
    if (!Number.isInteger(data.b) || typeof data.e !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export type BarberRow = typeof barbers.$inferSelect;

/** The signed-in barber for a token, or null. Hidden or removed barbers, and changed emails, are refused. */
export async function barberFromToken(token: string | null | undefined): Promise<BarberRow | null> {
  const data = readToken(token);
  if (!data) return null;
  const [barber] = await db.select().from(barbers).where(eq(barbers.id, data.b));
  if (!barber || !barber.active || !barber.email || emailTag(barber.email) !== data.e) return null;
  return barber;
}

/** Reads the session from the Authorization header (app) or the httpOnly cookie (web). */
export function tokenFromRequest(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, "").trim();
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.split(/;\s*/).find((part) => part.startsWith(`${BARBER_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(BARBER_COOKIE.length + 1)) : "";
}

export function barberCookie(token: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${BARBER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/** The active barber who uses this email, if any. */
export async function findBarberByEmail(email: string) {
  await ensureSchema();
  const [barber] = await db.select().from(barbers).where(and(sql`lower(${barbers.email}) = ${email}`, eq(barbers.active, true))).limit(1);
  return barber ?? null;
}

type CodeResult = { ok: true; code: string } | { ok: false; error: string; status: number };

/** A fresh 6-digit code for this barber, unless too many were asked for lately. */
export async function createBarberCode(email: string): Promise<CodeResult> {
  const key = codeKey(email);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [stats] = await db
    .select({ count: sql<number>`count(*)::int`, last: sql<string | null>`max(${clubLoginCodes.createdAt})` })
    .from(clubLoginCodes)
    .where(and(eq(clubLoginCodes.email, key), gte(clubLoginCodes.createdAt, hourAgo)));
  if (stats?.last && Date.now() - new Date(stats.last).getTime() < 45_000) {
    return { ok: false, status: 429, error: "Ya te enviamos un código hace un momento. Revisa tu correo (también spam) o espera un minuto." };
  }
  if ((stats?.count ?? 0) >= 5) return { ok: false, status: 429, error: "Pediste muchos códigos en poco tiempo. Espera una hora e inténtalo de nuevo." };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(and(eq(clubLoginCodes.email, key), gt(clubLoginCodes.expiresAt, new Date())));
  await db.delete(clubLoginCodes).where(lt(clubLoginCodes.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));
  await db.insert(clubLoginCodes).values({ email: key, codeHash: codeDigest(email, code), expiresAt: new Date(Date.now() + CODE_MS) });
  return { ok: true, code };
}

export async function voidBarberCodes(email: string) {
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(and(eq(clubLoginCodes.email, codeKey(email)), gt(clubLoginCodes.expiresAt, new Date())));
}

/** Checks a code: five tries, ten minutes, single use. */
export async function checkBarberCode(email: string, code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "El código tiene 6 números. Revísalo e inténtalo de nuevo." };
  const key = codeKey(email);
  const [row] = await db
    .select()
    .from(clubLoginCodes)
    .where(and(eq(clubLoginCodes.email, key), gt(clubLoginCodes.expiresAt, new Date())))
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
