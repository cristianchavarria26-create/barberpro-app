"use client";

import { useEffect, useRef } from "react";

/**
 * Small touches of motion for the public page, with no library: sections fade up as they scroll into
 * view, and the header turns compact once the page is scrolled. Nothing moves for visitors who ask
 * their system for reduced motion, and everything is fully visible without JavaScript.
 */
export function SiteMotion() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".site-header");
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        header?.classList.toggle("is-compact", window.scrollY > 90);
        ticking = false;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let observer: IntersectionObserver | null = null;
    if (!reduced && "IntersectionObserver" in window) {
      const root = document.documentElement;
      const items = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
      // Whatever is already on screen stays as it is; only what is further down waits to fade in.
      for (const item of items) if (item.getBoundingClientRect().top < window.innerHeight * 0.92) item.classList.add("is-in");
      root.classList.add("motion-ok");
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add("is-in");
            observer?.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
      );
      for (const item of items) if (!item.classList.contains("is-in")) observer.observe(item);
    }
    return () => {
      window.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, []);
  return null;
}

/** Reads "8+", "5.000+" or "4,9" into a number to count up to, keeping what surrounds it. */
function parseFigure(text: string) {
  const match = /^(\D*?)(\d[\d.]*(?:,\d+)?)(.*)$/.exec(text.trim());
  if (!match) return null;
  const [, prefix, digits, suffix] = match;
  const decimals = digits.includes(",") ? digits.split(",")[1].length : 0;
  const value = Number(digits.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(value) ? { prefix, value, decimals, suffix } : null;
}

function CountUp({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    const figure = parseFigure(text);
    if (!figure || !node || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const format = (value: number) => `${figure.prefix}${value.toLocaleString("es-CL", { minimumFractionDigits: figure.decimals, maximumFractionDigits: figure.decimals })}${figure.suffix}`;
    // Only figures still below the fold start from zero; the rest keep their final value. The text is
    // written straight to the element, so counting never re-renders the page.
    if (node.getBoundingClientRect().top < window.innerHeight * 0.9) return;
    node.textContent = format(0);
    let frame = 0;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      const start = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / 1400);
        node.textContent = progress >= 1 ? text : format(figure.value * (1 - (1 - progress) ** 3));
        if (progress < 1) frame = window.requestAnimationFrame(step);
      };
      frame = window.requestAnimationFrame(step);
    }, { threshold: 0.4 });
    observer.observe(node);
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame); node.textContent = text; };
  }, [text]);
  return <span ref={ref} aria-label={text}>{text}</span>;
}

/** Three editable figures (years, clients, rating) that count up when they come into view. */
export function StatsBand({ items }: { items: { value: string; label: string }[] }) {
  const visible = items.filter((item) => item.value.trim());
  if (!visible.length) return null;
  return (
    <section className="stats-band" aria-label="Cifras de la barbería">
      <div className={`shell stats-band-inner count-${visible.length}`}>
        {visible.map((item, index) => (
          <div className="stats-item" key={item.label + index} data-reveal style={{ ["--i" as string]: index }}>
            <strong><CountUp text={item.value} /></strong>
            {item.label && <span>{item.label}</span>}
          </div>
        ))}
      </div>
    </section>
  );
}
