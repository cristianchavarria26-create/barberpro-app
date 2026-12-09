// Extra settings kept inside settings.club_config (next to the club keys): the photo gallery, social
// links and the owner's alerts. The database user cannot add columns, so no new column is needed.
// Safe to import in the browser, but `ownerAlerts` and `push` must never reach the public page.

export type GalleryItem = { url: string; caption: string };
export type Social = { instagram: string; tiktok: string; facebook: string };
export type OwnerAlerts = { callmebotPhone: string; callmebotKey: string };
export type PushSubscriptionRecord = { endpoint: string; keys: { p256dh: string; auth: string }; createdAt: string };
export type SiteConfig = { gallery: GalleryItem[]; social: Social; ownerAlerts: OwnerAlerts; push: PushSubscriptionRecord[] };

export const GALLERY_MAX = 24;
const UPLOADED = /^\/api\/images\/\d+$/;
const BUNDLED = /^\/images\/[\w.-]+$/;

const str = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A full https address to a profile, or empty. Anything else (javascript:, http:, garbage) is dropped. */
export function cleanUrl(value: unknown) {
  const text = str(value, 300);
  if (!text) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" && url.hostname.includes(".") ? url.toString() : "";
  } catch {
    return "";
  }
}

export function cleanGallery(value: unknown): GalleryItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: GalleryItem[] = [];
  for (const raw of value) {
    const url = str((raw as GalleryItem)?.url, 255);
    if (!(UPLOADED.test(url) || BUNDLED.test(url)) || seen.has(url)) continue;
    seen.add(url);
    items.push({ url, caption: str((raw as GalleryItem)?.caption, 80) });
    if (items.length >= GALLERY_MAX) break;
  }
  return items;
}

export function resolveSiteConfig(saved: unknown): SiteConfig {
  const source = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  const social = (source.social && typeof source.social === "object" ? source.social : {}) as Record<string, unknown>;
  const alerts = (source.ownerAlerts && typeof source.ownerAlerts === "object" ? source.ownerAlerts : {}) as Record<string, unknown>;
  const push = Array.isArray(source.push)
    ? (source.push as PushSubscriptionRecord[]).filter((item) => item && typeof item.endpoint === "string" && item.endpoint.startsWith("https://") && typeof item.keys?.p256dh === "string" && typeof item.keys?.auth === "string")
    : [];
  return {
    gallery: cleanGallery(source.gallery),
    social: { instagram: cleanUrl(social.instagram), tiktok: cleanUrl(social.tiktok), facebook: cleanUrl(social.facebook) },
    ownerAlerts: { callmebotPhone: str(alerts.callmebotPhone, 30), callmebotKey: str(alerts.callmebotKey, 80) },
    push,
  };
}
