"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import { Dotted } from "@/app/components/booking-modal";
import { useDialog } from "@/app/components/use-dialog";
import type { GalleryItem } from "@/lib/site-config";
import type { Texts } from "@/lib/texts";

/** Before/after: drag the handle (or use the arrow keys on it) to reveal the "antes" photo. */
function Compare({ before, after, alt }: { before: string; after: string; alt: string }) {
  const [split, setSplit] = useState(50);
  return (
    <div className="compare" style={{ ["--split" as string]: `${split}%` }}>
      <Image src={after} alt={`${alt}, después`} width={1400} height={1400} unoptimized={after.startsWith("/api/")} sizes="100vw" />
      <div className="compare-before" aria-hidden="true"><Image src={before} alt="" width={1400} height={1400} unoptimized={before.startsWith("/api/")} sizes="100vw" /></div>
      <span className="compare-tag before">ANTES</span>
      <span className="compare-tag after">DESPUÉS</span>
      <span className="compare-handle" aria-hidden="true" />
      <input className="compare-range" type="range" min={0} max={100} value={split} onChange={(event) => setSplit(Number(event.target.value))} onKeyDown={(event) => event.stopPropagation()} aria-label="Comparar antes y después" />
    </div>
  );
}

function Lightbox({ items, index, onMove, onClose }: { items: GalleryItem[]; index: number; onMove: (index: number) => void; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialog(dialogRef, closeRef, onClose);
  const item = items[index];
  const go = (step: number) => onMove((index + step + items.length) % items.length);
  return (
    <div
      className="gallery-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={item.caption || `Foto ${index + 1} de ${items.length}`}
      ref={dialogRef}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => { if (event.key === "ArrowRight") go(1); if (event.key === "ArrowLeft") go(-1); }}
    >
      <button type="button" className="gallery-lightbox-close" ref={closeRef} onClick={onClose} aria-label="Cerrar"><X size={22} /></button>
      {items.length > 1 && <button type="button" className="gallery-lightbox-nav prev" onClick={() => go(-1)} aria-label="Foto anterior"><ChevronLeft size={26} /></button>}
      <figure>
        {item.before ? <Compare key={item.url} before={item.before} after={item.url} alt={item.caption || `Corte ${index + 1}`} /> : <Image src={item.url} alt={item.caption || `Corte ${index + 1}`} width={1400} height={1400} unoptimized={item.url.startsWith("/api/")} sizes="100vw" />}
        <figcaption>{item.caption && <strong>{item.caption}</strong>}<span>{index + 1} / {items.length}</span></figcaption>
      </figure>
      {items.length > 1 && <button type="button" className="gallery-lightbox-nav next" onClick={() => go(1)} aria-label="Foto siguiente"><ChevronRight size={26} /></button>}
    </div>
  );
}

/** "Nuestros cortes": the owner's photo gallery. Not shown at all while it has no photos. */
export default function Gallery({ items, texts: t }: { items: GalleryItem[]; texts: Texts }) {
  const [open, setOpen] = useState<number | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (!items.length) return null;
  return (
    <section className="gallery section-light" id="galeria" aria-labelledby="gallery-title">
      <div className="shell">
        <div className="section-heading">
          <div>
            <p className="section-kicker"><span>✳</span> / {t.galleryKicker} <i /></p>
            <h2 id="gallery-title">{t.galleryTitle1 && <><Dotted text={t.galleryTitle1} /><br /></>}<em>{t.galleryTitle2}</em></h2>
          </div>
          {t.galleryText && <div className="section-heading-aside"><p>{t.galleryText}</p></div>}
        </div>
        <ul className={`gallery-grid count-${Math.min(items.length, 6)}`}>
          {items.map((item, index) => (
            <li key={item.url} data-reveal style={{ ["--i" as string]: index % 4 }}>
              <button type="button" onClick={() => setOpen(index)} aria-label={`Ver en grande: ${item.caption || `corte ${index + 1}`}`}>
                <Image src={item.url} alt={item.caption || `Corte ${index + 1}`} width={600} height={600} loading="lazy" unoptimized={item.url.startsWith("/api/")} sizes="(max-width: 600px) 50vw, 25vw" />
                <span className="gallery-zoom" aria-hidden="true"><Expand size={16} /></span>
                {item.before && <span className="gallery-ba" aria-hidden="true">ANTES / DESPUÉS</span>}
                {item.before && <span className="gallery-before" aria-hidden="true"><Image src={item.before} alt="" width={600} height={600} loading="lazy" unoptimized={item.before.startsWith("/api/")} sizes="(max-width: 600px) 50vw, 25vw" /></span>}
                {item.caption && <span className="gallery-caption">{item.caption}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {open !== null && items[open] && <Lightbox items={items} index={open} onMove={setOpen} onClose={close} />}
    </section>
  );
}
