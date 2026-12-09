import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { loadSiteData } from "@/lib/data";
import { siteUrl } from "@/lib/seo";
import { resolveTheme } from "@/lib/theme";
import "./globals.css";

// Titles and descriptions come from the texts the owner edits in the panel, so the template carries no
// business name of its own. If the database cannot be reached, neutral words are used instead.
export async function generateMetadata(): Promise<Metadata> {
  const base = await siteUrl().catch(() => "http://localhost:3000");
  try {
    const { texts } = await loadSiteData();
    const brand = `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim();
    return {
      metadataBase: new URL(base),
      title: { default: texts.metaTitle, template: `%s | ${brand}` },
      description: texts.metaDescription,
      applicationName: brand,
      formatDetection: { telephone: false },
    };
  } catch {
    return { metadataBase: new URL(base), title: "Barbería | Reserva tu hora online", description: "Reserva tu hora online." };
  }
}

export async function generateViewport(): Promise<Viewport> {
  try {
    const { settings } = await loadSiteData();
    return { themeColor: resolveTheme(settings.theme).dark, width: "device-width", initialScale: 1 };
  } catch {
    return { themeColor: "#181915", width: "device-width", initialScale: 1 };
  }
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-CL">
      <body>{children}</body>
    </html>
  );
}
