import { createSign } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { shops } from "@/db/schema";

// Native push for the barbers' Android app through Firebase Cloud Messaging (HTTP v1). It is OFF until
// the owner adds a Firebase project: set FCM_SERVICE_ACCOUNT (the service-account JSON, one line) in the
// site's environment and build the app with google-services.json. Until then the app keeps working with
// its own checks (while open, and every ~15 minutes in the background) and nothing here runs.
// Device tokens are kept in the shop's club_config under "barberDevices".

export type BarberDevice = { barberId: number; token: string; platform: string; updatedAt: string };
const MAX_DEVICES = 200;

export function fcmReady() {
  return Boolean(process.env.FCM_SERVICE_ACCOUNT?.trim());
}

export function readDevices(clubConfig: unknown): BarberDevice[] {
  const list = clubConfig && typeof clubConfig === "object" ? (clubConfig as Record<string, unknown>).barberDevices : null;
  return Array.isArray(list) ? (list as BarberDevice[]).filter((item) => item && Number.isInteger(item.barberId) && typeof item.token === "string" && item.token.length > 20) : [];
}

/** Remembers this device for the barber (one entry per token). */
async function rawConfig(shopId: number) {
  const [row] = await db.select({ clubConfig: shops.clubConfig }).from(shops).where(eq(shops.id, shopId));
  return row?.clubConfig ?? {};
}

export async function registerDevice(shopId: number, barberId: number, token: string, platform: string) {
  if (!/^[\w:\-.]{20,4096}$/.test(token)) return false;
  const devices = readDevices(await rawConfig(shopId)).filter((item) => item.token !== token);
  devices.unshift({ barberId, token, platform: platform.slice(0, 20), updatedAt: new Date().toISOString() });
  await db.update(shops).set({ clubConfig: sql`${shops.clubConfig} || ${JSON.stringify({ barberDevices: devices.slice(0, MAX_DEVICES) })}::jsonb` }).where(eq(shops.id, shopId));
  return true;
}

let cached: { token: string; until: number } | null = null;
async function accessToken(account: { client_email: string; private_key: string }) {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }) });
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("FCM token exchange failed");
  cached = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return cached.token;
}

/** Sends a notification to every device of one barber. Does nothing while FCM is not configured. */
export async function sendBarberPush(shopId: number, barberId: number, message: { title: string; body: string }) {
  if (!fcmReady()) return;
  const targets = readDevices(await rawConfig(shopId)).filter((item) => item.barberId === barberId);
  if (!targets.length) return;
  try {
    const account = JSON.parse(process.env.FCM_SERVICE_ACCOUNT ?? "{}") as { project_id: string; client_email: string; private_key: string };
    const token = await accessToken(account);
    await Promise.allSettled(
      targets.map((target) =>
        fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ message: { token: target.token, notification: message, android: { priority: "high" } } }),
        }),
      ),
    );
  } catch (error) {
    console.error("FCM error:", error instanceof Error ? error.message : error);
  }
}
