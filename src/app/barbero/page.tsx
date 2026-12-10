import type { Metadata, Viewport } from "next";
import BarberApp from "./barber-app";

export const metadata: Metadata = {
  title: "App de barberos",
  robots: { index: false, follow: false },
  manifest: "/barbero/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Barberos", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#181915", width: "device-width", initialScale: 1, viewportFit: "cover" };

export const dynamic = "force-dynamic";

// One app for every barber on the platform: the shop (its name, WhatsApp messages and deposit) comes
// with the barber's session, never from the address.
export default function BarberPage() {
  return <BarberApp />;
}
