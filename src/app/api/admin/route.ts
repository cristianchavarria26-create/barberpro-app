import { asc, desc, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, blocks, reviews, services } from "@/db/schema";
import * as admin from "@/lib/admin";
import { adminExists, destroySession, getAdmin } from "@/lib/auth";
import { addDays, todayInChile } from "@/lib/booking";
import { getSettings } from "@/lib/data";
import * as club from "@/lib/club-admin";
import { mailReady, smsReady } from "@/lib/notify";
import { addPushSubscription, pushPublicKey, pushReady, removePushSubscriptions } from "@/lib/push";
import { resolveClubConfig } from "@/lib/club-config";
import { resolveSiteConfig } from "@/lib/site-config";
import { monthStats } from "@/lib/stats";
import { readBookingNotes } from "@/lib/booking-notes";
import { saveSchedule as saveBarberSchedule } from "@/lib/barber-portal";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const reply = (result: admin.Result) => json(result, result.ok ? 200 : 400);

/** Everything the panel shows once the owner is signed in. */
async function panelData(email: string) {
  const [settings, serviceRows, barberRows, appointmentRows, reviewRows, blockRows] = await Promise.all([
    getSettings(),
    db.select().from(services).orderBy(asc(services.id)),
    db.select().from(barbers).orderBy(asc(barbers.id)),
    db
      .select({
        id: appointments.id,
        serviceName: appointments.serviceName,
        barberName: appointments.barberName,
        barberId: appointments.barberId,
        date: appointments.appointmentDate,
        time: appointments.appointmentTime,
        duration: appointments.duration,
        price: appointments.price,
        depositAmount: appointments.depositAmount,
        depositPaid: appointments.depositPaid,
        status: appointments.status,
        customerName: appointments.customerName,
        customerPhone: appointments.customerPhone,
        customerEmail: appointments.customerEmail,
        hasReceipt: sql<boolean>`${appointments.receiptImageId} is not null`,
        customerNotice: appointments.customerNotice,
        barberNotice: appointments.barberNotice,
        club: sql<boolean>`${appointments.clubMemberId} is not null`,
      })
      .from(appointments)
      .orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime))
      .limit(500),
    db
      .select({ id: reviews.id, name: reviews.name, rating: reviews.rating, comment: reviews.comment, status: reviews.status, date: reviews.createdAt })
      .from(reviews)
      .orderBy(desc(reviews.createdAt))
      .limit(300),
    // Current and upcoming blocks, plus the last month so the calendar still shows them when looking back.
    db
      .select({ id: blocks.id, barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime, reason: blocks.reason })
      .from(blocks)
      .where(gte(blocks.endDate, addDays(todayInChile(), -31)))
      .orderBy(asc(blocks.startDate), asc(blocks.startTime), asc(blocks.id))
      .limit(300),
  ]);
  const extra = resolveSiteConfig(settings.clubConfig);
  const latestId = await club.latestAppointmentId();
  return {
    state: "ready",
    email,
    // Device subscriptions stay on the server; the panel only needs to know how many there are.
    settings: { ...settings, clubConfig: resolveClubConfig(settings.clubConfig), siteConfig: { ...extra, push: [] } },
    pushDevices: extra.push.length,
    push: { ready: pushReady(), publicKey: pushPublicKey() },
    latestAppointmentId: latestId,
    bookingNotes: readBookingNotes(settings.clubConfig),
    services: serviceRows,
    barbers: barberRows,
    appointments: appointmentRows,
    reviews: reviewRows,
    blocks: blockRows,
    today: todayInChile(),
    notify: { email: mailReady(), sms: smsReady() },
  };
}

