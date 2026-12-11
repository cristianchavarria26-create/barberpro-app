import { createSign } from "node:crypto";
import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { barberDevices } from "@/db/schema";

// Native push for the barbers' Android app through Firebase Cloud Messaging (HTTP v1): the notification
// shows at the top of the phone even with the app closed. It is OFF until Firebase is configured:
//   - site: FIREBASE_SERVICE_ACCOUNT (or FCM_SERVICE_ACCOUNT) = the service-account JSON of the Firebase
//     project, pasted as one line (or base64 of it);
//   - app: built with that project's google-services.json (GitHub secret GOOGLE_SERVICES_JSON).
// Until then nothing here runs and the app keeps its own checks (every minute open, ~15 min closed).
// Device tokens live in bp_barber_devices, one row per phone, always tied to a barber AND their shop.

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

function serviceAccount(): ServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FCM_SERVICE_ACCOUNT || "").trim();
  if (!raw) return null;
  try {
    const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const account = JSON.parse(text) as Partial<ServiceAccount>;
    if (!account.project_id || !account.client_email || !account.private_key) return null;
    return { project_id: account.project_id, client_email: account.client_email, private_key: account.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}

export function fcmReady() {
  return serviceAccount() !== null;
}

const TOKEN = /^[\w:\-.]{20,512}$/;
const MAX_PER_BARBER = 5;

/** Remembers this phone for the barber. A token moves to whoever signed in last on that phone. */
export async function registerDevice(shopId: number, barberId: number, token: string, platform: string) {
  if (!TOKEN.test(token)) return false;
  const now = new Date();
  await db
    .insert(barberDevices)
    .values({ shopId, barberId, token, platform: platform.slice(0, 20) || "android", createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: barberDevices.token, set: { shopId, barberId, platform: platform.slice(0, 20) || "android", updatedAt: now } });
  // Keep the newest few phones per barber.
  const rows = await db.select({ id: barberDevices.id }).from(barberDevices).where(and(eq(barberDevices.shopId, shopId), eq(barberDevices.barberId, barberId))).orderBy(barberDevices.updatedAt);
  if (rows.length > MAX_PER_BARBER) await db.delete(barberDevices).where(inArray(barberDevices.id, rows.slice(0, rows.length - MAX_PER_BARBER).map((row) => row.id)));
  return true;
}

export async function unregisterDevice(shopId: number, barberId: number, token: string) {
  if (!TOKEN.test(token)) return;
  await db.delete(barberDevices).where(and(eq(barberDevices.token, token), eq(barberDevices.shopId, shopId), eq(barberDevices.barberId, barberId)));
}

let cached: { token: string; until: number; email: string } | null = null;
async function accessToken(account: ServiceAccount) {
  if (cached && cached.email === account.client_email && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }), signal: AbortSignal.timeout(10_000) });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!data.access_token) throw new Error(`FCM token exchange failed: ${response.status} ${data.error ?? ""} ${data.error_description ?? ""}`.trim());
  cached = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000, email: account.client_email };
  return cached.token;
}

export type PushResult = { sent: number; devices: number; errors: string[]; configured: boolean };

/**
 * Sends a notification to every phone of one barber of one shop. Does nothing while Firebase is not
 * configured. Phones whose token Firebase no longer accepts (unregistered / invalid) are forgotten.
 * Every outcome is logged (counts and Firebase error codes only, never tokens) so a missing push can
 * be traced in the Vercel logs.
 */
export async function sendBarberPush(shopId: number, barberId: number, message: { title: string; body: string; data?: Record<string, string> }): Promise<PushResult> {
  const account = serviceAccount();
  if (!account) {
    console.warn(`FCM off: FIREBASE_SERVICE_ACCOUNT missing or invalid (shop ${shopId}, barber ${barberId})`);
    return { sent: 0, devices: 0, errors: ["not_configured"], configured: false };
  }
  const targets = await db.select({ id: barberDevices.id, token: barberDevices.token }).from(barberDevices).where(and(eq(barberDevices.shopId, shopId), eq(barberDevices.barberId, barberId)));
  if (!targets.length) {
    console.info(`FCM: shop ${shopId} barber ${barberId} has no registered phone; nothing sent`);
    return { sent: 0, devices: 0, errors: [], configured: true };
  }
  let sent = 0;
  const errors: string[] = [];
  try {
    const token = await accessToken(account);
    const gone: number[] = [];
    const data: Record<string, string> = { kind: "booking", ...(message.data ?? {}) };
    await Promise.allSettled(
      targets.map(async (target) => {
        const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            message: {
              token: target.token,
              notification: { title: message.title.slice(0, 120), body: message.body.slice(0, 240) },
              data,
              android: {
                priority: "high",
                ttl: "86400s",
                notification: { channel_id: "reservas", sound: "default", default_vibrate_timings: true, notification_priority: "PRIORITY_HIGH", visibility: "PUBLIC" },
              },
            },
          }),
        });
        if (response.ok) {
          sent += 1;
          return;
        }
        const detail = (await response.json().catch(() => null)) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } } | null;
        const code = detail?.error?.details?.find((item) => item.errorCode)?.errorCode || detail?.error?.status || String(response.status);
        errors.push(code);
        console.error(`FCM send error (shop ${shopId}, barber ${barberId}, device ${target.id}): ${response.status} ${code} ${detail?.error?.message ?? ""}`.trim());
        if (response.status === 404 || code === "UNREGISTERED" || (response.status === 400 && code === "INVALID_ARGUMENT" && /token/i.test(detail?.error?.message ?? ""))) gone.push(target.id);
      }),
    );
    if (gone.length) await db.delete(barberDevices).where(and(inArray(barberDevices.id, gone), eq(barberDevices.shopId, shopId)));
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    errors.push(text);
    console.error(`FCM error (shop ${shopId}, barber ${barberId}):`, text);
  }
  console.info(`FCM: shop ${shopId} barber ${barberId}: sent ${sent}/${targets.length}${errors.length ? ` errors ${errors.join(",")}` : ""}`);
  return { sent, devices: targets.length, errors, configured: true };
}

/** Phones not seen for six months are dropped (called with other daily housekeeping). */
export async function pruneDevices() {
  await db.delete(barberDevices).where(lt(barberDevices.updatedAt, new Date(Date.now() - 183 * 24 * 60 * 60 * 1000)));
}
