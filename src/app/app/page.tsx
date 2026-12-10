import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Scissors, Store } from "lucide-react";

export const metadata: Metadata = { title: "BarberPro", robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: "#181915", width: "device-width", initialScale: 1, viewportFit: "cover" };

/**
 * The first screen of the BarberPro Android app (and of /app on the web): owner or barber. Inside the
 * app (?app=1) the choice keeps app mode, so the barber app sends its session to the shell for alerts.
 */
export default async function AppChooser({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const app = (await searchParams).app === "1";
  return (
    <main className="bp-auth chooser">
      <div className="bp-auth-card">
        <p className="bp-kicker">BarberPro</p>
        <h1>¿Cómo quieres entrar?</h1>
        <p className="bp-muted">Elige según tu rol en la barbería.</p>
        <div className="chooser-options">
          <Link href={app ? "/barbero?app=1" : "/barbero"} className="chooser-option">
            <Scissors size={26} aria-hidden="true" />
            <strong>Soy barbero</strong>
            <span>Mi agenda, mis clientes, mi horario y mi abono.</span>
          </Link>
          <Link href={app ? "/admin?app=1" : "/admin"} className="chooser-option">
            <Store size={26} aria-hidden="true" />
            <strong>Soy dueño</strong>
            <span>Mi barbería: equipo, servicios, página y avisos.</span>
          </Link>
        </div>
        <p className="bp-muted">¿Aún no tienes tu barbería en BarberPro? <Link href={app ? "/admin?crear=1&app=1" : "/admin?crear=1"}>Créala aquí</Link>.</p>
      </div>
    </main>
  );
}
