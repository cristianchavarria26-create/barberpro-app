import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { barbers, ownerSessions, owners, services, shops, subscriptions } from "@/db/schema";
import { billingTick, newShopBilling } from "@/lib/billing";
import { DEFAULT_PHOTOS, DEFAULT_SCHEDULE } from "@/lib/booking";
import { checkCode, createCode, voidCodes } from "@/lib/codes";
import { hashPassword, LOCK_MS, MAX_FAILS, newVersion, passwordProblem, safeEqual, verifyPassword, wasteTime } from "@/lib/passwords";
import { ensureSchema } from "@/lib/schema-sync";
import { refOf, slugify, validSlug, type ShopRef } from "@/lib/shop";

// Owners sign in to /admin with email + password (scrypt, 5 misses → 15 min lock). Sessions are random
// tokens stored as a hash, bound to the owner's password version (changing the password ends them all).
// The token travels in the request body (see app/admin/api.ts). The owner's shop is looked up from the
// session on every request: the browser never says which shop it edits.

export const SUPER_ADMIN_EMAIL = "cristian.chavarria26@gmail.com";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN = /^[a-f0-9]{64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const normal = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 160) : "");
const oneLine = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export type Owner = { id: number; email: string; name: string; isSuperAdmin: boolean; shopId: number | null; shop: ShopRef | null };
type Fail = { ok: false; error: string; status: number };
const fail = (error: string, status = 400): Fail => ({ ok: false, error, status });

async function createSession(owner: { id: number; pv: string }) {
  const token = randomBytes(32).toString("hex");
  await db.delete(ownerSessions).where(lt(ownerSessions.expiresAt, new Date()));
  await db.insert(ownerSessions).values({ tokenHash: digest(token), ownerId: owner.id, pv: owner.pv, expiresAt: new Date(Date.now() + SESSION_MS) });
  return token;
}

/** The signed-in owner and their shop, or null. A changed password version ends the session. */
export async function getOwner(token: unknown): Promise<Owner | null> {
  if (typeof token !== "string" || !TOKEN.test(token)) return null;
  await ensureSchema();
  await billingTick();
  const [row] = await db
    .select({ id: owners.id, email: owners.email, name: owners.name, isSuperAdmin: owners.isSuperAdmin, pv: owners.pv, sessionPv: ownerSessions.pv, shop: shops })
    .from(ownerSessions)
    .innerJoin(owners, eq(ownerSessions.ownerId, owners.id))
    .leftJoin(shops, eq(shops.ownerId, owners.id))
    .where(and(eq(ownerSessions.tokenHash, digest(token)), gt(ownerSessions.expiresAt, new Date())))
    .limit(1);
  if (!row || !safeEqual(row.pv, row.sessionPv)) return null;
  return { id: row.id, email: row.email, name: row.name, isSuperAdmin: row.isSuperAdmin, shopId: row.shop?.id ?? null, shop: row.shop ? refOf(row.shop) : null };
}

export async function destroySession(token: unknown) {
  if (typeof token === "string" && TOKEN.test(token)) await db.delete(ownerSessions).where(eq(ownerSessions.tokenHash, digest(token)));
}

async function ownerByEmail(email: string) {
  await ensureSchema();
  const [row] = await db.select().from(owners).where(sql`lower(${owners.email}) = ${email}`).limit(1);
  return row ?? null;
}

export async function login(emailInput: unknown, password: unknown): Promise<{ ok: true; token: string } | Fail> {
  const email = normal(emailInput);
  const owner = email ? await ownerByEmail(email) : null;
  if (!owner) {
    await wasteTime(password);
    return fail("Correo o contraseña incorrectos.");
  }
  const now = Date.now();
  const lockUntil = owner.lockUntil?.getTime() ?? 0;
  if (lockUntil > now) {
    const minutes = Math.max(1, Math.ceil((lockUntil - now) / 60_000));
    return fail(`Demasiados intentos fallidos. Espera ${minutes} ${minutes === 1 ? "minuto" : "minutos"} o usa "Olvidé mi contraseña".`, 429);
  }
  if (!(await verifyPassword(password, owner.passwordHash))) {
    const fails = (lockUntil && lockUntil <= now ? 0 : owner.fails) + 1;
    const locked = fails >= MAX_FAILS;
    await db.update(owners).set({ fails: locked ? 0 : fails, lockUntil: locked ? new Date(now + LOCK_MS) : null }).where(eq(owners.id, owner.id));
    return locked ? fail('Demasiados intentos fallidos. Tu cuenta quedó bloqueada 15 minutos; también puedes usar "Olvidé mi contraseña".', 429) : fail("Correo o contraseña incorrectos.");
  }
  // The account copied from the old panel moves to the current password format on its first sign-in.
  const upgrade = owner.passwordHash.startsWith("s1$") ? {} : { passwordHash: await hashPassword(password as string) };
  if (owner.fails || owner.lockUntil || "passwordHash" in upgrade) await db.update(owners).set({ fails: 0, lockUntil: null, ...upgrade }).where(eq(owners.id, owner.id));
  return { ok: true, token: await createSession(owner) };
}

