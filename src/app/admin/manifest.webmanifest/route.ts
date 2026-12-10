
export const dynamic = "force-dynamic";

/** Lets the owner install the admin panel as an app on the phone or computer, named after the shop. */
export async function GET() {
  const name = "BarberPro · Panel";
  const dark = "#181915";
  const manifest = {
    id: "/admin",
    name,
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
