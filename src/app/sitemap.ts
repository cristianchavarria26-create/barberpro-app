import type { MetadataRoute } from "next";
import { ne } from "drizzle-orm";
import { db } from "@/db";
import { shops } from "@/db/schema";
import { siteUrl } from "@/lib/seo";
import { LEGAL_LINKS } from "@/lib/legal";

export const dynamic = "force-dynamic";

/** The platform's front page and every shop that is not suspended; panels and the API stay out. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = await siteUrl();
  const list = await db.select({ slug: shops.slug }).from(shops).where(ne(shops.planStatus, "suspended")).catch(() => []);
  return [{ url: `${base}/`, changeFrequency: "weekly", priority: 1 }, ...LEGAL_LINKS.map((link) => ({ url: `${base}${link.href}`, changeFrequency: "yearly" as const, priority: 0.3 })), ...list.map((shop) => ({ url: `${base}/${shop.slug}`, changeFrequency: "weekly" as const, priority: 0.8 }))];
}
