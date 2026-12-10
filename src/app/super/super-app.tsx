"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { getToken } from "@/app/admin/api";
import { PLANS, formatCLP, planById } from "@/lib/plans";

type ShopBilling = {
  plan: string | null;
  manual: boolean;
  trialEndsAt: string | null;
  paidUntil: string | null;
  mpStatus: string | null;
  nextChargeAt: string | null;
  lastPayment: { amount: number; status: string; paidAt: string; source: string; plan: string | null } | null;
  mrr: number;
};
type Shop = { id: number; slug: string; name: string; planStatus: string; createdAt: string; ownerEmail: string | null; ownerName: string | null; barbers: number; appointments: number; lastBooking: string | null; billing: ShopBilling | null };
type Answer = { ok: boolean; error?: string; expired?: boolean; email?: string; shops?: Shop[]; totals?: { mrr: number; received30d: number } };

const LABEL: Record<string, string> = { active: "Activa", trial: "Prueba", suspended: "Suspendida" };
const MP: Record<string, string> = { pending: "MP: sin tarjeta aún", authorized: "MP: cobro automático", paused: "MP: pausada", cancelled: "MP: cancelada" };
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Santiago" }) : "—");

async function call(action: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  try {
    const response = await fetch("/api/super", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, action, token: getToken() }) });
    return ((await response.json().catch(() => null)) as Answer | null) ?? { ok: false, error: `Error ${response.status}` };
  } catch {
    return { ok: false, error: "No hay conexión." };
  }
}

