import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { barberAccounts, barbers } from "@/db/schema";
import { checkCode, createCode, voidCodes } from "@/lib/codes";
import { hashPassword, LOCK_MS, MAX_FAILS, newVersion, safeEqual, verifyPassword, wasteTime } from "@/lib/passwords";
import { ensureSchema } from "@/lib/schema-sync";

export { passwordProblem, PASSWORD_MAX, PASSWORD_MIN } from "@/lib/passwords";

// Barbers sign in to their app (/barbero, also inside the Android app) with an email and a password
// they create themselves. Signing up is only possible with the email the shop owner registered for them
// in admin › Equipo, proven once with a 6-digit code. A barber email belongs to one team on the whole
// platform, so the email alone finds the barber and, through them, the shop.
//
// - Accounts live in bp_barber_accounts (one per barber, scrypt "s1$salt$hash" in `hash`, `salt` kept
//   for the old v4 format). Five misses in a row lock the account for 15 minutes.
// - Codes live in bp_login_codes under purpose barber-signup / barber-reset and the barber's shop.
// - Sessions are stateless signed tokens (HMAC-SHA256) naming the barber, their shop, a hash of their
//   email and the account's password version: changing the password, the owner resetting the account,
//   changing the email, hiding the barber or moving them ends every session at once.
//   On the web the token travels in an httpOnly cookie; the Android app sends it as a Bearer header.

export const BARBER_COOKIE = "barber_session";
export const BARBER_SESSION_DAYS = 60;
const SESSION_MS = BARBER_SESSION_DAYS * 24 * 60 * 60 * 1000;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const emailTag = (email: string) => sha(`barber-tag:${email.trim().toLowerCase()}`).slice(0, 16);
const normal = (email: string) => email.trim().toLowerCase();

