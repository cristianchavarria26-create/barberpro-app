import type { ReactNode } from "react";
import Link from "next/link";
import { LEGAL, LEGAL_LINKS } from "@/lib/legal";

// The platform's legal pages and the links to them. Server-safe and client-safe: no hooks, no data.

/** The four legal links, for any footer. `className` lets each footer keep its own look. */
export function LegalLinks({ className = "legal-links" }: { className?: string }) {
  return (
    <nav className={className} aria-label="Información legal">
      {LEGAL_LINKS.map((link) => (
        <Link key={link.href} href={link.href}>{link.label}</Link>
      ))}
    </nav>
  );
}

/** "Al reservar aceptas los Términos y la Política de privacidad", with links that open in a new tab so a form is never lost. */
export function LegalNotice({ action, className = "legal-notice", refunds = false }: { action: string; className?: string; refunds?: boolean }) {
  return (
    <p className={className}>
      {action} aceptas los{" "}
      <Link href="/terminos-y-condiciones" target="_blank" rel="noopener">Términos</Link>
      {refunds ? ", la " : " y la "}
      <Link href="/politica-de-privacidad" target="_blank" rel="noopener">Política de privacidad</Link>
      {refunds && (
        <>
          {" "}y la <Link href="/devoluciones" target="_blank" rel="noopener">Política de devoluciones</Link> (incluye tu derecho a retracto)
        </>
      )}
      .
    </p>
  );
}

/** "BarberPro" → BARBER + gold PRO, like the landing's logo. A name without a second capital stays one colour. */
export function ProductLogo() {
  const name = LEGAL.productName;
  const cut = name.slice(1).search(/[A-ZÁÉÍÓÚÑ]/) + 1;
  if (cut <= 0) return <strong className="lp-logo">{name.toUpperCase()}</strong>;
  return (
    <strong className="lp-logo">
      {name.slice(0, cut).toUpperCase()}
      <span>{name.slice(cut).toUpperCase()}</span>
    </strong>
  );
}

/** The frame of every legal page: the platform's header, the document and the footer with the other pages. */
export function LegalPage({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="lp lg">
      <header className="lp-top">
        <Link href="/" className="lg-home" aria-label={`Ir a ${LEGAL.productName}`}><ProductLogo /></Link>
        <nav>
          <Link href="/admin" className="lp-link">Ingresar</Link>
          <Link href="/admin?crear=1" className="lp-btn small">Crea tu barbería</Link>
        </nav>
      </header>
      <article className="lg-doc">
        <p className="lp-kicker">INFORMACIÓN LEGAL</p>
        <h1>{title}</h1>
        <p className="lg-updated">Última actualización: {LEGAL.lastUpdated}</p>
        {intro && <div className="lg-intro">{intro}</div>}
        {children}
        <aside className="lg-contact">
          <strong>¿Dudas o solicitudes?</strong>
          <span>Escríbenos a <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>. Responsable: {LEGAL.ownerName}, {LEGAL.city}.</span>
        </aside>
      </article>
      <footer className="lp-foot">
        <LegalLinks className="lp-legal" />
        <span>© {new Date().getFullYear()} {LEGAL.productName} · Hecho en Chile</span>
      </footer>
    </main>
  );
}

/** A numbered section of a legal document, with an anchor so a notice can link straight to it. */
export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="lg-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export const Mail = () => <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>;
