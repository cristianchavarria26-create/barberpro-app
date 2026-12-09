import type { Metadata, Viewport } from "next";
import AdminApp from "./admin-app";

export const metadata: Metadata = {
  title: "Administración",
  robots: { index: false, follow: false },
  manifest: "/admin/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Reservas", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#181915" };

export default function AdminPage() {
  return <AdminApp />;
}
