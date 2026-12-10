import type { Metadata } from "next";
import SuperApp from "./super-app";

export const metadata: Metadata = { title: "Administración BarberPro", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function SuperPage() {
  return <SuperApp />;
}
