// Isolation test for the BarberPro multi-tenant platform. Creates two throw-away shops through the real
// API (sign-up included: the 6-digit email code is planted in bp_login_codes, since no inbox is read),
// checks that what shop A does never shows up in or changes shop B, that owner A cannot read or write
// B's data, that barbers only see their own shop, and that a suspended shop refuses public calls.
// Everything it created is deleted at the end, even when a check fails.
//
//   BASE_URL=http://localhost:3000 DATABASE_URL=... node scripts/isolation-test.mjs
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("localhost") ? undefined : { rejectUnauthorized: false } });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const tag = randomBytes(3).toString("hex");
const results = [];
const created = { owners: [], shops: [], emails: [] };

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  → ${detail}` : ""}`);
}

async function post(path, body, headers = {}) {
  const response = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null) };
}
async function get(path) {
  const response = await fetch(`${BASE}${path}`, { cache: "no-store" });
  return { status: response.status, data: await response.json().catch(() => null), text: "" };
}

/** Plants a known code exactly as lib/codes would store it, so the sign-up API can be finished. */
async function plantCode(purpose, shopId, email) {
  const code = String(Math.floor(100000 + Math.random() * 899999));
  const key = `${purpose}:${shopId ?? "-"}:${sha(email.trim().toLowerCase()).slice(0, 40)}`;
  await db.query("insert into bp_login_codes (key, shop_id, code_hash, expires_at) values ($1, $2, $3, now() + interval '10 minutes')", [key, shopId, sha(`bp-code:${key}:${code}`)]);
  created.emails.push(key);
  return code;
}

async function signup(label) {
  const email = `bp-test-${label}-${tag}@example.com`;
  const input = { name: `Test ${label.toUpperCase()}`, shopName: `Test Iso ${label.toUpperCase()} ${tag}`, email, password: `Clave-${tag}-${label}-segura`, confirm: `Clave-${tag}-${label}-segura` };
  const code = await plantCode("owner-signup", null, email);
  const { status, data } = await post("/api/admin", { action: "signupFinish", ...input, code });
  if (status !== 200 || !data?.ok) throw new Error(`Sign-up ${label} failed: ${status} ${data?.error ?? ""}`);
  created.owners.push(email);
  created.shops.push(data.shop.id);
  return { email, token: data.token, shop: data.shop, panel: data };
}

const admin = (owner, action, extra = {}) => post("/api/admin", { action, token: owner.token, ...extra });

