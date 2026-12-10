// Isolation test for the BarberPro multi-tenant platform. Creates two throw-away shops through the real
// API (sign-up included: the 6-digit email code is planted in bp_login_codes, since no inbox is read),
// checks that what shop A does never shows up in or changes shop B, that owner A cannot read or write
// B's data, that barbers only see their own shop, and that a suspended shop refuses public calls.
// Everything it created is deleted at the end, even when a check fails.
//
// It also checks each shop's own Mercado Pago (deposits): that a shop's access token is never returned to
// a browser, cannot be decrypted as another shop's, and is the only token used for that shop's checkouts
// and payment checks. Mercado Pago is faked by a small local server, so start the app pointed at it:
//
//   MP_API_BASE=http://127.0.0.1:4020 DATABASE_URL=... npx next start -p 3000
//   BASE_URL=http://localhost:3000 MOCK_PORT=4020 DATABASE_URL=... node scripts/isolation-test.mjs
//
// Without MOCK_PORT the Mercado Pago checks are skipped.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import pg from "pg";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("localhost") ? undefined : { rejectUnauthorized: false } });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const tag = randomBytes(3).toString("hex");
const results = [];
const created = { owners: [], shops: [], emails: [] };

// ——— Fake Mercado Pago for the shops' own accounts (only with MOCK_PORT) ———
const MOCK_PORT = Number(process.env.MOCK_PORT || 0);
const TOKEN_A = `TEST-shopA-${tag}-0000000000000000000000`;
const TOKEN_B = `TEST-shopB-${tag}-1111111111111111111111`;
const MP_USERS = { [TOKEN_A]: { id: 7001001, nickname: "TIENDA_A" }, [TOKEN_B]: { id: 7002002, nickname: "TIENDA_B" } };
const mock = { requests: [], payments: [], seq: 0 };
const mockServer = MOCK_PORT
  ? http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const url = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
        const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
        const user = MP_USERS[token];
        const body = raw ? JSON.parse(raw) : null;
        mock.requests.push({ method: req.method, path: url.pathname, token, query: Object.fromEntries(url.searchParams), body });
        const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
        if (!user) return send(401, { message: "invalid access token" });
        if (url.pathname === "/users/me") return send(200, { id: user.id, nickname: user.nickname, site_id: "MLC" });
        if (url.pathname === "/checkout/preferences" && req.method === "POST") {
          mock.seq += 1;
          return send(201, { id: `pref-${mock.seq}`, init_point: `https://mp.example/checkout/${mock.seq}`, sandbox_init_point: `https://sandbox.mp.example/checkout/${mock.seq}` });
        }
        if (url.pathname === "/v1/payments/search") {
          return send(200, { results: mock.payments.filter((p) => p.collector_id === user.id && p.external_reference === url.searchParams.get("external_reference")) });
        }
        const one = /^\/v1\/payments\/(\w+)$/.exec(url.pathname);
        if (one) {
          // Like Mercado Pago: a payment is visible only to its collector (or payer).
          const payment = mock.payments.find((p) => String(p.id) === one[1] && (p.collector_id === user.id || p.payer_id === user.id));
          return payment ? send(200, payment) : send(404, { message: "not found" });
        }
        send(404, { message: "unknown path" });
      });
    })
  : null;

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

