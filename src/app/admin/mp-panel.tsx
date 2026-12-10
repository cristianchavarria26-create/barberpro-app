"use client";

import { useState } from "react";
import { CheckCircle2, ShieldCheck, Wallet } from "lucide-react";
import { adminCall, adminQuery } from "./api";
import type { Run } from "./dashboard";

export type ShopMercadoPago = {
  connected: boolean;
  needsReconnect: boolean;
  nickname: string;
  mpUserId: string;
  live: boolean;
  mode: "mp" | "both";
  publicKey: string;
  connectedAt: string | null;
  recent: { id: number; status: string; amount: number; paidAt: string | null; date: string; time: string; barber: string }[];
};

const clp = (value: number) => `$${value.toLocaleString("es-CL")}`;
const STATUS: Record<string, string> = { approved: "pagado", rejected: "rechazado", pending: "pendiente", refunded: "devuelto" };

/**
 * "Mercado Pago": the owner connects THEIR OWN Mercado Pago account so customers pay the deposit there.
 * The access token is checked with Mercado Pago, stored encrypted on the server and never shown again.
 */
export default function MercadoPagoPanel({ mp, run, pending, onError }: { mp: ShopMercadoPago | null; run: Run; pending: boolean; onError: (text: string) => void }) {
  const [token, setToken] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [mode, setMode] = useState<"mp" | "both">(mp?.mode ?? "both");
  const [checked, setChecked] = useState<{ nickname: string; live: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!mp) return <section className="admin-card"><h2><Wallet size={18} /> Mercado Pago</h2><p className="admin-hint">No pudimos leer la configuración de Mercado Pago. Recarga la página.</p></section>;

  async function verify() {
    setBusy(true);
    setChecked(null);
    const answer = await adminQuery<{ nickname: string; live: boolean }>("mpVerify", { input: { token } });
    setBusy(false);
    if (!answer.ok) { onError(answer.error); return; }
    setChecked({ nickname: answer.data.nickname, live: answer.data.live });
  }

  const connect = () =>
    run(() => adminCall("mpConnect", { input: { token, publicKey, mode } }), "Mercado Pago conectado. Tus clientes ya pueden pagar el abono ahí.", () => { setToken(""); setPublicKey(""); setChecked(null); });

  return (
    <>
      <section className="admin-card">
        <h2><Wallet size={18} /> Abonos con Mercado Pago</h2>
        <p className="admin-hint">Conecta <b>tu propia cuenta</b> de Mercado Pago: el abono de cada reserva se paga con tarjeta o saldo y el dinero llega directo a tu cuenta. BarberPro no toca ese dinero.</p>
        {mp.connected ? (
          <>
            <p className="mp-connected"><CheckCircle2 size={18} /> Conectado como <b>{mp.nickname}</b>{!mp.live && " (cuenta de prueba)"}</p>
            <fieldset className="admin-field mp-mode">
              <legend>¿Cómo pagan el abono tus clientes?</legend>
              <label><input type="radio" name="mp-mode" checked={mode === "both"} onChange={() => setMode("both")} /> Mercado Pago o transferencia con pantallazo</label>
              <label><input type="radio" name="mp-mode" checked={mode === "mp"} onChange={() => setMode("mp")} /> Solo Mercado Pago</label>
            </fieldset>
            <div className="billing-actions">
              <button type="button" className="admin-btn primary" disabled={pending || mode === mp.mode} onClick={() => run(() => adminCall("mpMode", { mode }), "Guardado.")}>Guardar</button>
              <button type="button" className="admin-btn" disabled={pending} onClick={() => run(() => adminCall("mpRecheck"), "La cuenta responde bien.")}><ShieldCheck size={14} /> Verificar conexión</button>
              <button type="button" className="admin-btn danger" disabled={pending} onClick={() => { if (window.confirm("¿Desconectar Mercado Pago? Los clientes volverán a pagar el abono por transferencia.")) run(() => adminCall("mpDisconnect"), "Mercado Pago desconectado."); }}>Desconectar</button>
            </div>
          </>
        ) : (
          <>
            {mp.needsReconnect && <p className="admin-hint"><b>Vuelve a pegar tu Access Token:</b> el que estaba guardado ya no se puede leer.</p>}
            <ol className="admin-hint mp-steps">
              <li>Entra a <a href="https://www.mercadopago.cl/developers/panel/app" target="_blank" rel="noopener noreferrer">Mercado Pago › Tus integraciones</a> con la cuenta donde quieres recibir los abonos y crea una aplicación (pagos online, Checkout Pro).</li>
              <li>En <b>Credenciales de producción</b> copia el <b>Access Token</b> (empieza con APP_USR-).</li>
              <li>Pégalo aquí, toca <b>Verificar</b> y luego <b>Conectar</b>.</li>
            </ol>
            <label className="admin-field">
              <span>Access Token de producción</span>
              <input type="password" value={token} autoComplete="off" spellCheck={false} placeholder="APP_USR-…" onChange={(event) => { setToken(event.target.value); setChecked(null); }} />
              <small>Se guarda cifrado y no se vuelve a mostrar. Nunca lo compartas por WhatsApp ni correo.</small>
            </label>
            <label className="admin-field">
              <span>Public Key <i>(opcional)</i></span>
              <input type="text" value={publicKey} autoComplete="off" spellCheck={false} placeholder="APP_USR-…" onChange={(event) => setPublicKey(event.target.value)} />
            </label>
            <fieldset className="admin-field mp-mode">
              <legend>¿Cómo pagan el abono tus clientes?</legend>
              <label><input type="radio" name="mp-mode-new" checked={mode === "both"} onChange={() => setMode("both")} /> Mercado Pago o transferencia con pantallazo</label>
              <label><input type="radio" name="mp-mode-new" checked={mode === "mp"} onChange={() => setMode("mp")} /> Solo Mercado Pago</label>
            </fieldset>
            {checked && <p className="mp-connected" role="status"><CheckCircle2 size={18} /> Cuenta encontrada: <b>{checked.nickname}</b>{!checked.live && " (cuenta de prueba)"}</p>}
            <div className="billing-actions">
              <button type="button" className="admin-btn" disabled={busy || pending || token.trim().length < 20} onClick={() => void verify()}><ShieldCheck size={14} /> {busy ? "Verificando…" : "Verificar"}</button>
              <button type="button" className="admin-btn primary" disabled={pending || !checked} onClick={connect}>Conectar</button>
            </div>
          </>
        )}
        <p className="admin-hint">El abono de cada barbero se define en su app (o usa el abono general de “Dirección y abono”). Si el abono es $0, no se cobra nada.</p>
      </section>

      {mp.connected && (
        <section className="admin-card">
          <h2>Últimos abonos con Mercado Pago</h2>
          {mp.recent.length ? (
            <ul className="mp-recent">
              {mp.recent.map((item, index) => (
                <li key={`${item.id}-${index}`}>
                  <span>Reserva #{String(item.id).padStart(4, "0")} · {item.date} {item.time} · {item.barber}</span>
                  <b className={`mp-status ${item.status}`}>{clp(item.amount)} · {STATUS[item.status] ?? item.status}</b>
                </li>
              ))}
            </ul>
          ) : <p className="admin-hint">Todavía no hay abonos pagados con Mercado Pago.</p>}
        </section>
      )}
    </>
  );
}
