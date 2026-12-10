import { and, asc, desc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, blocks, bookingConfirmations, clientNotes, images } from "@/db/schema";
import { depositMpPaidSql } from "@/lib/shop-mp";
import { addDays, isValidDate, isValidTime, resolveBarberSchedule, timeToMinutes, todayInChile, type DaySchedule } from "@/lib/booking";
import { brandOf, getSettings } from "@/lib/data";
import { resolveTexts } from "@/lib/texts";
import type { BarberRow } from "@/lib/barber-auth";

// What a signed-in barber can see and change in their app: only their own reservations, clients,
// profile, deposit, weekly hours and time off, inside their own shop. Every function receives the
// barber already checked by the session, and every query is filtered by that barber AND their shop.

export type Result = { ok: true } | { ok: false; error: string };
const OK: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const toId = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : null);
const UPLOADED = /^\/api\/images\/(\d+)$/;
const BUNDLED = /^\/images\/[\w.-]+$/;

export const STATUSES = ["confirmed", "attended", "no_show", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];

const bookingColumns = {
  id: appointments.id,
  serviceName: appointments.serviceName,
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
  // Deposit paid with the shop's Mercado Pago (verified with Mercado Pago's API).
  depositMp: depositMpPaidSql,
  // When the barber sent the WhatsApp confirmation ("Confirmar por WhatsApp"), or null.
  waConfirmedAt: sql<string | null>`(select to_char(bc.confirmed_at at time zone 'America/Santiago', 'YYYY-MM-DD"T"HH24:MI') from bp_booking_confirmations bc where bc.appointment_id = "bp_appointments"."id" and bc.shop_id = "bp_appointments"."shop_id")`,
  club: sql<boolean>`${appointments.clubMemberId} is not null`,
  note: appointments.note,
  createdAt: appointments.createdAt,
};

const own = (barber: Pick<BarberRow, "id" | "shopId">) => and(eq(appointments.barberId, barber.id), eq(appointments.shopId, barber.shopId));
/** A client is recognised by the digits of their phone (the last 9, so +56 9... and 9... match). */
export const clientKeyOf = (phone: string) => phone.replace(/\D/g, "").slice(-9);
const clientKeySql = sql<string>`right(regexp_replace(${appointments.customerPhone}, '[^0-9]', '', 'g'), 9)`;

export function profileOf(barber: BarberRow) {
  return {
    id: barber.id,
    name: barber.name,
    role: barber.role,
    photo: barber.photo,
    email: barber.email,
    paymentInstructions: barber.paymentInstructions,
    schedule: resolveBarberSchedule(barber.schedule),
    /** null = follows the shop's deposit, 0 = no deposit, otherwise their own amount. */
    depositAmount: barber.depositAmount,
  };
}

/** Everything the app shows: profile, the shop's hours and deposit, the barber's reservations (last 90 days and upcoming) and time off. */
export async function portalData(barber: BarberRow) {
  const today = todayInChile();
  const shop = await getSettings(barber.shopId);
  if (!shop) throw new Error("The barber's shop is missing");
  const [rows, blockRows, [latest]] = await Promise.all([
    db
      .select(bookingColumns)
      .from(appointments)
      .where(and(own(barber), gte(appointments.appointmentDate, addDays(today, -90)), lte(appointments.appointmentDate, addDays(today, 120))))
      .orderBy(asc(appointments.appointmentDate), asc(appointments.appointmentTime))
      .limit(800),
    db
      .select({ id: blocks.id, barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime, reason: blocks.reason })
      .from(blocks)
      .where(and(eq(blocks.shopId, barber.shopId), gte(blocks.endDate, today), sql`(${blocks.barberId} = ${barber.id} or ${blocks.barberId} is null)`))
      .orderBy(asc(blocks.startDate))
      .limit(100),
    db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments).where(own(barber)),
  ]);
  const texts = resolveTexts(shop.texts);
  return {
    stats: await ownStats(barber, today),
    profile: profileOf(barber),
    shop: { name: shop.shop.name, slug: shop.shop.slug, brand: brandOf(texts), suspended: shop.shop.planStatus === "suspended", depositAmount: shop.depositAmount },
    templates: {
      confirm: texts.waConfirm,
      remind: texts.waRemind,
      reschedule: texts.waReschedule,
      address: [shop.address, shop.commune, shop.city].filter(Boolean).join(", "),
    },
    shopSchedule: shop.schedule,
    shopPhone: shop.phone,
    today,
    latestId: latest?.id ?? 0,
    bookings: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    blocks: blockRows.map((row) => ({ ...row, own: row.barberId === barber.id })),
  };
}

