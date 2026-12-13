import { and, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { deleteAccount } from "@/lib/barber-auth";
import { db } from "@/db";
import { appointments, barbers, blocks, images, reviews, services, shops } from "@/db/schema";
import { barberEmailTaken } from "@/lib/auth";
import { DEFAULT_PHOTOS, addDays, isEmail, isValidDate, isValidTime, timeToMinutes, todayInChile, type DaySchedule } from "@/lib/booking";
import { editedTexts } from "@/lib/texts";
import { resolveTheme } from "@/lib/theme";

export type Result = { ok: true; token?: string } | { ok: false; error: string };

const OK: Result = { ok: true };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPLOADED = /^\/api\/images\/(\d+)$/;
const BUNDLED = /^\/images\/[\w.-]+$/;

// The API route checks the session and passes the shop id it read from it. Every function here works
// only inside that shop: each query is filtered by shop_id, so an id from another shop is "not found".
const fail = (error: string): Result => ({ ok: false, error });
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const toId = (value: unknown) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : null);

export async function removeUploaded(shopId: number, url: string) {
  const match = UPLOADED.exec(url);
  // Only this shop's site photos can be removed this way; payment receipts belong to their reservation.
  if (match) await db.delete(images).where(and(eq(images.id, Number(match[1])), eq(images.shopId, shopId), eq(images.private, false)));
}

/** True when the url is a photo uploaded by this same shop (or one of the bundled photos). */
export async function ownPhoto(shopId: number, url: string) {
  if (BUNDLED.test(url)) return true;
  const match = UPLOADED.exec(url);
  if (!match) return false;
  const [row] = await db.select({ id: images.id }).from(images).where(and(eq(images.id, Number(match[1])), eq(images.shopId, shopId), eq(images.private, false))).limit(1);
  return Boolean(row);
}

/** The photo (and its short caption) a service shows when it is picked in the booking flow. Kept in club_config.servicePhotos. */
async function saveServicePhoto(shopId: number, serviceId: number, photo: unknown, caption: unknown) {
  if (photo === undefined && caption === undefined) return OK;
  const url = text(photo, 255);
  if (url && !(await ownPhoto(shopId, url))) return fail("La foto del servicio no es válida. Vuelve a subirla.");
  const [row] = await db.select({ clubConfig: shops.clubConfig }).from(shops).where(eq(shops.id, shopId));
  const map = { ...((row?.clubConfig as Record<string, unknown> | null)?.servicePhotos as Record<string, { url?: string; caption?: string }> | undefined) };
  const before = map[String(serviceId)]?.url ?? "";
  if (url) map[String(serviceId)] = { url, caption: text(caption, 60) };
  else delete map[String(serviceId)];
  await db.update(shops).set({ clubConfig: sql`coalesce(${shops.clubConfig}, '{}'::jsonb) || ${JSON.stringify({ servicePhotos: map })}::jsonb` }).where(eq(shops.id, shopId));
  if (before && before !== url) await removeUploaded(shopId, before);
  return OK;
}

export async function saveService(shopId: number, input: { id?: number; name: string; description: string; duration: number; price: number; active: boolean; photo?: string; caption?: string }): Promise<Result> {
  const name = text(input?.name, 80);
  const description = text(input?.description, 200);
  const { duration, price } = input ?? {};
  if (name.length < 2) return fail("Escribe el nombre del servicio.");
  if (!Number.isInteger(duration) || duration < 10 || duration > 240) return fail("La duración debe estar entre 10 y 240 minutos.");
  if (!Number.isInteger(price) || price < 0 || price > 10_000_000) return fail("Ingresa un precio válido, sin puntos ni decimales.");
  const values = { name, description, duration, price, active: input.active !== false };
  const photo = text(input?.photo, 255);
  if (photo && !(await ownPhoto(shopId, photo))) return fail("La foto del servicio no es válida. Vuelve a subirla.");

  if (input.id === undefined) {
    const [created] = await db.insert(services).values({ ...values, shopId }).returning({ id: services.id });
    return saveServicePhoto(shopId, created.id, input.photo, input.caption);
  }
  const id = toId(input.id);
  const updated = id ? await db.update(services).set(values).where(and(eq(services.id, id), eq(services.shopId, shopId))).returning({ id: services.id }) : [];
  return updated.length ? saveServicePhoto(shopId, updated[0].id, input.photo, input.caption) : fail("Ese servicio ya no existe.");
}

