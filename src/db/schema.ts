import { boolean, customType, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { DaySchedule } from "../lib/booking";

// BarberPro multi-tenant platform. Every table lives in schema public with the prefix bp_ and every
// row that belongs to a barbershop carries its shop_id. The old single-shop tables (settings, services,
// barbers, ...) are left untouched: they are no longer read by this version. See docs/DATABASE.md.

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** The people who own a barbershop (one shop each) and the platform's super-admins. */
export const owners = pgTable(
  "bp_owners",
  {
    id: serial("id").primaryKey(),
    email: varchar("email", { length: 160 }).notNull(),
    name: varchar("name", { length: 100 }).notNull().default(""),
    // "s1$<salt b64>$<hash b64>" (scrypt) or, for the account copied from the old panel, "<salt hex>:<hash hex>".
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    // Password version: changing the password ends every session.
    pv: varchar("pv", { length: 24 }).notNull(),
    fails: integer("fails").notNull().default(0),
    lockUntil: timestamp("lock_until", { withTimezone: true }),
    isSuperAdmin: boolean("is_super_admin").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("bp_owners_email_key").on(sql`lower(${table.email})`)],
);

export const ownerSessions = pgTable(
  "bp_owner_sessions",
  {
    tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
    ownerId: integer("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
    pv: varchar("pv", { length: 24 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_owner_sessions_owner_idx").on(table.ownerId)],
);

/** One row per barbershop: its address (/slug), contact, hours, look and configuration. */
export const shops = pgTable("bp_shops", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 60 }).notNull().unique("bp_shops_slug_key"),
  name: varchar("name", { length: 100 }).notNull(),
  ownerId: integer("owner_id").references(() => owners.id, { onDelete: "set null" }),
  // "active", "trial" or "suspended". Kept in line with bp_subscriptions by lib/billing (or set by hand in /super).
  planStatus: varchar("plan_status", { length: 20 }).notNull().default("trial"),
  address: varchar("address", { length: 160 }).notNull().default(""),
  commune: varchar("commune", { length: 80 }).notNull().default(""),
  city: varchar("city", { length: 80 }).notNull().default(""),
  phone: varchar("phone", { length: 30 }).notNull().default(""),
  email: varchar("email", { length: 160 }).notNull().default(""),
  schedule: jsonb("schedule").$type<DaySchedule[]>().notNull(),
  // The shop's default deposit in pesos (0 = none). Each barber may override it with their own.
  depositAmount: integer("deposit_amount").notNull().default(0),
  paymentInstructions: text("payment_instructions").notNull().default(""),
  heroImage: varchar("hero_image", { length: 255 }).notNull(),
  aboutImage: varchar("about_image", { length: 255 }).notNull(),
  visitImage: varchar("visit_image", { length: 255 }).notNull(),
  // Only the texts the owner edited; the rest uses the original wording in lib/texts.
  texts: jsonb("texts").$type<Record<string, string>>().notNull().default({}),
  // Palette, typefaces and logo.
  theme: jsonb("theme").$type<Record<string, unknown>>().notNull().default({}),
  // Club settings plus gallery, social links, AI advisor toggle, owner alerts and push devices (see lib/site-config).
  clubConfig: jsonb("club_config").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const services = pgTable(
  "bp_services",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    description: varchar("description", { length: 200 }).notNull().default(""),
    duration: integer("duration").notNull(),
    price: integer("price").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (table) => [index("bp_services_shop_idx").on(table.shopId)],
);

export const barbers = pgTable(
  "bp_barbers",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    role: varchar("role", { length: 80 }).notNull().default(""),
    photo: varchar("photo", { length: 255 }).notNull().default(""),
    paymentInstructions: text("payment_instructions").notNull().default(""),
    // The email the owner registered: the only one this barber can sign up with. Unique across the platform.
    email: varchar("email", { length: 160 }).notNull().default(""),
    active: boolean("active").notNull().default(true),
    // Own weekly hours, or null to follow the shop's.
    schedule: jsonb("schedule"),
    // Own deposit in pesos: null follows the shop's, 0 turns the deposit off for this barber.
    depositAmount: integer("deposit_amount"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_barbers_shop_idx").on(table.shopId), uniqueIndex("bp_barbers_email_key").on(sql`lower(${table.email})`).where(sql`${table.email} <> ''`)],
);

/** A barber's password (scrypt). One per barber; removed with the barber. */
export const barberAccounts = pgTable("bp_barber_accounts", {
  barberId: integer("barber_id").primaryKey().references(() => barbers.id, { onDelete: "cascade" }),
  shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 160 }).notNull(),
  salt: varchar("salt", { length: 64 }).notNull(),
  hash: varchar("hash", { length: 128 }).notNull(),
  pv: varchar("pv", { length: 24 }).notNull(),
  fails: integer("fails").notNull().default(0),
  lockUntil: timestamp("lock_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const clubMembers = pgTable(
  "bp_club_members",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 160 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    phone: varchar("phone", { length: 30 }).notNull().default(""),
    preferredStyle: varchar("preferred_style", { length: 240 }).notNull().default(""),
    barberNotes: text("barber_notes").notNull().default(""),
    bonusVisits: integer("bonus_visits").notNull().default(0),
    rewardsRedeemed: integer("rewards_redeemed").notNull().default(0),
    tier2RewardsRedeemed: integer("tier2_rewards_redeemed").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("bp_club_members_shop_email_key").on(table.shopId, table.email)],
);

export const appointments = pgTable(
  "bp_appointments",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    serviceId: integer("service_id").notNull(),
    serviceName: varchar("service_name", { length: 80 }).notNull(),
    barberId: integer("barber_id").notNull(),
    barberName: varchar("barber_name", { length: 100 }).notNull(),
    appointmentDate: date("appointment_date", { mode: "string" }).notNull(),
    appointmentTime: varchar("appointment_time", { length: 5 }).notNull(),
    duration: integer("duration").notNull(),
    price: integer("price").notNull(),
    depositAmount: integer("deposit_amount").notNull().default(0),
    depositPaid: boolean("deposit_paid").notNull().default(false),
    // confirmed, attended, no_show or cancelled.
    status: varchar("status", { length: 20 }).notNull().default("confirmed"),
    receiptImageId: integer("receipt_image_id"),
    receiptTokenHash: varchar("receipt_token_hash", { length: 64 }),
    customerNotice: varchar("customer_notice", { length: 20 }),
    barberNotice: varchar("barber_notice", { length: 20 }),
    customerName: varchar("customer_name", { length: 100 }).notNull(),
    customerPhone: varchar("customer_phone", { length: 30 }).notNull(),
    customerEmail: varchar("customer_email", { length: 160 }),
    clubMemberId: integer("club_member_id").references(() => clubMembers.id, { onDelete: "set null" }),
    // A short note that travels with the reservation (for example the AI advisor's suggested cut).
    note: varchar("note", { length: 160 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("bp_appointments_shop_date_idx").on(table.shopId, table.appointmentDate, table.barberId),
    index("bp_appointments_barber_idx").on(table.barberId, table.appointmentDate),
    index("bp_appointments_member_idx").on(table.clubMemberId),
  ],
);

export const images = pgTable(
  "bp_images",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    mimeType: varchar("mime_type", { length: 40 }).notNull(),
    // Private images (payment receipts) are never served from the public image address.
    private: boolean("private").notNull().default(false),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_images_shop_idx").on(table.shopId)],
);

export const reviews = pgTable(
  "bp_reviews",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    rating: integer("rating").notNull(),
    comment: varchar("comment", { length: 600 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_reviews_shop_idx").on(table.shopId)],
);

/** Hours closed by hand: the whole shop (barber_id null) or one barber's time off. */
export const blocks = pgTable(
  "bp_blocks",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    barberId: integer("barber_id").references(() => barbers.id, { onDelete: "cascade" }),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    startTime: varchar("start_time", { length: 5 }),
    endTime: varchar("end_time", { length: 5 }),
    reason: varchar("reason", { length: 120 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_blocks_shop_dates_idx").on(table.shopId, table.startDate, table.endDate)],
);

/** 6-digit codes (club login, barber and owner sign-up / password reset). `key` names purpose, shop and address. */
export const loginCodes = pgTable(
  "bp_login_codes",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").references(() => shops.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 255 }).notNull(),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_login_codes_key_idx").on(table.key, table.expiresAt)],
);

export const clubSessions = pgTable(
  "bp_club_sessions",
  {
    tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    memberId: integer("member_id").notNull().references(() => clubMembers.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_club_sessions_member_idx").on(table.memberId)],
);

/** A barber's private notes about one of their clients (recognised by the digits of the phone). */
export const clientNotes = pgTable(
  "bp_client_notes",
  {
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    barberId: integer("barber_id").notNull().references(() => barbers.id, { onDelete: "cascade" }),
    clientKey: varchar("client_key", { length: 20 }).notNull(),
    notes: text("notes").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.barberId, table.clientKey] })],
);

/**
 * Billing state of each shop (one row per shop). bp_shops.plan_status stays the status every page reads;
 * lib/billing keeps it in line with this row: trial end, paid period and the Mercado Pago subscription.
 */
export const subscriptions = pgTable(
  "bp_subscriptions",
  {
    shopId: integer("shop_id").primaryKey().references(() => shops.id, { onDelete: "cascade" }),
    // Plan being paid: mensual / semestral / anual (null while on trial).
    plan: varchar("plan", { length: 20 }),
    // Status set by hand by the super-admin (and the exempt demo shop): automatic billing leaves it alone.
    manualStatus: boolean("manual_status").notNull().default(false),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    paidUntil: timestamp("paid_until", { withTimezone: true }),
    mpPreapprovalId: varchar("mp_preapproval_id", { length: 64 }),
    // Mercado Pago preapproval status: pending, authorized, paused, cancelled.
    mpStatus: varchar("mp_status", { length: 20 }),
    mpPlan: varchar("mp_plan", { length: 20 }),
    payerEmail: varchar("payer_email", { length: 160 }),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    nextChargeAt: timestamp("next_charge_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("bp_subscriptions_preapproval_key").on(table.mpPreapprovalId).where(sql`${table.mpPreapprovalId} is not null`)],
);

/** Every subscription payment: Mercado Pago charges (approved or rejected) and transfers marked by hand. */
export const payments = pgTable(
  "bp_payments",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 12 }).notNull(), // "mercadopago" | "manual"
    // Mercado Pago authorized-payment (invoice) id, so a charge is counted once.
    mpRef: varchar("mp_ref", { length: 64 }),
    plan: varchar("plan", { length: 20 }),
    amount: integer("amount").notNull().default(0),
    status: varchar("status", { length: 20 }).notNull(), // approved | rejected | pending
    paidAt: timestamp("paid_at", { withTimezone: true }).defaultNow().notNull(),
    periodUntil: timestamp("period_until", { withTimezone: true }),
    note: varchar("note", { length: 200 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("bp_payments_mp_ref_key").on(table.mpRef).where(sql`${table.mpRef} is not null`),
    index("bp_payments_shop_idx").on(table.shopId, table.paidAt),
  ],
);

/** Each shop's own Mercado Pago account for deposits. token_enc is AES-256-GCM (lib/secret-box); never sent to a browser. */
export const shopMp = pgTable("bp_shop_mp", {
  shopId: integer("shop_id").primaryKey().references(() => shops.id, { onDelete: "cascade" }),
  tokenEnc: text("token_enc").notNull(),
  publicKey: varchar("public_key", { length: 120 }).notNull().default(""),
  mpUserId: varchar("mp_user_id", { length: 40 }).notNull().default(""),
  nickname: varchar("nickname", { length: 120 }).notNull().default(""),
  // false when the token is a TEST- token (sandbox).
  live: boolean("live").notNull().default(true),
  // "mp" = deposits only by Mercado Pago; "both" = Mercado Pago or transfer + receipt.
  mode: varchar("mode", { length: 12 }).notNull().default("both"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Deposits paid (or started) with Mercado Pago Checkout Pro, in the shop's own account. */
export const depositPayments = pgTable(
  "bp_deposit_payments",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    appointmentId: integer("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    preferenceId: varchar("preference_id", { length: 80 }),
    mpPaymentId: varchar("mp_payment_id", { length: 40 }),
    mpUserId: varchar("mp_user_id", { length: 40 }).notNull().default(""),
    // created | approved | rejected | pending | refunded
    status: varchar("status", { length: 20 }).notNull().default("created"),
    amount: integer("amount").notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("bp_deposit_payments_mp_key").on(table.mpPaymentId).where(sql`${table.mpPaymentId} is not null`),
    index("bp_deposit_payments_appt_idx").on(table.shopId, table.appointmentId),
  ],
);

/** Android devices of each barber that receive native push (FCM). */
export const barberDevices = pgTable(
  "bp_barber_devices",
  {
    id: serial("id").primaryKey(),
    shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
    barberId: integer("barber_id").notNull().references(() => barbers.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 512 }).notNull().unique("bp_barber_devices_token_key"),
    platform: varchar("platform", { length: 20 }).notNull().default("android"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("bp_barber_devices_barber_idx").on(table.shopId, table.barberId)],
);

/** The barber sent the reservation's confirmation to the client by WhatsApp. */
export const bookingConfirmations = pgTable("bp_booking_confirmations", {
  appointmentId: integer("appointment_id").primaryKey().references(() => appointments.id, { onDelete: "cascade" }),
  shopId: integer("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
  barberId: integer("barber_id").notNull(),
  channel: varchar("channel", { length: 20 }).notNull().default("whatsapp"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).defaultNow().notNull(),
});
