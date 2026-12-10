"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { Ban, BarChart3, Bell, CalendarDays, Check, Clock3, Eye, EyeOff, Lock, LogOut, Mail, Phone, Plus, RefreshCw, Scissors, Search, Settings, Trash2, Upload, UserRound, Users, Wallet, X } from "lucide-react";
import { WhatsAppIcon } from "@/app/components/whatsapp";
import { DAY_NAMES, WEEK_ORDER, formatDate, formatPrice, toMobile, type DaySchedule } from "@/lib/booking";
import { shrinkImage } from "@/lib/shrink-image";
import { fill } from "@/lib/texts";

type Booking = {
  id: number; serviceName: string; date: string; time: string; duration: number; price: number; depositAmount: number; depositPaid: boolean;
  status: string; customerName: string; customerPhone: string; customerEmail: string | null; hasReceipt: boolean; club: boolean; note: string; createdAt: string;
  /** Deposit paid with the shop's Mercado Pago (checked with Mercado Pago). */
  depositMp?: boolean;
  /** When the WhatsApp confirmation was sent from this app ("YYYY-MM-DDTHH:MM", Chile time), or null. */
  waConfirmedAt?: string | null;
};
type TimeOff = { id: number; barberId: number | null; startDate: string; endDate: string; startTime: string | null; endTime: string | null; reason: string; own: boolean };
type Profile = { id: number; name: string; role: string; photo: string; email: string; paymentInstructions: string; schedule: DaySchedule[] | null; depositAmount: number | null };
type ShopInfo = { name: string; slug: string; brand: string; suspended: boolean; depositAmount: number };
type Client = { key: string; name: string; phone: string; email: string; visits: number; upcoming: number; noShows: number; cancelled: number; lastVisit: string | null; nextVisit: string | null; spent: number; notes: string };
type Figures = { reservations: number; attended: number; noShow: number; cancelled: number; revenue: number; depositsPaid: number };
type Stats = { month: string; current: Figures; previousMonth: string; previous: Figures };
type Data = { profile: Profile; shop: ShopInfo; templates: WaTemplates; shopSchedule: DaySchedule[]; shopPhone: string; today: string; latestId: number; bookings: Booking[]; blocks: TimeOff[]; stats: Stats };
/** The owner's ready-made WhatsApp messages ({nombre}, {fecha}, {hora}, {barbero}, {servicio}, {direccion}, {marca}, {reserva}). */
export type WaTemplates = { confirm: string; remind: string; reschedule: string; address: string };
type Answer = { ok: boolean; error?: string; expired?: boolean; token?: string; clients?: Client[] } & Partial<Data>;

const TOKEN_KEY = "barberpro_barber_token";
const APP_ORIGINS = ["https://localhost", "http://localhost", "capacitor://localhost"];
const POLL_MS = 30_000;
const STATUS_LABEL: Record<string, string> = { confirmed: "Confirmada", attended: "Asistió", no_show: "No vino", cancelled: "Cancelada" };

/** Inside the Android app the portal runs in a frame: the session travels as a Bearer token, not a cookie. */
function appMode() {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("app") === "1";
}
function storedToken() {
  try { return window.localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; }
}
function storeToken(token: string) {
  try { if (token) window.localStorage.setItem(TOKEN_KEY, token); else window.localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
}
/** Tells the app shell (only an app origin can receive it) about the session, so it can check for new reservations. */
function tellApp(message: Record<string, unknown>) {
  if (typeof window === "undefined" || window.parent === window) return;
  for (const origin of APP_ORIGINS) {
    try { window.parent.postMessage({ source: "barberpro-portal", ...message }, origin); } catch { /* other origin */ }
  }
}

async function call(action: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  const token = appMode() ? storedToken() : "";
  try {
    const response = await fetch("/api/barbero", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...payload, action, app: appMode() }),
    });
    const data = (await response.json().catch(() => null)) as Answer | null;
    if (!data) return { ok: false, error: `El servidor respondió con un error (código ${response.status}).` };
    return { ...data, expired: response.status === 401 };
  } catch {
    return { ok: false, error: "No hay conexión. Revisa tu internet e inténtalo de nuevo." };
  }
}

/** The client's number for WhatsApp, in Chile's +56 format (also old 8-digit mobiles), or "" when it cannot be read. */
function waNumber(phone: string) {
  const mobile = toMobile(phone);
  if (mobile) return mobile.slice(1);
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 8) return `569${digits}`;
  if (digits.length === 10 && digits.startsWith("09")) return `56${digits.slice(1)}`;
  return "";
}

/** The ready-made message without the sentence that mentions the address when the shop has none. */
function waText(template: string, values: Record<string, string>) {
  const text = values.direccion ? template : template.replace(/[^.!?\n]*\{direccion\}[^.!?\n]*[.!?]?/g, "");
  return fill(text, values).replace(/[ \t]{2,}/g, " ").trim();
}

function waLink(phone: string, text: string) {
  const number = waNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : "";
}

/**
 * Opens a link outside the portal. In the Android app the portal is inside a frame: the app shell opens
 * WhatsApp itself (and answers "opened"); an older app that does not answer gets the whatsapp: link.
 * On the web it opens in a new tab.
 */
function openExternal(url: string) {
  if (!appMode() || window.parent === window) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  let answered = false;
  const onAnswer = (event: MessageEvent) => {
    if (APP_ORIGINS.includes(event.origin) && event.data?.source === "barberpro-shell" && event.data.type === "opened") answered = true;
  };
  window.addEventListener("message", onAnswer);
  tellApp({ type: "openExternal", url });
  window.setTimeout(() => {
    window.removeEventListener("message", onAnswer);
    if (answered) return;
    const parsed = new URL(url);
    const phone = parsed.pathname.replace(/\D/g, "");
    window.location.href = `whatsapp://send?phone=${phone}&text=${encodeURIComponent(parsed.searchParams.get("text") ?? "")}`;
  }, 900);
}