// ——— Sign-up: name, shop name, email, 6-digit code, password ———

export type SignupInput = { name: unknown; shopName: unknown; email: unknown; password: unknown; confirm?: unknown };

export function checkSignup(input: SignupInput): { ok: true; name: string; shopName: string; email: string; password: string } | Fail {
  const name = oneLine(input.name, 100);
  const shopName = oneLine(input.shopName, 80);
  const email = normal(input.email);
  if (name.length < 2) return fail("Escribe tu nombre.");
  if (shopName.length < 3 || !slugify(shopName)) return fail("Escribe el nombre de tu barbería (al menos 3 letras).");
  if (!EMAIL.test(email)) return fail("Escribe un correo válido.");
  const problem = passwordProblem(input.password);
  if (problem) return fail(problem);
  if (typeof input.confirm === "string" && input.confirm !== input.password) return fail("Las contraseñas no coinciden.");
  return { ok: true, name, shopName, email, password: input.password as string };
}

export async function signupCode(email: string) {
  if (await ownerByEmail(email)) return fail('Ya existe una cuenta con ese correo. Ingresa o usa "Olvidé mi contraseña".', 409);
  return createCode({ purpose: "owner-signup", shopId: null, email });
}
export const voidSignupCode = (email: string) => voidCodes({ purpose: "owner-signup", shopId: null, email });

/** Free slug for a new shop: the name's slug, or the same with -2, -3... */
async function freeSlug(name: string, tx: typeof db) {
  let base = slugify(name) || "barberia";
  if (!validSlug(base)) base = `${base}-barberia`.slice(0, 58);
  for (let n = 1; n < 200; n += 1) {
    const slug = n === 1 ? base : `${base.slice(0, 54)}-${n}`;
    if (!validSlug(slug)) continue;
    const [taken] = await tx.select({ id: shops.id }).from(shops).where(eq(shops.slug, slug)).limit(1);
    if (!taken) return slug;
  }
  return `${base.slice(0, 40)}-${randomBytes(3).toString("hex")}`;
}

/** Brand-neutral starting texts for a new shop (the defaults in lib/texts belong to the demo). */
export function starterTexts(shopName: string): Record<string, string> {
  const upper = shopName.toUpperCase();
  return {
    brandName: upper.length > 22 ? upper : `${upper}.`,
    brandTagline: "",
    metaTitle: `${shopName} | Reserva tu hora online`,
    metaDescription: `Reserva tu hora en ${shopName}. Elige servicio, barbero y horario en segundos.`,
    servicesSign: `HECHO CON OFICIO / ${upper} ©`,
    clubText: "Creemos en tomarse el tiempo para hacer las cosas bien. Un espacio para desconectarte, conversar y salir sintiéndote como tu mejor versión.",
    teamLabel: "EQUIPO",
    teamTitle2: "DE LA CASA.",
    visitCaption: "TE ESPERAMOS",
    visitTitle2: "PARA TI.",
    footerLine2: "Siempre bienvenido.",
    footerRights: `© ${new Date().getFullYear()} ${upper}. TODOS LOS DERECHOS RESERVADOS.`,
    modalDoneTitle2: "PRONTO.",
  };
}