/** Each owner connects their own Mercado Pago; tokens never come back and never work for another shop. */
async function connectShopMp(A, B) {
  const bogus = await admin(A, "mpVerify", { input: { token: "hola" } });
  check("MP: a malformed access token is refused", bogus.data?.ok === false);
  const wrong = await admin(A, "mpVerify", { input: { token: `TEST-desconocido-${tag}-22222222222222222222` } });
  check("MP: a token Mercado Pago rejects is refused", wrong.data?.ok === false);
  const verified = await admin(A, "mpVerify", { input: { token: TOKEN_A } });
  check("MP: Verificar shows the account nickname", verified.data?.nickname === "TIENDA_A");
  check("MP: owner A connects their account", (await admin(A, "mpConnect", { input: { token: TOKEN_A, mode: "both" } })).data?.ok === true);
  const stateA = await admin(A, "state");
  const stateB = await admin(B, "state");
  check("MP: A's panel says 'conectado como TIENDA_A'", stateA.data?.mercadoPago?.connected && stateA.data.mercadoPago.nickname === "TIENDA_A");
  check("MP: A's token is never sent back to the panel", !JSON.stringify(stateA.data).includes(TOKEN_A) && !JSON.stringify(stateA.data).includes("token_enc") && !JSON.stringify(stateA.data).includes("tokenEnc"));
  check("MP: B's panel is not connected", stateB.data?.mercadoPago?.connected === false);
  const row = (await db.query("select token_enc from bp_shop_mp where shop_id = $1", [A.shop.id])).rows[0];
  check("MP: the token is stored encrypted", row && !row.token_enc.includes(TOKEN_A) && !row.token_enc.includes(tag) && row.token_enc.startsWith("v1."));
  // A's encrypted token copied into B's row must not decrypt there (the shop id is bound into the cipher).
  await db.query("insert into bp_shop_mp (shop_id, token_enc, mp_user_id, nickname) values ($1, $2, '7001001', 'COPIA') on conflict (shop_id) do update set token_enc = excluded.token_enc", [B.shop.id, row?.token_enc ?? "x"]);
  const copied = await admin(B, "state");
  check("MP: A's encrypted token copied into shop B cannot be used by B", copied.data?.mercadoPago?.connected === false && copied.data?.mercadoPago?.needsReconnect === true);
  const before = mock.requests.length;
  const recheckB = await admin(B, "mpRecheck");
  check("MP: B's re-check with the copied token never reaches Mercado Pago", recheckB.data?.ok === false && mock.requests.length === before);
  await db.query("delete from bp_shop_mp where shop_id = $1", [B.shop.id]);
  check("MP: owner B connects their own account", (await admin(B, "mpConnect", { input: { token: TOKEN_B, mode: "mp" } })).data?.ok === true);
  check("MP: B cannot change A's mode or disconnect A", (await post("/api/admin", { action: "mpDisconnect", token: B.token, shopId: A.shop.id })).data?.ok === true && (await admin(A, "state")).data?.mercadoPago?.connected === true);
  await admin(B, "mpDisconnect");
  check("MP: B's disconnect removed only B's account", (await admin(B, "state")).data?.mercadoPago?.connected === false && (await admin(A, "state")).data?.mercadoPago?.nickname === "TIENDA_A");
  await admin(B, "mpConnect", { input: { token: TOKEN_B, mode: "both" } });
}

