"use client";

import { shopUrl, useShopSlug } from "./shop-context";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { addDays, formatDate, todayInChile } from "@/lib/booking";

type Next = { date: string; time: string; today: boolean; serviceId: number };

/** "Próxima hora libre · hoy 16:30": read live from the availability API, and a shortcut to book it. */
export default function NextSlot({ label, onBook }: { label: string; onBook: (next: { date: string; time: string; serviceId: number }) => void }) {
  const slug = useShopSlug();
  const [next, setNext] = useState<Next | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      fetch(shopUrl("/api/availability?next=1", slug), { cache: "no-store", signal: controller.signal })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => setNext(data?.next ?? null))
        .catch(() => undefined);
    void load();
    // Times pass and people book: refresh every couple of minutes while the page stays open.
    const timer = window.setInterval(load, 120_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [slug]);
  if (!next) return null;
  const today = todayInChile();
  const day = next.date === today ? "hoy" : next.date === addDays(today, 1) ? "mañana" : formatDate(next.date, { weekday: "long", day: "numeric" });
  return (
    <button type="button" className="next-slot" onClick={() => onBook(next)}>
      <span className="next-slot-pulse" aria-hidden="true" />
      <span className="next-slot-label">{label}</span>
      <strong>{day} {next.time}</strong>
      <ArrowRight size={14} aria-hidden="true" />
    </button>
  );
}