type Mode = "login" | "signup" | "forgot";

function PasswordInput({ label, value, onChange, autoComplete }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="bp-label">{label}
      <span className="bp-input"><Lock size={16} /><input type={shown ? "text" : "password"} required minLength={autoComplete === "current-password" ? 1 : 8} maxLength={200} autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)} /><button type="button" className="bp-icon-btn" aria-label={shown ? "Ocultar contraseña" : "Mostrar contraseña"} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button></span>
    </label>
  );
}

/** Ingresar (email + password), Crear cuenta (with the email the owner registered, proven with a code) and Olvidé mi contraseña. */
function Auth({ onDone }: { onDone: (data: Data) => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [step, setStep] = useState<"form" | "code">("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const switchTo = (next: Mode) => { setMode(next); setStep("form"); setCode(""); setError(""); setInfo(""); setPassword(""); setConfirm(""); };

  function finish(answer: Answer) {
    if (!answer.ok || !answer.profile) { setError(answer.error ?? "No pudimos iniciar tu sesión."); return; }
    if (answer.token) { storeToken(answer.token); tellApp({ type: "session", token: answer.token, barber: answer.profile.name, latestId: answer.latestId ?? 0 }); }
    onDone(answer as Data);
  }

  async function requestCode() {
    const answer = mode === "signup" ? await call("signupStart", { email, name, password, confirm }) : await call("resetStart", { email });
    if (!answer.ok) { setError(answer.error ?? "No pudimos enviar el código."); return; }
    setStep("code");
    setInfo(mode === "signup" ? `Te enviamos un código de 6 números a ${email.trim()}. Revisa también spam.` : `Si ${email.trim()} tiene una cuenta, le llegó un código de 6 números. Revisa también spam.`);
  }

  async function resend() {
    setBusy(true); setError("");
    try { await requestCode(); } finally { setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (mode !== "login" && step === "form") {
      if (password.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
      if (password !== confirm) { setError("Las contraseñas no coinciden."); return; }
    }
    setBusy(true);
    try {
      if (mode === "login") {
        finish(await call("login", { email, password }));
      } else if (step === "form") {
        await requestCode();
      } else {
        finish(await call(mode === "signup" ? "signupFinish" : "resetFinish", { email, name, password, confirm, code }));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="bp-auth">
      <div className="bp-auth-card">
        <span className="bp-auth-icon"><Scissors size={22} /></span>
        <p className="bp-kicker">BarberPro</p>
        <h1>{mode === "forgot" ? "Nueva contraseña" : "App de barberos"}</h1>
        <p className="bp-muted">Tu agenda, tus clientes, tus abonos y avisos de cada reserva nueva.</p>
        {appMode() && <button type="button" className="bp-link" onClick={() => tellApp({ type: "openSettings" })}>Ajustes de la app (dirección del sitio)</button>}
        {mode !== "forgot" && (
          <div className="bp-auth-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => switchTo("login")}>Ingresar</button>
            <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "active" : ""} onClick={() => switchTo("signup")}>Crear cuenta</button>
          </div>
        )}
        {step === "form" ? (
          <form onSubmit={submit} className="bp-form">
            {mode === "signup" && <p className="bp-hint">Usa el correo que el dueño de tu barbería registró para ti en su equipo. Te enviaremos un código para confirmarlo.</p>}
            {mode === "forgot" && <p className="bp-hint">Escribe tu correo y elige tu nueva contraseña. Te enviaremos un código para confirmar que eres tú.</p>}
            {mode === "signup" && (
              <label className="bp-label">Tu nombre
                <span className="bp-input"><UserRound size={16} /><input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nombre y apellido" /></span>
              </label>
            )}
            <label className="bp-label">Tu correo
              <span className="bp-input"><Mail size={16} /><input type="email" required autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="tu@correo.cl" /></span>
            </label>
            <PasswordInput label={mode === "login" ? "Contraseña" : mode === "signup" ? "Crea una contraseña (mínimo 8)" : "Nueva contraseña (mínimo 8)"} value={password} onChange={setPassword} autoComplete={mode === "login" ? "current-password" : "new-password"} />
            {mode !== "login" && <PasswordInput label="Repite la contraseña" value={confirm} onChange={setConfirm} autoComplete="new-password" />}
            {error && <p className="bp-error" role="alert">{error}</p>}
            <button className="bp-btn primary" disabled={busy}>{busy ? "Un momento…" : mode === "login" ? "Ingresar" : "Enviarme el código"}</button>
            {mode === "login" && <button type="button" className="bp-link" onClick={() => switchTo("forgot")}>Olvidé mi contraseña</button>}
            {mode === "forgot" && <button type="button" className="bp-link" onClick={() => switchTo("login")}>Volver a ingresar</button>}
          </form>
        ) : (
          <form onSubmit={submit} className="bp-form">
            {info && <p className="bp-info" role="status">{info}</p>}
            <label className="bp-label">Código de 6 números
              <span className="bp-input"><input className="bp-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="••••••" /></span>
            </label>
            {error && <p className="bp-error" role="alert">{error}</p>}
            <button className="bp-btn primary" disabled={busy || code.length !== 6}>{busy ? "Revisando…" : mode === "signup" ? "Crear mi cuenta" : "Guardar contraseña y entrar"}</button>
            <div className="bp-row-between">
              <button type="button" className="bp-link" onClick={() => { setStep("form"); setCode(""); setError(""); }}>Volver</button>
              <button type="button" className="bp-link" disabled={busy} onClick={() => void resend()}>Reenviar código</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

function BookingCard({ item, today, shop, barber, templates, busy, onStatus, onDeposit, onReceipt, onWhatsApp }: { item: Booking; today: string; shop: string; barber: string; templates: WaTemplates; busy: boolean; onStatus: (id: number, status: string, confirm?: string) => void; onDeposit: (id: number, paid: boolean) => void; onReceipt: (item: Booking) => void; onWhatsApp: (item: Booking, url: string, confirm: boolean) => void }) {
  const first = item.customerName.split(" ")[0];
  const values = { nombre: first, fecha: formatDate(item.date), hora: item.time, barbero: barber, servicio: item.serviceName, direccion: templates.address, marca: shop, reserva: String(item.id).padStart(4, "0") };
  const wa = waLink(item.customerPhone, waText(templates.confirm, values));
  const remind = waLink(item.customerPhone, waText(templates.remind, values));
  const reschedule = waLink(item.customerPhone, waText(templates.reschedule, values));
  const past = item.date <= today;
  const cancelled = item.status === "cancelled";
  return (
    <article className={`bp-booking status-${item.status}`}>
      <div className="bp-booking-time"><strong>{item.time}</strong><span>{item.duration} min</span></div>
      <div className="bp-booking-main">
        <div className="bp-booking-head">
          <h3>{item.customerName}</h3>
          <span className={`bp-badge s-${item.status}`}>{STATUS_LABEL[item.status] ?? item.status}</span>
        </div>
        <p>{item.serviceName} · {formatPrice(item.price)}{item.club && <span className="bp-badge club">Socio</span>}</p>
        {item.note && <p className="bp-note"><Scissors size={12} /> {item.note}</p>}
        {item.depositAmount > 0 && !cancelled && (
          <p className="bp-deposit">
            Abono {formatPrice(item.depositAmount)}: {item.depositMp ? <b className="ok">pagado con Mercado Pago</b> : item.depositPaid ? <b className="ok">recibido</b> : item.hasReceipt ? <b className="review">comprobante por revisar</b> : <b className="due">pendiente</b>}
            {item.hasReceipt && <button type="button" className="bp-link" onClick={() => onReceipt(item)}>Ver comprobante</button>}
          </p>
        )}
        {!cancelled && item.waConfirmedAt && <p className="bp-wa-sent"><Check size={12} /> Confirmación enviada por WhatsApp · {formatDate(item.waConfirmedAt.slice(0, 10), { day: "numeric", month: "short" })} {item.waConfirmedAt.slice(11, 16)}</p>}
        {!cancelled && !wa && <p className="bp-note">El teléfono del cliente no parece un celular chileno: no podemos abrir WhatsApp.</p>}
        {!cancelled && (
          <div className="bp-actions">
            <a className="bp-btn small" href={`tel:${item.customerPhone.replace(/[^\d+]/g, "")}`}><Phone size={14} /> Llamar</a>
            {wa && item.date >= today && <button type="button" className="bp-btn small wa" onClick={() => onWhatsApp(item, wa, true)}><WhatsAppIcon size={14} /> {item.waConfirmedAt ? "Confirmar de nuevo" : "Confirmar por WhatsApp"}</button>}
            {remind && !past && <button type="button" className="bp-btn small wa" onClick={() => onWhatsApp(item, remind, false)}><WhatsAppIcon size={14} /> Recordar</button>}
            {reschedule && !past && <button type="button" className="bp-btn small wa" onClick={() => onWhatsApp(item, reschedule, false)}><WhatsAppIcon size={14} /> Reprogramar</button>}
            {past && item.status !== "attended" && <button type="button" className="bp-btn small" disabled={busy} onClick={() => onStatus(item.id, "attended")}><Check size={14} /> Asistió</button>}
            {past && item.status !== "no_show" && <button type="button" className="bp-btn small" disabled={busy} onClick={() => onStatus(item.id, "no_show")}><X size={14} /> No vino</button>}
            {item.status !== "confirmed" && <button type="button" className="bp-btn small" disabled={busy} onClick={() => onStatus(item.id, "confirmed")}>Deshacer</button>}
            {item.depositAmount > 0 && <button type="button" className="bp-btn small" disabled={busy} onClick={() => onDeposit(item.id, !item.depositPaid)}>{item.depositPaid ? "Abono pendiente" : "Abono recibido"}</button>}
            {!past && <button type="button" className="bp-btn small danger" disabled={busy} onClick={() => onStatus(item.id, "cancelled", `¿Cancelar la reserva de ${item.customerName}? La hora vuelve a quedar libre. Avísale al cliente.`)}>Cancelar</button>}
          </div>
        )}
      </div>
    </article>
  );
}

function Agenda({ data, busy, act, onReceipt, onWhatsApp, shop, templates }: { data: Data; busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string) => void; onReceipt: (item: Booking) => void; onWhatsApp: (item: Booking, url: string, confirm: boolean) => void; shop: string; templates: WaTemplates }) {
  const [view, setView] = useState<"today" | "upcoming" | "past">("today");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const { today } = data;
  const words = query.trim().toLowerCase();
  const digits = query.replace(/\D/g, "");
  const list = data.bookings.filter(
    (item) =>
      (view === "today" ? item.date === today : view === "upcoming" ? item.date > today : item.date < today) &&
      (status === "all" || item.status === status || (status === "deposit" && item.depositAmount > 0 && !item.depositPaid && item.status !== "cancelled")) &&
      (!words || item.customerName.toLowerCase().includes(words) || item.serviceName.toLowerCase().includes(words) || (digits.length >= 3 && item.customerPhone.replace(/\D/g, "").includes(digits))),
  );
  const ordered = view === "past" ? [...list].reverse() : list;
  const todayCount = data.bookings.filter((item) => item.date === today && item.status !== "cancelled").length;
  const toReview = data.bookings.filter((item) => item.date >= today && item.status !== "cancelled" && item.depositAmount > 0 && !item.depositPaid && item.hasReceipt).length;
  const groups = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const item of ordered) map.set(item.date, [...(map.get(item.date) ?? []), item]);
    return Array.from(map.entries());
  }, [ordered]);
  const onStatus = (id: number, status: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    act("setStatus", { id, status }, status === "cancelled" ? "Reserva cancelada." : "Listo, quedó marcado.");
  };
  return (
    <section>
      <div className="bp-summary"><div><strong>{todayCount}</strong><span>{todayCount === 1 ? "reserva hoy" : "reservas hoy"}</span></div><div><strong>{data.bookings.filter((item) => item.date > today && item.status !== "cancelled").length}</strong><span>próximas</span></div></div>
      {toReview > 0 && <p className="bp-info" role="status">{toReview === 1 ? "Tienes 1 comprobante de abono por revisar: ábrelo y, si el pago está bien, marca \"Abono recibido\"." : `Tienes ${toReview} comprobantes de abono por revisar: ábrelos y, si el pago está bien, marca "Abono recibido".`}</p>}
      <div className="bp-seg" role="tablist">
        {([["today", "Hoy"], ["upcoming", "Próximas"], ["past", "Anteriores"]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? "active" : ""} onClick={() => setView(id)}>{label}</button>)}
      </div>
      <div className="bp-filters">
        <span className="bp-input"><Search size={15} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar cliente, servicio o teléfono" aria-label="Buscar" /></span>
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filtrar por estado">
          <option value="all">Todas</option>
          <option value="confirmed">Confirmadas</option>
          <option value="attended">Asistió</option>
          <option value="no_show">No vino</option>
          <option value="cancelled">Canceladas</option>
          <option value="deposit">Abono pendiente</option>
        </select>
      </div>
      {groups.length === 0 && <p className="bp-empty">{words || status !== "all" ? "Ninguna reserva coincide con el filtro." : view === "today" ? "No tienes reservas hoy." : view === "upcoming" ? "Aún no tienes reservas próximas." : "Sin reservas en los últimos 90 días."}</p>}
      {groups.map(([date, items]) => (
        <div key={date} className="bp-day">
          {view !== "today" && <h2 className="bp-day-title">{formatDate(date)}</h2>}
          {items.map((item) => <BookingCard key={item.id} item={item} today={today} shop={shop} barber={data.profile.name} templates={templates} busy={busy} onStatus={onStatus} onDeposit={(id, paid) => act("setDepositPaid", { id, paid }, paid ? "Abono marcado como recibido." : "Abono marcado como pendiente.")} onReceipt={onReceipt} onWhatsApp={onWhatsApp} />)}
        </div>
      ))}
    </section>
  );
}

function Hours({ data, busy, act }: { data: Data; busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string, after?: () => void) => void }) {
  const own = data.profile.schedule;
  const [custom, setCustom] = useState(Boolean(own));
  const [days, setDays] = useState<DaySchedule[]>(() => (own ?? data.shopSchedule).map((day) => ({ ...day })));
  const update = (index: number, patch: Partial<DaySchedule>) => setDays((current) => current.map((day, i) => (i === index ? { ...day, ...patch } : day)));
  const blank = { startDate: data.today, endDate: data.today, allDay: true, startTime: "13:00", endTime: "15:00", reason: "" };
  const [off, setOff] = useState(blank);
  return (
    <section>
      <form className="bp-card" onSubmit={(event) => { event.preventDefault(); act("saveSchedule", { schedule: custom ? days : null }, custom ? "Tu horario quedó guardado. Las reservas ya lo respetan." : "Ahora sigues el horario del local."); }}>
        <h2><Clock3 size={17} /> Mi horario semanal</h2>
        <label className="bp-check"><input type="checkbox" checked={custom} onChange={(event) => setCustom(event.target.checked)} /> Tengo mi propio horario (si no, uso el del local)</label>
        {WEEK_ORDER.map((index) => {
          const day = custom ? days[index] : data.shopSchedule[index];
          return (
            <div className="bp-hours-row" key={index}>
              <strong>{DAY_NAMES[index]}</strong>
              <label className="bp-check"><input type="checkbox" disabled={!custom} checked={Boolean(day?.open)} onChange={(event) => update(index, { open: event.target.checked })} /> Trabajo</label>
              {day?.open ? <span className="bp-times"><input type="time" disabled={!custom} value={day.start} onChange={(event) => update(index, { start: event.target.value })} aria-label={`${DAY_NAMES[index]} desde`} /> a <input type="time" disabled={!custom} value={day.end} onChange={(event) => update(index, { end: event.target.value })} aria-label={`${DAY_NAMES[index]} hasta`} /></span> : <span className="bp-muted">Libre</span>}
            </div>
          );
        })}
        <button className="bp-btn primary" disabled={busy}>Guardar horario</button>
      </form>

      <form className="bp-card" onSubmit={(event) => { event.preventDefault(); act("addTimeOff", { input: off }, "Bloqueo agregado: nadie podrá reservar contigo en ese tiempo.", () => setOff(blank)); }}>
        <h2><Ban size={17} /> Días libres y bloqueos</h2>
        <p className="bp-muted">Vacaciones, un trámite, la hora de almuerzo… Las reservas que ya existan en ese tiempo no se borran: avísale a esos clientes.</p>
        <div className="bp-grid2">
          <label className="bp-label">Desde<input type="date" min={data.today} value={off.startDate} onChange={(event) => setOff({ ...off, startDate: event.target.value, endDate: off.endDate < event.target.value ? event.target.value : off.endDate })} /></label>
          <label className="bp-label">Hasta<input type="date" min={off.startDate} value={off.endDate} onChange={(event) => setOff({ ...off, endDate: event.target.value })} /></label>
        </div>
        <label className="bp-check"><input type="checkbox" checked={off.allDay} onChange={(event) => setOff({ ...off, allDay: event.target.checked })} /> Todo el día</label>
        {!off.allDay && <div className="bp-grid2"><label className="bp-label">Desde las<input type="time" value={off.startTime} onChange={(event) => setOff({ ...off, startTime: event.target.value })} /></label><label className="bp-label">Hasta las<input type="time" value={off.endTime} onChange={(event) => setOff({ ...off, endTime: event.target.value })} /></label></div>}
        <label className="bp-label">Motivo (opcional)<input maxLength={120} value={off.reason} onChange={(event) => setOff({ ...off, reason: event.target.value })} placeholder="Ej: vacaciones" /></label>
        <button className="bp-btn primary" disabled={busy}><Plus size={15} /> Agregar bloqueo</button>
        {data.blocks.length > 0 && (
          <ul className="bp-blocks">
            {data.blocks.map((block) => (
              <li key={block.id}>
                <div><strong>{block.startDate === block.endDate ? formatDate(block.startDate, { weekday: "short", day: "numeric", month: "short" }) : `${formatDate(block.startDate, { day: "numeric", month: "short" })} al ${formatDate(block.endDate, { day: "numeric", month: "short" })}`}</strong><span>{block.startTime ? `${block.startTime}–${block.endTime}` : "Todo el día"}{block.reason && ` · ${block.reason}`}{!block.own && " · cierre del local"}</span></div>
                {block.own && <button type="button" className="bp-icon-btn" disabled={busy} aria-label="Quitar bloqueo" onClick={() => act("deleteTimeOff", { id: block.id }, "Bloqueo quitado.")}><Trash2 size={15} /></button>}
              </li>
            ))}
          </ul>
        )}
      </form>
    </section>
  );
}

function ProfileForm({ data, busy, act, onError }: { data: Data; busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string) => void; onError: (text: string) => void }) {
  const [form, setForm] = useState({ name: data.profile.name, role: data.profile.role, photo: data.profile.photo, paymentInstructions: data.profile.paymentInstructions });
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  async function upload(file?: File) {
    if (!file) return;
    setUploading(true);
    try {
      const image = await shrinkImage(file).catch(() => file);
      const body = new FormData();
      body.append("file", image, "foto.jpg");
      const token = appMode() ? storedToken() : "";
      const response = await fetch("/api/barbero/upload", { method: "POST", body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const answer = await response.json().catch(() => null);
      if (!response.ok || !answer?.url) throw new Error(answer?.error || "No pudimos subir la foto.");
      setForm((current) => ({ ...current, photo: answer.url }));
    } catch (error) {
      onError(error instanceof Error ? error.message : "No pudimos subir la foto.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  return (
    <form className="bp-card" onSubmit={(event) => { event.preventDefault(); act("saveProfile", { input: form }, "Perfil guardado. Ya se ve en el sitio."); }}>
      <h2><UserRound size={17} /> Mi perfil</h2>
      <div className="bp-profile-photo">
        {form.photo ? <Image src={form.photo} alt="Tu foto" width={120} height={150} unoptimized /> : <span>{form.name.slice(0, 1)}</span>}
        <div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(event) => upload(event.target.files?.[0])} />
          <button type="button" className="bp-btn small" disabled={uploading} onClick={() => fileRef.current?.click()}><Upload size={14} /> {uploading ? "Subiendo…" : form.photo ? "Cambiar foto" : "Subir foto"}</button>
          <p className="bp-muted">Se ve en la sección del equipo del sitio. Recuerda guardar.</p>
        </div>
      </div>
      <label className="bp-label">Nombre que ven los clientes<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label className="bp-label">Especialidad<input maxLength={80} value={form.role} placeholder="Ej: Especialista en fade" onChange={(event) => setForm({ ...form, role: event.target.value })} /></label>
      <label className="bp-label">Datos para transferirte el abono<textarea maxLength={1000} rows={4} value={form.paymentInstructions} placeholder={"Banco, tipo y número de cuenta\nNombre y RUT\nCorreo para el comprobante"} onChange={(event) => setForm({ ...form, paymentInstructions: event.target.value })} /></label>
      <p className="bp-muted">Tu correo de acceso ({data.profile.email}) solo lo cambia el dueño del local. Si lo cambia, tendrás que crear tu cuenta de nuevo con el correo nuevo.</p>
      <button className="bp-btn primary" disabled={busy || uploading}>Guardar perfil</button>
    </form>
  );
}

function DepositForm({ data, busy, act }: { data: Data; busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string) => void }) {
  const own = data.profile.depositAmount;
  const [mode, setMode] = useState<"shop" | "off" | "own">(own === null ? "shop" : own === 0 ? "off" : "own");
  const [amount, setAmount] = useState(own && own > 0 ? String(own) : "3000");
  const shopDeposit = data.shop.depositAmount;
  return (
    <form className="bp-card" onSubmit={(event) => { event.preventDefault(); act("saveDeposit", { input: { mode, amount: Number(amount.replace(/\D/g, "")) } }, "Tu abono quedó guardado. Las reservas nuevas contigo ya lo usan."); }}>
      <h2><Wallet size={17} /> Mi abono</h2>
      <p className="bp-muted">Lo que el cliente transfiere para asegurar su hora contigo. El resto lo paga en el local. No se cobra nada por la app: el cliente te transfiere y sube el comprobante.</p>
      <label className="bp-check"><input type="radio" name="deposit" checked={mode === "shop"} onChange={() => setMode("shop")} /> Usar el del local ({shopDeposit > 0 ? formatPrice(shopDeposit) : "sin abono"})</label>
      <label className="bp-check"><input type="radio" name="deposit" checked={mode === "own"} onChange={() => setMode("own")} /> Mi propio monto</label>
      {mode === "own" && <label className="bp-label">Monto en pesos<input inputMode="numeric" required value={amount} onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))} placeholder="3000" /></label>}
      <label className="bp-check"><input type="radio" name="deposit" checked={mode === "off"} onChange={() => setMode("off")} /> No pedir abono</label>
      {mode !== "off" && !data.profile.paymentInstructions.trim() && <p className="bp-info">Escribe abajo tus datos para transferirte; si no, el cliente verá los del local.</p>}
      <button className="bp-btn primary" disabled={busy}>Guardar abono</button>
    </form>
  );
}

function ClientCard({ client, busy, onSave, templates, shop, barber }: { client: Client; busy: boolean; onSave: (key: string, notes: string) => void; templates: WaTemplates; shop: string; barber: string }) {
  const [notes, setNotes] = useState(client.notes);
  const [open, setOpen] = useState(false);
  const first = client.name.split(" ")[0];
  const wa = waLink(client.phone, `Hola ${first}, te escribe ${barber} de ${shop}.`);
  const day = (date: string | null) => (date ? formatDate(date, { day: "numeric", month: "short", year: "numeric" }) : "—");
  void templates;
  return (
    <article className="bp-client">
      <div className="bp-booking-head">
        <h3>{client.name}</h3>
        {client.noShows > 0 && <span className="bp-badge s-no_show">{client.noShows} {client.noShows === 1 ? "falta" : "faltas"}</span>}
      </div>
      <p className="bp-muted">{client.phone}{client.email && ` · ${client.email}`}</p>
      <div className="bp-client-stats">
        <span><b>{client.visits}</b> {client.visits === 1 ? "visita" : "visitas"}</span>
        <span>Última: <b>{day(client.lastVisit)}</b></span>
        {client.nextVisit && <span>Próxima: <b>{day(client.nextVisit)}</b></span>}
        {client.spent > 0 && <span>Total: <b>{formatPrice(client.spent)}</b></span>}
      </div>
      {client.notes && !open && <p className="bp-note">{client.notes}</p>}
      <div className="bp-actions">
        <a className="bp-btn small" href={`tel:${client.phone.replace(/[^\d+]/g, "")}`}><Phone size={14} /> Llamar</a>
        {wa && <button type="button" className="bp-btn small wa" onClick={() => openExternal(wa)}><WhatsAppIcon size={14} /> WhatsApp</button>}
        <button type="button" className="bp-btn small" onClick={() => setOpen(!open)}>{open ? "Cerrar notas" : client.notes ? "Editar notas" : "Agregar nota"}</button>
      </div>
      {open && (
        <form className="bp-form" onSubmit={(event) => { event.preventDefault(); onSave(client.key, notes); setOpen(false); }}>
          <label className="bp-label">Notas privadas (solo tú las ves)<textarea rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ej: fade bajo, número 2 a los lados, le gusta conversar de fútbol" /></label>
          <button className="bp-btn primary small" disabled={busy}>Guardar nota</button>
        </form>
      )}
    </article>
  );
}

function Clients({ data, onError, onNotice }: { data: Data; onError: (text: string) => void; onNotice: (text: string) => void }) {
  const [clients, setClients] = useState<Client[] | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "visits" | "noShows">("recent");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => call("clients").then((answer) => { if (answer.ok && answer.clients) setClients(answer.clients); else onError(answer.error ?? "No pudimos cargar tus clientes."); }), [onError]);
  useEffect(() => { void load(); }, [load]);
  const words = query.trim().toLowerCase();
  const digits = query.replace(/\D/g, "");
  const list = (clients ?? [])
    .filter((item) => !words || item.name.toLowerCase().includes(words) || item.email.toLowerCase().includes(words) || (digits.length >= 3 && item.phone.replace(/\D/g, "").includes(digits)))
    .sort((a, b) => (sort === "visits" ? b.visits - a.visits : sort === "noShows" ? b.noShows - a.noShows : 0));
  async function save(key: string, notes: string) {
    setBusy(true);
    const answer = await call("saveClientNote", { key, notes });
    setBusy(false);
    if (!answer.ok) { onError(answer.error ?? "No pudimos guardar la nota."); return; }
    setClients((current) => (current ?? []).map((item) => (item.key === key ? { ...item, notes: notes.trim() } : item)));
    onNotice("Nota guardada.");
  }
  return (
    <section>
      <div className="bp-summary"><div><strong>{clients?.length ?? "…"}</strong><span>clientes contigo</span></div><div><strong>{clients ? clients.filter((item) => item.noShows > 0).length : "…"}</strong><span>con faltas</span></div></div>
      <div className="bp-filters">
        <span className="bp-input"><Search size={15} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre, teléfono o correo" aria-label="Buscar cliente" /></span>
        <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} aria-label="Ordenar">
          <option value="recent">Recientes</option>
          <option value="visits">Más visitas</option>
          <option value="noShows">Más faltas</option>
        </select>
      </div>
      {clients === null && <p className="bp-muted" role="status">Cargando tus clientes…</p>}
      {clients && list.length === 0 && <p className="bp-empty">{clients.length ? "Ningún cliente coincide con la búsqueda." : "Aún no tienes clientes. Aparecen aquí cuando alguien reserva contigo."}</p>}
      {list.map((client) => <ClientCard key={client.key} client={client} busy={busy} onSave={save} templates={data.templates} shop={data.shop.brand || data.shop.name} barber={data.profile.name.split(" ")[0]} />)}
    </section>
  );
}