/** Reservations of this barber created after `since` (an ISO time, epoch ms, or a reservation id with `after`). */
export async function newBookingsFor(barber: Pick<BarberRow, "id" | "shopId">, since: string | null, after: number | null) {
  const conditions = [own(barber)!];
  if (after !== null) conditions.push(gt(appointments.id, after));
  else {
    const time = since && /^\d+$/.test(since) ? new Date(Number(since)) : since ? new Date(since) : new Date(Date.now() - 15 * 60 * 1000);
    conditions.push(gt(appointments.createdAt, Number.isNaN(time.getTime()) ? new Date(Date.now() - 15 * 60 * 1000) : time));
  }
  const rows = await db
    .select(bookingColumns)
    .from(appointments)
    .where(and(...conditions))
    .orderBy(asc(appointments.id))
    .limit(20);
  const [latest] = await db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments).where(own(barber));
  return {
    bookings: rows.filter((row) => row.status !== "cancelled").map((row) => ({ id: row.id, customerName: row.customerName, serviceName: row.serviceName, date: row.date, time: row.time, createdAt: row.createdAt.toISOString() })),
    latestId: latest?.id ?? 0,
    now: new Date().toISOString(),
  };
}

export async function setStatus(barber: BarberRow, idInput: unknown, statusInput: unknown): Promise<Result> {
  const id = toId(idInput);
  if (!STATUSES.includes(statusInput as Status)) return fail("Ese estado no existe.");
  const status = statusInput as Status;
  const [row] = id ? await db.select({ status: appointments.status, date: appointments.appointmentDate }).from(appointments).where(and(eq(appointments.id, id), own(barber))) : [];
  if (!row) return fail("Esa reserva no es tuya o ya no existe.");
  if (row.status === "cancelled" && status !== "cancelled") return fail("Esa reserva fue cancelada; la hora ya quedó libre para otros clientes.");
  if ((status === "attended" || status === "no_show") && row.date > todayInChile()) return fail("Solo puedes marcar asistencia el día de la reserva o después.");
  await db.update(appointments).set({ status }).where(and(eq(appointments.id, id!), own(barber)));
  return OK;
}

/** The barber pressed "Confirmar por WhatsApp" on one of their own reservations: remember when. */
export async function markWhatsAppConfirmed(barber: BarberRow, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  const [row] = id ? await db.select({ status: appointments.status }).from(appointments).where(and(eq(appointments.id, id), own(barber))) : [];
  if (!row) return fail("Esa reserva no es tuya o ya no existe.");
  if (row.status === "cancelled") return fail("Esa reserva fue cancelada.");
  await db
    .insert(bookingConfirmations)
    .values({ appointmentId: id!, shopId: barber.shopId, barberId: barber.id, channel: "whatsapp", confirmedAt: new Date() })
    .onConflictDoUpdate({ target: bookingConfirmations.appointmentId, set: { confirmedAt: new Date() }, where: sql`${bookingConfirmations.shopId} = ${barber.shopId}` });
  return OK;
}

export async function setDepositPaid(barber: BarberRow, idInput: unknown, paid: unknown): Promise<Result> {
  const id = toId(idInput);
  const updated = id ? await db.update(appointments).set({ depositPaid: paid === true }).where(and(eq(appointments.id, id), own(barber))).returning({ id: appointments.id }) : [];
  return updated.length ? OK : fail("Esa reserva no es tuya o ya no existe.");
}

