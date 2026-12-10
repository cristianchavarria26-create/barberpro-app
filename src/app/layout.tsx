import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { siteUrl } from "@/lib/seo";
import "./globals.css";

// Platform-wide defaults. Each shop's page (/<slug>) sets its own title, description and colours.
export async function generateMetadata(): Promise<Metadata> {
  const base = await siteUrl().catch(() => "http://localhost:3000");
  return {
    metadataBase: new URL(base),
    title: { default: "BarberPro", template: "%s | BarberPro" },
    description: "Página de reservas para barberías: reservas online, abonos, club de clientes y app para barberos.",
    applicationName: "BarberPro",
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = { themeColor: "#181915", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-CL">
      <body>{children}</body>
    </html>
  );
}
