import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, depositPayments, shopMp } from "@/db/schema";
import { openSecret, sealSecret } from "@/lib/secret-box";
import { sendBarberPush } from "@/lib/fcm";

// Deposits ("abonos") paid with Mercado Pago straight into EACH SHOP'S OWN account.
//
// This is not the platform's billing: lib/mercadopago + MP_ACCESS_TOKEN are Cristian's account for the
// BarberPro subscription and are never used here. Here every call carries the token of ONE shop, read
// from bp_shop_mp by that shop's id and decrypted with the shop id bound in (lib/secret-box), so one
// shop's token can never be used for another shop. The token never goes back to a browser.
//
// Flow (Checkout Pro):
//   1. The customer reserves; the answer says Mercado Pago is available (mode "mp" or "both").
//   2. POST /api/appointments/abono-mp {action:"start"} with the reservation's receipt token →
//      POST /checkout/preferences with the shop's token, external_reference = reservation id → init_point.
//   3. Mercado Pago sends the customer back to /<slug>?abono_mp=<id> and notifies
//      /api/mp/abono-webhook?shop=<slug>. Both only trigger a CHECK: the payment is read again from
//      Mercado Pago's API with the shop's token and must be approved, in CLP, for at least the deposit,
//      collected by the connected account, and its external_reference must be a reservation of this shop.

export type MpMode = "mp" | "both";
export class ShopMpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const base = () => (process.env.MP_API_BASE?.trim() || "https://api.mercadopago.com").replace(/\/+$/, "");
const TOKEN = /^(APP_USR|TEST)-[\w-]{20,300}$/;
const PUBLIC_KEY = /^(APP_USR|TEST)-[\w-]{8,100}$/;

export const validMpToken = (value: unknown): value is string => typeof value === "string" && TOKEN.test(value.trim());