export async function receiptFor(barber: BarberRow, idInput: unknown) {
  const id = toId(idInput);
  if (!id) return null;
  const [receipt] = await db
    .select({ mimeType: images.mimeType, data: images.data })
    .from(appointments)
    .innerJoin(images, and(eq(images.id, appointments.receiptImageId), eq(images.shopId, barber.shopId)))
    .where(and(eq(appointments.id, id), own(barber)));
  return receipt ?? null;
}

export async function saveProfile(barber: BarberRow, input: Record<string, unknown>): Promise<Result> {
  const name = text(input.name, 100);
  const role = text(input.role, 80);
  const photo = text(input.photo, 255);
  const paymentInstructions = text(input.paymentInstructions, 1000);
  if (name.length < 2) return fail("Escribe tu nombre.");
  if (photo && !BUNDLED.test(photo)) {
    const match = UPLOADED.exec(photo);
    const [mine] = match ? await db.select({ id: images.id }).from(images).where(and(eq(images.id, Number(match[1])), eq(images.shopId, barber.shopId), eq(images.private, false))) : [];
    if (!mine) return fail("La foto no es válida. Vuelve a subirla.");
  }
  await db.update(barbers).set({ name, role, photo, paymentInstructions }).where(and(eq(barbers.id, barber.id), eq(barbers.shopId, barber.shopId)));
  // The replaced photo is removed only when it was an uploaded, public photo of this shop.
  const match = UPLOADED.exec(barber.photo);
  if (match && barber.photo !== photo) await db.delete(images).where(and(eq(images.id, Number(match[1])), eq(images.shopId, barber.shopId), eq(images.private, false)));
  return OK;
}

/** Validates a week of hours; null means "follow the shop's hours". */
export function cleanSchedule(input: unknown): { ok: true; schedule: DaySchedule[] | null } | { ok: false; error: string } {
  if (input === null) return { ok: true, schedule: null };
  if (!Array.isArray(input) || input.length !== 7) return { ok: false, error: "Revisa tus horarios e inténtalo de nuevo." };
  const schedule: DaySchedule[] = [];
  for (const day of input as Partial<DaySchedule>[]) {
    if (!day || !isValidTime(day.start) || !isValidTime(day.end)) return { ok: false, error: "Revisa las horas de inicio y término." };
    const open = day.open === true;
    if (open && timeToMinutes(day.start) >= timeToMinutes(day.end)) return { ok: false, error: "La hora de término debe ser posterior a la de inicio." };
    schedule.push({ open, start: day.start, end: day.end });
  }
  return { ok: true, schedule };
}

export async function saveSchedule(barber: Pick<BarberRow, "id" | "shopId">, input: unknown): Promise<Result> {
  const cleaned = cleanSchedule(input);
  if (!cleaned.ok) return fail(cleaned.error);
  await db.update(barbers).set({ schedule: cleaned.schedule }).where(and(eq(barbers.id, barber.id), eq(barbers.shopId, barber.shopId)));
  return OK;
}

/** The barber's own deposit ("abono"): mode "shop" follows the shop's, "off" asks for none, "own" sets an amount. */
export async function saveDeposit(barber: Pick<BarberRow, "id" | "shopId">, input: Record<string, unknown>): Promise<Result> {
  let depositAmount: number | null;
  if (input.mode === "shop") depositAmount = null;
  else if (input.mode === "off") depositAmount = 0;
  else if (input.mode === "own") {
    const amount = Number(input.amount);
    if (!Number.isInteger(amount) || amount < 500 || amount > 1_000_000) return fail("Escribe el abono en pesos, sin puntos (mínimo $500).");
    depositAmount = amount;
  } else return fail("Elige una opción para tu abono.");
  await db.update(barbers).set({ depositAmount }).where(and(eq(barbers.id, barber.id), eq(barbers.shopId, barber.shopId)));
  return OK;
}

