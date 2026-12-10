import { headers } from "next/headers";
import { DAY_NAMES, type BarberItem, type ServiceItem, type SiteSettings } from "@/lib/booking";
import type { Social } from "@/lib/site-config";
import type { Texts } from "@/lib/texts";

/**
 * The site's own address, for canonical links, Open Graph images and the sitemap. SITE_URL (optional,
 * e.g. "https://www.mibarberia.cl") wins; otherwise it is read from the request, so the same code works
 * on any domain the template is installed on.
 */
export async function siteUrl() {
  const configured = process.env.SITE_URL?.trim();
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost:3000";
  const proto = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto.split(",")[0]}://${host.split(",")[0]}`;
}

const SCHEMA_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Site = { settings: SiteSettings; texts: Texts; services: ServiceItem[]; barbers: BarberItem[]; reviews: { rating: number }[]; social: Social };

/** schema.org data for Google: a hair salon with its address, hours, phone, prices and rating. */
export function businessJsonLd({ settings, texts, services, reviews, social }: Site, base: string) {
  const name = `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim();
  const prices = services.map((service) => service.price).filter((price) => price > 0);
  const hours = settings.schedule
    .map((day, index) => ({ day, index }))
    .filter(({ day }) => day?.open)
    .map(({ day, index }) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: `https://schema.org/${SCHEMA_DAYS[index]}`, opens: day.start, closes: day.end, name: DAY_NAMES[index] }));
  const sameAs = [social.instagram, social.tiktok, social.facebook].filter(Boolean);
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "HairSalon",
    "@id": `${base}/#negocio`,
    name,
    description: texts.metaDescription,
    url: `${base}/`,
    image: [new URL(settings.heroImage, base).toString(), new URL(settings.visitImage, base).toString()],
    telephone: settings.phone,
    email: settings.email,
    address: { "@type": "PostalAddress", streetAddress: settings.address, addressLocality: settings.commune, addressRegion: settings.city, addressCountry: "CL" },
    openingHoursSpecification: hours,
    currenciesAccepted: "CLP",
  };
  if (prices.length) data.priceRange = `$${Math.min(...prices).toLocaleString("es-CL")} - $${Math.max(...prices).toLocaleString("es-CL")}`;
  if (services.length) {
    data.hasOfferCatalog = {
      "@type": "OfferCatalog",
      name: "Servicios",
      itemListElement: services.map((service) => ({ "@type": "Offer", price: service.price, priceCurrency: "CLP", itemOffered: { "@type": "Service", name: service.name, description: service.description || undefined } })),
    };
  }
  if (reviews.length) {
    data.aggregateRating = { "@type": "AggregateRating", ratingValue: (reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length).toFixed(1), reviewCount: reviews.length, bestRating: 5, worstRating: 1 };
  }
  if (sameAs.length) data.sameAs = sameAs;
  return data;
}
