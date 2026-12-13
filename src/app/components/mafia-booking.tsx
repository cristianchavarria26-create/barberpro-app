"use client";

import "../mafia.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, Store, Upload } from "lucide-react";
import { ShopContext, shopUrl } from "./shop-context";
import { DepositBox, MercadoPagoBox } from "@/app/components/booking-modal";
import { LegalNotice } from "@/app/components/legal";
import { savePending, setPendingShop, type Confirmation } from "@/app/components/pending";
import { WhatsAppIcon, whatsappLink } from "@/app/components/whatsapp";
import { addDays, formatPrice, type BarberItem, type ServiceItem, type SiteSettings } from "@/lib/booking";
import type { ServicePhoto } from "@/lib/site-config";
import { shrinkImage } from "@/lib/shrink-image";
import { fill, type Texts } from "@/lib/texts";

type Step = "barber" | "service" | "date" | "review" | "done";
type Slot = { time: string; available: boolean };
type Preset = { barberId: number; serviceId: number; date: string; time: string; note: string; name: string; phone: string };
type Props = {
  slug: string;
  shopName: string;
  logo: string;
  colors: { accent: string; dark: string; onAccent: string };
  settings: SiteSettings;
  texts: Texts;
  services: ServiceItem[];
  barbers: BarberItem[];
  servicePhotos: Record<string, ServicePhoto>;
  clubEnabled: boolean;
  today: string;
  firstDate: string;
  closedDays: string[];
  barberDays: Record<string, boolean[]>;
  preset: Preset;
};

const STEP_NUMBER: Record<Step, number> = { barber: 1, service: 2, date: 3, review: 4, done: 4 };
const WEEKDAYS = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
const DAY_WORDS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const dateParts = (date: string) => {
  const value = new Date(`${date}T12:00:00Z`);
  return { weekday: value.getUTCDay(), day: value.getUTCDate(), month: value.getUTCMonth() };
};
/** "miércoles 9 de diciembre" */
const longDate = (date: string) => {
  const { weekday, day, month } = dateParts(date);
  return `${DAY_WORDS[weekday]} ${day} de ${MONTHS[month]}`;
};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "1 h", "1 h 15 min", "45 min" */
const duration = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${rest} min`;
};
/** "14:30" → { clock: "2:30", half: "P. M." } */
const clock12 = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return { clock: `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")}`, half: h < 12 ? "A. M." : "P. M.", short: h < 12 ? "a. m." : "p. m." };
};
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const upper = (text: string) => text.toLocaleUpperCase("es-CL");

/** Big, italic, heavy: the brand's display type. */
function Display({ as: Tag = "h1", children, className = "" }: { as?: "h1" | "h2" | "h3" | "p"; children: React.ReactNode; className?: string }) {
  return <Tag className={`mf-display ${className}`}>{children}</Tag>;
}

function Progress({ step }: { step: Step }) {
  const current = STEP_NUMBER[step];
  return (
    <div className="mf-progress" aria-label={`Paso ${current} de 4`}>
      <b>PASO {current}/4</b>
      <div aria-hidden="true">{[1, 2, 3, 4].map((index) => <i key={index} className={index <= current ? "on" : ""} />)}</div>
    </div>
  );
}

function BarberPhoto({ barber, className = "", sizes = "60vw", priority = false }: { barber: BarberItem; className?: string; sizes?: string; priority?: boolean }) {
  if (!barber.photo) return <div className={`mf-photo-empty ${className}`} aria-hidden="true">{upper(barber.name).slice(0, 1)}</div>;
  return <Image className={className} src={barber.photo} alt={`Barbero ${barber.name}`} width={600} height={900} sizes={sizes} priority={priority} unoptimized={barber.photo.startsWith("/api/")} />;
}