async function main() {
  await db.connect();
  const A = await signup("a");
  const B = await signup("b");
  check("Sign-up creates two different shops with their own slug", A.shop.id !== B.shop.id && A.shop.slug !== B.shop.slug);
  check("New shops start on trial", A.shop.planStatus === "trial" && B.shop.planStatus === "trial");
  check("Each new shop has its own 3-day trial", A.panel.billing?.status === "trial" && A.panel.billing.trialDaysLeft === 3 && B.panel.billing?.trialDaysLeft === 3);
  if (A.panel.billing && !A.panel.billing.paymentsReady) {
    // Server without MP_ACCESS_TOKEN: the pay button explains it and nothing else breaks.
    const off = await admin(A, "billingCheckout", { plan: "mensual", payerEmail: A.email });
    check("Without MP_ACCESS_TOKEN checkout answers 'Pagos aún no configurados'", off.status === 503 && String(off.data?.error).startsWith("Pagos aún no configurados"));
  }

  // ——— Owner A changes things in A ———
  const serviceA = A.panel.services[0];
  const serviceB = B.panel.services[0];
  await admin(A, "saveService", { input: { ...serviceA, name: "Corte A cambiado", price: 15000 } });
  await admin(A, "saveSettings", { input: { address: "Calle A 123", commune: "Comuna A", city: "Ciudad A", phone: "+56911111111", email: A.email, depositAmount: 2000, paymentInstructions: "Cuenta A" } });
  const barberEmailA = `bp-test-barber-a-${tag}@example.com`;
  const barberEmailB = `bp-test-barber-b-${tag}@example.com`;
  check("Owner A adds a barber", (await admin(A, "saveBarber", { input: { name: "Barbero A", email: barberEmailA, active: true } })).data?.ok);
  check("Owner B adds a barber", (await admin(B, "saveBarber", { input: { name: "Barbero B", email: barberEmailB, active: true } })).data?.ok);
  const dup = await admin(B, "saveBarber", { input: { name: "Copia", email: barberEmailA, active: true } });
  check("A barber email cannot be in two shops' teams", dup.data?.ok === false);

  const stateA = (await admin(A, "state")).data;
  const stateB = (await admin(B, "state")).data;
  check("A sees its own change", stateA.services.some((item) => item.name === "Corte A cambiado"));
  check("B's services did not change", JSON.stringify(stateB.services) === JSON.stringify(B.panel.services));
  check("B's address did not change", stateB.settings.address === B.panel.settings.address && stateB.settings.depositAmount === 0);
  check("A's panel holds only A's services", stateA.services.every((item) => !stateB.services.some((other) => other.id === item.id)));
  check("A's panel holds only A's barbers", stateA.barbers.length === 1 && stateA.barbers[0].name === "Barbero A");
  const barberA = stateA.barbers[0];
  const barberB = stateB.barbers[0];

  // ——— Owner A tries to reach B ———
  const hijack = await admin(A, "saveService", { input: { ...serviceB, name: "HACKEADO" } });
  check("Owner A cannot edit B's service", hijack.data?.ok === false);
  await admin(A, "deleteService", { id: serviceB.id });
  await admin(A, "deleteBarber", { id: barberB.id });
  await admin(A, "resetBarberAccount", { id: barberB.id });
  await admin(A, "saveBarber", { input: { id: barberB.id, email: "robado@example.com", active: false } });
  const afterB = (await admin(B, "state")).data;
  check("B's service survives A's delete", afterB.services.some((item) => item.id === serviceB.id && item.name === serviceB.name));
  check("B's barber survives A's delete/edit", afterB.barbers.some((item) => item.id === barberB.id && item.active && item.email === barberEmailB));
  const spoof = await post("/api/admin", { action: "saveService", token: A.token, shopId: B.shop.id, input: { name: "Nuevo vía shopId", description: "", duration: 30, price: 1000, active: true } });
  const afterSpoof = (await admin(B, "state")).data;
  check("A shopId in the request body is ignored (the session decides)", spoof.data?.ok && !afterSpoof.services.some((item) => item.name === "Nuevo vía shopId"));
  check("Owner A cannot open /api/super", (await post("/api/super", { action: "list", token: A.token })).status === 403);

  // ——— Public booking: each shop separate, barber's own deposit ———
  const nextA = (await get(`/api/availability?next=1&shop=${A.shop.slug}&service=${serviceA.id}`)).data?.next;
  check("Public availability answers for A", Boolean(nextA));
  const wrongShop = await post("/api/appointments", { shop: B.shop.slug, serviceId: serviceA.id, barberId: barberA.id, date: nextA?.date, time: nextA?.time, name: "Cliente Cruzado", phone: "+56922222222", acceptDeposit: true });
  check("A's service/barber cannot be booked through B's slug", wrongShop.status === 400);

  // Barber A signs up (code planted for the barber's shop), sets an own deposit and books are checked.
  const barberCode = await plantCode("barber-signup", A.shop.id, barberEmailA);
  const signupBarber = await post("/api/barbero", { action: "signupFinish", app: true, email: barberEmailA, name: "Barbero A", password: `Barbero-${tag}-A`, confirm: `Barbero-${tag}-A`, code: barberCode });
  check("Barber A creates their account with the email the owner added", signupBarber.data?.ok && signupBarber.data.shop?.slug === A.shop.slug);
  const barberToken = signupBarber.data?.token;
  const auth = { Authorization: `Bearer ${barberToken}` };
  check("Barber A sets an own deposit", (await post("/api/barbero", { action: "saveDeposit", input: { mode: "own", amount: 5000 } }, auth)).data?.profile?.depositAmount === 5000);
  const bookA = await post("/api/appointments", { shop: A.shop.slug, serviceId: serviceA.id, barberId: barberA.id, date: nextA?.date, time: nextA?.time, name: "Cliente Prueba A", phone: "+56933333333", email: `cliente-a-${tag}@example.com`, acceptDeposit: true });
  check("Booking in A uses barber A's own deposit (5000)", bookA.status === 201 && bookA.data?.deposit === 5000, JSON.stringify(bookA.data));
  await post("/api/barbero", { action: "saveDeposit", input: { mode: "off" } }, auth);
  const nextA2 = (await get(`/api/availability?next=1&shop=${A.shop.slug}&service=${serviceA.id}`)).data?.next;
  const bookA2 = await post("/api/appointments", { shop: A.shop.slug, serviceId: serviceA.id, barberId: barberA.id, date: nextA2?.date, time: nextA2?.time, name: "Cliente Prueba A", phone: "+56933333333" });
  check("Barber turns the deposit off → next booking asks none", bookA2.status === 201 && bookA2.data?.deposit === 0, JSON.stringify(bookA2.data));
  const serviceB2 = afterB.services[0];
  const nextB = (await get(`/api/availability?next=1&shop=${B.shop.slug}&service=${serviceB2.id}`)).data?.next;
  const bookB = await post("/api/appointments", { shop: B.shop.slug, serviceId: serviceB2.id, barberId: barberB.id, date: nextB?.date, time: nextB?.time, name: "Cliente Prueba B", phone: "+56944444444" });
  check("Booking in B is unaffected (B has no deposit)", bookB.status === 201 && bookB.data?.deposit === 0, JSON.stringify(bookB.data));

  const portal = (await post("/api/barbero", { action: "state" }, auth)).data;
  check("Barber A sees only A's bookings", portal?.ok && portal.bookings.length === 2 && portal.bookings.every((item) => item.customerName === "Cliente Prueba A"));
  const clients = (await post("/api/barbero", { action: "clients" }, auth)).data;
  check("Mis clientes lists only barber A's client", clients?.ok && clients.clients.length === 1 && clients.clients[0].name === "Cliente Prueba A");
  check("Barber A can save a note on their client", (await post("/api/barbero", { action: "saveClientNote", key: "933333333", notes: "Fade bajo" }, auth)).data?.ok);
  check("Barber A cannot note a client of B", (await post("/api/barbero", { action: "saveClientNote", key: "944444444", notes: "x" }, auth)).data?.ok === false);
  check("Barber A cannot change B's booking", (await post("/api/barbero", { action: "setStatus", id: bookB.data?.id, status: "cancelled" }, auth)).data?.ok === false);
  const statsA = (await admin(A, "stats", { month: nextA.date.slice(0, 7) })).data;
  const statsB = (await admin(B, "stats", { month: nextB.date.slice(0, 7) })).data;
  check("Owner stats count only their own shop", statsA?.reservations === 2 && statsB?.reservations === 1, `${statsA?.reservations}/${statsB?.reservations}`);

  // ——— Suspension ———
  // Suspended by hand (as from /super): manual_status keeps automatic billing from changing it back.
  await db.query("update bp_subscriptions set manual_status = true where shop_id = $1", [B.shop.id]);
  await db.query("update bp_shops set plan_status = 'suspended' where id = $1", [B.shop.id]);
  check("Suspended shop refuses availability", (await get(`/api/availability?next=1&shop=${B.shop.slug}`)).status === 403);
  check("Suspended shop refuses bookings", (await post("/api/appointments", { shop: B.shop.slug, serviceId: serviceB2.id, barberId: "any", date: nextB?.date, time: nextB?.time, name: "X", phone: "+56955555555" })).status === 403);
  const page = await fetch(`${BASE}/${B.shop.slug}`).then((response) => response.text());
  check("Suspended shop page says 'no disponible'", page.includes("no está disponible"));
  check("Shop A keeps working while B is suspended", (await get(`/api/availability?next=1&shop=${A.shop.slug}`)).status === 200);
  check("Owner B still gets into the panel with the notice", (await admin(B, "state")).data?.shop?.planStatus === "suspended");
}

try {
  await main();
} catch (error) {
  check("Test run finished without errors", false, error instanceof Error ? error.message : String(error));
} finally {
  // Cleanup: the shops (everything with their shop_id goes with them), the owners and the planted codes.
  if (created.shops.length) await db.query("delete from bp_shops where id = any($1::int[])", [created.shops]);
  if (created.owners.length) await db.query("delete from bp_owners where lower(email) = any($1::text[])", [created.owners]);
  if (created.emails.length) await db.query("delete from bp_login_codes where key = any($1::text[])", [created.emails]);
  const left = await db.query("select count(*)::int as n from bp_shops where slug like $1", [`%${tag}%`]);
  check("Cleanup removed the test shops", left.rows[0].n === 0);
  await db.end();
  const failed = results.filter((item) => !item.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} failed` : ""}.`);
  process.exitCode = failed ? 1 : 0;
}
