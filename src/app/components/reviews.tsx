"use client";

import { useShopSlug } from "./shop-context";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Star } from "lucide-react";
import type { Texts } from "@/lib/texts";

export type PublicReview = { id: number; name: string; rating: number; comment: string };

const FIVE = [1, 2, 3, 4, 5];

function ReviewCard({ review }: { review: PublicReview }) {
  return (
    <figure className="review-card">
      <span className="review-stars" role="img" aria-label={`${review.rating} de 5 estrellas`}>
        {FIVE.map((n) => <Star key={n} size={15} fill={n <= review.rating ? "currentColor" : "none"} />)}
      </span>
      <blockquote>{review.comment}</blockquote>
      <figcaption>{review.name}</figcaption>
    </figure>
  );
}

/** A swipeable row of reviews (scroll snap, no library). It advances on its own unless the visitor is reading or prefers no motion. */
function ReviewCarousel({ reviews }: { reviews: PublicReview[] }) {
  const track = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const [edges, setEdges] = useState({ start: true, end: reviews.length <= 1 });
  const step = (direction: number) => {
    const node = track.current;
    if (!node) return;
    const card = node.querySelector<HTMLElement>(".review-card");
    const width = (card?.offsetWidth ?? node.clientWidth) + 16;
    const atEnd = node.scrollLeft + node.clientWidth >= node.scrollWidth - 8;
    node.scrollTo({ left: direction > 0 && atEnd ? 0 : node.scrollLeft + direction * width, behavior: "smooth" });
  };
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const update = () => setEdges({ start: node.scrollLeft < 8, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 8 });
    update();
    node.addEventListener("scroll", update, { passive: true });
    if (reviews.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => node.removeEventListener("scroll", update);
    const timer = window.setInterval(() => { if (!paused.current && document.visibilityState === "visible") step(1); }, 6500);
    return () => { node.removeEventListener("scroll", update); window.clearInterval(timer); };
  }, [reviews.length]);
  const fits = edges.start && edges.end;
  return (
    <div className="review-carousel" onMouseEnter={() => { paused.current = true; }} onMouseLeave={() => { paused.current = false; }} onFocus={() => { paused.current = true; }} onBlur={() => { paused.current = false; }} onTouchStart={() => { paused.current = true; }}>
      <div className="review-track" ref={track} tabIndex={0} aria-label="Reseñas de clientes" role="region">
        {reviews.map((review, index) => <div className="review-slide" key={review.id} data-reveal style={{ ["--i" as string]: Math.min(index, 3) }}><ReviewCard review={review} /></div>)}
      </div>
      {!fits && (
        <div className="review-nav">
          <button type="button" aria-label="Reseña anterior" disabled={edges.start} onClick={() => step(-1)}><ChevronLeft size={20} /></button>
          <button type="button" aria-label="Reseña siguiente" onClick={() => step(1)}><ChevronRight size={20} /></button>
        </div>
      )}
    </div>
  );
}

/** The reviews the owner chose to show, and the form for customers to leave their own. */
export default function Reviews({ reviews, texts: t }: { reviews: PublicReview[]; texts: Texts }) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [website, setWebsite] = useState("");
  const slug = useShopSlug();
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating) {
      setError("Elige cuántas estrellas le das.");
      return;
    }
    setStatus("sending");
    setError("");
    const response = await fetch("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shop: slug, name, rating, comment, website }),
    }).catch(() => null);
    const data = response ? await response.json().catch(() => null) : null;
    if (!response?.ok) {
      setStatus("idle");
      setError(data?.error || (response ? `No pudimos enviar tu reseña (código ${response.status}). Inténtalo de nuevo.` : "No hay conexión. Revisa tu internet e inténtalo de nuevo."));
      return;
    }
    setStatus("sent");
  }

  return (
    <section className="reviews section-light" id="resenas">
      <div className="shell">
        <div className="section-heading">
          <div>
            <p className="section-kicker"><span>04</span> / {t.reviewsKicker} <i /></p>
            <h2>{t.reviewsTitle1 && <>{t.reviewsTitle1}<br /></>}<em>{t.reviewsTitle2}</em></h2>
          </div>
          <div className="section-heading-aside">
            {t.reviewsText && <p>{t.reviewsText}</p>}
            {status !== "sent" && !open && reviews.length > 0 && <button type="button" className="button button-dark" onClick={() => setOpen(true)}>{t.reviewsButton} <ArrowUpRight size={16} /></button>}
          </div>
        </div>

        {reviews.length > 0 ? (
          <ReviewCarousel reviews={reviews} />
        ) : (
          !open && status !== "sent" && (
            <div className="reviews-empty-cta">
              <span className="reviews-empty-stars" aria-hidden="true">{FIVE.map((n) => <Star key={n} size={22} />)}</span>
              <div>
                {t.reviewsEmptyTitle && <h3>{t.reviewsEmptyTitle}</h3>}
                {t.reviewsEmpty && <p>{t.reviewsEmpty}</p>}
              </div>
              <button type="button" className="button button-gold" onClick={() => setOpen(true)}>{t.reviewsButton} <ArrowUpRight size={16} /></button>
            </div>
          )
        )}

        {status === "sent" ? (
          <p className="review-thanks" role="status">{t.reviewThanks}</p>
        ) : (
          open && (
            <form className="review-form" onSubmit={submit}>
              {t.reviewFormTitle && <h3>{t.reviewFormTitle}</h3>}
              <fieldset className="review-rating">
                <legend>{t.reviewRatingLabel}</legend>
                {FIVE.map((n) => (
                  <button type="button" key={n} className={n <= rating ? "on" : ""} aria-label={`${n} de 5 estrellas`} aria-pressed={rating === n} onClick={() => { setRating(n); setError(""); }}>
                    <Star size={27} fill={n <= rating ? "currentColor" : "none"} />
                  </button>
                ))}
              </fieldset>
              <label>{t.reviewNameLabel}
                <input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <label>{t.reviewCommentLabel}
                <textarea required minLength={5} maxLength={600} value={comment} onChange={(event) => setComment(event.target.value)} />
              </label>
              {/* Hidden from people; only automated form-fillers complete it, and the server then discards the review. */}
              <input className="review-trap" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(event) => setWebsite(event.target.value)} />
              {error && <p className="form-error" role="alert">{error}</p>}
              <button className="button button-dark" disabled={status === "sending"}>{status === "sending" ? "ENVIANDO..." : t.reviewSubmit} <ArrowUpRight size={16} /></button>
            </form>
          )
        )}
      </div>
    </section>
  );
}
