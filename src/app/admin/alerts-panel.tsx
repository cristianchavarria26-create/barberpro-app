"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { BellRing, Download, MessageCircle, Send, Smartphone } from "lucide-react";
import { adminCall } from "./api";
import type { PanelProps } from "./dashboard";
import { enableNotifications, notificationsSupported, registerAdminWorker } from "./live-alerts";
import { resolveSiteConfig } from "@/lib/site-config";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const subscribeNothing = () => () => undefined;
const readPermission = () => (notificationsSupported() ? Notification.permission : "unsupported");

/** How the owner hears about new reservations: notifications on their devices and WhatsApp. */
export default function AlertsPanel({ siteConfig, push, pushDevices, run, pending, onError }: PanelProps & { siteConfig: unknown; push: { ready: boolean; publicKey: string }; pushDevices: number; onError: (text: string) => void }) {
  const saved = resolveSiteConfig(siteConfig).ownerAlerts;
  const [form, setForm] = useState({ callmebotPhone: saved.callmebotPhone, callmebotKey: saved.callmebotKey });
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);
  const [refresh, setRefresh] = useState(0);
  // Read straight from the browser on every render, so it stays right after the owner answers the prompt.
  const permission = useSyncExternalStore(subscribeNothing, readPermission, () => "unsupported");
  const unsaved = form.callmebotPhone !== saved.callmebotPhone || form.callmebotKey !== saved.callmebotKey;
  const whatsappOn = Boolean(saved.callmebotPhone && saved.callmebotKey);

  useEffect(() => {
    const capture = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallPrompt); };
    window.addEventListener("beforeinstallprompt", capture);
    return () => window.removeEventListener("beforeinstallprompt", capture);
  }, []);

  async function activate() {
    setBusy(true);
    const result = await enableNotifications(push);
    setStatus(result);
    setBusy(false);
    setRefresh(refresh + 1);
    if (result.ok) run(async () => ({ ok: true }), "Notificaciones activadas en este dispositivo.");
  }

  async function testHere() {
    setBusy(true);
    if (push.ready && pushDevices > 0) {
      const result = await adminCall("testPush");
      if (!result.ok) onError(result.error);
      else setStatus({ ok: true, text: "Enviamos una notificación de prueba a tus dispositivos." });
    } else {
      const registration = await registerAdminWorker();
      try {
        if (registration) await registration.showNotification("Notificación de prueba", { body: "Así te avisaremos de cada reserva nueva.", icon: "/icons/icon-192.png", tag: "prueba" });
        else new Notification("Notificación de prueba", { body: "Así te avisaremos de cada reserva nueva." });
        setStatus({ ok: true, text: "Debería haber aparecido una notificación de prueba." });
      } catch {
        onError("Este navegador no dejó mostrar la notificación.");
      }
    }
    setBusy(false);
  }

  async function install() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  }

  function saveWhatsApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(() => adminCall("saveOwnerAlerts", { input: form }), form.callmebotPhone && form.callmebotKey ? "Aviso por WhatsApp guardado. Prueba que llegue con el botón de prueba." : "Aviso por WhatsApp desactivado.");
  }

  return (
    <>
      <div className="admin-card">
        <h2><BellRing size={18} aria-hidden="true" /> Avisos en el panel</h2>
        <ul className="notify-list">
          <li className="on"><strong>Aviso dentro del panel: siempre activo.</strong> Mientras el panel esté abierto, cada reserva nueva suena, aparece en una tarjeta con el botón “Avisar por WhatsApp” y suma un número en la pestaña Reservas.</li>
          <li className={permission === "granted" ? "on" : "off"} key={refresh}>
            <strong>Notificaciones de este dispositivo: {permission === "granted" ? "activadas" : permission === "denied" ? "bloqueadas" : permission === "unsupported" ? "no disponibles en este navegador" : "sin activar"}.</strong>{" "}
            {permission === "denied" ? "Las bloqueaste antes: actívalas en los permisos del sitio, en la configuración del navegador." : "Muestran la reserva como notificación del sistema, aunque estés en otra pestaña o con la pantalla apagada (en el celular, con el panel instalado como app)."}
          </li>
          <li className={push.ready ? "on" : "off"}>
            <strong>Avisos con el panel cerrado (Web Push): {push.ready ? `listos${pushDevices ? ` · ${pushDevices} ${pushDevices === 1 ? "dispositivo activado" : "dispositivos activados"}` : ""}` : "sin configurar en el servidor"}.</strong>{" "}
            {push.ready ? "Activa las notificaciones en cada celular o computador donde quieras recibirlas." : "Para recibirlos con el panel cerrado hay que agregar las claves VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY a la configuración del sitio. Mientras tanto, los avisos llegan con el panel abierto."}
          </li>
        </ul>
        {status && <p className={status.ok ? "club-info-banner" : "admin-warning"} role="status">{status.text}</p>}
        <div className="admin-foot">
          <span className="admin-hint">En iPhone: abre el panel en Safari, toca Compartir → “Agregar a inicio” y activa las notificaciones desde esa app.</span>
          <div className="admin-foot-actions">
            {permission === "granted" && <button type="button" className="admin-btn" disabled={busy} onClick={() => void testHere()}><Send size={14} /> Enviar prueba</button>}
            {permission !== "unsupported" && <button type="button" className="admin-btn primary" disabled={busy || permission === "denied"} onClick={() => void activate()}><BellRing size={14} /> {permission === "granted" ? "Activar de nuevo en este dispositivo" : "Activar notificaciones"}</button>}
          </div>
        </div>
      </div>

      <div className="admin-card">
        <h2><Smartphone size={18} aria-hidden="true" /> Instalar el panel como app</h2>
        <p className="admin-hint">Ábrelo desde un ícono en tu celular o computador, a pantalla completa, como cualquier app.</p>
        <div className="admin-foot">
          <span className="admin-hint">Android y Chrome: menú ⋮ → “Instalar app”. iPhone: Compartir → “Agregar a inicio”.</span>
          {installPrompt && <button type="button" className="admin-btn primary" onClick={() => void install()}><Download size={14} /> Instalar ahora</button>}
        </div>
      </div>

      <form className="admin-card" aria-label="Aviso automático por WhatsApp" onSubmit={saveWhatsApp}>
        <h2><MessageCircle size={18} aria-hidden="true" /> Aviso automático por WhatsApp</h2>
        <p className="admin-hint">Recibe un WhatsApp en tu teléfono con cada reserva nueva, gratis, a través de CallMeBot. {whatsappOn ? <b>Estado: activado.</b> : <b>Estado: sin configurar.</b>}</p>
        <ol className="alerts-steps">
          <li>Entra a <a href="https://www.callmebot.com/blog/free-api-whatsapp-messages/" target="_blank" rel="noopener noreferrer">callmebot.com (API de WhatsApp)</a> y agrega a tus contactos el número del bot que aparece ahí. Si dice que el bot está lleno, vuelve a intentarlo en unos días.</li>
          <li>Desde tu WhatsApp, envíale el mensaje: <code>I allow callmebot to send me messages</code></li>
          <li>Te responderá con tu <b>apikey</b> (unos números). Escríbela abajo junto a tu número y guarda.</li>
          <li>Pulsa “Enviar prueba” para confirmar que te llega.</li>
        </ol>
        <div className="admin-grid grid-barber">
          <label className="admin-field">Tu número de WhatsApp<input type="tel" maxLength={30} placeholder="+56 9 1234 5678" value={form.callmebotPhone} onChange={(event) => setForm({ ...form, callmebotPhone: event.target.value })} /></label>
          <label className="admin-field">Apikey de CallMeBot<input maxLength={80} autoComplete="off" placeholder="123456" value={form.callmebotKey} onChange={(event) => setForm({ ...form, callmebotKey: event.target.value })} /></label>
        </div>
        <div className="admin-foot">
          <span className="admin-hint">Para desactivarlo, borra los dos campos y guarda. CallMeBot es un servicio gratuito de terceros para uso personal.</span>
          <div className="admin-foot-actions">
            <button type="button" className="admin-btn" disabled={pending || !whatsappOn || unsaved} onClick={() => run(() => adminCall("testOwnerAlerts"), "Mensaje de prueba enviado. Revisa tu WhatsApp.")}><Send size={14} /> Enviar prueba</button>
            <button className="admin-btn primary" disabled={pending || !unsaved}>Guardar</button>
          </div>
        </div>
      </form>
    </>
  );
}
