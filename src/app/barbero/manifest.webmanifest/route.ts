import { getSiteData } from "@/lib/data";
import { resolveTheme } from "@/lib/theme";

export const dynamic = "force-dynamic";

/** Lets each barber install their portal as an app on the phone or computer, named after the shop. */
export async function GET() {
  let name = "Portal de barberos";
  let dark = "#181915";
  try {
    const { texts, settings } = await getSiteData();
    name = `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim() || name;
    dark = resolveTheme(settings.theme).dark;
  } catch {
    // The portal still installs with neutral words if the database cannot be reached.
  }
  const manifest = {
    id: "/barbero",
    name: `${name} · Barberos`,
    short_name: "Barberos",
    description: "Tu agenda, tus horarios y avisos de reservas nuevas.",
    lang: "es-CL",
    start_url: "/barbero",
    scope: "/barbero",
    display: "standalone",
    orientation: "portrait",
    background_color: dark,
    theme_color: dark,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" } });
}