/** Super-admin: every barbershop with its plan, trial, paid period, last payment and MRR, plus manual controls. */
export default function SuperApp() {
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [totals, setTotals] = useState({ mrr: 0, received30d: 0 });
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(0);

  const apply = useCallback((answer: Answer) => {
    if (answer.ok && answer.shops) {
      setShops(answer.shops);
      if (answer.totals) setTotals(answer.totals);
      if (answer.email) setEmail(answer.email);
      setError("");
      return true;
    }
    setError(answer.error ?? "No pudimos completar la acción.");
    return false;
  }, []);
  const load = useCallback(() => call("list").then(apply), [apply]);
  useEffect(() => { void load(); }, [load]);

  async function act(shop: Shop, action: string, payload: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(shop.id);
    apply(await call(action, { shopId: shop.id, ...payload }));
    setBusy(0);
  }

  const words = query.trim().toLowerCase();
  const list = (shops ?? []).filter((shop) => !words || `${shop.name} ${shop.slug} ${shop.ownerEmail ?? ""}`.toLowerCase().includes(words));
  const count = (status: string) => (shops ?? []).filter((shop) => shop.planStatus === status).length;

  return (
    <main className="super-page">
      <header className="super-head">
        <div><strong>BARBER<span>PRO</span></strong> · Administración</div>
        <div>{email} · <Link href="/admin">Mi panel</Link></div>
      </header>
      {error && <p className="form-error" role="alert">{error} {error.includes("sesión") && <Link href="/admin">Ingresar</Link>}</p>}
      {shops && (
        <>
          <div className="super-stats">
            <div><b>{shops.length}</b><span>barberías</span></div>
            <div><b>{count("active")}</b><span>activas</span></div>
            <div><b>{count("trial")}</b><span>en prueba</span></div>
            <div><b>{count("suspended")}</b><span>suspendidas</span></div>
            <div><b>{formatCLP(totals.mrr)}</b><span>MRR (ingreso mensual)</span></div>
            <div><b>{formatCLP(totals.received30d)}</b><span>cobrado últimos 30 días</span></div>
          </div>
          <input className="super-search" type="search" placeholder="Buscar por nombre, dirección o correo" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="super-table" role="table">
            {list.map((shop) => {
              const billing = shop.billing;
              const plan = planById(billing?.plan);
              return (
                <div className="super-row" role="row" key={shop.id}>
                  <div className="super-main">
                    <strong>{shop.name}</strong>
                    <a href={`/${shop.slug}`} target="_blank" rel="noopener">/{shop.slug}</a>
                    <small>{shop.ownerName ? `${shop.ownerName} · ` : ""}{shop.ownerEmail ?? "sin dueño"}</small>
                    <small>Creada {shop.createdAt.slice(0, 10)} · {shop.barbers} barberos · {shop.appointments} reservas{shop.lastBooking ? ` · última ${shop.lastBooking.slice(0, 10)}` : ""}</small>
                    {billing && (
                      <small className="super-billing">
                        Plan: <b>{plan ? `${plan.label} (${formatCLP(plan.price)})` : "—"}</b> · Prueba hasta {day(billing.trialEndsAt)} · Pagado hasta {day(billing.paidUntil)}
                        {billing.mpStatus ? ` · ${MP[billing.mpStatus] ?? billing.mpStatus}` : ""}
                        {billing.nextChargeAt && billing.mpStatus === "authorized" ? ` · próximo cobro ${day(billing.nextChargeAt)}` : ""}
                        <br />
                        Último pago: {billing.lastPayment ? `${formatCLP(billing.lastPayment.amount)} el ${day(billing.lastPayment.paidAt)} · ${billing.lastPayment.status === "approved" ? "aprobado" : billing.lastPayment.status === "rejected" ? "rechazado" : billing.lastPayment.status}${billing.lastPayment.source === "manual" ? " (manual)" : " (Mercado Pago)"}` : "ninguno"}
                        {billing.mrr ? ` · aporta ${formatCLP(billing.mrr)}/mes` : ""}
                      </small>
                    )}
                    {open === shop.id && (
                      <ManualTools shop={shop} busy={busy === shop.id} onAct={act} />
                    )}
                  </div>
                  <div className="super-plan">
                    <span className={`super-badge ${shop.planStatus}`}>{LABEL[shop.planStatus] ?? shop.planStatus}</span>
                    <small>{billing?.manual ? "Manual (no cambia solo)" : "Automático"}</small>
                    <select
                      value={billing?.manual ? shop.planStatus : "auto"}
                      disabled={busy === shop.id}
                      onChange={(event) => void act(shop, "setPlan", { status: event.target.value }, event.target.value === "suspended" ? `¿Suspender ${shop.name}? Su página mostrará "no disponible" y no recibirá reservas.` : undefined)}
                      aria-label={`Estado de ${shop.name}`}
                    >
                      <option value="auto">Automático (según pagos)</option>
                      <option value="active">Activa (manual)</option>
                      <option value="trial">Prueba (manual)</option>
                      <option value="suspended">Suspendida (manual)</option>
                    </select>
                    <button type="button" className="admin-btn" onClick={() => setOpen(open === shop.id ? 0 : shop.id)}>{open === shop.id ? "Cerrar" : "Prueba / pago manual"}</button>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="super-note">“Automático”: la barbería pasa sola a suspendida cuando termina la prueba o el período pagado, y a activa con cada pago de Mercado Pago o transferencia marcada aquí. “Manual”: el estado queda fijo hasta que vuelvas a Automático.</p>
        </>
      )}
      {!shops && !error && <p role="status">Cargando…</p>}
    </main>
  );
}

function ManualTools({ shop, busy, onAct }: { shop: Shop; busy: boolean; onAct: (shop: Shop, action: string, payload: Record<string, unknown>, confirmText?: string) => Promise<void> }) {
  const [days, setDays] = useState("3");
  const [plan, setPlan] = useState<string>(shop.billing?.plan ?? "mensual");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const chosen = planById(plan);
  return (
    <div className="super-tools">
      <div>
        <label>Extender prueba <input type="number" min={1} max={90} value={days} onChange={(event) => setDays(event.target.value)} /> días</label>
        <button type="button" className="admin-btn" disabled={busy} onClick={() => void onAct(shop, "extendTrial", { days: Number(days) })}>Extender</button>
      </div>
      <div>
        <label>Marcar pagado (transferencia)
          <select value={plan} onChange={(event) => setPlan(event.target.value)}>
            {PLANS.map((item) => <option key={item.id} value={item.id}>{item.label} · {formatCLP(item.price)}</option>)}
          </select>
        </label>
        <label>Monto <input type="number" min={0} placeholder={chosen ? String(chosen.price) : ""} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
        <label>Nota <input maxLength={200} placeholder="Transferencia" value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <button
          type="button"
          className="admin-btn primary"
          disabled={busy}
          onClick={() => void onAct(shop, "markPaid", { plan, amount: amount === "" ? undefined : Number(amount), note }, `¿Registrar pago ${chosen?.label ?? ""} de ${formatCLP(amount === "" ? chosen?.price ?? 0 : Number(amount))} para ${shop.name}? Extiende su plan ${chosen?.months === 1 ? "1 mes" : `${chosen?.months} meses`}.`)}
        >
          Marcar pagado
        </button>
      </div>
    </div>
  );
}
