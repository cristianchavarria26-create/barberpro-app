"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, CalendarDays, Crown, X } from "lucide-react";
import { adminCall, adminQuery } from "./api";
import { WhatsAppIcon, whatsappLink } from "@/app/components/whatsapp";
import { formatDate, formatPrice } from "@/lib/booking";
import { fill, type Texts } from "@/lib/texts";

export type NewBooking = { id: number; serviceName: string; barberName: string; date: string; time: string; customerName: string; customerPhone: string; price: number; club: boolean };

const POLL_MS = 20_000;
const SW_URL = "/admin-sw.js";
const SW_SCOPE = "/admin";

// ——— Browser notifications ———————————————————————————————————————————————

export function notificationsSupported() {
  return typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator;
}

export async function registerAdminWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
  } catch {
    return null;
  }
}

function base64ToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Asks for permission to show notifications on this device and, when the server has VAPID keys,
 * subscribes it to Web Push so alerts arrive even with the panel closed. Returns a message to show.
 */
export async function enableNotifications(push: { ready: boolean; publicKey: string }): Promise<{ ok: boolean; text: string }> {
  if (!notificationsSupported()) return { ok: false, text: "Este navegador no permite notificaciones. En iPhone, primero agrega el panel a la pantalla de inicio (Compartir → Agregar a inicio) y ábrelo desde ahí." };
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return { ok: false, text: "No diste permiso para las notificaciones. Puedes activarlo en la configuración del navegador, en los permisos de este sitio." };
  const registration = await registerAdminWorker();
  if (!push.ready || !push.publicKey) {
    return { ok: true, text: "Listo: te avisaremos con una notificación mientras el panel esté abierto (también en segundo plano)." };
  }
  if (!registration || !("pushManager" in registration)) return { ok: true, text: "Notificaciones activadas mientras el panel esté abierto. Este navegador no permite avisos con el panel cerrado." };
  try {
    await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    const subscription = existing ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(push.publicKey) }));
    const saved = await adminCall("pushSubscribe", { subscription: subscription.toJSON() });
    if (!saved.ok) return { ok: false, text: saved.error };
    return { ok: true, text: "Listo: este dispositivo recibirá una notificación con cada reserva nueva, incluso con el panel cerrado." };
  } catch {
    return { ok: true, text: "Notificaciones activadas mientras el panel esté abierto. No pudimos activar los avisos con el panel cerrado en este navegador." };
  }
}

async function showSystemNotification(title: string, body: string, tag: string) {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    if (registration) {
      await registration.showNotification(title, { body, tag, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: "/admin" } });
      return;
    }
    new Notification(title, { body, tag, icon: "/icons/icon-192.png" });
  } catch {
    // Some browsers only allow notifications from the service worker; the in-page alert still shows.
  }
}

// ——— Sound ————————————————————————————————————————————————————————————————

let audio: AudioContext | null = null;
function chime() {
  try {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    audio ??= new Context();
    if (audio.state === "suspended") void audio.resume();
    const now = audio.currentTime;
    [880, 1318.5].forEach((frequency, index) => {
      const oscillator = audio!.createOscillator();
      const gain = audio!.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      const start = now + index * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      oscillator.connect(gain).connect(audio!.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.5);
    });
  } catch {
    // No sound available: the visual alert is enough.
  }
}

// ——— Polling ——————————————————————————————————————————————————————————————

/**
 * Checks for new online reservations every 20 seconds while the panel is open. Each one plays a chime,
 * shows an alert in the page and, when allowed, a system notification; `onNew` reloads the panel data.
 */
export function useLiveBookings(initialLatest: number, onNew: () => void, onExpired: () => void) {
  const [alerts, setAlerts] = useState<NewBooking[]>([]);
  const [unread, setUnread] = useState(0);
  const since = useRef(initialLatest);
  const callbacks = useRef({ onNew, onExpired });
  useEffect(() => {
    callbacks.current = { onNew, onExpired };
  }, [onNew, onExpired]);

  useEffect(() => {
    // Browsers only allow sound after the owner has touched the page once.
    const unlock = () => {
      try {
        const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Context) {
          audio ??= new Context();
          void audio.resume();
        }
      } catch {
        // Ignore: sound simply stays off.
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    void registerAdminWorker();
    let stopped = false;
    const check = async () => {
      const result = await adminQuery<{ latestId: number; items: NewBooking[] }>("poll", { since: since.current });
      if (stopped) return;
      if (!result.ok) {
        if (result.expired) callbacks.current.onExpired();
        return;
      }
      const { latestId, items } = result.data;
      if (!items.length) {
        since.current = Math.max(since.current, latestId);
        return;
      }
      since.current = latestId;
      setAlerts((current) => [...items, ...current].slice(0, 4));
      setUnread((count) => count + items.length);
      chime();
      for (const item of items.slice(0, 3)) {
        void showSystemNotification(
          `Nueva reserva · ${formatDate(item.date, { weekday: "short", day: "numeric", month: "short" })} ${item.time}`,
          `${item.customerName} · ${item.serviceName} con ${item.barberName}`,
          `reserva-${item.id}`,
        );
      }
      callbacks.current.onNew();
    };
    const timer = window.setInterval(() => void check(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pointerdown", unlock);
    };
  }, []);

  // The tab title shows how many reservations arrived unseen: "(2) Administración".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = unread > 0 ? `(${unread}) ${base}` : base;
  }, [unread]);

  const dismiss = useCallback((id: number) => setAlerts((current) => current.filter((item) => item.id !== id)), []);
  const clearUnread = useCallback(() => setUnread(0), []);
  return { alerts, unread, dismiss, clearUnread };
}

/** The stack of new-reservation cards in the corner of the panel. */
export function LiveAlerts({ alerts, texts, brand, address, onDismiss, onOpen }: { alerts: NewBooking[]; texts: Texts; brand: string; address: string; onDismiss: (id: number) => void; onOpen: () => void }) {
  if (!alerts.length) return null;
  return (
    <div className="live-alerts" role="region" aria-label="Reservas nuevas" aria-live="polite">
      {alerts.map((item) => {
        const values = { nombre: item.customerName.split(" ")[0], fecha: formatDate(item.date), hora: item.time, barbero: item.barberName, servicio: item.serviceName, direccion: address, marca: brand, reserva: String(item.id).padStart(4, "0") };
        const wa = whatsappLink(item.customerPhone, fill(texts.waConfirm, values));
        return (
          <article className="live-alert" key={item.id}>
            <button type="button" className="live-alert-close" onClick={() => onDismiss(item.id)} aria-label="Cerrar aviso"><X size={15} /></button>
            <p className="live-alert-kicker"><BellRing size={13} aria-hidden="true" /> NUEVA RESERVA · Nº {values.reserva}{item.club && <span><Crown size={11} aria-hidden="true" /> SOCIO</span>}</p>
            <strong>{item.customerName}</strong>
            <span>{item.serviceName} con {item.barberName} · {formatPrice(item.price)}</span>
            <span className="live-alert-when"><CalendarDays size={13} aria-hidden="true" /> {formatDate(item.date, { weekday: "long", day: "numeric", month: "long" })}, {item.time} hrs</span>
            <div className="live-alert-actions">
              {wa && <a className="admin-btn wa" href={wa} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={14} /> Avisar por WhatsApp</a>}
              <button type="button" className="admin-btn" onClick={() => { onOpen(); onDismiss(item.id); }}>Ver reservas</button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