async function mpCall<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method === "POST") headers["X-Idempotency-Key"] = randomUUID();
  const response = await fetch(`${base()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || !data) throw new ShopMpError(response.status, `Mercado Pago ${method} ${path.split("?")[0]} → ${response.status} ${data?.message ?? ""}`.trim());
  return data;
}

type MpUser = { id: number | string; nickname?: string; site_id?: string; email?: string };

/** Asks Mercado Pago whose token this is (GET /users/me). Throws a message for the owner when it is not usable. */
export async function whoIs(tokenInput: string) {
  const token = tokenInput.trim();
  if (!TOKEN.test(token)) throw new ShopMpError(400, "Ese no parece un Access Token de Mercado Pago. Cópialo completo desde Tus integraciones › Credenciales de producción (empieza con APP_USR-).");
  let user: MpUser;
  try {
    user = await mpCall<MpUser>(token, "GET", "/users/me");
  } catch (error) {
    const status = error instanceof ShopMpError ? error.status : 0;
    if (status === 401 || status === 403) throw new ShopMpError(400, "Mercado Pago rechazó ese Access Token. Revisa que esté completo y que sea el de producción.");
    throw new ShopMpError(502, "No pudimos hablar con Mercado Pago. Inténtalo de nuevo en un momento.");
  }
  if (user.site_id && user.site_id !== "MLC") throw new ShopMpError(400, `Esa cuenta de Mercado Pago es de otro país (${user.site_id}). Los abonos se cobran en pesos chilenos: usa una cuenta de Mercado Pago Chile.`);
  return { id: String(user.id), nickname: String(user.nickname ?? "").slice(0, 120) || `Cuenta ${user.id}`, live: token.startsWith("APP_USR-") };
}

async function connectionRow(shopId: number) {
  const [row] = await db.select().from(shopMp).where(eq(shopMp.shopId, shopId)).limit(1);
  return row ?? null;
}

/** The shop's own token, decrypted. Only ever called with the shop id of the request being served. */
async function tokenOf(shopId: number) {
  const row = await connectionRow(shopId);
  if (!row) return null;
  const token = openSecret(shopId, row.tokenEnc);
  return token ? { row, token } : null;
}

/** What the owner's panel shows. Never the token. */
export async function mpStatus(shopId: number) {
  const row = await connectionRow(shopId);
  const readable = row ? openSecret(shopId, row.tokenEnc) !== null : false;
  const recent = row
    ? await db
        .select({ id: depositPayments.appointmentId, status: depositPayments.status, amount: depositPayments.amount, paidAt: depositPayments.paidAt, date: appointments.appointmentDate, time: appointments.appointmentTime, barber: appointments.barberName })
        .from(depositPayments)
        .innerJoin(appointments, and(eq(appointments.id, depositPayments.appointmentId), eq(appointments.shopId, shopId)))
        .where(and(eq(depositPayments.shopId, shopId), sql`${depositPayments.status} <> 'created'`))
        .orderBy(desc(depositPayments.id))
        .limit(15)
    : [];
  return {
    connected: Boolean(row && readable),
    // The row exists but the key that encrypted it changed: the owner must paste the token again.
    needsReconnect: Boolean(row && !readable),
    nickname: row?.nickname ?? "",
    mpUserId: row?.mpUserId ?? "",
    live: row?.live ?? true,
    mode: (row?.mode === "mp" ? "mp" : "both") as MpMode,
    publicKey: row?.publicKey ?? "",
    connectedAt: row?.connectedAt.toISOString() ?? null,
    recent: recent.map((item) => ({ ...item, paidAt: item.paidAt?.toISOString() ?? null })),
  };
}

/** Saves (or replaces) the shop's Mercado Pago account after checking the token with Mercado Pago. */
export async function connectMp(shopId: number, input: { token?: unknown; publicKey?: unknown; mode?: unknown }) {
  const token = typeof input.token === "string" ? input.token.trim() : "";
  const publicKey = typeof input.publicKey === "string" ? input.publicKey.trim() : "";
  if (publicKey && !PUBLIC_KEY.test(publicKey)) throw new ShopMpError(400, "La Public Key no es válida (empieza con APP_USR-). Puedes dejarla vacía.");
  const account = await whoIs(token);
  const mode: MpMode = input.mode === "mp" ? "mp" : "both";
  const values = { tokenEnc: sealSecret(shopId, token), publicKey, mpUserId: account.id, nickname: account.nickname, live: account.live, mode, updatedAt: new Date() };
  await db.insert(shopMp).values({ shopId, ...values, connectedAt: new Date() }).onConflictDoUpdate({ target: shopMp.shopId, set: values });
  return account;
}

export async function setMpMode(shopId: number, modeInput: unknown) {
  const mode: MpMode = modeInput === "mp" ? "mp" : "both";
  const updated = await db.update(shopMp).set({ mode, updatedAt: new Date() }).where(eq(shopMp.shopId, shopId)).returning({ shopId: shopMp.shopId });
  return updated.length > 0;
}

/** Re-reads the stored token's account (the "Verificar" button once connected). */
export async function recheckMp(shopId: number) {
  const found = await tokenOf(shopId);
  if (!found) throw new ShopMpError(400, "No hay una cuenta de Mercado Pago conectada (o hay que volver a pegar el Access Token).");
  const account = await whoIs(found.token);
  await db.update(shopMp).set({ nickname: account.nickname, mpUserId: account.id, live: account.live, updatedAt: new Date() }).where(eq(shopMp.shopId, shopId));
  return account;
}

export async function disconnectMp(shopId: number) {
  await db.delete(shopMp).where(eq(shopMp.shopId, shopId));
}

/** "mp" / "both" when the shop can take deposits with Mercado Pago right now, otherwise null. */
export async function mpDepositMode(shopId: number): Promise<MpMode | null> {
  const found = await tokenOf(shopId).catch(() => null);
  if (!found) return null;
  return found.row.mode === "mp" ? "mp" : "both";
}

type Appointment = typeof appointments.$inferSelect;
type MpPayment = {
  id: number | string;
  status?: string;
  status_detail?: string;
  external_reference?: string | null;
  transaction_amount?: number;
  currency_id?: string;
  collector_id?: number | string;
  collector?: { id?: number | string } | null;
  date_approved?: string | null;
};

export type DepositState = "paid" | "pending" | "rejected" | "none";

/** Starts a Mercado Pago checkout for the deposit of one reservation, with the shop's own token. */
export async function startDepositCheckout(shop: { id: number; slug: string; name: string }, appointment: Appointment, input: { brand: string; baseUrl: string }) {
  if (appointment.shopId !== shop.id) throw new ShopMpError(404, "No encontramos esa reserva.");
  if (appointment.status === "cancelled") throw new ShopMpError(409, "Esta reserva fue cancelada. Contacta a la barbería.");
  if (appointment.depositAmount <= 0) throw new ShopMpError(409, "Esta reserva no pide abono.");
  if (appointment.depositPaid) throw new ShopMpError(409, "El abono de esta reserva ya está pagado.");
  const found = await tokenOf(shop.id);
  if (!found) throw new ShopMpError(503, "Esta barbería no tiene Mercado Pago conectado. Paga el abono por transferencia.");
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(depositPayments).where(and(eq(depositPayments.shopId, shop.id), eq(depositPayments.appointmentId, appointment.id)));
  if (count >= 12) throw new ShopMpError(429, "Ya intentaste pagar muchas veces. Contacta a la barbería.");

  const reference = String(appointment.id).padStart(4, "0");
  const back = `${input.baseUrl}/${shop.slug}?abono_mp=${appointment.id}`;
  const https = input.baseUrl.startsWith("https://");
  const preference = await mpCall<{ id: string; init_point?: string; sandbox_init_point?: string }>(found.token, "POST", "/checkout/preferences", {
    items: [{ id: `abono-${appointment.id}`, title: `Abono reserva #${reference} · ${input.brand}`.slice(0, 250), description: `${appointment.serviceName} · ${appointment.appointmentDate} ${appointment.appointmentTime}`.slice(0, 250), quantity: 1, currency_id: "CLP", unit_price: appointment.depositAmount }],
    external_reference: String(appointment.id),
    metadata: { bp_shop_id: shop.id, bp_appointment_id: appointment.id },
    payer: { name: appointment.customerName.slice(0, 100), ...(appointment.customerEmail ? { email: appointment.customerEmail } : {}) },
    back_urls: { success: back, pending: back, failure: `${back}&mp=fallo` },
    ...(https ? { auto_return: "approved", notification_url: `${input.baseUrl}/api/mp/abono-webhook?shop=${encodeURIComponent(shop.slug)}&source_news=webhooks` } : {}),
    binary_mode: true,
  });
  await db.insert(depositPayments).values({ shopId: shop.id, appointmentId: appointment.id, preferenceId: String(preference.id).slice(0, 80), mpUserId: found.row.mpUserId, amount: appointment.depositAmount, status: "created" });
  const url = found.row.live ? preference.init_point : preference.sandbox_init_point || preference.init_point;
  if (!url) throw new ShopMpError(502, "Mercado Pago no entregó el enlace de pago.");
  return url;
}

