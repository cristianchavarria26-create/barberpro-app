"use client";

import { useShopSlug } from "./shop-context";
import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Crown, Gift, LogOut, Mail, Phone, RotateCcw, Scissors, Sparkles, UserRound, X } from "lucide-react";
import { ClubStamps } from "@/app/components/club-section";
import { toClubView, type ClubView, type ClubVisit } from "@/app/components/club-types";
import { useDialog } from "@/app/components/use-dialog";
import { formatDate, formatPrice } from "@/lib/booking";
import type { ClubConfig } from "@/lib/club-config";
import { LegalNotice } from "@/app/components/legal";

export type ClubMode = "join" | "login" | "portal";
type Props = {
  config: ClubConfig;
  brand: string;
  view: ClubView | null;
  mode: ClubMode;
  /** Filled in when the customer comes from a reservation they just made. */
  prefill?: { email: string; name: string; phone: string };
  onClose: () => void;
  onChange: (view: ClubView | null) => void;
  onBook: (selection: { serviceId?: number; barberId?: number | "any" }) => void;
  /** Opens the AI cut advisor, when the owner has it switched on. */
  onAdvisor?: () => void;
};

async function clubPost(slug: string, payload: Record<string, unknown>) {
  const response = await fetch("/api/club", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, shop: slug }) }).catch(() => null);
  if (!response) return { ok: false as const, data: { error: "No hay conexión. Revisa tu internet e inténtalo de nuevo." } };
  const data = await response.json().catch(() => ({ error: `El servidor respondió con un error (código ${response.status}).` }));
  return { ok: response.ok, data };
}

