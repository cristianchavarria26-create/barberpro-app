import type { Metadata, Viewport } from "next";
import AdminApp from "./admin-app";

export const metadata: Metadata = {
  title: "Panel de tu barbería",
  robots: { index: false, follow: false },
  manifest: "/admin/manifest.webmanifest",
  appleWebApp: { capable: true, title: "BarberPro", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#181915" };

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  return <AdminApp brand="BarberPro" startWith={params.crear === "1" ? "signup" : "login"} />;
}
