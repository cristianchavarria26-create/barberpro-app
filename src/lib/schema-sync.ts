import { sql } from "drizzle-orm";
import { db } from "@/db";

// Brings an existing database up to date with the tables and columns this version uses. Every
// statement only adds (CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS): nothing is ever dropped
// or rewritten, so an older version of the site keeps working on the same database. It first checks
// what is missing and does nothing when the database is already current, so it costs one quick
// query per server start.

let synced: Promise<void> | null = null;

const NEEDED: [table: string, column: string][] = [
  ["settings", "club_config"],
  ["appointments", "club_member_id"],
  ["club_members", "tier2_rewards_redeemed"],
  ["club_login_codes", "attempts"],
  ["club_sessions", "member_id"],
  ["barbers", "schedule"],
];

async function sync() {
  const result = await db.execute<{ table_name: string; column_name: string }>(sql`
    select table_name, column_name from information_schema.columns
    where table_schema = current_schema() and table_name in ('settings', 'appointments', 'barbers', 'club_members', 'club_login_codes', 'club_sessions')`);
  const present = new Set(result.rows.map((row) => `${row.table_name}.${row.column_name}`));
  if (NEEDED.every(([table, column]) => present.has(`${table}.${column}`))) return;

  await db.execute(sql`create table if not exists club_members (
    id serial primary key,
    email varchar(160) not null,
    name varchar(100) not null,
    phone varchar(30) not null default '',
    preferred_style varchar(240) not null default '',
    barber_notes text not null default '',
    bonus_visits integer not null default 0,
    rewards_redeemed integer not null default 0,
    created_at timestamptz not null default now(),
    constraint club_members_email_key unique (email)
  )`);
  await db.execute(sql`alter table club_members add column if not exists tier2_rewards_redeemed integer not null default 0`);
  await db.execute(sql`create table if not exists club_login_codes (
    id serial primary key,
    email varchar(160) not null,
    code_hash varchar(64) not null,
    attempts integer not null default 0,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
  )`);
  await db.execute(sql`create index if not exists club_login_codes_email_idx on club_login_codes (email, expires_at)`);
  await db.execute(sql`create table if not exists club_sessions (
    token_hash varchar(64) primary key,
    member_id integer not null references club_members(id) on delete cascade,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
  )`);
  await db.execute(sql`create index if not exists club_sessions_member_idx on club_sessions (member_id)`);
  await db.execute(sql`alter table appointments add column if not exists club_member_id integer references club_members(id) on delete set null`);
  await db.execute(sql`create index if not exists appointments_club_member_idx on appointments (club_member_id)`);
  await db.execute(sql`alter table settings add column if not exists club_config jsonb not null default '{}'::jsonb`);
  await db.execute(sql`alter table barbers add column if not exists schedule jsonb`);
}

/**
 * Runs once per server process. It never breaks the site: if the database user is not allowed to
 * change the schema, the error is logged and the site carries on with the tables it has (an
 * administrator can run the same statements by hand, see docs/DATABASE.md).
 */
export function ensureSchema() {
  if (!synced) {
    synced = sync().catch((error) => {
      console.error("Schema sync skipped:", error instanceof Error ? error.message : error);
    });
  }
  return synced;
}
