"use client";

import { useEffect, useState } from "react";
import { CreditCard, RefreshCw } from "lucide-react";
import { adminCall, adminQuery } from "./api";
import type { Run } from "./dashboard";
import { formatCLP, type Plan } from "@/lib/plans";
import { LegalNotice } from "@/app/components/legal";

export type Billing = {
  status: string;
  manual: boolean;
  plan: string | null;
  trialEndsAt: string | null;
  trialDaysLeft: number;
  paidUntil: string | null;
  nextChargeAt: string | null;
  mp: { status: string | null; plan: string | null; payerEmail: string | null; cancelledAt: string | null } | null;
  lastPayment: { amount: number; status: string; paidAt: string; source: string; plan: string | null } | null;
  paymentsReady: boolean;
  plans: Plan[];
};

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Santiago" }) : "—");
const planLabel = (plans: Plan[], id: string | null) => plans.find((plan) => plan.id === id)?.label ?? null;
const MP_STATUS: Record<string, string> = { pending: "esperando que agregues tu tarjeta", authorized: "activa, cobro automático", paused: "pausada", cancelled: "cancelada" };

/** One line about where the shop stands, for the bar at the top of the panel. */
export function billingLine(billing: Billing) {
  if (billing.status === "suspended") return "Tu barbería está suspendida: tu página muestra “no disponible” y no recibe reservas. Elige un plan para reactivarla.";
  if (billing.status === "trial") return billing.trialDaysLeft > 0 ? `Prueba gratis: te ${billing.trialDaysLeft === 1 ? "queda 1 día" : `quedan ${billing.trialDaysLeft} días`} (hasta el ${day(billing.trialEndsAt)}).` : "Tu prueba gratis terminó.";
  if (billing.manual && !billing.paidUntil) return "Plan activo.";
  return billing.paidUntil ? `Plan activo hasta el ${day(billing.paidUntil)}.` : "Plan activo.";
}

