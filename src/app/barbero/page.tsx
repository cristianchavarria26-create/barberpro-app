import type { Metadata, Viewport } from "next";
import { loadSiteData } from "@/lib/data";
import { themeCss } from "@/lib/theme";
import BarberApp from "./barber-app";

export const metadata: Metadata = {
  title: "Portal de barberos",
  robots: { index: false, follow: false },
  manifest: "/barbero/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Barberos", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#181915", width: "device-width", initialScale: 1, viewportFit: "cover" };

export const dynamic = "force-dynamic";

export default async function BarberPage() {
  const site = await loadSiteData().catch(() => null);
  const brand = site ? `${site.texts.brandName.replace(/\.$/, "")} ${site.texts.brandTagline}`.trim() : "";
  return (
    <>
      {site && <style dangerouslySetInnerHTML={{ __html: themeCss(site.theme) }} />}
      <BarberApp brand={brand} />
    </>
  );
}
