// Billing integration test for BarberPro: trial, suspension, Mercado Pago checkout / webhook / polling,
// cancellation, super-admin manual tools, and that one shop's billing never touches another's.
// Mercado Pago is faked by a small local server (no real money, no real token). Two throw-away shops are
// created through the real API and deleted at the end, with everything they own.
//
// Start the app pointed at the fake Mercado Pago, then run the test:
//   MP_API_BASE=http://127.0.0.1:4010 MP_ACCESS_TOKEN=TEST-mock MP_WEBHOOK_SECRET=whsec-test BILLING_CHECK_MS=0 \
//     DATABASE_URL=... npx next start -p 3100
//   BASE_URL=http://localhost:3100 MOCK_PORT=4010 MP_WEBHOOK_SECRET=whsec-test DATABASE_URL=... node scripts/billing-test.mjs
import { createHash, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import pg from "pg";

const BASE = (process.env.BASE_URL || "http://localhost:3100").replace(/\/+$/, "");
const MOCK_PORT = Number(process.env.MOCK_PORT || 4010);
const SECRET = process.env.MP_WEBHOOK_SECRET || "whsec-test";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("localhost") ? undefined : { rejectUnauthorized: false } });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const tag = randomBytes(3).toString("hex");
const results = [];
const created = { owners: [], shops: [], codes: [], superOwner: null };
const DAY = 86_400_000;

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  → ${detail}` : ""}`);
}
const near = (iso, target, toleranceMs = 10 * 60_000) => iso && Math.abs(new Date(iso).getTime() - target) < toleranceMs;

// ——— Fake Mercado Pago ———
const mock = { preapprovals: new Map(), charges: [], requests: [], seq: 0 };
const mockServer = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const url = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
    const body = raw ? JSON.parse(raw) : null;
    mock.requests.push({ method: req.method, path: url.pathname, auth: req.headers.authorization ?? "", body });
    const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (!String(req.headers.authorization ?? "").startsWith("Bearer ")) return send(401, { message: "unauthorized" });
    let match;
    if (req.method === "POST" && url.pathname === "/preapproval") {
      const id = `pre${tag}${++mock.seq}`;
      const pre = { id, status: body.status ?? "pending", external_reference: body.external_reference, payer_email: body.payer_email, reason: body.reason, auto_recurring: body.auto_recurring, back_url: body.back_url, init_point: `https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=${id}`, next_payment_date: null };
      mock.preapprovals.set(id, pre);
      return send(201, pre);
    }
    if ((match = url.pathname.match(/^\/preapproval\/([\w-]+)$/))) {
      const pre = mock.preapprovals.get(match[1]);
      if (!pre) return send(404, { message: "not found" });
      if (req.method === "PUT") Object.assign(pre, body);
      return send(200, pre);
    }
    if (url.pathname === "/authorized_payments/search") return send(200, { results: mock.charges.filter((charge) => charge.preapproval_id === url.searchParams.get("preapproval_id")) });
    if ((match = url.pathname.match(/^\/authorized_payments\/([\w-]+)$/))) {
      const charge = mock.charges.find((item) => String(item.id) === match[1]);
      return charge ? send(200, charge) : send(404, { message: "not found" });
    }
    send(404, { message: "unknown" });
  });
});
/** The payer finished the checkout and Mercado Pago charged the card. */
function payerSubscribes(preId, outcome = "approved", when = new Date()) {
  const pre = mock.preapprovals.get(preId);
  pre.status = "authorized";
  pre.next_payment_date = new Date(when.getTime() + 30 * DAY).toISOString();
  const charge = { id: `${Date.now()}${mock.charges.length}`, preapproval_id: preId, status: outcome === "approved" ? "processed" : "recycling", transaction_amount: pre.auto_recurring.transaction_amount, currency_id: "CLP", date_created: when.toISOString(), debit_date: when.toISOString(), payment: { id: Number(Date.now()), status: outcome } };
  mock.charges.push(charge);
  return charge;
}

// ——— App helpers ———
async function post(path, body, headers = {}) {
  const response = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null) };
}
const get = async (path) => (await fetch(`${BASE}${path}`, { cache: "no-store" })).status;
const admin = (owner, action, extra = {}) => post("/api/admin", { action, token: owner.token, ...extra });
const superCall = (action, extra = {}) => post("/api/super", { action, token: created.superOwner.token, ...extra });
const sub = async (shopId) => (await db.query("select s.*, (select plan_status from bp_shops where id = s.shop_id) as status from bp_subscriptions s where shop_id = $1", [shopId])).rows[0];
const touch = (owner) => admin(owner, "state"); // any request runs the automatic check (BILLING_CHECK_MS=0)

