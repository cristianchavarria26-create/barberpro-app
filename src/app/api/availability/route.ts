import { availabilityFor, nextFreeSlot } from "@/lib/availability";
import { isDateInRange, todayInChile } from "@/lib/booking";
import { getSiteData } from "@/lib/data";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? "";
  const barberParam = params.get("barber") ?? "any";

  try {
    const site = await getSiteData();
    const serviceParam = params.get("service");
    // The "next free slot" chip asks without a service: the shortest one is used, so the answer is the earliest possible.
    const service = serviceParam ? site.services.find((item) => item.id === Number(serviceParam)) : [...site.services].sort((a, b) => a.duration - b.duration)[0];
    const candidates = barberParam === "any" ? site.barbers : site.barbers.filter((item) => item.id === Number(barberParam));

    if (params.get("next") === "1") {
      if (!service || !candidates.length) return json({ next: null });
      const next = await nextFreeSlot(service, candidates, site.settings.schedule);
      return json({ next: next ? { ...next, today: next.date === todayInChile(), serviceId: service.id } : null });
    }

    if (!service || !candidates.length || !isDateInRange(date)) {
      return json({ error: "Selecciona un servicio, barbero y fecha válidos." }, 400);
    }
    const result = await availabilityFor(date, service, candidates, site.settings.schedule);
    return json(result);
  } catch (error) {
    console.error("Availability error:", error);
    return json({ error: "No pudimos consultar los horarios. Inténtalo de nuevo." }, 503);
  }
}
