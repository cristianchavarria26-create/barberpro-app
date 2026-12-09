import { createHash, createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { barbers, clubLoginCodes, settings } from "@/db/schema";
import { ensureSchema } from "@/lib/schema-sync";

// Barbers sign in to their portal (/barbero, also inside the Android app) with an email and a password
// they create themselves. Signing up is only possible with the email the owner registered for them in
// admin › Equipo, and the email is proven once with a 6-digit code. No new tables or columns are needed:
//
// - Accounts live in settings.club_config.barberAccounts, keyed by barber id: { email, salt, hash, pv,
//   fails, lockUntil, createdAt, updatedAt }. Passwords are hashed with scrypt (node:crypto) and a
//   per-user salt, and compared in constant time. getSettings() strips this key, so no page, panel or
//   API that serialises the settings can ever send it to a browser; only this file reads it, with its
//   own query. Every write touches just that one barber's entry in a single SQL statement, so concurrent
//   writes to other club_config keys (booking notes, devices, push) can never undo it.
// - Codes live in club_login_codes, under a key that can never be a club member's email: "(barbero) "
//   followed by a hash of the purpose and address. Member emails are validated as plain addresses (no
//   spaces or brackets), so the two kinds of codes cannot collide, and the code hash uses its own prefix.
// - Sessions are stateless signed tokens (HMAC-SHA256). The key is derived on the server from
//   BARBER_SESSION_SECRET or, when that is not set, from DATABASE_URL. A token names the barber, a hash of
//   their email and their account's password version: changing the password, the owner resetting the
//   account, changing the email, hiding the barber or removing them ends every session at once.
//   On the web the token travels in an httpOnly cookie; the Android app sends it as a Bearer header.

export const BARBER_COOKIE = "barber_session";
export const BARBER_SESSION_DAYS = 60;
const SESSION_MS = BARBER_SESSION_DAYS * 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
export type CodePurpose = "signup" | "reset";
const codeKey = (email: string, purpose: CodePurpose) => `(barbero) ${sha(`barber-email:${purpose}:${email}`).slice(0, 40)}`;
const codeDigest = (email: string, code: string, purpose: CodePurpose) => sha(`barber-code:${purpose}:${email}:${code}`);
const emailTag = (email: string) => sha(`barber-tag:${email.trim().toLowerCase()}`).slice(0, 16);

function signingKey() {
  const secret = process.env.BARBER_SESSION_SECRET?.trim() || process.env.DATABASE_URL || "";
  if (!secret) throw new Error("No secret available to sign barber sessions");
  return createHash("sha256").update(`barberpro:barber-session:v1:${secret}`).digest();
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const hmac = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest();

type Payload = { b: number; e: string; p: string; iat: number; exp: number };

export function signBarberToken(barber: { id: number; email: string }, account: { pv: string }) {
  const now = Date.now();
  const payload = b64(JSON.stringify({ b: barber.id, e: emailTag(barber.email), p: account.pv, iat: now, exp: now + SESSION_MS } satisfies Payload));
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
    if (!Number.isInteger(data.b) || typeof data.e !== "string" || typeof data.p !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export type BarberRow = typeof barbers.$inferSelect;

/** The signed-in barber for a token, or null. Hidden or removed barbers, changed emails, reset accounts and changed passwords are refused. */
export async function barberFromToken(token: string | null | undefined): Promise<BarberRow | null> {
  const data = readToken(token);
  if (!data) return null;
  const [[barber], account] = await Promise.all([db.select().from(barbers).where(eq(barbers.id, data.b)), readAccount(data.b)]);
  if (!barber || !barber.active || !barber.email || emailTag(barber.email) !== data.e) return null;
  if (!account || account.email !== normal(barber.email) || !safeEqual(account.pv, data.p)) return null;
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
export async function createBarberCode(email: string, purpose: CodePurpose): Promise<CodeResult> {
  const key = codeKey(email, purpose);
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
  await db.insert(clubLoginCodes).values({ email: key, codeHash: codeDigest(email, code, purpose), expiresAt: new Date(Date.now() + CODE_MS) });
  return { ok: true, code };
}

export async function voidBarberCodes(email: string, purpose: CodePurpose) {
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(and(eq(clubLoginCodes.email, codeKey(email, purpose)), gt(clubLoginCodes.expiresAt, new Date())));
}

/** Checks a code: five tries, ten minutes, single use. */
export async function checkBarberCode(email: string, code: string, purpose: CodePurpose): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "El código tiene 6 números. Revísalo e inténtalo de nuevo." };
  const key = codeKey(email, purpose);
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
  const actual = Buffer.from(codeDigest(email, code, purpose), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    const attempts = row.attempts + 1;
    await db.update(clubLoginCodes).set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { expiresAt: new Date() } : {}) }).where(eq(clubLoginCodes.id, row.id));
    const left = MAX_ATTEMPTS - attempts;
    return { ok: false, error: left > 0 ? `Código incorrecto. Te quedan ${left} ${left === 1 ? "intento" : "intentos"}.` : "Código incorrecto. Pide uno nuevo." };
  }
  await db.update(clubLoginCodes).set({ expiresAt: new Date() }).where(eq(clubLoginCodes.id, row.id));
  return { ok: true };
}

// ——— Accounts (email + password) ———————————————————————————————————————————————

export type BarberAccount = { email: string; salt: string; hash: string; pv: string; fails: number; lockUntil: number; createdAt: string; updatedAt: string };

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 64;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

const normal = (email: string) => email.trim().toLowerCase();
function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseAccount(value: unknown): BarberAccount | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.email !== "string" || typeof item.salt !== "string" || typeof item.hash !== "string" || typeof item.pv !== "string") return null;
  return {
    email: item.email,
    salt: item.salt,
    hash: item.hash,
    pv: item.pv,
    fails: Number.isInteger(item.fails) ? (item.fails as number) : 0,
    lockUntil: typeof item.lockUntil === "number" ? item.lockUntil : 0,
    createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
  };
}

