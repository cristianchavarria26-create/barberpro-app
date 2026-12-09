import type { Metadata } from "next";
import { preload } from "react-dom";
import HomePage from "@/app/components/home-page";
import { addDays, combinedSchedule, nextBookableDate, todayInChile } from "@/lib/booking";
import { getBlocks, loadSiteData, publicBarbers, publicSettings } from "@/lib/data";
import { businessJsonLd, siteUrl } from "@/lib/seo";
import { FONT_FILES, themeCss } from "@/lib/theme";

export const dynamic = "force-dynamic";

// The page, the layout and the browser-tab title share one database read per visit.
const loadSite = loadSiteData;

export async function generateMetadata(): Promise<Metadata> {
  const { texts, settings } = await loadSite();
  const base = await siteUrl();
  const brand = `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim();
  const image = new URL(settings.heroImage, base).toString();
  return {
    title: { absolute: texts.metaTitle },
    description: texts.metaDescription,
    alternates: { canonical: "/" },
    openGraph: { type: "website", locale: "es_CL", url: "/", siteName: brand, title: texts.metaTitle, description: texts.metaDescription, images: [{ url: image, width: 1600, height: 960, alt: brand }] },
    twitter: { card: "summary_large_image", title: texts.metaTitle, description: texts.metaDescription, images: [image] },
  };
}

export default async function Page() {
  const site = await loadSite();
  const { settings, texts, theme, reviews, services, barbers, club, gallery, social, aiAdvisor } = site;
  const today = todayInChile();
  // Days when the whole shop is blocked are skipped when suggesting the first date to reserve.
  const closures = (await getBlocks(today, addDays(today, 60))).filter((block) => block.barberId === null && !block.startTime);
  const shopClosed = (date: string) => closures.some((block) => block.startDate <= date && date <= block.endDate);
  // The typefaces the owner chose start downloading with the page, before the stylesheet asks for them.
  for (const file of [...(FONT_FILES[theme.titleFont] ?? []), ...(FONT_FILES[theme.bodyFont] ?? [])]) {
    preload(file, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
  preload(settings.heroImage, { as: "image", fetchPriority: "high" });
  const jsonLd = businessJsonLd(site, await siteUrl());
  return (
    <>
      {/* The owner's colours, typefaces and shapes. Built only from validated colours and fixed lists. */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(theme) }} />
      {/* What Google shows about the business: name, address, hours, phone, prices and rating. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      {/* Account details and the owner's configuration are not published on the page. */}
      <HomePage
        settings={publicSettings(settings)}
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
