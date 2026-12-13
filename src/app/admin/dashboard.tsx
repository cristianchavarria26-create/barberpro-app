"use client";

import { useCallback, useState, useTransition, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { Ban, BellRing, CalendarDays, Camera, Clock3, CreditCard, Crown, ExternalLink, LogOut, MapPin, Palette, Pencil, Plus, Scissors, Star, Trash2, TrendingUp, Users, Wallet } from "lucide-react";
import AlertsPanel from "./alerts-panel";
import { adminCall, setToken, type Result } from "./api";
import ClubPanel from "./club-panel";
import { GalleryPanel, SocialPanel } from "./gallery-panel";
import { LiveAlerts, useLiveBookings } from "./live-alerts";
import BillingPanel, { billingLine, type Billing } from "./billing-panel";
import MercadoPagoPanel, { type ShopMercadoPago } from "./mp-panel";
import BlocksPanel, { type AdminBlock } from "./blocks-panel";
import BrandPanel from "./brand-panel";
import { PhotoPicker } from "./photo-picker";
import ReviewsPanel, { type AdminReview } from "./reviews-panel";
import StatsPanel from "./stats-panel";
import { DAY_NAMES, DEFAULT_PHOTOS, WEEK_ORDER, formatDate, type DaySchedule, type SiteSettings } from "@/lib/booking";
import AiAdvisorPanel from "./ai-advisor-panel";
import { TEXT_FIELDS, TEXT_GROUPS, cleanText, resolveTexts } from "@/lib/texts";

export type Run = (action: () => Promise<Result>, success: string, after?: () => void) => void;
export type PanelProps = { run: Run; pending: boolean };
type AdminService = { id: number; name: string; description: string; duration: number; price: number; active: boolean };
type AdminBarber = { id: number; name: string; role: string; photo: string; email: string; active: boolean; hasPayment: boolean; ownHours: boolean; hasAccount: boolean };
/** An occupied time, with no customer data: used to warn how many reservations a new closure overlaps. */
export type AdminSlot = { barberId: number; barberName: string; date: string; time: string; duration: number };
export type Overview = {
  today: number;
  week: number;
  upcoming: number;
  receiptsToReview: number;
  depositsWaiting: number;
  depositsMp: number;
  perBarber: { barberId: number; today: number; week: number; upcoming: number }[];
  latest: { id: number; barberName: string; serviceName: string; date: string; time: string; status: string; createdAt: string; depositAmount: number; depositPaid: boolean; hasReceipt: boolean; depositMp: boolean }[];
};
export type AdminData = {
  email: string;
  isSuperAdmin: boolean;
  shop: { id: number; slug: string; name: string; planStatus: "active" | "trial" | "suspended" };
  billing: Billing;
  mercadoPago: ShopMercadoPago | null;
  settings: SiteSettings;
  services: AdminService[];
  barbers: AdminBarber[];
  overview: Overview;
  slots: AdminSlot[];
  today: string;
  notify: { email: boolean; sms: boolean };
  reviews: AdminReview[];
  blocks: AdminBlock[];
  push: { ready: boolean; publicKey: string };
  pushDevices: number;
  latestAppointmentId: number;
};

/** How a reservation's deposit stands: paid with Mercado Pago, receipt uploaded, marked as received, or pending. */
const depositLabel = (item: { depositPaid: boolean; hasReceipt: boolean; depositMp: boolean }) =>
  item.depositMp ? "pagado con Mercado Pago" : item.depositPaid ? "recibido" : item.hasReceipt ? "comprobante por revisar" : "pendiente";

const saveService = (input: object) => adminCall("saveService", { input });
const deleteService = (id: number) => adminCall("deleteService", { id });
const saveBarber = (input: object) => adminCall("saveBarber", { input });
const deleteBarber = (id: number) => adminCall("deleteBarber", { id });
const saveSettings = (input: object) => adminCall("saveSettings", { input });
const saveSchedule = (schedule: DaySchedule[]) => adminCall("saveSchedule", { schedule });
const saveSitePhoto = (slot: string, url: string) => adminCall("saveSitePhoto", { slot, url });
const saveTexts = (input: object) => adminCall("saveTexts", { input });

const TABS = [
  { id: "resumen", label: "Resumen", icon: CalendarDays, help: "La barbería de un vistazo: cuántas reservas hay hoy y en la semana, cuántas tiene cada barbero y las últimas que llegaron. Los datos de cada cliente, la agenda, los comprobantes y la asistencia los ve cada barbero en su app." },
  { id: "club", label: "Club", icon: Crown, help: "Los socios del club de clientes: sus visitas, sus premios y tus notas. También eliges los premios y los textos de la sección." },
  { id: "avisos", label: "Avisos", icon: BellRing, help: "Cómo te enteras de cada reserva nueva: sonido y aviso en el panel, notificaciones en tu celular o computador, y WhatsApp automático." },
  { id: "bloqueos", label: "Cierres del local", icon: Ban, help: "Cierra la barbería completa: un feriado, vacaciones del local o un evento. Nadie podrá reservar en esas horas. Los días libres de cada barbero los bloquea él en su app." },
  { id: "estadisticas", label: "Estadísticas", icon: TrendingUp, help: "Cómo va el mes: reservas, ingresos estimados, clientes nuevos, cancelaciones y los totales de cada barbero." },
  { id: "servicios", label: "Servicios y precios", icon: Scissors, help: "Cambia nombres, precios y duración. Los cambios se ven en el sitio al guardar." },
  { id: "barberos", label: "Equipo", icon: Users, help: "Agrega o quita barberos, y edita el nombre, la especialidad y la foto con que aparece cada uno en tu página y en la reserva. Con un correo, cada barbero crea su cuenta en la app BarberPro Barberos (o en /barbero) para ver su agenda y manejar su horario y su abono." },
  { id: "horarios", label: "Horarios", icon: Clock3, help: "Define qué días abre el local y a qué hora. Es el horario de los barberos que no tienen uno propio (cada uno puede definir el suyo en su app)." },
  { id: "mercadopago", label: "Mercado Pago", icon: Wallet, help: "Conecta tu propia cuenta de Mercado Pago para que tus clientes paguen el abono con tarjeta y el dinero llegue directo a ti." },
  { id: "local", label: "Dirección y abono", icon: MapPin, help: "Los datos de contacto del local y el abono general. Cada barbero puede cambiar su propio abono (o no pedirlo) desde su app." },
  { id: "fotos", label: "Fotos", icon: Camera, help: "Las fotos principales del sitio y la galería de cortes. La foto de cada barbero se cambia en Equipo (o él mismo desde su app); la de cada servicio, en Servicios y precios." },
  { id: "textos", label: "Textos", icon: Pencil, help: "Todo lo que se lee en el sitio. Cambia lo que quieras y guarda; un texto vacío simplemente no se muestra." },
  { id: "resenas", label: "Reseñas", icon: Star, help: "Lo que escriben tus clientes. Tú eliges cuáles se muestran en la página." },
  { id: "apariencia", label: "Apariencia", icon: Palette, help: "Colores, tipografías, forma de los botones y logo del sitio, con vista previa." },
  { id: "plan", label: "Plan y pago", icon: CreditCard, help: "El estado de tu plan BarberPro, los días que quedan de prueba o la fecha del próximo cobro, y los planes para pagar con tarjeta en Mercado Pago." },
] as const;
type TabId = (typeof TABS)[number]["id"];

const SITE_PHOTOS = [
  { slot: "heroImage", title: "Portada", help: "La imagen grande al entrar al sitio.", action: "Cambiar portada" },
  { slot: "aboutImage", title: "El club", help: "Acompaña la sección sobre la barbería.", action: "Cambiar foto del club" },
  { slot: "visitImage", title: "El local", help: "Se muestra junto a la dirección.", action: "Cambiar foto del local" },
] as const;

const BLANK_SERVICE = { name: "", description: "", duration: "45", price: "", active: true, photo: "", caption: "" };
const BLANK_BARBER = { name: "", role: "", photo: "", email: "", active: true };
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

const when = (date: string, time: string) => `${formatDate(date, { weekday: "short", day: "numeric", month: "short" })} ${time}`;

/** The shop at a glance: counts and one-line summaries only. Customer details live in each barber's app. */
function Summary({ overview, barbers, mailOn }: { overview: Overview; barbers: AdminBarber[]; mailOn: boolean }) {
  const nameOf = (id: number, fallback = "Barbero") => barbers.find((barber) => barber.id === id)?.name ?? fallback;
  const rows = barbers
    .filter((barber) => barber.active)
    .map((barber) => ({ barber, counts: overview.perBarber.find((item) => item.barberId === barber.id) ?? { today: 0, week: 0, upcoming: 0 } }));
  // Upcoming reservations of someone no longer on the team (or hidden) still count.
  const others = overview.perBarber.filter((item) => !rows.some((row) => row.barber.id === item.barberId));
  const noAccount = barbers.filter((barber) => barber.active && !barber.hasAccount);
  return (
    <>
      {!mailOn && <p className="admin-warning">Los correos están apagados: los clientes no reciben su reserva y los barberos no pueden crear su cuenta (necesitan un código por correo). En Dirección y abono está lo que falta.</p>}
      {noAccount.length > 0 && <p className="admin-warning">Sin cuenta en la app todavía: {noAccount.map((barber) => barber.name).join(", ")}. En Equipo puedes copiar su invitación.</p>}
      <div className="stat-grid">
        <div className="stat-card"><span>Reservas hoy</span><strong>{overview.today}</strong><small>Sin contar las canceladas</small></div>
        <div className="stat-card"><span>Próximos 7 días</span><strong>{overview.week}</strong><small>Incluye hoy</small></div>
        <div className="stat-card"><span>Todas las próximas</span><strong>{overview.upcoming}</strong><small>Desde hoy en adelante</small></div>
        <div className="stat-card"><span>Abonos por revisar</span><strong>{overview.receiptsToReview}</strong><small>{overview.depositsWaiting} sin comprobante aún{overview.depositsMp ? ` · ${overview.depositsMp} pagados con Mercado Pago` : ""} · los revisa cada barbero</small></div>
      </div>
      <div className="admin-card">
        <h2>Por barbero</h2>
        {rows.length + others.length === 0 && <p className="admin-hint">Todavía no hay barberos en el equipo.</p>}
        <ul className="overview-list">
          {rows.map(({ barber, counts }) => (
            <li key={barber.id}><strong>{barber.name}</strong><span>{counts.today} hoy · {counts.week} en 7 días · {counts.upcoming} próximas</span></li>
          ))}
          {others.map((item) => (
            <li key={item.barberId}><strong>{nameOf(item.barberId, "Otro barbero")}</strong><span>{item.today} hoy · {item.week} en 7 días · {item.upcoming} próximas</span></li>
          ))}
        </ul>
      </div>
      <div className="admin-card">
        <h2>Últimas reservas recibidas</h2>
        {overview.latest.length === 0 && <p className="admin-hint">Cuando alguien reserve en el sitio, aparecerá aquí.</p>}
        <ul className="overview-list">
          {overview.latest.map((item) => (
            <li key={item.id} className={item.status === "cancelled" ? "is-cancelled" : ""}>
              <strong>Nueva reserva con {item.barberName.split(" ")[0]}, {when(item.date, item.time)}</strong>
              <span>{item.serviceName}{item.status === "cancelled" ? " · cancelada" : ""}{item.depositAmount > 0 && item.status !== "cancelled" ? ` · abono ${depositLabel(item)}` : ""}</span>
            </li>
          ))}
        </ul>
        <p className="admin-hint">El nombre y el contacto de cada cliente, el comprobante del abono y la asistencia los ve y marca el barbero en su app.</p>
      </div>
    </>
  );
}

function ServiceForm({ service, photo, run, pending, onError }: PanelProps & { service?: AdminService; photo?: { url: string; caption: string }; onError: (text: string) => void }) {
  const [form, setForm] = useState(
    service ? { name: service.name, description: service.description, duration: String(service.duration), price: String(service.price), active: service.active, photo: photo?.url ?? "", caption: photo?.caption ?? "" } : BLANK_SERVICE,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(
      () => saveService({ id: service?.id, name: form.name, description: form.description, duration: Number(form.duration), price: Number(form.price), active: form.active, photo: form.photo, caption: form.caption }),
      service ? "Servicio actualizado." : "Servicio agregado.",
      service ? undefined : () => setForm(BLANK_SERVICE),
    );
  }

  return (
    <form className={`admin-card ${service ? "" : "is-new"}`} aria-label={service ? `Servicio ${service.name}` : "Agregar servicio"} onSubmit={submit}>
      {!service && <h2>Agregar servicio</h2>}
      <div className="admin-grid grid-service">
        <label className="admin-field">Nombre
          <input required minLength={2} maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </label>
        <label className="admin-field">Descripción
          <input maxLength={200} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </label>
        <label className="admin-field">Duración (min)
          <input type="number" required min={10} max={240} step={5} value={form.duration} onChange={(event) => setForm({ ...form, duration: event.target.value })} />
        </label>
        <label className="admin-field">Precio (CLP)
          <input type="number" required min={0} max={10000000} step={1} value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
        </label>
      </div>
      <div className="service-photo-row">
        <div className="admin-photo service-photo-thumb">{form.photo ? <Image src={form.photo} alt="" width={240} height={130} unoptimized /> : <Camera size={22} />}</div>
        <div>
          <label className="admin-field">Texto sobre la foto <small>(opcional)</small>
            <input maxLength={60} placeholder="Ej: Degradado a máquina" value={form.caption} onChange={(event) => setForm({ ...form, caption: event.target.value })} />
          </label>
          <p className="admin-hint">La foto aparece en la reserva cuando el cliente elige este servicio.</p>
          <div className="admin-foot-actions photo-actions">
            <PhotoPicker label={form.photo ? "Cambiar foto" : "Subir foto del servicio"} disabled={pending} onUploaded={(url) => setForm((current) => ({ ...current, photo: url }))} onError={onError} />
            {form.photo && <button type="button" className="admin-btn" disabled={pending} onClick={() => setForm({ ...form, photo: "", caption: "" })}>Quitar foto</button>}
          </div>
        </div>
      </div>
      <div className="admin-foot">
        <label className="admin-check">
          <input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /> Visible en el sitio
        </label>
        <div className="admin-foot-actions">
          {service && (
            <button
              type="button"
              className="admin-btn danger"
              disabled={pending}
              onClick={() => {
                if (window.confirm(`¿Quitar "${service.name}"? Dejará de ofrecerse en el sitio.`)) run(() => deleteService(service.id), "Servicio quitado.");
              }}
            >
              <Trash2 size={14} /> Quitar
            </button>
          )}
          <button className="admin-btn primary" disabled={pending}>{service ? "Guardar" : <><Plus size={14} /> Agregar</>}</button>
        </div>
      </div>
    </form>
  );
}

function inviteText(barber: AdminBarber, brand: string) {
  const portal = typeof window === "undefined" ? "/barbero" : `${window.location.origin}/barbero`;
  return `Hola ${barber.name.split(" ")[0]}! Ya puedes crear tu cuenta en la app de barberos de ${brand}: ahí ves tus reservas y clientes, revisas los abonos, marcas asistencia, editas tu perfil y tu horario, y recibes avisos de reservas nuevas.\n\n1) Instala la app BarberPro Barberos o entra a ${portal}\n2) Toca "Crear cuenta" y usa este correo: ${barber.email}\n3) Elige tu contraseña y escribe el código de 6 números que te llega por correo.`;
}

function BarberForm({ barber, run, pending, onError }: PanelProps & { barber?: AdminBarber; onError: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState(barber ? { name: barber.name, role: barber.role, photo: barber.photo, email: barber.email, active: barber.active } : BLANK_BARBER);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (barber && barber.hasAccount && form.email.trim().toLowerCase() !== barber.email.trim().toLowerCase() && !window.confirm(`Si cambias el correo, la cuenta actual de ${barber.name} se borra y tendrá que crearla de nuevo con el correo nuevo. ¿Seguir?`)) return;
    run(
      () => saveBarber(barber ? { id: barber.id, name: form.name, role: form.role, photo: form.photo, email: form.email, active: form.active } : form),
      barber ? "Cambios guardados." : form.email ? "Barbero agregado. Copia su invitación para que cree su cuenta." : "Barbero agregado.",
      barber ? undefined : () => setForm(BLANK_BARBER),
    );
  }

  return (
    <form className={`admin-card ${barber ? "" : "is-new"}`} aria-label={barber ? `Barbero ${barber.name}` : "Agregar barbero"} onSubmit={submit}>
      {!barber && <h2>Agregar barbero</h2>}
      <div className="barber-row">
        <div>
          <div className="admin-photo">
            {form.photo ? <Image src={form.photo} alt={`Foto de ${form.name || "el barbero"}`} width={192} height={240} unoptimized /> : initials(form.name) || <Users size={26} />}
          </div>
          <div className="admin-foot-actions photo-actions">
            <PhotoPicker label={form.photo ? "Cambiar foto" : "Subir foto"} disabled={pending} onUploaded={(url) => setForm((current) => ({ ...current, photo: url }))} onError={onError} />
            {form.photo && <button type="button" className="admin-btn" disabled={pending} onClick={() => setForm({ ...form, photo: "" })}>Quitar foto</button>}
          </div>
        </div>
        <div>
          {barber && (
            <div className="team-head">
              <strong>{barber.name}</strong>
              {barber.role && <span>{barber.role}</span>}
              <span className={`badge ${barber.hasAccount ? "paid" : "due"}`}>{barber.hasAccount ? "Cuenta creada" : barber.email ? "Sin cuenta aún" : "Solo perfil (sin app)"}</span>
            </div>
          )}
          <div className="admin-grid grid-barber">
            <label className="admin-field">Nombre
              <input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </label>
            <label className="admin-field">Especialidad (se ve bajo su nombre)
              <input maxLength={80} placeholder="Ej: Fades y color" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} />
            </label>
            <label className="admin-field">Correo con que creará su cuenta <small>(opcional)</small>
              <input type="email" maxLength={160} placeholder="barbero@correo.cl" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
            </label>
          </div>
          <p className="admin-hint">Para la reserva queda mejor una foto vertical, de la cintura hacia arriba y con fondo liso (si es recortada, sin fondo, en PNG, mejor aún). Guarda para que el cambio se vea en tu página.{barber ? ` ${barber.name.split(" ")[0]} también puede editar su perfil, su horario y sus datos para el abono en su app.` : ""}{barber && barber.email && !barber.hasPayment ? " Aún no agrega sus datos para el abono: se usarán los generales del local." : ""}</p>
          {!barber && <p className="admin-hint">Con un correo, solo esa persona podrá crear la cuenta de este barbero en la app (con un código que le llega ahí). Sin correo, el barbero aparece en tu página y recibe reservas, pero nadie entra a la app como él hasta que agregues uno.</p>}
          <div className="admin-foot-actions photo-actions">
            {barber?.email && barber.active && !barber.hasAccount && (
              <button
                type="button"
                className="admin-btn"
                onClick={() => {
                  const brand = document.title.split("|").pop()?.trim() || "la barbería";
                  const message = inviteText(barber, brand);
                  void navigator.clipboard?.writeText(message).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }).catch(() => window.prompt("Copia esta invitación:", message));
                }}
              >
                {copied ? "Invitación copiada" : "Copiar invitación a la app"}
              </button>
            )}
            {barber?.hasAccount && (
              <button
                type="button"
                className="admin-btn"
                disabled={pending}
                onClick={() => {
                  if (window.confirm(`¿Reiniciar la cuenta de ${barber.name}? Se cierra su sesión en todos sus dispositivos y tendrá que crear su cuenta de nuevo (con su correo y una contraseña nueva). Sus reservas no se tocan.`)) {
                    run(() => adminCall("resetBarberAccount", { id: barber.id }), `Cuenta de ${barber.name} reiniciada. Ya puede crearla de nuevo.`);
                  }
                }}
              >
                Reiniciar su cuenta
              </button>
            )}
          </div>
          {barber?.email && !barber.active && <p className="admin-hint">Mientras no esté activo, no puede entrar a su app ni recibir reservas.</p>}
        </div>
      </div>
      <div className="admin-foot">
        <label className="admin-check">
          <input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /> Activo (visible en el sitio y con acceso a su app)
        </label>
        <div className="admin-foot-actions">
          {barber && (
            <button
              type="button"
              className="admin-btn danger"
              disabled={pending}
              onClick={() => {
                if (window.confirm(`¿Quitar a ${barber.name} del equipo? También se borra su cuenta de la app.`)) run(() => deleteBarber(barber.id), "Barbero quitado.");
              }}
            >
              <Trash2 size={14} /> Quitar
            </button>
          )}
          <button className="admin-btn primary" disabled={pending}>{barber ? "Guardar" : <><Plus size={14} /> Agregar</>}</button>
        </div>
      </div>
    </form>
  );
}

