import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, blocks, reviews, services } from "@/db/schema";
import * as admin from "@/lib/admin";
import * as auth from "@/lib/auth";
import { clientIp } from "@/lib/barber-http";
import { ipAllowed } from "@/lib/club";
import { addDays, todayInChile } from "@/lib/booking";
import { getSettings } from "@/lib/data";
import * as club from "@/lib/club-admin";
import { mailReady, sendOwnerCode, smsReady } from "@/lib/notify";
import { addPushSubscription, pushPublicKey, pushReady, removePushSubscriptions } from "@/lib/push";
import { resolveClubConfig } from "@/lib/club-config";
import { resolveSiteConfig } from "@/lib/site-config";
import { monthStats, shopOverview } from "@/lib/stats";
import { barbersWithAccount } from "@/lib/barber-auth";
import * as billing from "@/lib/billing";
import * as shopMp from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const reply = (result: admin.Result) => json(result, result.ok ? 200 : 400);

/**
 * Everything the panel shows once the owner is signed in. The panel is for the shop as a whole: each
 * barber's reservations, customers, receipts, hours and profile live in their own app (/barbero), so
 * nothing here carries a customer's personal data or a barber's agenda — only counts and summaries.
 */
async function panelData(owner: auth.Owner) {
  const shopId = owner.shopId;
  if (!shopId || !owner.shop) return { state: "noshop", email: owner.email, isSuperAdmin: owner.isSuperAdmin };
  const today = todayInChile();
  const [settings, serviceRows, barberRows, reviewRows, blockRows, overview, slots] = await Promise.all([
    getSettings(shopId),
    db.select().from(services).where(eq(services.shopId, shopId)).orderBy(asc(services.id)),
    db
      .select({ id: barbers.id, name: barbers.name, role: barbers.role, photo: barbers.photo, email: barbers.email, active: barbers.active, hasPayment: sql<boolean>`length(trim(${barbers.paymentInstructions})) > 0`, ownHours: sql<boolean>`${barbers.schedule} is not null and jsonb_typeof(${barbers.schedule}) = 'array'` })
      .from(barbers)
      .where(eq(barbers.shopId, shopId))
      .orderBy(asc(barbers.id)),
    db
      .select({ id: reviews.id, name: reviews.name, rating: reviews.rating, comment: reviews.comment, status: reviews.status, date: reviews.createdAt })
      .from(reviews)
      .where(eq(reviews.shopId, shopId))
      .orderBy(desc(reviews.createdAt))
      .limit(300),
    // Closures of the whole shop only; each barber manages their own time off in their app.
    db
      .select({ id: blocks.id, barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime, reason: blocks.reason })
      .from(blocks)
      .where(and(eq(blocks.shopId, shopId), isNull(blocks.barberId), gte(blocks.endDate, addDays(today, -31))))
      .orderBy(asc(blocks.startDate), asc(blocks.startTime), asc(blocks.id))
      .limit(300),
    shopOverview(shopId, today),
    // Occupied times only (no names or contacts), so a new closure can warn how many reservations it overlaps.
    db
      .select({ barberId: appointments.barberId, barberName: appointments.barberName, date: appointments.appointmentDate, time: appointments.appointmentTime, duration: appointments.duration })
      .from(appointments)
      .where(and(eq(appointments.shopId, shopId), gte(appointments.appointmentDate, today), lte(appointments.appointmentDate, addDays(today, 730)), ne(appointments.status, "cancelled")))
      .limit(3000),
  ]);
  if (!settings) return { state: "noshop", email: owner.email, isSuperAdmin: owner.isSuperAdmin };
  const extra = resolveSiteConfig(settings.clubConfig);
  const [latestId, withAccount, plan, mercadoPago] = await Promise.all([club.latestAppointmentId(shopId), barbersWithAccount(shopId, barberRows), billing.billingInfo(shopId), shopMp.mpStatus(shopId).catch(() => null)]);
  return {
    state: "ready",
    email: owner.email,
    isSuperAdmin: owner.isSuperAdmin,
    // The status is read again with the billing data, in case a check just changed it.
    shop: { ...owner.shop, planStatus: plan.status },
    billing: plan,
    // The shop's own Mercado Pago for deposits: account name and mode only, never the token.
    mercadoPago,
    // Device subscriptions stay on the server; the panel only needs to know how many there are.
    settings: { ...settings, clubConfig: resolveClubConfig(settings.clubConfig), siteConfig: { ...extra, push: [] } },
    pushDevices: extra.push.length,
    push: { ready: pushReady(), publicKey: pushPublicKey() },
    latestAppointmentId: latestId,
    services: serviceRows,
    barbers: barberRows.map((row) => ({ ...row, hasAccount: withAccount.has(row.id) })),
    overview,
    slots,
    reviews: reviewRows,
    blocks: blockRows,
    today,
    notify: { email: mailReady(), sms: smsReady() },
  };
}