const outcomeOf = (status: string | undefined): Exclude<DepositState, "none"> | "refunded" =>
  status === "approved" ? "paid" : status === "refunded" || status === "charged_back" ? "refunded" : status === "rejected" || status === "cancelled" ? "rejected" : "pending";

/**
 * Records one payment read from Mercado Pago with THIS shop's token. Anything that does not belong to
 * this shop's account and one of its reservations is ignored.
 */
async function applyPayment(shopId: number, mpUserId: string, payment: MpPayment): Promise<{ appointmentId: number; state: DepositState } | null> {
  const appointmentId = Number(payment.external_reference);
  if (!Number.isInteger(appointmentId) || appointmentId < 1) return null;
  const collector = String(payment.collector_id ?? payment.collector?.id ?? "");
  if (mpUserId && collector && collector !== mpUserId) return null;
  const [appointment] = await db.select().from(appointments).where(and(eq(appointments.id, appointmentId), eq(appointments.shopId, shopId))).limit(1);
  if (!appointment || appointment.depositAmount <= 0) return null;
  const outcome = outcomeOf(payment.status);
  const amountOk = payment.currency_id === "CLP" && Number(payment.transaction_amount) >= appointment.depositAmount;
  const paymentId = String(payment.id).slice(0, 40);
  const status = outcome === "paid" && !amountOk ? "rejected" : outcome === "paid" ? "approved" : outcome;
  const paidAt = status === "approved" ? (payment.date_approved ? new Date(payment.date_approved) : new Date()) : null;

  const newlyPaid = await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: depositPayments.id, status: depositPayments.status }).from(depositPayments).where(and(eq(depositPayments.mpPaymentId, paymentId), eq(depositPayments.shopId, shopId))).limit(1);
    if (existing) {
      if (existing.status !== status) await tx.update(depositPayments).set({ status, paidAt, updatedAt: new Date() }).where(eq(depositPayments.id, existing.id));
    } else {
      const [open] = await tx.select({ id: depositPayments.id }).from(depositPayments).where(and(eq(depositPayments.shopId, shopId), eq(depositPayments.appointmentId, appointmentId), sql`${depositPayments.mpPaymentId} is null`)).orderBy(desc(depositPayments.id)).limit(1);
      if (open) await tx.update(depositPayments).set({ mpPaymentId: paymentId, status, paidAt, amount: Math.round(Number(payment.transaction_amount) || 0), updatedAt: new Date() }).where(eq(depositPayments.id, open.id));
      else await tx.insert(depositPayments).values({ shopId, appointmentId, mpPaymentId: paymentId, mpUserId, status, paidAt, amount: Math.round(Number(payment.transaction_amount) || 0) }).onConflictDoNothing();
    }
    if (status === "approved" && !appointment.depositPaid) {
      await tx.update(appointments).set({ depositPaid: true }).where(and(eq(appointments.id, appointmentId), eq(appointments.shopId, shopId)));
      return true;
    }
    if (status === "refunded" && appointment.depositPaid && existing?.status === "approved") {
      await tx.update(appointments).set({ depositPaid: false }).where(and(eq(appointments.id, appointmentId), eq(appointments.shopId, shopId)));
    }
    return false;
  });
  if (newlyPaid) {
    await sendBarberPush(shopId, appointment.barberId, { title: "Abono pagado con Mercado Pago", body: `${appointment.customerName.split(" ")[0]}, ${appointment.serviceName}, ${appointment.appointmentTime} hrs` }).catch(() => undefined);
  }
  return { appointmentId, state: status === "approved" ? "paid" : status === "refunded" ? "rejected" : (status as DepositState) };
}

