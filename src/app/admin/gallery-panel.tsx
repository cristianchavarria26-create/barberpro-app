"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { adminCall } from "./api";
import type { PanelProps } from "./dashboard";
import { PhotoPicker } from "./photo-picker";
import { GALLERY_MAX, resolveSiteConfig, type GalleryItem } from "@/lib/site-config";

/** "Nuestros cortes": photos of the shop's work. With no photos the section is hidden on the site. */
export function GalleryPanel({ siteConfig, run, pending, onError }: PanelProps & { siteConfig: unknown; onError: (text: string) => void }) {
  const stored = resolveSiteConfig(siteConfig).gallery;
  const [items, setItems] = useState<GalleryItem[]>(stored);
  const unsaved = JSON.stringify(items) !== JSON.stringify(stored);
  const move = (index: number, step: number) => setItems((current) => {
    const next = [...current];
    const [item] = next.splice(index, 1);
    next.splice(index + step, 0, item);
    return next;
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(() => adminCall("saveGallery", { gallery: items }), items.length ? "Galería guardada. Ya se ve en el sitio." : "Galería vacía: la sección quedó oculta en el sitio.");
  }

  return (
    <form className="admin-card gallery-admin" aria-label="Galería de cortes" onSubmit={submit}>
      <h2>Galería: nuestros cortes</h2>
      <p className="admin-hint">Sube fotos de tus mejores trabajos (hasta {GALLERY_MAX}). Si agregas la «foto del antes», el cliente puede comparar antes y después deslizando. Se muestran en el sitio en una sección propia; sin fotos, la sección no aparece. Los títulos de la sección se editan en Textos.</p>
      {items.length > 0 && (
        <ul className="gallery-admin-grid">
          {items.map((item, index) => (
            <li key={item.url}>
              <div className="gallery-admin-photo"><Image src={item.url} alt={item.caption || `Foto ${index + 1}`} width={240} height={240} unoptimized /></div>
              {item.before ? (
                <div className="gallery-admin-before"><Image src={item.before} alt="Foto del antes" width={80} height={80} unoptimized /><span>Antes</span><button type="button" className="admin-btn" onClick={() => setItems((current) => current.map((entry, i) => (i === index ? { url: entry.url, caption: entry.caption } : entry)))}>Quitar</button></div>
              ) : (
                <PhotoPicker label="+ Foto del antes" disabled={pending} onUploaded={(url) => setItems((current) => current.map((entry, i) => (i === index ? { ...entry, before: url } : entry)))} onError={onError} />
              )}
              <input aria-label={`Descripción de la foto ${index + 1}`} maxLength={80} placeholder="Descripción (opcional)" value={item.caption} onChange={(event) => setItems((current) => current.map((entry, i) => (i === index ? { ...entry, caption: event.target.value } : entry)))} />
              <div className="gallery-admin-actions">
                <button type="button" className="admin-btn" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Mover antes"><ArrowUp size={13} /></button>
                <button type="button" className="admin-btn" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label="Mover después"><ArrowDown size={13} /></button>
                <button type="button" className="admin-btn danger" onClick={() => setItems((current) => current.filter((_, i) => i !== index))} aria-label="Quitar foto"><Trash2 size={13} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="admin-foot">
        <PhotoPicker label="Agregar foto" disabled={pending || items.length >= GALLERY_MAX} onUploaded={(url) => setItems((current) => [...current, { url, caption: "" }])} onError={onError} />
        <div className="admin-foot-actions">
          <span className={`texts-status ${unsaved ? "dirty" : ""}`}>{unsaved ? "Cambios sin guardar" : "Todo guardado"}</span>
          <button className="admin-btn primary" disabled={pending || !unsaved}>Guardar galería</button>
        </div>
      </div>
    </form>
  );
}

/** Links to the shop's profiles, shown in the footer and given to Google. Empty ones are hidden. */
export function SocialPanel({ siteConfig, run, pending }: PanelProps & { siteConfig: unknown }) {
  const stored = resolveSiteConfig(siteConfig).social;
  const [form, setForm] = useState(stored);
  const unsaved = JSON.stringify(form) !== JSON.stringify(stored);
  return (
    <form className="admin-card" aria-label="Redes sociales" onSubmit={(event) => { event.preventDefault(); run(() => adminCall("saveSocial", { input: form }), "Redes sociales guardadas."); }}>
      <h2>Redes sociales</h2>
      <div className="admin-grid grid-settings">
        <label className="admin-field">Instagram<input type="text" inputMode="url" maxLength={300} placeholder="https://instagram.com/tubarberia" value={form.instagram} onChange={(event) => setForm({ ...form, instagram: event.target.value })} /></label>
        <label className="admin-field">TikTok<input type="text" inputMode="url" maxLength={300} placeholder="https://tiktok.com/@tubarberia" value={form.tiktok} onChange={(event) => setForm({ ...form, tiktok: event.target.value })} /></label>
        <label className="admin-field">Facebook<input type="text" inputMode="url" maxLength={300} placeholder="https://facebook.com/tubarberia" value={form.facebook} onChange={(event) => setForm({ ...form, facebook: event.target.value })} /></label>
      </div>
      <div className="admin-foot">
        <span className="admin-hint">Aparecen en el pie de página. Si dejas todas vacías, esa columna no se muestra.</span>
        <button className="admin-btn primary" disabled={pending || !unsaved}>Guardar redes</button>
      </div>
    </form>
  );
}
