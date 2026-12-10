import { and, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, barbers } from "@/db/schema";
import { addDays } from "@/lib/booking";
import { depositMpPaidSql } from "@/lib/shop-mp";

export type MonthStats = {
  month: string;
  /** Reservations dated in the month that were not cancelled. */
  reservations: number;
  cancelled: number;
  /** Sum of the price of those reservations: an estimate, since it assumes everyone shows up and pays in full. */
  revenue: number;
  /** Deposits already marked as received. */
  depositsPaid: number;
  /** People (by phone number) whose first reservation ever falls in the month. */
  newCustomers: number;
  services: { name: string; count: number }[];
  /** The same figures per barber, as numbers only. */
  barbers: { barberId: number; name: string; reservations: number; attended: number; noShow: number; cancelled: number; revenue: number }[];
};

/** The figures of one month ("2026-11"). Returns null for anything that is not a real month. */
export async function monthStats(shopId: number, monthInput: unknown): Promise<MonthStats | null> {
  if (typeof monthInput !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput)) return null;
  const [year, month] = monthInput.split("-").map(Number);
  const start = `${monthInput}-01`;
  const end = `${monthInput}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
  const inMonth = and(eq(appointments.shopId, shopId), gte(appointments.appointmentDate, start), lte(appointments.appointmentDate, end));

  const [[totals], services, firsts, perBarber] = await Promise.all([
    db
      .select({
        reservations: sql<number>`(count(*) filter (where ${appointments.status} <> 'cancelled'))::int`,
        cancelled: sql<number>`(count(*) filter (where ${appointments.status} = 'cancelled'))::int`,
        revenue: sql<number>`coalesce(sum(${appointments.price}) filter (where ${appointments.status} not in ('cancelled', 'no_show')), 0)::int`,
        depositsPaid: sql<number>`coalesce(sum(${appointments.depositAmount}) filter (where ${appointments.depositPaid} and ${appointments.status} <> 'cancelled'), 0)::int`,
      })
      .from(appointments)
      .where(inMonth),
    db
      .select({ name: appointments.serviceName, count: sql<number>`count(*)::int` })
      .from(appointments)
      .where(and(inMonth, ne(appointments.status, "cancelled")))
      .groupBy(appointments.serviceName)
      .orderBy(desc(sql`count(*)`), appointments.serviceName)
      .limit(5),
    // A customer is recognised by the digits of their phone, whatever spaces or symbols they typed.
    db
      .select({ first: sql<string>`min(${appointments.appointmentDate})` })
      .from(appointments)
      .where(and(eq(appointments.shopId, shopId), ne(appointments.status, "cancelled")))
      .groupBy(sql`regexp_replace(${appointments.customerPhone}, '[^0-9]', '', 'g')`),
    db
      .select({
        barberId: appointments.barberId,
        name: sql<string>`coalesce(max(${barbers.name}), max(${appointments.barberName}))`,
        reservations: sql<number>`(count(*) filter (where ${appointments.status} <> 'cancelled'))::int`,
        attended: sql<number>`(count(*) filter (where ${appointments.status} = 'attended'))::int`,
        noShow: sql<number>`(count(*) filter (where ${appointments.status} = 'no_show'))::int`,
        cancelled: sql<number>`(count(*) filter (where ${appointments.status} = 'cancelled'))::int`,
        revenue: sql<number>`coalesce(sum(${appointments.price}) filter (where ${appointments.status} not in ('cancelled', 'no_show')), 0)::int`,
      })
      .from(appointments)
      .leftJoin(barbers, and(eq(barbers.id, appointments.barberId), eq(barbers.shopId, shopId)))
      .where(inMonth)
      .groupBy(appointments.barberId)
      .orderBy(desc(sql`count(*)`)),
  ]);

  return {
    month: monthInput,
    reservations: totals.reservations,
    cancelled: totals.cancelled,
    revenue: totals.revenue,
    depositsPaid: totals.depositsPaid,
    newCustomers: firsts.filter((row) => row.first >= start && row.first <= end).length,
    services,
    barbers: perBarber,
  };
}

/**
 * The shop at a glance for the owner's panel: counts only, plus a one-line summary of the latest
 * reservations ("Nueva reserva con Matías, jue 10 dic 16:00") without any customer data.
 */
export async function shopOverview(shopId: number, today: string) {
  const week = addDays(today, 6);
  const [[counts], perBarber, latest] = await Promise.all([
    db
      .select({
        today: sql<number>`(count(*) filter (where ${appointments.appointmentDate} = ${today}))::int`,
        week: sql<number>`(count(*) filter (where ${appointments.appointmentDate} <= ${week}))::int`,
        upcoming: sql<number>`count(*)::int`,
        receiptsToReview: sql<number>`(count(*) filter (where ${appointments.depositAmount} > 0 and not ${appointments.depositPaid} and ${appointments.receiptImageId} is not null))::int`,
        depositsWaiting: sql<number>`(count(*) filter (where ${appointments.depositAmount} > 0 and not ${appointments.depositPaid} and ${appointments.receiptImageId} is null))::int`,
        depositsMp: sql<number>`(count(*) filter (where ${appointments.depositAmount} > 0 and ${depositMpPaidSql}))::int`,
      })
      .from(appointments)
      .where(and(eq(appointments.shopId, shopId), gte(appointments.appointmentDate, today), ne(appointments.status, "cancelled"))),
    db
      .select({
        barberId: appointments.barberId,
        today: sql<number>`(count(*) filter (where ${appointments.appointmentDate} = ${today}))::int`,
        week: sql<number>`(count(*) filter (where ${appointments.appointmentDate} <= ${week}))::int`,
        upcoming: sql<number>`count(*)::int`,
      })
      .from(appointments)
      .where(and(eq(appointments.shopId, shopId), gte(appointments.appointmentDate, today), ne(appointments.status, "cancelled")))
      .groupBy(appointments.barberId),
    db
      .select({ id: appointments.id, barberName: appointments.barberName, serviceName: appointments.serviceName, date: appointments.appointmentDate, time: appointments.appointmentTime, status: appointments.status, createdAt: appointments.createdAt, depositAmount: appointments.depositAmount, depositPaid: appointments.depositPaid, hasReceipt: sql<boolean>`${appointments.receiptImageId} is not null`, depositMp: depositMpPaidSql })
      .from(appointments)
      .where(eq(appointments.shopId, shopId))
      .orderBy(desc(appointments.id))
      .limit(10),
  ]);
  return {
    ...counts,
    perBarber,
    latest: latest.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
  };
}
