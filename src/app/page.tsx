import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BellRing, CalendarCheck, Crown, Palette, Smartphone, Users } from "lucide-react";
import { LegalLinks } from "@/app/components/legal";
import { LEGAL } from "@/lib/legal";
import "./landing.css";

export const metadata: Metadata = {
  title: { absolute: "BarberPro | Crea la página de reservas de tu barbería" },
  description: "Tu barbería con página propia, reservas online, abonos, club de clientes y una app para cada barbero. Créala en minutos.",
  alternates: { canonical: "/" },
};

const FEATURES = [
  { icon: CalendarCheck, title: "Reservas online 24/7", text: "Tus clientes eligen servicio, barbero y hora desde tu página. Sin choques de horario." },
  { icon: Smartphone, title: "App para cada barbero", text: "Cada barbero ve su agenda, sus clientes y sus abonos, y maneja su propio horario." },
  { icon: BellRing, title: "Avisos al instante", text: "Te enteras de cada reserva nueva en el panel, en el celular o por WhatsApp." },
  { icon: Crown, title: "Club de clientes", text: "Tarjeta de visitas con premios para que vuelvan siempre." },
  { icon: Palette, title: "Tu marca, tus colores", text: "Cambia textos, fotos, colores y logo sin saber programar." },
  { icon: Users, title: "Todo tu equipo", text: "Agrega a tus barberos con su correo. Cada uno entra con su propia cuenta." },
];

/** The platform's own front page: what BarberPro is, and the two ways in. */
export default function Landing() {
  return (
    <main className="lp">
      <header className="lp-top">
        <strong className="lp-logo">BARBER<span>PRO</span></strong>
        <nav>
          <Link href="/admin" className="lp-link">Ingresar</Link>
          <Link href="/admin?crear=1" className="lp-btn small">Crea tu barbería</Link>
        </nav>
      </header>
      <section className="lp-hero">
        <div className="lp-hero-text">
          <p className="lp-kicker">PARA BARBERÍAS DE CHILE</p>
          <h1>Tu barbería con página propia y reservas online.</h1>
          <p>Crea tu página en minutos: servicios, precios, equipo, horarios y abonos. Tus barberos manejan su agenda desde la app, y tú ves todo el local en un panel.</p>
          <div className="lp-actions">
            <Link href="/admin?crear=1" className="lp-btn">Crea tu barbería</Link>
            <Link href="/admin" className="lp-btn ghost">Ingresar</Link>
          </div>
          <p className="lp-small">¿Eres barbero? Entra a tu agenda en <Link href="/barbero">/barbero</Link> o con la app BarberPro.</p>
        </div>
        <div className="lp-hero-photo">
          <Image src="/images/barber-hero.jpg" alt="Barbero trabajando" width={900} height={1100} priority sizes="(max-width: 800px) 100vw, 45vw" />
        </div>
      </section>
      <section className="lp-features" aria-label="Qué incluye">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <article key={title}>
            <Icon size={22} aria-hidden="true" />
            <h2>{title}</h2>
            <p>{text}</p>
          </article>
        ))}
      </section>
      <section className="lp-steps">
        <h2>Así de simple</h2>
        <ol>
          <li><strong>Crea tu cuenta</strong><span>Tu nombre, el de tu barbería y tu correo. Te enviamos un código para confirmarlo.</span></li>
          <li><strong>Arma tu página</strong><span>Servicios, fotos, horario y equipo desde tu panel. Tu página queda en barberpro/tu-barberia.</span></li>
          <li><strong>Comparte el link</strong><span>En Instagram, WhatsApp o Google. Las reservas llegan solas.</span></li>
        </ol>
        <Link href="/admin?crear=1" className="lp-btn">Empezar ahora</Link>
      </section>
      <footer className="lp-foot">
        <LegalLinks className="lp-legal" />
        <span>© {new Date().getFullYear()} {LEGAL.productName} · Hecho en Chile</span>
      </footer>
    </main>
  );
}