export async function deleteService(shopId: number, idInput: number): Promise<Result> {
  const id = toId(idInput);
  if (!id) return fail("Ese servicio ya no existe.");
  // Past and upcoming reservations keep their own copy of the service name and price.
  const removed = await db.delete(services).where(and(eq(services.id, id), eq(services.shopId, shopId))).returning({ id: services.id });
  if (removed.length) await saveServicePhoto(shopId, id, "", "");
  return OK;
}

/**
 * The owner manages the team: they add someone with a name (and, when that person will use the app,
 * the email they may sign up with), and can edit each barber's public profile — name, specialty text
 * and photo — as well as the email and whether they are active. Barbers can edit the same profile, plus
 * their payment details and hours, in their app. A barber without an email is a profile only (it shows
 * on the site and takes reservations, but nobody can sign in as them until an email is added).
 */
export async function saveBarber(shopId: number, input: { id?: number; name?: string; role?: string; photo?: string; email?: string; active?: boolean }): Promise<Result> {
  const email = text(input?.email, 160).toLowerCase();
  if (email && !isEmail(email)) return fail("El correo del barbero no es válido.");
  const id = input?.id === undefined ? null : toId(input.id);
  if (input?.id !== undefined && !id) return fail("Ese barbero ya no existe.");
  if (email) {
    // A barber belongs to one shop, so an email can be in only one team on the whole platform.
    const taken = await barberEmailTaken(email, id);
    if (taken) return fail(taken.shopId === shopId ? "Ese correo ya está asignado a otra persona del equipo." : "Ese correo ya pertenece al equipo de otra barbería. Pídele al barbero que use otro correo.");
  }
  const active = input.active !== false;
  // Profile fields are changed only when the panel sends them, so older callers keep working.
  const profile: { name?: string; role?: string; photo?: string } = {};
  if (input?.name !== undefined) {
    const name = text(input.name, 100);
    if (name.length < 2) return fail("Escribe el nombre del barbero.");
    profile.name = name;
  }
  if (input?.role !== undefined) profile.role = text(input.role, 80);
  if (input?.photo !== undefined) {
    const photo = text(input.photo, 255);
    if (photo && !(await ownPhoto(shopId, photo))) return fail("La foto no es válida. Vuelve a subirla.");
    profile.photo = photo;
  }

  if (!id) {
    if (!profile.name) return fail("Escribe el nombre del barbero.");
    await db.insert(barbers).values({ shopId, name: profile.name, role: profile.role ?? "", photo: profile.photo ?? "", paymentInstructions: "", email, active });
    return OK;
  }
  const [previous] = await db.select({ email: barbers.email, photo: barbers.photo }).from(barbers).where(and(eq(barbers.id, id), eq(barbers.shopId, shopId)));
  if (!previous) return fail("Ese barbero ya no existe.");
  await db.update(barbers).set({ email, active, ...profile }).where(and(eq(barbers.id, id), eq(barbers.shopId, shopId)));
  // The replaced photo is removed only when it was an uploaded, public photo of this shop.
  if (profile.photo !== undefined && previous.photo && previous.photo !== profile.photo) await removeUploaded(shopId, previous.photo);
  // A new email means a new person signs up with it: the old account (and its sessions) is removed.
  if (previous.email.trim().toLowerCase() !== email) await deleteAccount(shopId, id);
  return OK;
}

