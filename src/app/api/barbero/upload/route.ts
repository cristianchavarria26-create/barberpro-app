import { db } from "@/db";
import { images } from "@/db/schema";
import { barberFromToken, tokenFromRequest } from "@/lib/barber-auth";
import { cookieRequestAllowed, preflight, reply } from "@/lib/barber-http";
import { bodyTooLarge, readImage } from "@/lib/image-type";

export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  return preflight(request);
}

/** A barber's own profile photo. It is saved to the profile only when they press "Guardar". */
export async function POST(request: Request) {
  try {
    if (!cookieRequestAllowed(request)) return reply(request, { error: "Solicitud no válida." }, 403);
    if (bodyTooLarge(request)) return reply(request, { error: "La foto pesa más de 5 MB. Elige una más liviana." }, 413);
    const barber = await barberFromToken(tokenFromRequest(request));
    if (!barber) return reply(request, { error: "Tu sesión terminó. Ingresa de nuevo." }, 401);
    const form = await request.formData().catch(() => null);
    const image = await readImage(form?.get("file"));
    if (!image.ok) return reply(request, { error: image.error }, image.status);
    const [stored] = await db.insert(images).values({ shopId: barber.shopId, mimeType: image.mimeType, data: image.bytes }).returning({ id: images.id });
    return reply(request, { url: `/api/images/${stored.id}` }, 201);
  } catch (error) {
    console.error("Barber upload error:", error);
    return reply(request, { error: "No pudimos subir la foto. Inténtalo de nuevo." }, 503);
  }
}