function VisitList({ visits, upcoming }: { visits: ClubVisit[]; upcoming?: boolean }) {
  return (
    <ul className="club-cut-list">
      {visits.map((visit) => (
        <li key={visit.id} className={`club-cut-item ${upcoming ? "is-upcoming" : ""}`}>
          <span className="club-cut-icon"><Scissors size={16} aria-hidden="true" /></span>
          <div className="club-cut-main"><strong>{visit.service}</strong><span>{formatDate(visit.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {visit.time} hrs</span><small>Con {visit.barber}</small></div>
          <div className="club-cut-price"><strong>{formatPrice(visit.price)}</strong><span>{upcoming ? "Próxima" : "Visita"}</span></div>
        </li>
      ))}
    </ul>
  );
}

/** Sign up or log in with an emailed code, then the member's card, history and profile. */
export default function ClubModal({ config, brand, view, mode, prefill, onClose, onChange, onBook, onAdvisor }: Props) {
  const slug = useShopSlug();
  const [authMode, setAuthMode] = useState<"join" | "login">(mode === "login" ? "login" : "join");
  const [step, setStep] = useState<"form" | "code">("form");
  const [name, setName] = useState(prefill?.name ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [phone, setPhone] = useState(prefill?.phone ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [tab, setTab] = useState<"cuts" | "profile">("cuts");
  const [profile, setProfile] = useState({ name: view?.member.name ?? "", phone: view?.member.phone ?? "", preferredStyle: view?.member.preferredStyle ?? "" });
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialog(dialogRef, closeRef, onClose);

  async function requestCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    const result = await clubPost(slug, { action: "request", mode: authMode, email, name: authMode === "join" ? name : "" });
    setBusy(false);
    if (!result.ok) {
      if (result.data.needName) setAuthMode("join");
      setError(result.data.error || "No pudimos enviar el código.");
      return;
    }
    setStep("code");
    setCode("");
    setInfo(`Te enviamos un código de 6 números a ${email.trim().toLowerCase()}. Revisa también la carpeta de spam.`);
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await clubPost(slug, { action: "verify", email, code, name, phone });
    setBusy(false);
    const next = result.ok ? toClubView(result.data) : null;
    if (!next) {
      setError(result.data.error || "No pudimos verificar el código.");
      return;
    }
    setProfile({ name: next.member.name, phone: next.member.phone, preferredStyle: next.member.preferredStyle });
    onChange(next);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    const result = await clubPost(slug, { action: "profile", ...profile });
    setBusy(false);
    const next = result.ok ? toClubView(result.data) : null;
    if (!next) {
      if (result.data.expired) onChange(null);
      setError(result.data.error || "No pudimos guardar tus datos.");
      return;
    }
    onChange(next);
    setInfo("Listo, guardamos tus preferencias.");
  }

  async function logout() {
    setBusy(true);
    await clubPost(slug, { action: "logout" });
    setBusy(false);
    onChange(null);
    onClose();
  }

  const card = view?.card;
  const total = config.milestone2Visits;

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="booking-modal club-modal" role="dialog" aria-modal="true" aria-labelledby="club-modal-title" ref={dialogRef}>
        <div className="modal-topline"><span>{brand}</span><span>CLUB DE CLIENTES</span></div>
        <button className="modal-close" ref={closeRef} onClick={onClose} aria-label="Cerrar"><X size={20} /></button>

        {view && card ? (
          <div className="club-portal">
            <div className="club-member-card">
              <div className="club-card-top"><span className="club-badge-gold"><Crown size={12} aria-hidden="true" /> SOCIO DEL CLUB</span><span className="club-joined">DESDE {formatDate(view.member.since, { month: "short", year: "numeric" }).toUpperCase()}</span></div>
              <div className="club-card-identity"><h2 id="club-modal-title">{view.member.name}</h2><span>{view.member.email}</span></div>
              <div className="club-stats-row">
                <div><strong>{card.visits}</strong><small>{card.visits === 1 ? "VISITA" : "VISITAS"}</small></div>
                <div><strong>{card.toNext}</strong><small>PARA TU PRÓXIMO PREMIO</small></div>
                <div><strong>{card.tier1Available + card.tier2Available}</strong><small>PREMIOS DISPONIBLES</small></div>
              </div>
              <div className="club-stamps-section">
                <div className="club-stamps-header"><span>TU TARJETA</span><strong>{card.stamps} / {total}</strong></div>
                <ClubStamps total={total} filled={card.stamps} config={config} />
                <p className="club-stamps-caption">
                  {card.nextTier === 1
                    ? <>Te {card.toNext === 1 ? "falta 1 visita" : `faltan ${card.toNext} visitas`} para <strong>{config.reward1Title.toLowerCase()}</strong>.</>
                    : <>Te {card.toNext === 1 ? "falta 1 visita" : `faltan ${card.toNext} visitas`} para <strong>{config.reward2Title.toLowerCase()}</strong>.</>}
                </p>
              </div>
              {card.tier1Available > 0 && <div className="club-reward-ready"><Gift size={18} aria-hidden="true" /><div><strong>¡PREMIO DISPONIBLE{card.tier1Available > 1 ? ` ×${card.tier1Available}` : ""}!</strong><span>{config.reward1Title}. Avísale a tu barbero en tu próxima visita.</span></div></div>}
              {card.tier2Available > 0 && <div className="club-reward-ready"><Crown size={18} aria-hidden="true" /><div><strong>¡PREMIO MAYOR DISPONIBLE{card.tier2Available > 1 ? ` ×${card.tier2Available}` : ""}!</strong><span>{config.reward2Title}. Avísale a tu barbero en tu próxima visita.</span></div></div>}
            </div>

            <div className="club-quick-actions">
              {view.usual ? (
                <button type="button" className="button button-gold" onClick={() => onBook({ serviceId: view.usual?.serviceId, barberId: view.usual?.barberId })}>RESERVAR MI ESTILO DE SIEMPRE <RotateCcw size={16} /></button>
              ) : null}
              <button type="button" className="button button-dark" onClick={() => onBook({})}>NUEVA RESERVA <CalendarDays size={16} /></button>
            </div>
            {onAdvisor && <button type="button" className="club-advisor-link" onClick={onAdvisor}><Sparkles size={16} aria-hidden="true" /> <span><strong>¿Quieres probar algo nuevo?</strong> Pide 3 cortes sugeridos con IA según tu rostro.</span> <ArrowRight size={15} aria-hidden="true" /></button>}
            {view.usual && <p className="club-usual-note">Tu estilo de siempre: <strong>{view.usual.service}</strong>{view.usual.barber ? <> con <strong>{view.usual.barber}</strong></> : null}.</p>}

            <div className="club-portal-tabs" role="tablist" aria-label="Tu cuenta del club">
              <button type="button" role="tab" aria-selected={tab === "cuts"} className={tab === "cuts" ? "active" : ""} onClick={() => { setTab("cuts"); setError(""); setInfo(""); }}><Scissors size={14} /> MIS CORTES</button>
              <button type="button" role="tab" aria-selected={tab === "profile"} className={tab === "profile" ? "active" : ""} onClick={() => { setTab("profile"); setError(""); setInfo(""); }}><UserRound size={14} /> MI PERFIL</button>
            </div>

            {tab === "cuts" ? (
              <div className="club-cuts-panel" role="tabpanel">
                {view.member.preferredStyle && <div className="club-style-pill"><Sparkles size={16} aria-hidden="true" /><div><strong>TU ESTILO PREFERIDO</strong><span>{view.member.preferredStyle}</span></div></div>}
                {view.upcoming.length > 0 && <div className="club-history-group"><h3>PRÓXIMAS RESERVAS</h3><VisitList visits={view.upcoming} upcoming /></div>}
                <div className="club-history-group">
                  <h3>HISTORIAL DE VISITAS</h3>
                  {view.past.length ? <VisitList visits={view.past} /> : <p className="club-empty-history">Todavía no hay visitas en tu historial. Cada vez que reserves con tu cuenta (o con este mismo correo) y vengas, tu visita se suma a la tarjeta.</p>}
                </div>
              </div>
            ) : (
              <form className="club-profile-form" role="tabpanel" onSubmit={saveProfile}>
                <label className="club-input-label">NOMBRE<span className="club-input-box"><UserRound size={16} aria-hidden="true" /><input required minLength={2} maxLength={100} autoComplete="name" value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></span></label>
                <label className="club-input-label">TELÉFONO<span className="club-input-box"><Phone size={16} aria-hidden="true" /><input type="tel" maxLength={30} autoComplete="tel" placeholder="+56 9 1234 5678" value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></span></label>
                <label className="club-input-label">TU CORTE PREFERIDO<span className="club-input-box"><Scissors size={16} aria-hidden="true" /><input maxLength={240} placeholder="Ej: fade bajo, tijera arriba, barba perfilada" value={profile.preferredStyle} onChange={(event) => setProfile({ ...profile, preferredStyle: event.target.value })} /></span></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                {info && <p className="club-info-banner" role="status">{info}</p>}
                <div className="club-profile-actions">
                  <button type="button" className="club-logout-btn" disabled={busy} onClick={logout}><LogOut size={14} /> Cerrar sesión</button>
                  <button className="button button-dark" disabled={busy}>{busy ? "GUARDANDO..." : "GUARDAR"} <Check size={16} /></button>
                </div>
              </form>
            )}
            {tab === "cuts" && error && <p className="form-error" role="alert">{error}</p>}
          </div>
        ) : (
          <>
            <div className="modal-heading">
              <p className="eyebrow dark-eyebrow"><span /> {config.kicker}</p>
              <h2 id="club-modal-title">{step === "code" ? "REVISA TU CORREO." : authMode === "join" ? "ÚNETE AL CLUB." : "INGRESA AL CLUB."}</h2>
              <p>{step === "code" ? "Escribe el código que te enviamos para entrar. Sin contraseñas." : authMode === "join" ? "Gratis y en segundos: solo tu nombre y tu correo. Te enviaremos un código para entrar." : "Escribe el correo con el que te inscribiste y te enviaremos un código."}</p>
            </div>
            {step === "form" ? (
              <>
                {authMode === "join" && (
                  <>
                    <div className="club-rewards-dual">
                      <div className="club-reward-callout"><span className="club-reward-icon"><Gift size={18} aria-hidden="true" /></span><div><strong>A LAS {config.milestone1Visits} VISITAS</strong><span>{config.reward1Title}</span></div></div>
                      <div className="club-reward-callout"><span className="club-reward-icon"><Crown size={18} aria-hidden="true" /></span><div><strong>A LAS {total} VISITAS</strong><span>{config.reward2Title}</span></div></div>
                    </div>
                    <ul className="club-perks-list">{[config.perk1, config.perk2, config.perk3].filter(Boolean).map((perk) => <li key={perk}><Check size={14} aria-hidden="true" />{perk}</li>)}</ul>
                  </>
                )}
                <form className="club-auth-form" onSubmit={requestCode}>
                  {authMode === "join" && <label className="club-input-label">TU NOMBRE<span className="club-input-box"><UserRound size={16} aria-hidden="true" /><input required minLength={2} maxLength={100} autoComplete="name" placeholder="Nombre y apellido" value={name} onChange={(event) => setName(event.target.value)} /></span></label>}
                  <label className="club-input-label">TU CORREO<span className="club-input-box"><Mail size={16} aria-hidden="true" /><input required type="email" maxLength={160} autoComplete="email" inputMode="email" placeholder="tu@gmail.com" value={email} onChange={(event) => setEmail(event.target.value)} /></span></label>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <button className="button button-dark confirm-button" disabled={busy}>{busy ? "ENVIANDO CÓDIGO..." : "RECIBIR MI CÓDIGO"} <ArrowRight size={17} /></button>
                  <button type="button" className="club-resend-btn" onClick={() => { setAuthMode(authMode === "join" ? "login" : "join"); setError(""); }}>
                    {authMode === "join" ? "¿Ya eres socio? Ingresa aquí" : "¿Primera vez? Únete gratis"}
                  </button>
                  {authMode === "join" && <LegalNotice action="Al unirte al club" />}
                </form>
              </>
            ) : (
              <form className="club-auth-form" onSubmit={verify}>
                {info && <p className="club-info-banner" role="status">{info}</p>}
                <label className="club-input-label">CÓDIGO DE 6 NÚMEROS<span className="club-input-box"><input className="club-code-input" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="••••••" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus /></span></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button button-dark confirm-button" disabled={busy || code.length !== 6}>{busy ? "VERIFICANDO..." : "ENTRAR AL CLUB"} <ArrowRight size={17} /></button>
                <div className="club-code-actions">
                  <button type="button" className="club-resend-btn" disabled={busy} onClick={() => { setStep("form"); setError(""); setInfo(""); }}><ArrowLeft size={13} /> Cambiar correo</button>
                  <button type="button" className="club-resend-btn" disabled={busy} onClick={() => void requestCode()}><RotateCcw size={13} /> Reenviar código</button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
