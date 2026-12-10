import { eq, sql } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/db";
import { shops } from "@/db/schema";
import { resolveSiteConfig, type PushSubscriptionRecord } from "@/lib/site-config";

// Web Push to the owner's phone or computer, even with the admin panel closed. It needs a VAPID key
// pair in the environment (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and optionally VAPID_SUBJECT, a
// "mailto:" address). Without them the panel still alerts in the open tab; nothing here runs.

const env = (name: string) => process.env[name]?.trim() ?? "";

export function pushReady() {
  return Boolean(env("VAPID_PUBLIC_KEY") && env("VAPID_PRIVATE_KEY"));
}

export function pushPublicKey() {
  return pushReady() ? env("VAPID_PUBLIC_KEY") : "";
}

let configured = false;
function configure(fallbackEmail: string) {
  if (configured) return;
  const subject = env("VAPID_SUBJECT") || `mailto:${fallbackEmail || "admin@example.com"}`;
  webpush.setVapidDetails(subject, env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
  configured = true;
}

const MAX_DEVICES = 10;

/** Saves one device of the owner; the newest ten are kept. */
export async function addPushSubscription(shopId: number, input: unknown) {
  const raw = (input ?? {}) as Partial<PushSubscriptionRecord>;
  const record: PushSubscriptionRecord = {
    endpoint: typeof raw.endpoint === "string" ? raw.endpoint.slice(0, 600) : "",
    keys: { p256dh: String(raw.keys?.p256dh ?? "").slice(0, 200), auth: String(raw.keys?.auth ?? "").slice(0, 100) },
    createdAt: new Date().toISOString(),
  };
  if (!record.endpoint.startsWith("https://") || !record.keys.p256dh || !record.keys.auth) return false;
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ clubConfig: shops.clubConfig }).from(shops).where(eq(shops.id, shopId)).for("update");
    const current = resolveSiteConfig(row?.clubConfig).push.filter((item) => item.endpoint !== record.endpoint);
    const next = [...current, record].slice(-MAX_DEVICES);
    await tx.update(shops).set({ clubConfig: sql`${shops.clubConfig} || ${JSON.stringify({ push: next })}::jsonb` }).where(eq(shops.id, shopId));
  });
  return true;
}

export async function removePushSubscriptions(shopId: number, endpoints: string[]) {
  if (!endpoints.length) return;
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ clubConfig: shops.clubConfig }).from(shops).where(eq(shops.id, shopId)).for("update");
    const next = resolveSiteConfig(row?.clubConfig).push.filter((item) => !endpoints.includes(item.endpoint));
    await tx.update(shops).set({ clubConfig: sql`${shops.clubConfig} || ${JSON.stringify({ push: next })}::jsonb` }).where(eq(shops.id, shopId));
  });
}

/** Sends a notification to every saved device. Devices the browser has revoked are forgotten. */
export async function sendOwnerPush(shopId: number, subscriptions: PushSubscriptionRecord[], payload: { title: string; body: string; url?: string; tag?: string }, shopEmail: string) {
  if (!pushReady() || !subscriptions.length) return { sent: 0, failed: 0 };
  configure(shopEmail);
  const gone: string[] = [];
  let sent = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, JSON.stringify(payload), { TTL: 60 * 60, urgency: "high", timeout: 10_000 });
        sent += 1;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(subscription.endpoint);
        else console.error("Push error:", status ?? (error instanceof Error ? error.message : error));
      }
    }),
  );
  await removePushSubscriptions(shopId, gone).catch((error) => console.error("Push cleanup error:", error));
  return { sent, failed: subscriptions.length - sent };
}
