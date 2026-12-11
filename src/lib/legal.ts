// Who is behind the platform, as the legal pages and notices name it. Change it HERE only: the four legal
// pages, the footers and the "Al reservar aceptas..." notices all read from this one constant, so a new
// brand name or contact email is a one-line change. Safe to import in the browser (no secrets).

export const LEGAL = {
  /** The product's public name. It may change when the final brand is chosen. */
  productName: "BarberPro",
  /** The natural person responsible for the platform and for the data it processes. */
  ownerName: "Cristian Daniel Chavarria Seguel",
  /** Where every request goes: rights over personal data, cancellations, refunds, retracto, questions. */
  contactEmail: "cristian.chavarria26@gmail.com",
  /** City and region only: no street address and no RUT are published. */
  city: "Los Ángeles, Región del Biobío, Chile",
  /** Courts that hear disputes (Términos y Condiciones). */
  courts: "Los Ángeles",
  lastUpdated: "10 de diciembre de 2026",
} as const;

/** The four legal pages, in the order the footers list them. */
export const LEGAL_LINKS = [
  { href: "/terminos-y-condiciones", label: "Términos y condiciones" },
  { href: "/politica-de-privacidad", label: "Política de privacidad" },
  { href: "/politica-de-cookies", label: "Política de cookies" },
  { href: "/devoluciones", label: "Devoluciones y retracto" },
] as const;

/** Paths that can never be a barbershop's /<slug>, because the legal pages live there. */
export const LEGAL_SLUGS = LEGAL_LINKS.map((link) => link.href.slice(1));
