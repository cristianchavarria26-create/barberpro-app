"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, Crown, Gift, Mail, Minus, Phone, Plus, RotateCcw, Scissors, Search, Sparkles } from "lucide-react";
import { adminCall, adminQuery } from "./api";
import type { PanelProps } from "./dashboard";
import { formatDate, formatPrice } from "@/lib/booking";
import { CLUB_TEXT_FIELDS, resolveClubConfig, type ClubCard, type ClubConfig } from "@/lib/club-config";

type Visit = { id: number; date: string; time: string; service: string; barber: string; price: number; upcoming: boolean };
type AdminMember = {
  id: number;
  name: string;
  email: string;
  phone: string;
  preferredStyle: string;
  barberNotes: string;
  bonusVisits: number;
  since: string;
  counted: number;
  card: ClubCard;
  rewardsRedeemed: number;
  tier2RewardsRedeemed: number;
  visits: Visit[];
};

function ConfigForm({ saved, run, pending }: PanelProps & { saved: unknown }) {
  const stored = resolveClubConfig(saved);
  const [form, setForm] = useState<ClubConfig>(stored);
  const unsaved = JSON.stringify(form) !== JSON.stringify(stored);
  const set = <Key extends keyof ClubConfig>(key: Key, value: ClubConfig[Key]) => setForm((current) => ({ ...current, [key]: value }));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(() => adminCall("saveClubConfig", { input: form }), "Club actualizado. Ya se ve en el sitio.");
  }

  return (
    <form aria-label="Configuración del club" onSubmit={submit}>
      <div className="admin-card club-status-toggle-card">
        <div>
          <h2>{form.enabled ? "El club está activo" : "El club está apagado"}</h2>
          <p className="admin-hint">{form.enabled ? "Tus clientes pueden unirse gratis con su correo, ver su tarjeta y su historial, y reservar su estilo de siempre." : "La sección del club y su botón no se muestran en el sitio. Los socios y sus visitas se conservan."}</p>
        </div>
        <button type="button" className={`admin-btn ${form.enabled ? "" : "primary"}`} disabled={pending} onClick={() => { const enabled = !form.enabled; set("enabled", enabled); run(() => adminCall("saveClubConfig", { input: { ...form, enabled } }), enabled ? "Club activado." : "Club apagado."); }}>
          {form.enabled ? "Apagar el club" : "Activar el club"}
        </button>
      </div>
      <div className="admin-card">
        <h2>Premios</h2>
        <div className="admin-grid grid-settings">
          <label className="admin-field">Primer premio: visitas
            <input type="number" required min={1} max={29} value={form.milestone1Visits} onChange={(event) => set("milestone1Visits", Number(event.target.value))} />
          </label>
          <label className="admin-field">Premio mayor: visitas
            <input type="number" required min={2} max={30} value={form.milestone2Visits} onChange={(event) => set("milestone2Visits", Number(event.target.value))} />
          </label>
          <span />
          <label className="admin-field">Primer premio<input required maxLength={120} value={form.reward1Title} onChange={(event) => set("reward1Title", event.target.value)} /></label>
          <label className="admin-field">Premio mayor<input required maxLength={120} value={form.reward2Title} onChange={(event) => set("reward2Title", event.target.value)} /></label>
        </div>
        <p className="admin-hint brand-hint">Cada tarjeta se llena con las visitas del premio mayor; al canjearlo empieza una nueva. Las visitas se cuentan solas con las reservas pasadas del socio (hechas con su cuenta o con su mismo correo) y puedes sumar o restar a mano.</p>
      </div>
      <div className="admin-card">
        <h2>Textos de la sección</h2>
        <div className="admin-grid grid-texts">
          {CLUB_TEXT_FIELDS.filter((field) => field.key !== "reward1Title" && field.key !== "reward2Title").map((field) => (
            <label className={`admin-field ${field.multiline ? "wide" : ""}`} key={field.key}>{field.label}
              {field.multiline
                ? <textarea maxLength={field.max} value={form[field.key]} onChange={(event) => set(field.key, event.target.value)} />
                : <input maxLength={field.max} value={form[field.key]} onChange={(event) => set(field.key, event.target.value)} />}
            </label>
          ))}
        </div>
      </div>
      <div className="texts-toolbar brand-save">
        <span className={`texts-status ${unsaved ? "dirty" : ""}`}>{unsaved ? "Cambios sin guardar" : "Todo guardado"}</span>
        <button className="admin-btn primary" disabled={pending || !unsaved}>Guardar club</button>
      </div>
    </form>
  );
}