/** One barber's account, read straight from the database (never through getSettings, which strips it). */
async function readAccount(barberId: number): Promise<BarberAccount | null> {
  const [row] = await db.select({ value: sql<unknown>`${settings.clubConfig} -> 'barberAccounts' -> ${String(barberId)}::text` }).from(settings).where(eq(settings.id, 1));
  return parseAccount(row?.value);
}

/** The barber's account, only while it still belongs to the email the owner has on file for them. */
export async function accountFor(barber: Pick<BarberRow, "id" | "email">) {
  const account = await readAccount(barber.id);
  return account && barber.email && account.email === normal(barber.email) ? account : null;
}

/** Which barbers have an account (for the owner's panel: a yes/no, nothing else). */
export async function barbersWithAccount(list: Pick<BarberRow, "id" | "email">[]) {
  const [row] = await db.select({ value: sql<unknown>`${settings.clubConfig} -> 'barberAccounts'` }).from(settings).where(eq(settings.id, 1));
  const all = row?.value && typeof row.value === "object" ? (row.value as Record<string, unknown>) : {};
  return new Set(list.filter((barber) => { const account = parseAccount(all[String(barber.id)]); return Boolean(account && barber.email && account.email === normal(barber.email)); }).map((barber) => barber.id));
}

async function hashWith(password: string, salt: Buffer) {
  return scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, SCRYPT);
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return "La contraseña es demasiado larga.";
  return null;
}

/** Creates the account or replaces its password. A new password version ends every earlier session. */
export async function setPassword(barber: Pick<BarberRow, "id" | "email">, password: string): Promise<BarberAccount> {
  const salt = randomBytes(16);
  const hash = await hashWith(password, salt);
  const previous = await readAccount(barber.id);
  const now = new Date().toISOString();
  const account: BarberAccount = {
    email: normal(barber.email),
    salt: salt.toString("base64"),
    hash: hash.toString("base64"),
    pv: randomBytes(9).toString("base64url"),
    fails: 0,
    lockUntil: 0,
    createdAt: previous && previous.email === normal(barber.email) && previous.createdAt ? previous.createdAt : now,
    updatedAt: now,
  };
  await db
    .update(settings)
    .set({ clubConfig: sql`jsonb_set(${settings.clubConfig} || jsonb_build_object('barberAccounts', coalesce(${settings.clubConfig} -> 'barberAccounts', '{}'::jsonb)), array['barberAccounts', ${String(barber.id)}::text], ${JSON.stringify(account)}::jsonb)` })
    .where(eq(settings.id, 1));
  return account;
}

/** Removes a barber's account: they have to sign up again, and their sessions end. */
export async function deleteAccount(barberId: number) {
  await db.update(settings).set({ clubConfig: sql`${settings.clubConfig} #- array['barberAccounts', ${String(barberId)}::text]` }).where(eq(settings.id, 1));
}

/** Changes only the lock counters of an existing account, so it can never undo a password change made at the same time. */
async function setLock(barberId: number, fails: number, lockUntil: number) {
  const id = String(barberId);
  await db
    .update(settings)
    .set({ clubConfig: sql`jsonb_set(jsonb_set(${settings.clubConfig}, array['barberAccounts', ${id}::text, 'fails'], to_jsonb(${fails}::int)), array['barberAccounts', ${id}::text, 'lockUntil'], to_jsonb(${lockUntil}::bigint))` })
    .where(and(eq(settings.id, 1), sql`${settings.clubConfig} -> 'barberAccounts' ? ${id}::text`));
}

type LoginResult = { ok: true; barber: BarberRow; account: BarberAccount } | { ok: false; error: string; status: number };
const WRONG = "Correo o contraseña incorrectos.";
// Spent on a miss with no account, so a wrong email takes as long as a wrong password.
const DUMMY_SALT = randomBytes(16);

/** Email + password. Five misses in a row lock the account for 15 minutes. */
export async function loginBarber(email: string, password: string): Promise<LoginResult> {
  const barber = await findBarberByEmail(email);
  const account = barber ? await accountFor(barber) : null;
  if (!barber || !account) {
    await hashWith(String(password ?? "").slice(0, PASSWORD_MAX), DUMMY_SALT);
    return { ok: false, status: 400, error: WRONG };
  }
  const now = Date.now();
  if (account.lockUntil > now) {
    const minutes = Math.max(1, Math.ceil((account.lockUntil - now) / 60_000));
    return { ok: false, status: 429, error: `Demasiados intentos fallidos. Espera ${minutes} ${minutes === 1 ? "minuto" : "minutos"} o usa "Olvidé mi contraseña".` };
  }
  const expected = Buffer.from(account.hash, "base64");
  const actual = typeof password === "string" && password.length <= PASSWORD_MAX ? await hashWith(password, Buffer.from(account.salt, "base64")) : Buffer.alloc(expected.length);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual) || typeof password !== "string") {
    const fails = (account.lockUntil && account.lockUntil <= now ? 0 : account.fails) + 1;
    const locked = fails >= MAX_FAILS;
    await setLock(barber.id, locked ? 0 : fails, locked ? now + LOCK_MS : 0);
    return { ok: false, status: locked ? 429 : 400, error: locked ? 'Demasiados intentos fallidos. Tu cuenta quedó bloqueada 15 minutos; también puedes usar "Olvidé mi contraseña".' : WRONG };
  }
  if (account.fails || account.lockUntil) await setLock(barber.id, 0, 0);
  return { ok: true, barber, account };
}