function signingKey() {
  const secret = process.env.BARBER_SESSION_SECRET?.trim() || process.env.DATABASE_URL || "";
  if (!secret) throw new Error("No secret available to sign barber sessions");
  return createHash("sha256").update(`barberpro:barber-session:v2:${secret}`).digest();
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const hmac = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest();

type Payload = { b: number; s: number; e: string; p: string; iat: number; exp: number };
export type BarberRow = typeof barbers.$inferSelect;
export type BarberAccount = typeof barberAccounts.$inferSelect;

export function signBarberToken(barber: { id: number; shopId: number; email: string }, account: { pv: string }) {
  const now = Date.now();
  const payload = b64(JSON.stringify({ b: barber.id, s: barber.shopId, e: emailTag(barber.email), p: account.pv, iat: now, exp: now + SESSION_MS } satisfies Payload));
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
    if (!Number.isInteger(data.b) || !Number.isInteger(data.s) || typeof data.e !== "string" || typeof data.p !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

/** The signed-in barber for a token, or null. The shop id comes from the token and must still be the barber's. */
export async function barberFromToken(token: string | null | undefined): Promise<BarberRow | null> {
  const data = readToken(token);
  if (!data) return null;
  await ensureSchema();
  const [row] = await db
    .select({ barber: barbers, account: barberAccounts })
    .from(barbers)
    .innerJoin(barberAccounts, eq(barberAccounts.barberId, barbers.id))
    .where(and(eq(barbers.id, data.b), eq(barbers.shopId, data.s)))
    .limit(1);
  if (!row) return null;
  const { barber, account } = row;
  if (!barber.active || !barber.email || emailTag(barber.email) !== data.e) return null;
  if (account.shopId !== barber.shopId || account.email !== normal(barber.email) || !safeEqual(account.pv, data.p)) return null;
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

/** The active barber who uses this email, on any shop (an email belongs to one team only). */
export async function findBarberByEmail(email: string) {
  await ensureSchema();
  const [barber] = await db.select().from(barbers).where(and(sql`lower(${barbers.email}) = ${normal(email)}`, eq(barbers.active, true))).limit(1);
  return barber ?? null;
}

// ——— Codes ———

export type CodePurpose = "signup" | "reset";
const scope = (barber: Pick<BarberRow, "shopId">, email: string, purpose: CodePurpose) => ({ purpose: `barber-${purpose}`, shopId: barber.shopId, email: normal(email) });
export const createBarberCode = (barber: Pick<BarberRow, "shopId">, email: string, purpose: CodePurpose) => createCode(scope(barber, email, purpose));
export const voidBarberCodes = (barber: Pick<BarberRow, "shopId">, email: string, purpose: CodePurpose) => voidCodes(scope(barber, email, purpose));
export const checkBarberCode = (barber: Pick<BarberRow, "shopId">, email: string, code: string, purpose: CodePurpose) => checkCode(scope(barber, email, purpose), code);

// ——— Accounts ———

/** The barber's account, only while it still belongs to the email and shop the owner has on file for them. */
export async function accountFor(barber: Pick<BarberRow, "id" | "shopId" | "email">) {
  const [account] = await db.select().from(barberAccounts).where(eq(barberAccounts.barberId, barber.id)).limit(1);
  return account && barber.email && account.shopId === barber.shopId && account.email === normal(barber.email) ? account : null;
}

/** Which barbers of a shop have an account (for the owner's panel: a yes/no, nothing else). */
export async function barbersWithAccount(shopId: number, list: Pick<BarberRow, "id" | "email">[]) {
  if (!list.length) return new Set<number>();
  const rows = await db
    .select({ barberId: barberAccounts.barberId, email: barberAccounts.email })
    .from(barberAccounts)
    .where(and(eq(barberAccounts.shopId, shopId), inArray(barberAccounts.barberId, list.map((barber) => barber.id))));
  const byId = new Map(rows.map((row) => [row.barberId, row.email]));
  return new Set(list.filter((barber) => barber.email && byId.get(barber.id) === normal(barber.email)).map((barber) => barber.id));
}

/** Creates the account or replaces its password. A new password version ends every earlier session. */
export async function setPassword(barber: Pick<BarberRow, "id" | "shopId" | "email">, password: string): Promise<BarberAccount> {
  const hash = await hashPassword(password);
  const values = { shopId: barber.shopId, email: normal(barber.email), salt: "s1", hash: hash.slice(0, 128), pv: newVersion(), fails: 0, lockUntil: null, updatedAt: new Date() };
  // The hash string is "s1$<salt>$<hash>": 3 + 24 + 1 + 88 characters, well within the column.
  const [account] = await db
    .insert(barberAccounts)
    .values({ barberId: barber.id, ...values })
    .onConflictDoUpdate({ target: barberAccounts.barberId, set: values })
    .returning();
  return account;
}

/** Removes a barber's account: they have to sign up again, and their sessions end. */
export async function deleteAccount(shopId: number, barberId: number) {
  await db.delete(barberAccounts).where(and(eq(barberAccounts.barberId, barberId), eq(barberAccounts.shopId, shopId)));
}

/** v4 stored "<salt b64>" and "<hash b64>" apart; v5 stores the whole "s1$salt$hash" in `hash`. */
const storedHash = (account: BarberAccount) => (account.hash.startsWith("s1$") ? account.hash : `s1$${account.salt}$${account.hash}`);

type LoginResult = { ok: true; barber: BarberRow; account: BarberAccount } | { ok: false; error: string; status: number };
const WRONG = "Correo o contraseña incorrectos.";

/** Email + password. Five misses in a row lock the account for 15 minutes. */
export async function loginBarber(email: string, password: unknown): Promise<LoginResult> {
  const barber = await findBarberByEmail(email);
  const account = barber ? await accountFor(barber) : null;
  if (!barber || !account) {
    await wasteTime(password);
    return { ok: false, status: 400, error: WRONG };
  }
  const now = Date.now();
  const lockUntil = account.lockUntil?.getTime() ?? 0;
  if (lockUntil > now) {
    const minutes = Math.max(1, Math.ceil((lockUntil - now) / 60_000));
    return { ok: false, status: 429, error: `Demasiados intentos fallidos. Espera ${minutes} ${minutes === 1 ? "minuto" : "minutos"} o usa "Olvidé mi contraseña".` };
  }
  if (!(await verifyPassword(password, storedHash(account)))) {
    const fails = (lockUntil && lockUntil <= now ? 0 : account.fails) + 1;
    const locked = fails >= MAX_FAILS;
    await db.update(barberAccounts).set({ fails: locked ? 0 : fails, lockUntil: locked ? new Date(now + LOCK_MS) : null }).where(eq(barberAccounts.barberId, barber.id));
    return { ok: false, status: locked ? 429 : 400, error: locked ? 'Demasiados intentos fallidos. Tu cuenta quedó bloqueada 15 minutos; también puedes usar "Olvidé mi contraseña".' : WRONG };
  }
  if (account.fails || account.lockUntil) await db.update(barberAccounts).set({ fails: 0, lockUntil: null }).where(eq(barberAccounts.barberId, barber.id));
  return { ok: true, barber, account };
}
