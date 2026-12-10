import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { payments, shops, subscriptions } from "@/db/schema";
import { computeStatus, daysLeft, paidUntilAfterPayment, type BillingFacts } from "@/lib/billing-rules";
import * as mp from "@/lib/mercadopago";
import { PLANS, TRIAL_DAYS, formatCLP, monthlyValue, planById, type PlanId } from "@/lib/plans";
import { ensureSchema } from "@/lib/schema-sync";

// Subscription billing. bp_shops.plan_status stays the one status every page reads (suspended → public
// page "no disponible", public API 403); this module keeps it in line with bp_subscriptions:
//   · trial until trial_ends_at (sign-up + 3 days), then suspended unless something is paid;
//   · active while paid_until (Mercado Pago charges or transfers marked in /super) is in the future;
//   · manual_status = true (set in /super, and the demo shop) → never changed automatically.
// The check runs on every page/API visit (at most once a minute per server), after every Mercado Pago
// notification or return from the checkout, and once a day from the Vercel cron (/api/billing/cron).

type Fail = { ok: false; error: string; status?: number };
const fail = (error: string, status = 400): Fail => ({ ok: false, error, status });
export const PAYMENTS_OFF = "Pagos aún no configurados. Escríbenos para activar tu plan por transferencia.";
const DEMO_SLUG = "barrio-barber-club";

// ——— Keeping plan_status right ———

/** Gives every shop a billing row: the demo shop is exempt, older shops get the trial counted from sign-up (at least one more day). */
async function ensureRows() {
  await db.execute(sql`
    insert into bp_subscriptions (shop_id, manual_status, trial_ends_at)
    select s.id, s.slug = ${DEMO_SLUG},
      case when s.slug = ${DEMO_SLUG} then null else greatest(s.created_at + make_interval(days => ${TRIAL_DAYS}), now() + interval '1 day') end
    from bp_shops s
    where not exists (select 1 from bp_subscriptions b where b.shop_id = s.id)
    on conflict (shop_id) do nothing`);
}

type FactsRow = { shopId: number; planStatus: string; manual: boolean; trialEndsAt: Date | null; paidUntil: Date | null; mpStatus: string | null; authorizedAt: Date | null; rejected: boolean };

async function factsFor(shopIds: number[] | null): Promise<FactsRow[]> {
  const rows = await db
    .select({
      shopId: subscriptions.shopId,
      planStatus: shops.planStatus,
      manual: subscriptions.manualStatus,
      trialEndsAt: subscriptions.trialEndsAt,
      paidUntil: subscriptions.paidUntil,
      mpStatus: subscriptions.mpStatus,
      authorizedAt: subscriptions.authorizedAt,
      rejected: sql<boolean>`exists (select 1 from ${payments} p where p.shop_id = ${subscriptions.shopId} and p.source = 'mercadopago' and p.status = 'rejected' and ${subscriptions.authorizedAt} is not null and p.paid_at >= ${subscriptions.authorizedAt})`,
    })
    .from(subscriptions)
    .innerJoin(shops, eq(shops.id, subscriptions.shopId))
    .where(shopIds ? inArray(subscriptions.shopId, shopIds) : sql`true`);
  return rows;
}

const toFacts = (row: FactsRow): BillingFacts => ({ manual: row.manual, trialEndsAt: row.trialEndsAt, paidUntil: row.paidUntil, mpStatus: row.mpStatus, authorizedAt: row.authorizedAt, rejectedSinceAuthorized: row.rejected });

/** Applies computeStatus to the given shops (all when null). Returns the shops whose status changed. */
export async function enforce(shopIds: number[] | null = null, now = new Date()) {
  const changed: { shopId: number; from: string; to: string }[] = [];
  for (const row of await factsFor(shopIds)) {
    const status = computeStatus(toFacts(row), now);
    if (!status || status === row.planStatus) continue;
    await db.update(shops).set({ planStatus: status }).where(eq(shops.id, row.shopId));
    changed.push({ shopId: row.shopId, from: row.planStatus, to: status });
  }
  if (changed.length) console.log("Billing status changes:", JSON.stringify(changed));
  return changed;
}

let lastTick = 0;
let ticking: Promise<void> | null = null;
const tickEvery = () => {
  const value = Number(process.env.BILLING_CHECK_MS);
  return Number.isFinite(value) && value >= 0 ? value : 60_000;
};