function ScheduleForm({ schedule, run, pending }: PanelProps & { schedule: DaySchedule[] }) {
  const [days, setDays] = useState<DaySchedule[]>(() => DAY_NAMES.map((_, index) => schedule[index] ?? { open: false, start: "10:00", end: "19:00" }));
  const update = (index: number, patch: Partial<DaySchedule>) => setDays((current) => current.map((day, i) => (i === index ? { ...day, ...patch } : day)));

  return (
    <form className="admin-card" aria-label="Horarios" onSubmit={(event) => { event.preventDefault(); run(() => saveSchedule(days), "Horarios actualizados."); }}>
      {WEEK_ORDER.map((index) => {
        const day = days[index];
        const name = DAY_NAMES[index];
        return (
          <div className="schedule-row" key={index}>
            <strong>{name}</strong>
            <label className="admin-check">
              <input type="checkbox" aria-label={`${name} abierto`} checked={day.open} onChange={(event) => update(index, { open: event.target.checked })} /> Abierto
            </label>
            {day.open ? (
              <div className="schedule-times">
                <input type="time" required aria-label={`${name}, hora de apertura`} value={day.start} onChange={(event) => update(index, { start: event.target.value })} />
                a
                <input type="time" required aria-label={`${name}, hora de cierre`} value={day.end} onChange={(event) => update(index, { end: event.target.value })} />
              </div>
            ) : (
              <span className="schedule-closed">Cerrado</span>
            )}
          </div>
        );
      })}
      <div className="admin-foot"><span /><button className="admin-btn primary" disabled={pending}>Guardar horarios</button></div>
    </form>
  );
}

