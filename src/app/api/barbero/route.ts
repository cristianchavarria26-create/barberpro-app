import { barberCookie, barberFromToken, BARBER_SESSION_DAYS, checkBarberCode, createBarberCode, findBarberByEmail, signBarberToken, tokenFromRequest, voidBarberCodes } from "@/lib/barber-auth";
import { clientIp, cookieRequestAllowed, preflight, reply } from "@/lib/barber-http";
import * as portal from "@/lib/barber-portal";
import { ipAllowed, normalizeEmail, validEmail } from "@/lib/club";
import { getSettings, getSiteData } from "@/lib/data";
import { registerDevice } from "@/lib/fcm";
import { mailReady, sendBarberCode } from "@/lib/notify";

export const dynamic = "force-dynamic";

const brandOf = (texts: { brandName: string; brandTagline: string }) => `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim();

export function OPTIONS(request: Request) {
  return preflight(request);
}

/** "Is there a barber portal here?" — used by the Android app to check the server address it was given. */
export async function GET(request: Request) {
  try {
    const site = await getSiteData();
    return reply(request, { ok: true, portal: "barberpro-barberos", version: 1, brand: brandOf(site.texts) });
  } catch {
    return reply(request, { ok: true, portal: "barberpro-barberos", version: 1, brand: "" });
  }
}

export async function POST(request: Request) {
  if (!cookieRequestAllowed(request)) return reply(request, { ok: false, error: "Solicitud no válida." }, 403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return reply(request, { ok: false, error: "Solicitud no válida." }, 400);
  const input = body.input && typeof body.input === "object" ? (body.input as Record<string, unknown>) : {};

  try {
    if (body.action === "request") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return reply(request, { ok: false, error: "Escribe un correo válido." }, 400);
      if (!mailReady()) return reply(request, { ok: false, error: "El sitio todavía no puede enviar correos. Pídele al dueño que configure el correo del sitio." }, 503);
      if (!ipAllowed(`barber:${clientIp(request)}`, 15)) return reply(request, { ok: false, error: "Demasiadas solicitudes. Espera un rato e inténtalo de nuevo." }, 429);
      const barber = await findBarberByEmail(email);
      // The same answer whether or not the email belongs to the team, so the form cannot be used to find out who works here.
      const generic = { ok: true, sent: true };
      if (!barber) return reply(request, generic);
      const created = await createBarberCode(email);
      if (!created.ok) return reply(request, { ok: false, error: created.error }, created.status);
      const site = await getSiteData();
      if (!(await sendBarberCode(email, created.code, brandOf(site.texts), barber.name))) {
        await voidBarberCodes(email);
        return reply(request, { ok: false, error: "No pudimos enviar el código. Inténtalo de nuevo en un momento." }, 503);
      }
      return reply(request, generic);
    }

    if (body.action === "verify") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return reply(request, { ok: false, error: "Escribe un correo válido." }, 400);
      const barber = await findBarberByEmail(email);
      const checked = barber ? await checkBarberCode(email, String(body.code ?? "").replace(/\D/g, "")) : { ok: false as const, error: "El código venció o ya se usó. Pide uno nuevo." };
      if (!checked.ok || !barber) return reply(request, { ok: false, error: checked.ok ? "No pudimos iniciar tu sesión." : checked.error }, 400);
      const token = signBarberToken(barber);
      // The web portal keeps the session in an httpOnly cookie; the app (app: true) keeps the token itself.
      return reply(request, { ok: true, ...(body.app === true ? { token } : {}), ...(await portal.portalData(barber)) }, 200, { "Set-Cookie": barberCookie(token, BARBER_SESSION_DAYS * 24 * 60 * 60) });
    }

    if (body.action === "logout") return reply(request, { ok: true }, 200, { "Set-Cookie": barberCookie("", 0) });

    const barber = await barberFromToken(tokenFromRequest(request));
    if (!barber) return reply(request, { ok: false, error: "Tu sesión terminó. Ingresa de nuevo.", expired: true }, 401);
    const done = async (result: portal.Result) => (result.ok ? reply(request, { ok: true, ...(await portal.portalData((await barberFromToken(tokenFromRequest(request))) ?? barber)) }) : reply(request, result, 400));

    switch (body.action) {
      case "state":
        return reply(request, { ok: true, ...(await portal.portalData(barber)) });
      case "setStatus":
        return done(await portal.setStatus(barber, body.id, body.status));
      case "setDepositPaid":
        return done(await portal.setDepositPaid(barber, body.id, body.paid));
      case "saveProfile":
        return done(await portal.saveProfile(barber, input));
      case "saveSchedule":
        return done(await portal.saveSchedule(barber.id, body.schedule ?? null));
      case "addTimeOff":
        return done(await portal.addTimeOff(barber, input));
      case "deleteTimeOff":
        return done(await portal.deleteTimeOff(barber, body.id));
      case "registerDevice": {
        const saved = await registerDevice(barber.id, String(body.token ?? ""), String(body.platform ?? "android"), (await getSettings()).clubConfig);
        return saved ? reply(request, { ok: true }) : reply(request, { ok: false, error: "Ese dispositivo no es válido." }, 400);
      }
      default:
        return reply(request, { ok: false, error: "Solicitud no válida." }, 400);
    }
  } catch (error) {
    console.error("Barber portal error:", error);
    return reply(request, { ok: false, error: "El servidor tuvo un problema. Inténtalo de nuevo en un momento." }, 503);
  }
}