export async function signupFinish(input: SignupInput & { code: unknown }): Promise<{ ok: true; token: string; slug: string } | Fail> {
  const checked = checkSignup(input);
  if (!checked.ok) return checked;
  const { name, shopName, email, password } = checked;
  if (await ownerByEmail(email)) return fail('Ya existe una cuenta con ese correo. Ingresa o usa "Olvidé mi contraseña".', 409);
  const code = await checkCode({ purpose: "owner-signup", shopId: null, email }, String(input.code ?? "").replace(/\D/g, ""));
  if (!code.ok) return fail(code.error);
  const passwordHash = await hashPassword(password);
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bp-new-shop'))`);
    const [exists] = await tx.select({ id: owners.id }).from(owners).where(sql`lower(${owners.email}) = ${email}`).limit(1);
    if (exists) return null;
    const pv = newVersion();
    const [owner] = await tx.insert(owners).values({ email, name, passwordHash, pv, isSuperAdmin: email === SUPER_ADMIN_EMAIL }).returning({ id: owners.id, pv: owners.pv });
    const slug = await freeSlug(shopName, tx as unknown as typeof db);
    const [shop] = await tx
      .insert(shops)
      .values({ slug, name: shopName, ownerId: owner.id, planStatus: "trial", email, schedule: DEFAULT_SCHEDULE, depositAmount: 0, ...DEFAULT_PHOTOS, texts: starterTexts(shopName), theme: {}, clubConfig: { enabled: false } })
      .returning({ id: shops.id, slug: shops.slug });
    await tx.insert(services).values([
      { shopId: shop.id, name: "Corte de pelo", description: "Corte a tu medida.", duration: 45, price: 12000 },
      { shopId: shop.id, name: "Corte + barba", description: "Corte y perfilado de barba.", duration: 60, price: 18000 },
      { shopId: shop.id, name: "Barba", description: "Perfilado y cuidado de barba.", duration: 30, price: 8000 },
    ]);
    // 3-day free trial; after that the shop is suspended until a plan is paid (lib/billing).
    await tx.insert(subscriptions).values(newShopBilling(shop.id));
    return { owner, slug: shop.slug };
  });
  if (!created) return fail('Ya existe una cuenta con ese correo. Ingresa o usa "Olvidé mi contraseña".', 409);
  return { ok: true, token: await createSession(created.owner), slug: created.slug };
}

// ——— Forgot password: a code to the email, then a new password ———

export async function resetCode(email: string): Promise<{ ok: true; code: string | null } | Fail> {
  const owner = await ownerByEmail(email);
  if (!owner) return { ok: true, code: null };
  const created = await createCode({ purpose: "owner-reset", shopId: null, email });
  return created.ok ? { ok: true, code: created.code } : created;
}
export const voidResetCode = (email: string) => voidCodes({ purpose: "owner-reset", shopId: null, email });

export async function resetFinish(emailInput: unknown, codeInput: unknown, password: unknown, confirm?: unknown): Promise<{ ok: true; token: string } | Fail> {
  const email = normal(emailInput);
  const problem = passwordProblem(password);
  if (problem) return fail(problem);
  if (typeof confirm === "string" && confirm !== password) return fail("Las contraseñas no coinciden.");
  const owner = email ? await ownerByEmail(email) : null;
  if (!owner) return fail("El código venció o ya se usó. Pide uno nuevo.");
  const code = await checkCode({ purpose: "owner-reset", shopId: null, email }, String(codeInput ?? "").replace(/\D/g, ""));
  if (!code.ok) return fail(code.error);
  const pv = newVersion();
  await db.update(owners).set({ passwordHash: await hashPassword(password as string), pv, fails: 0, lockUntil: null }).where(eq(owners.id, owner.id));
  await db.delete(ownerSessions).where(eq(ownerSessions.ownerId, owner.id));
  return { ok: true, token: await createSession({ id: owner.id, pv }) };
}

/** Changes the password of the signed-in owner (needs the current one). Every other session ends. */
export async function changePassword(owner: Owner, current: unknown, password: unknown, confirm?: unknown): Promise<{ ok: true; token: string } | Fail> {
  const problem = passwordProblem(password);
  if (problem) return fail(problem);
  if (typeof confirm === "string" && confirm !== password) return fail("Las contraseñas no coinciden.");
  const checked = await login(owner.email, current);
  if (!checked.ok) return checked.status === 429 ? checked : fail("Tu contraseña actual no es correcta.");
  const pv = newVersion();
  await db.update(owners).set({ passwordHash: await hashPassword(password as string), pv }).where(eq(owners.id, owner.id));
  await db.delete(ownerSessions).where(eq(ownerSessions.ownerId, owner.id));
  return { ok: true, token: await createSession({ id: owner.id, pv }) };
}

/** Whether a barber of any shop already uses this email (an owner may also cut hair in their own shop). */
export async function barberEmailTaken(email: string, exceptBarberId: number | null) {
  const [row] = await db.select({ id: barbers.id, shopId: barbers.shopId }).from(barbers).where(sql`lower(${barbers.email}) = ${email}`).limit(1);
  return row && row.id !== exceptBarberId ? row : null;
}
