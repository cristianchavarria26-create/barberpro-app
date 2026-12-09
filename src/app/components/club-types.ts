import type { ClubCard } from "@/lib/club-config";

// What /api/club answers for a signed-in member (see lib/club.ts memberView).
export type ClubVisit = { id: number; date: string; time: string; service: string; barber: string; serviceId: number; barberId: number; price: number; upcoming: boolean };
export type ClubView = {
  member: { name: string; email: string; phone: string; preferredStyle: string; since: string };
  card: ClubCard;
  upcoming: ClubVisit[];
  past: ClubVisit[];
  usual: { serviceId: number; barberId: number | "any"; service: string; barber: string } | null;
};

/** Reads the club answer, keeping only a well-formed member view. */
export function toClubView(data: unknown): ClubView | null {
  const value = data as Partial<ClubView> | null;
  if (!value || !value.member || typeof value.member.email !== "string" || !value.card) return null;
  return {
    member: value.member,
    card: value.card,
    upcoming: Array.isArray(value.upcoming) ? value.upcoming : [],
    past: Array.isArray(value.past) ? value.past : [],
    usual: value.usual ?? null,
  };
}