const monthLabel = (month: string) => new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

function StatsView({ stats }: { stats: Stats }) {
  const block = (title: string, figures: Figures) => (
    <div className="bp-card">
      <h2><BarChart3 size={17} /> {title}</h2>
      <div className="bp-stats">
        <div><strong>{figures.reservations}</strong><span>reservas</span></div>
        <div><strong>{formatPrice(figures.revenue)}</strong><span>ingresos estimados</span></div>
        <div><strong>{figures.attended}</strong><span>asistieron</span></div>
        <div><strong>{figures.noShow}</strong><span>no vinieron</span></div>
        <div><strong>{figures.cancelled}</strong><span>canceladas</span></div>
        <div><strong>{formatPrice(figures.depositsPaid)}</strong><span>abonos recibidos</span></div>
      </div>
    </div>
  );
  return (
    <section>
      {block(`Este mes · ${monthLabel(stats.month)}`, stats.current)}
      {block(`Mes anterior · ${monthLabel(stats.previousMonth)}`, stats.previous)}
      <p className="bp-muted">Cuentan tus reservas por la fecha de la hora. Los ingresos son una estimación: suman el precio de las reservas que no se cancelaron ni quedaron como “no vino”.</p>
    </section>
  );
}

function PasswordForm({ busy, act }: { busy: boolean; act: (action: string, payload: Record<string, unknown>, success: string, after?: () => void) => void }) {
  const blank = { current: "", password: "", confirm: "" };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState("");
  return (
    <form className="bp-card" onSubmit={(event) => {
      event.preventDefault();
      setError("");
      if (form.password.length < 8) { setError("La contraseña nueva debe tener al menos 8 caracteres."); return; }
      if (form.password !== form.confirm) { setError("Las contraseñas nuevas no coinciden."); return; }
      act("changePassword", form, "Contraseña cambiada. Se cerró tu sesión en tus otros dispositivos.", () => setForm(blank));
    }}>
      <h2><Lock size={17} /> Cambiar contraseña</h2>
      <PasswordInput label="Contraseña actual" value={form.current} onChange={(current) => setForm({ ...form, current })} autoComplete="current-password" />
      <PasswordInput label="Contraseña nueva (mínimo 8)" value={form.password} onChange={(password) => setForm({ ...form, password })} autoComplete="new-password" />
      <PasswordInput label="Repite la contraseña nueva" value={form.confirm} onChange={(confirm) => setForm({ ...form, confirm })} autoComplete="new-password" />
      {error && <p className="bp-error" role="alert">{error}</p>}
      <button className="bp-btn primary" disabled={busy}>Cambiar contraseña</button>
    </form>
  );
}

