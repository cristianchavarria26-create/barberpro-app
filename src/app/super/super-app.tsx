"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { getToken } from "@/app/admin/api";

type Shop = { id: number; slug: string; name: string; planStatus: string; createdAt: string; ownerEmail: string | null; ownerName: string | null; barbers: number; appointments: number; lastBooking: string | null };
type Answer = { ok: boolean; error?: string; expired?: boolean; email?: string; shops?: Shop[] };

const LABEL: Record<string, string> = { active: "Activa", trial: "Prueba", suspended: "Suspendida" };

async function call(action: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  try {
    const response = await fetch("/api/super", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, action, token: getToken() }) });
    return ((await response.json().catch(() => null)) as Answer | null) ?? { ok: false, error: `Error ${response.status}` };
  } catch {
    return { ok: false, error: "No hay conexión." };
  }
}

/** Super-admin: every barbershop, and its plan status (active / trial / suspended). */
export default function SuperApp() {
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const [query, setQuery] = useState("");

  const load = useCallback(() => call("list").then((answer) => {
    if (answer.ok && answer.shops) { setShops(answer.shops); setEmail(answer.email ?? ""); setError(""); }
    else setError(answer.error ?? "No pudimos cargar las barberías.");
  }), []);
  useEffect(() => { void load(); }, [load]);

  async function setPlan(shop: Shop, status: string) {
    if (status === "suspended" && !window.confirm(`¿Suspender ${shop.name}? Su página mostrará "no disponible" y no recibirá reservas.`)) return;
    setBusy(shop.id);
    const answer = await call("setPlan", { shopId: shop.id, status });
    setBusy(0);
    if (answer.ok && answer.shops) setShops(answer.shops);
    else setError(answer.error ?? "No pudimos cambiar el estado.");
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
          </div>
          <input className="super-search" type="search" placeholder="Buscar por nombre, dirección o correo" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="super-table" role="table">
            {list.map((shop) => (
              <div className="super-row" role="row" key={shop.id}>
                <div className="super-main">
                  <strong>{shop.name}</strong>
                  <a href={`/${shop.slug}`} target="_blank" rel="noopener">/{shop.slug}</a>
                  <small>{shop.ownerName ? `${shop.ownerName} · ` : ""}{shop.ownerEmail ?? "sin dueño"}</small>
                  <small>Creada {shop.createdAt.slice(0, 10)} · {shop.barbers} barberos · {shop.appointments} reservas{shop.lastBooking ? ` · última ${shop.lastBooking.slice(0, 10)}` : ""}</small>
                </div>
                <div className="super-plan">
                  <span className={`super-badge ${shop.planStatus}`}>{LABEL[shop.planStatus] ?? shop.planStatus}</span>
                  <select value={shop.planStatus} disabled={busy === shop.id} onChange={(event) => void setPlan(shop, event.target.value)} aria-label={`Estado de ${shop.name}`}>
                    <option value="active">Activa</option>
                    <option value="trial">Prueba</option>
                    <option value="suspended">Suspendida</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
          <p className="super-note">El cobro mensual se hace fuera de la app (transferencia o link de pago). Aquí solo marcas el estado de cada barbería.</p>
        </>
      )}
      {!shops && !error && <p role="status">Cargando…</p>}
    </main>
  );
}
