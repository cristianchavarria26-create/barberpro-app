"use client";

import { shopUrl, useShopSlug } from "./shop-context";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, Clock3, Crown, MapPin, Scissors, Sparkles, Upload, X } from "lucide-react";
import { WhatsAppIcon, whatsappLink } from "@/app/components/whatsapp";
import { savePending, type Confirmation, type Pending } from "@/app/components/pending";
import { addDays, formatDate, formatPrice, todayInChile, type BarberItem, type ServiceItem, type SiteSettings } from "@/lib/booking";
import { shrinkImage } from "@/lib/shrink-image";
import { fill, type Texts } from "@/lib/texts";
import { LegalNotice } from "@/app/components/legal";

/** What the modal opens with. `time` preselects a start time (the "next free slot" chip); `note` travels with the reservation (the AI advisor's cut). */
export type Selection = { serviceId: number; barberId: number | "any"; date: string; time?: string; note?: string };
type Slot = { time: string; available: boolean };
type Props = {
  selection: Selection;
  services: ServiceItem[];
  barbers: BarberItem[];
  settings: SiteSettings;
  texts: Texts;
  /** Reopens a reservation made earlier on this device, straight at the "upload your receipt" screen. */
  resume?: Pending;
  /** The signed-in club member: their details are filled in and the visit counts on their card. */
  member?: { name: string; phone: string; email: string } | null;
  clubEnabled?: boolean;
  onJoinClub?: (prefill: { email: string; name: string; phone: string }) => void;
  /** Reopened on the way back from Mercado Pago: the deposit is checked right away. */
  mpReturn?: boolean;
  onClose: () => void;
};
type Transfer = { reference: string; barber: string; instructions: string; paidToBarber: boolean };

/** Shows a title with its final period in the accent colour, as the original design does. */
export function Dotted({ text, className }: { text: string; className?: string }) {
  if (!text.endsWith(".")) return <>{text}</>;
  return <>{text.slice(0, -1)}<span className={className}>.</span></>;
}

// Before reserving it shows only the amounts. The account to transfer to appears once the
// reservation exists, because the deposit goes to whichever barber was assigned.
export function DepositBox({ t, price, deposit, phone, transfer, mpOnly }: { t: Texts; price: number; deposit: number; phone: string; transfer?: Transfer; mpOnly?: boolean }) {
  const values = { telefono: phone, reserva: transfer?.reference ?? "", barbero: transfer?.barber ?? "" };
  return (
    <div className="deposit-box">
      <div className="deposit-row"><span>{fill(t.depositLabel, values)}</span><strong>{formatPrice(deposit)}</strong></div>
      {price > deposit && <div className="deposit-row rest"><span>{t.depositRest}</span><strong>{formatPrice(price - deposit)}</strong></div>}
      {mpOnly ? (
        <p className="deposit-note">El abono se paga con Mercado Pago (tarjeta de débito, crédito o saldo en Mercado Pago).</p>
      ) : !transfer ? (
        t.depositWait && <p className="deposit-note">{t.depositWait}</p>
      ) : transfer.instructions ? (
        <>
          <p className="deposit-label">{t.depositData}</p>
          <p className="deposit-data">{transfer.instructions}</p>
          {transfer.paidToBarber && t.depositTo && <p className="deposit-note">{fill(t.depositTo, values)}</p>}
          {t.depositReference && <p className="deposit-note">{fill(t.depositReference, values)}</p>}
        </>
      ) : (
        <p className="deposit-note">{fill(t.depositCallRef, values)}</p>
      )}
    </div>
  );
}

type MpState = "idle" | "opening" | "checking" | "paid" | "pending" | "rejected" | "none";

