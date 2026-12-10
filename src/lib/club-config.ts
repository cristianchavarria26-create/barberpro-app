// The customer club's settings and reward maths. Safe to import on the server and in the browser.
// The owner edits these from the admin panel; anything missing uses the defaults below.

export type ClubConfig = {
  enabled: boolean;
  kicker: string;
  headline1: string;
  headline2: string;
  subtitle: string;
  perk1: string;
  perk2: string;
  perk3: string;
  reward1Title: string;
  reward2Title: string;
  milestone1Visits: number;
  milestone2Visits: number;
  headerButton: string;
  joinButton: string;
  loginButton: string;
};

export const DEFAULT_CLUB: ClubConfig = {
  enabled: true,
  kicker: "MEMBRESÍA GRATUITA · CLUB DE CLIENTES",
  headline1: "ÚNETE AL CLUB Y",
  headline2: "OBTÉN BENEFICIOS.",
  subtitle: "Crea tu cuenta gratis con tu Gmail, guarda todas las veces que viniste y los cortes que te has hecho, y desbloquea premios a las 5 y a las 10 visitas.",
  perk1: "Doble premio en tu tarjeta digital: beneficio a las 5 visitas y premio mayor a las 10 visitas",
  perk2: "Historial completo de cada visita, qué corte te hiciste y con qué barbero",
  perk3: "Guarda tus preferencias de corte y vuelve a reservar tu estilo en un clic",
  reward1Title: "50% de descuento en tu corte",
  reward2Title: "Corte gratis a elección",
  milestone1Visits: 5,
  milestone2Visits: 10,
  headerButton: "ÚNETE AL CLUB",
  joinButton: "ÚNETE AL CLUB CON TU GMAIL",
  loginButton: "¿YA ERES SOCIO? INGRESA AQUÍ",
};

export const CLUB_TEXT_FIELDS: { key: Exclude<keyof ClubConfig, "enabled" | "milestone1Visits" | "milestone2Visits">; label: string; multiline?: boolean; max: number }[] = [
  { key: "kicker", label: "Frase pequeña", max: 120 },
  { key: "headline1", label: "Título, línea 1", max: 80 },
  { key: "headline2", label: "Título, línea 2 (en dorado)", max: 80 },
  { key: "subtitle", label: "Párrafo", multiline: true, max: 400 },
  { key: "perk1", label: "Beneficio 1", max: 200 },
  { key: "perk2", label: "Beneficio 2", max: 200 },
  { key: "perk3", label: "Beneficio 3", max: 200 },
  { key: "reward1Title", label: "Premio del primer nivel", max: 120 },
  { key: "reward2Title", label: "Premio mayor", max: 120 },
  { key: "headerButton", label: "Botón del encabezado", max: 40 },
  { key: "joinButton", label: "Botón para unirse", max: 60 },
  { key: "loginButton", label: "Enlace para socios", max: 60 },
];

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
};

/** The club settings to use: what the owner saved on top of the defaults, always valid. */
export function resolveClubConfig(saved: unknown): ClubConfig {
  const source = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  const config = { ...DEFAULT_CLUB };
  for (const field of CLUB_TEXT_FIELDS) {
    const value = source[field.key];
    if (typeof value === "string" && value.trim()) config[field.key] = value.replace(/\s+/g, " ").trim().slice(0, field.max);
  }
  config.enabled = source.enabled !== false;
  config.milestone2Visits = clampInt(source.milestone2Visits, 2, 30, DEFAULT_CLUB.milestone2Visits);
  config.milestone1Visits = clampInt(source.milestone1Visits, 1, config.milestone2Visits - 1, Math.min(DEFAULT_CLUB.milestone1Visits, config.milestone2Visits - 1));
  return config;
}

export type ClubCard = {
  visits: number;
  /** Stamps filled on the current card, from 0 to milestone2Visits. */
  stamps: number;
  tier1Available: number;
  tier2Available: number;
  /** Visits still missing for the next reward on this card, and which one it is. */
  toNext: number;
  nextTier: 1 | 2;
};

/**
 * Every `milestone2Visits` visits fill one card. Each card earns the first reward at `milestone1Visits`
 * and the big one when it is full; then a new card starts. Rewards already used are subtracted.
 */
export function computeCard(totalVisits: number, redeemed1: number, redeemed2: number, config: Pick<ClubConfig, "milestone1Visits" | "milestone2Visits">): ClubCard {
  const visits = Math.max(0, Math.floor(totalVisits));
  const m1 = config.milestone1Visits;
  const m2 = config.milestone2Visits;
  const fullCards = Math.floor(visits / m2);
  const position = visits % m2;
  const earned1 = fullCards + (position >= m1 ? 1 : 0);
  const tier1Available = Math.max(0, earned1 - Math.max(0, redeemed1));
  const tier2Available = Math.max(0, fullCards - Math.max(0, redeemed2));
  // A full card stays on screen until its big reward is used.
  const stamps = visits > 0 && position === 0 && tier2Available > 0 ? m2 : position;
  const nextTier: 1 | 2 = position < m1 ? 1 : 2;
  const toNext = (nextTier === 1 ? m1 : m2) - position;
  return { visits, stamps, tier1Available, tier2Available, toNext, nextTier };
}