export default function BarberApp() {
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "login" | "ready" | "error">("loading");
  const [tab, setTab] = useState<"agenda" | "clients" | "hours" | "stats" | "profile">("agenda");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [receipt, setReceipt] = useState<{ url: string; title: string } | null>(null);
  const [fresh, setFresh] = useState(0);
  const latest = useRef(0);
  const brand = data?.shop.brand || data?.shop.name || "";
  const shop = brand || "la barbería";
  const templates = data?.templates ?? { confirm: "", remind: "", reschedule: "", address: "" };
  const showError = useCallback((text: string) => setNotice({ ok: false, text }), []);
  const showNotice = useCallback((text: string) => setNotice({ ok: true, text }), []);

  const signOut = useCallback(() => { storeToken(""); tellApp({ type: "logout" }); setData(null); setState("login"); }, []);

  const load = useCallback(() => call("state").then((answer) => {
    if (answer.ok && answer.profile) {
      setData(answer as Data);
      latest.current = Math.max(latest.current, answer.latestId ?? 0);
      setState("ready");
      if (appMode()) tellApp({ type: "session", token: storedToken(), barber: answer.profile.name, latestId: answer.latestId ?? 0 });
    } else if (answer.expired) {
      if (appMode()) tellApp({ type: "logout" });
      setState("login");
    } else setState("error");
  }), []);

  useEffect(() => { void load(); }, [load]);

  // While the portal is open: check every 30 s, show new reservations and, on the web, a notification.
  useEffect(() => {
    if (state !== "ready") return;
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const token = appMode() ? storedToken() : "";
      const response = await fetch(`/api/barbero/poll?after=${latest.current}`, { cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => null);
      if (!response) return;
      if (response.status === 401) { signOut(); return; }
      const answer = await response.json().catch(() => null);
      if (!answer?.ok) return;
      latest.current = Math.max(latest.current, answer.latestId ?? 0);
      if (answer.bookings?.length) {
        setFresh((value) => value + answer.bookings.length);
        if (!appMode() && "Notification" in window && Notification.permission === "granted") {
          for (const item of answer.bookings) {
            try { new Notification("Nueva reserva", { body: `${item.customerName}, ${item.serviceName}, ${formatDate(item.date, { weekday: "short", day: "numeric", month: "short" })} ${item.time}`, icon: "/icons/icon-192.png", tag: `reserva-${item.id}` }); } catch { /* some browsers need a service worker */ }
          }
        }
        void load();
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [state, load, signOut]);

  const act = useCallback((action: string, payload: Record<string, unknown>, success: string, after?: () => void) => {
    setBusy(true); setNotice(null);
    void call(action, payload).then((answer) => {
      setBusy(false);
      if (answer.expired) { signOut(); return; }
      if (!answer.ok) { setNotice({ ok: false, text: answer.error ?? "No pudimos guardar." }); return; }
      if (answer.profile) setData(answer as Data);
      setNotice({ ok: true, text: success });
      after?.();
    });
  }, [signOut]);

  /** Opens WhatsApp with the ready-made message; the confirmation is also remembered on the reservation. */
  function sendWhatsApp(item: Booking, url: string, confirm: boolean) {
    openExternal(url);
    if (!confirm) return;
    void call("markWhatsAppConfirmed", { id: item.id }).then((answer) => {
      if (answer.expired) { signOut(); return; }
      if (answer.ok) void load();
    });
  }

  async function openReceipt(item: Booking) {
    const token = appMode() ? storedToken() : "";
    const response = await fetch("/api/barbero/receipt", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ id: item.id }) }).catch(() => null);
    if (!response?.ok) { setNotice({ ok: false, text: "No pudimos abrir el comprobante." }); return; }
    setReceipt({ url: URL.createObjectURL(await response.blob()), title: `Comprobante de ${item.customerName}` });
  }

  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 4500); return () => window.clearTimeout(timer); }, [notice]);

  if (state === "loading") return <main className="bp-auth"><p className="bp-muted" role="status">Cargando tu agenda…</p></main>;
  if (state === "error") return <main className="bp-auth"><div className="bp-auth-card"><p>No pudimos cargar el portal. Revisa tu conexión.</p><button type="button" className="bp-btn primary" onClick={() => { setState("loading"); void load(); }}>Reintentar</button></div></main>;
  if (state === "login" || !data) return <Auth onDone={(next) => { setData(next); latest.current = next.latestId; setState("ready"); }} />;

  const webNotifications = !appMode() && typeof window !== "undefined" && "Notification" in window && Notification.permission === "default";

  return (
    <div className="bp-app">
      <header className="bp-header">
        <div>
          <span className="bp-kicker">{brand || "Portal de barberos"}</span>
          <strong>Hola, {data.profile.name.split(" ")[0]}</strong>
        </div>
        <div className="bp-header-actions">
          {appMode() && <button type="button" className="bp-icon-btn light" aria-label="Ajustes de la app" onClick={() => tellApp({ type: "openSettings" })}><Settings size={17} /></button>}
          <button type="button" className="bp-icon-btn light" aria-label="Actualizar" onClick={() => { setFresh(0); void load(); }}><RefreshCw size={17} />{fresh > 0 && <span className="bp-dot">{fresh}</span>}</button>
          <button type="button" className="bp-icon-btn light" aria-label="Salir" onClick={() => { void call("logout").then(signOut); }}><LogOut size={17} /></button>
        </div>
      </header>
      {data.shop.suspended && <p className="bp-banner warn">La página de {shop} está suspendida: por ahora los clientes no pueden reservar. Habla con el dueño del local.</p>}
      {webNotifications && <button type="button" className="bp-banner" onClick={() => { void Notification.requestPermission().then(() => setFresh((value) => value)); }}><Bell size={15} /> Activar avisos de reservas nuevas en este navegador (mientras el portal esté abierto)</button>}
      <main className="bp-main">
        {tab === "agenda" && <Agenda data={data} busy={busy} act={act} onReceipt={openReceipt} onWhatsApp={sendWhatsApp} shop={shop} templates={templates} />}
        {tab === "clients" && <Clients data={data} onError={showError} onNotice={showNotice} />}
        {tab === "hours" && <Hours key={`${data.profile.id}-${JSON.stringify(data.profile.schedule)}`} data={data} busy={busy} act={act} />}
        {tab === "stats" && data.stats && <StatsView stats={data.stats} />}
        {tab === "profile" && <><DepositForm key={`deposit-${data.profile.depositAmount}`} data={data} busy={busy} act={act} /><ProfileForm data={data} busy={busy} act={act} onError={showError} /><PasswordForm busy={busy} act={act} /></>}
      </main>
      <nav className="bp-tabbar" aria-label="Secciones">
        <button type="button" className={tab === "agenda" ? "active" : ""} onClick={() => { setTab("agenda"); setFresh(0); }}><CalendarDays size={20} /><span>Agenda</span></button>
        <button type="button" className={tab === "clients" ? "active" : ""} onClick={() => setTab("clients")}><Users size={20} /><span>Clientes</span></button>
        <button type="button" className={tab === "hours" ? "active" : ""} onClick={() => setTab("hours")}><Clock3 size={20} /><span>Horario</span></button>
        <button type="button" className={tab === "stats" ? "active" : ""} onClick={() => setTab("stats")}><BarChart3 size={20} /><span>Cifras</span></button>
        <button type="button" className={tab === "profile" ? "active" : ""} onClick={() => setTab("profile")}><UserRound size={20} /><span>Perfil</span></button>
      </nav>
      {notice && <p className={`bp-toast ${notice.ok ? "ok" : "error"}`} role="status">{notice.text}</p>}
      {receipt && (
        <div className="bp-viewer" role="dialog" aria-modal="true" aria-label={receipt.title} onClick={() => { URL.revokeObjectURL(receipt.url); setReceipt(null); }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private image held in memory */}
          <img src={receipt.url} alt={receipt.title} />
          <button type="button" className="bp-btn">Cerrar</button>
        </div>
      )}
    </div>
  );
}
