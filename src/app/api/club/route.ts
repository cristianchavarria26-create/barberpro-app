import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clubMembers } from "@/db/schema";
import {
  CLUB_COOKIE,
  SESSION_DAYS,
  checkLoginCode,
  cookieOptions,
  createLoginCode,
  createMemberSession,
  endMemberSession,
  findMemberByEmail,
  ipAllowed,
  memberFromToken,
  memberView,
  normalizeEmail,
  oneLine,
  upsertMember,
  validEmail,
  voidCodes,
} from "@/lib/club";
import { getSiteData } from "@/lib/data";
import { mailReady, sendClubCode } from "@/lib/notify";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// The session cookie is sent by the browser on its own, so changes are only accepted from this same site.
function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
  } catch {
    return false;
  }
}

async function site() {
  const data = await getSiteData();
  return { club: data.club, brand: `${data.texts.brandName.replace(/\.$/, "")} ${data.texts.brandTagline}`.trim() };
}

/** The signed-in member's card, history and "usual" booking, or `member: null`. */
export async function GET() {
  try {
    const jar = await cookies();
    const token = jar.get(CLUB_COOKIE)?.value;
    // Most visitors are not signed in: answer them without touching the database.
    if (!token) return json({ member: null });
    const { club } = await site();
    if (!club.enabled) return json({ enabled: false, member: null });
    const member = await memberFromToken(token);
    if (!member) return json({ enabled: true, member: null });
    return json({ enabled: true, ...(await memberView(member, club)) });
  } catch (error) {
    console.error("Club read error:", error);
    return json({ error: "No pudimos cargar el club. Inténtalo de nuevo." }, 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Solicitud no válida." }, 403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return json({ error: "Solicitud no válida." }, 400);
  const jar = await cookies();

  try {
    const { club, brand } = await site();

    if (body.action === "logout") {
      await endMemberSession(jar.get(CLUB_COOKIE)?.value);
      jar.set(CLUB_COOKIE, "", cookieOptions(0));
      return json({ ok: true });
    }
    if (!club.enabled) return json({ error: "El club no está disponible en este momento." }, 403);

    if (body.action === "request") {
      const email = normalizeEmail(body.email);
      const name = oneLine(body.name, 100);
      if (!validEmail(email)) return json({ error: "Escribe un correo válido." }, 400);
      const existing = await findMemberByEmail(email);
      if (!existing && name.length < 2) {
        return json({ needName: true, error: body.mode === "login" ? "No encontramos una cuenta con ese correo. Escribe tu nombre para unirte gratis." : "Escribe tu nombre para crear tu cuenta." }, 400);
      }
      if (!mailReady()) return json({ error: "El club todavía no puede enviar códigos por correo. Avísale a la barbería." }, 503);
      const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
      if (!ipAllowed(ip)) return json({ error: "Demasiadas solicitudes. Espera un rato e inténtalo de nuevo." }, 429);
      const created = await createLoginCode(email);
      if (!created.ok) return json({ error: created.error }, created.status);
      if (!(await sendClubCode(email, created.code, brand, existing?.name ?? name))) {
        await voidCodes(email);
        return json({ error: "No pudimos enviar el código a tu correo. Revisa que esté bien escrito e inténtalo de nuevo." }, 503);
      }
      return json({ ok: true, existing: Boolean(existing) });
    }

    if (body.action === "verify") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return json({ error: "Escribe un correo válido." }, 400);
      const checked = await checkLoginCode(email, String(body.code ?? "").replace(/\D/g, ""));
      if (!checked.ok) return json({ error: checked.error }, 400);
      const phone = oneLine(body.phone, 30);
      const member = await upsertMember(email, oneLine(body.name, 100), phone.replace(/\D/g, "").length >= 8 ? phone : "");
      const token = await createMemberSession(member.id);
      jar.set(CLUB_COOKIE, token, cookieOptions(SESSION_DAYS * 24 * 60 * 60));
      return json({ ok: true, enabled: true, ...(await memberView(member, club)) });
    }

    const member = await memberFromToken(jar.get(CLUB_COOKIE)?.value);
    if (!member) return json({ error: "Tu sesión del club terminó. Ingresa de nuevo.", expired: true }, 401);

    if (body.action === "profile") {
      const name = oneLine(body.name, 100);
      const phone = oneLine(body.phone, 30);
      const preferredStyle = oneLine(body.preferredStyle, 240);
      const digits = phone.replace(/\D/g, "");
      if (name.length < 2) return json({ error: "Escribe tu nombre." }, 400);
      if (phone && (digits.length < 8 || digits.length > 15)) return json({ error: "Revisa tu teléfono." }, 400);
      const [updated] = await db.update(clubMembers).set({ name, phone, preferredStyle }).where(eq(clubMembers.id, member.id)).returning();
      return json({ ok: true, enabled: true, ...(await memberView(updated, club)) });
    }

    return json({ error: "Solicitud no válida." }, 400);
  } catch (error) {
    console.error("Club action error:", error);
    return json({ error: "El servidor tuvo un problema. Inténtalo de nuevo en un momento." }, 503);
  }
}
