import type { Metadata, Viewport } from "next";
import AdminApp from "./admin-app";
import { loadSiteData } from "@/lib/data";

export const metadata: Metadata = {
  title: "Administración",
  robots: { index: false, follow: false },
  manifest: "/admin/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Reservas", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#181915" };

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  // The shop's name on the sign-in screen; neutral words if the database cannot be reached.
  const brand = await loadSiteData()
    .then(({ texts }) => `${texts.brandName.replace(/\.$/, "")} ${texts.brandTagline}`.trim())
    .catch(() => "");
  return <AdminApp brand={brand} />;
}
