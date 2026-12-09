"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Camera, ImageUp, RotateCcw, ScanFace, ShieldCheck, Sparkles, X } from "lucide-react";
import { Dotted } from "@/app/components/booking-modal";
import { useDialog } from "@/app/components/use-dialog";
import { formatPrice, type ServiceItem } from "@/lib/booking";
import { shrinkImage } from "@/lib/shrink-image";
import type { Texts } from "@/lib/texts";

type Suggestion = { nombre: string; porque: string; mantenimiento: string; servicio: string };
type Analysis = { rostro: string; sugerencias: Suggestion[]; barba: string; consejo: string };
type Prefs = { largo: string; estilo: string; barba: string };
export type AdvisorBooking = { serviceId: number; note: string };

const FAILED = "No pudimos analizar la foto, intenta de nuevo.";
const LOADING_LINES = ["Mirando la forma de tu rostro…", "Revisando proporciones y frente…", "Eligiendo cortes que te favorecen…", "Preparando tus sugerencias…"];
const OPTIONS = {
  largo: [["", "Me da igual"], ["corto", "Corto"], ["medio", "Medio"], ["largo", "Largo"]],
  estilo: [["", "Me da igual"], ["clásico", "Clásico"], ["moderno", "Moderno"], ["atrevido", "Atrevido"]],
  barba: [["", "Me da igual"], ["sí", "Con barba"], ["no", "Sin barba"]],
} as const;

const plain = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = (value: string) => new Set(plain(value).split(/[^a-z0-9]+/).filter((word) => word.length > 2));

/** The offered service closest to what the advisor named ("Corte + barba", "Corte clásico"…). */
export function closestService(suggestion: Pick<Suggestion, "servicio" | "nombre">, services: ServiceItem[]) {
  if (!services.length) return null;
  const wanted = plain(suggestion.servicio || "");
  const exact = services.find((service) => plain(service.name) === wanted);
  if (exact) return exact;
  const target = words(`${suggestion.servicio} ${suggestion.servicio} ${suggestion.nombre}`);
  const beard = /barba/.test(wanted);
  let best = services[0];
  let bestScore = -1;
  for (const service of services) {
    const name = plain(service.name);
    const own = words(`${service.name} ${service.description}`);
    let score = 0;
    for (const word of target) if (own.has(word)) score += 2;
    if (wanted && (name.includes(wanted) || wanted.includes(name))) score += 4;
    if (beard === /barba/.test(name)) score += 1;
    if (!beard && /corte/.test(name)) score += 1;
    if (score > bestScore) { best = service; bestScore = score; }
  }
  return best;
}

function isAnalysis(value: unknown): value is Analysis {
  const data = value as Analysis;
  return Boolean(data && typeof data === "object" && Array.isArray(data.sugerencias) && data.sugerencias.length > 0 && data.sugerencias.every((item) => item && typeof item.nombre === "string"));
}

async function toBase64(blob: Blob) {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  return window.btoa(binary);
}

