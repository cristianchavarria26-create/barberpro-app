import { getSiteData } from "@/lib/data";
import { resolveTheme } from "@/lib/theme";

export const dynamic = "force-dynamic";

/** Lets the owner install the admin panel as an app on the phone or computer, named after the shop. */
export async function GET() {
  let name = "Panel de reservas";
  let dark = "#181915";
  try {
    const { texts, settings } = await getSiteData();
    name = `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim() || name;
    dark = resolveTheme(settings.theme).dark;
  } catch {
    // The panel still installs with neutral words if the database cannot be reached.
  }
  const manifest = {
    id: "/admin",
    name: `${name} · Administración`,
    short_name: "Reservas",
    description: "Reservas, clientes del club y avisos de tu barbería.",
    lang: "es-CL",
    start_url: "/admin",
    scope: "/admin",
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
