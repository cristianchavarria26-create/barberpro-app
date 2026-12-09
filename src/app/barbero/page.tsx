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
  const templates = {
    confirm: site?.texts.waConfirm ?? "Hola {nombre}, te confirmo tu hora de {servicio} el {fecha} a las {hora} hrs.",
    remind: site?.texts.waRemind ?? "Hola {nombre}, te recuerdo tu hora del {fecha} a las {hora} hrs.",
    reschedule: site?.texts.waReschedule ?? "Hola {nombre}, necesito reprogramar tu hora del {fecha} a las {hora} hrs. ¿Qué otro día te acomoda?",
    address: site ? `${site.settings.address}, ${site.settings.commune}, ${site.settings.city}` : "",
  };
  const brand = site ? `${site.texts.brandName.replace(/\.$/, "")} ${site.texts.brandTagline}`.trim() : "";
  return (
    <>
      {site && <style dangerouslySetInnerHTML={{ __html: themeCss(site.theme) }} />}
      <BarberApp brand={brand} templates={templates} />
    </>
  );
}