function MemberCard({ member, config, busy, act }: { member: AdminMember; config: ClubConfig; busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string) => void }) {
  const [notes, setNotes] = useState(member.barberNotes);
  const [open, setOpen] = useState(false);
  const { card } = member;
  const past = member.visits.filter((visit) => !visit.upcoming);
  const next = member.visits.filter((visit) => visit.upcoming).at(-1);

  return (
    <article className="admin-card club-admin-card">
      <div className="club-admin-head">
        <div>
          <strong className="club-admin-name">{member.name}</strong>
          <p className="club-admin-meta">
            <a href={`mailto:${member.email}`}><Mail size={12} aria-hidden="true" /> {member.email}</a>
            {member.phone && <> · <a href={`tel:${member.phone.replace(/[^\d+]/g, "")}`}><Phone size={12} aria-hidden="true" /> {member.phone}</a></>}
            {" · "}Socio desde {formatDate(member.since, { day: "numeric", month: "short", year: "numeric" })}
          </p>
        </div>
        <div className="admin-foot-actions">
          <button type="button" className="admin-btn" disabled={busy} title="Restar una visita" aria-label={`Restar una visita a ${member.name}`} onClick={() => act("clubBonus", { id: member.id, delta: -1 }, "Visita restada.")}><Minus size={14} /></button>
          <button type="button" className="admin-btn" disabled={busy} onClick={() => act("clubBonus", { id: member.id, delta: 1 }, "Visita sumada.")}><Plus size={14} /> Sumar visita</button>
        </div>
      </div>
      <div className="club-admin-highlights">
        <span><Scissors size={13} aria-hidden="true" /> <b>{card.visits}</b> visitas ({member.counted} con reserva{member.bonusVisits ? `, ${member.bonusVisits > 0 ? "+" : ""}${member.bonusVisits} a mano` : ""})</span>
        <span>Tarjeta: <b>{card.stamps} / {config.milestone2Visits}</b></span>
        <span>Faltan <b>{card.toNext}</b> para {card.nextTier === 1 ? "el primer premio" : "el premio mayor"}</span>
        {next && <span>Próxima: <b>{formatDate(next.date, { weekday: "short", day: "numeric", month: "short" })} {next.time}</b></span>}
      </div>
      {member.preferredStyle && <p className="club-admin-style"><Sparkles size={13} aria-hidden="true" /> Estilo preferido: <b>{member.preferredStyle}</b></p>}
      <div className="club-admin-rewards">
        <div className={`club-admin-reward ${card.tier1Available ? "is-ready" : ""}`}>
          <Gift size={15} aria-hidden="true" />
          <div><small>{config.milestone1Visits} VISITAS · {card.tier1Available ? `${card.tier1Available} DISPONIBLE${card.tier1Available > 1 ? "S" : ""}` : "AÚN NO"}</small><span>{config.reward1Title}</span></div>
          <button type="button" className="admin-btn primary" disabled={busy || !card.tier1Available} onClick={() => act("clubRedeem", { id: member.id, tier: 1 }, "Premio canjeado.")}>Canjear</button>
          {member.rewardsRedeemed > 0 && <button type="button" className="admin-btn" disabled={busy} title="Deshacer el último canje" aria-label="Deshacer el último canje del primer premio" onClick={() => act("clubRedeem", { id: member.id, tier: 1, undo: true }, "Canje deshecho.")}><RotateCcw size={13} /></button>}
        </div>
        <div className={`club-admin-reward ${card.tier2Available ? "is-ready" : ""}`}>
          <Crown size={15} aria-hidden="true" />
          <div><small>{config.milestone2Visits} VISITAS · {card.tier2Available ? `${card.tier2Available} DISPONIBLE${card.tier2Available > 1 ? "S" : ""}` : "AÚN NO"}</small><span>{config.reward2Title}</span></div>
          <button type="button" className="admin-btn primary" disabled={busy || !card.tier2Available} onClick={() => act("clubRedeem", { id: member.id, tier: 2 }, "Premio mayor canjeado. Empieza una tarjeta nueva.")}>Canjear</button>
          {member.tier2RewardsRedeemed > 0 && <button type="button" className="admin-btn" disabled={busy} title="Deshacer el último canje" aria-label="Deshacer el último canje del premio mayor" onClick={() => act("clubRedeem", { id: member.id, tier: 2, undo: true }, "Canje deshecho.")}><RotateCcw size={13} /></button>}
        </div>
      </div>
      <form className="club-admin-notes" onSubmit={(event) => { event.preventDefault(); act("clubNotes", { id: member.id, notes }, "Notas guardadas."); }}>
        <input aria-label={`Notas del barbero sobre ${member.name}`} maxLength={1000} placeholder="Notas privadas del barbero: medidas, preferencias, alergias…" value={notes} onChange={(event) => setNotes(event.target.value)} />
        <button className="admin-btn" disabled={busy || notes === member.barberNotes}>Guardar nota</button>
      </form>
      {member.visits.length > 0 && (
        <>
          <button type="button" className="club-admin-cuts-toggle admin-btn" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Historial ({past.length} {past.length === 1 ? "visita" : "visitas"})</button>
          {open && (
            <ul className="club-admin-cut-list">
              {member.visits.map((visit) => (
                <li key={visit.id}><span>{formatDate(visit.date, { day: "numeric", month: "short", year: "numeric" })} · {visit.time}{visit.upcoming ? " (próxima)" : ""}</span><span>{visit.service} con {visit.barber}</span><b>{formatPrice(visit.price)}</b></li>
              ))}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

/** The customer club: its settings, and every member with their card, rewards and notes. */
export default function ClubPanel({ saved, run, pending, onError }: PanelProps & { saved: unknown; onError: (text: string) => void }) {
  const config = resolveClubConfig(saved);
  const [members, setMembers] = useState<AdminMember[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"members" | "settings">("members");

  const load = useCallback(async () => {
    const result = await adminQuery<{ members: AdminMember[] }>("clubMembers");
    if (result.ok) setMembers(result.data.members);
    else onError(result.error);
  }, [onError]);

  useEffect(() => {
    let active = true;
    adminQuery<{ members: AdminMember[] }>("clubMembers").then((result) => {
      if (!active) return;
      if (result.ok) setMembers(result.data.members);
      else onError(result.error);
    });
    return () => { active = false; };
  }, [onError]);

  async function act(action: string, payload: Record<string, unknown>, success: string) {
    setBusy(true);
    const result = await adminCall(action, payload);
    if (result.ok) {
      await load();
      run(async () => ({ ok: true }), success);
    } else {
      onError(result.error);
    }
    setBusy(false);
  }

  const needle = query.trim().toLowerCase();
  const list = (members ?? []).filter((member) => !needle || `${member.name} ${member.email} ${member.phone}`.toLowerCase().includes(needle));
  const ready = (members ?? []).filter((member) => member.card.tier1Available + member.card.tier2Available > 0).length;

  return (
    <>
      <div className="resv-toolbar">
        <div className="resv-switch">
          <button type="button" className={view === "members" ? "active" : ""} onClick={() => setView("members")}>Socios{members ? ` (${members.length})` : ""}</button>
          <button type="button" className={view === "settings" ? "active" : ""} onClick={() => setView("settings")}>Premios y textos</button>
        </div>
        {view === "members" && <label className="club-search"><Search size={14} aria-hidden="true" /><input type="search" className="resv-filter" placeholder="Buscar por nombre, correo o teléfono" aria-label="Buscar socio" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
      </div>
      {view === "settings" ? (
        <ConfigForm saved={saved} run={run} pending={pending} />
      ) : (
        <>
          {!config.enabled && <p className="admin-warning">El club está apagado: no se muestra en el sitio. Actívalo en Premios y textos.</p>}
          {ready > 0 && <p className="admin-warning">{ready === 1 ? "1 socio tiene un premio disponible." : `${ready} socios tienen premios disponibles.`} Canjéalo cuando lo use en su visita.</p>}
          {members === null ? <p className="admin-empty">Cargando socios…</p> : list.length === 0 ? (
            <p className="admin-empty">{members.length === 0 ? "Todavía no hay socios. Tus clientes se unen gratis desde el sitio, con el botón “Únete al club”." : "Ningún socio coincide con la búsqueda."}</p>
          ) : (
            list.map((member) => <MemberCard key={`${member.id}-${member.barberNotes}`} member={member} config={config} busy={busy || pending} act={act} />)
          )}
        </>
      )}
    </>
  );
}
