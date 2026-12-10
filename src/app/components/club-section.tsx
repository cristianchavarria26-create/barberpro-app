"use client";

import { ArrowRight, ArrowUpRight, Check, Crown, Gift } from "lucide-react";
import type { ClubConfig } from "@/lib/club-config";
import type { ClubView } from "@/app/components/club-types";

/** The loyalty card's stamps, numbered 1 to N, with the two reward stamps marked. */
export function ClubStamps({ total, filled, config }: { total: number; filled: number; config: Pick<ClubConfig, "milestone1Visits" | "reward1Title" | "reward2Title"> }) {
  return (
    <ol className="club-stamps-grid" style={{ gridTemplateColumns: `repeat(${Math.min(5, total)}, minmax(0, 1fr))` }} aria-label={`${filled} de ${total} visitas en tu tarjeta`}>
      {Array.from({ length: total }, (_, index) => {
        const n = index + 1;
        const tier1 = n === config.milestone1Visits;
        const goal = n === total;
        const done = n <= filled;
        const title = tier1 ? `${n} visitas: ${config.reward1Title}` : goal ? `${n} visitas: ${config.reward2Title}` : `Visita ${n}`;
        return (
          <li key={n} className={["club-stamp", done && "is-filled", tier1 && "is-tier1", goal && "is-goal"].filter(Boolean).join(" ")} title={title}>
            {goal ? <Crown size={12} aria-hidden="true" /> : tier1 ? <Gift size={12} aria-hidden="true" /> : done ? <Check size={12} strokeWidth={2.6} aria-hidden="true" /> : null}
            <span>{n}</span>
            <span className="sr-only">{done ? " (completada)" : ""}{tier1 || goal ? `, ${title}` : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}

type Props = {
  config: ClubConfig;
  brand: string;
  view: ClubView | null;
  onJoin: () => void;
  onLogin: () => void;
  onPortal: () => void;
};

/** The club band on the home page: what members get, and a preview of the digital card. */
export default function ClubSection({ config, brand, view, onJoin, onLogin, onPortal }: Props) {
  const total = config.milestone2Visits;
  const filled = view ? view.card.stamps : 0;
  const open = view ? onPortal : onJoin;
  const ready1 = Boolean(view && view.card.tier1Available > 0);
  const ready2 = Boolean(view && view.card.tier2Available > 0);
  const perks = [config.perk1, config.perk2, config.perk3].filter(Boolean);

  return (
    <section className="club-join-band" id="unete-al-club" aria-labelledby="club-title">
      <div className="shell club-join-grid">
        <div className="club-join-copy">
          <p className="section-kicker light-kicker"><span>✳</span> {config.kicker} <i /></p>
          <h2 id="club-title">{config.headline1 && <>{config.headline1}<br /></>}<em>{config.headline2}</em></h2>
          {config.subtitle && <p className="club-join-lead">{config.subtitle}</p>}
          {perks.length > 0 && <ul className="club-join-perks">{perks.map((perk) => <li key={perk}><span><Check size={14} aria-hidden="true" /></span>{perk}</li>)}</ul>}
          <div className="club-join-actions">
            {view ? (
              <button type="button" className="button button-gold" onClick={onPortal}>VER MI TARJETA DEL CLUB <ArrowUpRight size={17} /></button>
            ) : (
              <>
                <button type="button" className="button button-gold" onClick={onJoin}>{config.joinButton} <ArrowUpRight size={17} /></button>
                <button type="button" className="club-join-link" onClick={onLogin}>{config.loginButton} <ArrowRight size={15} /></button>
              </>
            )}
          </div>
        </div>
        <div
          className="club-showcase-card"
          role="button"
          tabIndex={0}
          onClick={open}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}
          aria-label={view ? "Abrir mi tarjeta del club" : "Inscribirse gratis en el club"}
        >
          <div className="club-showcase-top"><span><Crown size={15} aria-hidden="true" /> {brand.toUpperCase()}</span><small>MEMBRESÍA DIGITAL</small></div>
          <div className="club-showcase-member">
            <strong>{view ? view.member.name : "TU TARJETA DEL CLUB"}</strong>
            <span>{view ? `${view.card.visits} ${view.card.visits === 1 ? "visita" : "visitas"} · ${view.card.toNext} para tu próximo premio` : "Inscríbete con tu correo en segundos · 100% gratis"}</span>
          </div>
          <div className="club-showcase-stamps">
            <div className="club-showcase-stamps-head"><span>PROGRESO DE BENEFICIOS</span><strong>PREMIOS A LAS {config.milestone1Visits} Y {total} VISITAS</strong></div>
            <ClubStamps total={total} filled={filled} config={config} />
          </div>
          <div className="club-showcase-tiers">
            <div className={`club-tier-item ${ready1 ? "is-ready" : ""}`}><Gift size={15} aria-hidden="true" /><div><small>{ready1 ? "¡LISTO PARA CANJEAR!" : `A LAS ${config.milestone1Visits} VISITAS`}</small><strong>{config.reward1Title}</strong></div></div>
            <div className={`club-tier-item ${ready2 ? "is-ready" : ""}`}><Crown size={15} aria-hidden="true" /><div><small>{ready2 ? "¡LISTO PARA CANJEAR!" : `A LAS ${total} VISITAS`}</small><strong>{config.reward2Title}</strong></div></div>
          </div>
        </div>
      </div>
    </section>
  );
}