/** A customer of A pays the deposit with Mercado Pago: only A's token is used, only A's payments count. */
async function depositWithShopMp(A, B, booking, barberAuth) {
  check("MP: the booking answer offers Mercado Pago for the deposit", booking?.mp === "both" && Boolean(booking?.token));
  const start = (extra = {}) => post("/api/appointments/abono-mp", { shop: A.shop.slug, id: booking.id, token: booking.token, action: "start", ...extra });
  const before = mock.requests.length;
  const started = await start();
  const prefs = mock.requests.slice(before).filter((item) => item.path === "/checkout/preferences");
  check("MP: checkout opens with a Mercado Pago link", started.status === 200 && String(started.data?.url).includes("checkout"), JSON.stringify(started.data));
  check("MP: the checkout was created with shop A's token only", prefs.length === 1 && prefs[0].token === TOKEN_A);
  check("MP: external_reference is the reservation id and the price is the deposit", prefs[0]?.body?.external_reference === String(booking.id) && prefs[0]?.body?.items?.[0]?.unit_price === 5000 && prefs[0]?.body?.items?.[0]?.currency_id === "CLP");
  check("MP: a wrong reservation token cannot start a checkout", (await start({ token: "0".repeat(48) })).status === 403);
  check("MP: A's reservation cannot be paid through B's slug", (await post("/api/appointments/abono-mp", { shop: B.shop.slug, id: booking.id, token: booking.token, action: "start" })).status === 403);

  // A payment collected by B's account that claims to be A's reservation: ignored everywhere.
  mock.payments.push({ id: 91000 + mock.seq, status: "approved", external_reference: String(booking.id), transaction_amount: 5000, currency_id: "CLP", collector_id: 7002002, payer_id: 1 });
  const forgedId = mock.payments.at(-1).id;
  await post(`/api/mp/abono-webhook?shop=${A.shop.slug}`, { type: "payment", data: { id: String(forgedId) } });
  await post(`/api/mp/abono-webhook?shop=${B.shop.slug}`, { type: "payment", data: { id: String(forgedId) } });
  const forged = (await post("/api/appointments/abono-mp", { shop: A.shop.slug, id: booking.id, token: booking.token, action: "check" })).data;
  const paidAfterForged = (await db.query("select deposit_paid from bp_appointments where id = $1", [booking.id])).rows[0]?.deposit_paid;
  check("MP: a payment into B's account does not pay A's deposit", forged?.state !== "paid" && paidAfterForged === false, JSON.stringify(forged));
  const rowsB = (await db.query("select count(*)::int as n from bp_deposit_payments where shop_id = $1", [B.shop.id])).rows[0].n;
  check("MP: B's webhook did not record A's reservation", rowsB === 0);

  // An underpaid payment into A's account does not count either.
  mock.payments.push({ id: 92000 + mock.seq, status: "approved", external_reference: String(booking.id), transaction_amount: 100, currency_id: "CLP", collector_id: 7001001, payer_id: 2 });
  const low = (await post("/api/appointments/abono-mp", { shop: A.shop.slug, id: booking.id, token: booking.token, action: "check" })).data;
  check("MP: a payment below the deposit is not accepted", low?.state !== "paid");

  // The real payment into A's account.
  mock.payments.push({ id: 93000 + mock.seq, status: "approved", external_reference: String(booking.id), transaction_amount: 5000, currency_id: "CLP", collector_id: 7001001, payer_id: 3, date_approved: new Date().toISOString() });
  const hook = await post(`/api/mp/abono-webhook?shop=${A.shop.slug}`, { type: "payment", data: { id: String(mock.payments.at(-1).id) } });
  check("MP: A's webhook verifies the payment with A's token", hook.data?.handled === true);
  const paid = (await post("/api/appointments/abono-mp", { shop: A.shop.slug, id: booking.id, token: booking.token, action: "check" })).data;
  check("MP: the deposit is now paid", paid?.state === "paid");
  const portalA = (await post("/api/barbero", { action: "state" }, barberAuth)).data;
  const item = portalA?.bookings?.find((entry) => entry.id === booking.id);
  check("MP: barber A sees 'pagado con Mercado Pago'", item?.depositPaid === true && item?.depositMp === true);
  const panelA = (await admin(A, "state")).data;
  check("MP: owner A sees it in the panel", panelA?.overview?.latest?.some((entry) => entry.id === booking.id && entry.depositMp) && panelA?.mercadoPago?.recent?.some((entry) => entry.id === booking.id && entry.status === "approved"));
  const panelB = (await admin(B, "state")).data;
  check("MP: owner B sees none of A's deposits", (panelB?.mercadoPago?.recent ?? []).length === 0);
  const usedB = mock.requests.filter((entry) => entry.token === TOKEN_B && (entry.path === "/checkout/preferences" || entry.path === "/v1/payments/search"));
  check("MP: B's token was never used for A's checkout or payment search", usedB.length === 0);
}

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
  if (mockServer) await connectShopMp(A, B);
  const bookA = await post("/api/appointments", { shop: A.shop.slug, serviceId: serviceA.id, barberId: barberA.id, date: nextA?.date, time: nextA?.time, name: "Cliente Prueba A", phone: "+56933333333", email: `cliente-a-${tag}@example.com`, acceptDeposit: true });
  check("Booking in A uses barber A's own deposit (5000)", bookA.status === 201 && bookA.data?.deposit === 5000, JSON.stringify(bookA.data));
  if (mockServer) await depositWithShopMp(A, B, bookA.data, auth);
  else console.log("SKIP  Mercado Pago (shop accounts) checks: run with MOCK_PORT and the app started with MP_API_BASE");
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
  // ——— WhatsApp confirmation and push devices stay inside the barber's own shop ———
  check("Barber A marks their booking as confirmed by WhatsApp", (await post("/api/barbero", { action: "markWhatsAppConfirmed", id: bookA2.data?.id }, auth)).data?.ok === true);
  check("Barber A cannot mark B's booking as confirmed", (await post("/api/barbero", { action: "markWhatsAppConfirmed", id: bookB.data?.id }, auth)).data?.ok === false);
  const confirmedA = (await post("/api/barbero", { action: "state" }, auth)).data?.bookings?.find((item) => item.id === bookA2.data?.id);
  check("The confirmation shows on barber A's booking", Boolean(confirmedA?.waConfirmedAt));
  const deviceToken = `fcm-test-${tag}-${"x".repeat(40)}`;
  check("Barber A registers a phone for push", (await post("/api/barbero", { action: "registerDevice", token: deviceToken, platform: "android" }, auth)).data?.ok === true);
  const device = (await db.query("select shop_id, barber_id from bp_barber_devices where token = $1", [deviceToken])).rows[0];
  check("The phone is saved under barber A and shop A only", device?.shop_id === A.shop.id && device?.barber_id === barberA.id);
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
  if (mockServer) await new Promise((resolve) => mockServer.listen(MOCK_PORT, "127.0.0.1", resolve));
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
  mockServer?.close();
  const failed = results.filter((item) => !item.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} failed` : ""}.`);
  process.exitCode = failed ? 1 : 0;
}