/** Clears a barber's account (the owner never sees the password): they must create it again. */
export async function resetBarberAccount(shopId: number, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  const [barber] = id ? await db.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, id), eq(barbers.shopId, shopId))) : [];
  if (!barber) return fail("Ese barbero ya no existe.");
  await deleteAccount(shopId, barber.id);
  return OK;
}

export async function deleteBarber(shopId: number, idInput: number): Promise<Result> {
  const id = toId(idInput);
  if (!id) return fail("Ese barbero ya no existe.");
  const [upcoming] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(appointments)
    .where(and(eq(appointments.shopId, shopId), eq(appointments.barberId, id), gte(appointments.appointmentDate, todayInChile()), ne(appointments.status, "cancelled")));
  if (upcoming.count > 0) {
    const blocking = upcoming.count === 1 ? "Tiene 1 reserva próxima. Pídele que la cancele o la atienda desde su app" : `Tiene ${upcoming.count} reservas próximas. Pídele que las cancele o las atienda desde su app`;
    return fail(`${blocking}, o desmarca "Activo" para que no reciba más.`);
  }
  const [removed] = await db.delete(barbers).where(and(eq(barbers.id, id), eq(barbers.shopId, shopId))).returning({ photo: barbers.photo });
  if (removed) {
    await removeUploaded(shopId, removed.photo);
  }
  return OK;
}

export async function saveSettings(shopId: number, input: { address: string; commune: string; city: string; phone: string; email: string; depositAmount: number; paymentInstructions: string }): Promise<Result> {
  const address = text(input?.address, 160);
  const commune = text(input?.commune, 80);
  const city = text(input?.city, 80);
  const phone = text(input?.phone, 30);
  const email = text(input?.email, 160);
  const paymentInstructions = text(input?.paymentInstructions, 1000);
  const depositAmount = input?.depositAmount;
  const phoneDigits = phone.replace(/\D/g, "");
  if (address.length < 3 || commune.length < 2 || city.length < 2) return fail("Completa la dirección, la comuna y la ciudad.");
  if (phoneDigits.length < 8 || phoneDigits.length > 15) return fail("Ingresa un teléfono válido.");
  if (!EMAIL.test(email)) return fail("Ingresa un correo de contacto válido.");
  if (!Number.isInteger(depositAmount) || depositAmount < 0 || depositAmount > 1_000_000) return fail("El abono debe ser un monto en pesos, sin puntos ni decimales.");
  await db.update(shops).set({ address, commune, city, phone, email, depositAmount, paymentInstructions }).where(eq(shops.id, shopId));
  return OK;
}

export async function saveSchedule(shopId: number, input: DaySchedule[]): Promise<Result> {
  if (!Array.isArray(input) || input.length !== 7) return fail("Revisa los horarios e inténtalo de nuevo.");
  const schedule: DaySchedule[] = [];
  for (const day of input) {
    if (!day || !isValidTime(day.start) || !isValidTime(day.end)) return fail("Revisa las horas de apertura y cierre.");
    const open = day.open === true;
    if (open && timeToMinutes(day.start) >= timeToMinutes(day.end)) return fail("La hora de cierre debe ser posterior a la de apertura.");
    schedule.push({ open, start: day.start, end: day.end });
  }
  await db.update(shops).set({ schedule }).where(eq(shops.id, shopId));
  return OK;
}

export async function saveSitePhoto(shopId: number, slot: string, url: string): Promise<Result> {
  if (slot !== "heroImage" && slot !== "aboutImage" && slot !== "visitImage") return fail("Esa foto no existe.");
  // An empty url restores the original photo.
  const next = url ? text(url, 255) : DEFAULT_PHOTOS[slot];
  if (url && (!UPLOADED.test(next) || !(await ownPhoto(shopId, next)))) return fail("La foto no es válida. Vuelve a subirla.");
  const [current] = await db.select().from(shops).where(eq(shops.id, shopId));
  if (!current) return fail("No encontramos la configuración del sitio.");
  const change = slot === "heroImage" ? { heroImage: next } : slot === "aboutImage" ? { aboutImage: next } : { visitImage: next };
  await db.update(shops).set(change).where(eq(shops.id, shopId));
  if (current[slot] !== next) await removeUploaded(shopId, current[slot]);
  return OK;
}

