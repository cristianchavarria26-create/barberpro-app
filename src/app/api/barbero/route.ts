import { accountFor, barberCookie, barberFromToken, BARBER_SESSION_DAYS, checkBarberCode, createBarberCode, findBarberByEmail, loginBarber, passwordProblem, setPassword, signBarberToken, tokenFromRequest, voidBarberCodes, type BarberAccount, type BarberRow, type CodePurpose } from "@/lib/barber-auth";
import { clientIp, cookieRequestAllowed, preflight, reply } from "@/lib/barber-http";
import * as portal from "@/lib/barber-portal";
import { ipAllowed, normalizeEmail, validEmail } from "@/lib/club";
import { brandOf, getSiteData } from "@/lib/data";
import { fcmReady, registerDevice, sendBarberPush, unregisterDevice } from "@/lib/fcm";
import { mailReady, sendBarberCode } from "@/lib/notify";

export const dynamic = "force-dynamic";

const NOT_IN_TEAM = "Pide al dueño que agregue tu correo en el equipo.";
const NO_MAIL = "El sitio todavía no puede enviar correos. Pídele al dueño que configure el correo del sitio.";

async function sendCode(request: Request, barber: BarberRow, email: string, name: string, purpose: CodePurpose) {
  const created = await createBarberCode(barber, email, purpose);
  if (!created.ok) return reply(request, { ok: false, error: created.error }, created.status);
  const site = await getSiteData(barber.shopId);
  if (!(await sendBarberCode(email, created.code, site ? brandOf(site.texts) : "BarberPro", name, purpose))) {
    await voidBarberCodes(barber, email, purpose);
    return reply(request, { ok: false, error: "No pudimos enviar el código. Inténtalo de nuevo en un momento." }, 503);
  }
  return reply(request, { ok: true, sent: true });
}

/** Opens a session: an httpOnly cookie on the web; the app (app: true) also gets the token to keep itself. */
async function signedIn(request: Request, barber: BarberRow, account: BarberAccount, app: boolean) {
  const token = signBarberToken(barber, account);
  return reply(request, { ok: true, ...(app ? { token } : {}), ...(await portal.portalData(barber)) }, 200, { "Set-Cookie": barberCookie(token, BARBER_SESSION_DAYS * 24 * 60 * 60) });
}

export function OPTIONS(request: Request) {
  return preflight(request);
}

/** "Is there a barber portal here?" — used by the Android app to check the server address it was given. */
export async function GET(request: Request) {
  return reply(request, { ok: true, portal: "barberpro-barberos", version: 3, auth: "password", platform: "barberpro", brand: "BarberPro" });
}