/** Mercado Pago's back_url and links: SITE_URL when set, otherwise the address the owner is using. */
function appUrl(request: Request) {
  const site = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (site && /^https?:\/\//.test(site)) return site;
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

/** Re-reads the owner's Mercado Pago subscription when it was not checked recently. Never blocks the panel on an error. */
async function refreshBilling(shopId: number | null, minAgeMs: number) {
  if (!shopId) return;
  await billing.syncSubscription(shopId, minAgeMs).catch((error) => console.error("Billing refresh failed:", error instanceof Error ? error.message : error));
}

const NO_MAIL = "BarberPro todavía no puede enviar correos (falta configurar el correo del servidor). Avísale a soporte.";

// One POST endpoint for the whole panel. Every request carries the session token in its JSON body,
// and nothing is read with GET. The shop being edited is ALWAYS the signed-in owner's: the browser
// never says which shop it means, so an owner cannot reach another shop's data.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") {
    return json({ ok: false, error: "Solicitud no válida." }, 400);
  }
  const input = body.input && typeof body.input === "object" ? body.input : {};
  const ip = clientIp(request);

  try {
    // ——— Sign in, sign up and forgotten password ———
    if (body.action === "login") {
      if (!ipAllowed(`owner-login:${ip}`, 40)) return json({ ok: false, error: "Demasiados intentos desde esta conexión. Espera un rato." }, 429);
      const result = await auth.login(body.email, body.password);
      if (!result.ok) return json(result, result.status);
      const owner = await auth.getOwner(result.token);
      if (!owner) throw new Error("The new session could not be read back");
      // Signing in returns the panel itself, so opening it never depends on a second request.
      return json({ ok: true, token: result.token, ...(await panelData(owner)) });
    }
    if (body.action === "signupStart") {
      const checked = auth.checkSignup(body);
      if (!checked.ok) return json(checked, checked.status);
      if (!mailReady()) return json({ ok: false, error: NO_MAIL }, 503);
      if (!ipAllowed(`owner-signup:${ip}`, 15)) return json({ ok: false, error: "Demasiadas solicitudes. Espera un rato e inténtalo de nuevo." }, 429);
      const created = await auth.signupCode(checked.email);
      if (!created.ok) return json(created, created.status);
      if (!(await sendOwnerCode(checked.email, created.code, "signup", checked.name))) {
        await auth.voidSignupCode(checked.email);
        return json({ ok: false, error: "No pudimos enviar el código a tu correo. Revisa que esté bien escrito." }, 503);
      }
      return json({ ok: true, sent: true });
    }
    if (body.action === "signupFinish") {
      const result = await auth.signupFinish(body);
      if (!result.ok) return json(result, result.status);
      const owner = await auth.getOwner(result.token);
      if (!owner) throw new Error("The new session could not be read back");
      return json({ ok: true, token: result.token, ...(await panelData(owner)) });
    }
    if (body.action === "resetStart") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 160) : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: "Escribe un correo válido." }, 400);
      if (!mailReady()) return json({ ok: false, error: NO_MAIL }, 503);
      if (!ipAllowed(`owner-reset:${ip}`, 15)) return json({ ok: false, error: "Demasiadas solicitudes. Espera un rato e inténtalo de nuevo." }, 429);
      const created = await auth.resetCode(email);
      if (!created.ok) return json(created, created.status);
      // The same answer whether or not the account exists, so this form cannot be used to find one.
      if (created.code && !(await sendOwnerCode(email, created.code, "reset"))) {
        await auth.voidResetCode(email);
        return json({ ok: false, error: "No pudimos enviar el código. Inténtalo de nuevo en un momento." }, 503);
      }
      return json({ ok: true, sent: true });
    }
    if (body.action === "resetFinish") {
      const result = await auth.resetFinish(body.email, body.code, body.password, body.confirm);
      if (!result.ok) return json(result, result.status);
      const owner = await auth.getOwner(result.token);
      if (!owner) throw new Error("The new session could not be read back");
      return json({ ok: true, token: result.token, ...(await panelData(owner)) });
    }

    const owner = await auth.getOwner(body.token);
    if (body.action === "state") {
      if (owner) {
        await refreshBilling(owner.shopId, 10 * 60_000);
        return json({ ok: true, ...(await panelData(owner)) });
      }
      return json({ ok: true, state: "login" });
    }

    // Everything below reads or changes the shop, so it requires a valid session.
    if (!owner) return json({ ok: false, error: "Tu sesión expiró. Vuelve a iniciar sesión." }, 401);
    if (body.action === "logout") {
      await auth.destroySession(body.token);
      return json({ ok: true });
    }
    if (body.action === "changePassword") {
      const result = await auth.changePassword(owner, body.current, body.password, body.confirm);
      return result.ok ? json({ ok: true, token: result.token }) : json(result, result.status);
    }
    const shopId = owner.shopId;
    if (!shopId) return json({ ok: false, error: "Tu cuenta no tiene una barbería." }, 403);

    switch (body.action) {
      case "billingCheckout": {
        const result = await billing.startCheckout(shopId, owner.shop?.name ?? "", body.plan, body.payerEmail, appUrl(request));
        return result.ok ? json(result) : json(result, result.status ?? 400);
      }
      case "billingCancel": {
        const result = await billing.cancelSubscription(shopId);
        return result.ok ? json(result) : json(result, result.status ?? 400);
      }
      case "billingRefresh": {
        // Polled after returning from Mercado Pago (previews never receive webhooks): at most every 10 s.
        await refreshBilling(shopId, 10_000);
        return json({ ok: true, billing: await billing.billingInfo(shopId) });
      }
      // ——— The shop's own Mercado Pago for deposits (never the platform's MP_ACCESS_TOKEN) ———
      case "mpVerify": {
        if (!ipAllowed(`mp-verify:${shopId}`, 30)) return json({ ok: false, error: "Demasiados intentos. Espera un rato." }, 429);
        const account = await shopMp.whoIs(String(input.token ?? ""));
        return json({ ok: true, nickname: account.nickname, mpUserId: account.id, live: account.live });
      }
      case "mpConnect": {
        if (!ipAllowed(`mp-verify:${shopId}`, 30)) return json({ ok: false, error: "Demasiados intentos. Espera un rato." }, 429);
        const account = await shopMp.connectMp(shopId, input);
        return json({ ok: true, nickname: account.nickname });
      }
      case "mpRecheck": {
        const account = await shopMp.recheckMp(shopId);
        return json({ ok: true, nickname: account.nickname });
      }
      case "mpMode":
        return (await shopMp.setMpMode(shopId, body.mode)) ? json({ ok: true }) : json({ ok: false, error: "Primero conecta tu cuenta de Mercado Pago." }, 400);
      case "mpDisconnect":
        await shopMp.disconnectMp(shopId);
        return json({ ok: true });
      case "stats": {
        const stats = await monthStats(shopId, body.month);
        return stats ? json({ ok: true, ...stats }) : json({ ok: false, error: "Ese mes no es válido." }, 400);
      }
      case "saveService":
        return reply(await admin.saveService(shopId, input));
      case "deleteService":
        return reply(await admin.deleteService(shopId, body.id));
      case "saveBarber":
        return reply(await admin.saveBarber(shopId, input));
      case "deleteBarber":
        return reply(await admin.deleteBarber(shopId, body.id));
      case "resetBarberAccount":
        return reply(await admin.resetBarberAccount(shopId, body.id));
      case "saveSettings":
        return reply(await admin.saveSettings(shopId, input));
      case "saveSchedule":
        return reply(await admin.saveSchedule(shopId, body.schedule));
      case "saveSitePhoto":
        return reply(await admin.saveSitePhoto(shopId, String(body.slot), typeof body.url === "string" ? body.url : ""));
      case "saveAiAdvisor":
        return reply(await club.saveAiAdvisor(shopId, input));
      case "saveTexts":
        return reply(await admin.saveTexts(shopId, input));
      case "saveTheme":
        return reply(await admin.saveTheme(shopId, input));
      case "setReviewStatus":
        return reply(await admin.setReviewStatus(shopId, body.id, body.status));
      case "deleteReview":
        return reply(await admin.deleteReview(shopId, body.id));
      case "saveBlock":
        return reply(await admin.saveBlock(shopId, input));
      case "deleteBlock":
        return reply(await admin.deleteBlock(shopId, body.id));
      case "poll":
        return json({ ok: true, ...(await club.newBookings(shopId, body.since)) });
      case "clubMembers":
        return json({ ok: true, members: await club.listMembers(shopId) });
      case "clubBonus":
        return reply(await club.adjustBonus(shopId, body.id, body.delta));
      case "clubRedeem":
        return reply(await club.redeemReward(shopId, body.id, body.tier, body.undo === true));
      case "clubNotes":
        return reply(await club.saveMemberNotes(shopId, body.id, body.notes));
      case "saveClubConfig":
        return reply(await club.saveClubConfig(shopId, input));
      case "saveGallery":
        return reply(await club.saveGallery(shopId, body.gallery));
      case "saveSocial":
        return reply(await club.saveSocial(shopId, input));
      case "saveOwnerAlerts":
        return reply(await club.saveOwnerAlerts(shopId, input));
      case "testOwnerAlerts":
        return reply(await club.testOwnerAlerts(shopId));
      case "testPush":
        return reply(await club.testPush(shopId));
      case "pushSubscribe":
        return (await addPushSubscription(shopId, body.subscription)) ? json({ ok: true }) : json({ ok: false, error: "Este navegador no entregó una suscripción válida." }, 400);
      case "pushUnsubscribe":
        await removePushSubscriptions(shopId, typeof body.endpoint === "string" ? [body.endpoint] : []);
        return json({ ok: true });
      default:
        return json({ ok: false, error: "Solicitud no válida." }, 400);
    }
  } catch (error) {
    if (error instanceof shopMp.ShopMpError && error.status < 500 && error.status > 0 && !error.message.startsWith("Mercado Pago ")) return json({ ok: false, error: error.message }, error.status);
    if (error instanceof shopMp.ShopMpError) return json({ ok: false, error: "No pudimos hablar con Mercado Pago. Inténtalo de nuevo en un momento." }, 502);
    console.error("Admin action error:", error);
    return json({ ok: false, error: "El servidor tuvo un problema al procesar la solicitud. Inténtalo de nuevo." }, 503);
  }
}