async function webhook(topic, id, { valid = true } = {}) {
  const requestId = randomBytes(8).toString("hex");
  const ts = String(Math.floor(Date.now() / 1000));
  const manifest = `id:${/^[a-z0-9]+$/i.test(id) ? id.toLowerCase() : id};request-id:${requestId};ts:${ts};`;
  const v1 = createHmac("sha256", valid ? SECRET : "wrong-secret").update(manifest).digest("hex");
  const response = await fetch(`${BASE}/api/mp/webhook?type=${topic}&data.id=${encodeURIComponent(id)}`, { method: "POST", headers: { "Content-Type": "application/json", "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId }, body: JSON.stringify({ type: topic, action: "updated", data: { id } }) });
  return { status: response.status, data: await response.json().catch(() => null) };
}

async function plantCode(purpose, shopId, email) {
  const code = String(Math.floor(100000 + Math.random() * 899999));
  const key = `${purpose}:${shopId ?? "-"}:${sha(email.trim().toLowerCase()).slice(0, 40)}`;
  await db.query("insert into bp_login_codes (key, shop_id, code_hash, expires_at) values ($1, $2, $3, now() + interval '10 minutes')", [key, shopId, sha(`bp-code:${key}:${code}`)]);
  created.codes.push(key);
  return code;
}

async function signup(label) {
  const email = `bp-bill-${label}-${tag}@example.com`;
  const password = `Clave-${tag}-${label}-segura`;
  const code = await plantCode("owner-signup", null, email);
  const { status, data } = await post("/api/admin", { action: "signupFinish", name: `Bill ${label}`, shopName: `Test Billing ${label.toUpperCase()} ${tag}`, email, password, confirm: password, code });
  if (status !== 200 || !data?.ok) throw new Error(`Sign-up ${label} failed: ${status} ${data?.error ?? ""}`);
  created.owners.push(email);
  created.shops.push(data.shop.id);
  return { email, token: data.token, shop: data.shop, panel: data };
}

/** A throw-away super-admin with a session planted in the database (Cristian's own account is never used). */
async function plantSuperAdmin() {
  const email = `bp-bill-super-${tag}@example.com`;
  const { rows } = await db.query("insert into bp_owners (email, name, password_hash, pv, is_super_admin) values ($1, 'Super Test', 'x', 'pvtest', true) returning id", [email]);
  const token = randomBytes(32).toString("hex");
  await db.query("insert into bp_owner_sessions (token_hash, owner_id, pv, expires_at) values ($1, $2, 'pvtest', now() + interval '1 hour')", [sha(token), rows[0].id]);
  created.owners.push(email);
  created.superOwner = { email, token };
}

async function main() {
  await new Promise((resolve) => mockServer.listen(MOCK_PORT, "127.0.0.1", resolve));
  await db.connect();
  await plantSuperAdmin();

  // ——— Sign-up: 3-day trial ———
  const A = await signup("a");
  const B = await signup("b");
  const subA = await sub(A.shop.id);
  check("New shop starts on trial", A.shop.planStatus === "trial" && B.shop.planStatus === "trial");
  check("trial_ends_at = sign-up + 3 days", near(subA.trial_ends_at, Date.now() + 3 * DAY));
  const billingA = A.panel.billing;
  check("Panel shows trial with 3 days left and the 3 plans", billingA?.status === "trial" && billingA.trialDaysLeft === 3 && billingA.plans.map((plan) => plan.price).join(",") === "29990,89990,129990");
  check("Panel knows payments are configured", billingA?.paymentsReady === true);
  const demo = (await db.query("select b.manual_status, s.plan_status from bp_subscriptions b join bp_shops s on s.id = b.shop_id where s.slug = 'barrio-barber-club'")).rows[0];
  check("Demo shop (barrio-barber-club) stays active and exempt", demo?.manual_status === true && demo?.plan_status === "active");

  // ——— Trial expired without a plan → suspended; B is not affected ———
  await db.query("update bp_subscriptions set trial_ends_at = now() - interval '1 minute' where shop_id = $1", [A.shop.id]);
  check("Expired trial: public API of A refuses (403)", (await get(`/api/availability?next=1&shop=${A.shop.slug}`)) === 403);
  check("Expired trial: A is suspended", (await sub(A.shop.id)).status === "suspended");
  const pageA = await fetch(`${BASE}/${A.shop.slug}`).then((response) => response.text());
  check("Suspended page says 'no disponible'", pageA.includes("no está disponible"));
  check("B keeps its trial while A is suspended", (await sub(B.shop.id)).status === "trial" && (await get(`/api/availability?next=1&shop=${B.shop.slug}`)) === 200);
  const stateA = (await touch(A)).data;
  check("Owner A still enters /admin and sees the suspended billing", stateA?.shop?.planStatus === "suspended" && stateA.billing?.status === "suspended");

  // ——— Checkout ———
  check("Unknown plan is refused", (await admin(A, "billingCheckout", { plan: "gratis", payerEmail: A.email })).status === 400);
  check("Invalid payer email is refused", (await admin(A, "billingCheckout", { plan: "semestral", payerEmail: "no-es-correo" })).status === 400);
  const checkout = await admin(A, "billingCheckout", { plan: "semestral", payerEmail: A.email });
  const sent = mock.requests.filter((item) => item.method === "POST" && item.path === "/preapproval").at(-1);
  check("Checkout returns the Mercado Pago init_point", checkout.data?.ok && checkout.data.url?.includes("preapproval_id="));
  check("Preapproval: every 6 months, $89.990 CLP, pending, payer email", sent?.body?.auto_recurring?.frequency === 6 && sent.body.auto_recurring.frequency_type === "months" && sent.body.auto_recurring.transaction_amount === 89990 && sent.body.auto_recurring.currency_id === "CLP" && sent.body.status === "pending" && sent.body.payer_email === A.email, JSON.stringify(sent?.body));
  check("Preapproval: back_url returns to /admin?pago=mp and reference names shop A", sent?.body?.back_url?.endsWith("/admin?pago=mp") && sent.body.external_reference.startsWith(`bp-shop-${A.shop.id}-semestral-`));
  check("Server calls Mercado Pago with its token (Bearer)", sent?.auth === "Bearer TEST-mock");
  const preA = [...mock.preapprovals.values()].find((pre) => pre.external_reference.startsWith(`bp-shop-${A.shop.id}-`)).id;
  check("A stays suspended until Mercado Pago confirms", (await sub(A.shop.id)).status === "suspended");

  const checkoutB = await admin(B, "billingCheckout", { plan: "mensual", payerEmail: B.email });
  const preB = [...mock.preapprovals.values()].find((pre) => pre.external_reference.startsWith(`bp-shop-${B.shop.id}-`))?.id;
  check("B gets its own, separate subscription", checkoutB.data?.ok && preB && preB !== preA);

  // ——— Webhook (production path) ———
  payerSubscribes(preA, "approved");
  const forged = await webhook("subscription_preapproval", preA, { valid: false });
  check("Webhook with a bad x-signature → 401 and nothing changes", forged.status === 401 && (await sub(A.shop.id)).status === "suspended");
  const hook = await webhook("subscription_preapproval", preA);
  const afterHook = await sub(A.shop.id);
  check("Signed webhook → A active", hook.status === 200 && hook.data?.handled === true && afterHook.status === "active" && afterHook.mp_status === "authorized");
  check("paid_until = payment + 6 months", near(afterHook.paid_until, new Date(new Date().setMonth(new Date().getMonth() + 6)).getTime(), 2 * DAY));
  const paymentsA = (await db.query("select * from bp_payments where shop_id = $1", [A.shop.id])).rows;
  check("One approved $89.990 Mercado Pago payment recorded", paymentsA.length === 1 && paymentsA[0].status === "approved" && paymentsA[0].amount === 89990 && paymentsA[0].source === "mercadopago");
  await webhook("subscription_preapproval", preA);
  const chargeA = mock.charges.find((charge) => charge.preapproval_id === preA);
  await webhook("subscription_authorized_payment", chargeA.id);
  const again = await sub(A.shop.id);
  check("Repeated notifications count the payment once", (await db.query("select count(*)::int as n from bp_payments where shop_id = $1", [A.shop.id])).rows[0].n === 1 && again.paid_until.getTime() === afterHook.paid_until.getTime());
  check("Unknown subscription in a webhook is ignored (200)", (await webhook("subscription_preapproval", `nope${tag}`)).data?.handled === false);
  check("B is untouched by A's payment", (await sub(B.shop.id)).status === "trial" && (await db.query("select count(*)::int as n from bp_payments where shop_id = $1", [B.shop.id])).rows[0].n === 0);

  // ——— Polling (preview path: no webhook) ———
  payerSubscribes(preB, "approved");
  const refresh = await admin(B, "billingRefresh");
  const subB = await sub(B.shop.id);
  check("Owner B's status check (no webhook) → B active", refresh.data?.billing?.status === "active" && subB.status === "active");
  check("Paying during the trial keeps the trial days (paid_until = trial end + 1 month)", near(subB.paid_until, new Date(new Date(subB.trial_ends_at).setMonth(new Date(subB.trial_ends_at).getMonth() + 1)).getTime(), 2 * DAY));
  check("A's paid period did not move", (await sub(A.shop.id)).paid_until.getTime() === afterHook.paid_until.getTime());
  check("Second checkout while subscribed is refused", (await admin(B, "billingCheckout", { plan: "anual", payerEmail: B.email })).status === 409);

  // ——— Owner cancels ———
  const cancel = await admin(A, "billingCancel");
  const putCancel = mock.requests.find((item) => item.method === "PUT" && item.path === `/preapproval/${preA}`);
  const cancelled = await sub(A.shop.id);
  check("Cancel calls Mercado Pago (status cancelled)", cancel.data?.ok && putCancel?.body?.status === "cancelled");
  check("After cancelling, A stays active until paid_until", cancelled.mp_status === "cancelled" && cancelled.status === "active");
  await db.query("update bp_subscriptions set paid_until = now() - interval '1 minute' where shop_id = $1", [A.shop.id]);
  await touch(A);
  check("Cancelled and paid period over → suspended", (await sub(A.shop.id)).status === "suspended");
  check("B still active", (await sub(B.shop.id)).status === "active");

  // ——— Failed renewal ———
  await db.query("update bp_subscriptions set paid_until = now() - interval '4 days', trial_ends_at = now() - interval '40 days' where shop_id = $1", [B.shop.id]);
  await touch(B);
  check("Renewal not paid 3 days after the period → suspended", (await sub(B.shop.id)).status === "suspended");

  // ——— Super-admin ———
  const list = await superCall("list");
  const rowA = list.data?.shops?.find((shop) => shop.id === A.shop.id);
  check("/super lists plan, trial end, paid until, last payment and MRR", rowA?.billing?.plan === "semestral" && rowA.billing.trialEndsAt && rowA.billing.paidUntil && rowA.billing.lastPayment?.amount === 89990 && typeof list.data?.totals?.mrr === "number");
  check("Owner (not super) cannot mark paid", (await post("/api/super", { action: "markPaid", token: A.token, shopId: A.shop.id, plan: "mensual" })).status === 403);
  const paid = await superCall("markPaid", { shopId: A.shop.id, plan: "mensual", note: "Transferencia test" });
  const manualA = await sub(A.shop.id);
  check("Mark paid (transfer) → A active for 1 month", paid.data?.ok && manualA.status === "active" && near(manualA.paid_until, new Date(new Date().setMonth(new Date().getMonth() + 1)).getTime(), 2 * DAY));
  check("Manual payment recorded with the plan price", (await db.query("select amount from bp_payments where shop_id = $1 and source = 'manual'", [A.shop.id])).rows[0]?.amount === 29990);
  const listed = (await superCall("list")).data;
  check("MRR counts A's monthly plan", listed?.totals?.mrr >= 29990 && listed.shops.find((shop) => shop.id === A.shop.id)?.billing?.mrr === 29990);
  const extended = await superCall("extendTrial", { shopId: B.shop.id, days: 5 });
  const trialB = await sub(B.shop.id);
  check("Extend trial 5 days → B on trial again", extended.data?.ok && trialB.status === "trial" && near(trialB.trial_ends_at, Date.now() + 5 * DAY));
  await superCall("setPlan", { shopId: A.shop.id, status: "suspended" });
  await touch(A);
  check("Manual suspend sticks even though A has paid", (await sub(A.shop.id)).status === "suspended" && (await sub(A.shop.id)).manual_status === true);
  await superCall("setPlan", { shopId: A.shop.id, status: "auto" });
  check("Back to automatic → A active again (paid)", (await sub(A.shop.id)).status === "active");
  check("B unaffected by A's manual changes", (await sub(B.shop.id)).status === "trial");
  check("Invalid days refused", (await superCall("extendTrial", { shopId: B.shop.id, days: 500 })).status === 400);
}

try {
  await main();
} catch (error) {
  check("Test run finished without errors", false, error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  if (created.shops.length) await db.query("delete from bp_shops where id = any($1::int[])", [created.shops]);
  if (created.owners.length) await db.query("delete from bp_owners where lower(email) = any($1::text[])", [created.owners]);
  if (created.codes.length) await db.query("delete from bp_login_codes where key = any($1::text[])", [created.codes]);
  const left = await db.query("select (select count(*)::int from bp_shops where slug like $1) + (select count(*)::int from bp_owners where email like $2) + (select count(*)::int from bp_subscriptions where shop_id = any($3::int[])) + (select count(*)::int from bp_payments where shop_id = any($3::int[])) as n", [`%${tag}%`, `%${tag}%`, created.shops]);
  check("Cleanup removed every test shop, owner, subscription and payment", left.rows[0].n === 0);
  await db.end();
  mockServer.close();
  const failed = results.filter((item) => !item.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} failed` : ""}.`);
  process.exitCode = failed ? 1 : 0;
}
