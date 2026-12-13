import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import MafiaBooking from "@/app/components/mafia-booking";
import { LegalLinks } from "@/app/components/legal";
import { addDays, combinedSchedule, nextBookableDate, scheduleFor, todayInChile } from "@/lib/booking";
import { getBlocks, loadSiteData, publicBarbers, publicSettings } from "@/lib/data";
import { isSuspended, loadShopBySlug } from "@/lib/shop";
import { bookingColors, resolveTheme } from "@/lib/theme";
import { mpDepositMode } from "@/lib/shop-mp";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// The booking app of one barbershop: /<slug>/reservar. Choose barber → service → day and hour → confirm.
// It is the link the shop sends by WhatsApp, and where every "Reservar" button of the shop's page leads.
async function load(slug: string) {
  const shop = await loadShopBySlug(slug);
  if (!shop) return null;
  if (isSuspended(shop)) return { shop, site: null };
  return { shop, site: await loadSiteData(shop.id) };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const found = await load(slug);
  if (!found) return { title: "Barbería no encontrada | BarberPro", robots: { index: false } };
  const name = found.shop.name;
  return {
    title: { absolute: `Reserva tu hora · ${name}` },
    description: `Elige a tu barbero, tu servicio y tu hora en ${name}. Reserva en menos de un minuto.`,
    alternates: { canonical: `/${slug}/reservar` },
    openGraph: { type: "website", locale: "es_CL", url: `/${slug}/reservar`, siteName: name, title: `Reserva tu hora · ${name}`, description: "Elige a tu barbero, tu servicio y tu hora." },
  };
}

export async function generateViewport({ params }: Params): Promise<Viewport> {
  const { slug } = await params;
  const found = await load(slug).catch(() => null);
  const colors = bookingColors(resolveTheme(found?.site?.settings.theme));
  return { themeColor: colors.accent, width: "device-width", initialScale: 1, viewportFit: "cover" };
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function ReservePage({ params, searchParams }: Params) {
  const { slug } = await params;
  const query = await searchParams;
  const found = await load(slug);
  if (!found) notFound();
  if (!found.site) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>{found.shop.name}</h1>
          <p>Esta barbería no está disponible por ahora. Vuelve a intentarlo más tarde o contáctala directamente.</p>
          <Link href="/" className="auth-back">IR A BARBERPRO</Link>
          <LegalLinks className="footer-legal auth-legal" />
        </div>
      </main>
    );
  }
  const { settings, texts, theme, services, barbers, club, servicePhotos } = found.site;
  const today = todayInChile();
  const closures = (await getBlocks(found.shop.id, today, addDays(today, 60))).filter((block) => block.barberId === null && !block.startTime);
  const closedDays = closures.flatMap((block) => {
    const days: string[] = [];
    for (let day = block.startDate < today ? today : block.startDate; day <= block.endDate && days.length < 62; day = addDays(day, 1)) days.push(day);
    return days;
  });
  const shopClosed = (date: string) => closedDays.includes(date);
  const mpDeposit = await mpDepositMode(found.shop.id);
  const colors = bookingColors(theme);
  // Which weekdays each barber works (index 0 = Sunday): only the yes/no, never their hours.
  const barberDays = Object.fromEntries(barbers.map((barber) => [barber.id, scheduleFor(barber, settings.schedule).map((day) => Boolean(day?.open))]));
  // Optional pre-selection, e.g. from a WhatsApp link: ?barbero=2&servicio=5&fecha=2026-12-20&hora=10:30&nombre=Andrés&tel=+569…
  const preset = {
    barberId: Number(one(query.barbero)) || 0,
    serviceId: Number(one(query.servicio)) || 0,
    date: /^\d{4}-\d{2}-\d{2}$/.test(one(query.fecha)) ? one(query.fecha) : "",
    time: /^\d{2}:\d{2}$/.test(one(query.hora)) ? one(query.hora) : "",
    note: one(query.nota).slice(0, 160),
    name: one(query.nombre).slice(0, 100),
    phone: one(query.tel).slice(0, 30),
  };
  return (
    <MafiaBooking
      slug={slug}
      shopName={found.shop.name}
      logo={theme.logo}
      colors={colors}
      settings={{ ...publicSettings(settings), mpDeposit }}
      texts={texts}
      services={services}
      barbers={publicBarbers(barbers)}
      servicePhotos={servicePhotos}
      clubEnabled={club.enabled}
      today={today}
      firstDate={nextBookableDate(combinedSchedule(barbers, settings.schedule), shopClosed)}
      closedDays={closedDays}
      barberDays={barberDays}
      preset={preset}
    />
  );
}