// One POST endpoint for the whole panel. Every request carries the session token in its JSON body,
// and nothing is read with GET, so the panel does not depend on headers, cookies or cached responses.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") {
    return json({ ok: false, error: "Solicitud no válida." }, 400);
  }
  const input = body.input && typeof body.input === "object" ? body.input : {};

  try {
    if (body.action === "setup" || body.action === "login") {
      const result = body.action === "setup" ? await admin.setupAdmin(body.email, body.password) : await admin.login(body.email, body.password);
      if (!result.ok) return json(result, 400);
      const user = await getAdmin(result.token);
      if (!user) throw new Error("The new session could not be read back");
      // Signing in returns the panel itself, so opening it never depends on a second request.
      return json({ ok: true, token: result.token, ...(await panelData(user.email)) });
    }

    const user = await getAdmin(body.token);
    if (body.action === "state") {
      if (user) return json({ ok: true, ...(await panelData(user.email)) });
      return json({ ok: true, state: (await adminExists()) ? "login" : "setup" });
    }

    // Everything below reads or changes the business, so it requires a valid session.
    if (!user) return json({ ok: false, error: "Tu sesión expiró. Vuelve a iniciar sesión." }, 401);
    switch (body.action) {
      case "logout":
        await destroySession(body.token);
        return json({ ok: true });
      case "stats": {
        const stats = await monthStats(body.month);
        return stats ? json({ ok: true, ...stats }) : json({ ok: false, error: "Ese mes no es válido." }, 400);
      }
      case "saveService":
        return reply(await admin.saveService(input));
      case "deleteService":
        return reply(await admin.deleteService(body.id));
      case "saveBarber":
        return reply(await admin.saveBarber(input));
      case "deleteBarber":
        return reply(await admin.deleteBarber(body.id));
      case "saveSettings":
        return reply(await admin.saveSettings(input));
      case "saveSchedule":
        return reply(await admin.saveSchedule(body.schedule));
      case "saveSitePhoto":
        return reply(await admin.saveSitePhoto(String(body.slot), typeof body.url === "string" ? body.url : ""));
      case "setDepositPaid":
        return reply(await admin.setDepositPaid(body.id, body.paid));
      case "setAppointmentStatus":
        return reply(await admin.setAppointmentStatus(body.id, body.status));
      case "saveBarberSchedule": {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: "Ese barbero ya no existe." }, 400);
        return reply(await saveBarberSchedule(id, body.schedule ?? null));
      }
      case "saveAiAdvisor":
        return reply(await club.saveAiAdvisor(input));
      case "cancelAppointment":
        return reply(await admin.cancelAppointment(body.id));
      case "saveTexts":
        return reply(await admin.saveTexts(input));
      case "saveTheme":
        return reply(await admin.saveTheme(input));
      case "setReviewStatus":
        return reply(await admin.setReviewStatus(body.id, body.status));
      case "deleteReview":
        return reply(await admin.deleteReview(body.id));
      case "saveBlock":
        return reply(await admin.saveBlock(input));
      case "deleteBlock":
        return reply(await admin.deleteBlock(body.id));
      case "poll":
        return json({ ok: true, ...(await club.newBookings(body.since)) });
      case "clubMembers":
        return json({ ok: true, members: await club.listMembers() });
      case "clubBonus":
        return reply(await club.adjustBonus(body.id, body.delta));
      case "clubRedeem":
        return reply(await club.redeemReward(body.id, body.tier, body.undo === true));
      case "clubNotes":
        return reply(await club.saveMemberNotes(body.id, body.notes));
      case "saveClubConfig":
        return reply(await club.saveClubConfig(input));
      case "saveGallery":
        return reply(await club.saveGallery(body.gallery));
      case "saveSocial":
        return reply(await club.saveSocial(input));
      case "saveOwnerAlerts":
        return reply(await club.saveOwnerAlerts(input));
      case "testOwnerAlerts":
        return reply(await club.testOwnerAlerts());
      case "testPush":
        return reply(await club.testPush());
      case "pushSubscribe":
        return (await addPushSubscription(body.subscription)) ? json({ ok: true }) : json({ ok: false, error: "Este navegador no entregó una suscripción válida." }, 400);
      case "pushUnsubscribe":
        await removePushSubscriptions(typeof body.endpoint === "string" ? [body.endpoint] : []);
        return json({ ok: true });
      default:
        return json({ ok: false, error: "Solicitud no válida." }, 400);
    }
  } catch (error) {
    console.error("Admin action error:", error);
    return json({ ok: false, error: "El servidor tuvo un problema al procesar la solicitud. Inténtalo de nuevo." }, 503);
  }
}