/** Pays the deposit with the shop's own Mercado Pago (Checkout Pro) and shows whether it was paid. */
export function MercadoPagoBox({ slug, confirmation, checkOnOpen, onPaid }: { slug: string; confirmation: Confirmation; checkOnOpen: boolean; onPaid: () => void }) {
  const [state, setState] = useState<MpState>(checkOnOpen ? "checking" : "idle");
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const call = useCallback(async (action: "start" | "check") => {
    const response = await fetch("/api/appointments/abono-mp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop: slug, id: confirmation.id, token: confirmation.token, action }) }).catch(() => null);
    const data = response ? await response.json().catch(() => null) : null;
    if (!response || !data?.ok) {
      if (data?.final) savePending(null);
      throw new Error(data?.error || "No pudimos conectar con Mercado Pago. Inténtalo de nuevo.");
    }
    return data as { url?: string; state?: MpState };
  }, [slug, confirmation.id, confirmation.token]);

  // Coming back from Mercado Pago, the payment can take a few seconds to show up: ask up to 6 times.
  useEffect(() => {
    if (state !== "checking") return;
    let stop = false;
    const timer = window.setTimeout(async () => {
      try {
        const answer = await call("check");
        if (stop) return;
        if (answer.state === "paid") { setState("paid"); onPaid(); return; }
        if (tries < 5 && answer.state !== "rejected") { setTries((value) => value + 1); return; }
        setState(answer.state === "rejected" ? "rejected" : answer.state === "pending" ? "pending" : "none");
      } catch (err) {
        if (!stop) { setState("idle"); setError(err instanceof Error ? err.message : "No pudimos revisar el pago."); }
      }
    }, tries === 0 ? 600 : 3000);
    return () => { stop = true; window.clearTimeout(timer); };
  }, [state, tries, call, onPaid]);

  async function pay() {
    setState("opening");
    setError("");
    try {
      const answer = await call("start");
      if (!answer.url) throw new Error("Mercado Pago no entregó el enlace de pago.");
      window.location.assign(answer.url);
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "No pudimos abrir Mercado Pago.");
    }
  }

  if (state === "paid") return <div className="receipt-box is-sent mp-box"><p className="receipt-done" role="status"><Check size={16} /> Abono pagado con Mercado Pago. ¡Tu hora quedó asegurada!</p></div>;
  return (
    <div className="receipt-box mp-box">
      <div>
        <strong>Paga tu abono con Mercado Pago</strong>
        <span>
          {state === "checking" ? "Revisando tu pago con Mercado Pago…"
            : state === "pending" ? "Tu pago aún no aparece como aprobado. Si ya pagaste, espera un momento y revisa de nuevo."
            : state === "rejected" ? "El pago no se completó. Puedes intentarlo otra vez."
            : state === "none" ? "Todavía no vemos tu pago. Si ya pagaste, espera un momento y revisa de nuevo."
            : `Con tarjeta o saldo de Mercado Pago, directo a la barbería. Vuelves aquí al terminar.`}
        </span>
      </div>
      <div className="mp-actions">
        <button type="button" className="button button-gold" disabled={state === "opening" || state === "checking"} onClick={() => void pay()}>{state === "opening" ? "Abriendo Mercado Pago…" : `Pagar ${formatPrice(confirmation.deposit)} con Mercado Pago`} <ArrowRight size={16} /></button>
        {(state === "pending" || state === "none" || state === "rejected") && <button type="button" className="receipt-change" onClick={() => { setTries(5); setState("checking"); }}>Revisar de nuevo</button>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}

export default function BookingModal({ selection, services, barbers, settings, texts: t, resume, member, clubEnabled, onJoinClub, mpReturn, onClose }: Props) {
  const slug = useShopSlug();
  const resumed = Boolean(resume);
  const [serviceId, setServiceId] = useState(selection.serviceId);
  const [barberId, setBarberId] = useState<number | "any">(selection.barberId);
  const [date, setDate] = useState(selection.date);
  const [time, setTime] = useState(selection.time ?? "");
  const note = selection.note ?? "";
  const [slots, setSlots] = useState<Slot[]>([]);
  const [closed, setClosed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"schedule" | "details" | "success">(resume ? "success" : "schedule");
  const [name, setName] = useState(resume?.name ?? member?.name ?? "");
  const [phone, setPhone] = useState(resume ? "" : member?.phone ?? "");
  const [email, setEmail] = useState(resume ? "" : member?.email ?? "");
  const [accepted, setAccepted] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(resume?.confirmation ?? null);
  const [uploading, setUploading] = useState(false);
  const [receiptSent, setReceiptSent] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const [mpPaid, setMpPaid] = useState(false);
  const onMpPaid = useCallback(() => { setMpPaid(true); savePending(null); }, []);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const service = services.find((item) => item.id === serviceId) ?? services[0];
  // Each barber asks for their own deposit (or the shop's, or none). With "any barber" the highest
  // one they could be asked for is shown; the confirmation then shows the real one.
  const chosen = barbers.filter((item) => barberId === "any" || item.id === barberId);
  const deposit = service ? Math.max(0, ...chosen.map((item) => item.deposit ?? settings.depositAmount)) : 0;
  const today = todayInChile();
  const brandFull = `${t.brandName.replace(/\.$/, "")} ${t.brandTagline}`.trim();
  const reference = confirmation ? String(confirmation.id).padStart(4, "0") : "";
  // The pieces a text can mention, such as {abono} or {nombre}.
  const values = {
    abono: formatPrice(confirmation ? confirmation.deposit : deposit),
    nombre: name.trim().split(" ")[0],
    reserva: reference,
    telefono: settings.phone,
    barbero: confirmation?.barber ?? "",
  };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab" || !dialogRef.current) return;
      const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]):not([hidden]), select:not([disabled]), a[href]"));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = oldOverflow;
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    if (resumed) return; // Reopened only to upload a receipt: there is no time to choose.
    const controller = new AbortController();
    const params = new URLSearchParams({ date, barber: String(barberId), service: String(serviceId) });
    fetch(shopUrl(`/api/availability?${params}`, slug), { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No pudimos consultar los horarios.");
        setSlots(data.slots);
        setClosed(data.closed);
        // A preselected time stays chosen only while it is still free.
        setTime((current) => (data.slots.some((slot: Slot) => slot.time === current && slot.available) ? current : ""));
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") setError(err.message || "No pudimos consultar los horarios.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [resumed, date, barberId, serviceId, refresh, slug]);

  function resetAvailability() {
    setLoading(true);
    setTime("");
    setSlots([]);
    setClosed(false);
    setError("");
  }

  async function submitReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop: slug, serviceId, barberId, date, time, name, phone, email, acceptDeposit: accepted, note }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) { resetAvailability(); setStep("schedule"); setRefresh((value) => value + 1); }
        throw new Error(data.error || "No pudimos guardar tu reserva.");
      }
      setConfirmation(data);
      setStep("success");
      // Remember it on this device, so the receipt can still be uploaded after leaving to make the transfer.
      if (data.deposit > 0 && data.token) savePending({ confirmation: data, name });
      // Mercado Pago's checkout leaves this page; the reservation is remembered above so it can be resumed.
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ocurrió un error. Inténtalo nuevamente.");
    } finally {
      setSending(false);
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
        // "final" means there is nothing left to upload (cancelled, or the deposit was already confirmed).
        if (data?.final) savePending(null);
        throw new Error(data?.error || `No pudimos subir la imagen (código ${response.status}). Inténtalo de nuevo.`);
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

  function downloadCalendar() {
    if (!confirmation) return;
    const day = confirmation.date.replace(/-/g, "");
    const [hours, minutes] = confirmation.time.split(":").map(Number);
    const end = hours * 60 + minutes + confirmation.duration;
    const startTime = `${String(hours).padStart(2, "0")}${String(minutes).padStart(2, "0")}00`;
    const endTime = `${String(Math.floor(end / 60)).padStart(2, "0")}${String(end % 60).padStart(2, "0")}00`;
    const escape = (value: string) => value.replace(/[,;]/g, (mark) => `\\${mark}`);
    const location = escape(`${settings.address}, ${settings.commune}, ${settings.city}`);
    const calendar = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Reservas//ES", "BEGIN:VEVENT", `UID:reserva-${confirmation.id}@barberia`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`, `DTSTART;TZID=America/Santiago:${day}T${startTime}`, `DTEND;TZID=America/Santiago:${day}T${endTime}`, `SUMMARY:${escape(`${confirmation.service} - ${brandFull}`)}`, `LOCATION:${location}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "reserva.ics";
    link.click();
    URL.revokeObjectURL(url);
  }

  const owes = Boolean(confirmation && confirmation.deposit > 0);
  const mpMode = confirmation?.mp ?? null;
  const mpOnly = mpMode === "mp";
  const settled = receiptSent || mpPaid;

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="booking-modal-title" ref={dialogRef}>
        <div className="modal-topline"><span>{brandFull}</span><span>{t.modalTop}</span></div>
        <button className="modal-close" ref={closeRef} onClick={onClose} aria-label="Cerrar reserva"><X size={20} /></button>
        {step !== "success" && service && (
          <>
            <div className="modal-heading">
              {t.modalKicker && <p className="eyebrow dark-eyebrow"><span /> {t.modalKicker}</p>}
              <h2 id="booking-modal-title"><Dotted text={t.modalTitle} /></h2>
              <p>{deposit > 0 ? fill(t.modalIntroDeposit, values) : t.modalIntro}</p>
            </div>
            <div className="modal-progress" role="progressbar" aria-label="Avance de la reserva" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step === "schedule" ? 1 : 2}><i style={{ width: step === "schedule" ? "33%" : "66%" }} /></div>
            {note && <p className="modal-note"><Sparkles size={14} aria-hidden="true" /> {note}</p>}
            <div className="modal-steps" aria-label="Pasos de la reserva">
              <div className={step === "schedule" ? "current" : "done"}><span>{step === "details" ? <Check size={13} /> : "01"}</span> {t.modalStep1}</div>
              <div className={step === "details" ? "current" : ""}><span>02</span> {deposit > 0 ? t.modalStep2Deposit : t.modalStep2}</div>
            </div>
          </>
        )}

        {step === "schedule" && service && (
          <div className="schedule-step step-anim">
            <div className="modal-fields">
              <label className="modal-field"><span>{t.quickService}</span><div className="modal-input"><Scissors size={17} /><select value={serviceId} onChange={(event) => { resetAvailability(); setServiceId(Number(event.target.value)); }} aria-label="Servicio">{services.map((item) => <option key={item.id} value={item.id}>{item.name} · {formatPrice(item.price)}</option>)}</select><ChevronDown size={16} /></div></label>
              <label className="modal-field"><span>{t.quickBarber}</span><div className="modal-input"><select value={String(barberId)} onChange={(event) => { resetAvailability(); setBarberId(event.target.value === "any" ? "any" : Number(event.target.value)); }} aria-label="Barbero"><option value="any">{t.modalAnyBarber}</option>{barbers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><ChevronDown size={16} /></div></label>
              <label className="modal-field"><span>{t.quickDate}</span><div className="modal-input date-modal-input"><CalendarDays size={17} /><input type="date" value={date} min={today} max={addDays(today, 90)} onChange={(event) => { resetAvailability(); setDate(event.target.value); }} aria-label="Fecha de la reserva" /></div></label>
            </div>
            <div className="date-chips" role="group" aria-label="Elige el día">
              {Array.from({ length: 8 }, (_, index) => addDays(today, index)).map((day, index) => (
                <button type="button" key={day} className={day === date ? "date-chip selected" : "date-chip"} aria-pressed={day === date} onClick={() => { if (day !== date) { resetAvailability(); setDate(day); } }}>
                  <small>{index === 0 ? "HOY" : index === 1 ? "MAÑANA" : formatDate(day, { weekday: "short" }).replace(".", "").toUpperCase()}</small>
                  <strong>{Number(day.slice(8))}</strong>
                </button>
              ))}
            </div>
            <div className="slots-heading"><div><h3>{t.modalSlots}</h3><p>{formatDate(date)}</p></div><span><Clock3 size={15} /> {service.duration} MIN</span></div>
            <div className="slots-area" aria-live="polite">
              {loading ? (
                <div className="slots-skeleton" role="status" aria-label={t.modalLoading}>{Array.from({ length: 8 }, (_, index) => <span key={index} />)}</div>
              ) : closed ? <p className="slots-message">{t.modalClosed}</p> : !slots.some((slot) => slot.available) ? <p className="slots-message">{t.modalEmpty}</p> : (
                [["Mañana", 0, 12], ["Tarde", 12, 18], ["Noche", 18, 24]].map(([label, from, to]) => {
                  const group = slots.filter((slot) => slot.available && Number(slot.time.slice(0, 2)) >= Number(from) && Number(slot.time.slice(0, 2)) < Number(to));
                  if (!group.length) return null;
                  return (
                    <div className="slots-group" key={String(label)}>
                      <span className="slots-group-label">{label} <small>· {group.length} {group.length === 1 ? "hora" : "horas"}</small></span>
                      <div className="slots-grid">{group.map((slot, index) => <button type="button" key={slot.time} style={{ ["--i" as string]: Math.min(index, 10) }} className={time === slot.time ? "time-slot selected" : "time-slot"} aria-pressed={time === slot.time} onClick={() => { setTime(slot.time); setError(""); }}>{slot.time}</button>)}</div>
                    </div>
                  );
                })
              )}
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="modal-bottom"><div><span>{t.modalTotal}</span><strong>{formatPrice(service.price)}</strong>{deposit > 0 && t.modalDepositHint && <small>{fill(t.modalDepositHint, values)}</small>}</div><button className="button button-dark" disabled={!time || loading} onClick={() => { setError(""); setStep("details"); }}>{t.modalContinue} <ArrowRight size={17} /></button></div>
          </div>
        )}

        {step === "details" && service && (
          <form onSubmit={submitReservation} className="details-step step-anim">
            <button type="button" className="back-link" onClick={() => { setError(""); setStep("schedule"); }}><ArrowLeft size={15} /> {t.modalBack}</button>
            <div className="reservation-summary"><div className="summary-icon"><Scissors size={21} /></div><div><strong>{service.name}</strong>{note && <span>{note}</span>}<span>{formatDate(date)} · {time} hrs</span><span>{barberId === "any" ? t.modalFirstBarber : barbers.find((item) => item.id === barberId)?.name} · {service.duration} min</span></div><b>{formatPrice(service.price)}</b></div>
            {member && <p className="club-booking-badge"><Crown size={16} aria-hidden="true" /> Reservas como socio del club: esta visita suma a tu tarjeta.</p>}
            {t.modalDetailsTitle && <h3>{t.modalDetailsTitle}</h3>}
            {t.modalDetailsText && <p className="details-help">{t.modalDetailsText}</p>}
            <div className="customer-fields"><label>{t.modalName} <input required minLength={2} maxLength={100} placeholder={t.modalNameExample} aria-label="Nombre completo" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label><label>{t.modalPhone} <input required type="tel" maxLength={30} placeholder={t.modalPhoneExample} aria-label="Teléfono" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" /></label><label>{t.modalEmail} <span>{t.modalOptional}</span><input type="email" maxLength={160} placeholder={t.modalEmailExample} aria-label="Correo electrónico" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label></div>
            {deposit > 0 && (
              <>
                <DepositBox t={t} price={service.price} deposit={deposit} phone={settings.phone} mpOnly={settings.mpDeposit === "mp"} />
                {settings.mpDeposit === "both" && <p className="deposit-note">Podrás pagar el abono con Mercado Pago o por transferencia.</p>}
                <label className="deposit-check"><input type="checkbox" required checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /> {fill(t.modalAccept, values)}</label>
              </>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-dark confirm-button" type="submit" disabled={sending}>{sending ? t.modalSending : deposit > 0 ? fill(t.modalSubmitDeposit, values) : t.modalSubmit} <ArrowRight size={17} /></button>
            {deposit === 0 && t.modalNoDeposit && <p className="privacy-note">{t.modalNoDeposit}</p>}
            <LegalNotice action="Al reservar" />
          </form>
        )}

        {step === "success" && confirmation && (
          <div className="success-step">
            <div className="success-mark"><Check size={30} strokeWidth={2.5} /></div>
            <p className="eyebrow dark-eyebrow"><span /> {fill(t.modalReference, values)}</p>
            <h2 id="booking-modal-title">
              {!owes
                ? <>{t.modalDoneTitle1 && <>{t.modalDoneTitle1}<br /></>}<em>{t.modalDoneTitle2}</em></>
                : settled
                  ? <>{t.modalSentTitle1 && <>{t.modalSentTitle1}<br /></>}<em>{t.modalSentTitle2}</em></>
                  : <>{t.modalPendingTitle1 && <>{t.modalPendingTitle1}<br /></>}<em>{t.modalPendingTitle2}</em></>}
            </h2>
            <p>{mpPaid ? "Recibimos tu abono con Mercado Pago. Te esperamos." : fill(!owes ? t.modalDoneText : receiptSent ? t.modalSentText : t.modalPendingText, values)}</p>
            <div className="success-details"><div><CalendarDays size={18} /><span>{formatDate(confirmation.date)}<strong>{confirmation.time} hrs</strong></span></div><div><Scissors size={18} /><span>{confirmation.service}<strong>{confirmation.barber}</strong></span></div><div><MapPin size={18} /><span>{settings.address}<strong>{settings.commune}, {settings.city}</strong></span></div></div>
            {owes && mpMode && confirmation.token && <MercadoPagoBox slug={slug} confirmation={confirmation} checkOnOpen={Boolean(mpReturn)} onPaid={onMpPaid} />}
            {owes && !mpPaid && <DepositBox t={t} price={confirmation.price} deposit={confirmation.deposit} phone={settings.phone} mpOnly={mpOnly} transfer={{ reference, barber: confirmation.barber, instructions: confirmation.instructions, paidToBarber: confirmation.paidToBarber }} />}
            {owes && mpMode === "both" && !mpPaid && !receiptSent && <p className="deposit-note mp-or">O si prefieres, transfiere y sube el pantallazo:</p>}
            {owes && confirmation.token && !mpOnly && !mpPaid && (
              <div className={`receipt-box ${receiptSent ? "is-sent" : ""}`}>
                <input ref={fileRef} type="file" accept="image/*" hidden aria-label={t.receiptButton} onChange={(event) => uploadReceipt(event.target.files?.[0])} />
                {receiptSent ? (
                  <p className="receipt-done" role="status"><Check size={16} /> {t.receiptDone}<button type="button" className="receipt-change" disabled={uploading} onClick={() => fileRef.current?.click()}>{uploading ? t.receiptUploading : t.receiptChange}</button></p>
                ) : (
                  <>
                    <div><strong>{t.receiptTitle}</strong><span>{t.receiptText}</span></div>
                    <button type="button" className="button button-gold" disabled={uploading} onClick={() => fileRef.current?.click()}>{uploading ? t.receiptUploading : t.receiptButton} <Upload size={16} /></button>
                  </>
                )}
                {receiptError && <p className="form-error" role="alert">{receiptError}</p>}
              </div>
            )}
            {clubEnabled && !member && onJoinClub && (
              <div className="club-post-booking">
                <div className="club-post-copy"><strong><Crown size={14} aria-hidden="true" /> ¿AÚN NO ERES SOCIO?</strong><span>Únete gratis al club con {email ? <b>{email}</b> : "tu correo"} y <b>esta visita se suma a tu tarjeta</b> de premios.</span></div>
                <button type="button" className="button button-gold" onClick={() => onJoinClub({ email, name, phone })}>UNIRME GRATIS <ArrowRight size={15} /></button>
              </div>
            )}
            <div className="success-actions">
              <button className="button button-dark" onClick={downloadCalendar}>{t.modalCalendar} <CalendarDays size={16} /></button>
              {whatsappLink(settings.phone, "") && (
                <a className="button button-whatsapp" href={whatsappLink(settings.phone, fill(t.waAfterBooking, { marca: brandFull, reserva: reference, servicio: confirmation.service, fecha: formatDate(confirmation.date), hora: confirmation.time, barbero: confirmation.barber }))} target="_blank" rel="noopener noreferrer">
                  {t.waAfterBookingButton} <WhatsAppIcon size={16} />
                </a>
              )}
              <button className="success-close" onClick={onClose}>{t.modalClose}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
