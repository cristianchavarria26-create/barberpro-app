import { randomUUID } from "node:crypto";

// Server-only client for Mercado Pago Suscripciones (preapproval API), Chile / CLP.
// The access token is read only here, from MP_ACCESS_TOKEN, and never sent to the browser.
// MP_API_BASE exists only so the tests can point the app at a fake Mercado Pago; leave it unset.
//
// Docs (mercadopago.cl/developers):
//   POST /preapproval                       create a subscription without a plan, status "pending" → init_point (checkout)
//   GET  /preapproval/{id}                  subscription status: pending | authorized | paused | cancelled
//   PUT  /preapproval/{id} {status}         cancel ("cancelled") or pause
//   GET  /authorized_payments/search        the charges (invoices) of a subscription
//   GET  /authorized_payments/{id}          one charge (webhook topic subscription_authorized_payment)

export type MpPreapproval = {
  id: string;
  status?: string;
  external_reference?: string;
  payer_email?: string;
  init_point?: string;
  next_payment_date?: string;
  date_created?: string;
  reason?: string;
  auto_recurring?: { frequency?: number; frequency_type?: string; transaction_amount?: number; currency_id?: string };
};

export type MpAuthorizedPayment = {
  id: number | string;
  preapproval_id?: string;
  status?: string; // scheduled | processed | recycling | cancelled
  transaction_amount?: number;
  currency_id?: string;
  date_created?: string;
  debit_date?: string;
  last_modified?: string;
  payment?: { id?: number | string; status?: string; status_detail?: string } | null;
};

export class MpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const mpReady = () => Boolean(process.env.MP_ACCESS_TOKEN?.trim());
const base = () => (process.env.MP_API_BASE?.trim() || "https://api.mercadopago.com").replace(/\/+$/, "");

async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const token = process.env.MP_ACCESS_TOKEN?.trim();
  if (!token) throw new MpError(0, "MP_ACCESS_TOKEN is not set");
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method === "POST") headers["X-Idempotency-Key"] = randomUUID();
  const response = await fetch(`${base()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || !data) throw new MpError(response.status, `Mercado Pago ${method} ${path.split("?")[0]} → ${response.status} ${data?.message ?? ""}`.trim());
  return data;
}

/** Creates a subscription with no plan attached, waiting for the payer to add a card in Mercado Pago's checkout. */
export function createPreapproval(input: { reason: string; externalReference: string; payerEmail: string; months: number; amount: number; backUrl: string }) {
  return call<MpPreapproval>("POST", "/preapproval", {
    reason: input.reason,
    external_reference: input.externalReference,
    payer_email: input.payerEmail,
    auto_recurring: { frequency: input.months, frequency_type: "months", transaction_amount: input.amount, currency_id: "CLP" },
    back_url: input.backUrl,
    status: "pending",
  });
}

export const getPreapproval = (id: string) => call<MpPreapproval>("GET", `/preapproval/${encodeURIComponent(id)}`);
export const cancelPreapproval = (id: string) => call<MpPreapproval>("PUT", `/preapproval/${encodeURIComponent(id)}`, { status: "cancelled" });
export const getAuthorizedPayment = (id: string) => call<MpAuthorizedPayment>("GET", `/authorized_payments/${encodeURIComponent(id)}`);

export async function listAuthorizedPayments(preapprovalId: string) {
  const data = await call<{ results?: MpAuthorizedPayment[] }>("GET", `/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}&limit=100`);
  return Array.isArray(data.results) ? data.results : [];
}

/** For a webhook of topic "payment": the subscription a charge belongs to, when Mercado Pago says. */
export async function preapprovalOfPayment(paymentId: string): Promise<string | null> {
  const payment = await call<{ metadata?: Record<string, unknown>; point_of_interaction?: { transaction_data?: { subscription_id?: string } } }>("GET", `/v1/payments/${encodeURIComponent(paymentId)}`);
  const fromMeta = payment.metadata?.preapproval_id;
  return typeof fromMeta === "string" ? fromMeta : payment.point_of_interaction?.transaction_data?.subscription_id ?? null;
}

/** "approved" | "rejected" | "pending" for one charge of a subscription. */
export function chargeOutcome(charge: MpAuthorizedPayment): "approved" | "rejected" | "pending" {
  const paymentStatus = charge.payment?.status;
  if (paymentStatus === "approved") return "approved";
  if (paymentStatus === "rejected" || paymentStatus === "cancelled" || charge.status === "cancelled") return "rejected";
  return "pending";
}
