import { and, asc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers, blocks, images } from "@/db/schema";
import { addDays, isValidDate, isValidTime, resolveBarberSchedule, timeToMinutes, todayInChile, type DaySchedule } from "@/lib/booking";
import { readBookingNotes } from "@/lib/booking-notes";
import { getSettings } from "@/lib/data";
import type { BarberRow } from "@/lib/barber-auth";

// What a signed-in barber can see and change in their portal: only their own reservations, profile,
// weekly hours and time off. Every function receives the barber already checked by the session.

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
  club: sql<boolean>`${appointments.clubMemberId} is not null`,
  createdAt: appointments.createdAt,
};

export function profileOf(barber: BarberRow) {
  return {
    id: barber.id,
    name: barber.name,
    role: barber.role,
    photo: barber.photo,
    email: barber.email,
    paymentInstructions: barber.paymentInstructions,
    schedule: resolveBarberSchedule(barber.schedule),
  };
}

/** Everything the portal shows: profile, the shop's hours, the barber's reservations (last 2 weeks and upcoming) and time off. */
export async function portalData(barber: BarberRow) {
  const today = todayInChile();
  const settingsRow = await getSettings();
  const [rows, blockRows, [latest]] = await Promise.all([
    db
      .select(bookingColumns)
      .from(appointments)
      .where(and(eq(appointments.barberId, barber.id), gte(appointments.appointmentDate, addDays(today, -14)), lte(appointments.appointmentDate, addDays(today, 120))))
      .orderBy(asc(appointments.appointmentDate), asc(appointments.appointmentTime))
      .limit(400),
    db
      .select({ id: blocks.id, barberId: blocks.barberId, startDate: blocks.startDate, endDate: blocks.endDate, startTime: blocks.startTime, endTime: blocks.endTime, reason: blocks.reason })
      .from(blocks)
      .where(and(gte(blocks.endDate, today), sql`(${blocks.barberId} = ${barber.id} or ${blocks.barberId} is null)`))
      .orderBy(asc(blocks.startDate))
      .limit(100),
    db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments).where(eq(appointments.barberId, barber.id)),
  ]);
  const notes = readBookingNotes(settingsRow.clubConfig);
  return {
    stats: await ownStats(barber.id, today),
    profile: profileOf(barber),
    shopSchedule: settingsRow.schedule,
    shopPhone: settingsRow.phone,
    today,
    latestId: latest?.id ?? 0,
    bookings: rows.map((row) => ({ ...row, note: notes[String(row.id)] ?? "", createdAt: row.createdAt.toISOString() })),
    blocks: blockRows.map((row) => ({ ...row, own: row.barberId === barber.id })),
  };
}

/** Reservations of this barber created after `since` (an ISO time, epoch ms, or a reservation id with `after`). */
export async function newBookingsFor(barberId: number, since: string | null, after: number | null) {
  const conditions = [eq(appointments.barberId, barberId)];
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
  const [latest] = await db.select({ id: sql<number>`coalesce(max(${appointments.id}), 0)::int` }).from(appointments).where(eq(appointments.barberId, barberId));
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
  const [row] = id ? await db.select({ status: appointments.status, date: appointments.appointmentDate }).from(appointments).where(and(eq(appointments.id, id), eq(appointments.barberId, barber.id))) : [];
  if (!row) return fail("Esa reserva no es tuya o ya no existe.");
  if (row.status === "cancelled" && status !== "cancelled") return fail("Esa reserva fue cancelada; la hora ya quedó libre para otros clientes.");
  if ((status === "attended" || status === "no_show") && row.date > todayInChile()) return fail("Solo puedes marcar asistencia el día de la reserva o después.");
  await db.update(appointments).set({ status }).where(and(eq(appointments.id, id!), eq(appointments.barberId, barber.id)));
  return OK;
}

export async function setDepositPaid(barber: BarberRow, idInput: unknown, paid: unknown): Promise<Result> {
  const id = toId(idInput);
  const updated = id ? await db.update(appointments).set({ depositPaid: paid === true }).where(and(eq(appointments.id, id), eq(appointments.barberId, barber.id))).returning({ id: appointments.id }) : [];
  return updated.length ? OK : fail("Esa reserva no es tuya o ya no existe.");
}

export async function receiptFor(barber: BarberRow, idInput: unknown) {
  const id = toId(idInput);
  if (!id) return null;
  const [receipt] = await db
    .select({ mimeType: images.mimeType, data: images.data })
    .from(appointments)
    .innerJoin(images, eq(images.id, appointments.receiptImageId))
    .where(and(eq(appointments.id, id), eq(appointments.barberId, barber.id)));
  return receipt ?? null;
}

export async function saveProfile(barber: BarberRow, input: Record<string, unknown>): Promise<Result> {
  const name = text(input.name, 100);
  const role = text(input.role, 80);
  const photo = text(input.photo, 255);
  const paymentInstructions = text(input.paymentInstructions, 1000);
  if (name.length < 2) return fail("Escribe tu nombre.");
  if (photo && !UPLOADED.test(photo) && !BUNDLED.test(photo)) return fail("La foto no es válida. Vuelve a subirla.");
  await db.update(barbers).set({ name, role, photo, paymentInstructions }).where(eq(barbers.id, barber.id));
  // The replaced photo is removed only when it was an uploaded, public site photo.
  const match = UPLOADED.exec(barber.photo);
  if (match && barber.photo !== photo) await db.delete(images).where(and(eq(images.id, Number(match[1])), eq(images.private, false)));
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

export async function saveSchedule(barberId: number, input: unknown): Promise<Result> {
  const cleaned = cleanSchedule(input);
  if (!cleaned.ok) return fail(cleaned.error);
  await db.update(barbers).set({ schedule: cleaned.schedule }).where(eq(barbers.id, barberId));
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
  await db.insert(blocks).values({ barberId: barber.id, startDate, endDate, startTime, endTime, reason: text(input.reason, 120) });
  return OK;
}

export async function deleteTimeOff(barber: BarberRow, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  // Only their own blocks: closures of the whole shop are the owner's.
  const removed = id ? await db.delete(blocks).where(and(eq(blocks.id, id), eq(blocks.barberId, barber.id))).returning({ id: blocks.id }) : [];
  return removed.length ? OK : fail("Ese bloqueo no es tuyo o ya no existe.");
}

/** The barber's own figures: this month and the month before (by reservation date). */
export async function ownStats(barberId: number, today: string) {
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
    .where(and(eq(appointments.barberId, barberId), gte(appointments.appointmentDate, `${previous}-01`), lt(appointments.appointmentDate, next)))
    .groupBy(sql`1`);
  const blank = { reservations: 0, attended: 0, noShow: 0, cancelled: 0, revenue: 0, depositsPaid: 0 };
  const pick = (key: string) => {
    const row = rows.find((item) => item.month === key);
    return row ? { reservations: row.reservations, attended: row.attended, noShow: row.noShow, cancelled: row.cancelled, revenue: row.revenue, depositsPaid: row.depositsPaid } : blank;
  };
  return { month, current: pick(month), previousMonth: previous, previous: pick(previous) };
}

/** The name the barber chose when creating their account. */
export async function renameBarber(barberId: number, name: string) {
  if (name.trim().length >= 2) await db.update(barbers).set({ name: name.trim().slice(0, 100) }).where(eq(barbers.id, barberId));
}
