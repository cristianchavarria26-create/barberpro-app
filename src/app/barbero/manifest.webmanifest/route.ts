
export const dynamic = "force-dynamic";

/** Lets each barber install their portal as an app on the phone or computer, named after the shop. */
export async function GET() {
  const name = "BarberPro · Barberos";
  const dark = "#181915";
  const manifest = {
    id: "/barbero",
    name,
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
