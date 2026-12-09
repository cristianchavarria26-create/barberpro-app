import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** The public site is a single page; the panel and the API stay out of search engines. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [{ url: `${await siteUrl()}/`, changeFrequency: "weekly", priority: 1 }];
}