export async function addTimeOff(barber: BarberRow, input: Record<string, unknown>): Promise<Result> {
  const startDate = typeof input.startDate === "string" ? input.startDate : "";
  const endDate = typeof input.endDate === "string" ? input.endDate : startDate;
  const today = todayInChile();
  if (!isValidDate(startDate) || !isValidDate(endDate)) return fail("Elige desde y hasta qué día.");
  if (endDate < startDate) return fail("La fecha de término no puede ser anterior a la de inicio.");
  if (endDate < today) return fail("Elige fechas desde hoy en adelante.");
  if (endDate > addDays(today, 365)) return fail("Puedes bloquear hasta un año hacia adelante.");
  let startTime: string | null = null;
  let endTime: string | null = null;
  if (input.allDay !== true) {
    if (!isValidTime(input.startTime) || !isValidTime(input.endTime)) return fail("Indica desde y hasta qué hora.");
    if (timeToMinutes(input.startTime) >= timeToMinutes(input.endTime)) return fail("La hora de término debe ser posterior a la de inicio.");
    startTime = input.startTime;
    endTime = input.endTime;
  }
  await db.insert(blocks).values({ shopId: barber.shopId, barberId: barber.id, startDate, endDate, startTime, endTime, reason: text(input.reason, 120) });
  return OK;
}

export async function deleteTimeOff(barber: BarberRow, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  // Only their own blocks: closures of the whole shop are the owner's.
  const removed = id ? await db.delete(blocks).where(and(eq(blocks.id, id), eq(blocks.barberId, barber.id), eq(blocks.shopId, barber.shopId))).returning({ id: blocks.id }) : [];
  return removed.length ? OK : fail("Ese bloqueo no es tuyo o ya no existe.");
}

/** The barber's own figures: this month and the month before (by reservation date). */
export async function ownStats(barber: Pick<BarberRow, "id" | "shopId">, today: string) {
  const month = today.slice(0, 7);
  const [year, number] = month.split("-").map(Number);
  const previous = new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  const rows = await db
    .select({
      month: sql<string>`to_char(${appointments.appointmentDate}::date, 'YYYY-MM')`,
      reservations: sql<number>`(count(*) filter (where ${appointments.status} <> 'cancelled'))::int`,
      attended: sql<number>`(count(*) filter (where ${appointments.status} = 'attended'))::int`,
      noShow: sql<number>`(count(*) filter (where ${appointments.status} = 'no_show'))::int`,
      cancelled: sql<number>`(count(*) filter (where ${appointments.status} = 'cancelled'))::int`,
      revenue: sql<number>`coalesce(sum(${appointments.price}) filter (where ${appointments.status} not in ('cancelled', 'no_show')), 0)::int`,
      depositsPaid: sql<number>`coalesce(sum(${appointments.depositAmount}) filter (where ${appointments.depositPaid} and ${appointments.status} <> 'cancelled'), 0)::int`,
    })
    .from(appointments)
    .where(and(own(barber), gte(appointments.appointmentDate, `${previous}-01`), lt(appointments.appointmentDate, next)))
    .groupBy(sql`1`);
  const blank = { reservations: 0, attended: 0, noShow: 0, cancelled: 0, revenue: 0, depositsPaid: 0 };
  const pick = (key: string) => {
    const row = rows.find((item) => item.month === key);
    return row ? { reservations: row.reservations, attended: row.attended, noShow: row.noShow, cancelled: row.cancelled, revenue: row.revenue, depositsPaid: row.depositsPaid } : blank;
  };
  return { month, current: pick(month), previousMonth: previous, previous: pick(previous) };
}

/** The name the barber chose when creating their account. */
export async function renameBarber(barber: Pick<BarberRow, "id" | "shopId">, name: string) {
  if (name.trim().length >= 2) await db.update(barbers).set({ name: name.trim().slice(0, 100) }).where(and(eq(barbers.id, barber.id), eq(barbers.shopId, barber.shopId)));
}

// ——— Mis clientes ———

export type ClientItem = { key: string; name: string; phone: string; email: string; visits: number; upcoming: number; noShows: number; cancelled: number; lastVisit: string | null; nextVisit: string | null; spent: number; notes: string };