/** The automatic check (trial expired → suspended, paid → active), at most once per BILLING_CHECK_MS per server. Never throws. */
export function billingTick(): Promise<void> {
  if (ticking) return ticking;
  if (Date.now() - lastTick < tickEvery()) return Promise.resolve();
  ticking = (async () => {
    try {
      await ensureSchema();
      await ensureRows();
      await enforce();
      lastTick = Date.now();
    } catch (error) {
      console.error("Billing check skipped:", error instanceof Error ? error.message : error);
    } finally {
      ticking = null;
    }
  })();
  return ticking;
}

// ——— Mercado Pago ———

async function subscriptionOf(shopId: number) {
  await ensureRows();
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.shopId, shopId)).limit(1);
  return row ?? null;
}

const date = (value: string | undefined | null) => {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
};

/** Records one subscription charge once; an approved charge extends paid_until by the plan's months. */
async function recordCharge(shopId: number, planId: PlanId, charge: mp.MpAuthorizedPayment) {
  const outcome = mp.chargeOutcome(charge);
  if (outcome === "pending") return;
  const ref = `ap-${charge.id}`;
  const plan = planById(planId) ?? PLANS[0];
  const paidAt = date(charge.debit_date) ?? date(charge.last_modified) ?? date(charge.date_created) ?? new Date();
  await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from bp_subscriptions where shop_id = ${shopId} for update`);
    const [existing] = await tx.select({ id: payments.id, status: payments.status }).from(payments).where(eq(payments.mpRef, ref)).limit(1);
    if (existing?.status === "approved" || existing?.status === outcome) return;
    let periodUntil: Date | null = null;
    if (outcome === "approved") {
      const [sub] = await tx.select({ paidUntil: subscriptions.paidUntil, trialEndsAt: subscriptions.trialEndsAt }).from(subscriptions).where(eq(subscriptions.shopId, shopId)).limit(1);
      periodUntil = paidUntilAfterPayment({ paidUntil: sub?.paidUntil ?? null, trialEndsAt: sub?.trialEndsAt ?? null }, paidAt, plan.months);
      await tx.update(subscriptions).set({ paidUntil: periodUntil, plan: plan.id, updatedAt: new Date() }).where(eq(subscriptions.shopId, shopId));
    }
    const values = { shopId, source: "mercadopago", mpRef: ref, plan: plan.id, amount: Math.round(Number(charge.transaction_amount) || plan.price), status: outcome, paidAt, periodUntil, note: charge.payment?.status_detail ? String(charge.payment.status_detail).slice(0, 200) : "" };
    if (existing) await tx.update(payments).set(values).where(eq(payments.id, existing.id));
    else await tx.insert(payments).values(values);
  });
}

/**
 * Reads the shop's Mercado Pago subscription and its charges from the API and applies them. Webhooks only
 * say "something changed": the API answer is the only thing trusted. `minAgeMs` skips a recent check.
 */
export async function syncSubscription(shopId: number, minAgeMs = 0): Promise<{ ok: true; synced: boolean } | Fail> {
  const sub = await subscriptionOf(shopId);
  if (!sub?.mpPreapprovalId || !mp.mpReady()) return { ok: true, synced: false };
  if (minAgeMs && sub.checkedAt && Date.now() - sub.checkedAt.getTime() < minAgeMs) return { ok: true, synced: false };
  const id = sub.mpPreapprovalId;
  const [pre, charges] = await Promise.all([mp.getPreapproval(id), mp.listAuthorizedPayments(id)]);
  // The subscription must be the one this shop created (external_reference "bp-shop-<id>-…").
  if (!String(pre.external_reference ?? "").startsWith(`bp-shop-${shopId}-`)) {
    console.error(`Preapproval ${id} does not belong to shop ${shopId}; ignored.`);
    return fail("La suscripción de Mercado Pago no corresponde a esta barbería.", 409);
  }
  const planId = (planById(sub.mpPlan)?.id ?? "mensual") as PlanId;
  const status = typeof pre.status === "string" ? pre.status.slice(0, 20) : sub.mpStatus;
  const now = new Date();
  await db
    .update(subscriptions)
    .set({
      mpStatus: status,
      nextChargeAt: date(pre.next_payment_date),
      authorizedAt: status === "authorized" && !sub.authorizedAt ? now : sub.authorizedAt,
      cancelledAt: status === "cancelled" && !sub.cancelledAt ? now : sub.cancelledAt,
      plan: status === "authorized" ? planId : sub.plan,
      checkedAt: now,
      updatedAt: now,
    })
    .where(and(eq(subscriptions.shopId, shopId), eq(subscriptions.mpPreapprovalId, id)));
  for (const charge of charges) {
    if (charge.preapproval_id && charge.preapproval_id !== id) continue;
    await recordCharge(shopId, planId, charge);
  }
  await enforce([shopId]);
  return { ok: true, synced: true };
}

/** Starts the Mercado Pago checkout for a plan. Returns the URL to send the owner to. */
export async function startCheckout(shopId: number, shopName: string, planInput: unknown, payerInput: unknown, appUrl: string): Promise<{ ok: true; url: string } | Fail> {
  if (!mp.mpReady()) return fail(PAYMENTS_OFF, 503);
  const plan = planById(planInput);
  if (!plan) return fail("Elige un plan.");
  const payerEmail = typeof payerInput === "string" ? payerInput.trim().toLowerCase().slice(0, 160) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) return fail("Escribe el correo de tu cuenta de Mercado Pago.");
  const sub = await subscriptionOf(shopId);
  if (!sub) return fail("No encontramos tu barbería.", 404);
  if (sub.mpPreapprovalId && sub.mpStatus === "authorized") return fail("Ya tienes una suscripción activa en Mercado Pago. Para cambiar de plan, cancélala primero y luego elige el nuevo.", 409);
  const previous = sub.mpPreapprovalId && sub.mpStatus === "pending" ? sub.mpPreapprovalId : null;
  let created: mp.MpPreapproval;
  try {
    created = await mp.createPreapproval({
      reason: `BarberPro ${plan.label} · ${shopName}`.slice(0, 120),
      externalReference: `bp-shop-${shopId}-${plan.id}-${Date.now()}`,
      payerEmail,
      months: plan.months,
      amount: plan.price,
      backUrl: `${appUrl}/admin?pago=mp`,
    });
  } catch (error) {
    console.error("Mercado Pago checkout error:", error instanceof Error ? error.message : error);
    return fail("Mercado Pago no respondió. Inténtalo de nuevo en un momento.", 502);
  }
  if (!created.id || !created.init_point) return fail("Mercado Pago no entregó el enlace de pago. Inténtalo de nuevo.", 502);
  await db
    .update(subscriptions)
    .set({ mpPreapprovalId: created.id, mpStatus: created.status ?? "pending", mpPlan: plan.id, payerEmail, authorizedAt: null, cancelledAt: null, nextChargeAt: null, checkedAt: new Date(), updatedAt: new Date() })
    .where(eq(subscriptions.shopId, shopId));
  // An unfinished earlier checkout is closed so it can never be paid by mistake.
  if (previous && previous !== created.id) await mp.cancelPreapproval(previous).catch(() => undefined);
  return { ok: true, url: created.init_point };
}

/** The owner cancels their Mercado Pago subscription. What is already paid stays active until paid_until. */
export async function cancelSubscription(shopId: number): Promise<{ ok: true } | Fail> {
  const sub = await subscriptionOf(shopId);
  if (!sub?.mpPreapprovalId || !["authorized", "pending", "paused"].includes(sub.mpStatus ?? "")) return fail("No tienes una suscripción de Mercado Pago para cancelar.");
  if (!mp.mpReady()) return fail(PAYMENTS_OFF, 503);
  try {
    await mp.cancelPreapproval(sub.mpPreapprovalId);
  } catch (error) {
    console.error("Mercado Pago cancel error:", error instanceof Error ? error.message : error);
    return fail("Mercado Pago no respondió. Inténtalo de nuevo en un momento.", 502);
  }
  await db.update(subscriptions).set({ mpStatus: "cancelled", cancelledAt: new Date(), nextChargeAt: null, updatedAt: new Date() }).where(eq(subscriptions.shopId, shopId));
  await enforce([shopId]);
  return { ok: true };
}

/** A webhook said a subscription or one of its charges changed: find the shop and re-read it from the API. */
export async function handleNotification(topic: string, resourceId: string): Promise<{ handled: boolean; shopId?: number }> {
  if (!mp.mpReady() || !resourceId) return { handled: false };
  let preapprovalId: string | null = null;
  if (topic === "subscription_preapproval" || topic === "preapproval") preapprovalId = resourceId;
  else if (topic === "subscription_authorized_payment" || topic === "authorized_payment") preapprovalId = (await mp.getAuthorizedPayment(resourceId)).preapproval_id ?? null;
  else if (topic === "payment") preapprovalId = await mp.preapprovalOfPayment(resourceId).catch(() => null);
  if (!preapprovalId) return { handled: false };
  const [row] = await db.select({ shopId: subscriptions.shopId }).from(subscriptions).where(eq(subscriptions.mpPreapprovalId, preapprovalId)).limit(1);
  if (!row) return { handled: false };
  const result = await syncSubscription(row.shopId);
  return { handled: result.ok, shopId: row.shopId };
}

/** Daily cron: re-read every Mercado Pago subscription, then the automatic check for all shops. */
export async function syncAll() {
  await ensureSchema();
  await ensureRows();
  const rows = await db.select({ shopId: subscriptions.shopId }).from(subscriptions).where(sql`${subscriptions.mpPreapprovalId} is not null and coalesce(${subscriptions.mpStatus}, '') <> 'cancelled'`);
  let synced = 0;
  for (const row of rows) {
    try {
      const result = await syncSubscription(row.shopId);
      if (result.ok && result.synced) synced += 1;
    } catch (error) {
      console.error(`Billing sync failed for shop ${row.shopId}:`, error instanceof Error ? error.message : error);
    }
  }
  const changed = await enforce();
  return { synced, changed: changed.length };
}

// ——— What the owner's panel shows ———

export async function billingInfo(shopId: number) {
  const sub = await subscriptionOf(shopId);
  const [shop] = await db.select({ planStatus: shops.planStatus }).from(shops).where(eq(shops.id, shopId)).limit(1);
  const [last] = await db.select({ amount: payments.amount, status: payments.status, paidAt: payments.paidAt, source: payments.source, plan: payments.plan }).from(payments).where(eq(payments.shopId, shopId)).orderBy(desc(payments.paidAt), desc(payments.id)).limit(1);
  const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);
  return {
    status: shop?.planStatus ?? "trial",
    manual: sub?.manualStatus ?? false,
    plan: sub?.plan ?? null,
    trialEndsAt: iso(sub?.trialEndsAt),
    trialDaysLeft: daysLeft(sub?.trialEndsAt ?? null),
    paidUntil: iso(sub?.paidUntil),
    nextChargeAt: iso(sub?.nextChargeAt),
    mp: sub?.mpPreapprovalId ? { status: sub.mpStatus, plan: sub.mpPlan, payerEmail: sub.payerEmail, cancelledAt: iso(sub.cancelledAt) } : null,
    lastPayment: last ? { amount: last.amount, status: last.status, paidAt: last.paidAt.toISOString(), source: last.source, plan: last.plan } : null,
    paymentsReady: mp.mpReady(),
    plans: PLANS,
  };
}
export type BillingInfo = Awaited<ReturnType<typeof billingInfo>>;

// ——— Super-admin ———

export async function superBilling() {
  await ensureRows();
  const subs = await db.select().from(subscriptions);
  const lastPayments = await db.execute<{ shop_id: number; amount: number; status: string; paid_at: string; source: string; plan: string | null }>(sql`
    select distinct on (shop_id) shop_id, amount, status, paid_at::text as paid_at, source, plan from bp_payments order by shop_id, paid_at desc, id desc`);
  const received = await db.execute<{ total: number }>(sql`select coalesce(sum(amount), 0)::int as total from bp_payments where status = 'approved' and paid_at > now() - interval '30 days'`);
  const lastBy = new Map(lastPayments.rows.map((row) => [Number(row.shop_id), row]));
  const statusRows = await db.select({ id: shops.id, planStatus: shops.planStatus }).from(shops);
  const statusBy = new Map(statusRows.map((row) => [row.id, row.planStatus]));
  let mrr = 0;
  const byShop: Record<number, unknown> = {};
  for (const sub of subs) {
    const plan = planById(sub.plan);
    const paying = statusBy.get(sub.shopId) === "active" && plan && ((sub.paidUntil && sub.paidUntil > new Date()) || sub.mpStatus === "authorized");
    if (paying && plan) mrr += monthlyValue(plan);
    const last = lastBy.get(sub.shopId);
    byShop[sub.shopId] = {
      plan: sub.plan,
      manual: sub.manualStatus,
      trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
      paidUntil: sub.paidUntil?.toISOString() ?? null,
      mpStatus: sub.mpStatus,
      nextChargeAt: sub.nextChargeAt?.toISOString() ?? null,
      lastPayment: last ? { amount: Number(last.amount), status: last.status, paidAt: last.paid_at, source: last.source, plan: last.plan } : null,
      mrr: paying && plan ? monthlyValue(plan) : 0,
    };
  }
  return { byShop, mrr, mrrText: formatCLP(mrr), received30d: Number(received.rows[0]?.total ?? 0) };
}

async function shopExists(shopId: number) {
  const [row] = await db.select({ id: shops.id }).from(shops).where(eq(shops.id, shopId)).limit(1);
  return Boolean(row);
}

/** Manual status from /super ("auto" gives the shop back to automatic billing). */
export async function superSetStatus(shopId: number, status: string): Promise<{ ok: true } | Fail> {
  if (!(await shopExists(shopId))) return fail("Esa barbería ya no existe.", 404);
  await ensureRows();
  if (status === "auto") {
    await db.update(subscriptions).set({ manualStatus: false, updatedAt: new Date() }).where(eq(subscriptions.shopId, shopId));
    await enforce([shopId]);
    return { ok: true };
  }
  if (status !== "active" && status !== "trial" && status !== "suspended") return fail("Revisa el estado.");
  await db.update(subscriptions).set({ manualStatus: true, updatedAt: new Date() }).where(eq(subscriptions.shopId, shopId));
  await db.update(shops).set({ planStatus: status }).where(eq(shops.id, shopId));
  return { ok: true };
}

/** Adds days of trial (from today or from the current trial end, whichever is later). Back to automatic billing. */
export async function superExtendTrial(shopId: number, daysInput: unknown): Promise<{ ok: true } | Fail> {
  const days = Math.round(Number(daysInput));
  if (!Number.isFinite(days) || days < 1 || days > 90) return fail("Elige entre 1 y 90 días.");
  if (!(await shopExists(shopId))) return fail("Esa barbería ya no existe.", 404);
  await ensureRows();
  await db
    .update(subscriptions)
    .set({ trialEndsAt: sql`greatest(coalesce(${subscriptions.trialEndsAt}, now()), now()) + make_interval(days => ${days})`, manualStatus: false, updatedAt: new Date() })
    .where(eq(subscriptions.shopId, shopId));
  await enforce([shopId]);
  return { ok: true };
}

/** A transfer received by Cristian: extends paid_until by the plan's months and records the payment. */
export async function superMarkPaid(shopId: number, planInput: unknown, amountInput: unknown, noteInput: unknown): Promise<{ ok: true } | Fail> {
  const plan = planById(planInput);
  if (!plan) return fail("Elige el plan pagado.");
  const amount = amountInput === undefined || amountInput === null || amountInput === "" ? plan.price : Math.round(Number(amountInput));
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return fail("Revisa el monto.");
  if (!(await shopExists(shopId))) return fail("Esa barbería ya no existe.", 404);
  await ensureRows();
  const note = typeof noteInput === "string" ? noteInput.trim().slice(0, 200) : "";
  await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from bp_subscriptions where shop_id = ${shopId} for update`);
    const [sub] = await tx.select({ paidUntil: subscriptions.paidUntil }).from(subscriptions).where(eq(subscriptions.shopId, shopId)).limit(1);
    const now = new Date();
    // A transfer counts from today, or from the end of what is already paid.
    const periodUntil = paidUntilAfterPayment({ paidUntil: sub?.paidUntil && sub.paidUntil > now ? sub.paidUntil : null, trialEndsAt: null }, now, plan.months);
    await tx.update(subscriptions).set({ paidUntil: periodUntil, plan: plan.id, manualStatus: false, updatedAt: now }).where(eq(subscriptions.shopId, shopId));
    await tx.insert(payments).values({ shopId, source: "manual", plan: plan.id, amount, status: "approved", paidAt: now, periodUntil, note: note || "Transferencia" });
  });
  await enforce([shopId]);
  return { ok: true };
}

/** A new shop's billing row: 3 days of trial from now. */
export function newShopBilling(shopId: number) {
  return { shopId, manualStatus: false, trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86_400_000) };
}