/** "Plan y pago": status, days left / next charge and the three plans, paid by card with Mercado Pago. */
export default function BillingPanel({ billing, email, run, pending, onReload, onError }: { billing: Billing; email: string; run: Run; pending: boolean; onReload: () => void; onError: (text: string) => void }) {
  const [payer, setPayer] = useState(billing.mp?.payerEmail || email);
  const [busy, setBusy] = useState("");
  // Back from Mercado Pago (/admin?pago=mp): ask for the subscription's status every 10 s for up to 3 minutes.
  // Previews never receive Mercado Pago's notifications, so this is how the panel finds out there.
  const [waiting, setWaiting] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("pago"));
  const [polls, setPolls] = useState(0);
  const subscribed = billing.mp?.status === "authorized";
  const waitingForCard = billing.mp?.status === "pending";
  const polling = waiting && !(subscribed && billing.lastPayment?.status === "approved") && polls < 18;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("pago")) return;
    params.delete("pago");
    params.delete("preapproval_id");
    window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
  }, []);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setTimeout(async () => {
      await adminQuery("billingRefresh");
      setPolls((count) => count + 1);
      onReload();
    }, polls === 0 ? 1500 : 10_000);
    return () => window.clearTimeout(timer);
  }, [polling, polls, onReload]);

  async function choose(plan: Plan) {
    setBusy(plan.id);
    const answer = await adminQuery<{ url: string }>("billingCheckout", { plan: plan.id, payerEmail: payer });
    if (!answer.ok || !answer.data.url) {
      setBusy("");
      onError(answer.ok ? "Mercado Pago no entregó el enlace de pago." : answer.error);
      return;
    }
    // Inside the Android app the panel is framed: Mercado Pago's checkout opens on its own.
    if (window.self !== window.top) {
      window.open(answer.data.url, "_blank", "noopener");
      setBusy("");
      setPolls(0);
      setWaiting(true);
    } else {
      window.location.assign(answer.data.url);
    }
  }

  const current = planLabel(billing.plans, billing.plan);
  return (
    <>
      <section className={`admin-card billing-status ${billing.status}`}>
        <h2><CreditCard size={18} /> Tu plan</h2>
        <p className="billing-line">{billingLine(billing)}</p>
        <dl className="billing-facts">
          <div><dt>Estado</dt><dd>{billing.status === "active" ? "Activa" : billing.status === "trial" ? "Prueba gratis" : "Suspendida"}{billing.manual ? " (definido por BarberPro)" : ""}</dd></div>
          {current && <div><dt>Plan</dt><dd>{current}</dd></div>}
          {billing.status === "trial" && <div><dt>Prueba hasta</dt><dd>{day(billing.trialEndsAt)}</dd></div>}
          {billing.paidUntil && <div><dt>Pagado hasta</dt><dd>{day(billing.paidUntil)}</dd></div>}
          {subscribed && billing.nextChargeAt && <div><dt>Próximo cobro</dt><dd>{day(billing.nextChargeAt)}</dd></div>}
          {billing.mp && <div><dt>Mercado Pago</dt><dd>Suscripción {MP_STATUS[billing.mp.status ?? ""] ?? billing.mp.status}{billing.mp.payerEmail ? ` · ${billing.mp.payerEmail}` : ""}</dd></div>}
          {billing.lastPayment && <div><dt>Último pago</dt><dd>{formatCLP(billing.lastPayment.amount)} · {day(billing.lastPayment.paidAt)} · {billing.lastPayment.status === "approved" ? "aprobado" : billing.lastPayment.status === "rejected" ? "rechazado" : "pendiente"}{billing.lastPayment.source === "manual" ? " (transferencia)" : ""}</dd></div>}
        </dl>
        {polling && <p className="billing-wait" role="status"><RefreshCw size={14} /> Revisando tu pago con Mercado Pago… esto puede tardar un par de minutos.</p>}
        <div className="billing-actions">
          {billing.mp && <button type="button" className="admin-btn" disabled={pending} onClick={() => run(() => adminCall("billingRefresh"), "Estado actualizado.")}><RefreshCw size={14} /> Actualizar estado</button>}
          {billing.mp && ["authorized", "pending", "paused"].includes(billing.mp.status ?? "") && (
            <button
              type="button"
              className="admin-btn danger"
              disabled={pending}
              onClick={() => {
                const until = billing.paidUntil ? ` Tu barbería seguirá activa hasta el ${day(billing.paidUntil)}.` : "";
                if (window.confirm(`¿Cancelar tu suscripción? No se harán más cobros.${until}`)) run(() => adminCall("billingCancel"), "Suscripción cancelada. No se harán más cobros.");
              }}
            >
              Cancelar suscripción
            </button>
          )}
        </div>
      </section>

      <section className="admin-card">
        <h2>{billing.status === "suspended" ? "Reactiva tu barbería" : subscribed ? "Tu suscripción" : "Elegir plan / Pagar"}</h2>
        {subscribed ? (
          <p className="admin-hint">Tu plan se cobra solo con tu tarjeta en Mercado Pago. Para cambiar de plan, cancela la suscripción y elige el nuevo.</p>
        ) : (
          <>
            <p className="admin-hint">Pagas con tarjeta en Mercado Pago y el cobro se renueva solo. Puedes cancelar cuando quieras desde aquí.{waitingForCard ? " Ya empezaste una suscripción: si no la terminaste, vuelve a elegir el plan." : ""}</p>
            <label className="admin-field billing-payer">
              <span>Correo de tu cuenta de Mercado Pago</span>
              <input type="email" value={payer} maxLength={160} onChange={(event) => setPayer(event.target.value)} autoComplete="email" />
              <small>Debe ser el mismo correo con que pagarás en Mercado Pago.</small>
            </label>
          </>
        )}
        <div className="billing-plans">
          {billing.plans.map((plan) => (
            <article key={plan.id} className={`billing-plan ${billing.plan === plan.id ? "current" : ""}`}>
              <h3>{plan.label}</h3>
              <p className="billing-price">{formatCLP(plan.price)}</p>
              <p className="billing-every">{plan.every}{plan.months > 1 ? ` · ${formatCLP(Math.round(plan.price / plan.months))} al mes` : ""}</p>
              {!subscribed && (
                billing.paymentsReady
                  ? <button type="button" className="admin-btn primary" disabled={pending || Boolean(busy)} onClick={() => void choose(plan)}>{busy === plan.id ? "Abriendo Mercado Pago…" : "Elegir y pagar"}</button>
                  : <button type="button" className="admin-btn" disabled>Pagos aún no configurados</button>
              )}
            </article>
          ))}
        </div>
        {!subscribed && <LegalNotice action="Al elegir y pagar un plan" className="admin-hint admin-legal" refunds />}
        {!billing.paymentsReady && !subscribed && <p className="admin-hint">Pagos aún no configurados. Mientras tanto puedes pagar por transferencia: escríbenos y activamos tu plan.</p>}
      </section>
    </>
  );
}
