import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { preload } from "react-dom";
import Link from "next/link";
import HomePage from "@/app/components/home-page";
import { LegalLinks } from "@/app/components/legal";
import { addDays, combinedSchedule, nextBookableDate, todayInChile } from "@/lib/booking";
import { brandOf, getBlocks, loadSiteData, publicBarbers, publicSettings } from "@/lib/data";
import { businessJsonLd, siteUrl } from "@/lib/seo";
import { isSuspended, loadShopBySlug } from "@/lib/shop";
import { FONT_FILES, resolveTheme, themeCss } from "@/lib/theme";
import { mpDepositMode } from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

// One barbershop's public page: /<slug>. The page, its metadata and viewport share one read per visit.
async function load(slug: string) {
  const shop = await loadShopBySlug(slug);
  if (!shop) return null;
  if (isSuspended(shop)) return { shop, site: null };
  return { shop, site: await loadSiteData(shop.id) };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const found = await load(slug);
  if (!found) return { title: "Barbería no encontrada | BarberPro", robots: { index: false } };
  if (!found.site) return { title: `${found.shop.name} | No disponible`, robots: { index: false } };
  const { texts, settings } = found.site;
  const base = await siteUrl();
  const brand = brandOf(texts);
  const image = new URL(settings.heroImage, base).toString();
  const url = `/${slug}`;
  return {
    title: { absolute: texts.metaTitle },
    description: texts.metaDescription,
    applicationName: brand,
    alternates: { canonical: url },
    openGraph: { type: "website", locale: "es_CL", url, siteName: brand, title: texts.metaTitle, description: texts.metaDescription, images: [{ url: image, width: 1600, height: 960, alt: brand }] },
    twitter: { card: "summary_large_image", title: texts.metaTitle, description: texts.metaDescription, images: [image] },
  };
}

export async function generateViewport({ params }: Params): Promise<Viewport> {
  const { slug } = await params;
  const found = await load(slug).catch(() => null);
  return { themeColor: found?.site ? resolveTheme(found.site.settings.theme).dark : "#181915", width: "device-width", initialScale: 1 };
}

export default async function ShopPage({ params }: Params) {
  const { slug } = await params;
  const found = await load(slug);
  if (!found) notFound();
  if (!found.site) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>{found.shop.name}</h1>
          <p>Esta barbería no está disponible por ahora. Vuelve a intentarlo más tarde o contáctala directamente.</p>
          <Link href="/" className="auth-back">IR A BARBERPRO</Link>
          <LegalLinks className="footer-legal auth-legal" />
        </div>
      </main>
    );
  }
  const site = found.site;
  const { settings, texts, theme, reviews, services, barbers, club, gallery, social, aiAdvisor } = site;
  const today = todayInChile();
  // Days when the whole shop is blocked are skipped when suggesting the first date to reserve.
  const closures = (await getBlocks(found.shop.id, today, addDays(today, 60))).filter((block) => block.barberId === null && !block.startTime);
  const shopClosed = (date: string) => closures.some((block) => block.startDate <= date && date <= block.endDate);
  // The typefaces the owner chose start downloading with the page, before the stylesheet asks for them.
  for (const file of [...(FONT_FILES[theme.titleFont] ?? []), ...(FONT_FILES[theme.bodyFont] ?? [])]) {
    preload(file, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
  preload(settings.heroImage, { as: "image", fetchPriority: "high" });
  const mpDeposit = await mpDepositMode(found.shop.id);
  const jsonLd = businessJsonLd(site, `${await siteUrl()}/${slug}`);
  return (
    <>
      {/* The owner's colours, typefaces and shapes. Built only from validated colours and fixed lists. */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(theme) }} />
      {/* What Google shows about the business: name, address, hours, phone, prices and rating. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      {/* Account details and the owner's configuration are not published on the page. */}
      <HomePage
        slug={slug}
        settings={{ ...publicSettings(settings), mpDeposit }}
        texts={texts}
        theme={theme}
        reviews={reviews}
        services={services}
        barbers={publicBarbers(barbers)}
        club={club}
        gallery={gallery}
        social={social}
        aiAdvisor={aiAdvisor}
        initialDate={nextBookableDate(combinedSchedule(barbers, settings.schedule), shopClosed)}
        today={today}
      />
    </>
  );
}