function Chip({ barber, label, onChange }: { barber: BarberItem; label: string; onChange: () => void }) {
  return (
    <div className="mf-chip">
      <div className="mf-chip-photo"><BarberPhoto barber={barber} sizes="64px" /></div>
      <div className="mf-chip-text"><small>{label}</small><strong>{upper(firstName(barber.name))}</strong></div>
      <button type="button" onClick={onChange}>Cambiar</button>
    </div>
  );
}

function CtaButton({ children, disabled, onClick, type = "button", busy, done }: { children: React.ReactNode; disabled?: boolean; onClick?: () => void; type?: "button" | "submit"; busy?: boolean; done?: boolean }) {
  return (
    <button type={type} className={`mf-cta ${busy ? "is-busy" : ""} ${done ? "is-done" : ""}`} disabled={disabled} onClick={onClick}>
      <span>{children}</span>
      {!done && <ArrowRight size={26} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}

export default function MafiaBooking(props: Props) {
  setPendingShop(props.slug);
  return (
    <ShopContext.Provider value={props.slug}>
      <Booking {...props} />
    </ShopContext.Provider>
  );
}

function Booking({ slug, shopName, logo, colors, settings, texts: t, services, barbers, servicePhotos, clubEnabled, today, firstDate, closedDays, barberDays, preset }: Props) {
  const presetIndex = Math.max(0, barbers.findIndex((barber) => barber.id === preset.barberId));
  const [step, setStep] = useState<Step>("barber");
  const [index, setIndex] = useState(presetIndex);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [serviceId, setServiceId] = useState<number | null>(services.some((service) => service.id === preset.serviceId) ? preset.serviceId : null);
  const [date, setDate] = useState(preset.date && preset.date >= today ? preset.date : firstDate);
  const [time, setTime] = useState(preset.time);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [closed, setClosed] = useState(false);
  const [slotError, setSlotError] = useState("");
  const [name, setName] = useState(preset.name);
  const [phone, setPhone] = useState(preset.phone);
  const [email, setEmail] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [sending, setSending] = useState<"idle" | "sending" | "ok">("idle");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [flash, setFlash] = useState(false);
  const [splash, setSplash] = useState(true);
  const [mpPaid, setMpPaid] = useState(false);
  const [receiptSent, setReceiptSent] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const daysRef = useRef<HTMLDivElement>(null);

  const barber = barbers[index] ?? barbers[0];
  const service = services.find((item) => item.id === serviceId) ?? null;
  const deposit = barber ? barber.deposit ?? settings.depositAmount : 0;
  const brandWords = shopName.trim().split(/\s+/);
  const ghostWord = upper(brandWords[brandWords.length - 1] ?? "");
  const helpLink = whatsappLink(settings.phone, `Hola, necesito ayuda para agendar una cita en ${shopName}.`);
  const style = { "--mf-accent": colors.accent, "--mf-dark": colors.dark, "--mf-on-accent": colors.onAccent } as CSSProperties;

  // The intro (shop name) shows once, briefly, like an app opening.
  useEffect(() => {
    const timer = window.setTimeout(() => setSplash(false), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1300);
    return () => window.clearTimeout(timer);
  }, []);

  // A club member who is signed in on this device gets their details filled in.
  useEffect(() => {
    if (!clubEnabled) return;
    const controller = new AbortController();
    fetch(shopUrl("/api/club", slug), { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const member = data?.member;
        if (!member) return;
        setName((value) => value || String(member.name ?? ""));
        setPhone((value) => value || String(member.phone ?? ""));
        setEmail((value) => value || String(member.email ?? ""));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [clubEnabled, slug]);

  // The phone's back button walks back through the steps.
  const go = useCallback((next: Step) => {
    setError("");
    setStep(next);
    window.scrollTo({ top: 0 });
    if (next !== "done") window.history.pushState({ mfStep: next }, "");
  }, []);
  useEffect(() => {
    window.history.replaceState({ mfStep: "barber" }, "");
    const onPop = (event: PopStateEvent) => {
      const target = (event.state?.mfStep as Step | undefined) ?? "barber";
      setStep((current) => (current === "done" ? current : target));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Free hours for the chosen barber, service and day.
  useEffect(() => {
    if (step !== "date" || !barber || !service) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ date, barber: String(barber.id), service: String(service.id) });
    fetch(shopUrl(`/api/availability?${params}`, slug), { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No pudimos consultar los horarios.");
        setSlots(data.slots);
        setClosed(Boolean(data.closed));
        setTime((current) => (data.slots.some((slot: Slot) => slot.time === current && slot.available) ? current : ""));
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") setSlotError(err.message || "No pudimos consultar los horarios.");
      });
    return () => controller.abort();
  }, [step, date, barber, service, slug]);

  const days = useMemo(() => Array.from({ length: 21 }, (_, offset) => addDays(today, offset)), [today]);
  const workDays = barber ? barberDays[String(barber.id)] : undefined;
  const dayClosed = useCallback((day: string) => closedDays.includes(day) || (workDays ? !workDays[dateParts(day).weekday] : !settings.schedule[dateParts(day).weekday]?.open), [closedDays, workDays, settings.schedule]);
  const openLine = useMemo(() => {
    const open = [1, 2, 3, 4, 5, 6, 0].filter((day) => (workDays ?? settings.schedule.map((item) => item.open))[day]);
    if (!open.length) return "";
    const words = open.map((day) => DAY_WORDS[day]);
    const contiguous = open.every((day, i) => i === 0 || [1, 2, 3, 4, 5, 6, 0].indexOf(day) === [1, 2, 3, 4, 5, 6, 0].indexOf(open[i - 1]) + 1);
    if (open.length === 7) return "Abrimos todos los días";
    return contiguous && open.length > 2 ? `Abrimos de ${words[0]} a ${words[words.length - 1]}` : `Abrimos ${words.join(", ")}`;
  }, [workDays, settings.schedule]);

  function pickBarber(next: number) {
    if (next === index || next < 0 || next >= barbers.length) return;
    setDirection(next > index ? 1 : -1);
    setIndex(next);
    setTime("");
    setSlots(null);
  }

  function onTouchStart(event: TouchEvent) {
    touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }
  function onTouchEnd(event: TouchEvent) {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) pickBarber(index + (dx < 0 ? 1 : -1));
  }

  function pickDay(day: string) {
    if (day === date) return;
    setDate(day);
    setTime("");
    setSlots(null);
    setSlotError("");
  }

  useEffect(() => {
    if (step !== "date") return;
    const selected = daysRef.current?.querySelector<HTMLElement>(".mf-day.selected");
    selected?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [step, date]);

  const phoneDigits = phone.replace(/\D/g, "");
  const detailsOk = name.trim().length >= 2 && phoneDigits.length >= 8 && phoneDigits.length <= 15 && (!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) && (deposit === 0 || accepted);

  async function confirm() {
    if (!barber || !service || !time) return;
    if (!detailsOk) {
      setError(name.trim().length < 2 ? "Escribe tu nombre." : phoneDigits.length < 8 ? "Escribe tu número de WhatsApp." : deposit > 0 && !accepted ? "Para reservar debes aceptar el abono." : "Revisa tu correo.");
      return;
    }
    setSending("sending");
    setError("");
    try {
      const response = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop: slug, serviceId: service.id, barberId: barber.id, date, time, name, phone, email, acceptDeposit: accepted, note: preset.note }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          setSlots(null);
          setTime("");
          setSending("idle");
          setError(data.error || "Esa hora se acaba de ocupar. Elige otra.");
          go("date");
          return;
        }
        throw new Error(data.error || "No pudimos guardar tu reserva.");
      }
      const done = data as Confirmation;
      setConfirmation(done);
      if (done.deposit > 0 && done.token) savePending({ confirmation: done, name });
      setSending("ok");
      // "¡Confirmada!" on the button, then the orange "¡Cita agendada!" screen, then the summary.
      window.setTimeout(() => { setFlash(true); window.scrollTo({ top: 0 }); }, 650);
      window.setTimeout(() => setStep("done"), 1500);
      window.setTimeout(() => setFlash(false), 2300);
    } catch (err) {
      setSending("idle");
      setError(err instanceof Error ? err.message : "Ocurrió un error. Inténtalo nuevamente.");
    }
  }

  async function uploadReceipt(file?: File) {
    if (!file || !confirmation?.token) return;
    setUploading(true);
    setReceiptError("");
    try {
      const image = await shrinkImage(file).catch(() => file);
      const body = new FormData();
      body.append("shop", slug);
      body.append("id", String(confirmation.id));
      body.append("token", confirmation.token);
      body.append("file", image, "comprobante.jpg");
      const response = await fetch("/api/appointments/receipt", { method: "POST", body }).catch(() => null);
      if (!response) throw new Error("No hay conexión. Revisa tu internet e inténtalo de nuevo.");
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (data?.final) savePending(null);
        throw new Error(data?.error || "No pudimos subir la imagen. Inténtalo de nuevo.");
      }
      savePending(null);
      setReceiptSent(true);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : "No pudimos subir la imagen. Inténtalo de nuevo.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  const onMpPaid = useCallback(() => { setMpPaid(true); savePending(null); }, []);

  if (!barber || services.length === 0) {
    return (
      <main className="mf" style={style}>
        <Header shopName={shopName} logo={logo} slug={slug} step="barber" onHome={() => undefined} onBookings={() => undefined} />
        <section className="mf-empty"><Display>{shopName}</Display><p>Esta barbería aún no tiene horas disponibles para reservar en línea.</p>{helpLink && <a className="mf-help" href={helpLink} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i /> Escríbenos por WhatsApp</a>}</section>
      </main>
    );
  }

  const chosen = clock12(time || "10:00");
  const reference = confirmation ? String(confirmation.id).padStart(4, "0") : "";
  const owes = Boolean(confirmation && confirmation.deposit > 0);
  const mpMode = confirmation?.mp ?? null;
  const waAfter = confirmation ? whatsappLink(settings.phone, fill(t.waAfterBooking, { marca: shopName, reserva: reference, servicio: confirmation.service, fecha: longDate(confirmation.date), hora: confirmation.time, barbero: confirmation.barber })) : "";

  return (
    <main className={`mf step-${step}`} style={style}>
      {splash && (
        <div className="mf-splash" aria-hidden="true">
          <div>
            <strong>{upper(brandWords.slice(0, -1).join(" ") || shopName)}</strong>
            {brandWords.length > 1 && <em>{ghostWord}</em>}
            <i />
            <small>BARBERÍA · {upper(settings.city || "")}</small>
          </div>
        </div>
      )}
      <Header shopName={shopName} logo={logo} slug={slug} step={step} onHome={() => go("barber")} onBookings={() => go(serviceId ? "date" : "service")} />

      {step === "barber" && (
        <section className="mf-barber" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="Elige tu barbero">
          <div className="mf-stage">
            <div className="mf-glow" aria-hidden="true" />
            <div className="mf-ghost" aria-hidden="true">{ghostWord}</div>
            <div className="mf-name" key={`n-${barber.id}`} style={{ "--dir": direction } as CSSProperties}>
              <span className="mf-name-big" aria-hidden="true">{upper(firstName(barber.name))}</span>
              <span className="mf-role">{barber.role || "Barbero profesional"}</span>
              <i aria-hidden="true" />
            </div>
            <div className="mf-hero-photo" key={`p-${barber.id}`} style={{ "--dir": direction } as CSSProperties}>
              <BarberPhoto barber={barber} priority sizes="(max-width: 520px) 80vw, 420px" />
            </div>
            <p className="mf-sr">Barbero {index + 1} de {barbers.length}: {barber.name}{barber.role ? `, ${barber.role}` : ""}</p>
          </div>
          <div className="mf-barber-bottom">
            <Display as="h1" className="mf-title-barber">ELIGE TU BARBERO</Display>
            <div className="mf-numbers" role="tablist" aria-label="Barberos">
              {barbers.map((item, i) => (
                <button key={item.id} type="button" role="tab" aria-selected={i === index} aria-label={`${i + 1}: ${item.name}`} className={i === index ? "active" : ""} onClick={() => pickBarber(i)}>{i + 1}</button>
              ))}
            </div>
            <CtaButton onClick={() => go("service")}>Agendar cita</CtaButton>
            {helpLink && <a className="mf-help" href={helpLink} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i aria-hidden="true" /> Ayuda por WhatsApp</a>}
          </div>
        </section>
      )}

      {step === "service" && (
        <section className="mf-step mf-anim" aria-label="Elige tu servicio">
          <Progress step={step} />
          <Chip barber={barber} label="Tu barbero" onChange={() => go("barber")} />
          <Display as="h1">ELIGE TU SERVICIO</Display>
          {preset.note && <p className="mf-note">{preset.note}</p>}
          <div className="mf-services" role="radiogroup" aria-label="Servicios">
            {services.map((item, i) => {
              const selected = item.id === serviceId;
              const photo = servicePhotos[String(item.id)];
              return (
                <div key={item.id} className={`mf-service ${selected ? "selected" : ""}`} style={{ "--i": i } as CSSProperties}>
                  <button type="button" role="radio" aria-checked={selected} onClick={() => { setServiceId(item.id); setTime(""); setSlots(null); }}>
                    <span className="mf-radio" aria-hidden="true" />
                    <span className="mf-service-text"><strong>{upper(item.name)}</strong>{item.description && <small>{item.description}</small>}</span>
                    <span className="mf-service-price"><strong>{formatPrice(item.price)}</strong><small>{duration(item.duration)}</small></span>
                  </button>
                  {photo && (
                    <div className="mf-service-photo" aria-hidden={!selected}>
                      <div>
                        <Image src={photo.url} alt="" width={900} height={500} sizes="(max-width: 520px) 92vw, 460px" unoptimized={photo.url.startsWith("/api/")} />
                        {photo.caption && <span><i />{upper(photo.caption)}</span>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mf-bottom">
            <CtaButton disabled={!service} onClick={() => go("date")}>{service ? <>Continuar · {formatPrice(service.price)}</> : "Continuar"}</CtaButton>
          </div>
        </section>
      )}

      {step === "date" && service && (
        <section className="mf-step mf-anim" aria-label="¿Cuándo vienes?">
          <Progress step={step} />
          <Chip barber={barber} label={`${service.name} · ${duration(service.duration)}`} onChange={() => go("barber")} />
          <Display as="h1">¿CUÁNDO VIENES?</Display>
          <div className="mf-month"><b>{upper(MONTHS[dateParts(date).month])}</b><span>{openLine}</span></div>
          <div className="mf-days" ref={daysRef} role="listbox" aria-label="Día">
            {days.map((day) => {
              const parts = dateParts(day);
              const off = dayClosed(day);
              return (
                <button key={day} type="button" role="option" aria-selected={day === date} disabled={off} className={`mf-day ${day === date ? "selected" : ""}`} onClick={() => pickDay(day)} aria-label={capital(longDate(day))}>
                  <small>{day === today ? "HOY" : WEEKDAYS[parts.weekday]}</small>
                  <strong>{parts.day}</strong>
                </button>
              );
            })}
          </div>
          <div className="mf-slots" aria-live="polite">
            {slotError ? <p className="mf-msg">{slotError}</p> : slots === null ? (
              <div className="mf-skeleton" role="status" aria-label="Buscando horas libres">{Array.from({ length: 6 }, (_, i) => <span key={i} />)}</div>
            ) : closed || dayClosed(date) ? <p className="mf-msg">Ese día no atendemos. Elige otro día.</p> : !slots.some((slot) => slot.available) ? <p className="mf-msg">No quedan horas libres este día. Prueba con otro.</p> : (
              ([["MAÑANA", 0, 12], ["TARDE", 12, 19], ["NOCHE", 19, 24]] as const).map(([label, from, to]) => {
                const group = slots.filter((slot) => Number(slot.time.slice(0, 2)) >= from && Number(slot.time.slice(0, 2)) < to);
                if (!group.some((slot) => slot.available)) return null;
                return (
                  <div className="mf-slot-group" key={label}>
                    <b><i aria-hidden="true" />{label}</b>
                    <div>
                      {group.map((slot, i) => (
                        <button key={slot.time} type="button" disabled={!slot.available} className={time === slot.time ? "selected" : ""} style={{ "--i": i } as CSSProperties} aria-pressed={time === slot.time} aria-label={slot.available ? `${clock12(slot.time).clock} ${clock12(slot.time).short}` : `${clock12(slot.time).clock} ocupada`} onClick={() => setTime(slot.time)}>
                          {clock12(slot.time).clock}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          {error && <p className="mf-error" role="alert">{error}</p>}
          <div className="mf-bottom">
            {time && <p className="mf-pick">{longDate(date)} · {clock12(time).clock} {clock12(time).short}</p>}
            <CtaButton disabled={!time} onClick={() => go("review")}>Continuar</CtaButton>
          </div>
        </section>
      )}

      {step === "review" && service && (
        <section className="mf-step mf-anim" aria-label="Revisa tu cita">
          <Progress step={step} />
          <Display as="h1">REVISA TU CITA</Display>
          <div className="mf-ticket">
            <div className="mf-ticket-top">
              <div className="mf-ticket-who"><small>Tu barbero</small><strong>{upper(firstName(barber.name))}</strong></div>
              <div className="mf-ticket-photo"><BarberPhoto barber={barber} sizes="200px" /></div>
              <p className="mf-ticket-time"><span>{chosen.clock}</span><em>{chosen.half}</em></p>
            </div>
            <dl className="mf-rows">
              <div><dt>Día</dt><dd>{capital(longDate(date))}</dd></div>
              <div><dt>Servicio</dt><dd>{service.name} · {duration(service.duration)}</dd></div>
              <div><dt>Precio</dt><dd>{formatPrice(service.price)}</dd></div>
              {deposit > 0 && <div><dt>Abono para reservar</dt><dd>{formatPrice(deposit)}</dd></div>}
              <div><dt>A nombre de</dt><dd>{name.trim() || "—"}</dd></div>
            </dl>
          </div>
          <div className="mf-form">
            <label><span>Tu nombre</span><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={100} placeholder="Ej: Andrés Pérez" /></label>
            <label><span>Tu WhatsApp</span><input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" autoComplete="tel" maxLength={30} placeholder="+56 9 1234 5678" /></label>
            <label><span>Correo <em>(opcional, para tu comprobante)</em></span><input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" maxLength={160} placeholder="tu@correo.cl" /></label>
            {deposit > 0 && (
              <label className="mf-check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /> <span>{fill(t.modalAccept, { abono: formatPrice(deposit), nombre: firstName(name), reserva: "", telefono: settings.phone, barbero: barber.name })}</span></label>
            )}
          </div>
          {error && <p className="mf-error" role="alert">{error}</p>}
          <div className="mf-bottom">
            <p className="mf-hint">Si necesitas moverla, escríbenos por WhatsApp.</p>
            <CtaButton disabled={sending !== "idle"} busy={sending === "sending"} done={sending === "ok"} onClick={() => void confirm()}>
              {sending === "ok" ? <><Check size={22} strokeWidth={3} aria-hidden="true" /> ¡Confirmada!</> : sending === "sending" ? "Confirmando" : "Confirmar cita"}
            </CtaButton>
            <LegalNotice action="Al confirmar" />
          </div>
        </section>
      )}

      {step === "done" && confirmation && (
        <section className="mf-step mf-done" aria-label="Cita agendada">
          <div className="mf-check-circle" aria-hidden="true"><Check size={40} strokeWidth={3.2} /></div>
          <Display as="h1">¡LISTO,<br />{upper(firstName(name))}!</Display>
          <p className="mf-done-sub">{owes && !mpPaid && !receiptSent ? "Tu cita quedó agendada. Falta el abono para asegurarla." : "Tu cita quedó agendada."}</p>
          <div className="mf-summary">
            <div className="mf-summary-photo"><BarberPhoto barber={barber} sizes="80px" /></div>
            <div>
              <strong>{clock12(confirmation.time).clock} {clock12(confirmation.time).half}</strong>
              <span>{capital(longDate(confirmation.date))}</span>
              <span><b>{confirmation.service}</b> con {firstName(confirmation.barber)} · {formatPrice(confirmation.price)}</span>
            </div>
          </div>
          <p className="mf-ref">Reserva Nº {reference}</p>
          {owes && (
            <div className="mf-deposit">
              {mpMode && confirmation.token && <MercadoPagoBox slug={slug} confirmation={confirmation} checkOnOpen={false} onPaid={onMpPaid} />}
              {!mpPaid && <DepositBox t={t} price={confirmation.price} deposit={confirmation.deposit} phone={settings.phone} mpOnly={mpMode === "mp"} transfer={{ reference, barber: confirmation.barber, instructions: confirmation.instructions, paidToBarber: confirmation.paidToBarber }} />}
              {confirmation.token && mpMode !== "mp" && !mpPaid && (
                <div className={`receipt-box ${receiptSent ? "is-sent" : ""}`}>
                  <input ref={fileRef} type="file" accept="image/*" hidden aria-label={t.receiptButton} onChange={(event) => uploadReceipt(event.target.files?.[0])} />
                  {receiptSent ? <p className="receipt-done" role="status"><Check size={16} /> {t.receiptDone}</p> : (
                    <>
                      <div><strong>{t.receiptTitle}</strong><span>{t.receiptText}</span></div>
                      <button type="button" className="button button-gold" disabled={uploading} onClick={() => fileRef.current?.click()}>{uploading ? t.receiptUploading : t.receiptButton} <Upload size={16} /></button>
                    </>
                  )}
                  {receiptError && <p className="form-error" role="alert">{receiptError}</p>}
                </div>
              )}
            </div>
          )}
          <div className="mf-done-foot">
            <p>{[settings.address, settings.commune].filter(Boolean).join(", ")}{settings.city ? ` · ${settings.city}` : ""}</p>
            {waAfter ? <a className="mf-help" href={waAfter} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={18} /> <i aria-hidden="true" /> Volver a WhatsApp</a> : <Link className="mf-help" href={`/${slug}`}>Volver a la barbería</Link>}
          </div>
        </section>
      )}

      {flash && <div className="mf-flash" role="status"><Display as="p">¡CITA<br />AGENDADA!</Display></div>}
    </main>
  );
}

function Header({ shopName, logo, slug, step, onHome, onBookings }: { shopName: string; logo: string; slug: string; step: Step; onHome: () => void; onBookings: () => void }) {
  const home = step === "barber";
  return (
    <header className="mf-header">
      <Link href={`/${slug}`} className="mf-brand" aria-label={`${shopName}, ver la página de la barbería`}>
        {logo && <Image src={logo} alt="" width={120} height={34} unoptimized />}
        <span>{shopName}</span>
      </Link>
      <nav aria-label="Reserva">
        <button type="button" className={home ? "active" : ""} aria-current={home ? "page" : undefined} onClick={onHome}>Inicio</button>
        <button type="button" className={!home ? "active" : ""} aria-current={!home ? "page" : undefined} onClick={onBookings} disabled={step === "done"}>Reservas</button>
        <Link href={`/${slug}`} className="mf-icon" aria-label="Ver la página de la barbería"><Store size={19} /></Link>
      </nav>
    </header>
  );
}
