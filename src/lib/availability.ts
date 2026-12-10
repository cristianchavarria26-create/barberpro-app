import { and, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { appointments } from "@/db/schema";
import { addDays, isBlocked, isDateInRange, isPastTime, overlaps, scheduleFor, timeSlots, todayInChile, weekday, type BarberItem, type BlockItem, type DaySchedule, type ServiceItem } from "@/lib/booking";
import { getBlocks } from "@/lib/data";

export type Slot = { time: string; available: boolean };
type Booked = { barberId: number; date: string; time: string; duration: number };

/**
 * The start times offered on one day and whether each one is still free. Each barber works their own
 * hours (or the shop's when they set none); a time is free when at least one candidate works then,
 * is not blocked and has no overlapping reservation.
 */
export function slotsForDay(input: { date: string; service: ServiceItem; candidates: BarberItem[]; shop: DaySchedule[]; blocks: BlockItem[]; booked: Booked[] }) {
  const { date, service, candidates, shop, blocks, booked } = input;
  const awayAllDay = (barberId: number | null) => blocks.some((block) => block.barberId === barberId && !block.startTime && block.startDate <= date && date <= block.endDate);
  if (awayAllDay(null)) return { slots: [] as Slot[], closed: true };
  const working = candidates
    .map((barber) => ({ barber, day: scheduleFor(barber, shop)[weekday(date)] }))
    .filter((item) => item.day?.open);
  if (!working.length) return { slots: [] as Slot[], closed: true };
  const present = working.filter((item) => !awayAllDay(item.barber.id));
  if (!present.length) return { slots: [] as Slot[], closed: false };

  const offered = new Map(present.map((item) => [item.barber.id, new Set(timeSlots(item.day, service.duration))]));
  const times = Array.from(new Set(present.flatMap((item) => Array.from(offered.get(item.barber.id) ?? [])))).sort();
  const slots = times.map((time) => ({
    time,
    available:
      !isPastTime(date, time) &&
      present.some(
        ({ barber }) =>
          offered.get(barber.id)?.has(time) &&
          !isBlocked(blocks, barber.id, date, time, service.duration) &&
          !booked.some((item) => item.barberId === barber.id && item.date === date && overlaps(time, service.duration, item.time, item.duration)),
      ),
  }));
  return { slots, closed: false };
}

async function bookedBetween(shopId: number, from: string, to: string): Promise<Booked[]> {
  return db
    .select({ barberId: appointments.barberId, date: appointments.appointmentDate, time: appointments.appointmentTime, duration: appointments.duration })
    .from(appointments)
    .where(and(eq(appointments.shopId, shopId), gte(appointments.appointmentDate, from), lte(appointments.appointmentDate, to), ne(appointments.status, "cancelled")));
}

export async function availabilityFor(shopId: number, date: string, service: ServiceItem, candidates: BarberItem[], shop: DaySchedule[]) {
  if (!isDateInRange(date)) return { slots: [] as Slot[], closed: true };
  const [booked, blocks] = await Promise.all([
    db
      .select({ barberId: appointments.barberId, date: appointments.appointmentDate, time: appointments.appointmentTime, duration: appointments.duration })
      .from(appointments)
      .where(and(eq(appointments.shopId, shopId), eq(appointments.appointmentDate, date), ne(appointments.status, "cancelled"))),
    getBlocks(shopId, date, date),
  ]);
  return slotsForDay({ date, service, candidates, shop, blocks, booked });
}

/** The first free time from today on (looking `days` days ahead), for the "next free slot" chip. */
export async function nextFreeSlot(shopId: number, service: ServiceItem, candidates: BarberItem[], shop: DaySchedule[], days = 7) {
  const today = todayInChile();
  const last = addDays(today, days - 1);
  const [booked, blocks] = await Promise.all([bookedBetween(shopId, today, last), getBlocks(shopId, today, last)]);
  for (let i = 0; i < days; i += 1) {
    const date = addDays(today, i);
    const free = slotsForDay({ date, service, candidates, shop, blocks, booked }).slots.find((slot) => slot.available);
    if (free) return { date, time: free.time };
  }
  return null;
}