/** Everyone who booked with this barber (by phone), with their visits, last visit, no-shows and the barber's notes. */
export async function clientsOf(barber: Pick<BarberRow, "id" | "shopId">): Promise<ClientItem[]> {
  const today = todayInChile();
  const [rows, notes] = await Promise.all([
    db
      .select({
        key: clientKeySql,
        name: sql<string>`(array_agg(${appointments.customerName} order by ${appointments.id} desc))[1]`,
        phone: sql<string>`(array_agg(${appointments.customerPhone} order by ${appointments.id} desc))[1]`,
        email: sql<string>`coalesce((array_agg(${appointments.customerEmail} order by ${appointments.id} desc) filter (where ${appointments.customerEmail} is not null))[1], '')`,
        visits: sql<number>`(count(*) filter (where ${appointments.status} = 'attended' or (${appointments.status} = 'confirmed' and ${appointments.appointmentDate} < ${today})))::int`,
        upcoming: sql<number>`(count(*) filter (where ${appointments.status} = 'confirmed' and ${appointments.appointmentDate} >= ${today}))::int`,
        noShows: sql<number>`(count(*) filter (where ${appointments.status} = 'no_show'))::int`,
        cancelled: sql<number>`(count(*) filter (where ${appointments.status} = 'cancelled'))::int`,
        lastVisit: sql<string | null>`max(${appointments.appointmentDate}) filter (where ${appointments.status} in ('attended', 'confirmed') and ${appointments.appointmentDate} < ${today})`,
        nextVisit: sql<string | null>`min(${appointments.appointmentDate}) filter (where ${appointments.status} = 'confirmed' and ${appointments.appointmentDate} >= ${today})`,
        spent: sql<number>`coalesce(sum(${appointments.price}) filter (where ${appointments.status} = 'attended'), 0)::int`,
        latest: sql<number>`max(${appointments.id})`,
      })
      .from(appointments)
      .where(own(barber))
      .groupBy(clientKeySql)
      .orderBy(desc(sql`max(${appointments.id})`))
      .limit(1000),
    db.select({ key: clientNotes.clientKey, notes: clientNotes.notes }).from(clientNotes).where(and(eq(clientNotes.barberId, barber.id), eq(clientNotes.shopId, barber.shopId))),
  ]);
  const noteOf = new Map(notes.map((row) => [row.key, row.notes]));
  return rows
    .filter((row) => row.key.length >= 8)
    .map((row) => ({ key: row.key, name: row.name, phone: row.phone, email: row.email, visits: row.visits, upcoming: row.upcoming, noShows: row.noShows, cancelled: row.cancelled, lastVisit: row.lastVisit, nextVisit: row.nextVisit, spent: row.spent, notes: noteOf.get(row.key) ?? "" }));
}

/** Saves the barber's private note about one of their own clients (only someone who booked with them). */
export async function saveClientNote(barber: Pick<BarberRow, "id" | "shopId">, keyInput: unknown, notesInput: unknown): Promise<Result> {
  const key = typeof keyInput === "string" ? keyInput.replace(/\D/g, "").slice(-9) : "";
  const notes = text(notesInput, 2000);
  if (key.length < 8) return fail("Ese cliente no existe.");
  const [booked] = await db.select({ id: appointments.id }).from(appointments).where(and(own(barber), sql`${clientKeySql} = ${key}`)).limit(1);
  if (!booked) return fail("Ese cliente no ha reservado contigo.");
  if (!notes) {
    await db.delete(clientNotes).where(and(eq(clientNotes.barberId, barber.id), eq(clientNotes.shopId, barber.shopId), eq(clientNotes.clientKey, key)));
    return OK;
  }
  await db
    .insert(clientNotes)
    .values({ shopId: barber.shopId, barberId: barber.id, clientKey: key, notes, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [clientNotes.barberId, clientNotes.clientKey], set: { notes, updatedAt: new Date() } });
  return OK;
}