function SettingsForm({ settings, barbers, notify, run, pending }: PanelProps & { settings: SiteSettings; barbers: AdminBarber[]; notify: AdminData["notify"] }) {
  const [form, setForm] = useState({
    address: settings.address,
    commune: settings.commune,
    city: settings.city,
    phone: settings.phone,
    email: settings.email,
    depositAmount: String(settings.depositAmount),
    paymentInstructions: settings.paymentInstructions,
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  // Barbers shown on the site who have no account of their own; they rely on the general one below.
  const missing = barbers.filter((barber) => barber.active && !barber.hasPayment).map((barber) => barber.name);
  const noEmail = barbers.filter((barber) => barber.active && !barber.email.trim()).map((barber) => barber.name);

  return (
    <form aria-label="Dirección y abono" onSubmit={(event) => { event.preventDefault(); run(() => saveSettings({ ...form, depositAmount: Number(form.depositAmount) }), "Datos actualizados."); }}>
      {Number(form.depositAmount) > 0 && !form.paymentInstructions.trim() && missing.length > 0 && (
        <p className="admin-warning">
          Sin datos para recibir el abono: {missing.join(", ")}. A sus clientes se les pedirá llamar al local para pagarlo. Cada barbero puede agregar su cuenta en su app, o escribe aquí unos datos generales.
        </p>
      )}
      <div className="admin-card">
        <h2>Dirección y contacto</h2>
        <div className="admin-grid grid-settings">
          <label className="admin-field">Dirección<input required maxLength={160} value={form.address} onChange={set("address")} /></label>
          <label className="admin-field">Comuna<input required maxLength={80} value={form.commune} onChange={set("commune")} /></label>
          <label className="admin-field">Ciudad<input required maxLength={80} value={form.city} onChange={set("city")} /></label>
          <label className="admin-field">Teléfono<input required type="tel" maxLength={30} value={form.phone} onChange={set("phone")} /></label>
          <label className="admin-field">Correo de contacto<input required type="email" maxLength={160} value={form.email} onChange={set("email")} /></label>
        </div>
      </div>
      <div className="admin-card">
        <h2>Abono para reservar</h2>
        <div className="admin-grid grid-settings">
          <label className="admin-field">Monto del abono (CLP)
            <input type="number" required min={0} max={1000000} step={1} value={form.depositAmount} onChange={set("depositAmount")} />
          </label>
          <label className="admin-field wide">Datos generales para transferir el abono
            <textarea maxLength={1000} placeholder={"Banco, tipo y número de cuenta\nNombre y RUT del titular\nCorreo para el comprobante"} value={form.paymentInstructions} onChange={set("paymentInstructions")} />
          </label>
        </div>
        <div className="admin-foot">
          <span className="admin-hint">Se usan cuando el barbero no tiene sus propios datos (cada uno los agrega en su app). Es el mismo monto para todos los servicios; con 0 no se pide abono.</span>
          <button className="admin-btn primary" disabled={pending}>Guardar datos</button>
        </div>
      </div>
    <div className="admin-card">
        <h2>Avisos por correo y SMS</h2>
        <ul className="notify-list">
          <li className={notify.email ? "on" : "off"}>
            <strong>Correo: {notify.email ? "conectado" : "sin conectar"}.</strong>{" "}
            {notify.email
              ? "El cliente recibe su reserva por correo, cada barbero recibe el pantallazo del abono en el suyo y los barberos pueden crear su cuenta en la app."
              : "Hoy no se envía ningún correo. Para activarlo hay que agregar a la configuración del sitio una cuenta de correo, con las variables SMTP_HOST, SMTP_PORT, SMTP_USER y SMTP_PASS."}
          </li>
          <li className={notify.sms ? "on" : "off"}>
            <strong>SMS: {notify.sms ? "conectado" : "sin conectar"}.</strong>{" "}
            {notify.sms
              ? "El cliente que no deja correo recibe su reserva por SMS."
              : "Los clientes que no dejan correo no reciben aviso. Para activarlo se necesita una cuenta de Twilio, con las variables TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_FROM."}
          </li>
        </ul>
        {noEmail.length > 0 && <p className="admin-hint">Barberos sin correo (no pueden crear su cuenta ni recibir avisos): {noEmail.join(", ")}. Agrégalo en Equipo.</p>}
      </div>
    </form>
  );
}

function SitePhotos({ settings, run, pending, onError }: PanelProps & { settings: SiteSettings; onError: (text: string) => void }) {
  return (
    <div className="photo-grid">
      {SITE_PHOTOS.map(({ slot, title, help, action }) => (
        <div className="admin-card photo-card" key={slot}>
          <div className="admin-photo"><Image src={settings[slot]} alt={`Foto actual: ${title}`} width={480} height={300} unoptimized /></div>
          <h2>{title}</h2>
          <p>{help}</p>
          <div className="admin-foot-actions">
            <PhotoPicker label={action} disabled={pending} onUploaded={(url) => run(() => saveSitePhoto(slot, url), "Foto actualizada.")} onError={onError} />
            {settings[slot] !== DEFAULT_PHOTOS[slot] && (
              <button type="button" className="admin-btn" disabled={pending} onClick={() => run(() => saveSitePhoto(slot, ""), "Foto original restaurada.")}>Quitar y volver a la original</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function TextsForm({ saved, run, pending }: PanelProps & { saved: Record<string, string> }) {
  const stored: Record<string, string> = resolveTexts(saved);
  const [values, setValues] = useState<Record<string, string>>(() => resolveTexts(saved));
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const unsaved = TEXT_FIELDS.filter((field) => cleanText(values[field.key] ?? "") !== stored[field.key]).length;
  const groups = TEXT_GROUPS.map((group) => ({
    ...group,
    fields: group.fields.filter((field) => !needle || field.label.toLowerCase().includes(needle) || (values[field.key] ?? "").toLowerCase().includes(needle)),
  })).filter((group) => group.fields.length > 0);

  return (
    <form aria-label="Textos del sitio" onSubmit={(event) => { event.preventDefault(); run(() => saveTexts(values), "Textos actualizados. Ya se ven en el sitio."); }}>
      <div className="texts-toolbar">
        <input type="search" className="resv-filter texts-search" placeholder="Buscar un texto…" aria-label="Buscar un texto" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
        <span className={`texts-status ${unsaved ? "dirty" : ""}`}>{unsaved === 0 ? "Todo guardado" : unsaved === 1 ? "1 texto sin guardar" : `${unsaved} textos sin guardar`}</span>
        <button className="admin-btn primary" disabled={pending || unsaved === 0}>Guardar textos</button>
      </div>
      {groups.length === 0 && <p className="admin-empty">Ningún texto coincide con “{query.trim()}”.</p>}
      {groups.map((group) => (
        <section className="admin-card" key={group.id}>
          <h2>{group.title}</h2>
          {group.help && <p className="texts-help">{group.help}</p>}
          <div className="admin-grid grid-texts">
            {group.fields.map((field) => {
              const id = `text-${field.key}`;
              const value = values[field.key] ?? "";
              const change = (next: string) => setValues((current) => ({ ...current, [field.key]: next }));
              return (
                <div className={`admin-field ${field.multiline ? "wide" : ""}`} key={field.key}>
                  <div className="texts-label">
                    <label htmlFor={id}>{field.label}</label>
                    {cleanText(value) !== field.text && <button type="button" className="texts-reset" onClick={() => change(field.text)}>Volver al original</button>}
                  </div>
                  {field.multiline
                    ? <textarea id={id} maxLength={600} required={field.required} value={value} onChange={(event) => change(event.target.value)} />
                    : <input id={id} maxLength={160} required={field.required} value={value} onChange={(event) => change(event.target.value)} />}
                  {field.hint && <small className="texts-hint">{field.hint}</small>}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </form>
  );
}

export default function Dashboard({ data, onReload, onExpired }: { data: AdminData; onReload: () => void; onExpired: () => void }) {
  const { email, settings, services, barbers, today } = data;
  // A suspended shop, or one coming back from Mercado Pago, opens on "Plan y pago".
  const [tab, setTab] = useState<TabId>(() => (data.shop.planStatus === "suspended" || (typeof window !== "undefined" && window.location.search.includes("pago=")) ? "plan" : "resumen"));
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const current = TABS.find((item) => item.id === tab) ?? TABS[0];
  const showError = useCallback((text: string) => setNotice({ ok: false, text }), []);
  const siteTexts = resolveTexts(settings.texts);
  const brandName = siteTexts.brandName;
  const live = useLiveBookings(data.latestAppointmentId, onReload, onExpired);
  const openTab = (id: TabId) => {
    setTab(id);
    setNotice(null);
    if (id === "resumen") live.clearUnread();
  };

  const run: Run = (action, success, after) => {
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          setNotice({ ok: false, text: result.error });
          if (result.expired) onExpired();
          return;
        }
        setNotice({ ok: true, text: success });
        after?.();
        onReload();
      } catch {
        setNotice({ ok: false, text: "No pudimos guardar los cambios. Revisa tu conexión e inténtalo de nuevo." });
      }
    });
  };

  return (
    <div className="admin-page">
      <header className="admin-header">
        <div className="admin-shell admin-header-inner">
          <span className="brand"><span className="brand-symbol"><Scissors size={24} strokeWidth={1.8} /><i /></span><span className="brand-words"><strong>{brandName.endsWith(".") ? <>{brandName.slice(0, -1)}<span>.</span></> : brandName}</strong><small>ADMINISTRACIÓN</small></span></span>
          <div className="admin-header-actions">
            <span className="admin-user">{email}</span>
            {data.isSuperAdmin && <Link href="/super" className="admin-btn"><Crown size={14} /> Super admin</Link>}
            <Link href={`/${data.shop.slug}`} className="admin-btn" target="_blank"><ExternalLink size={14} /> Ver mi página</Link>
            <button type="button" className="admin-btn" disabled={pending} onClick={() => startTransition(async () => { await adminCall("logout"); setToken(""); onReload(); })}><LogOut size={14} /> Salir</button>
          </div>
        </div>
      </header>
      <div className={`admin-shopbar ${data.shop.planStatus === "suspended" ? "suspended" : ""}`} role="status">
        {data.shop.planStatus === "suspended"
          ? <span><b>Tu barbería está suspendida.</b> Tu página muestra “no disponible” y no recibe reservas. <button type="button" className="admin-shopbar-link" onClick={() => openTab("plan")}>Elegir plan / Pagar</button></span>
          : <span>Tu página: <a href={`/${data.shop.slug}`} target="_blank" rel="noopener">/{data.shop.slug}</a>{data.shop.planStatus === "trial" ? <> · {billingLine(data.billing)} <button type="button" className="admin-shopbar-link" onClick={() => openTab("plan")}>Elegir plan</button></> : ""} · Tus barberos entran en <b>/barbero</b> o con la app BarberPro.</span>}
      </div>
      <nav className="admin-tabs" aria-label="Secciones del panel">
        <div className="admin-shell admin-tabs-inner">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} className={`admin-tab ${tab === id ? "active" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => openTab(id)}>
              <Icon size={15} /> {label}
              {id === "resumen" && live.unread > 0 && <span className="admin-tab-badge" aria-label={`${live.unread} nuevas`}>{live.unread}</span>}
            </button>
          ))}
        </div>
      </nav>
      <main className="admin-shell admin-main">
        <div className="admin-title"><div><h1>{current.label}</h1><p>{current.help}</p></div></div>
        {tab === "resumen" && <Summary overview={data.overview} barbers={barbers} mailOn={data.notify.email} />}
        {tab === "servicios" && (
          <>
            {services.map((service) => {
              const photo = (settings.siteConfig?.servicePhotos as Record<string, { url: string; caption: string }> | undefined)?.[String(service.id)];
              return <ServiceForm key={`${service.id}-${photo?.url ?? ""}-${photo?.caption ?? ""}`} service={service} photo={photo} run={run} pending={pending} onError={showError} />;
            })}
            <ServiceForm run={run} pending={pending} onError={showError} />
          </>
        )}
        {tab === "barberos" && (
          <>
            {barbers.map((barber) => <BarberForm key={`${barber.id}-${barber.email}-${barber.active}-${barber.hasAccount}-${barber.name}-${barber.role}-${barber.photo}`} barber={barber} run={run} pending={pending} onError={showError} />)}
            <BarberForm run={run} pending={pending} onError={showError} />
          </>
        )}
        {tab === "horarios" && <ScheduleForm schedule={settings.schedule} run={run} pending={pending} />}
        {tab === "local" && (
          <>
            <SettingsForm settings={settings} barbers={barbers} notify={data.notify} run={run} pending={pending} />
            <SocialPanel siteConfig={settings.siteConfig} run={run} pending={pending} />
          </>
        )}
        {tab === "fotos" && (
          <>
            <SitePhotos settings={settings} run={run} pending={pending} onError={showError} />
            <GalleryPanel siteConfig={settings.siteConfig} run={run} pending={pending} onError={showError} />
          </>
        )}
        {tab === "club" && (
          <>
            <AiAdvisorPanel siteConfig={settings.siteConfig} run={run} pending={pending} />
            <ClubPanel saved={settings.clubConfig} run={run} pending={pending} onError={showError} />
          </>
        )}
        {tab === "avisos" && <AlertsPanel siteConfig={settings.siteConfig} push={data.push} pushDevices={data.pushDevices} run={run} pending={pending} onError={showError} />}
        {tab === "textos" && <TextsForm saved={settings.texts} run={run} pending={pending} />}
        {tab === "bloqueos" && <BlocksPanel blocks={data.blocks} barbers={barbers} slots={data.slots} today={today} run={run} pending={pending} />}
        {tab === "estadisticas" && <StatsPanel today={today} />}
        {tab === "resenas" && <ReviewsPanel reviews={data.reviews} run={run} pending={pending} />}
        {tab === "mercadopago" && <MercadoPagoPanel mp={data.mercadoPago} run={run} pending={pending} onError={showError} />}
        {tab === "plan" && <BillingPanel billing={data.billing} email={email} run={run} pending={pending} onReload={onReload} onError={showError} />}
        {tab === "apariencia" && <BrandPanel saved={settings.theme} brandName={brandName} brandTagline={resolveTexts(settings.texts).brandTagline} run={run} pending={pending} onError={showError} />}
      </main>
      <LiveAlerts alerts={live.alerts} onDismiss={live.dismiss} onOpen={() => openTab("resumen")} />
      {notice && <p className={`admin-notice ${notice.ok ? "ok" : "error"}`} role="status">{notice.text}</p>}
    </div>
  );
}