/** The dialog: take or choose a selfie, pick preferences, see 3 suggested cuts and book one. The photo is never stored. */
export function AdvisorDialog({ endpoint, services, texts: t, onClose, onBook }: { endpoint: string; services: ServiceItem[]; texts: Texts; onClose: () => void; onBook: (booking: AdvisorBooking) => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  useDialog(dialogRef, closeRef, onClose);
  const [photo, setPhoto] = useState<{ blob: Blob; preview: string } | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({ largo: "", estilo: "", barba: "" });
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [line, setLine] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Analysis | null>(null);

  // The preview lives only in this tab's memory and is released when the photo changes or the dialog closes.
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview); }, [photo]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setInterval(() => setLine((value) => (value + 1) % LOADING_LINES.length), 2200);
    return () => window.clearInterval(timer);
  }, [status]);

  async function choose(file?: File) {
    if (!file) return;
    setError("");
    setResult(null);
    setStatus("idle");
    try {
      const blob = await shrinkImage(file, 1024, 0.8);
      setPhoto({ blob, preview: URL.createObjectURL(blob) });
    } catch {
      setError("No pudimos leer esa imagen. Prueba con otra foto (JPG o PNG).");
    } finally {
      if (cameraRef.current) cameraRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  }

  async function analyze() {
    if (!photo) return;
    setStatus("loading");
    setLine(0);
    setError("");
    const controller = new AbortController();
    abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 45_000);
    try {
      const prefsSent = Object.fromEntries(Object.entries(prefs).filter(([, value]) => value));
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: await toBase64(photo.blob), mimeType: "image/jpeg", prefs: prefsSent }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !isAnalysis(data)) throw new Error("bad answer");
      setResult({ ...data, sugerencias: data.sugerencias.slice(0, 3) });
      setStatus("done");
    } catch {
      setError(FAILED);
      setStatus("idle");
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function reset() {
    setPhoto(null);
    setResult(null);
    setError("");
    setStatus("idle");
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="booking-modal advisor-modal" role="dialog" aria-modal="true" aria-labelledby="advisor-title" ref={dialogRef}>
        <div className="modal-topline"><span>{t.aiKicker}</span><span>IA</span></div>
        <button className="modal-close" ref={closeRef} onClick={onClose} aria-label="Cerrar asesor"><X size={20} /></button>
        <div className="modal-heading">
          <p className="eyebrow dark-eyebrow"><span /> {t.aiKicker}</p>
          <h2 id="advisor-title">{result ? <>TUS 3 CORTES<span>.</span></> : <>TU PRÓXIMO CORTE<span>.</span></>}</h2>
          <p className="advisor-privacy"><ShieldCheck size={15} aria-hidden="true" /> La foto no se guarda. {t.aiPrivacy}</p>
        </div>

        {!result && (
          <div className="advisor-step">
            <input ref={cameraRef} type="file" accept="image/*" capture="user" hidden onChange={(event) => choose(event.target.files?.[0])} />
            <input ref={galleryRef} type="file" accept="image/*" hidden onChange={(event) => choose(event.target.files?.[0])} />
            <div className={`advisor-photo ${status === "loading" ? "is-scanning" : ""}`}>
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local preview held in memory, never uploaded to the site
                <img src={photo.preview} alt="Tu selfie" />
              ) : (
                <div className="advisor-photo-empty"><ScanFace size={46} strokeWidth={1.3} /><span>Mira de frente, con buena luz y el pelo despejado de la cara.</span></div>
              )}
              {status === "loading" && <span className="advisor-scan" aria-hidden="true" />}
            </div>
            <div className="advisor-photo-actions">
              <button type="button" className="button button-dark" disabled={status === "loading"} onClick={() => cameraRef.current?.click()}><Camera size={16} /> {photo ? "OTRA SELFIE" : "SACAR SELFIE"}</button>
              <button type="button" className="button advisor-ghost" disabled={status === "loading"} onClick={() => galleryRef.current?.click()}><ImageUp size={16} /> SUBIR FOTO</button>
            </div>
            <fieldset className="advisor-prefs" disabled={status === "loading"}>
              <legend>Tus preferencias (opcional)</legend>
              {(Object.keys(OPTIONS) as (keyof Prefs)[]).map((key) => (
                <div className="advisor-pref" key={key}>
                  <span>{key === "largo" ? "Largo" : key === "estilo" ? "Estilo" : "Barba"}</span>
                  <div role="radiogroup" aria-label={key}>
                    {OPTIONS[key].map(([value, label]) => <button type="button" role="radio" aria-checked={prefs[key] === value} key={label} className={prefs[key] === value ? "on" : ""} onClick={() => setPrefs({ ...prefs, [key]: value })}>{label}</button>)}
                  </div>
                </div>
              ))}
            </fieldset>
            {error && <p className="form-error" role="alert">{error}</p>}
            {status === "loading" ? (
              <p className="advisor-loading" role="status" aria-live="polite"><span className="advisor-spinner" aria-hidden="true" /> {LOADING_LINES[line]} <small>Tarda unos segundos.</small></p>
            ) : (
              <button type="button" className="button button-gold confirm-button" disabled={!photo} onClick={analyze}>{error ? "INTENTAR DE NUEVO" : "ANALIZAR MI ROSTRO"} <Sparkles size={16} /></button>
            )}
          </div>
        )}

        {result && (
          <div className="advisor-result">
            {result.rostro && <p className="advisor-face"><ScanFace size={18} aria-hidden="true" /> <span><strong>Tu rostro:</strong> {result.rostro}</span></p>}
            <div className="advisor-cards">
              {result.sugerencias.map((item, index) => {
                const service = closestService(item, services);
                return (
                  <article className="advisor-card" key={`${item.nombre}-${index}`} style={{ ["--i" as string]: index }}>
                    <span className="advisor-card-number">0{index + 1}</span>
                    <h3>{item.nombre}</h3>
                    {item.porque && <p>{item.porque}</p>}
                    {item.mantenimiento && <p className="advisor-meta"><strong>Mantención:</strong> {item.mantenimiento}</p>}
                    {service && <p className="advisor-meta"><strong>Servicio:</strong> {service.name} · {formatPrice(service.price)}</p>}
                    {service && <button type="button" className="button button-dark" onClick={() => onBook({ serviceId: service.id, note: `Corte sugerido por IA: ${item.nombre}` })}>RESERVAR ESTE CORTE <ArrowRight size={15} /></button>}
                  </article>
                );
              })}
            </div>
            {result.barba && <p className="advisor-tip"><strong>Barba:</strong> {result.barba}</p>}
            {result.consejo && <p className="advisor-tip"><strong>Consejo:</strong> {result.consejo}</p>}
            <button type="button" className="success-close advisor-again" onClick={reset}><RotateCcw size={13} /> PROBAR CON OTRA FOTO</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The section on the public page that invites customers to try the advisor. */
export default function AiAdvisorSection({ texts: t, onOpen }: { texts: Texts; onOpen: () => void }) {
  return (
    <section className="advisor-band" id="asesor" aria-labelledby="advisor-band-title">
      <div className="shell advisor-band-inner" data-reveal>
        <div className="advisor-band-icon" aria-hidden="true"><ScanFace size={40} strokeWidth={1.3} /><Sparkles size={18} /></div>
        <div>
          <p className="section-kicker light-kicker"><span>✳</span> / {t.aiKicker} <i /></p>
          <h2 id="advisor-band-title">{t.aiTitle1 && <>{t.aiTitle1}<br /></>}<em><Dotted text={t.aiTitle2} /></em></h2>
          {t.aiText && <p>{t.aiText}</p>}
          <p className="advisor-band-privacy"><ShieldCheck size={14} aria-hidden="true" /> La foto no se guarda. {t.aiPrivacy}</p>
        </div>
        <button type="button" className="button button-gold" onClick={onOpen}>{t.aiButton} <Sparkles size={16} /></button>
      </div>
    </section>
  );
}

export function useAdvisor() {
  const [open, setOpen] = useState(false);
  return { open, show: useCallback(() => setOpen(true), []), hide: useCallback(() => setOpen(false), []) };
}