export async function POST(request: Request) {
  if (!cookieRequestAllowed(request)) return reply(request, { ok: false, error: "Solicitud no válida." }, 403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof body.action !== "string") return reply(request, { ok: false, error: "Solicitud no válida." }, 400);
  const input = body.input && typeof body.input === "object" ? (body.input as Record<string, unknown>) : {};

  try {
    // ——— Sign up: only with the email the owner registered in Equipo, proven once with a code ———
    if (body.action === "signupStart" || body.action === "signupFinish") {
      const email = normalizeEmail(body.email);
      const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 100) : "";
      if (!validEmail(email)) return reply(request, { ok: false, error: "Escribe un correo válido." }, 400);
      if (name.length < 2) return reply(request, { ok: false, error: "Escribe tu nombre." }, 400);
      const problem = passwordProblem(body.password);
      if (problem) return reply(request, { ok: false, error: problem }, 400);
      if (typeof body.confirm === "string" && body.confirm !== body.password) return reply(request, { ok: false, error: "Las contraseñas no coinciden." }, 400);
      if (!ipAllowed(`barber-signup:${clientIp(request)}`, 20)) return reply(request, { ok: false, error: "Demasiados intentos. Espera un rato e inténtalo de nuevo." }, 429);
      const barber = await findBarberByEmail(email);
      if (!barber) return reply(request, { ok: false, error: NOT_IN_TEAM, notInTeam: true }, 403);
      if (await accountFor(barber)) return reply(request, { ok: false, error: "Ya tienes una cuenta con este correo. Ingresa con tu contraseña o usa \"Olvidé mi contraseña\".", hasAccount: true }, 409);

      if (body.action === "signupStart") {
        if (!mailReady()) return reply(request, { ok: false, error: NO_MAIL }, 503);
        return sendCode(request, barber, email, barber.name || name, "signup");
      }
      const checked = await checkBarberCode(barber, email, String(body.code ?? "").replace(/\D/g, ""), "signup");
      if (!checked.ok) return reply(request, { ok: false, error: checked.error }, 400);
      const account = await setPassword(barber, body.password as string);
      if (name !== barber.name) await portal.renameBarber(barber, name);
      return signedIn(request, { ...barber, name }, account, body.app === true);
    }

    if (body.action === "login") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email) || typeof body.password !== "string" || !body.password) return reply(request, { ok: false, error: "Escribe tu correo y tu contraseña." }, 400);
      if (!ipAllowed(`barber-login:${clientIp(request)}`, 40)) return reply(request, { ok: false, error: "Demasiados intentos desde esta conexión. Espera un rato e inténtalo de nuevo." }, 429);
      const result = await loginBarber(email, body.password);
      if (!result.ok) return reply(request, { ok: false, error: result.error }, result.status);
      return signedIn(request, result.barber, result.account, body.app === true);
    }

    // ——— Forgot password: a code to the email, then a new password ———
    if (body.action === "resetStart") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return reply(request, { ok: false, error: "Escribe un correo válido." }, 400);
      if (!mailReady()) return reply(request, { ok: false, error: NO_MAIL }, 503);
      if (!ipAllowed(`barber-reset:${clientIp(request)}`, 15)) return reply(request, { ok: false, error: "Demasiadas solicitudes. Espera un rato e inténtalo de nuevo." }, 429);
      const barber = await findBarberByEmail(email);
      // The same answer whether or not there is an account, so this form cannot be used to find one.
      if (!barber || !(await accountFor(barber))) return reply(request, { ok: true, sent: true });
      return sendCode(request, barber, email, barber.name, "reset");
    }

    if (body.action === "resetFinish") {
      const email = normalizeEmail(body.email);
      if (!validEmail(email)) return reply(request, { ok: false, error: "Escribe un correo válido." }, 400);
      const problem = passwordProblem(body.password);
      if (problem) return reply(request, { ok: false, error: problem }, 400);
      if (typeof body.confirm === "string" && body.confirm !== body.password) return reply(request, { ok: false, error: "Las contraseñas no coinciden." }, 400);
      const barber = await findBarberByEmail(email);
      const account = barber ? await accountFor(barber) : null;
      const checked = barber && account ? await checkBarberCode(barber, email, String(body.code ?? "").replace(/\D/g, ""), "reset") : { ok: false as const, error: "El código venció o ya se usó. Pide uno nuevo." };
      if (!checked.ok || !barber) return reply(request, { ok: false, error: checked.ok ? "No pudimos cambiar tu contraseña." : checked.error }, 400);
      const next = await setPassword(barber, body.password as string);
      return signedIn(request, barber, next, body.app === true);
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
      case "markWhatsAppConfirmed": {
        const result = await portal.markWhatsAppConfirmed(barber, body.id);
        return reply(request, result, result.ok ? 200 : 400);
      }
      case "setDepositPaid":
        return done(await portal.setDepositPaid(barber, body.id, body.paid));
      case "saveProfile":
        return done(await portal.saveProfile(barber, input));
      case "saveSchedule":
        return done(await portal.saveSchedule(barber, body.schedule ?? null));
      case "saveDeposit":
        return done(await portal.saveDeposit(barber, input));
      case "clients":
        return reply(request, { ok: true, clients: await portal.clientsOf(barber) });
      case "saveClientNote": {
        const result = await portal.saveClientNote(barber, body.key, body.notes);
        return reply(request, result, result.ok ? 200 : 400);
      }
      case "addTimeOff":
        return done(await portal.addTimeOff(barber, input));
      case "deleteTimeOff":
        return done(await portal.deleteTimeOff(barber, body.id));
      case "changePassword": {
        const problem = passwordProblem(body.password);
        if (problem) return reply(request, { ok: false, error: problem }, 400);
        if (typeof body.confirm === "string" && body.confirm !== body.password) return reply(request, { ok: false, error: "Las contraseñas no coinciden." }, 400);
        const checked = await loginBarber(normalizeEmail(barber.email), typeof body.current === "string" ? body.current : "");
        if (!checked.ok) return reply(request, { ok: false, error: checked.status === 429 ? checked.error : "Tu contraseña actual no es correcta." }, checked.status);
        // A new password version closes the other sessions; this one gets a fresh token.
        return signedIn(request, barber, await setPassword(barber, body.password as string), body.app === true);
      }
      case "registerDevice": {
        const saved = await registerDevice(barber.shopId, barber.id, String(body.token ?? ""), String(body.platform ?? "android"));
        return saved ? reply(request, { ok: true, push: fcmReady() }) : reply(request, { ok: false, error: "Ese dispositivo no es válido." }, 400);
      }
      case "testPush": {
        // "Probar aviso push" in the app: sends a real Firebase notification to this barber's phones.
        if (!ipAllowed(`barber-testpush:${barber.id}`, 10)) return reply(request, { ok: false, error: "Espera un momento antes de probar otra vez." }, 429);
        const result = await sendBarberPush(barber.shopId, barber.id, { title: "Prueba de BarberPro", body: "Así te llegarán las reservas nuevas.", data: { kind: "test" } });
        return reply(request, { ok: result.sent > 0, ...result });
      }
      case "unregisterDevice":
        await unregisterDevice(barber.shopId, barber.id, String(body.token ?? ""));
        return reply(request, { ok: true });
      default:
        return reply(request, { ok: false, error: "Solicitud no válida." }, 400);
    }
  } catch (error) {
    console.error("Barber portal error:", error);
    return reply(request, { ok: false, error: "El servidor tuvo un problema. Inténtalo de nuevo en un momento." }, 503);
  }
}