export async function saveTexts(shopId: number, input: unknown): Promise<Result> {
  await db.update(shops).set({ texts: editedTexts(input) }).where(eq(shops.id, shopId));
  return OK;
}

export async function saveTheme(shopId: number, input: unknown): Promise<Result> {
  // Colours must be real hex colours and fonts must come from the offered list; anything else becomes the original.
  const theme = resolveTheme(input);
  if (theme.logo && !(await ownPhoto(shopId, theme.logo))) return fail("El logo no es válido. Vuelve a subirlo.");
  const [current] = await db.select({ theme: shops.theme }).from(shops).where(eq(shops.id, shopId));
  if (!current) return fail("No encontramos la configuración del sitio.");
  const previousLogo = resolveTheme(current.theme).logo;
  await db.update(shops).set({ theme }).where(eq(shops.id, shopId));
  if (previousLogo && previousLogo !== theme.logo) await removeUploaded(shopId, previousLogo);
  return OK;
}

export async function setReviewStatus(shopId: number, idInput: unknown, status: unknown): Promise<Result> {
  const id = toId(idInput);
  if (status !== "shown" && status !== "hidden") return fail("Esa opción no existe.");
  const updated = id ? await db.update(reviews).set({ status }).where(and(eq(reviews.id, id), eq(reviews.shopId, shopId))).returning({ id: reviews.id }) : [];
  return updated.length ? OK : fail("Esa reseña ya no existe.");
}

export async function deleteReview(shopId: number, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  if (!id) return fail("Esa reseña ya no existe.");
  await db.delete(reviews).where(and(eq(reviews.id, id), eq(reviews.shopId, shopId)));
  return OK;
}

export async function saveBlock(shopId: number, input: { startDate?: unknown; endDate?: unknown; allDay?: unknown; startTime?: unknown; endTime?: unknown; reason?: unknown }): Promise<Result> {
  const startDate = typeof input?.startDate === "string" ? input.startDate : "";
  const endDate = typeof input?.endDate === "string" ? input.endDate : "";
  const today = todayInChile();
  if (!isValidDate(startDate) || !isValidDate(endDate)) return fail("Elige desde y hasta qué día se bloquea.");
  if (endDate < startDate) return fail("La fecha de término no puede ser anterior a la de inicio.");
  if (endDate < today) return fail("Ese bloqueo ya pasó. Elige fechas desde hoy en adelante.");
  if (endDate > addDays(today, 730)) return fail("El bloqueo no puede extenderse más de dos años.");

  let startTime: string | null = null;
  let endTime: string | null = null;
  if (input.allDay !== true) {
    if (!isValidTime(input.startTime) || !isValidTime(input.endTime)) return fail("Indica desde y hasta qué hora se bloquea.");
    if (timeToMinutes(input.startTime) >= timeToMinutes(input.endTime)) return fail("La hora de término debe ser posterior a la de inicio.");
    startTime = input.startTime;
    endTime = input.endTime;
  }

  // The owner closes the whole shop; each barber blocks their own time off from their app.
  const barberId: number | null = null;

  // Reservations already made inside the block are left alone; the panel points them out so the owner can warn those customers.
  await db.insert(blocks).values({ shopId, barberId, startDate, endDate, startTime, endTime, reason: text(input.reason, 120) });
  return OK;
}

export async function deleteBlock(shopId: number, idInput: unknown): Promise<Result> {
  const id = toId(idInput);
  const removed = id ? await db.delete(blocks).where(and(eq(blocks.id, id), eq(blocks.shopId, shopId), isNull(blocks.barberId))).returning({ id: blocks.id }) : [];
  return removed.length ? OK : fail("Ese cierre ya no existe (los días libres de cada barbero los maneja él en su app).");
}
