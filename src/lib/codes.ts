import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { loginCodes } from "@/db/schema";
import { ensureSchema } from "@/lib/schema-sync";

// 6-digit email codes for every kind of sign-in on the platform. A code is stored under a key that
// names its purpose, its shop (when it has one) and the email, so codes of different shops or
// purposes can never be used for one another. Only a hash of the code is kept. Each code allows five
// tries, dies after ten minutes or once used, and each key may ask for 5 codes an hour, 45 s apart.

const CODE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export type CodeScope = { purpose: string; shopId: number | null; email: string };
const keyOf = ({ purpose, shopId, email }: CodeScope) => `${purpose}:${shopId ?? "-"}:${sha(email.trim().toLowerCase()).slice(0, 40)}`;
const codeDigest = (scope: CodeScope, code: string) => sha(`bp-code:${keyOf(scope)}:${code}`);

type CodeResult = { ok: true; code: string } | { ok: false; error: string; status: number };

export async function createCode(scope: CodeScope): Promise<CodeResult> {
  await ensureSchema();
  const key = keyOf(scope);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [stats] = await db
    .select({ count: sql<number>`count(*)::int`, last: sql<string | null>`max(${loginCodes.createdAt})` })
    .from(loginCodes)
    .where(and(eq(loginCodes.key, key), gte(loginCodes.createdAt, hourAgo)));
  if (stats?.last && Date.now() - new Date(stats.last).getTime() < 45_000) {
    return { ok: false, status: 429, error: "Ya te enviamos un código hace un momento. Revisa tu correo (también spam) o espera un minuto." };
  }
  if ((stats?.count ?? 0) >= 5) return { ok: false, status: 429, error: "Pediste muchos códigos en poco tiempo. Espera una hora e inténtalo de nuevo." };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.update(loginCodes).set({ expiresAt: new Date() }).where(and(eq(loginCodes.key, key), gt(loginCodes.expiresAt, new Date())));
  await db.delete(loginCodes).where(lt(loginCodes.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));
  await db.insert(loginCodes).values({ key, shopId: scope.shopId, codeHash: codeDigest(scope, code), expiresAt: new Date(Date.now() + CODE_MS) });
  return { ok: true, code };
}

export async function voidCodes(scope: CodeScope) {
  await db.update(loginCodes).set({ expiresAt: new Date() }).where(and(eq(loginCodes.key, keyOf(scope)), gt(loginCodes.expiresAt, new Date())));
}

export async function checkCode(scope: CodeScope, code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  await ensureSchema();
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "El código tiene 6 números. Revísalo e inténtalo de nuevo." };
  const [row] = await db
    .select()
    .from(loginCodes)
    .where(and(eq(loginCodes.key, keyOf(scope)), gt(loginCodes.expiresAt, new Date())))
    .orderBy(desc(loginCodes.createdAt))
    .limit(1);
  if (!row) return { ok: false, error: "El código venció o ya se usó. Pide uno nuevo." };
  if (row.attempts >= MAX_ATTEMPTS) {
    await db.update(loginCodes).set({ expiresAt: new Date() }).where(eq(loginCodes.id, row.id));
    return { ok: false, error: "Demasiados intentos con este código. Pide uno nuevo." };
  }
  const expected = Buffer.from(row.codeHash, "hex");
  const actual = Buffer.from(codeDigest(scope, code), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    const attempts = row.attempts + 1;
    await db.update(loginCodes).set({ attempts, ...(attempts >= MAX_ATTEMPTS ? { expiresAt: new Date() } : {}) }).where(eq(loginCodes.id, row.id));
    const left = MAX_ATTEMPTS - attempts;
    return { ok: false, error: left > 0 ? `Código incorrecto. Te quedan ${left} ${left === 1 ? "intento" : "intentos"}.` : "Código incorrecto. Pide uno nuevo." };
  }
  await db.update(loginCodes).set({ expiresAt: new Date() }).where(eq(loginCodes.id, row.id));
  return { ok: true };
}