/** Looks up the deposit of one reservation in the shop's Mercado Pago account (used when the customer comes back). */
export async function checkDeposit(shopId: number, appointment: Appointment): Promise<DepositState> {
  if (appointment.shopId !== shopId) return "none";
  if (appointment.depositPaid) return "paid";
  const found = await tokenOf(shopId);
  if (!found) return "none";
  const data = await mpCall<{ results?: MpPayment[] }>(found.token, "GET", `/v1/payments/search?external_reference=${encodeURIComponent(String(appointment.id))}&sort=date_created&criteria=desc&limit=20`);
  let best: DepositState = "none";
  for (const payment of Array.isArray(data.results) ? data.results : []) {
    const result = await applyPayment(shopId, found.row.mpUserId, payment);
    if (!result || result.appointmentId !== appointment.id) continue;
    if (result.state === "paid") return "paid";
    if (result.state === "pending" || best === "none") best = result.state;
  }
  return best;
}

/** A notification on /api/mp/abono-webhook?shop=<slug>: reads the payment (or order) again with the shop's token. */
export async function handleDepositNotification(shopId: number, topic: string, dataId: string) {
  const found = await tokenOf(shopId);
  if (!found) return { handled: false };
  if (topic === "payment" || topic === "payments") {
    // A payment this shop's account cannot see (404) is not this shop's: nothing to do, no retry.
    const payment = await mpCall<MpPayment>(found.token, "GET", `/v1/payments/${encodeURIComponent(dataId)}`).catch((error) => {
      if (error instanceof ShopMpError && error.status === 404) return null;
      throw error;
    });
    if (!payment) return { handled: false };
    return { handled: Boolean(await applyPayment(shopId, found.row.mpUserId, payment)) };
  }
  if (topic === "merchant_order" || topic === "topic_merchant_order_wh") {
    const order = await mpCall<{ payments?: { id: number | string }[] }>(found.token, "GET", `/merchant_orders/${encodeURIComponent(dataId)}`);
    let handled = false;
    for (const item of order.payments ?? []) {
      const payment = await mpCall<MpPayment>(found.token, "GET", `/v1/payments/${encodeURIComponent(String(item.id))}`);
      handled = Boolean(await applyPayment(shopId, found.row.mpUserId, payment)) || handled;
    }
    return { handled };
  }
  return { handled: false };
}

/** How a reservation's deposit stands, for the barber app and the admin: MP payment, receipt, or pending. */
// Columns are written out with the table name: inside a subquery Drizzle's unqualified "id" would be read as dp.id.
export const depositMpPaidSql = sql<boolean>`exists (select 1 from bp_deposit_payments dp where dp.appointment_id = "bp_appointments"."id" and dp.shop_id = "bp_appointments"."shop_id" and dp.status = 'approved')`;
