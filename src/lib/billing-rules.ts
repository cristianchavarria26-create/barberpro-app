// The pure rules of BarberPro billing: which status a shop should have right now, and how far a payment
// extends what is paid. No database and no network, so scripts/billing-unit-test.mjs runs them directly.

export type ComputedStatus = "active" | "trial" | "suspended";

export type BillingFacts = {
  /** Status set by hand by the super-admin (or the exempt demo shop): automatic billing never changes it. */
  manual: boolean;
  trialEndsAt: Date | null;
  /** End of the period already paid (Mercado Pago or a manual transfer). */
  paidUntil: Date | null;
  /** Mercado Pago subscription (preapproval) status: pending, authorized, paused, cancelled. */
  mpStatus: string | null;
  /** When the Mercado Pago subscription was first seen authorized. */
  authorizedAt: Date | null;
  /** A Mercado Pago charge was rejected after the subscription was authorized. */
  rejectedSinceAuthorized: boolean;
};

const DAY = 86_400_000;
/** After subscribing, the first charge can take a moment: the shop stays active this long while it is processed. */
export const FIRST_CHARGE_GRACE_MS = 2 * DAY;
/** While Mercado Pago retries a renewal charge, the shop keeps working this long after its paid period. */
export const RENEWAL_GRACE_MS = 3 * DAY;

/** The status the shop should have, or null when it was set by hand and must be left alone. */
export function computeStatus(facts: BillingFacts, now: Date = new Date()): ComputedStatus | null {
  if (facts.manual) return null;
  const t = now.getTime();
  const authorized = facts.mpStatus === "authorized";
  if (facts.paidUntil && facts.paidUntil.getTime() > t) return "active";
  if (authorized && facts.paidUntil && facts.paidUntil.getTime() + RENEWAL_GRACE_MS > t) return "active";
  if (authorized && !facts.paidUntil && !facts.rejectedSinceAuthorized && facts.authorizedAt && facts.authorizedAt.getTime() + FIRST_CHARGE_GRACE_MS > t) return "active";
  if (facts.trialEndsAt && facts.trialEndsAt.getTime() > t) return "trial";
  return "suspended";
}

/** Adds calendar months in UTC, keeping the day of month when it exists (Jan 31 + 1 → Feb 28/29). */
export function addMonths(date: Date, months: number) {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, last));
  return result;
}

/**
 * The new end of the paid period after a payment for `months`. The period starts at the latest of the
 * payment date, what was already paid and — for the first payment — the end of the free trial, so paying
 * early never loses trial or paid days.
 */
export function paidUntilAfterPayment(current: { paidUntil: Date | null; trialEndsAt: Date | null }, paidAt: Date, months: number) {
  const starts = [paidAt.getTime()];
  if (current.paidUntil) starts.push(current.paidUntil.getTime());
  else if (current.trialEndsAt) starts.push(current.trialEndsAt.getTime());
  return addMonths(new Date(Math.max(...starts)), months);
}

/** Whole days left until `end` (rounded up; 0 when it already passed). */
export function daysLeft(end: Date | null, now: Date = new Date()) {
  if (!end) return 0;
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY));
}
