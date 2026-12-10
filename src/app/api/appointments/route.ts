import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { after } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, clubMembers } from "@/db/schema";
import { formatDate, isBlocked, isDateInRange, isEmail, isPastTime, isValidTime, overlaps, scheduleFor, timeSlots, weekday } from "@/lib/booking";
import { brandOf, getBlocks, getSiteData } from "@/lib/data";
import { clubCookie, memberFromToken } from "@/lib/club";
import { publicShop } from "@/lib/public-shop";
import { notifyBarber, notifyCustomer, ownerAlertText, sendOwnerWhatsApp, type Booking, type Notice } from "@/lib/notify";
import { sendOwnerPush } from "@/lib/push";
import { resolveSiteConfig } from "@/lib/site-config";
import { sendBarberPush } from "@/lib/fcm";
import { mpDepositMode } from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Revisa los datos de tu reserva." }, { status: 400 });
  }

  const date = typeof body.date === "string" ? body.date : "";
  const time = isValidTime(body.time) ? body.time : "";
  // Kept on one line: a name is shown in the panel and used in the messages that go out.
  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  let email = typeof body.email === "string" ? body.email.trim() : "";
  const phoneDigits = phone.replace(/\D/g, "");
  // An optional note, such as the cut the AI advisor suggested ("Corte sugerido: Low fade").
  const note = typeof body.note === "string" ? body.note.replace(/\s+/g, " ").trim().slice(0, 160) : "";

  try {
    const found = await publicShop(body.shop);
    if (!found.ok) return found.response;
    const shopId = found.shop.id;
    const site = await getSiteData(shopId);
    if (!site) return Response.json({ error: "No encontramos esta barbería." }, { status: 404 });
    const service = site.services.find((item) => item.id === Number(body.serviceId));
    const requested = body.barberId === "any" ? site.barbers : site.barbers.filter((item) => item.id === Number(body.barberId));
    // Each barber works their own hours (or the shop's): only those who work at this time can take it.
    const candidates = service && time && isDateInRange(date)
      ? requested.filter((barber) => {
          const day = scheduleFor(barber, site.settings.schedule)[weekday(date)];
          return Boolean(day?.open) && timeSlots(day, service.duration).includes(time);
        })
      : [];

    if (
      !service || !candidates.length || !time || isPastTime(date, time) ||
      name.length < 2 || name.length > 100 || phone.length > 30 || phoneDigits.length < 8 || phoneDigits.length > 15 ||
      (email !== "" && !isEmail(email))
    ) {
      return Response.json({ error: "Revisa tu fecha, horario y datos de contacto antes de continuar." }, { status: 400 });
    }

    // A signed-in club member's reservation counts on their card. Their email fills in when left empty.
    const member = site.club.enabled ? await memberFromToken(shopId, (await cookies()).get(clubCookie(shopId))?.value).catch(() => null) : null;
    if (member && !email) email = member.email;

    // Each barber's deposit (their own, the shop's, or none) is read here, never taken from the browser.
    // With "any barber", the customer accepts the highest deposit they might be asked for.
    const depositOf = (barber: { deposit?: number }) => barber.deposit ?? site.settings.depositAmount;
    if (candidates.some((barber) => depositOf(barber) > 0) && body.acceptDeposit !== true) {
      return Response.json({ error: "Para reservar debes aceptar el abono." }, { status: 400 });
    }

    // Hours blocked by hand (lunch, an errand, holidays) cannot be taken, whatever the browser sends.
    const blocked = await getBlocks(shopId, date, date);
    // Only the browser that makes the reservation receives this token; it is what later lets the
    // customer attach the payment receipt. The database keeps just its hash.
    const receiptToken = randomBytes(24).toString("hex");

    const created = await db.transaction(async (tx) => {
      // Lock each candidate for this date so overlapping requests cannot both claim a slot.
      for (const barber of candidates) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bp:${date}:${barber.id}`}))`);
      }
      const booked = await tx
        .select({ barberId: appointments.barberId, time: appointments.appointmentTime, duration: appointments.duration })
        .from(appointments)
        .where(and(eq(appointments.shopId, shopId), eq(appointments.appointmentDate, date), ne(appointments.status, "cancelled")));
      const barber = candidates.find(
        (candidate) =>
          !isBlocked(blocked, candidate.id, date, time, service.duration) &&
          !booked.some((item) => item.barberId === candidate.id && overlaps(time, service.duration, item.time, item.duration)),
      );
      if (!barber) return null;

      const deposit = depositOf(barber);
      const [appointment] = await tx.insert(appointments).values({
        shopId,
        serviceId: service.id,
        serviceName: service.name,
        barberId: barber.id,
        barberName: barber.name,
        appointmentDate: date,
        appointmentTime: time,
        duration: service.duration,
        price: service.price,
        depositAmount: deposit,
        receiptTokenHash: deposit > 0 ? createHash("sha256").update(receiptToken).digest("hex") : null,
        customerName: name,
        customerPhone: phone,
        customerEmail: email || null,
        clubMemberId: member?.id ?? null,
        note,
      }).returning({ id: appointments.id });
      return { id: appointment.id, barber: barber.name, barberId: barber.id, deposit };
    });

    if (!created) {
      return Response.json({ error: "Esta hora acaba de ocuparse. Elige otra disponible." }, { status: 409 });
    }

    // The deposit goes to the barber who got the reservation. Account details are sent only now, to
    // the person who reserved, instead of being published on the page for every visitor.
    const deposit = created.deposit;
    const token = deposit > 0 ? receiptToken : null;
    const [barber] = await db.select({ account: barbers.paymentInstructions, email: barbers.email }).from(barbers).where(and(eq(barbers.id, created.barberId), eq(barbers.shopId, shopId)));
    const own = barber?.account.trim() ?? "";
    // With the shop's own Mercado Pago connected, the deposit can be paid there ("both" keeps the
    // transfer as an alternative; "mp" asks only for Mercado Pago, so no account details are sent).
    const mp = deposit > 0 ? await mpDepositMode(shopId) : null;
    const instructions = deposit > 0 && mp !== "mp" ? own || site.settings.paymentInstructions.trim() : "";

    // Messages go out after the answer is sent, so a slow mail server never keeps the customer waiting.
    const booking: Booking = { id: created.id, service: service.name, barber: created.barber, date, time, price: service.price, deposit, customerName: name, customerPhone: phone, customerEmail: email || null, instructions };
    const shop = {
      brand: brandOf(site.texts),
      address: `${site.settings.address}, ${site.settings.commune}, ${site.settings.city}`,
      phone: site.settings.phone,
    };
    const extra = resolveSiteConfig(site.settings.clubConfig);
    after(async () => {
      // The owner hears about every online reservation: on WhatsApp (CallMeBot) and as a push
      // notification on their devices, when either is set up. Each one fails on its own.
      const alert = ownerAlertText(booking, shop.brand);
      await Promise.allSettled([
        sendOwnerWhatsApp({ phone: extra.ownerAlerts.callmebotPhone, apikey: extra.ownerAlerts.callmebotKey }, alert),
        sendOwnerPush(shopId, extra.push, { title: alert.split("\n")[0], body: alert.split("\n")[1], url: "/admin", tag: `reserva-${created.id}` }, site.settings.email),
        // A member's missing name or phone is completed from the reservation.
        member && !member.phone ? db.update(clubMembers).set({ phone }).where(and(eq(clubMembers.id, member.id), eq(clubMembers.shopId, shopId))) : Promise.resolve(),
        // The barber's Android app also checks on its own; this native push only runs once Firebase is configured.
        sendBarberPush(shopId, created.barberId, { title: "Nueva reserva", body: `${name.split(" ")[0]}, ${service.name}, ${formatDate(date, { weekday: "short", day: "numeric", month: "short" })} ${time} hrs`, data: { bookingId: String(created.id) } }),
      ]);
      try {
        const notices: { customerNotice: Notice; barberNotice?: Notice } = { customerNotice: await notifyCustomer(booking, shop) };
        // With a deposit, the barber hears about it when the payment screenshot arrives; without one, right away.
        if (deposit === 0) notices.barberNotice = await notifyBarber(barber?.email ?? "", booking, shop);
        await db.update(appointments).set(notices).where(and(eq(appointments.id, created.id), eq(appointments.shopId, shopId)));
      } catch (error) {
        console.error("Reservation notice error:", error);
      }
    });

    return Response.json(
      { id: created.id, barber: created.barber, service: service.name, date, time, duration: service.duration, price: service.price, deposit, token, instructions, paidToBarber: deposit > 0 && own !== "" && mp !== "mp", mp, club: Boolean(member) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Appointment error:", error);
    return Response.json({ error: "No pudimos guardar tu reserva. Inténtalo de nuevo." }, { status: 503 });
  }
}
