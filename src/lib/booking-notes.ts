import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";

// A short note attached to a reservation (for now, the cut the AI advisor suggested). appointments has
// no notes column and the database user cannot add one, so notes live in settings.club_config under
// "bookingNotes" as { "<appointment id>": "text" }. Each write merges one key in a single statement,
// so two reservations at once never erase each other, and only the newest notes are kept.

const KEEP = 600;

export function cleanNote(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 160) : "";
}

export async function saveBookingNote(appointmentId: number, note: string) {
  if (!note) return;
  await db
    .update(settings)
    .set({
      clubConfig: sql`${settings.clubConfig} || jsonb_build_object('bookingNotes', coalesce(${settings.clubConfig}->'bookingNotes', '{}'::jsonb) || jsonb_build_object(${String(appointmentId)}::text, ${note}::text))`,
    })
    .where(eq(settings.id, 1));
  // Now and then, drop notes of old reservations so the settings row stays small.
  if (appointmentId % 50 === 0) {
    await db
      .update(settings)
      .set({
        clubConfig: sql`${settings.clubConfig} || jsonb_build_object('bookingNotes', coalesce((select jsonb_object_agg(key, value) from jsonb_each(${settings.clubConfig}->'bookingNotes') where key ~ '^[0-9]+$' and key::int > ${appointmentId - KEEP}), '{}'::jsonb))`,
      })
      .where(eq(settings.id, 1));
  }
}

/** The notes kept in club_config, read safely. */
export function readBookingNotes(clubConfig: unknown): Record<string, string> {
  const source = clubConfig && typeof clubConfig === "object" ? (clubConfig as Record<string, unknown>).bookingNotes : null;
  if (!source || typeof source !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) if (/^\d+$/.test(key) && typeof value === "string") out[key] = value;
  return out;
}
