// BarberPro subscription plans (prices in Chilean pesos, IVA incluido). Safe to import in the browser:
// it holds no secrets and imports nothing.

export type PlanId = "mensual" | "semestral" | "anual";
export type Plan = { id: PlanId; label: string; months: number; price: number; every: string };

export const PLANS: Plan[] = [
  { id: "mensual", label: "Mensual", months: 1, price: 29990, every: "cada mes" },
  { id: "semestral", label: "Semestral", months: 6, price: 89990, every: "cada 6 meses" },
  { id: "anual", label: "Anual", months: 12, price: 129990, every: "cada 12 meses" },
];

/** Days of free trial a new barbershop gets when its owner signs up. */
export const TRIAL_DAYS = 3;

export const planById = (id: unknown): Plan | null => PLANS.find((plan) => plan.id === id) ?? null;

/** 29990 → "$29.990" (Chilean format: dot for thousands, no decimals). */
export function formatCLP(amount: number) {
  const rounded = Math.round(Number(amount) || 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${rounded < 0 ? "-" : ""}$${digits}`;
}

/** What a plan is worth per month, for the platform's MRR. */
export const monthlyValue = (plan: Plan) => Math.round(plan.price / plan.months);
