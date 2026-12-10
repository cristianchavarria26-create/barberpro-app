// Unit checks for the billing rules, plan prices and the Mercado Pago signature. No database, no network.
//   node scripts/billing-unit-test.mjs        (Node 22.18+ reads the .ts files directly)
import { addMonths, computeStatus, daysLeft, paidUntilAfterPayment } from "../src/lib/billing-rules.ts";
import { PLANS, formatCLP, monthlyValue, planById } from "../src/lib/plans.ts";
import { sign, signatureManifest, validSignature } from "../src/lib/mp-signature.ts";

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  → ${detail}` : ""}`);
};
const D = (iso) => new Date(iso);
const now = D("2026-12-10T16:00:00Z");
const base = { manual: false, trialEndsAt: null, paidUntil: null, mpStatus: null, authorizedAt: null, rejectedSinceAuthorized: false };
const day = 86_400_000;

// Plans and prices
check("Three plans with the agreed prices", PLANS.map((p) => `${p.id}:${p.months}:${p.price}`).join(",") === "mensual:1:29990,semestral:6:89990,anual:12:129990");
check("CLP format $29.990 / $129.990 / $0", formatCLP(29990) === "$29.990" && formatCLP(129990) === "$129.990" && formatCLP(0) === "$0" && formatCLP(1234567) === "$1.234.567");
check("Monthly value for MRR", monthlyValue(planById("mensual")) === 29990 && monthlyValue(planById("semestral")) === 14998 && monthlyValue(planById("anual")) === 10833);
check("Unknown plan is rejected", planById("gratis") === null && planById(undefined) === null);

// Status rules
check("Trial running → trial", computeStatus({ ...base, trialEndsAt: new Date(now.getTime() + day) }, now) === "trial");
check("Trial expired without payment → suspended", computeStatus({ ...base, trialEndsAt: new Date(now.getTime() - 1000) }, now) === "suspended");
check("No trial and nothing paid → suspended", computeStatus(base, now) === "suspended");
check("Paid period running → active (even after trial)", computeStatus({ ...base, trialEndsAt: new Date(now.getTime() - 5 * day), paidUntil: new Date(now.getTime() + day) }, now) === "active");
check("Paid period over, subscription cancelled → suspended", computeStatus({ ...base, paidUntil: new Date(now.getTime() - 1000), mpStatus: "cancelled" }, now) === "suspended");
check("Paid period over, MP still authorized (renewal retry) → active for 3 days", computeStatus({ ...base, paidUntil: new Date(now.getTime() - 2 * day), mpStatus: "authorized" }, now) === "active");
check("Renewal failed for more than 3 days → suspended", computeStatus({ ...base, paidUntil: new Date(now.getTime() - 4 * day), mpStatus: "authorized" }, now) === "suspended");
check("Just subscribed, first charge processing → active", computeStatus({ ...base, mpStatus: "authorized", authorizedAt: new Date(now.getTime() - 3600_000), trialEndsAt: new Date(now.getTime() - day) }, now) === "active");
check("First charge rejected → suspended", computeStatus({ ...base, mpStatus: "authorized", authorizedAt: new Date(now.getTime() - 3600_000), rejectedSinceAuthorized: true, trialEndsAt: new Date(now.getTime() - day) }, now) === "suspended");
check("Subscribed during trial keeps trial until first charge", computeStatus({ ...base, mpStatus: "pending", trialEndsAt: new Date(now.getTime() + day) }, now) === "trial");
check("Manual status is never changed", computeStatus({ ...base, manual: true }, now) === null);

// Paid period arithmetic
check("addMonths keeps the day", addMonths(D("2026-12-10T12:00:00Z"), 1).toISOString() === "2027-01-10T12:00:00.000Z");
check("addMonths clamps Jan 31 → Feb 28", addMonths(D("2027-01-31T12:00:00Z"), 1).toISOString() === "2027-02-28T12:00:00.000Z");
check("addMonths 12 months", addMonths(D("2026-12-10T12:00:00Z"), 12).toISOString() === "2027-12-10T12:00:00.000Z");
check("First payment during trial counts from trial end", paidUntilAfterPayment({ paidUntil: null, trialEndsAt: D("2026-12-12T12:00:00Z") }, D("2026-12-10T12:00:00Z"), 1).toISOString() === "2027-01-12T12:00:00.000Z");
check("Renewal before period end continues the period", paidUntilAfterPayment({ paidUntil: D("2027-01-12T12:00:00Z"), trialEndsAt: null }, D("2027-01-10T12:00:00Z"), 6).toISOString() === "2027-07-12T12:00:00.000Z");
check("Payment after a lapse counts from the payment", paidUntilAfterPayment({ paidUntil: D("2026-10-01T00:00:00Z"), trialEndsAt: null }, D("2026-12-10T12:00:00Z"), 12).toISOString() === "2027-12-10T12:00:00.000Z");
check("daysLeft rounds up and never negative", daysLeft(new Date(now.getTime() + 2.2 * day), now) === 3 && daysLeft(new Date(now.getTime() - day), now) === 0);

// Mercado Pago signature (x-signature: ts=…,v1=HMAC-SHA256("id:<data.id>;request-id:<x-request-id>;ts:<ts>;"))
const secret = "test-secret";
check("Manifest format", signatureManifest("ABC123", "req-1", "1704908010") === "id:abc123;request-id:req-1;ts:1704908010;");
const header = sign(secret, "123456", "req-9", "1704908010");
check("Valid signature accepted", validSignature({ header, requestId: "req-9", dataId: "123456", secret }));
check("Wrong secret rejected", !validSignature({ header, requestId: "req-9", dataId: "123456", secret: "other" }));
check("Changed data.id rejected", !validSignature({ header, requestId: "req-9", dataId: "999", secret }));
check("Missing / malformed header rejected", !validSignature({ header: null, requestId: "req-9", dataId: "123456", secret }) && !validSignature({ header: "ts=1,v1=zz", requestId: "req-9", dataId: "123456", secret }));

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
