// Extra settings kept inside settings.club_config (next to the club keys): the photo gallery, social
// links and the owner's alerts. The database user cannot add columns, so no new column is needed.
// Safe to import in the browser, but `ownerAlerts` and `push` must never reach the public page.

/** A photo of the shop's work; `before` is an optional "antes" photo for a before/after comparison. */
export type GalleryItem = { url: string; caption: string; before?: string };
export type Social = { instagram: string; tiktok: string; facebook: string };
export type OwnerAlerts = { callmebotPhone: string; callmebotKey: string };
export type PushSubscriptionRecord = { endpoint: string; keys: { p256dh: string; auth: string }; createdAt: string };
/** The AI cut advisor on the public site: on/off and the address of the analysis service. */
export type AiAdvisor = { enabled: boolean; endpoint: string };
export const DEFAULT_AI_ENDPOINT = "https://evucdrymkahnkfkjmvnh.supabase.co/functions/v1/corte-ia";
/** The photo a service shows in the booking flow when it is picked, with a short caption ("Degradado a máquina"). Keyed by service id. */
export type ServicePhoto = { url: string; caption: string };
export type SiteConfig = { gallery: GalleryItem[]; social: Social; ownerAlerts: OwnerAlerts; push: PushSubscriptionRecord[]; aiAdvisor: AiAdvisor; servicePhotos: Record<string, ServicePhoto> };

/** Only https addresses are accepted for the analysis service; anything else falls back to the default. */
export function resolveAiAdvisor(value: unknown): AiAdvisor {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  let endpoint = DEFAULT_AI_ENDPOINT;
  if (typeof source.endpoint === "string" && source.endpoint.trim()) {
    try {
      const url = new URL(source.endpoint.trim());
      if (url.protocol === "https:") endpoint = url.toString();
    } catch {
      // keep the default
    }
  }
  return { enabled: source.enabled !== false, endpoint };
}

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
    const before = str((raw as GalleryItem)?.before, 255);
    items.push({ url, caption: str((raw as GalleryItem)?.caption, 80), ...(before && (UPLOADED.test(before) || BUNDLED.test(before)) && before !== url ? { before } : {}) });
    if (items.length >= GALLERY_MAX) break;
  }
  return items;
}

export function cleanServicePhotos(value: unknown): Record<string, ServicePhoto> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, ServicePhoto> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{1,9}$/.test(key) || !raw || typeof raw !== "object") continue;
    const url = str((raw as ServicePhoto).url, 255);
    if (!(UPLOADED.test(url) || BUNDLED.test(url))) continue;
    result[key] = { url, caption: str((raw as ServicePhoto).caption, 60) };
  }
  return result;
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
    aiAdvisor: resolveAiAdvisor(source.aiAdvisor),
    servicePhotos: cleanServicePhotos(source.servicePhotos),
  };
}
